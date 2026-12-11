// A connection tab's database server (feature sql): what the window's sql:* calls reach. The
// tab reads (lot 1): its Data tab pages by key (shared/sqlPaging.ts), and its console runs only
// what can't change anything (decision 6A): PostgreSQL in a READ ONLY transaction, SQL Server
// classified before sending, anything not recognized counted as a write. It changes (lot 2) where
// the environment lets it, always on the driver's write connection: a ticket of edits checked row
// by row (4A), the console's changes behind the seat belt (5A), a view's or routine's definition
// with its versions kept. A ChangeGate (ipc/sql.ts) brings the environment's rules. Secrets stay here.
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { intText, JOIN_BATCH, type SqlJoinLabels } from '../../shared/sqlValueMap';
import type {
  SqlColumn as SqlColumnOfTable,
  SqlTuneReview,
  AllowLevel,
  BrokerInfo,
  SqlAssessRequest,
  SqlChangeResult,
  SqlDefinitionChange,
  SqlEdit,
  SqlObjectVersion,
  SqlRowsByKey,
  SqlStop,
  SqlTicket,
  SqlCatalog,
  SqlCheckReport,
  SqlCheckStep,
  SqlDatabase,
  SqlServerSecret,
  SqlDescribeResult,
  SqlEngine,
  SqlObject,
  SqlObjectKind,
  SqlPage,
  SqlPageRequest,
  SqlPlanGauge,
  SqlResultColumn,
  SqlRunRequest,
  SqlRunResult,
  SqlSearchHit,
  SqlSecret,
  SqlServerInfo,
  SqlTableDetails,
  SqlValue,
  SqlMigrationFacts,
  SqlMigrationHistory,
  SqlMigrationResult,
  SqlModel,
  SqlModelChange,
  SqlModelTable,
  SqlActivity,
  SqlHealth,
  SqlKillAction,
  SqlKillPreview,
  SqlKillResult,
} from '../../shared/types';
import { SQLSERVER_TOKEN_AUTHS } from '../../shared/types';
import { beltStop, BELT_ROWS, changeKinds, classifySql, copyTarget, readOnlyRefusal, tokenize, writeRefusal, type Classification } from '../../shared/sqlClassify';
import type { ChangeShape } from '../../shared/sqlRules';
import {
  asText,
  buildCountQuery,
  buildEdit,
  buildLockRead,
  buildPageQuery,
  buildRowQuery,
  cursorColumnsOf,
  CUT_BYTES,
  CUT_CHARS,
  fromText,
  insertableColumns,
  NO_KEY_LIMIT,
  PAGE_SIZE,
  placeholder,
  qualified,
  quoteIdent,
  returnTicket,
  TICKET_LIMIT,
  type AppliedEdit,
} from '../../shared/sqlPaging';
import { estimatedRows, gaugeFromExplain, gaugeFromShowplan } from '../../shared/sqlPlan';
import { tableDdl } from '../../shared/sqlDdl';
import { isAzurePostgresHost, isAzureSqlHost, POSTGRES_PORT, SQLSERVER_PORT, summarizeSql } from '../../shared/sqlConnection';
import { armDatabasesForServer } from '../azure/arm';
import { entraCredential } from '../azure/entra';
import { ENTRA_TEST } from '../azure/simulated';
import { AZURE_SQL_SCOPE } from '../../shared/entra';
import { sqlTokenSource, tokenIdentity, type TokenIdentity } from './credentials';
import { BrokerError } from '../brokers/engine/errors';
import { toSqlValue, type SqlDriver, type TokenSource } from './driver';
import { SqlServerDriver } from './sqlServer';
import { PostgresDriver } from './postgres';
import { planInsertBatches, type InsertBatch } from '../../shared/sqlTicketBatch';
import { SqlCancelledError } from './opContext';
import { keepVersion, listVersions } from './versions';
import type { CopyBefore } from './journal';
import { changeKindsOf, checkChangesOn, checkModelChanges, MODEL_TABLES, planMigration, tableFromDetails, type MigrationPlan } from '../../shared/sqlModel';
import { checkSessionId, healthChecks, killDoneText, killPreview } from '../../shared/sqlActivity';
import { readActivity, readHealthFacts, runKill, type MonitorRights } from './activity';
import { RightsCache } from './rightsCache';
import { SQL_QUEUE_CAPABILITIES } from '../../shared/sqlMessageTables';
import { checkTuneRequest, tuneInputs, tuneReviewOf, type TuneInputs } from './tune';

/** A request of inserts that didn't insert what it should: the ticket is run again a statement at a time. */
class BatchMismatch extends Error {}

/** A dry run counts for the change that follows it this long (17A's "a dry run first"). */
const DRY_RUN_TTL = 10 * 60_000;

/** What a change is, for the environment's rules (ipc/sql.ts; 17A in 2b). */
export interface ChangeFacts {
  statements: string[];
  /** The same change made again has the same fingerprint (a dry run counts for it). */
  fingerprint: string;
  dryRun: boolean;
  database?: string;
  details?: SqlTableDetails;
  classification?: Classification;
  /** Rows a ticket changes (one an edit). */
  rows?: number;
}

/**
 * The environment's say on a change (ipc/sql.ts builds one per call): `before` throws a refused
 * BrokerError when it doesn't let it through, `driver` is the write login's driver (17A),
 * `keep` and `stopOf` hold back what changes too many rows, `after` keeps the journal.
 */
export interface ChangeGate {
  /** Throws when the rules hold the change back; may ask for a query read first (the copy before). */
  before(facts: ChangeFacts): Promise<{ prelude?: string } | void>;
  driver(): SqlDriver | null;
  keep(rows: number): boolean;
  stopOf(rows: number): SqlStop | null;
  after(done: { result: SqlChangeResult; statements: string[]; applied?: AppliedEdit[]; details?: SqlTableDetails; preludeRows?: unknown[][] }): Promise<void>;
  /** Whatever the change came to (kept, rolled back, failed): the write login closes. */
  done?(): void;
}

/** A change as the rules see it (17A): its shape, its fingerprint (a dry run of the same counts), the name to type. */
export interface ChangeInfo {
  shape: ChangeShape;
  fingerprint: string;
  database: string;
  /** The table a copy before reads, and how (a console's UPDATE or DELETE). */
  copy?: { details: SqlTableDetails; from: string; where: string; kind: 'update' | 'delete' } | { error: string };
}

const keyText = (v: unknown): (string | null)[] => (Array.isArray(v) ? v.slice(0, 32).map((x) => (typeof x === 'string' ? x.slice(0, 4000) : null)) : []);
const cellChanges = (v: unknown): { column: string; value: string | null }[] =>
  (Array.isArray(v) ? v.slice(0, 1024) : []).map((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    return { column: name(o.column, 'A column'), value: typeof o.value === 'string' ? o.value.slice(0, 1_000_000) : null };
  });

