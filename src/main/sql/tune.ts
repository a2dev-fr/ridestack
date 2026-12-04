// Optimize (lot ① of « Optimiser une requête SQL avec l'assistant », 2A): a console query's
// estimated plan read on the long reads' connection, the facts the rules need beside it (the
// tables' columns, indexes and keys; their statistics, sys.dm_db_stats_properties or
// pg_stat_user_tables; the writes a day each index would cost; work_mem), then
// shared/sqlTune.ts's rules. Nothing runs (SHOWPLAN_XML, EXPLAIN without ANALYZE, in a READ ONLY
// transaction) and nothing is sent anywhere. A fact that can't be read (a right missing) is
// left out: the rule that needs it stays quiet.
import { BrokerError } from '../brokers/engine/errors';
import { classifySql, readOnlyRefusal, splitBatches, tokenize } from '../../shared/sqlClassify';
import { planTables, queryFingerprint, tuneReview } from '../../shared/sqlTune';
import type { SqlEngine, SqlServerInfo, SqlTableDetails, SqlTuneFacts, SqlTuneRequest, SqlTuneReview, SqlTuneTableFacts } from '../../shared/types';
import type { SqlDriver } from './driver';

/** At most this many tables get their facts read (a plan of a view of views can name many). */
const MAX_TABLES = 24;

/** The request as the window sent it, checked. */
export function checkTuneRequest(input: unknown): SqlTuneRequest {
  const r = (input ?? {}) as Record<string, unknown>;
  const database = typeof r.database === 'string' ? r.database.slice(0, 128) : '';
  if (!database) throw new BrokerError('The database is missing.', 'bug');
  const text = typeof r.text === 'string' ? r.text.slice(0, 200_000) : '';
  const ran = r.ran && typeof r.ran === 'object' ? (r.ran as Record<string, unknown>) : null;
  return {
    database,
    text,
    ...(ran && typeof ran.ms === 'number' && typeof ran.rows === 'number'
      ? { ran: { ms: Math.max(0, Math.round(ran.ms)), rows: Math.max(0, Math.round(ran.rows)), ...(ran.atLeast ? { atLeast: true } : {}) } }
      : {}),
  };
}

/** Why Optimize won't read this text's plan: not one read, or a SHOWPLAN switch of its own. */
export function tuneRefusal(engine: SqlEngine, text: string): string | null {
  if (!text.trim()) return 'Nothing to optimize: write a query first.';
  const c = classifySql(engine, text);
  if (c.incomplete) return 'The query isn’t complete: a string or a comment is still open.';
  if (engine === 'sqlserver' && splitBatches(text).length > 1) return 'Optimize reads one query at a time: select it.';
  if (c.statements.length > 1) return 'Optimize reads one query at a time: select it.';
  if (readOnlyRefusal(engine, c) || c.kind !== 'read' || c.statements[0]?.verb === 'SET') return 'Optimize reads the plan of a query that reads (SELECT, WITH): this one changes something, or Ridestack can’t tell.';
  if (engine === 'sqlserver' && tokenize(engine, text).some((t) => t.kind === 'word' && ['SHOWPLAN_XML', 'SHOWPLAN_ALL', 'SHOWPLAN_TEXT', 'PARSEONLY', 'NOEXEC', 'FMTONLY', 'STATISTICS'].includes(t.value)))
    return 'The query sets its own plan options: Optimize reads the plan itself.';
  return null;
}

const SHOWPLAN_ERRORS = new Set([262, 297, 229]);

/** A table named in the text ("dbo.Orders", "orders"), as the details want it. */
function refOf(engine: SqlEngine, name: string): { schema: string; name: string } {
  const parts = name.split('.').map((p) => p.replace(/^\[|\]$/g, '').replace(/^"|"$/g, ''));
  const n = parts[parts.length - 1];
  const schema = parts.length > 1 ? parts[parts.length - 2] : engine === 'sqlserver' ? 'dbo' : 'public';
  return { schema, name: engine === 'postgres' && !/^".*"$/.test(name.split('.').pop() ?? '') ? n.toLowerCase() : n };
}

function factsOf(d: SqlTableDetails): SqlTuneTableFacts {
  return {
    schema: d.schema,
    name: d.name,
    ...(d.rows !== undefined ? { rows: d.rows } : {}),
    columns: d.columns.map((c) => ({ name: c.name, type: c.type, dataType: c.dataType, ...(c.heavy ? { heavy: true } : {}), ...(c.primaryKey ? { primaryKey: c.primaryKey } : {}) })),
    indexes: d.indexes,
    foreignKeys: d.foreignKeys,
  };
}

/**
 * Up to this many tables, the writes a day are read table by table: the function is given each
 * table's id and reads only its partitions, which costs a small part of what it costs without an id
 * (every partition of the database) for each table; past about 16 tables, once for all is cheaper.
 */
