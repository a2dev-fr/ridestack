// PostgreSQL through pg (feature sql; stand-in postgres.off.ts). A connection belongs to one
// database: per database one for the tree, one for the Data tab, one for the long reads, one for
// the console, one that writes (opened when first asked; all but the home database's tree one are
// closed after 5 minutes unused). Every value comes as the server's text (dates and numbers exact), but booleans and
// small numbers. The console runs in a READ ONLY transaction, a first query run so it can't turn
// read-write.
import pg from 'pg';
import type { ConnectionOptions } from 'node:tls';
import type {
  PostgresSecret,
  SqlCatalog,
  SqlColumn,
  SqlDatabase,
  SqlDescribeResult,
  SqlForeignKey,
  SqlIndex,
  SqlObject,
  SqlObjectKind,
  SqlResultColumn,
  SqlResultSet,
  SqlRunMessage,
  SqlSearchHit,
  SqlServerInfo,
  SqlTableDetails,
} from '../../shared/types';
import { POSTGRES_PORT, isAzurePostgresHost } from '../../shared/sqlConnection';
import { classifySql } from '../../shared/sqlClassify';
import { isHeavyType, likePattern } from '../../shared/sqlPaging';
import {
  BUDGET_STOP_TEXT,
  RunCollector,
  stopsAtMaxRows,
  type QueryOptions,
  type RawResult,
  type RawRun,
  type RawWrite,
  type SqlDriver,
  type TokenSource,
  type TxExec,
  type WriteOptions,
} from './driver';
import { IdleSweeper, type IdleSlot } from './idleSweeper';
import { SqlCancelledError, cancelSqlOp, isOpCancelled, registerOpCancel, sqlOpContext } from './opContext';

/** The connections of a database: the tree's, the Data tab's, the long reads', the console's, the one that writes. */
type Pool = 'reader' | 'data' | 'long' | 'console' | 'writer';

/** How long a read waits for a lock (ALTER TABLE, VACUUM FULL…) on the tree's and the Data tab's connections, which others queue behind. */
const LOCK_TIMEOUT_MS: Partial<Record<Pool, number>> = { reader: 5000, data: 10_000 };
/** How long the error check of the console's text waits for a lock on the tables it names. */
const CHECK_LOCK_TIMEOUT_MS = 1000;
/** A NAT or a load balancer forgets a quiet connection without a word: probes from this long on tell the next click. */
const KEEP_ALIVE_MS = 30_000;

/** A connection of the driver, from the moment it is asked for. */
interface Slot extends IdleSlot {
  pool: Pool | 'canceller';
  key: string;
  client: Promise<pg.Client>;
  /** The client once it is open (a dropped connection is found by it). */
  open: pg.Client | null;
}

const RAW = (v: string): string => v;
const TYPE_PARSERS: Record<number, (v: string) => unknown> = {
  16: (v) => v === 't', // bool
  21: Number, // int2
  23: Number, // int4
  26: Number, // oid
  700: Number, // float4
  701: Number, // float8
};
/** Every value as the server writes it (exact), but booleans and numbers that fit. */
const types = { getTypeParser: (oid: number) => TYPE_PARSERS[oid] ?? RAW } as unknown as pg.CustomTypesConfig;

const FKACTION: Record<string, string | undefined> = { r: 'RESTRICT', c: 'CASCADE', n: 'SET NULL', d: 'SET DEFAULT' };
const USER_SCHEMAS = `n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_toast%' AND n.nspname NOT LIKE 'pg\\_temp%'`;

/** PostgreSQL counts characters; the editor uses UTF-16 columns. */
function placeOf(text: string, position: number): { line: number; column: number } {
  let line = 1;
  let column = 1;
  for (const char of text) {
    if (position-- <= 1) break;
    if (char === '\n') {
      line++;
      column = 1;
    } else column += char.length;
  }
  return { line, column };
}


/** The names of the common types by OID: the console's columns say what they hold (charts, Statistics, numbers to the right). */
const TYPE_NAMES: Record<number, string> = {
  16: 'bool', 20: 'int8', 21: 'int2', 23: 'int4', 26: 'oid', 700: 'float4', 701: 'float8', 790: 'money', 1700: 'numeric',
  25: 'text', 1042: 'bpchar', 1043: 'varchar', 18: 'char', 19: 'name', 2950: 'uuid', 114: 'json', 3802: 'jsonb', 17: 'bytea',
  1082: 'date', 1083: 'time', 1114: 'timestamp', 1184: 'timestamptz', 1186: 'interval',
};

function resultColumn(f: { name: string; dataTypeID?: number; dataTypeModifier?: number }): SqlResultColumn {
  const type = f.dataTypeID !== undefined ? TYPE_NAMES[f.dataTypeID] : undefined;
  if (!type) return { name: f.name };
  const modifier = f.dataTypeModifier ?? -1;
  const declared = type === 'varchar' && modifier >= 4 ? `varchar(${modifier - 4})` : type;
  const heavy = isHeavyType('postgres', { type: declared, dataType: type });
  return { name: f.name, type, ...(heavy ? { heavy: true } : {}) };
}
/** A table as pg_class names it: schema, name, relkind, oid, comment, estimated rows (text). */
type PgHead = [string, string, string, number, string | null, string | null];
const PG_HEAD = `SELECT n.nspname, c.relname, c.relkind, c.oid, obj_description(c.oid, 'pg_class'), CASE WHEN c.reltuples >= 0 THEN c.reltuples::bigint::text END
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace`;
/** A table's columns, its oid first. */
const PG_COLUMNS = `SELECT a.attrelid, a.attname, format_type(a.atttypid, a.atttypmod), t.typname, NOT a.attnotnull, pg_get_expr(d.adbin, d.adrelid),
              a.attidentity <> '', a.attgenerated <> '', col_description(a.attrelid, a.attnum),
              (SELECT k.o::text FROM pg_index i, unnest(i.indkey) WITH ORDINALITY k(n, o) WHERE i.indrelid = a.attrelid AND i.indisprimary AND k.n = a.attnum)
         FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum`;