/** A ticket from the window, checked (its names are checked again against the table). */
export function checkTicket(v: unknown): SqlTicket {
  const r = (v ?? {}) as Record<string, unknown>;
  if (!Array.isArray(r.edits) || r.edits.length === 0) throw new BrokerError('The ticket is empty.', 'bug');
  if (r.edits.length > TICKET_LIMIT) throw new BrokerError(`A ticket holds ${TICKET_LIMIT.toLocaleString('en-US')} changes at most: use the console for more.`, 'refused');
  const edits = r.edits.map((e): SqlEdit => {
    const o = (e ?? {}) as Record<string, unknown>;
    const version = typeof o.version === 'string' ? o.version.slice(0, 64) : o.version === null ? null : undefined;
    const expected =
      o.expected && typeof o.expected === 'object'
        ? Object.fromEntries(
            Object.entries(o.expected as Record<string, unknown>)
              .slice(0, 1024)
              .map(([k, x]) => [k, typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean' ? x : null]),
          )
        : undefined;
    if (o.kind === 'update') return { kind: 'update', key: keyText(o.key), ...(version !== undefined ? { version } : {}), ...(expected ? { expected } : {}), set: cellChanges(o.set), ...(o.exact ? { exact: true } : {}) };
    if (o.kind === 'delete') return { kind: 'delete', key: keyText(o.key), ...(version !== undefined ? { version } : {}), ...(expected ? { expected } : {}) };
    if (o.kind === 'insert') return { kind: 'insert', values: cellChanges(o.values), ...(o.exact ? { exact: true } : {}), ...(o.withIdentity ? { withIdentity: true } : {}) };
    throw new BrokerError('Unknown kind of change.', 'bug');
  });
  return { database: name(r.database, 'The database'), schema: name(r.schema, 'The schema'), table: name(r.table, 'The table'), edits, ...(r.undo ? { undo: true } : {}) };
}

/** The scopes of Entra ID tokens: Azure SQL, Azure Database for PostgreSQL. */
export const SQL_SCOPES: Record<SqlEngine, string> = {
  sqlserver: AZURE_SQL_SCOPE,
  postgres: 'https://ossrdbms-aad.database.windows.net/.default',
};

const TABLE_TTL = 60_000;
/** The autocomplete catalog of a database is read again after this long (a console panel asks for it when it opens). */
const CATALOG_TTL = 3 * 60_000;
/** A quiet Optimize of the same text, in the same database, reuses its plan and facts this long. */
const TUNE_TTL = 20_000;
/** At most this many texts' plans are kept for it: a plan can be large. */
const TUNE_KEPT = 8;

function tokenOf(secret: SqlSecret): TokenSource | undefined {
  if (secret.auth !== 'entra') return sqlTokenSource(secret);
  if (!secret.accountId || !secret.tenantId) return undefined;
  const credential = entraCredential(secret.accountId, secret.tenantId);
  return async () => {
    const token = await credential.getToken(SQL_SCOPES[secret.broker]);
    if (!token) throw new BrokerError('Microsoft Entra ID gave no token for the database.', 'auth');
    return token.token;
  };
}

function driverOf(secret: SqlSecret): SqlDriver {
  const token = tokenOf(secret);
  return secret.broker === 'sqlserver' ? new SqlServerDriver(secret, token) : new PostgresDriver(secret, token);
}

const name = (v: unknown, what: string, max = 128): string => {
  if (typeof v !== 'string' || !v || v.length > max) throw new BrokerError(`${what} is missing.`, 'bug');
  return v;
};

/** A page request from the window, checked (its names are checked again against the table). */
export function checkPageRequest(v: unknown): SqlPageRequest {
  const r = (v ?? {}) as Record<string, unknown>;
  const conditions = Array.isArray(r.conditions) ? r.conditions.slice(0, 20) : [];
  return {
    database: name(r.database, 'The database'),
    schema: name(r.schema, 'The schema'),
    table: name(r.table, 'The table'),
    ...(Array.isArray(r.columns) ? { columns: r.columns.filter((c): c is string => typeof c === 'string').slice(0, 1024) } : {}),
    conditions: conditions.map((c) => {
      const o = (c ?? {}) as Record<string, unknown>;
      return {
        column: name(o.column, 'A condition’s column'),
        op: name(o.op, 'A condition’s operator', 16) as SqlPageRequest['conditions'][number]['op'],
        ...(typeof o.value === 'string' ? { value: o.value.slice(0, 4000) } : {}),
        ...(Array.isArray(o.values)
          ? { values: o.values.slice(0, 100).map((x) => (x === null ? null : typeof x === 'string' ? x.slice(0, 4000) : String(x).slice(0, 4000))) }
          : {}),
      };
    }),
    ...(r.sort && typeof r.sort === 'object' ? { sort: { column: name((r.sort as Record<string, unknown>).column, 'The sort'), desc: !!(r.sort as Record<string, unknown>).desc } } : {}),
    ...(Array.isArray(r.after) ? { after: r.after.map((x) => (typeof x === 'string' ? x.slice(0, 4000) : null)) } : {}),
    ...(typeof r.pageSize === 'number' ? { pageSize: r.pageSize } : {}),
  };
}

export class SqlService {
  readonly kind: SqlEngine;
  private driver: SqlDriver;
  private server: SqlServerInfo | null = null;
  private tables = new Map<string, { at: number; details: Promise<SqlTableDetails> }>();
  private catalogs = new Map<string, { at: number; catalog: Promise<SqlCatalog> }>();
  private tunes = new Map<string, { at: number; inputs: Promise<TuneInputs> }>();
  private dryRuns = new Map<string, { fingerprint: string; rows: number; at: number }>();
  /** The login that writes (17A's second lock), asked once for the tab: memory only. */
  private writer: SqlDriver | null = null;
  /** Activity's and Health's own connection (lot 5): a jam it shows can't hold it back. */
  private monitor: { driver: SqlDriver; ready: Promise<string>; rights: MonitorRights } | null = null;

  constructor(private readonly secret: SqlSecret) {
    this.kind = secret.broker;
    this.driver = driverOf(secret);
  }

  async connect(): Promise<SqlServerInfo> {
    this.server = await this.driver.connect();
    return this.server;
  }

  displayName(): string | null {
    return summarizeSql(this.secret).name;
  }

  info(): BrokerInfo {
    const s = this.server;
    const endpoints = [{ label: 'Server', value: summarizeSql(this.secret).endpoint }];
    if (s) endpoints.push({ label: 'Database', value: s.database });
    return {
      broker: this.kind,
      // Its message tables (lot 6, 10A), opened as queues by the tab's broker views (SqlQueuesProvider).
      sections: [{ kind: 'queue', label: 'Message tables' }],
      capabilities: SQL_QUEUE_CAPABILITIES,
      about: { ...(s ? { version: s.product, user: s.user } : {}), endpoints },
    };
  }

  serverInfo(): SqlServerInfo {
    if (!this.server) throw new Error('Not connected');
    return this.server;
  }

  databases(): Promise<SqlDatabase[]> {
    return this.driver.databases();
  }

  objects(database: string): Promise<SqlObject[]> {
    // Listing again reads the tables' details, the catalog and the plans kept again too.
    for (const k of this.tables.keys()) if (k.startsWith(`${database}\u0000`)) this.tables.delete(k);
    this.changed(database);
    return this.driver.objects(name(database, 'The database'));
  }

  /** What was read of a database that a change may have made out of date (`schema`: its objects' definitions, not only its rows) is read again. */
  private changed(database: string, schema = true): void {
    if (schema) this.catalogs.delete(database);
    for (const k of this.tunes.keys()) if (k.startsWith(`${database}\u0000`)) this.tunes.delete(k);
  }

  table(database: string, schema: string, table: string): Promise<SqlTableDetails> {
    const key = [database, schema, table].join('\u0000');
    const cached = this.tables.get(key);
    if (cached && Date.now() - cached.at < TABLE_TTL) return cached.details;
    const details = this.driver.table(name(database, 'The database'), name(schema, 'The schema'), name(table, 'The table'));
    this.tables.set(key, { at: Date.now(), details });
    details.catch(() => this.tables.delete(key));
    return details;
  }

  async ddl(database: string, schema: string, table: string, kind: SqlObjectKind): Promise<string> {
    if (kind === 'table') return tableDdl(this.kind, await this.table(database, schema, table));
    return this.driver.definition(name(database, 'The database'), name(schema, 'The schema'), name(table, 'The name'), kind);
  }

  async page(input: unknown): Promise<SqlPage> {
    const req = checkPageRequest(input);
    const details = await this.table(req.database, req.schema, req.table);
    const q = buildPageQuery(this.kind, details, req);
    const started = Date.now();
    const raw = await this.driver.query(req.database, q.sql, q.params, { data: true });
    const ms = Date.now() - started;
    const n = q.shown.length;
    const extra = q.version ? 1 : 0;
    const pageSize = Math.min(Math.max(req.pageSize ?? PAGE_SIZE, 1), 500);
    const keep = q.noKey ? NO_KEY_LIMIT : pageSize;
    const keyAt = (details.key ?? []).map((k) => q.cursor.findIndex((c) => c.name === k));
    const versionShown = details.versionColumn ? q.shown.findIndex((c) => c.name === details.versionColumn) : -1;
    const rows = raw.rows.slice(0, keep).map((r) => {
      const cut: number[] = [];
      const cells: SqlValue[] = r.slice(0, n).map((v, i) => {
        if (!q.cut.includes(i)) return toSqlValue(v);
        if (v instanceof Uint8Array && v.length > CUT_BYTES) {
          cut.push(i);
          return toSqlValue(v.subarray(0, CUT_BYTES));
        }
        if (typeof v === 'string') {
          const bytea = this.kind === 'postgres' && v.startsWith('\\x');
          const limit = bytea ? 2 + 2 * CUT_BYTES : CUT_CHARS;
          if (v.length > limit) {
            cut.push(i);
            return v.slice(0, limit);
          }
        }
        return toSqlValue(v);
      });
      const cursor = r.slice(n + extra).map((v) => (v === null || v === undefined ? null : String(v)));
      const key = keyAt.length > 0 ? keyAt.map((i) => cursor[i]) : undefined;
      // The version as an edit names it: xmin as text, rowversion in hexadecimal (read apart, or shown).
      const rawVersion = q.version ? r[n] : versionShown >= 0 ? r[versionShown] : undefined;
      const version = rawVersion === undefined ? undefined : rawVersion === null ? null : String(toSqlValue(rawVersion));
      return { cells, ...(cut.length > 0 ? { cut } : {}), cursor, ...(key ? { key } : {}), ...(version !== undefined ? { version } : {}) };
    });
    const columns: SqlResultColumn[] = q.shown.map((c) => ({ name: c.name, type: c.type }));
    return {
      columns,
      rows,
      more: !q.noKey && raw.rows.length > pageSize,
      ...(q.noKey && raw.rows.length > NO_KEY_LIMIT ? { stoppedAt: NO_KEY_LIMIT } : {}),
      sql: q.parts.map((p) => p.text).join(''),
      parts: q.parts,
      asked: q.asked,
      ms,
    };
  }

  async row(input: unknown, cursor: unknown): Promise<{ columns: SqlResultColumn[]; cells: SqlValue[] } | null> {
    const req = checkPageRequest(input);
    if (!Array.isArray(cursor)) throw new BrokerError('The row is missing.', 'bug');
    const details = await this.table(req.database, req.schema, req.table);
    const q = buildRowQuery(this.kind, details, cursorColumnsOf(details, req.sort), cursor.map((x) => (typeof x === 'string' ? x : null)));
    const raw = await this.driver.query(req.database, q.sql, q.params, { data: true });
    const r = raw.rows[0];
    if (!r) return null;
    return { columns: details.columns.map((c) => ({ name: c.name, type: c.type })), cells: r.map((v) => toSqlValue(v)) };
  }

  async plan(input: unknown): Promise<SqlPlanGauge> {
    const req = checkPageRequest(input);
    const details = await this.table(req.database, req.schema, req.table);
    if (this.kind === 'sqlserver' && this.server && !this.server.rights.showplan) {
      return { access: 'unknown', quiet: 'Ridestack needs SHOWPLAN to read the plan.' };
    }
    const q = buildPageQuery(this.kind, details, req);
    try {
      const plan = await this.driver.plan(req.database, q.sql, q.params);
      return this.kind === 'sqlserver' ? gaugeFromShowplan(String(plan ?? ''), details.name) : gaugeFromExplain(plan, details.name);
    } catch (err) {
      const n = (err as { number?: number }).number;
      if (n === 262 || n === 297) return { access: 'unknown', quiet: 'Ridestack needs SHOWPLAN to read the plan.' };
      throw err;
    }
  }

  async count(input: unknown): Promise<number> {
    const req = checkPageRequest(input);
    const details = await this.table(req.database, req.schema, req.table);
    const q = buildCountQuery(this.kind, details, req.conditions);
    // An exact count can take long: on the second reading connection, the tree and the pages don't wait.
    const raw = await this.driver.query(req.database, q.sql, q.params, { long: true });
    return Number(raw.rows[0]?.[0] ?? 0);
  }

  search(database: string, text: string): Promise<SqlSearchHit[]> {
    const t = typeof text === 'string' ? text.trim().slice(0, 128) : '';
    if (!t) return Promise.resolve([]);
    return this.driver.search(name(database, 'The database'), t);
  }

  /**
   * The autocomplete catalog. `reuse` (the console panels, each asking when it opens): the one read
   * a moment ago, or still being read, is theirs too; listing the database again or a change made
   * here makes the next one be read anew. Without it, it is read now (and kept for them).
   */
  catalog(database: string, opts: { reuse?: boolean } = {}): Promise<SqlCatalog> {
    const db = name(database, 'The database');
    const kept = this.catalogs.get(db);
    if (opts.reuse && kept && Date.now() - kept.at < CATALOG_TTL) return kept.catalog;
    const catalog = this.driver.catalog(db);
    const entry = { at: Date.now(), catalog };
    this.catalogs.set(db, entry);
    catalog.catch(() => {
      if (this.catalogs.get(db) === entry) this.catalogs.delete(db);
    });
    return catalog;
  }

  /**
   * The console (5A, 6A): reads only in this lot. PostgreSQL runs it in a READ ONLY transaction
   * (the server refuses writes) after refusing what would end it; SQL Server only sends what is
   * classified as a read, anything not recognized counting as a write.
   */
  async run(input: unknown, level: AllowLevel = 'read', gate?: ChangeGate, opts: { append?: string } = {}): Promise<SqlRunResult> {
    const r = (input ?? {}) as Record<string, unknown>;
    const req: SqlRunRequest = {
      database: name(r.database, 'The database'),
      text: typeof r.text === 'string' ? r.text.slice(0, 1_000_000) : '',
      runId: name(r.runId, 'The run', 64),
      maxRows: typeof r.maxRows === 'number' ? Math.min(Math.max(Math.round(r.maxRows), 1), 10_000) : 1000,
      ...(r.write ? { write: true } : {}),
      ...(r.dryRun ? { dryRun: true } : {}),
      ...(r.consent && typeof r.consent === 'object' ? { consent: checkConsent(r.consent) } : {}),
    };
    if (req.write) return this.runChange(req, level, gate, opts.append);
    const guard = this.kind === 'postgres' ? 'readOnlyTransaction' : 'classified';
    const refused = readOnlyRefusal(this.kind, classifySql(this.kind, req.text));
    if (refused) return { results: [], messages: [], ms: 0, guard, refused };
    const started = Date.now();
    const raw = await this.driver.run(req.database, req.text, req.runId, req.maxRows ?? 1000);
    return { ...raw, ms: Date.now() - started, guard };
  }

  cancel(runId: string): Promise<void> {
    return this.driver.cancel(name(runId, 'The run', 64));
  }

  runningSession(input: unknown): number | null {
    const runId = name(input, 'The run', 64);
    return this.driver.runningSession(runId) ?? this.writer?.runningSession(runId) ?? null;
  }

  /**
   * Optimize (lot ①): the query's estimated plan read by Ridestack's rules, nothing run, nothing sent.
   * `reuse` (the quiet read after each run): the plan and facts of the same text in the same
   * database, read a moment ago, are not read again; how the run went (`ran`) is always the call's.
   */
  tune(input: unknown, opts: { reuse?: boolean } = {}): Promise<SqlTuneReview> {
    const req = checkTuneRequest(input);
    const started = Date.now();
    const key = [req.database, req.text].join('\u0000');
    for (const [k, v] of this.tunes) if (started - v.at > TUNE_TTL) this.tunes.delete(k);
    let kept = opts.reuse ? this.tunes.get(key) : undefined;
    if (!kept) {
      const entry = { at: started, inputs: tuneInputs(this.kind, this.driver, this.server, req) };
      kept = entry;
      this.tunes.delete(key);
      this.tunes.set(key, entry);
      for (const k of this.tunes.keys()) if (this.tunes.size > TUNE_KEPT) this.tunes.delete(k);
      const forget = (): void => {
        if (this.tunes.get(key) === entry) this.tunes.delete(key);
      };
      entry.inputs.catch(forget);
      setTimeout(forget, TUNE_TTL).unref();
    }
    return kept.inputs.then((inputs) => tuneReviewOf(this.kind, inputs, req, started));
  }

  /** Errors before running (13A), only for what the console would run: never anything that changes. */
  async describe(database: string, text: string): Promise<SqlDescribeResult> {
    const t = typeof text === 'string' ? text.slice(0, 200_000) : '';
    if (!t.trim()) return { ok: true };
    const c = classifySql(this.kind, t);
    if (readOnlyRefusal(this.kind, c)) return { ok: true };
    try {
      if (tokenize(this.kind, t).some((x) => x.kind === 'word' && ['PARSEONLY', 'NOEXEC', 'FMTONLY', 'SHOWPLAN_XML', 'SHOWPLAN_ALL', 'SHOWPLAN_TEXT'].includes(x.value))) return { ok: true };
    } catch {
      return { ok: true };
    }
    return this.driver.describe(name(database, 'The database'), t);
  }


  // ─── Changes (lot 2) ─────────────────────────────────────────────────────────────────────

  /** The table's details read again (a change must see the columns as they are now). */
  private fresh(database: string, schema: string, table: string): Promise<SqlTableDetails> {
    this.tables.delete([database, schema, table].join('\u0000'));
    return this.table(database, schema, table);
  }

  private noteDryRun(fingerprint: string, rows: number): string {
    const id = randomUUID();
    const now = Date.now();
    for (const [k, v] of this.dryRuns) if (now - v.at > DRY_RUN_TTL) this.dryRuns.delete(k);
    this.dryRuns.set(id, { fingerprint, rows, at: now });
    return id;
  }

  /** A dry run of the same change made within 10 minutes, and its rows. */
  dryRunOf(id: string | undefined, fingerprint: string): { rows: number } | null {
    const d = id ? this.dryRuns.get(id) : undefined;
    return d && d.fingerprint === fingerprint && Date.now() - d.at <= DRY_RUN_TTL ? { rows: d.rows } : null;
  }

  /**
   * A ticket (4A), in one transaction on the write connection: each update and delete first
   * locks its row and reads it as exact text (the return ticket), then checks it is still the
   * row read (its version, else the values the window showed); a row changed or gone since is
   * a conflict and nothing is kept. A dry run counts the rows and rolls back. Consecutive
   * inserts go in one request (shared/sqlTicketBatch.ts); if that fails or comes back other
   * than it should, nothing is kept of it and the ticket runs again a statement at a time, which
   * is how a failure names the change that causes it.
   */
  async applyTicket(input: unknown, dryRun: boolean, gate?: ChangeGate): Promise<SqlChangeResult> {
    const ticket = checkTicket(input);
    const details = await this.fresh(ticket.database, ticket.schema, ticket.table);
    const engine = this.kind;
    const fingerprint = JSON.stringify(['ticket', ticket]);
    const started = Date.now();
    const keyLen = details.key?.length ?? 0;
    const statements = ticket.edits.map((e) => buildEdit(engine, details, e));
    await gate?.before({ details, statements: statements.map((s) => s.shown), fingerprint, rows: ticket.edits.length, dryRun });
    const driver = gate?.driver() ?? this.driver;
    const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
    let live: SqlChangeResult['conflicts'] = [];
    // `batches`: the runs of inserts sent as one request each.
    const attempt = async (batches: InsertBatch[]): Promise<{ conflicts: SqlChangeResult['conflicts']; applied: AppliedEdit[]; rows: number }> => {
      const conflicts: SqlChangeResult['conflicts'] = [];
      const applied: AppliedEdit[] = [];
      let rows = 0;
      live = conflicts;
      const batchAt = new Map(batches.map((b) => [b.from, b]));
      await driver.transaction(
        ticket.database,
        async (exec) => {
          for (let i = 0; i < ticket.edits.length; i++) {
            const edit = ticket.edits[i];
            const batch = batchAt.get(i);
            if (batch) {
              const n = batch.to - batch.from;
              const done = await exec(batch.sql, batch.params);
              // One row inserted and one given back for each, in the order they were sent.
              if (done.rowCount !== n || done.rows.length !== n) throw new BatchMismatch();
              for (let k = 0; k < n; k++) {
                const out = done.rows[k];
                applied.push({ edit: ticket.edits[batch.from + k], after: { key: (out ?? []).slice(0, keyLen).map(text), ...(details.versionColumn ? { version: text(out?.[keyLen]) } : {}) } });
              }
              rows += n;
              i = batch.to - 1;
              continue;
            }
            let before: Record<string, string | null> | undefined;
            if (edit.kind !== 'insert') {
              const expectedCols = details.versionColumn
                ? []
                : Object.keys(edit.expected ?? {}).filter((n) => details.columns.some((c) => c.name === n && !c.heavy));
              const lock = buildLockRead(engine, details, edit.key, expectedCols);
              const read = await exec(lock.sql, lock.params);
              const row = read.rows[0];
              if (!row) {
                conflicts.push({ edit: i, reason: 'The row is gone: someone deleted it, or changed its key.' });
                continue;
              }
              const n = details.columns.length;
              const b: Record<string, string | null> = {};
              details.columns.forEach((c, j) => {
                b[c.name] = row[j] === null || row[j] === undefined ? null : String(row[j]);
              });
              before = b;
              const version = row[n];
              if (details.versionColumn && edit.version !== undefined && edit.version !== null && String(version) !== edit.version) {
                conflicts.push({ edit: i, reason: 'Someone changed this row since it was read.' });
                continue;
              }
              const changed = expectedCols.find((name, j) => {
                const now = toSqlValue(row[n + 1 + j]);
                const was = edit.expected?.[name];
                return (now === null ? null : String(now)) !== (was === null || was === undefined ? null : String(was));
              });
              if (changed) {
                conflicts.push({ edit: i, reason: `Someone changed ${changed} since it was read.` });
                continue;
              }
            }
            const st = statements[i];
            let done: { rows: unknown[][]; rowCount: number };
            try {
              done = await exec(st.sql, st.params);
            } catch (err) {
              if (err instanceof Error) err.message = `Change ${i + 1} of the ticket: ${err.message}`;
              throw err;
            }
            if (done.rowCount !== 1) {
              conflicts.push({ edit: i, reason: done.rowCount === 0 ? 'Someone changed this row since it was read.' : `It changed ${done.rowCount} rows, not one: the key isn’t unique.` });
              continue;
            }
            rows += done.rowCount;
            const out = done.rows[0];
            const after =
              edit.kind === 'insert'
                ? { key: (out ?? []).slice(0, keyLen).map(text), ...(details.versionColumn ? { version: text(out?.[keyLen]) } : {}) }
                : edit.kind === 'update' && details.versionColumn
                  ? { version: text(out?.[0]) }
                  : undefined;
            applied.push({ edit, ...(before ? { before } : {}), ...(after ? { after } : {}) });
          }
          return null;
        },
        () => !dryRun && conflicts.length === 0 && (gate?.keep(rows) ?? true),
      );
      return { conflicts, applied, rows };
    };
    // Without a key or a version nothing comes back to tell the rows apart: one at a time.
    const batches = keyLen > 0 || details.versionColumn ? planInsertBatches(engine, ticket.edits.map((e, i) => (e.kind === 'insert' ? statements[i] : null))) : [];
    let outcome: Awaited<ReturnType<typeof attempt>>;
    try {
      try {
        outcome = await attempt(batches);
      } catch (err) {
        if (batches.length === 0 || err instanceof SqlCancelledError) throw err;
        outcome = await attempt([]);
      }
    } finally {
      if (dryRun || live.length > 0) gate?.done?.();
    }
    const { conflicts, applied, rows } = outcome;
    const ms = Date.now() - started;
    if (!dryRun) this.changed(ticket.database, false);
    if (!dryRun && conflicts.length === 0 && gate && !gate.keep(rows)) {
      gate.done?.();
      return { mode: 'stopped', rows, conflicts, ms, stop: gate.stopOf(rows) ?? { kind: 'rule', text: 'More rows than this environment allows: rolled back.' } };
    }
    if (conflicts.length > 0) {
      return { mode: 'stopped', rows: 0, conflicts, ms, stop: { kind: 'conflict', text: conflicts.length === 1 ? 'A row changed since it was read: nothing was kept.' : `${conflicts.length} rows changed since they were read: nothing was kept.` } };
    }
    if (dryRun) return { mode: 'dryRun', rows, conflicts, ms, dryRunId: this.noteDryRun(fingerprint, rows) };
    const result: SqlChangeResult = { mode: 'applied', rows, conflicts, ms, returnTicket: returnTicket(details, ticket, applied) };
    await gate?.after({ result, statements: statements.map((s) => s.shown), applied, details });
    return result;
  }

  /** Rows read again by key in full (checked rows: Export, Copy as INSERT), 100 keys a query. */
  async rowsByKey(database: string, schema: string, table: string, keysIn: unknown): Promise<SqlRowsByKey> {
    const details = await this.table(name(database, 'The database'), name(schema, 'The schema'), name(table, 'The table'));
    const keyNames = details.key ?? [];
    if (keyNames.length === 0) throw new BrokerError(`${details.name} has no key: its rows can’t be read again one by one.`, 'refused');
    if (!Array.isArray(keysIn) || keysIn.length > TICKET_LIMIT) throw new BrokerError('The rows are missing.', 'bug');
    const keys = keysIn.map((k) => (Array.isArray(k) ? k.map((x) => (typeof x === 'string' ? x : null)) : []));
    const engine = this.kind;
    const keyCols = keyNames.map((n) => details.columns.find((c) => c.name === n)!);
    const cols = details.columns;
    const found = new Map<string, { cells: SqlValue[]; texts: (string | null)[] }>();
    for (let i = 0; i < keys.length; i += 100) {
      const chunk = keys.slice(i, i + 100);
      const params: (string | null)[] = [];
      const ors = chunk.map((k) => {
        const ands = keyCols.map((c, j) => {
          if (k[j] === null) return `${quoteIdent(engine, c.name)} IS NULL`;
          params.push(k[j]);
          return `${quoteIdent(engine, c.name)} = ${fromText(engine, c, placeholder(engine, params.length - 1))}`;
        });
        return `(${ands.join(' AND ')})`;
      });
      // The texts in full (Export, Copy as INSERT): never cut to nvarchar(4000).
      const list = [...cols.map((c) => quoteIdent(engine, c.name)), ...cols.map((c) => asText(engine, c, true))].join(', ');
      const sql = `SELECT ${list} FROM ${qualified(engine, details.schema, details.name)} WHERE ${ors.join(' OR ')}`;
      const raw = await this.driver.query(database, sql, params, { data: true });
      for (const r of raw.rows) {
        const texts = r.slice(cols.length).map((v) => (v === null || v === undefined ? null : String(v)));
        const key = keyCols.map((c) => texts[cols.indexOf(c)]);
        found.set(JSON.stringify(key), { cells: r.slice(0, cols.length).map((v) => toSqlValue(v)), texts });
      }
    }
    const ordered = keys.map((k) => found.get(JSON.stringify(k))).filter((x): x is { cells: SqlValue[]; texts: (string | null)[] } => !!x);
    return { columns: cols.map((c) => ({ name: c.name, type: c.type })), rows: ordered.map((x) => x.cells), texts: ordered.map((x) => x.texts) };
  }

  /**
   * The labels of a join mapping (2A) for the values a grid shows: `label` of the rows of `schema.table` whose
   * `key` is one of them (and whose filter column is its value), read by key on the Data tab's connection.
   * A value without its row comes back as null. The table and columns are checked against its details.
   */
  async joinLabels(database: string, joinIn: unknown, valuesIn: unknown): Promise<SqlJoinLabels> {
    const j = (joinIn ?? {}) as Record<string, unknown>;
    const details = await this.table(name(database, 'The database'), name(j.schema, 'The table’s schema'), name(j.table, 'The table'));
    const col = (n: unknown, what: string): SqlColumnOfTable => {
      const c = details.columns.find((x) => x.name === n);
      if (!c) throw new BrokerError(`${details.name} has no column ${typeof n === 'string' ? n : ''} (${what}).`, 'notFound');
      return c;
    };
    const key = col(j.key, 'the key');
    const label = col(j.label, 'the label');
    const f = j.filter as { column?: unknown; value?: unknown } | undefined;
    const filter = f && typeof f.column === 'string' && f.column ? { c: col(f.column, 'the filter'), value: typeof f.value === 'string' ? f.value : '' } : null;
    const values = (Array.isArray(valuesIn) ? valuesIn : []).map((v) => intText(typeof v === 'number' || typeof v === 'string' ? v : '')).filter((v): v is string => v !== null);
    const unique = [...new Set(values)].slice(0, JOIN_BATCH);
    const out: SqlJoinLabels = {};
    if (!unique.length) return out;
    const engine = this.kind;
    const params: string[] = [...unique];
    const list = unique.map((_, i) => fromText(engine, key, placeholder(engine, i))).join(', ');
    let where = `${quoteIdent(engine, key.name)} IN (${list})`;
    if (filter) {
      params.push(filter.value);
      where += ` AND ${quoteIdent(engine, filter.c.name)} = ${fromText(engine, filter.c, placeholder(engine, params.length - 1))}`;
    }
    const sql = `SELECT ${asText(engine, key)}, ${asText(engine, label)} FROM ${qualified(engine, details.schema, details.name)} WHERE ${where}`;
    const raw = await this.driver.query(database, sql, params, { data: true });
    for (const v of unique) out[v] = null;
    for (const r of raw.rows) {
      const k = intText(r[0] === null || r[0] === undefined ? '' : String(r[0]));
      if (k !== null && out[k] === null) out[k] = r[1] === null || r[1] === undefined ? '' : String(r[1]).slice(0, 200);
    }
    return out;
  }

  /** The console's text as a change (5A's seat belt): in a transaction, kept only within the rows it lets through. */
  private async runChange(req: SqlRunRequest, level: AllowLevel, gate?: ChangeGate, append?: string): Promise<SqlRunResult> {
    const c = classifySql(this.kind, req.text);
    const guard = 'classified' as const;
    const refused = writeRefusal(this.kind, c, level);
    if (refused) return { results: [], messages: [], ms: 0, guard, refused };
    const consent = req.consent ?? {};
    const belt = beltStop(c);
    if (belt && !consent.beltOverride) {
      return { results: [], messages: [], ms: 0, guard, change: { mode: 'stopped', rows: 0, conflicts: [], ms: 0, stop: { kind: 'noWhere', text: belt.text, overridable: true } } };
    }
    const fingerprint = JSON.stringify(['console', req.database, req.text]);
    const limit = Math.max(consent.allowRows ?? BELT_ROWS, BELT_ROWS);
    // PostgreSQL builds an index CONCURRENTLY only outside a transaction: kept as it runs, never tried.
    const autocommit = this.kind === 'postgres' && /\bCREATE\s+(UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/i.test(req.text);
    if (autocommit && req.dryRun) {
      return { results: [], messages: [], ms: 0, guard, change: { mode: 'stopped', rows: 0, conflicts: [], ms: 0, stop: { kind: 'rule', text: 'CREATE INDEX CONCURRENTLY runs outside any transaction: it can’t be tried and rolled back.' } } };
    }
    const plan = (await gate?.before({ statements: [req.text], fingerprint, classification: c, dryRun: !!req.dryRun, database: req.database })) || undefined;
    const driver = gate?.driver() ?? this.driver;
    const started = Date.now();
    let raw;
    try {
      // A Flyway migration's line in flyway_schema_history (lot 4) goes in the same transaction, after it.
      const text = append ? `${req.text}${this.kind === 'sqlserver' ? '\nGO\n' : '\n;\n'}${append}` : req.text;
      raw = await driver.runWrite(req.database, text, req.runId, req.maxRows ?? 1000, (rows) => !req.dryRun && rows <= limit && (gate?.keep(rows) ?? true), {
        ...(plan?.prelude && !req.dryRun ? { prelude: plan.prelude } : {}),
        ...(autocommit ? { autocommit } : {}),
      });
    } finally {
      if (req.dryRun) gate?.done?.();
      else this.changed(req.database);
    }
    const ms = Date.now() - started;
    const base = { results: raw.results, messages: raw.messages, ms, guard, ...(raw.cancelled ? { cancelled: true } : {}) };
    if (raw.failed || raw.cancelled) return { ...base, change: { mode: 'stopped', rows: 0, conflicts: [], ms, stop: { kind: 'rule', text: raw.cancelled ? 'Stopped: nothing was kept.' : 'An error rolled everything back: nothing was kept.' } } };
    if (req.dryRun) return { ...base, change: { mode: 'dryRun', rows: raw.rows, conflicts: [], ms, dryRunId: this.noteDryRun(fingerprint, raw.rows) } };
    if (!raw.kept) {
      const ruleStop = gate?.stopOf(raw.rows);
      if (ruleStop) return { ...base, change: { mode: 'stopped', rows: raw.rows, conflicts: [], ms, stop: ruleStop } };
      return {
        ...base,
        change: {
          mode: 'stopped',
          rows: raw.rows,
          conflicts: [],
          ms,
          stop: { kind: 'rows', rows: raw.rows, overridable: true, text: `It would change ${raw.rows.toLocaleString('en-US')} rows, more than the ${limit.toLocaleString('en-US')} the seat belt lets through: rolled back.` },
        },
      };
    }
    const change: SqlChangeResult = { mode: 'applied', rows: raw.rows, conflicts: [], ms };
    await gate?.after({ result: change, statements: [req.text], ...(raw.preludeRows ? { preludeRows: raw.preludeRows } : {}) });
    return { ...base, change };
  }

  /** A definition as Apply sends it: CREATE becomes ALTER (SQL Server) or CREATE OR REPLACE (PostgreSQL). */
  private definitionToApply(kind: SqlObjectKind, text: string): string {
    const t = text.trim().replace(/;\s*$/, '');
    if (this.kind === 'sqlserver') return t.replace(/^(\s*(?:--[^\n]*\n|\/\*[\s\S]*?\*\/|\s)*)CREATE\s+(?!OR\s+ALTER)/i, '$1ALTER ');
    if (kind === 'view' || kind === 'function' || kind === 'procedure') return t.replace(/^(\s*(?:--[^\n]*\n|\/\*[\s\S]*?\*\/|\s)*)CREATE\s+(?!OR\s+REPLACE)/i, '$1CREATE OR REPLACE ');
    return t;
  }

  versions(scope: string, database: string, schema: string, objectName: string): Promise<SqlObjectVersion[]> {
    return listVersions(scope, name(database, 'The database'), name(schema, 'The schema'), name(objectName, 'The name'));
  }

  async keepCurrent(scope: string, database: string, schema: string, objectName: string, kind: SqlObjectKind, note = 'Kept'): Promise<SqlObjectVersion> {
    if (kind === 'table') throw new BrokerError('A table’s versions come with the modelling lot.', 'refused');
    const definition = await this.driver.definition(name(database, 'The database'), name(schema, 'The schema'), name(objectName, 'The name'), kind);
    return keepVersion(scope, database, schema, objectName, definition, note);
  }

  /** A view's or routine's new definition (Object › Edit), tried in a rolled-back transaction or applied, the current one kept first. */
  async applyDefinition(scope: string, input: unknown, gate?: ChangeGate): Promise<SqlChangeResult> {
    const r = (input ?? {}) as Record<string, unknown>;
    const kind = r.kind as SqlObjectKind;
    if (!['view', 'procedure', 'function'].includes(kind)) throw new BrokerError('Only views and routines are edited here.', 'refused');
    const change: SqlDefinitionChange = {
      database: name(r.database, 'The database'),
      schema: name(r.schema, 'The schema'),
      name: name(r.name, 'The name'),
      kind,
      text: typeof r.text === 'string' ? r.text.slice(0, 2_000_000) : '',
      dryRun: !!r.dryRun,
      keep: r.keep !== false,
    };
    const sql = this.definitionToApply(kind, change.text);
    const c = classifySql(this.kind, sql);
    const verbs = c.statements.map((s) => s.verb);
    if (c.incomplete) throw new BrokerError(c.incomplete, 'refused');
    if (c.statements.length !== 1 || !['ALTER', 'CREATE'].includes(verbs[0])) {
      throw new BrokerError('The definition holds one CREATE or ALTER of this object, nothing else.', 'refused');
    }
    const fingerprint = JSON.stringify(['definition', change.database, change.schema, change.name, sql]);
    await gate?.before({ statements: [sql], fingerprint, classification: c, dryRun: change.dryRun, database: change.database });
    if (!change.dryRun && change.keep) await this.keepCurrent(scope, change.database, change.schema, change.name, kind, 'Before Apply').catch(() => undefined);
    const driver = gate?.driver() ?? this.driver;
    const started = Date.now();
    await driver
      .transaction(
      change.database,
      async (exec) => {
        // Without parameters it goes as a batch of its own: SQL Server wants CREATE and ALTER of a view or routine alone in theirs.
        await exec(sql, []);
        return null;
      },
      () => !change.dryRun,
    )
      .finally(() => {
        if (change.dryRun) gate?.done?.();
        else this.changed(change.database);
      });
    const ms = Date.now() - started;
    if (change.dryRun) return { mode: 'dryRun', rows: 0, conflicts: [], ms, dryRunId: this.noteDryRun(fingerprint, 0) };
    const result: SqlChangeResult = { mode: 'applied', rows: 0, conflicts: [], ms };
    await this.keepCurrent(scope, change.database, change.schema, change.name, kind, 'Applied').catch(() => undefined);
    await gate?.after({ result, statements: [sql] });
    return result;
  }

  // ─── Changes on an environment with rules (lot 2b, 17A) ───────────────────────────────────

  /** The default schema of a name without one. */
  /** The driver the message tables read and write through (lot 6): its own write connection does the changes. */
  queueDriver(): SqlDriver {
    return this.driver;
  }

  defaultSchema(): string {
    return this.kind === 'postgres' ? 'public' : 'dbo';
  }

  /** What a change is, for the rules: its statements' kinds and tables, its rows (counted, or by the plan), its fingerprint. */
  async changeInfo(req: SqlAssessRequest, withCopy: boolean): Promise<ChangeInfo> {
    const base = { defaultSchema: this.defaultSchema() };
    if (req.kind === 'kill') {
      const id = checkSessionId(req.id);
      return {
        database: this.serverInfo().database,
        fingerprint: JSON.stringify(['kill', req.action, id]),
        shape: { ...base, statements: [{ kinds: ['kill'], tables: [] }], rows: null, rowsHow: 'unknown', name: String(id) },
      };
    }
    if (req.kind === 'ticket') {
      const ticket = checkTicket(req.ticket);
      const table = `${ticket.schema}.${ticket.table}`;
      return {
        database: ticket.database,
        fingerprint: JSON.stringify(['ticket', ticket]),
        shape: { ...base, statements: ticket.edits.map((e) => ({ kinds: [e.kind], tables: [table] })), rows: ticket.edits.length, rowsHow: 'counted', ticket: true, name: ticket.table },
      };
    }
    if (req.kind === 'migration') {
      const database = name(req.database, 'The database');
      const changes = checkModelChanges(req.changes);
      const plan = planMigration(this.kind, changes, await this.migrationFacts(database, changes));
      return {
        database,
        fingerprint: JSON.stringify(['migration', database, changes]),
        shape: {
          ...base,
          statements: changes.map((c) => ({ kinds: changeKindsOf(c), tables: [c.kind === 'addTable' ? `${c.table.schema}.${c.table.name}` : `${c.schema}.${c.table}`] })),
          rows: null,
          rowsHow: 'unknown',
          migration: true,
          index: changes.some((c) => c.kind === 'addIndex'),
          // Every index on an existing table built ONLINE or CONCURRENTLY (a new table's are built with it, empty).
          online: plan.steps.every((st) => st.change.kind !== 'addIndex' || st.after.length > 0 || st.text.startsWith('On a new table')),
          name: database,
        },
      };
    }
    if (req.kind === 'definition') {
      const ch = (req.change ?? {}) as SqlDefinitionChange;
      const kind = ch.kind;
      const sql = this.definitionToApply(kind, typeof ch.text === 'string' ? ch.text : '');
      const c = classifySql(this.kind, sql);
      return {
        database: name(ch.database, 'The database'),
        fingerprint: JSON.stringify(['definition', ch.database, ch.schema, ch.name, sql]),
        shape: { ...base, statements: c.statements.map((st) => ({ kinds: st.kinds ?? [], tables: [`${ch.schema}.${ch.name}`] })), rows: null, rowsHow: 'unknown', name: name(ch.name, 'The name') },
      };
    }
    const text = typeof req.text === 'string' ? req.text.slice(0, 1_000_000) : '';
    // An empty text asks only whether rules apply (and the glass): no database needed.
    const database = text.trim() ? name(req.database, 'The database') : typeof req.database === 'string' ? req.database : '';
    const c = classifySql(this.kind, text);
    const statements = c.statements.filter((st) => (st.kinds ?? []).length > 0 || st.kind === 'unknown').map((st) => ({ kinds: st.kinds ?? ['other'], tables: st.tables, ...(st.noWhere ? { noWhere: true } : {}) }));
    const kinds = changeKinds(c);
    let rows: number | null = null;
    if (kinds.some((k) => k === 'update' || k === 'delete' || k === 'merge' || k === 'insert') && statements.length === 1) {
      rows = await this.driver.plan(database, text, []).then(
        (p) => estimatedRows(this.kind, p),
        () => null,
      );
    }
    const table = statements[0]?.tables[0];
    const info: ChangeInfo = {
      database,
      fingerprint: JSON.stringify(['console', database, text]),
      shape: {
        ...base,
        statements,
        rows,
        rowsHow: rows === null ? 'unknown' : 'plan',
        index: /\bCREATE\s+(UNIQUE\s+)?(CLUSTERED\s+|NONCLUSTERED\s+)?INDEX\b/i.test(text),
        online: this.kind === 'postgres' ? /\bCONCURRENTLY\b/i.test(text) : /\bONLINE\s*=\s*ON\b/i.test(text),
        name: table ? table.split('.').pop()! : database,
      },
    };
    if (withCopy && kinds.some((k) => k === 'update' || k === 'delete')) {
      const target = copyTarget(this.kind, text);
      if (!target) info.copy = { error: 'Ridestack can’t tell which rows this changes, to copy them before: write it as one UPDATE … SET … WHERE … or DELETE FROM … WHERE … on one table.' };
      else {
        const parts = target.table.split('.');
        const tname = parts[parts.length - 1];
        const schema = parts.length > 1 ? parts[parts.length - 2] : this.defaultSchema();
        try {
          const details = await this.table(database, schema, tname);
          info.copy = { details, from: target.from, where: target.where, kind: kinds.includes('delete') ? 'delete' : 'update' };
        } catch {
          info.copy = { error: `Ridestack can’t read ${schema}.${tname} to copy its rows before.` };
        }
      }
    }
    return info;
  }

  /** The query that copies a console change's rows before it runs: every column as exact text. */
  copyQuery(copy: { details: SqlTableDetails; from: string; where: string }): string {
    // In full: the copy is what puts the rows back.
    return `SELECT ${copy.details.columns.map((c) => asText(this.kind, c, true)).join(', ')} FROM ${copy.from} WHERE ${copy.where}`;
  }

  /** The login that writes, checked by signing in: a SQL login or a PostgreSQL role with a password. */
  async setWriteLogin(user: string, password: string): Promise<void> {
    const u = name(user, 'The login', 256);
    const p = typeof password === 'string' ? password.slice(0, 1024) : '';
    const secret: SqlSecret =
      this.secret.broker === 'sqlserver' ? { ...this.secret, auth: 'sql', user: u, password: p } : { ...this.secret, auth: 'password', user: u, password: p };
    const driver = driverOf(secret);
    try {
      await driver.connect();
    } finally {
      await driver.dispose().catch(() => undefined);
    }
    await this.writer?.dispose().catch(() => undefined);
    this.writer = driver;
  }

  writeLoginReady(): boolean {
    return this.writer !== null;
  }

  /** The write login's driver; its connections close after each change (closeWriter). */
  writeDriver(): SqlDriver | null {
    return this.writer;
  }

  closeWriter(): void {
    void this.writer?.dispose().catch(() => undefined);
  }

  /** The ticket that puts a copy before back: deleted rows inserted again, changed rows set back, by key. */
  async restoreTicket(copy: CopyBefore): Promise<SqlTicket> {
    const details = await this.fresh(copy.database, copy.schema, copy.table);
    const keyNames = details.key ?? [];
    if (keyNames.length === 0) throw new BrokerError(`${details.name} has no key: its rows can’t be put back one by one.`, 'refused');
    const at = (row: (string | null)[], col: string): string | null => {
      const i = copy.columns.indexOf(col);
      return i < 0 ? null : row[i];
    };
    const edits: SqlEdit[] = copy.rows.map((r) => {
      if (r.kind === 'delete') {
        const cols = insertableColumns(details, true).filter((c) => copy.columns.includes(c.name));
        return { kind: 'insert', values: cols.map((c) => ({ column: c.name, value: at(r.values, c.name) })), exact: true, withIdentity: cols.some((c) => c.identity) };
      }
      const cols = insertableColumns(details).filter((c) => !keyNames.includes(c.name) && copy.columns.includes(c.name));
      return { kind: 'update', key: keyNames.map((k) => at(r.values, k)), set: cols.map((c) => ({ column: c.name, value: at(r.values, c.name) })), exact: true };
    });
    if (edits.length === 0) throw new BrokerError('The copy holds no row.', 'refused');
    return { database: copy.database, schema: copy.schema, table: copy.table, edits };
  }

  // ─── The Model and its migrations (lot 4, 12A) ──────────────────────────────────────────

  /** The database's schema as the Model shows it: its tables (MODEL_TABLES at most), their columns, keys, indexes and rows. */
  async model(database: string): Promise<SqlModel> {
    const db = name(database, 'The database');
    const tables = (await this.driver.objects(db)).filter((o) => o.kind === 'table');
    const shown = tables.slice(0, MODEL_TABLES);
    // Every table's details in a few queries (not four per table), read fresh, kept for the Data tab too.
    const details = await this.driver.tables(db, shown.map((o) => ({ schema: o.schema, name: o.name })));
    const at = Date.now();
    const byName = new Map<string, SqlTableDetails>();
    for (const d of details) {
      byName.set(`${d.schema}\u0000${d.name}`, d);
      this.tables.set([db, d.schema, d.name].join('\u0000'), { at, details: Promise.resolve(d) });
    }
    const out: SqlModelTable[] = [];
    for (const o of shown) {
      const d = byName.get(`${o.schema}\u0000${o.name}`);
      // Gone since it was listed: left out.
      if (!d) continue;
      const t = tableFromDetails(d);
      out.push(o.rows !== undefined && o.rows >= 0 ? { ...t, rows: o.rows } : t);
    }
    return { engine: this.kind, tables: out, ...(tables.length > shown.length ? { more: tables.length - shown.length } : {}) };
  }

  /**
   * What the risks of a ticket are read from: the rows of the tables it changes (counted when the
   * statistics don't say and the table is small), the NULLs of the columns becoming NOT NULL,
   * and what the server can do ONLINE.
   */
  async migrationFacts(database: string, changesIn: unknown, listed?: SqlObject[]): Promise<SqlMigrationFacts> {
    const db = name(database, 'The database');
    const changes = checkModelChanges(changesIn);
    const objects = listed ?? (await this.driver.objects(db));
    const engine = this.kind;
    const rows: Record<string, number> = {};
    const nulls: Record<string, number> = {};
    const touched = new Map<string, { schema: string; table: string }>();
    for (const c of changes) if (c.kind !== 'addTable') touched.set(`${c.schema}.${c.table}`, { schema: c.schema, table: c.table });
    for (const [key, { schema, table }] of touched) {
      const o = objects.find((x) => x.kind === 'table' && x.schema.toLowerCase() === schema.toLowerCase() && x.name.toLowerCase() === table.toLowerCase());
      if (!o) continue;
      if (o.rows !== undefined && o.rows >= 0) rows[key] = o.rows;
      else if ((o.sizeKb ?? 0) < 100 * 1024) {
        const r = await this.driver.query(db, `SELECT COUNT(*) FROM ${qualified(engine, o.schema, o.name)}`, [], { long: true }).catch(() => null);
        if (r?.rows[0]) rows[key] = Number(r.rows[0][0]);
      }
    }
    for (const c of changes) {
      if (c.kind !== 'alterColumn' || !c.from.nullable || c.to.nullable) continue;
      const r = await this.driver.query(db, `SELECT COUNT(*) FROM ${qualified(engine, c.schema, c.table)} WHERE ${quoteIdent(engine, c.to.name)} IS NULL`, [], { long: true }).catch(() => null);
      if (r?.rows[0]) nulls[`${c.schema}.${c.table}.${c.to.name}`] = Number(r.rows[0][0]);
    }
    return { rows, nulls, ...this.serverFacts() };
  }

  /** What the server builds without blocking: ONLINE indexes (SQL Server Enterprise, Developer, Azure SQL; PostgreSQL's CONCURRENTLY), constant defaults as metadata. */
  serverFacts(): { online: boolean; metadataDefaults: boolean } {
    const s = this.server;
    const words = `${s?.edition ?? ''} ${s?.product ?? ''}`;
    const pgMajor = Number(/PostgreSQL (\d+)/.exec(s?.product ?? '')?.[1] ?? 0);
    const enterprise = this.kind === 'sqlserver' && (!!s?.azure || /enterprise|developer|azure/i.test(words));
    return { online: this.kind === 'postgres' || enterprise, metadataDefaults: this.kind === 'postgres' ? pgMajor >= 11 : enterprise };
  }

  /** EF Core's __EFMigrationsHistory or Flyway's flyway_schema_history in the database, read; null when it has neither. */
  async migrationHistory(database: string): Promise<SqlMigrationHistory | null> {
    const db = name(database, 'The database');
    const engine = this.kind;
    const found = await this.driver.query(
      db,
      engine === 'sqlserver'
        ? "SELECT s.name, t.name FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id WHERE t.name IN ('__EFMigrationsHistory', 'flyway_schema_history') ORDER BY CASE WHEN s.name = 'dbo' THEN 0 ELSE 1 END"
        : "SELECT table_schema, table_name FROM information_schema.tables WHERE table_name IN ('__EFMigrationsHistory', 'flyway_schema_history') AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY CASE WHEN table_schema = current_schema() THEN 0 ELSE 1 END",
      [],
    );
    const pick = (t: string): { schema: string; table: string } | null => {
      const r = found.rows.find((x) => String(x[1]) === t);
      return r ? { schema: String(r[0]), table: t } : null;
    };
    const ef = pick('__EFMigrationsHistory');
    const fw = pick('flyway_schema_history');
    if (ef) {
      const table = qualified(engine, ef.schema, ef.table);
      const r = await this.driver.query(db, `SELECT ${quoteIdent(engine, 'MigrationId')} FROM ${table} ORDER BY 1`, []);
      return { tool: 'ef', table: `${ef.schema}.${ef.table}`, entries: r.rows.slice(0, 5000).map((x) => ({ id: String(x[0]), success: true })) };
    }
    if (fw) {
      const table = qualified(engine, fw.schema, fw.table);
      const r = await this.driver.query(db, `SELECT version, description, script, checksum, success, installed_on FROM ${table} WHERE version IS NOT NULL ORDER BY installed_rank`, []);
      return {
        tool: 'flyway',
        table: qualified(engine, fw.schema, fw.table),
        entries: r.rows.slice(0, 5000).map((x) => ({
          id: String(x[0]),
          description: String(x[1] ?? ''),
          script: String(x[2] ?? ''),
          checksum: x[3] === null || x[3] === undefined ? null : Number(x[3]),
          success: x[4] === true || x[4] === 1 || x[4] === '1' || x[4] === 't',
          ...(x[5] ? { at: String(toSqlValue(x[5])) } : {}),
        })),
      };
    }
    return null;
  }

  /** The tables a ticket changes, read now, as a model: its changes must fit them. */
  private async modelOf(database: string, changes: SqlModelChange[], objects: SqlObject[]): Promise<SqlModel> {
    const found: SqlObject[] = [];
    const seen = new Set<string>();
    for (const c of changes) {
      const { schema, name: table } = c.kind === 'addTable' ? { schema: c.table.schema, name: c.table.name } : { schema: c.schema, name: c.table };
      const key = `${schema}.${table}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const o = objects.find((x) => x.kind === 'table' && x.schema.toLowerCase() === schema.toLowerCase() && x.name.toLowerCase() === table.toLowerCase());
      if (o) found.push(o);
    }
    // Their details in a few queries (not four per table), read fresh, kept for the Data tab too.
    const details = found.length > 0 ? await this.driver.tables(database, found.map((o) => ({ schema: o.schema, name: o.name }))) : [];
    const at = Date.now();
    const byName = new Map(details.map((d) => [`${d.schema}\u0000${d.name}`, d]));
    const tables: SqlModelTable[] = [];
    for (const o of found) {
      const d = byName.get(`${o.schema}\u0000${o.name}`);
      // Gone since it was listed: left out, so the changes that name it don't fit the model.
      if (!d) continue;
      this.tables.set([database, d.schema, d.name].join('\u0000'), { at, details: Promise.resolve(d) });
      tables.push(tableFromDetails(d));
    }
    return { engine: this.kind, tables };
  }

  /**
   * A migration ticket of the Model (12A), tried or applied on the write connection: its
   * statements in one transaction (rolled back for a dry run, or at the first error), then what
   * can't run in one (ONLINE, CONCURRENTLY, a key's check), each on its own. Ridestack writes the
   * script itself from the changes, checked against the tables as they are now.
   */
  async applyMigration(input: unknown, gate?: ChangeGate): Promise<SqlMigrationResult> {
    const r = (input ?? {}) as Record<string, unknown>;
    const database = name(r.database, 'The database');
    const dryRun = r.dryRun === true;
    const changes = checkModelChanges(r.changes);
    // Listed once, for the model and for the facts.
    let objects: SqlObject[];
    try {
      objects = await this.driver.objects(database);
      checkChangesOn(await this.modelOf(database, changes, objects), changes);
    } catch (err) {
      throw new BrokerError(`The database changed since the Model read it: ${(err as Error).message} Read the model again.`, 'refused');
    }
    const plan: MigrationPlan = planMigration(this.kind, changes, await this.migrationFacts(database, changes, objects));
    const fingerprint = JSON.stringify(['migration', database, changes]);
    const all = [...plan.inside, ...plan.after];
    await gate?.before({ statements: all, fingerprint, dryRun, database });
    const driver = gate?.driver() ?? this.driver;
    const started = Date.now();
    let at = 0;
    let failed: SqlMigrationResult['failed'];
    try {
      if (plan.inside.length > 0) {
        await driver.transaction(
          database,
          async (exec) => {
            for (const [i, st] of plan.inside.entries()) {
              at = i;
              await exec(st, []);
            }
            return null;
          },
          () => !dryRun,
        );
      }
    } catch (err) {
      failed = { index: at, statement: plan.inside[at] ?? '', message: serverWords(err) };
    }
    if (dryRun || failed) {
      gate?.done?.();
      const ms = Date.now() - started;
      if (failed) return { mode: 'stopped', statements: at, failed, ms, ...(plan.after.length ? { notTried: plan.after.length } : {}) };
      return { mode: 'dryRun', statements: plan.inside.length, ms, ...(plan.after.length ? { notTried: plan.after.length } : {}), dryRunId: this.noteDryRun(fingerprint, 0) };
    }
    // After COMMIT: each on its own; PostgreSQL's CONCURRENTLY outside any transaction.
    for (const [i, st] of plan.after.entries()) {
      try {
        if (this.kind === 'postgres' && /\bCONCURRENTLY\b/i.test(st)) {
          const raw = await driver.runWrite(database, st, `mig${randomUUID().slice(0, 8)}`, 0, () => true, { autocommit: true });
          if (raw.failed) throw new Error(raw.messages.find((m) => m.kind === 'error')?.text ?? 'It failed.');
        } else {
          await driver.transaction(
            database,
            async (exec) => {
              await exec(st, []);
              return null;
            },
            () => true,
          );
        }
      } catch (err) {
        failed = { index: plan.inside.length + i, statement: st, message: serverWords(err) };
        break;
      }
    }
    const ms = Date.now() - started;
    const kept = failed ? failed.index : all.length;
    const change: SqlChangeResult = { mode: 'applied', rows: 0, conflicts: [], ms };
    try {
      await gate?.after({ result: change, statements: all.slice(0, kept) });
    } finally {
      gate?.done?.();
      this.changed(database);
      for (const c of changes) {
        const t = c.kind === 'addTable' ? { schema: c.table.schema, name: c.table.name } : { schema: c.schema, name: c.table };
        this.tables.delete([database, t.schema, t.name].join('\u0000'));
      }
    }
    return { mode: 'applied', statements: kept, ...(failed ? { failed } : {}), ms, ...(change.journalId ? { journalId: change.journalId } : {}) };
  }

  // ─── Activity and health (lot 5, 7A) ─────────────────────────────────────────────────────

  /** The monitor's driver, opened once; its database (the connection's own), and the rights its login was found to have. */
  private async monitorOf(): Promise<{ driver: SqlDriver; home: string; rights: MonitorRights }> {
    if (!this.monitor) {
      const driver = driverOf(this.secret);
      const ready = driver.connect().then((s) => s.database);
      this.monitor = { driver, ready, rights: new RightsCache() };
      ready.catch(() => {
        if (this.monitor?.driver === driver) this.monitor = null;
        void driver.dispose().catch(() => undefined);
      });
    }
    const m = this.monitor;
    return { driver: m.driver, home: await m.ready, rights: m.rights };
  }

  /** The departures board: every session, the traffic jams, the waits. `fresh`: the login's rights are read again. */
  async activity(database?: unknown, fresh = false): Promise<SqlActivity> {
    const m = await this.monitorOf();
    const target = typeof database === 'string' && database ? name(database, 'The database') : m.home;
    return readActivity(m.driver, this.kind, target, m.rights, fresh);
  }

  /** What a cancel or a kill would undo, read now. */
  async killPreview(idIn: unknown, actionIn: unknown): Promise<SqlKillPreview> {
    const id = checkSessionId(idIn);
    const action: SqlKillAction = actionIn === 'cancel' ? 'cancel' : 'kill';
    return killPreview(this.kind, action, id, await this.activity(undefined, true));
  }

  /**
   * Cancels or kills a session: read again first (refused if it is the server's, this tab's own,
   * gone), `before` lets the environment's rules decide, then the statement runs on the monitor's
   * connection, or the write login's where the rules ask for one.
   */
  async kill(idIn: unknown, actionIn: unknown, before: (preview: SqlKillPreview) => Promise<SqlDriver | null>): Promise<SqlKillResult> {
    const preview = await this.killPreview(idIn, actionIn);
    if (preview.refused) throw new BrokerError(preview.refused, 'refused');
    const writer = await before(preview);
    const m = await this.monitorOf();
    await runKill(writer ?? m.driver, this.kind, m.home, preview.action, preview.session.id);
    return { done: true, text: killDoneText(this.kind, preview.action, preview.session, preview.session.id) };
  }

  /** The health check of a database and its server. */
  async health(database: unknown): Promise<SqlHealth> {
    const m = await this.monitorOf();
    const db = typeof database === 'string' && database ? name(database, 'The database') : m.home;
    const activity = await readActivity(m.driver, this.kind, db, m.rights, true);
    const facts = await readHealthFacts(m.driver, this.kind, m.home, db, activity);
    return { at: Date.now(), database: db, checks: healthChecks(facts) };
  }

  async dispose(): Promise<void> {
    this.catalogs.clear();
    this.tunes.clear();
    await this.writer?.dispose().catch(() => undefined);
    await this.monitor?.driver.dispose().catch(() => undefined);
    await this.driver.dispose();
  }
}

/** A server's error in words: tedious gives several at once as an AggregateError, its message empty. */
function serverWords(err: unknown): string {
  const e = err as { message?: unknown; errors?: unknown };
  const own = typeof e.message === 'string' ? e.message.trim() : '';
  const inner = Array.isArray(e.errors) ? e.errors.map((x) => String((x as { message?: unknown })?.message ?? x)).filter(Boolean) : [];
  return [own, ...inner].filter(Boolean).join(' ') || String(err);
}

/** What the window says the user did before a change, checked. */
export function checkConsent(v: unknown): import('../../shared/types').SqlConsent {
  const o = (v ?? {}) as Record<string, unknown>;
  const str = (x: unknown, max: number): string | undefined => (typeof x === 'string' && x ? x.slice(0, max) : undefined);
  const typedName = str(o.typedName, 256);
  const reason = str(o.reason, 2000);
  const dryRunId = str(o.dryRunId, 64);
  const askId = str(o.askId, 64);
  return {
    ...(typedName ? { typedName } : {}),
    ...(reason ? { reason } : {}),
    ...(dryRunId ? { dryRunId } : {}),
    ...(askId ? { askId } : {}),
    ...(o.beltOverride === true ? { beltOverride: true } : {}),
    ...(typeof o.allowRows === 'number' && o.allowRows > 0 ? { allowRows: Math.min(Math.round(o.allowRows), 100_000_000) } : {}),
  };
}

/** Whether anything answers at host:port within 5 s (the Verify step's first check). */
function reach(host: string, port: number): Promise<{ ok: boolean; ms: number; error?: string }> {
  const started = Date.now();
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean, error?: string): void => {
      socket.destroy();
      resolve({ ok, ms: Date.now() - started, ...(error ? { error } : {}) });
    };
    socket.setTimeout(5000, () => done(false, 'no answer within 5 s'));
    socket.once('connect', () => done(true));
    socket.once('error', (e: NodeJS.ErrnoException) => done(false, e.code === 'ENOTFOUND' ? 'this name isn’t known (DNS)' : e.code === 'ECONNREFUSED' ? 'the connection was refused' : e.code ?? e.message));
  });
}

const sqlName = (engine: SqlEngine, n: string): string => (engine === 'sqlserver' ? `[${n.replace(/]/g, ']]')}]` : `"${n.replace(/"/g, '""')}"`);

/** Lists an Azure SQL / PostgreSQL server's databases via ARM when the user signed in with Entra ID. */
async function discoverArmDatabases(secret: SqlSecret): Promise<string[] | undefined> {
  if (secret.auth !== 'entra' || !secret.accountId || !secret.tenantId) return undefined;
  const host = (secret.broker === 'sqlserver' ? secret.server : secret.host).toLowerCase();
  try {
    return await armDatabasesForServer(secret.accountId, secret.tenantId, secret.broker, host, secret.resourceId);
  } catch {
    return undefined;
  }
}

/** Read the server catalog, with Azure discovery for accounts that cannot list it in SQL. */
export async function discoverSqlServerDatabases(secret: SqlServerSecret): Promise<SqlDatabase[]> {
  const azure = isAzureSqlHost(secret.server);
  const service = new SqlService({ ...secret, databaseScope: undefined, database: azure ? 'master' : undefined });
  let databases: SqlDatabase[] = [];
  let failure: unknown;
  try {
    await service.connect();
    databases = await service.databases();
  } catch (e) {
    failure = e;
  } finally {
    await service.dispose().catch(() => undefined);
  }
  if (azure && !databases.some((d) => !d.system && !d.state)) {
    const names = await discoverArmDatabases(secret);
    if (names?.length) return names.map((name) => ({ name }));
  }
  if (failure) throw failure;
  return databases;
}

/** The checks of the connection being made (14A, Verify): reached, TLS, firewall, login, user in the database, rights. */
export async function checkSqlConnection(secret: SqlSecret): Promise<SqlCheckReport> {
  const steps: SqlCheckStep[] = [];
  const engine = secret.broker;
  const host = engine === 'sqlserver' ? secret.server : secret.host;
  const port = engine === 'sqlserver' ? (secret.port ?? (secret.instance ? 0 : SQLSERVER_PORT)) : (secret.port ?? POSTGRES_PORT);
  const azure = engine === 'sqlserver' ? isAzureSqlHost(host) : isAzurePostgresHost(host);
  const portal = secret.resourceId ? `https://portal.azure.com/#resource${secret.resourceId}/networking` : undefined;
  const explicitDb = Boolean(secret.database?.trim());
  const database = secret.database || (engine === 'sqlserver' ? 'master' : 'postgres');
  const scope = engine === 'sqlserver' ? secret.databaseScope : undefined;
  const armPromise = scope === undefined ? discoverArmDatabases(secret) : Promise.resolve(undefined);

  if (ENTRA_TEST && secret.auth === 'entra') {
    const armDbs = await armPromise;
    if (armDbs && armDbs.length > 0) {
      const who = secret.username || 'sam@contoso.com';
      if (!explicitDb) {
        return {
          steps: [
            { id: 'reach', status: 'ok', title: 'The server answers', detail: `${host}:${port || 1433} in 18 ms` },
            { id: 'tls', status: 'ok', title: 'Encrypted', detail: 'TLSv1.2' },
            { id: 'firewall', status: 'ok', title: 'The firewall lets you in' },
            { id: 'login', status: 'ok', title: 'Token accepted by the server', detail: who },
            {
              id: 'database',
              status: 'warn',
              title: 'Pick a database to enter',
              detail: `${who} is a contained database user (not in ${database}). Pick a database above to verify your access and rights.`,
            },
            { id: 'rights', status: 'skip', title: skipTitle('rights') },
          ],
          needsDatabase: true,
          databases: armDbs,
          databaseSource: 'arm',
        };
      }
      const rights = { read: true, write: true, ddl: false, admin: false, showplan: true };
      return {
        steps: [
          { id: 'reach', status: 'ok', title: 'The server answers', detail: `${host}:${port || 1433} in 18 ms` },
          { id: 'tls', status: 'ok', title: 'Encrypted', detail: 'TLSv1.2' },
          { id: 'firewall', status: 'ok', title: 'The firewall lets you in' },
          {
            id: 'login',
            status: 'ok',
            title: 'Signed in',
            detail: `${who} · ${engine === 'sqlserver' ? 'Microsoft SQL Azure' : 'PostgreSQL 16.4'}`,
          },
          { id: 'database', status: 'ok', title: 'The user is in the database', detail: secret.database! },
          { id: 'rights', status: 'ok', title: 'Rights', detail: 'Read · Write' },
        ],
        info: {
          engine,
          azure,
          server: host,
          database: secret.database!,
          user: who,
          product: engine === 'sqlserver' ? 'Microsoft SQL Azure (RTM) - 12.0.2000.8' : 'PostgreSQL 16.4',
          tls: { on: true, version: 'TLSv1.2' },
          rights,
        },
        databases: armDbs,
        databaseSource: 'arm',
      };
    }
  }

  if (port) {
    const r = await reach(host, port);
    steps.push(
      r.ok
        ? { id: 'reach', status: 'ok', title: 'The server answers', detail: `${host}:${port} in ${r.ms} ms` }
        : { id: 'reach', status: 'fail', title: 'The server doesn’t answer', detail: `${host}:${port}: ${r.error}. Check the address and the port, a VPN, or that the server runs.` },
    );
    if (!r.ok) {
      for (const id of ['tls', 'firewall', 'login', 'database', 'rights'] as const) steps.push({ id, status: 'skip', title: skipTitle(id) });
      return { steps };
    }
  } else steps.push({ id: 'reach', status: 'skip', title: 'Named instance', detail: `${host}\\${engine === 'sqlserver' ? secret.instance : ''}: its port comes from SQL Server Browser.` });
  // An Entra ID token Ridestack gets itself: who it signs in as, or why there is none.
  let identity: TokenIdentity | null = null;
  if (engine === 'sqlserver' && SQLSERVER_TOKEN_AUTHS.includes(secret.auth)) {
    try {
      const source = sqlTokenSource(secret);
      if (!source) throw new Error('This sign-in is incomplete.');
      identity = tokenIdentity(await source());
      const answered = source.identity()?.source;
      if (identity && answered) identity.source = answered;
    } catch (e) {
      for (const id of ['tls', 'firewall'] as const) steps.push({ id, status: 'skip', title: skipTitle(id) });
      steps.push({ id: 'login', status: 'fail', title: 'Microsoft Entra ID gave no token', detail: (e as Error)?.message ?? String(e) });
      for (const id of ['database', 'rights'] as const) steps.push({ id, status: 'skip', title: skipTitle(id) });
      return { steps };
    }
  }
  const windowsUser = process.env.USERDOMAIN && process.env.USERNAME ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : process.env.USERNAME;
  const who =
    engine === 'sqlserver'
      ? secret.auth === 'entra'
        ? secret.username
        : SQLSERVER_TOKEN_AUTHS.includes(secret.auth)
          ? identity?.name
          : secret.auth === 'windows'
            ? windowsUser
            : secret.user
      : secret.user;
  const service = new SqlService(secret);
  try {
    const info = await service.connect();
    const tdsDbs = scope === undefined ? await service
      .databases()
      .then((list) => list.filter((d) => !d.system && !d.state).map((d) => d.name))
      .catch(() => undefined) : undefined;
    const armDbs = await armPromise;
    const databases = tdsDbs && tdsDbs.length > 0 ? tdsDbs : armDbs;
    const databaseSource = tdsDbs && tdsDbs.length > 0 ? ('tds' as const) : armDbs && armDbs.length > 0 ? ('arm' as const) : undefined;
    steps.push({ id: 'tls', status: info.tls.on ? 'ok' : 'warn', title: info.tls.on ? 'Encrypted' : 'Not encrypted', detail: info.tls.on ? (info.tls.version ?? 'TLS') : engine === 'sqlserver' ? 'What goes through the network can be read: choose Mandatory or Strict for a server outside this computer.' : 'What goes through the network can be read: choose require or verify-full for a server outside this computer.' });
    steps.push({ id: 'firewall', status: 'ok', title: 'The firewall lets you in' });
    steps.push({ id: 'login', status: 'ok', title: 'Signed in', detail: `${info.user} · ${info.product}${identity?.source && identity.source !== 'Windows' ? ` · through ${identity.source}` : ''}` });
    steps.push({ id: 'database', status: 'ok', title: 'The user is in the database', detail: info.database });
    const r = info.rights;
    const pips = [r.read && 'Read', r.write && 'Write', r.ddl && 'DDL', r.admin && 'Admin'].filter(Boolean).join(' · ') || 'none';
    steps.push({
      id: 'rights',
      status: r.read ? 'ok' : 'warn',
      title: r.read ? 'Rights' : 'No right to read',
      detail: `${pips}${engine === 'sqlserver' && !r.showplan ? '. Without SHOWPLAN, the plan’s gauge stays quiet.' : ''}`,
    });
    return {
      steps,
      info,
      ...(databases && databases.length > 0 ? { databases, databaseSource } : {}),
    };
  } catch (err) {
    const armDbs = await armPromise;
    const e = err as { message?: string; number?: number; code?: string };
    const text = e.message ?? String(err);
    const tlsProblem = /certificate|self[- ]signed|SSL|TLS|ssl/i.test(text) && !/does not support SSL/i.test(text);
    const firewall = e.number === 40615 || /not allowed to access the server|no pg_hba\.conf entry/i.test(text);
    // A server that takes no token of this directory (no Entra ID admin, another tenant) refuses the
    // login itself: not a matter of users in a database.
    const tokenRefused = engine === 'sqlserver' && /not (currently )?configured to accept this token|Azure Active Directory only|Entra ID admin/i.test(text);
    const noUser =
      !tokenRefused &&
      ((engine === 'sqlserver' && (e.number === 4060 || e.number === 916 || /token-identified principal/i.test(text))) ||
        (engine === 'postgres' && (/role ".*" does not exist/i.test(text) || e.code === '3D000' || /permission denied for database/i.test(text))));
    const login = !noUser && (e.number === 18456 || e.code === 'ELOGIN' || e.code === '28P01' || /password authentication failed|Login failed/i.test(text));
    const ip = /IP address '([^']+)'/.exec(text)?.[1] ?? /host "([^"]+)"/.exec(text)?.[1];
    const push = (id: SqlCheckStep['id'], step: Omit<SqlCheckStep, 'id'>): void => {
      steps.push({ id, ...step });
    };
    push('tls', tlsProblem ? { status: 'fail', title: 'TLS failed', detail: `${text} For a local server with its own certificate, tick Trust the server certificate in Options ».` } : { status: 'skip', title: 'Encryption' });
    if (tlsProblem) {
      for (const id of ['firewall', 'login', 'database', 'rights'] as const) push(id, { status: 'skip', title: skipTitle(id) });
      return { steps };
    }
    push(
      'firewall',
      firewall
        ? {
            status: 'fail',
            title: 'The firewall refuses this computer',
            detail: `${ip ? `Your address ${ip} isn’t allowed. ` : ''}Add it to the server’s firewall rules${azure ? ' in the Azure portal (Networking)' : ''}.`,
            ...(portal ? { fix: { kind: 'link', label: 'Open Networking in the Azure portal', url: portal } } : {}),
          }
        : { status: login || noUser ? 'ok' : 'skip', title: login || noUser ? 'The firewall lets you in' : skipTitle('firewall') },
    );
    if (firewall) {
      for (const id of ['login', 'database', 'rights'] as const) push(id, { status: 'skip', title: skipTitle(id) });
      return { steps };
    }
    const isEntra = secret.auth === 'entra' || (engine === 'sqlserver' && SQLSERVER_TOKEN_AUTHS.includes(secret.auth));
    const masterRefused = !explicitDb && isEntra && noUser;
    if (masterRefused) {
      push('login', { status: 'ok', title: 'Token accepted by the server', ...(who ? { detail: who } : {}) });
      push('database', {
        status: scope === 'server' ? 'fail' : 'warn',
        title: scope === 'server' ? 'The server catalog requires access to the starting database' : 'Pick a database to enter',
        detail: `${who ?? 'This principal'} could not open ${database}. ${scope === 'server' ? 'Go back and choose specific databases.' : 'Pick a database above to verify your access and rights.'}`,
      });
      push('rights', { status: 'skip', title: skipTitle('rights') });
      return {
        steps,
        needsDatabase: true,
        ...(armDbs && armDbs.length > 0 ? { databases: armDbs, databaseSource: 'arm' as const } : {}),
      };
    }
    push('login', login ? { status: 'fail', title: 'Signing in failed', detail: text } : noUser ? { status: 'ok', title: 'Signed in' } : { status: 'fail', title: 'Couldn’t connect', detail: text });
    if (noUser && who) {
      const script =
        engine === 'sqlserver'
          ? secret.auth === 'entra' || SQLSERVER_TOKEN_AUTHS.includes(secret.auth)
            ? identity?.app && identity.objectId
              ? `-- In ${database}, as its Entra ID admin (the app's service principal, by its object ID):\nCREATE USER ${sqlName(engine, who)} FROM EXTERNAL PROVIDER WITH OBJECT_ID = '${identity.objectId}';\nALTER ROLE db_datareader ADD MEMBER ${sqlName(engine, who)};`
              : `-- In ${database}, as its Entra ID admin:\nCREATE USER ${sqlName(engine, who)} FROM EXTERNAL PROVIDER;\nALTER ROLE db_datareader ADD MEMBER ${sqlName(engine, who)};`
            : secret.auth === 'windows'
              ? `-- As the server's admin:\nCREATE LOGIN ${sqlName(engine, who)} FROM WINDOWS;\n-- Then in ${database}:\nCREATE USER ${sqlName(engine, who)} FOR LOGIN ${sqlName(engine, who)};\nALTER ROLE db_datareader ADD MEMBER ${sqlName(engine, who)};`
              : `-- In ${database}, as its admin:\nCREATE USER ${sqlName(engine, who)} FOR LOGIN ${sqlName(engine, who)};\nALTER ROLE db_datareader ADD MEMBER ${sqlName(engine, who)};`
          : azure && secret.auth === 'entra'
            ? `-- In postgres, as the Entra ID admin:\nSELECT * FROM pgaadauth_create_principal('${who.replace(/'/g, "''")}', false, false);\n-- Then in ${database}:\nGRANT CONNECT ON DATABASE ${sqlName(engine, database)} TO ${sqlName(engine, who)};\nGRANT USAGE ON SCHEMA public TO ${sqlName(engine, who)};\nGRANT SELECT ON ALL TABLES IN SCHEMA public TO ${sqlName(engine, who)};`
            : `-- As the server's admin:\nCREATE ROLE ${sqlName(engine, who)} LOGIN PASSWORD '…';\nGRANT CONNECT ON DATABASE ${sqlName(engine, database)} TO ${sqlName(engine, who)};\n-- Then in ${database}:\nGRANT USAGE ON SCHEMA public TO ${sqlName(engine, who)};\nGRANT SELECT ON ALL TABLES IN SCHEMA public TO ${sqlName(engine, who)};`;
      push('database', {
        status: 'fail',
        title: e.code === '3D000' ? `${database} doesn’t exist` : engine === 'sqlserver' ? `${database} doesn’t let ${who} in` : `${who} isn’t a user of ${database}`,
        // SQL Server says the same when the database has another name: both are said.
        detail:
          engine === 'sqlserver'
            ? `Either no database is called ${database} on this server (check its name, with its suffix), or neither ${who} nor a group of theirs is a user of it. ${text}`
            : text,
        ...(e.code === '3D000' ? {} : { fix: { kind: 'script', label: 'Give this script to the database’s admin', text: script } }),
      });
    } else push('database', { status: 'skip', title: skipTitle('database') });
    push('rights', { status: 'skip', title: skipTitle('rights') });
    return {
      steps,
      ...(armDbs && armDbs.length > 0 ? { databases: armDbs, databaseSource: 'arm' as const } : {}),
    };
  } finally {
    await service.dispose().catch(() => undefined);
  }
}

function skipTitle(id: SqlCheckStep['id']): string {
  return { reach: 'The server', tls: 'Encryption', firewall: 'The firewall', login: 'Signing in', database: 'The user in the database', rights: 'Rights' }[id];
}