const PER_TABLE_WRITES = 12;

/** Statistics and writes a day: SQL Server. These are read on the long reads' connection, apart from the tree's. */
async function sqlServerFacts(driver: SqlDriver, database: string, tables: SqlTuneTableFacts[]): Promise<void> {
  if (!tables.length) return;
  const ids = tables.map((_, i) => `OBJECT_ID(QUOTENAME(@p${2 * i}) + '.' + QUOTENAME(@p${2 * i + 1}))`).join(', ');
  const params = tables.flatMap((t) => [t.schema, t.name]);
  const find = (schema: unknown, name: unknown): SqlTuneTableFacts | undefined => tables.find((t) => t.schema === schema && t.name === name);
  // A table that isn't there any more has no id: left out, since an empty id asks for every table.
  const writes =
    tables.length <= PER_TABLE_WRITES
      ? `SELECT OBJECT_SCHEMA_NAME(v.id), OBJECT_NAME(v.id), SUM(s.leaf_insert_count + s.leaf_update_count + s.leaf_delete_count),
              DATEDIFF(second, (SELECT sqlserver_start_time FROM sys.dm_os_sys_info), SYSDATETIME())
         FROM (SELECT id FROM (VALUES ${tables.map((_, i) => `(OBJECT_ID(QUOTENAME(@p${2 * i}) + '.' + QUOTENAME(@p${2 * i + 1})))`).join(', ')}) x(id) WHERE id IS NOT NULL) v
         CROSS APPLY sys.dm_db_index_operational_stats(DB_ID(), v.id, NULL, NULL) s
         WHERE s.index_id IN (0, 1)
         GROUP BY v.id`
      : `SELECT OBJECT_SCHEMA_NAME(s.object_id), OBJECT_NAME(s.object_id), SUM(s.leaf_insert_count + s.leaf_update_count + s.leaf_delete_count),
              DATEDIFF(second, (SELECT sqlserver_start_time FROM sys.dm_os_sys_info), SYSDATETIME())
         FROM sys.dm_db_index_operational_stats(DB_ID(), NULL, NULL, NULL) s
         WHERE s.index_id IN (0, 1) AND s.object_id IN (${ids})
         GROUP BY s.object_id`;
  await driver
    .query(
      database,
      `SELECT OBJECT_SCHEMA_NAME(st.object_id), OBJECT_NAME(st.object_id), st.name, CONVERT(varchar(33), sp.last_updated, 126), sp.modification_counter, sp.rows
         FROM sys.stats st CROSS APPLY sys.dm_db_stats_properties(st.object_id, st.stats_id) sp
         WHERE st.object_id IN (${ids})`,
      params,
      { long: true },
    )
    .then(
      (r) => {
        for (const [schema, name, stat, updated, modified, rows] of r.rows) {
          const t = find(schema, name);
          if (!t) continue;
          (t.stats ??= []).push({ name: String(stat), ...(updated ? { updated: String(updated) } : {}), modified: Number(modified ?? 0), ...(rows !== null ? { rows: Number(rows) } : {}) });
        }
      },
      () => undefined,
    );
  // Writes since the server started (VIEW DATABASE STATE, VIEW SERVER STATE for the start): per day.
  await driver
    .query(database, writes, params, { long: true })
    .then(
      (r) => {
        for (const [schema, name, writes, seconds] of r.rows) {
          const t = find(schema, name);
          const days = Number(seconds) / 86_400;
          if (t && days >= 1) t.writesPerDay = Math.round(Number(writes ?? 0) / days);
        }
      },
      () => undefined,
    );
}

/**
 * Statistics, writes a day and work_mem: PostgreSQL, on the long reads' connection. The statistics
 * functions are asked of the tables by name: pg_stat_user_tables is a view that groups every table
 * of the database with its indexes before anything is filtered.
 */