const PG_COLUMNS_WHERE = 'a.attnum > 0 AND NOT a.attisdropped';
/** A table's indexes, its oid first. */
const PG_INDEXES = `SELECT i.indrelid, ic.relname, i.indisunique, i.indisprimary, am.amname, pg_get_expr(i.indpred, i.indrelid),
              array_to_json(ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, true) FROM generate_series(1, i.indnkeyatts) k))::text,
              array_to_json(ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, true) FROM generate_series(i.indnkeyatts + 1, i.indnatts) k))::text,
              array_to_json(ARRAY(SELECT a.attname FROM unnest(i.indkey) WITH ORDINALITY x(n, o) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = x.n
                                  WHERE x.o <= i.indnkeyatts ORDER BY x.o))::text,
              NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY x(n, o) LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = x.n
                          WHERE x.o <= i.indnkeyatts AND (x.n = 0 OR NOT a.attnotnull))
         FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_am am ON am.oid = ic.relam`;
/** Foreign keys, the oids of their table and of the table they reference first. */
const PG_FOREIGN_KEYS = `SELECT con.conrelid, con.confrelid, con.conname, sn.nspname, sc.relname, rn.nspname, rc.relname,
              array_to_json(ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n ORDER BY k.o))::text,
              array_to_json(ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.n ORDER BY k.o))::text,
              con.confdeltype, con.confupdtype,
              EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = con.conrelid AND
                (SELECT array_agg(x.n ORDER BY x.n) FROM unnest(i.indkey) WITH ORDINALITY x(n, o) WHERE x.o <= cardinality(con.conkey))
                = (SELECT array_agg(y ORDER BY y) FROM unnest(con.conkey) y))
         FROM pg_constraint con
         JOIN pg_class sc ON sc.oid = con.conrelid JOIN pg_namespace sn ON sn.oid = sc.relnamespace
         JOIN pg_class rc ON rc.oid = con.confrelid JOIN pg_namespace rn ON rn.oid = rc.relnamespace
         WHERE con.contype = 'f'`;

/** A text as a SQL literal, for a message without parameters. */
const literal = (text: string): string => pg.escapeLiteral(text);