async function postgresFacts(driver: SqlDriver, database: string, tables: SqlTuneTableFacts[]): Promise<number | undefined> {
  const names = JSON.stringify(tables.map((t) => ({ schema: t.schema, name: t.name })));
  if (tables.length) {
    await driver
      .query(
        database,
        `SELECT n.nspname, c.relname, pg_stat_get_mod_since_analyze(c.oid),
                to_char(greatest(pg_stat_get_last_analyze_time(c.oid), pg_stat_get_last_autoanalyze_time(c.oid)) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                pg_stat_get_live_tuples(c.oid), pg_stat_get_tuples_inserted(c.oid) + pg_stat_get_tuples_updated(c.oid) + pg_stat_get_tuples_deleted(c.oid),
                extract(epoch FROM now() - coalesce((SELECT stats_reset FROM pg_stat_database WHERE datname = current_database()), pg_postmaster_start_time()))
           FROM jsonb_to_recordset($1::jsonb) AS t(schema text, name text)
           JOIN pg_namespace n ON n.nspname = t.schema JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = t.name
           WHERE c.relkind IN ('r', 't', 'm', 'p') AND n.nspname <> ALL (ARRAY['pg_catalog', 'information_schema']) AND n.nspname !~ '^pg_toast'`,
        [names],
        { long: true },
      )
      .then(
        (r) => {
          for (const [schema, name, modified, analyzed, live, writes, seconds] of r.rows) {
            const t = tables.find((x) => x.schema === schema && x.name === name);
            if (!t) continue;
            t.stats = [{ name: 'pg_stat_user_tables', ...(analyzed ? { updated: String(analyzed) } : {}), modified: Number(modified ?? 0), ...(live !== null ? { rows: Number(live) } : {}) }];
            const days = Number(seconds) / 86_400;
            if (days >= 1) t.writesPerDay = Math.round(Number(writes ?? 0) / days);
          }
        },
        () => undefined,
      );
  }
  return driver.query(database, `SELECT pg_size_bytes(current_setting('work_mem')) / 1024`, [], { long: true }).then(
    (r) => (r.rows[0]?.[0] !== undefined ? Number(r.rows[0][0]) : undefined),
    () => undefined,
  );
}

/** What the rules read of a query: its plan, its tables' facts and work_mem. Kept a moment for a quiet read of the same text. */
export interface TuneInputs {
  plan: unknown;
  quiet?: SqlTuneReview['quiet'];
  tables: SqlTuneTableFacts[];
  workMemKb?: number;
}

/** The plan of the console's query and the facts beside it, on the long reads' connection (the tree never waits for them). */
export async function tuneInputs(engine: SqlEngine, driver: SqlDriver, server: SqlServerInfo | null, req: SqlTuneRequest): Promise<TuneInputs> {
  const refused = tuneRefusal(engine, req.text);
  if (refused) throw new BrokerError(refused, 'refused');
  let plan: unknown = null;
  let quiet: SqlTuneReview['quiet'];
  const grant = (): string => `GRANT SHOWPLAN TO ${server?.user ? `[${server.user.replace(/]/g, ']]')}]` : '[the login’s user]'};`;
  if (engine === 'sqlserver' && server && !server.rights.showplan) {
    quiet = { text: 'Ridestack needs SHOWPLAN to read the plan. Without it, only the query’s text was checked.', grant: grant() };
  } else {
    try {
      plan = await driver.plan(req.database, req.text, [], { console: true });
    } catch (err) {
      const n = (err as { number?: number }).number;
      if (engine === 'sqlserver' && n !== undefined && SHOWPLAN_ERRORS.has(n)) quiet = { text: 'Ridestack needs SHOWPLAN to read the plan. Without it, only the query’s text was checked.', grant: grant() };
      else throw err;
    }
  }
  // The tables: those the plan reads, else those the text names.
  const refs = plan !== null ? planTables(engine, plan, req.database).map((t) => ({ schema: t.schema ?? (engine === 'sqlserver' ? 'dbo' : 'public'), name: t.name })) : classifySql(engine, req.text).tables.map((t) => refOf(engine, t));
  const unique = [...new Map(refs.map((r) => [JSON.stringify([r.schema, r.name]), r])).values()].slice(0, MAX_TABLES);
  const details = unique.length ? await driver.tables(req.database, unique).catch(() => [] as SqlTableDetails[]) : [];
  const tables = details.filter((d) => d.kind === 'table').map(factsOf);
  let workMemKb: number | undefined;
  if (engine === 'sqlserver') await sqlServerFacts(driver, req.database, tables);
  else {
    const kb = await postgresFacts(driver, req.database, tables);
    if (kb !== undefined && Number.isFinite(kb)) workMemKb = kb;
  }
  return { plan, ...(quiet ? { quiet } : {}), tables, ...(workMemKb !== undefined ? { workMemKb } : {}) };
}

/** The inputs read by Ridestack's rules, with how the last run went (`req.ran`). */
export function tuneReviewOf(engine: SqlEngine, inputs: TuneInputs, req: SqlTuneRequest, started: number): SqlTuneReview {
  const facts: SqlTuneFacts = { database: req.database, tables: inputs.tables, now: new Date().toISOString(), ...(inputs.workMemKb !== undefined ? { workMemKb: inputs.workMemKb } : {}) };
  const r = tuneReview(engine, inputs.plan, req.text, facts, req.ran);
  return {
    engine,
    database: req.database,
    fingerprint: queryFingerprint(req.text),
    ...(inputs.quiet ? { quiet: inputs.quiet } : {}),
    ...(r.cost !== undefined ? { cost: r.cost } : {}),
    operators: r.operators,
    findings: r.findings,
    muted: [],
    rowsRead: r.rowsRead,
    ...(r.rowsOut !== undefined ? { rowsOut: r.rowsOut } : {}),
    tables: r.tables || inputs.tables.length,
    ms: Date.now() - started,
  };
}