/** A table's details from what the catalog says of it (its rows without their oids: one table's, or a part of the bulk read's). */
function postgresDetails(head: PgHead, cols: unknown[][], idx: unknown[][], fkRows: unknown[][]): SqlTableDetails {
  const [schema, name, relkind, , comment, estimate] = head;
  const columns: SqlColumn[] = (cols as [string, string, string, boolean, string | null, boolean, boolean, string | null, string | null][]).map(
    ([cname, type, typname, nullable, def, identity, generated, ccomment, pk]) => {
      const col: SqlColumn = { name: cname, type, dataType: typname, nullable };
      if (def && !generated) col.default = def;
      if (generated && def) col.computed = def;
      if (identity || /^nextval\(/.test(def ?? '')) col.identity = true;
      if (pk) col.primaryKey = Number(pk);
      if (isHeavyType('postgres', col)) col.heavy = true;
      if (ccomment) col.comment = ccomment;
      return col;
    },
  );
  const indexes: SqlIndex[] = [];
  let uniqueKey: string[] | undefined;
  for (const [iname, unique, primary, am, pred, keyDefs, incDefs, keyNames, plain] of idx as [string, boolean, boolean, string, string | null, string, string, string, boolean][]) {
    const include = JSON.parse(incDefs) as string[];
    indexes.push({ name: iname, columns: JSON.parse(keyDefs) as string[], ...(include.length ? { include } : {}), unique, primary, kind: am, ...(pred ? { filter: pred } : {}) });
    if (!uniqueKey && unique && !primary && plain && !pred) uniqueKey = JSON.parse(keyNames) as string[];
  }
  const all: SqlForeignKey[] = (fkRows as [string, string, string, string, string, string, string, string, string, boolean][]).map(
    ([fname, ps, pt, rs, rt, cols1, cols2, del, upd, indexed]) => ({
      name: fname,
      schema: ps,
      table: pt,
      columns: JSON.parse(cols1) as string[],
      refSchema: rs,
      refTable: rt,
      refColumns: JSON.parse(cols2) as string[],
      indexed,
      ...(FKACTION[del] ? { onDelete: FKACTION[del] } : {}),
      ...(FKACTION[upd] ? { onUpdate: FKACTION[upd] } : {}),
    }),
  );
  const isTable = relkind === 'r' || relkind === 'p';
  const pk = columns.filter((c) => c.primaryKey).sort((a, b) => (a.primaryKey ?? 0) - (b.primaryKey ?? 0)).map((c) => c.name);
  const key = isTable ? (pk.length > 0 ? pk : uniqueKey) : undefined;
  return {
    kind: isTable || relkind === 'f' ? 'table' : 'view',
    schema,
    name,
    columns,
    indexes,
    foreignKeys: all.filter((f) => f.schema === schema && f.table === name),
    referencedBy: all.filter((f) => f.refSchema === schema && f.refTable === name),
    ...(key ? { key } : {}),
    ...(isTable ? { versionColumn: 'xmin' } : {}),
    ...(estimate !== null ? { rows: Number(estimate) } : {}),
    ...(comment ? { comment } : {}),
  };
}

export class PostgresDriver implements SqlDriver {
  readonly engine = 'postgres' as const;
  /**
   * Per pool, a connection per database. The tree's reads (listings, details, search) have theirs;
   * the Data tab's pages and gauge theirs (`data`), a lock or a big page never holds the tree back;
   * the long reads (counts, the Model, scans, Optimize's plan) a third, so neither waits for them.
   */
  private pools: Record<Pool, Map<string, Slot>> = { reader: new Map(), data: new Map(), long: new Map(), console: new Map(), writer: new Map() };
  /** Stop's own connection (pg_cancel_backend): never in a queue behind a read. */
  private canceller: Slot | null = null;
  /** Closes the connections no one has used for a while (all but the home database's tree connection). */
  private sweeper = new IdleSweeper<Slot>((slot) => this.closeIdle(slot));
  /** The last describe asked: an older one still waiting for the console is dropped. */
  private describeSeq = 0;
  /** Runs waiting for a database's console connection: a check gives way to them. */
  private runsWaiting = new Map<string, number>();
  private runs = new Map<string, pg.Client>();
  private queues = new WeakMap<pg.Client, Promise<unknown>>();
  private notices = new WeakMap<pg.Client, SqlRunMessage[]>();
  private home = '';

  constructor(
    private readonly secret: PostgresSecret,
    private readonly token?: TokenSource,
  ) {}

  private ssl(mode: PostgresSecret['sslmode']): false | ConnectionOptions {
    const s = this.secret;
    if (mode === 'disable') return false;
    const base: ConnectionOptions = {
      ...(s.sslRootCert ? { ca: s.sslRootCert } : {}),
      ...(s.auth === 'cert' ? { cert: s.sslCert, key: s.sslKey, ...(s.sslKeyPassword ? { passphrase: s.sslKeyPassword } : {}) } : {}),
    };
    if (mode === 'prefer' || mode === 'require') return { ...base, rejectUnauthorized: false };
    if (mode === 'verify-ca') return { ...base, rejectUnauthorized: true, checkServerIdentity: () => undefined };
    return { ...base, rejectUnauthorized: true, servername: s.host };
  }

  /** lockLater: the lock timeout isn't set here, the caller sends it with its first query (one round trip less). */
  private async open(database: string | undefined, pool: Pool | 'canceller', lockLater = false, mode = this.secret.sslmode): Promise<pg.Client> {
    if (isOpCancelled(sqlOpContext.getStore())) throw new SqlCancelledError();
    const s = this.secret;
    const o = s.options ?? {};
    const options: string[] = [];
    if (o.searchPath) options.push(`-c search_path=${o.searchPath.replace(/\s+/g, '')}`);
    const client = new pg.Client({
      host: s.host,
      port: s.port ?? POSTGRES_PORT,
      database: database || 'postgres',
      user: s.user,
      password: s.auth === 'entra' ? async () => (this.token ? this.token() : '') : (s.password ?? ''),
      ssl: this.ssl(mode),
      connectionTimeoutMillis: (o.connectTimeout ?? 10) * 1000 || 10000,
      keepAlive: true,
      keepAliveInitialDelayMillis: KEEP_ALIVE_MS,
      application_name: o.applicationName || 'Ridestack',
      ...(o.statementTimeout !== 0 ? { statement_timeout: (o.statementTimeout ?? 30) * 1000 } : {}),
      ...(options.length > 0 ? { options: options.join(' ') } : {}),
      types,
    });
    const notices: SqlRunMessage[] = [];
    client.on('notice', (n) => notices.push({ kind: 'info', text: n.message ?? String(n) }));
    // A connection that drops is opened again on the next call.
    client.on('error', () => this.forget(client));
    client.on('end', () => this.forget(client));
    try {
      await client.connect();
    } catch (err) {
      await client.end().catch(() => undefined);
      // "prefer": TLS when the server has it, else in clear.
      if (mode === 'prefer' && /does not support SSL/i.test((err as Error).message)) return this.open(database, pool, lockLater, 'disable');
      throw err;
    }
    this.notices.set(client, notices);
    // A session setting, not a startup parameter: a pooler in front of the server refuses those it doesn't know.
    const setup: string[] = [];
    const lockTimeout = pool === 'canceller' || lockLater ? undefined : LOCK_TIMEOUT_MS[pool];
    if (lockTimeout) setup.push(`SET lock_timeout = ${lockTimeout}`);
    if (o.role) setup.push(`SET ROLE ${pg.escapeIdentifier(o.role)}`);
    if (setup.length > 0) {
      await client.query(setup.join('; ')).catch(async (err: unknown) => {
        await client.end().catch(() => undefined);
        throw err;
      });
    }
    if (o.targetSessionAttrs && o.targetSessionAttrs !== 'any') await this.checkTarget(client, o.targetSessionAttrs);
    return client;
  }

  private async checkTarget(client: pg.Client, want: string): Promise<void> {
    const r = await client.query<[boolean, string]>({ text: "SELECT pg_is_in_recovery(), current_setting('default_transaction_read_only')", rowMode: 'array' });
    const [standby, ro] = r.rows[0];
    const readOnly = standby || ro === 'on';
    const ok =
      (want === 'read-write' && !readOnly) || (want === 'read-only' && readOnly) || (want === 'primary' && !standby) || (want === 'standby' && standby) || want === 'prefer-standby';
    if (!ok) {
      await client.end().catch(() => undefined);
      throw new Error(`This server isn’t ${want.replace('-', ' ')} (target_session_attrs).`);
    }
  }

  /** A connection that dropped: the next call opens another. */
  private forget(client: pg.Client): void {
    for (const map of Object.values(this.pools)) {
      for (const slot of map.values()) if (slot.open === client) this.drop(slot);
    }
    if (this.canceller?.open === client) this.drop(this.canceller);
  }

  /** Takes a slot out of its place, so a call arriving now opens a connection of its own. */
  private drop(slot: Slot): void {
    if (slot.pool === 'canceller') {
      if (this.canceller === slot) this.canceller = null;
    } else if (this.pools[slot.pool].get(slot.key) === slot) this.pools[slot.pool].delete(slot.key);
    this.sweeper.delete(slot);
  }

  /** Closes a connection unused for a while (the sweeper took it out of its watch, no call is on it). */
  private closeIdle(slot: Slot): void {
    this.drop(slot);
    void slot.client.then((c) => c.end()).catch(() => undefined);
  }

  /** A connection asked for: opening, and watched for idleness once open (the home database's tree connection stays). */
  private newSlot(pool: Pool | 'canceller', database: string): Slot {
    const slot = { pool, key: database, busy: 0, last: Date.now(), open: null } as Slot;
    slot.client = this.open(database, pool).then((client) => {
      slot.open = client;
      if (pool !== 'reader' || database !== this.home) this.sweeper.add(slot);
      return client;
    });
    slot.client.catch(() => this.drop(slot));
    return slot;
  }

  private slotOf(pool: Pool, database: string): Slot {
    let slot = this.pools[pool].get(database);
    if (!slot) {
      slot = this.newSlot(pool, database);
      this.pools[pool].set(database, slot);
    }
    return slot;
  }

  /** Runs fn on the database's connection of that pool, once its earlier calls are done; the connection can't be closed for idleness meanwhile. */
  private async use<T>(pool: Pool, database: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
    const slot = this.slotOf(pool, database);
    this.sweeper.begin(slot);
    try {
      const client = await slot.client;
      return await this.exclusive(client, () => fn(client));
    } finally {
      this.sweeper.end(slot);
    }
  }

  /** Asks the server to stop what a connection runs, from a connection of its own (pg has no cancel of its own). */
  private async cancelBackend(client: pg.Client): Promise<void> {
    const pid = (client as unknown as { processID?: number }).processID;
    if (!pid) return;
    const slot = this.cancellerSlot();
    this.sweeper.begin(slot);
    try {
      const c = await slot.client;
      await c.query('SELECT pg_cancel_backend($1)', [pid]);
    } finally {
      this.sweeper.end(slot);
    }
  }

  /** Stop's connection, opened once (a read run opens it ahead: a stop then needs one round trip). */
  private cancellerSlot(): Slot {
    return (this.canceller ??= this.newSlot('canceller', this.home));
  }

  /** Runs fn on a client once its earlier calls are done (pg queues too, but a transaction must not interleave). */
  private exclusive<T>(client: pg.Client, fn: () => Promise<T>): Promise<T> {
    const tail = this.queues.get(client) ?? Promise.resolve();
    const run = tail.then(fn, fn);
    this.queues.set(client, run.catch(() => undefined));
    return run;
  }

  private async queryWithOp<T extends unknown[] = unknown[]>(client: pg.Client, config: pg.QueryArrayConfig | (pg.QueryArrayConfig & { queryMode?: string }) | string): Promise<pg.QueryArrayResult<T>> {
    const opId = sqlOpContext.getStore();
    if (isOpCancelled(opId)) throw new SqlCancelledError();
    const unregister = registerOpCancel(opId, () => void this.cancelBackend(client).catch(() => undefined));
    try {
      return await client.query<T>(config as pg.QueryArrayConfig);
    } catch (err) {
      if ((err as { code?: string }).code === '57014' && isOpCancelled(opId)) throw new SqlCancelledError();
      throw err;
    } finally {
      unregister();
    }
  }

  private async rows<T extends unknown[] = unknown[]>(database: string, text: string, values: unknown[] = [], pool: Pool = 'reader'): Promise<T[]> {
    const r = await this.use(pool, database || this.home, (client) => this.queryWithOp<T>(client, { text, values, rowMode: 'array' }));
    return r.rows;
  }

  /** Several statements in one message (the simple protocol: no parameters): one round trip, each one's rows. */
  private async batch(database: string, text: string, pool: Pool = 'reader'): Promise<unknown[][][]> {
    const r = await this.use(pool, database || this.home, (client) => this.queryWithOp(client, { text, rowMode: 'array' }));
    return (Array.isArray(r) ? (r as pg.QueryArrayResult[]) : [r]).map((x) => x.rows);
  }

  async connect(): Promise<SqlServerInfo> {
    const client = await this.open(this.secret.database, 'reader', true);
    // The tree's lock timeout goes with the first query: a message of two statements, the rows of the second.
    const [, r] = (await client
      .query({
        text: `SET lock_timeout = ${LOCK_TIMEOUT_MS.reader}; SELECT current_setting('server_version'), current_database(), current_user,
               (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()), (SELECT version FROM pg_stat_ssl WHERE pid = pg_backend_pid())`,
        rowMode: 'array',
      })
      .catch(async (err: unknown) => {
        await client.end().catch(() => undefined);
        throw err;
      })) as unknown as pg.QueryArrayResult[];
    const [version, db, user, ssl, tlsVersion] = r.rows[0] as [string, string, string, boolean | null, string | null];
    this.home = db;
    this.pools.reader.set(db, { pool: 'reader', key: db, busy: 0, last: Date.now(), open: client, client: Promise.resolve(client) });
    const rights = await this.rights(db).catch(() => ({ read: true, write: false, ddl: false, admin: false, showplan: true }));
    const azure = isAzurePostgresHost(this.secret.host);
    return {
      engine: 'postgres',
      product: `PostgreSQL ${version.split(' ')[0]}`,
      ...(azure ? { edition: 'Azure Database for PostgreSQL' } : {}),
      azure,
      server: this.secret.host + (this.secret.port && this.secret.port !== POSTGRES_PORT ? `:${this.secret.port}` : ''),
      database: db,
      user,
      rights,
      tls: { on: !!ssl, ...(tlsVersion ? { version: tlsVersion } : {}) },
    };
  }

  async rights(database: string): Promise<SqlServerInfo['rights']> {
    // The tables by oid: a name would be looked up again, and refused where the login has no USAGE on its schema.
    const t = `FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema')`;
    const [row] = await this.rows<boolean[]>(
      database,
      `SELECT
         NOT EXISTS (SELECT 1 ${t}) OR EXISTS (SELECT 1 ${t} AND has_table_privilege(c.oid, 'SELECT')),
         EXISTS (SELECT 1 ${t} AND has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE')),
         has_database_privilege(current_database(), 'CREATE') OR EXISTS (
           SELECT 1 FROM pg_namespace n WHERE ${USER_SCHEMAS} AND has_schema_privilege(n.oid, 'CREATE')),
         COALESCE((SELECT rolsuper OR rolcreaterole OR rolcreatedb FROM pg_roles WHERE rolname = current_user), false)`,
    );
    const [read, write, ddl, admin] = row ?? [];
    return { read: !!read, write: !!write, ddl: !!ddl, admin: !!admin, showplan: true };
  }

  async databases(): Promise<SqlDatabase[]> {
    const only = (this.secret.options?.dbRestriction ?? '')
      .split(',')
      .map((d) => d.trim())
      .filter(Boolean);
    // pg_database_size stats every file of a database: only the ones the tree will show are sized.
    const rows = await this.rows<[string, boolean, string | null]>(
      this.home,
      `SELECT datname, datname = current_database(), CASE WHEN has_database_privilege(datname, 'CONNECT') THEN (pg_database_size(datname) / 1048576)::text END
         FROM pg_database WHERE NOT datistemplate AND datallowconn AND (cardinality($1::text[]) = 0 OR datname = current_database() OR datname = ANY($1))
         ORDER BY datname = 'postgres', datname`,
      [only],
    );
    return rows.map(([name, current, mb]) => ({
      name,
      ...(current ? { current: true } : {}),
      ...(name === 'postgres' ? { system: true } : {}),
      ...(mb !== null ? { sizeMb: Number(mb) } : { state: 'NO ACCESS' }),
    }));
  }

  async objects(database: string): Promise<SqlObject[]> {
    // A table's size (table, toast table and indexes) from the pages the catalog counted at the last vacuum or analyze:
    // pg_total_relation_size opens every file of every relation, and waits behind a lock on each. A table never analyzed
    // has no pages counted (reltuples -1; before PostgreSQL 14 the same 0 as an empty table's): its exact size is read.
    const rows = await this.rows<[string, string, string, string | null, string | null, string | null]>(
      database,
      `WITH ixp AS (SELECT i.indrelid, sum(ic.relpages::bigint)::bigint AS pages FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid GROUP BY i.indrelid)
       SELECT * FROM (
         SELECT CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END AS kind, n.nspname AS sch, c.relname AS nm,
                CASE WHEN c.relkind IN ('r', 'p') AND c.reltuples >= 0 THEN c.reltuples::bigint::text END AS rows,
                CASE WHEN c.relkind IN ('r', 'p', 'm') THEN (CASE
                  WHEN c.relkind <> 'p' AND c.reltuples >= 0 AND (c.relpages > 0 OR env.pg14)
                    THEN (c.relpages::bigint + COALESCE(ixp.pages, 0) + COALESCE(t.relpages, 0) + COALESCE(tx.pages, 0)) * env.bs / 1024
                  ELSE pg_total_relation_size(c.oid) / 1024 END)::text END AS kb,
                fk.targets
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           CROSS JOIN (SELECT current_setting('block_size')::bigint AS bs, current_setting('server_version_num')::int >= 140000 AS pg14) env
           LEFT JOIN ixp ON ixp.indrelid = c.oid
           LEFT JOIN pg_class t ON t.oid = c.reltoastrelid
           LEFT JOIN ixp tx ON tx.indrelid = t.oid
           LEFT JOIN (
             SELECT con.conrelid, jsonb_agg(DISTINCT jsonb_build_object('schema', rn.nspname, 'name', rc.relname)) AS targets
               FROM pg_constraint con
               JOIN pg_class rc ON rc.oid = con.confrelid
               JOIN pg_namespace rn ON rn.oid = rc.relnamespace
               WHERE con.contype = 'f' GROUP BY con.conrelid
           ) fk ON fk.conrelid = c.oid
           WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition AND ${USER_SCHEMAS}
         UNION ALL
         SELECT DISTINCT CASE p.prokind WHEN 'p' THEN 'procedure' ELSE 'function' END, n.nspname, p.proname, NULL::text, NULL::text, NULL::jsonb
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE p.prokind IN ('f', 'p') AND ${USER_SCHEMAS}
             AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')) x
       ORDER BY 1, 2, 3`,
    );
    return rows.map(([kind, schema, name, n, kb, targets]) => ({
      kind: kind as SqlObjectKind,
      schema,
      name,
      ...(n !== null ? { rows: Number(n) } : {}),
      ...(kb !== null ? { sizeKb: Number(kb) } : {}),
      ...(targets !== null ? { references: JSON.parse(targets) as SqlObject['references'] } : {}),
    }));
  }

  async table(database: string, schema: string, name: string): Promise<SqlTableDetails> {
    const gone = (): Error => Object.assign(new Error(`${schema}.${name} isn’t in ${database} any more.`), { code: '42P01', severity: 'ERROR' });
    // A NUL can't be in a name, nor in a message the server reads as text.
    if (`${schema}${name}`.includes('\0')) throw gone();
    // One message: the table's head, columns, indexes and keys (the three last by its oid, found by its name where they run).
    const [schemaText, nameText] = [literal(schema), literal(name)];
    const oid = `(SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = ${schemaText} AND c.relname = ${nameText})`;
    const [[head], cols, idx, fks] = (await this.batch(
      database,
      [
        `${PG_HEAD} WHERE n.nspname = ${schemaText} AND c.relname = ${nameText}`,
        `${PG_COLUMNS} WHERE a.attrelid = ${oid} AND ${PG_COLUMNS_WHERE} ORDER BY a.attnum`,
        `${PG_INDEXES} WHERE i.indrelid = ${oid} ORDER BY i.indisprimary DESC, ic.relname`,
        `${PG_FOREIGN_KEYS} AND (con.conrelid = ${oid} OR con.confrelid = ${oid}) ORDER BY con.conname`,
      ].join(';\n'),
    )) as [[PgHead?], unknown[][], unknown[][], unknown[][]];
    if (!head) throw gone();
    return postgresDetails(head, cols.map((r) => r.slice(1)), idx.map((r) => r.slice(1)), fks.map((r) => r.slice(2)));
  }

  async tables(database: string, names: { schema: string; name: string }[]): Promise<SqlTableDetails[]> {
    if (names.length === 0) return [];
    // Two round trips for them all, on the long reads' connection: the tables by name, then their columns, indexes and keys by oid.
    const heads = await this.rows<PgHead>(
      database,
      `${PG_HEAD} JOIN unnest($1::text[], $2::text[]) WITH ORDINALITY AS w(s, t, pos) ON n.nspname = w.s AND c.relname = w.t ORDER BY w.pos`,
      [names.map((n) => n.schema), names.map((n) => n.name)],
      'long',
    );
    if (heads.length === 0) return [];
    const oids = `'{${heads.map((h) => Number(h[3])).join(',')}}'::oid[]`;
    const [cols, idx, fks] = await this.batch(
      database,
      [
        `${PG_COLUMNS} WHERE a.attrelid = ANY(${oids}) AND ${PG_COLUMNS_WHERE} ORDER BY a.attrelid, a.attnum`,
        `${PG_INDEXES} WHERE i.indrelid = ANY(${oids}) ORDER BY i.indrelid, i.indisprimary DESC, ic.relname`,
        `${PG_FOREIGN_KEYS} AND (con.conrelid = ANY(${oids}) OR con.confrelid = ANY(${oids})) ORDER BY con.conname`,
      ].join(';\n'),
      'long',
    );
    // Each table's rows, without the oid(s) in front.
    const group = (rows: unknown[][], ids: number): Map<string, unknown[][]> => {
      const m = new Map<string, unknown[][]>();
      for (const r of rows) {
        for (const id of new Set(r.slice(0, ids).map(String))) {
          const list = m.get(id);
          if (list) list.push(r.slice(ids));
          else m.set(id, [r.slice(ids)]);
        }
      }
      return m;
    };
    const colsOf = group(cols, 1);
    const idxOf = group(idx, 1);
    const fksOf = group(fks, 2);
    return heads.map((h) => postgresDetails(h, colsOf.get(String(h[3])) ?? [], idxOf.get(String(h[3])) ?? [], fksOf.get(String(h[3])) ?? []));
  }

  async definition(database: string, schema: string, name: string, kind: SqlObjectKind): Promise<string> {
    if (kind === 'view') {
      const [row] = await this.rows<[string, string]>(
        database,
        `SELECT c.relkind, pg_get_viewdef(c.oid, true) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2`,
        [schema, name],
      );
      if (!row) throw Object.assign(new Error(`${schema}.${name} isn’t in ${database} any more.`), { code: '42P01', severity: 'ERROR' });
      const head = row[0] === 'm' ? 'CREATE MATERIALIZED VIEW' : 'CREATE OR REPLACE VIEW';
      return `${head} ${pg.escapeIdentifier(schema)}.${pg.escapeIdentifier(name)} AS\n${row[1].trim()}`;
    }
    const rows = await this.rows<[string]>(
      database,
      `SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1 AND p.proname = $2 ORDER BY p.oid`,
      [schema, name],
    );
    if (rows.length === 0) throw Object.assign(new Error(`${schema}.${name} isn’t in ${database} any more.`), { code: '42883', severity: 'ERROR' });
    return rows.map((r) => r[0].trim()).join('\n\n');
  }

  async query(database: string, text: string, values: (string | null)[], opts: QueryOptions = {}): Promise<RawResult> {
    const pool: Pool = opts.long ? 'long' : opts.data ? 'data' : 'reader';
    const r = await this.use(pool, database || this.home, (client) => this.queryWithOp(client, { text, values, rowMode: 'array' }));
    return { columns: r.fields.map((f) => ({ name: f.name })), rows: r.rows as unknown[][] };
  }

  async plan(database: string, text: string, values: (string | null)[], opts: { console?: boolean } = {}): Promise<unknown> {
    // The Data tab's gauge on its connection; Optimize's plan, read quietly after every run, on the long reads'.
    return this.use(opts.console ? 'long' : 'data', database, async (client) => {
      if (!opts.console) {
        const r = await this.queryWithOp(client, { text: `EXPLAIN (FORMAT JSON) ${text}`, values, rowMode: 'array' });
        return r.rows[0]?.[0];
      }
      // The console's text: nothing it holds can change anything, and it is one statement.
      await client.query('BEGIN READ ONLY');
      try {
        // queryMode isn't in pg's types: the extended protocol refuses a second statement.
        const query = { text: `EXPLAIN (VERBOSE, FORMAT JSON) ${text}`, values, rowMode: 'array' as const, queryMode: 'extended' };
        const r = await this.queryWithOp(client, query);
        return r.rows[0]?.[0];
      } finally {
        await client.query('ROLLBACK').catch(() => undefined);
      }
    });
  }

  async search(database: string, text: string): Promise<SqlSearchHit[]> {
    const rows = await this.rows<[string, string, string, string | null, string | null]>(
      database,
      `SELECT kind, sch, nm, col, typ FROM (
         SELECT CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END AS kind, n.nspname AS sch, c.relname AS nm,
                NULL::text AS col, NULL::text AS typ,
                CASE WHEN c.relname ILIKE $1 ESCAPE '\\' THEN 0 ELSE 1 END AS rnk
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition AND ${USER_SCHEMAS}
             AND (c.relname ILIKE $1 ESCAPE '\\' OR (n.nspname || '.' || c.relname) ILIKE $1 ESCAPE '\\')
         UNION ALL
         SELECT DISTINCT CASE p.prokind WHEN 'p' THEN 'procedure' ELSE 'function' END, n.nspname, p.proname, NULL::text, NULL::text,
                CASE WHEN p.proname ILIKE $1 ESCAPE '\\' THEN 0 ELSE 1 END
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE p.prokind IN ('f', 'p') AND ${USER_SCHEMAS}
             AND (p.proname ILIKE $1 ESCAPE '\\' OR (n.nspname || '.' || p.proname) ILIKE $1 ESCAPE '\\')
         UNION ALL
         SELECT 'column', n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod),
                CASE WHEN a.attname ILIKE $1 ESCAPE '\\' THEN 2 ELSE 3 END
           FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition AND a.attnum > 0 AND NOT a.attisdropped AND ${USER_SCHEMAS}
             AND (a.attname ILIKE $1 ESCAPE '\\' OR (c.relname || '.' || a.attname) ILIKE $1 ESCAPE '\\')) x
       ORDER BY rnk, length(coalesce(col, nm)), nm LIMIT 200`,
      [likePattern(text, 'contains')],
    );
    return rows.map(([kind, schema, name, column, type]) => ({
      database,
      kind: kind as SqlSearchHit['kind'],
      schema,
      name,
      ...(column ? { column, type: type ?? undefined } : {}),
    }));
  }

  async catalog(database: string): Promise<SqlCatalog> {
    // The console's autocomplete, one per console panel: its three reads in one message, on the long reads' connection.
    const [cols, fks, routines] = (await this.batch(
      database,
      `SELECT n.nspname, c.relname, CASE WHEN c.relkind IN ('v', 'm') THEN 'view' ELSE 'table' END, a.attname, format_type(a.atttypid, a.atttypmod), NOT a.attnotnull
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
         WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition AND ${USER_SCHEMAS} ORDER BY 1, 2, a.attnum;
       SELECT sn.nspname, sc.relname,
              array_to_json(ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n ORDER BY k.o))::text,
              rn.nspname, rc.relname,
              array_to_json(ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.n ORDER BY k.o))::text
         FROM pg_constraint con JOIN pg_class sc ON sc.oid = con.conrelid JOIN pg_namespace sn ON sn.oid = sc.relnamespace
         JOIN pg_class rc ON rc.oid = con.confrelid JOIN pg_namespace rn ON rn.oid = rc.relnamespace WHERE con.contype = 'f';
       SELECT n.nspname, p.proname, CASE p.prokind WHEN 'p' THEN 'procedure' ELSE 'function' END,
              array_to_json(ARRAY(SELECT json_build_array(COALESCE(p.proargnames[k.o], ''), format_type(k.t, NULL))
                                  FROM unnest(p.proargtypes) WITH ORDINALITY k(t, o)))::text
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE p.prokind IN ('f', 'p') AND ${USER_SCHEMAS} AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
         ORDER BY 1, 2, p.oid`,
      'long',
    )) as [[string, string, string, string, string, boolean][], [string, string, string, string, string, string][], [string, string, string, string][]];
    const catalog: SqlCatalog = { objects: [], foreignKeys: [], routines: [] };
    for (const [schema, name, kind, col, type, nul] of cols) {
      let o = catalog.objects.at(-1);
      if (!o || o.schema !== schema || o.name !== name) {
        o = { schema, name, kind: kind as 'table' | 'view', columns: [] };
        catalog.objects.push(o);
      }
      o.columns.push({ name: col, type, nullable: nul });
    }
    catalog.foreignKeys = fks.map(([s, t, c, rs, rt, rc]) => ({ schema: s, table: t, columns: JSON.parse(c) as string[], refSchema: rs, refTable: rt, refColumns: JSON.parse(rc) as string[] }));
    catalog.routines = routines.map(([s, n, k, params]) => ({
      schema: s,
      name: n,
      kind: k as 'procedure' | 'function',
      params: (JSON.parse(params) as [string, string][]).map(([pn, pt]) => ({ name: pn, type: pt })),
    }));
    return catalog;
  }

  async run(database: string, text: string, runId: string, maxRows: number): Promise<RawRun> {
    // While it waits for the console's connection, a check of the text typed gives way to it.
    this.runsWaiting.set(database, (this.runsWaiting.get(database) ?? 0) + 1);
    let waiting = true;
    const started = (): void => {
      if (!waiting) return;
      waiting = false;
      const left = (this.runsWaiting.get(database) ?? 1) - 1;
      if (left > 0) this.runsWaiting.set(database, left);
      else this.runsWaiting.delete(database);
    };
    // Stop's connection is opened ahead (a stop then needs one round trip) and kept while the run lasts.
    const canceller = this.cancellerSlot();
    this.sweeper.begin(canceller);
    return this.use('console', database, async (client) => {
      started();
      const notices = this.notices.get(client) ?? [];
      notices.length = 0;
      const sets = new Map<object, SqlResultSet>();
      const order: SqlResultSet[] = [];
      const messages: SqlRunMessage[] = [];
      let cancelled = false;
      // Once nothing more can be kept, the server is asked to stop (its rows aren't read for nothing):
      // the budget spent stops any read; maxRows only a single read, whose rest is all that's lost.
      const collector = new RunCollector(maxRows);
      const single = stopsAtMaxRows(classifySql('postgres', text));
      let capped: Promise<void> | null = null;
      try {
        // Read only, decided before anything runs: a first query, so SET TRANSACTION READ WRITE can't follow.
        // One message, but the server runs its two statements in order, and the text is sent only once both are done.
        await client.query('BEGIN TRANSACTION READ ONLY; SELECT 1');
        this.runs.set(runId, client);
        await new Promise<void>((resolve) => {
          const query = new pg.Query({ text, rowMode: 'array' } as pg.QueryConfig);
          const setOf = (result: { fields?: { name: string; dataTypeID?: number }[] } | undefined): SqlResultSet | undefined => {
            if (!result) return undefined;
            let set = sets.get(result);
            if (!set) {
              set = collector.open((result.fields ?? []).map(resultColumn));
              sets.set(result, set);
              order.push(set);
            }
            return set;
          };
          // The cancel sent before going on: it must not reach the ROLLBACK that follows.
          const settle = (): void => {
            if (capped) void capped.then(resolve);
            else resolve();
          };
          query.on('row', (row: unknown[], result) => {
            const set = setOf(result as { fields?: { name: string }[] });
            if (!set || !collector.add(set, row) || capped || !(collector.full || single)) return;
            set.rowCountAtLeast = true;
            capped = this.cancelBackend(client).catch(() => undefined);
          });
          query.on('end', (result) => {
            // Statements that returned columns but no row.
            const all = (Array.isArray(result) ? result : [result]) as { fields?: { name: string }[]; command?: string; rowCount?: number | null }[];
            for (const r of all) {
              if (r?.fields && r.fields.length > 0) setOf(r);
              else if (r?.command) messages.push({ kind: 'info', text: `${r.command}${r.rowCount !== null && r.rowCount !== undefined ? ` ${r.rowCount}` : ''}` });
            }
            settle();
          });
          query.on('error', (err) => {
            const e = err as Error & { code?: string; position?: string };
            if (e.code === '57014' && (cancelled || capped)) {
              if (capped && !cancelled && !single) messages.push({ kind: 'info', text: BUDGET_STOP_TEXT });
              settle();
              return;
            }
            const at = e.position ? placeOf(text, Number(e.position)) : undefined;
            messages.push({ kind: 'error', text: e.message, ...at });
            resolve();
          });
          this.cancelFlags.set(runId, () => {
            cancelled = true;
          });
          client.query(query);
        });
      } finally {
        this.runs.delete(runId);
        this.cancelFlags.delete(runId);
        await client.query('ROLLBACK').catch(() => client.end().catch(() => undefined));
      }
      return { results: order, messages: [...notices.splice(0), ...messages], ...(cancelled ? { cancelled: true } : {}) };
    }).finally(() => {
      started();
      this.sweeper.end(canceller);
    });
  }

  private cancelFlags = new Map<string, () => void>();

  async transaction<T>(database: string, fn: (exec: TxExec) => Promise<T>, keep: (result: T) => boolean): Promise<T> {
    return this.use('writer', database, async (client) => {
      await client.query('BEGIN TRANSACTION READ WRITE');
      try {
        const result = await fn(async (text, values) => {
          const r = await this.queryWithOp(client, { text, values, rowMode: 'array' });
          return { rows: r.rows as unknown[][], rowCount: r.rowCount ?? 0 };
        });
        await client.query(keep(result) ? 'COMMIT' : 'ROLLBACK');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => client.end().catch(() => undefined));
        throw err;
      }
    });
  }

  async runWrite(database: string, text: string, runId: string, maxRows: number, keep: (rows: number) => boolean, opts: WriteOptions = {}): Promise<RawWrite> {
    return this.use('writer', database, async (client) => {
      const notices = this.notices.get(client) ?? [];
      notices.length = 0;
      const sets = new Map<object, SqlResultSet>();
      const order: SqlResultSet[] = [];
      const messages: SqlRunMessage[] = [];
      let cancelled = false;
      let failed = false;
      let rows = 0;
      let kept = false;
      let preludeRows: unknown[][] | undefined;
      // Rows kept within maxRows and the budget; a change is never stopped for them (only what it returns is cut).
      const collector = new RunCollector(maxRows);
      if (!opts.autocommit) await client.query('BEGIN TRANSACTION READ WRITE');
      try {
        if (opts.prelude) preludeRows = (await client.query({ text: opts.prelude, rowMode: 'array' })).rows as unknown[][];
        this.runs.set(runId, client);
        await new Promise<void>((resolve) => {
          const query = new pg.Query({ text, rowMode: 'array' } as pg.QueryConfig);
          const setOf = (result: { fields?: { name: string; dataTypeID?: number }[] } | undefined): SqlResultSet | undefined => {
            if (!result) return undefined;
            let set = sets.get(result);
            if (!set) {
              set = collector.open((result.fields ?? []).map(resultColumn));
              sets.set(result, set);
              order.push(set);
            }
            return set;
          };
          query.on('row', (row: unknown[], result) => {
            const set = setOf(result as { fields?: { name: string }[] });
            if (set) collector.add(set, row);
          });
          query.on('end', (result) => {
            const all = (Array.isArray(result) ? result : [result]) as { fields?: { name: string }[]; command?: string; rowCount?: number | null }[];
            for (const r of all) {
              // Rows changed: what INSERT, UPDATE, DELETE, MERGE and COPY say (a SELECT's rows are read).
              if (r?.command && ['INSERT', 'UPDATE', 'DELETE', 'MERGE', 'COPY'].includes(r.command)) rows += r.rowCount ?? 0;
              if (r?.fields && r.fields.length > 0) setOf(r);
              else if (r?.command) messages.push({ kind: 'info', text: `${r.command}${r.rowCount !== null && r.rowCount !== undefined ? ` ${r.rowCount}` : ''}` });
            }
            resolve();
          });
          query.on('error', (err) => {
            failed = true;
            const e = err as Error & { code?: string; position?: string };
            if (e.code === '57014' && cancelled) {
              resolve();
              return;
            }
            const at = e.position ? placeOf(text, Number(e.position)) : undefined;
            messages.push({ kind: 'error', text: e.message, ...at });
            resolve();
          });
          this.cancelFlags.set(runId, () => {
            cancelled = true;
          });
          client.query(query);
        });
        // Without a transaction, what ran is kept whatever is said after.
        kept = opts.autocommit ? !failed : !failed && keep(rows);
        if (!opts.autocommit) await client.query(kept ? 'COMMIT' : 'ROLLBACK');
      } catch (err) {
        if (!opts.autocommit) await client.query('ROLLBACK').catch(() => client.end().catch(() => undefined));
        throw err;
      } finally {
        this.runs.delete(runId);
        this.cancelFlags.delete(runId);
      }
      return { results: order, messages: [...notices.splice(0), ...messages], rows, kept, failed, ...(cancelled ? { cancelled: true } : {}), ...(preludeRows ? { preludeRows } : {}) };
    });
  }

  runningSession(runId: string): number | undefined {
    return (this.runs.get(runId) as (pg.Client & { processID?: number }) | undefined)?.processID;
  }

  async cancel(runId: string): Promise<void> {
    cancelSqlOp(runId);
    const client = this.runs.get(runId);
    if (!client) return;
    this.cancelFlags.get(runId)?.();
    // From Stop's own connection: never behind the tree's reads.
    await this.cancelBackend(client);
  }

  async describe(database: string, text: string): Promise<SqlDescribeResult> {
    const mine = ++this.describeSeq;
    const statements = classifySql('postgres', text).statements.filter((s) => ['SELECT', 'VALUES', 'TABLE'].includes(s.verb) || s.kind === 'write');
    if (statements.length === 0) return { ok: true };
    return this.use('console', database, async (client) => {
      // Typed again since, or a run waits for this connection: the window no longer waits for this check, and nothing waits for it.
      const superseded = (): boolean => mine !== this.describeSeq || this.runsWaiting.has(database);
      if (superseded()) return { ok: true };
      let open = true;
      try {
        // As the console does it: read only, and a first query, before any of the text. Preparing a statement
        // waits for a lock on its tables: not for long, a run waits behind this check.
        await client.query(`BEGIN TRANSACTION READ ONLY; SET LOCAL lock_timeout = ${CHECK_LOCK_TIMEOUT_MS}; SELECT 1`);
        for (const [i, s] of statements.entries()) {
          if (superseded()) return { ok: true };
          const body = text.slice(s.start, s.end);
          const prefix = 'PREPARE ridestack_check AS ';
          try {
            await client.query(`${prefix}${body}`);
            // The prepared statement outlives a rollback: out of the way before the next one, and the transaction over with the last.
            await client.query(i === statements.length - 1 ? 'DEALLOCATE ridestack_check; ROLLBACK' : 'DEALLOCATE ridestack_check');
            open = i < statements.length - 1;
          } catch (err) {
            const e = err as Error & { code?: string; position?: string };
            // A lock or the time ran out: nothing is known of the text.
            if (e.code === '55P03' || e.code === '57014') return { ok: true };
            const at = e.position ? placeOf(text, [...text.slice(0, s.start)].length + Number(e.position) - prefix.length) : undefined;
            return { ok: false, message: e.message, ...(at ? { line: at.line, column: at.column } : {}) };
          }
        }
        return { ok: true };
      } finally {
        if (open) await client.query('ROLLBACK').catch(() => client.end().catch(() => undefined));
      }
    });
  }

  async dispose(): Promise<void> {
    this.sweeper.dispose();
    const slots = [...Object.values(this.pools).flatMap((map) => [...map.values()]), ...(this.canceller ? [this.canceller] : [])];
    for (const map of Object.values(this.pools)) map.clear();
    this.canceller = null;
    await Promise.all(slots.map((s) => s.client.then((c) => c.end().catch(() => undefined), () => undefined)));
  }
}
