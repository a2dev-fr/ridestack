// SQL Server and Azure SQL through tedious (feature sql; stand-in sqlServer.off.ts). Per
// database, one connection for the tree, one for the Data tab, one for long reads, one for the
// console and one for changes (so a long query, a lock or Stop never holds the others up), each
// running one request at a time; all but the tree's are closed once idle and opened again at use.
import { Connection, Request, TYPES, type ConnectionConfiguration } from 'tedious';

/** What tedious says of a result's column (its type ColumnMetadata isn't exported). */
interface ColumnMetadata {
  colName: string;
  type: unknown;
  dataLength?: number;
}
import type {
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
  SqlServerSecret,
  SqlTableDetails,
} from '../../shared/types';
import { checkAdditionalParams, isAzureSqlHost, SQLSERVER_PORT } from '../../shared/sqlConnection';
import { SQLSERVER_TOKEN_AUTHS } from '../../shared/types';
import { defaultSpn, sspiConnection } from './sspi';
import { classifySql, splitBatches, tokenize } from '../../shared/sqlClassify';
import { isHeavyType, likePattern } from '../../shared/sqlPaging';
import {
  BUDGET_STOP_TEXT,
  errorMessage,
  RunCollector,
  stopsAtMaxRows,
  toSqlValue,
  type QueryOptions,
  type RawResult,
  type RawRun,
  type RawWrite,
  type SqlDriver,
  type TokenSource,
  type TxExec,
  type ValueOptions,
  type WriteOptions,
} from './driver';
import { SqlCancelledError, cancelSqlOp, isOpCancelled, registerOpCancel, sqlOpContext } from './opContext';
import { tagLockTimeout } from './lockTimeout';
import { DATA_LOCK_TIMEOUT_MS, IDLE_CLOSE_MS, IdleGuard, TREE_LOCK_TIMEOUT_MS, inlineParameters, paramOptions } from './sqlServerPerf';

interface ExecOptions {
  /** Calls with each row's values as the server gave them (and how each column writes its dates); rows are then not kept. */
  onRow?: (values: unknown[], set: number, dates: readonly ValueOptions[]) => void;
  onColumns?: (columns: SqlResultColumn[], set: number) => void;
  batch?: boolean;
}

/** What a connection is for: its lock timeout (LOCK_TIMEOUT, set once opened), and whether it is closed when idle. */
interface Lane {
  lockTimeoutMs?: number;
  idle: boolean;
}

const PLAIN: ValueOptions = {};
const DATE_ONLY: ValueOptions = { dateOnly: true };
const WITH_ZONE: ValueOptions = { withZone: true };

/** A tedious connection that queues its requests (tedious runs one at a time). */
class Conn {
  private tail: Promise<unknown> = Promise.resolve();
  private guard?: IdleGuard;
  /** The LOCK_TIMEOUT of the session, when one was set: a read that hits it is told how long it waited. */
  lockTimeoutMs?: number;
  readonly messages: SqlRunMessage[] = [];
  tls: string | undefined;
  closed = false;
  sessionId?: number;

  private constructor(readonly connection: Connection) {
    connection.on('infoMessage', (m) => this.messages.push({ kind: 'info', text: m.message, ...(m.lineNumber ? { line: m.lineNumber } : {}) }));
    connection.on('secure', (socket) => {
      this.tls = socket.getProtocol() ?? undefined;
    });
    connection.on('end', () => {
      this.closed = true;
      this.guard?.stop();
    });
    connection.on('error', () => {
      this.closed = true;
      this.guard?.stop();
    });
  }

  static open(config: ConnectionConfiguration, made?: Connection, lane: Lane = { idle: false }): Promise<Conn> {
    return new Promise((resolve, reject) => {
      const connection = made ?? new Connection(config);
      const conn = new Conn(connection);
      connection.connect((err) => {
        if (err) {
          connection.close();
          reject(err);
          return;
        }
        // Best effort: a server that refuses it (or fails here) just has no timeout on this connection.
        const ready = lane.lockTimeoutMs
          ? conn.request(`SET LOCK_TIMEOUT ${lane.lockTimeoutMs}`, [], { batch: true }).then(
              () => {
                conn.lockTimeoutMs = lane.lockTimeoutMs;
              },
              () => undefined,
            )
          : Promise.resolve();
        void ready.then(() => {
          if (lane.idle) {
            conn.guard = new IdleGuard(IDLE_CLOSE_MS, () => conn.close());
            conn.guard.arm();
          }
          resolve(conn);
        });
      });
    });
  }

  /** Runs fn once the requests before it are done. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    this.guard?.begin();
    const end = (): undefined => {
      this.guard?.end();
      return undefined;
    };
    const run = this.tail.then(fn, fn);
    this.tail = run.then(end, end);
    return run;
  }

  /** One request, right now (call within exclusive). Every result set's rows, unless onRow takes them. */
  request(sql: string, params: (string | null)[] = [], opts: ExecOptions = {}): Promise<RawResult[] & { rowCount: number }> {
    const opId = sqlOpContext.getStore();
    if (isOpCancelled(opId)) return Promise.reject(new SqlCancelledError());
    return new Promise((resolve, reject) => {
      const sets: RawResult[] = [];
      let current: RawResult | null = null;
      let dates: readonly ValueOptions[] = [];
      const unregister = registerOpCancel(opId, () => this.connection.cancel());
      const request = new Request(sql, (err, rowCount) => {
        unregister();
        if (err) {
          const failure = (err as { code?: string }).code === 'ECANCEL' && isOpCancelled(opId) ? new SqlCancelledError() : err;
          reject(this.lockTimeoutMs ? tagLockTimeout(failure, this.lockTimeoutMs) : failure);
        } else resolve(Object.assign(sets, { rowCount: rowCount ?? 0 }));
      });
      // Always nvarchar(4000): tedious would declare each value's own length, and the server keeps a plan per length.
      params.forEach((p, i) => request.addParameter(`p${i}`, TYPES.NVarChar, p, paramOptions(p)));
      request.on('columnMetadata', (cols) => {
        const list = (Array.isArray(cols) ? cols : Object.values(cols)) as ColumnMetadata[];
        current = { columns: list.map(resultColumn), rows: [] };
        dates = list.map(dateOptions);
        sets.push(current);
        opts.onColumns?.(current.columns, sets.length - 1);
      });
      request.on('row', (row) => {
        const list = (Array.isArray(row) ? row : Object.values(row)) as { value: unknown }[];
        const n = list.length;
        const cells: unknown[] = new Array(n);
        if (opts.onRow) {
          for (let i = 0; i < n; i++) cells[i] = list[i].value;
          opts.onRow(cells, sets.length - 1, dates);
        } else {
          for (let i = 0; i < n; i++) cells[i] = cellValue(list[i].value, dates[i]);
          current?.rows.push(cells);
        }
      });
      if (opts.batch || params.length === 0) this.connection.execSqlBatch(request);
      else this.connection.execSql(request);
    });
  }

  reset(): Promise<void> {
    return new Promise((resolve, reject) => this.connection.reset((err) => (err ? reject(err) : resolve())));
  }

  close(): void {
    this.closed = true;
    this.guard?.stop();
    this.connection.close();
  }
}

function typeName(c: ColumnMetadata): string {
  return (c.type as { name?: string }).name ?? '';
}

function resultColumn(c: ColumnMetadata): SqlResultColumn {
  const type = typeName(c);
  // TDS uses 0xffff for the length of varchar(max), nvarchar(max) and varbinary(max).
  const heavy = c.dataLength === 0xffff || isHeavyType('sqlserver', { type, dataType: type });
  return { name: c.colName, type, ...(heavy ? { heavy: true } : {}) };
}

/** How a column writes its dates: datetime types without the UTC marker, unless they carry an offset. Read once a result set. */
function dateOptions(meta: ColumnMetadata): ValueOptions {
  const t = typeName(meta);
  return t === 'Date' ? DATE_ONLY : t === 'DateTimeOffset' ? WITH_ZONE : PLAIN;
}

/** A cell as the window shows it. */
function cellValue(value: unknown, dates: ValueOptions | undefined): unknown {
  return value instanceof Date ? toSqlValue(value, dates) : value;
}

/** A parameter as a variable (an estimated plan is a batch's: quoted literals, nothing runs while SHOWPLAN is on). */
function declareOf(p: string | null, i: number): string {
  return `DECLARE @p${i} nvarchar(4000) = ${p === null ? 'NULL' : `N'${p.replace(/'/g, "''")}'`};`;
}

/** The text with its parameters as literals, or null when there are none to write or the text doesn't tokenize. */
function inlinedPlanText(sql: string, params: (string | null)[]): string | null {
  if (params.length === 0) return null;
  try {
    return inlineParameters(sql, params, tokenize('sqlserver', sql));
  } catch {
    // An unclosed string or comment: the server will say so.
    return null;
  }
}

/** The type as SQL Server writes it: nvarchar(200), decimal(12,2), datetime2(7), varbinary(max). */
export function sqlServerType(type: string, maxLength: number, precision: number, scale: number): string {
  const t = type.toLowerCase();
  if (['varchar', 'char', 'varbinary', 'binary'].includes(t)) return `${t}(${maxLength === -1 ? 'max' : maxLength})`;
  if (['nvarchar', 'nchar'].includes(t)) return `${t}(${maxLength === -1 ? 'max' : maxLength / 2})`;
  if (['decimal', 'numeric'].includes(t)) return `${t}(${precision},${scale})`;
  if (['datetime2', 'datetimeoffset', 'time'].includes(t)) return `${t}(${scale})`;
  return t;
}

/** A table's details from what the catalog says of it (one table's batch, or a part of the bulk read's sets). */
function sqlServerDetails(
  database: string,
  schema: string,
  name: string,
  head: unknown[] | undefined,
  colRows: unknown[][],
  idxRows: unknown[][],
  fkRows: unknown[][],
  rows: unknown,
): SqlTableDetails {
  if (!head) throw Object.assign(new Error(`${schema}.${name} isn’t in ${database} any more.`), { name: 'RequestError', number: 208 });
  const kind = String(head[0]).trim() === 'V' ? 'view' : 'table';
  const columns: SqlColumn[] = colRows.map((r) => {
    const [cname, type, maxLength, precision, scale, nullable, identity, computed, def, pkOrdinal, comment] = r as [
      string, string, number, number, number, boolean, boolean, string | null, string | null, number | null, string | null,
    ];
    const full = sqlServerType(type, maxLength, precision, scale);
    const col: SqlColumn = { name: cname, type: full, dataType: type.toLowerCase(), nullable };
    if (def) col.default = def.replace(/^\((.*)\)$/s, '$1');
    if (identity) col.identity = true;
    if (computed) col.computed = computed;
    if (pkOrdinal) col.primaryKey = pkOrdinal;
    if (isHeavyType('sqlserver', col)) col.heavy = true;
    if (type === 'timestamp' || type === 'rowversion') col.rowVersion = true;
    if (comment) col.comment = comment;
    return col;
  });
  const indexes: SqlIndex[] = [];
  const nonNullUnique: string[][] = [];
  for (const r of idxRows) {
    const [iname, unique, primary, kindDesc, filter, cname, included, , cnull] = r as [string, boolean, boolean, string, string | null, string, boolean, number, boolean];
    let ix = indexes.find((x) => x.name === iname);
    if (!ix) {
      ix = { name: iname, columns: [], unique, primary, kind: kindDesc.replace(/_/g, ' '), ...(filter ? { filter } : {}) };
      indexes.push(ix);
      (ix as SqlIndex & { nullable?: boolean }).nullable = false;
    }
    if (included) (ix.include ??= []).push(cname);
    else {
      ix.columns.push(cname);
      if (cnull) (ix as SqlIndex & { nullable?: boolean }).nullable = true;
    }
  }
  for (const ix of indexes) {
    const n = (ix as SqlIndex & { nullable?: boolean }).nullable;
    delete (ix as SqlIndex & { nullable?: boolean }).nullable;
    if (ix.unique && !ix.primary && !n && !ix.filter) nonNullUnique.push(ix.columns);
  }
  const fks = new Map<string, SqlForeignKey>();
  for (const r of fkRows) {
    const [fname, ps, pt, pc, rs, rt, rc, onDelete, onUpdate, indexed] = r as [string, string, string, string, string, string, string, string, string, number];
    let fk = fks.get(fname);
    if (!fk) {
      fk = {
        name: fname, schema: ps, table: pt, columns: [], refSchema: rs, refTable: rt, refColumns: [], indexed: indexed === 1,
        ...(onDelete !== 'NO_ACTION' ? { onDelete: onDelete.replace(/_/g, ' ') } : {}),
        ...(onUpdate !== 'NO_ACTION' ? { onUpdate: onUpdate.replace(/_/g, ' ') } : {}),
      };
      fks.set(fname, fk);
    }
    fk.columns.push(pc);
    fk.refColumns.push(rc);
  }
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
  const all = [...fks.values()];
  const pk = columns.filter((c) => c.primaryKey).sort((a, b) => (a.primaryKey ?? 0) - (b.primaryKey ?? 0)).map((c) => c.name);
  const key = kind === 'table' ? (pk.length > 0 ? pk : nonNullUnique[0]) : undefined;
  const version = columns.find((c) => c.rowVersion)?.name;
  return {
    kind,
    schema,
    name,
    columns,
    indexes,
    foreignKeys: all.filter((f) => same(f.schema, schema) && same(f.table, name)),
    referencedBy: all.filter((f) => same(f.refSchema, schema) && same(f.refTable, name)),
    ...(key ? { key } : {}),
    ...(version ? { versionColumn: version } : {}),
    ...(rows !== null && rows !== undefined ? { rows: Number(rows) } : {}),
    ...(head[1] ? { comment: String(head[1]) } : {}),
  };
}

/** The tree's connection gives up on a lock after 5 s, the Data tab's after 10 s; long reads, the console and changes wait as SSMS would. */
const TREE_LANE: Lane = { lockTimeoutMs: TREE_LOCK_TIMEOUT_MS, idle: false };
const DATA_LANE: Lane = { lockTimeoutMs: DATA_LOCK_TIMEOUT_MS, idle: true };
const POOL_LANE: Lane = { idle: true };

export class SqlServerDriver implements SqlDriver {
  readonly engine = 'sqlserver' as const;
  private readers = new Map<string, Promise<Conn>>();
  /** The Data tab's connection per database: a page that waits for a lock never holds the tree's reads back. */
  private datas = new Map<string, Promise<Conn>>();
  /** A second reading connection per database, for the long reads (counts, the Model, scans) and the checks: the tree never waits for them. */
  private longReaders = new Map<string, Promise<Conn>>();
  private consoles = new Map<string, Promise<Conn>>();
  /** The last describe asked: an older one, still waiting or between two batches, is dropped. */
  private describeSeq = 0;
  private writers = new Map<string, Promise<Conn>>();
  private runs = new Map<string, Conn>();
  private home = '';

  constructor(
    private readonly secret: SqlServerSecret,
    private readonly token?: TokenSource,
  ) {}

  private async config(database: string | undefined): Promise<ConnectionConfiguration> {
    const s = this.secret;
    const o = s.options ?? {};
    const extra = checkAdditionalParams(o.additional).options;
    let authentication: ConnectionConfiguration['authentication'];
    if (s.auth === 'entra' || SQLSERVER_TOKEN_AUTHS.includes(s.auth)) {
      if (!this.token) throw new Error(s.auth === 'entra' ? 'Sign in with Microsoft Entra ID first.' : 'This connection’s Microsoft Entra ID sign-in is incomplete: edit it.');
      authentication = { type: 'azure-active-directory-access-token', options: { token: await this.token() } };
    } else if (s.auth === 'windows') {
      // Replaced by SspiConnection's own (sspi.ts).
      authentication = { type: 'ntlm', options: { userName: '', password: '', domain: '' } };
    } else if (s.auth === 'ntlm') {
      authentication = { type: 'ntlm', options: { userName: s.user ?? '', password: s.password ?? '', domain: s.domain ?? '' } };
    } else {
      authentication = { type: 'default', options: { userName: s.user ?? '', password: s.password ?? '' } };
    }
    return {
      server: s.server,
      authentication,
      options: {
        ...(s.instance && !s.port ? { instanceName: s.instance } : { port: s.port ?? SQLSERVER_PORT }),
        ...(database ? { database } : {}),
        encrypt: s.encrypt === 'strict' ? 'strict' : s.encrypt === 'mandatory',
        trustServerCertificate: !!o.trustServerCertificate,
        ...(o.hostNameInCertificate ? { serverName: o.hostNameInCertificate } : {}),
        connectTimeout: (o.connectTimeout ?? 15) * 1000 || 15000,
        requestTimeout: o.commandTimeout === 0 ? 0 : (o.commandTimeout ?? 30) * 1000,
        ...(o.packetSize ? { packetSize: o.packetSize } : {}),
        readOnlyIntent: !!o.readOnlyIntent,
        multiSubnetFailover: !!o.multiSubnetFailover,
        appName: o.applicationName || 'Ridestack',
        rowCollectionOnRequestCompletion: false,
        useColumnNames: false,
        useUTC: true,
        ...extra,
      },
    };
  }

  private async open(database: string | undefined, lane: Lane = POOL_LANE): Promise<Conn> {
    if (isOpCancelled(sqlOpContext.getStore())) throw new SqlCancelledError();
    const c = await this.config(database);
    if (isOpCancelled(sqlOpContext.getStore())) throw new SqlCancelledError();
    if (this.secret.auth !== 'windows') return Conn.open(c, undefined, lane);
    const s = this.secret;
    const spn = s.spn || defaultSpn(s.server, s.instance && !s.port ? undefined : (s.port ?? SQLSERVER_PORT), s.instance);
    return Conn.open(c, await sspiConnection(c, spn), lane);
  }

  /** The tree's connection to a database (it stays open). */
  private reader(database: string): Promise<Conn> {
    const key = database.toLowerCase();
    const existing = this.readers.get(key);
    if (existing) {
      return existing.then((c) => {
        if (!c.closed) return c;
        this.readers.delete(key);
        return this.reader(database);
      });
    }
    const opening = this.open(database, TREE_LANE);
    this.readers.set(key, opening);
    opening.catch(() => this.readers.delete(key));
    return opening;
  }

  private async exec(database: string, sql: string, params: (string | null)[] = [], via: 'tree' | 'long' | 'data' = 'tree'): Promise<RawResult[]> {
    const name = database || this.home;
    const c = via === 'long' ? await this.pooled(this.longReaders, name) : via === 'data' ? await this.pooled(this.datas, name, DATA_LANE) : await this.reader(name);
    return c.exclusive(() => c.request(sql, params));
  }

  private async rows(database: string, sql: string, params: (string | null)[] = []): Promise<unknown[][]> {
    return (await this.exec(database, sql, params))[0]?.rows ?? [];
  }

  async connect(): Promise<SqlServerInfo> {
    const database = this.secret.databaseScope === 'server' && isAzureSqlHost(this.secret.server) ? 'master' : this.secret.database;
    const first = await this.open(database, TREE_LANE);
    const [r] = await first.exclusive(() =>
      first.request(`SELECT CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(64)), CAST(SERVERPROPERTY('Edition') AS nvarchar(128)),
        CAST(SERVERPROPERTY('EngineEdition') AS int), DB_NAME(), SUSER_SNAME(),
        CAST(SERVERPROPERTY('ProductMajorVersion') AS int)`),
    );
    const [version, edition, engineEdition, db, login, major] = r.rows[0] as [string, string, number, string, string, number];
    this.home = db;
    this.readers.set(db.toLowerCase(), Promise.resolve(first));
    const rights = await this.rights(db).catch(() => ({ read: true, write: false, ddl: false, admin: false, showplan: false }));
    const azure = engineEdition === 5 || engineEdition === 8;
    const year: Record<number, string> = { 17: '2025', 16: '2022', 15: '2019', 14: '2017', 13: '2016', 12: '2014', 11: '2012' };
    const product = engineEdition === 5 ? `Azure SQL Database (${version})` : engineEdition === 8 ? `Azure SQL Managed Instance (${version})` : `SQL Server ${year[major] ?? ''} (${version})`.replace('  ', ' ');
    return {
      engine: 'sqlserver',
      product,
      edition,
      azure,
      server: this.secret.server + (this.secret.port && this.secret.port !== SQLSERVER_PORT ? `,${this.secret.port}` : ''),
      database: db,
      user: login,
      rights,
      tls: { on: first.tls !== undefined || this.secret.encrypt !== 'optional', ...(first.tls ? { version: first.tls } : {}) },
    };
  }

  /** The login's rights in a database, as pips. */
  async rights(database: string): Promise<SqlServerInfo['rights']> {
    const [row] = await this.rows(
      database,
      `SELECT
        CASE WHEN HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'SELECT') = 1 OR IS_ROLEMEMBER('db_datareader') = 1 OR IS_ROLEMEMBER('db_owner') = 1 THEN 1 ELSE 0 END,
        CASE WHEN HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'INSERT') = 1 OR HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'UPDATE') = 1
          OR HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'DELETE') = 1 OR IS_ROLEMEMBER('db_datawriter') = 1 THEN 1 ELSE 0 END,
        CASE WHEN HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'CREATE TABLE') = 1 OR HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'ALTER') = 1
          OR IS_ROLEMEMBER('db_ddladmin') = 1 THEN 1 ELSE 0 END,
        CASE WHEN IS_SRVROLEMEMBER('sysadmin') = 1 OR IS_ROLEMEMBER('db_owner') = 1 OR HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'CONTROL') = 1 THEN 1 ELSE 0 END,
        ISNULL(HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'SHOWPLAN'), 0)`,
    );
    const [read, write, ddl, admin, showplan] = (row ?? []).map((v) => v === 1);
    return { read, write, ddl, admin, showplan };
  }

  /**
   * The server's databases the login may open. Azure SQL Database answers HAS_DBACCESS for the
   * database connected to only, and its sys.databases shows them all from master alone: there it
   * lists every one (each opens a connection of its own, which says when it is refused).
   */
  async databases(): Promise<SqlDatabase[]> {
    const scope = this.secret.databaseScope;
    if (Array.isArray(scope)) {
      return scope.map((name) => ({ name, current: name === this.home }));
    }
    const rows = await this.rows(
      this.home,
      `SELECT name, state_desc, CASE WHEN database_id <= 4 THEN 1 ELSE 0 END
       FROM sys.databases WHERE HAS_DBACCESS(name) = 1 OR name = DB_NAME() OR CAST(SERVERPROPERTY('EngineEdition') AS int) = 5 ORDER BY CASE WHEN database_id <= 4 THEN 1 ELSE 0 END, name`,
    );
    return rows.map(([name, state, system]) => ({
      name: name as string,
      ...((name as string).toLowerCase() === this.home.toLowerCase() ? { current: true } : {}),
      ...(system === 1 ? { system: true } : {}),
      ...(state !== 'ONLINE' ? { state: state as string } : {}),
    }));
  }

  async objects(database: string): Promise<SqlObject[]> {
    const list = (size: string, stats: string): Promise<RawResult[]> => this.exec(
      database,
      `SELECT 'table', s.name, t.name, p.rows, ${size}, t.object_id FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
         OUTER APPLY (${stats}) p
         WHERE t.is_ms_shipped = 0
       UNION ALL SELECT 'view', s.name, v.name, NULL, NULL, NULL FROM sys.views v JOIN sys.schemas s ON s.schema_id = v.schema_id WHERE v.is_ms_shipped = 0
       UNION ALL SELECT 'procedure', s.name, o.name, NULL, NULL, NULL FROM sys.procedures o JOIN sys.schemas s ON s.schema_id = o.schema_id WHERE o.is_ms_shipped = 0
       UNION ALL SELECT 'function', s.name, o.name, NULL, NULL, NULL FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
         WHERE o.type IN ('FN', 'IF', 'TF') AND o.is_ms_shipped = 0
       ORDER BY 1, 2, 3;
       SELECT DISTINCT fk.parent_object_id, rs.name, rt.name
         FROM sys.foreign_keys fk JOIN sys.tables rt ON rt.object_id = fk.referenced_object_id
         JOIN sys.schemas rs ON rs.schema_id = rt.schema_id;`,
    );
    const [objects, foreignKeys] = await list(
      'p.kb',
      `SELECT SUM(CASE WHEN ps.index_id IN (0, 1) THEN ps.row_count END) AS rows, SUM(ps.used_page_count) * 8 AS kb
         FROM sys.dm_db_partition_stats ps WHERE ps.object_id = t.object_id`,
    ).catch((err) => {
      // Without access to partition stats, use the catalog's row counts only.
      const errors: { number?: number }[] = err instanceof AggregateError ? err.errors : [err];
      if (!errors.some(({ number }) => number === 297 || number === 262 || number === 300)) throw err;
      return list('NULL', 'SELECT SUM(rows) AS rows FROM sys.partitions WHERE object_id = t.object_id AND index_id IN (0, 1)');
    });
    const referencesByTable = new Map<unknown, NonNullable<SqlObject['references']>>();
    for (const [id, schema, name] of foreignKeys?.rows ?? []) {
      const reference = { schema: schema as string, name: name as string };
      const references = referencesByTable.get(id);
      if (references) references.push(reference);
      else referencesByTable.set(id, [reference]);
    }
    return (objects?.rows ?? []).map(([kind, schema, name, rowCount, kb, id]) => {
      const references = referencesByTable.get(id);
      return {
        kind: kind as SqlObjectKind,
        schema: schema as string,
        name: name as string,
        ...(rowCount !== null && rowCount !== undefined ? { rows: Number(rowCount) } : {}),
        ...(kb !== null && kb !== undefined ? { sizeKb: Number(kb) } : {}),
        ...(references ? { references } : {}),
      };
    });
  }

  async table(database: string, schema: string, name: string): Promise<SqlTableDetails> {
    const sets = await this.exec(
      database,
      `DECLARE @id int = OBJECT_ID(QUOTENAME(@p0) + '.' + QUOTENAME(@p1));
       SELECT o.type, CAST(ep.value AS nvarchar(4000)) FROM sys.objects o
         LEFT JOIN sys.extended_properties ep ON ep.major_id = o.object_id AND ep.minor_id = 0 AND ep.class = 1 AND ep.name = 'MS_Description'
         WHERE o.object_id = @id;
       SELECT c.name, TYPE_NAME(c.user_type_id), c.max_length, c.precision, c.scale, c.is_nullable, c.is_identity,
              cc.definition, dc.definition, ic.key_ordinal, CAST(ep.value AS nvarchar(4000))
         FROM sys.columns c
         LEFT JOIN sys.computed_columns cc ON cc.object_id = c.object_id AND cc.column_id = c.column_id
         LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
         LEFT JOIN sys.indexes pk ON pk.object_id = c.object_id AND pk.is_primary_key = 1
         LEFT JOIN sys.index_columns ic ON ic.object_id = c.object_id AND ic.index_id = pk.index_id AND ic.column_id = c.column_id
         LEFT JOIN sys.extended_properties ep ON ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.class = 1 AND ep.name = 'MS_Description'
         WHERE c.object_id = @id ORDER BY c.column_id;
       SELECT i.name, i.is_unique, i.is_primary_key, LOWER(i.type_desc), i.filter_definition, c.name, ic.is_included_column, ic.key_ordinal, c.is_nullable
         FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
         JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
         WHERE i.object_id = @id AND i.type > 0 ORDER BY i.index_id, ic.is_included_column, ic.key_ordinal, ic.index_column_id;
       SELECT fk.name, ps.name, pt.name, pc.name, rs.name, rt.name, rc.name, fk.delete_referential_action_desc, fk.update_referential_action_desc,
              CASE WHEN EXISTS (SELECT 1 FROM sys.indexes i WHERE i.object_id = fk.parent_object_id AND i.type > 0 AND NOT EXISTS (
                SELECT 1 FROM sys.foreign_key_columns x WHERE x.constraint_object_id = fk.object_id AND NOT EXISTS (
                  SELECT 1 FROM sys.index_columns ic WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.column_id = x.parent_column_id
                    AND ic.key_ordinal BETWEEN 1 AND (SELECT COUNT(*) FROM sys.foreign_key_columns y WHERE y.constraint_object_id = fk.object_id))))
                THEN 1 ELSE 0 END
         FROM sys.foreign_keys fk
         JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
         JOIN sys.tables pt ON pt.object_id = fk.parent_object_id JOIN sys.schemas ps ON ps.schema_id = pt.schema_id
         JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
         JOIN sys.tables rt ON rt.object_id = fk.referenced_object_id JOIN sys.schemas rs ON rs.schema_id = rt.schema_id
         JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
         WHERE fk.parent_object_id = @id OR fk.referenced_object_id = @id
         ORDER BY fk.name, fkc.constraint_column_id;
       SELECT SUM(CASE WHEN index_id IN (0, 1) THEN rows END) FROM sys.partitions WHERE object_id = @id;`,
      [schema, name],
    );
    const [kindSet, colSet, idxSet, fkSet, rowSet] = sets;
    return sqlServerDetails(database, schema, name, kindSet?.rows[0], colSet?.rows ?? [], idxSet?.rows ?? [], fkSet?.rows ?? [], rowSet?.rows[0]?.[0]);
  }

  async tables(database: string, names: { schema: string; name: string }[]): Promise<SqlTableDetails[]> {
    const out: SqlTableDetails[] = [];
    // 2 parameters a table (2,100 at most), VALUES 1,000 rows at most: by 500 tables.
    for (let i = 0; i < names.length; i += 500) out.push(...(await this.tablesOnce(database, names.slice(i, i + 500))));
    return out;
  }

  /** The bulk read: the tables' ids in a table variable, then one set of each kind for them all. */
  private async tablesOnce(database: string, names: { schema: string; name: string }[]): Promise<SqlTableDetails[]> {
    const values = names.map((_, i) => `(${i}, @p${2 * i}, @p${2 * i + 1})`).join(', ');
    const sets = await this.exec(
      database,
      `DECLARE @t TABLE (id int PRIMARY KEY, pos int NOT NULL);
       INSERT @t (id, pos) SELECT x.id, MIN(x.pos) FROM (SELECT OBJECT_ID(QUOTENAME(v.s) + '.' + QUOTENAME(v.n)) AS id, v.pos
         FROM (VALUES ${values}) v(pos, s, n)) x WHERE x.id IS NOT NULL GROUP BY x.id;
       SELECT t.id, t.pos, s.name, o.name, o.type, CAST(ep.value AS nvarchar(4000)) FROM @t t
         JOIN sys.objects o ON o.object_id = t.id JOIN sys.schemas s ON s.schema_id = o.schema_id
         LEFT JOIN sys.extended_properties ep ON ep.major_id = o.object_id AND ep.minor_id = 0 AND ep.class = 1 AND ep.name = 'MS_Description'
         ORDER BY t.pos;
       SELECT c.object_id, c.name, TYPE_NAME(c.user_type_id), c.max_length, c.precision, c.scale, c.is_nullable, c.is_identity,
              cc.definition, dc.definition, ic.key_ordinal, CAST(ep.value AS nvarchar(4000))
         FROM sys.columns c
         LEFT JOIN sys.computed_columns cc ON cc.object_id = c.object_id AND cc.column_id = c.column_id
         LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
         LEFT JOIN sys.indexes pk ON pk.object_id = c.object_id AND pk.is_primary_key = 1
         LEFT JOIN sys.index_columns ic ON ic.object_id = c.object_id AND ic.index_id = pk.index_id AND ic.column_id = c.column_id
         LEFT JOIN sys.extended_properties ep ON ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.class = 1 AND ep.name = 'MS_Description'
         WHERE c.object_id IN (SELECT id FROM @t) ORDER BY c.object_id, c.column_id;
       SELECT i.object_id, i.name, i.is_unique, i.is_primary_key, LOWER(i.type_desc), i.filter_definition, c.name, ic.is_included_column, ic.key_ordinal, c.is_nullable
         FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
         JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
         WHERE i.object_id IN (SELECT id FROM @t) AND i.type > 0 ORDER BY i.object_id, i.index_id, ic.is_included_column, ic.key_ordinal, ic.index_column_id;
       SELECT fk.parent_object_id, fk.referenced_object_id,
              fk.name, ps.name, pt.name, pc.name, rs.name, rt.name, rc.name, fk.delete_referential_action_desc, fk.update_referential_action_desc,
              CASE WHEN EXISTS (SELECT 1 FROM sys.indexes i WHERE i.object_id = fk.parent_object_id AND i.type > 0 AND NOT EXISTS (
                SELECT 1 FROM sys.foreign_key_columns x WHERE x.constraint_object_id = fk.object_id AND NOT EXISTS (
                  SELECT 1 FROM sys.index_columns ic WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.column_id = x.parent_column_id
                    AND ic.key_ordinal BETWEEN 1 AND (SELECT COUNT(*) FROM sys.foreign_key_columns y WHERE y.constraint_object_id = fk.object_id))))
                THEN 1 ELSE 0 END
         FROM sys.foreign_keys fk
         JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
         JOIN sys.tables pt ON pt.object_id = fk.parent_object_id JOIN sys.schemas ps ON ps.schema_id = pt.schema_id
         JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
         JOIN sys.tables rt ON rt.object_id = fk.referenced_object_id JOIN sys.schemas rs ON rs.schema_id = rt.schema_id
         JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
         WHERE fk.parent_object_id IN (SELECT id FROM @t) OR fk.referenced_object_id IN (SELECT id FROM @t)
         ORDER BY fk.name, fkc.constraint_column_id;
       SELECT object_id, SUM(CASE WHEN index_id IN (0, 1) THEN rows END) FROM sys.partitions WHERE object_id IN (SELECT id FROM @t) GROUP BY object_id;`,
      names.flatMap((n) => [n.schema, n.name]),
      'long',
    );
    const [headSet, colSet, idxSet, fkSet, rowSet] = sets;
    // Each table's rows, without the id(s) in front.
    const group = (rows: unknown[][] | undefined, ids: number): Map<number, unknown[][]> => {
      const m = new Map<number, unknown[][]>();
      for (const r of rows ?? []) {
        for (const id of new Set(r.slice(0, ids).map(Number))) {
          const list = m.get(id);
          if (list) list.push(r.slice(ids));
          else m.set(id, [r.slice(ids)]);
        }
      }
      return m;
    };
    const cols = group(colSet?.rows, 1);
    const idx = group(idxSet?.rows, 1);
    const fks = group(fkSet?.rows, 2);
    const rowsOf = new Map((rowSet?.rows ?? []).map((r) => [Number(r[0]), r[1]]));
    return (headSet?.rows ?? []).map((h) => {
      const id = Number(h[0]);
      return sqlServerDetails(database, String(h[2]), String(h[3]), h.slice(4), cols.get(id) ?? [], idx.get(id) ?? [], fks.get(id) ?? [], rowsOf.get(id));
    });
  }

  async definition(database: string, schema: string, name: string): Promise<string> {
    const [row] = await this.rows(database, `SELECT OBJECT_DEFINITION(OBJECT_ID(QUOTENAME(@p0) + '.' + QUOTENAME(@p1)))`, [schema, name]);
    const text = row?.[0];
    if (typeof text !== 'string') throw Object.assign(new Error(`The definition of ${schema}.${name} can’t be read (it may be encrypted, or VIEW DEFINITION is missing).`), { name: 'RequestError', number: 229 });
    return text.trim();
  }

  async query(database: string, sql: string, params: (string | null)[], opts: QueryOptions = {}): Promise<RawResult> {
    const [first] = await this.exec(database, sql, params, opts.long ? 'long' : opts.data ? 'data' : 'tree');
    return first ?? { columns: [], rows: [] };
  }

  async plan(database: string, sql: string, params: (string | null)[], opts: { console?: boolean } = {}): Promise<unknown> {
    // The console's plan, read quietly after every run, on the long reads' connection; the Data tab's gauge on its own.
    const c = opts.console ? await this.pooled(this.longReaders, database) : await this.pooled(this.datas, database, DATA_LANE);
    return c.exclusive(async () => {
      await c.request('SET SHOWPLAN_XML ON', [], { batch: true });
      try {
        // A plan comes back for a batch, not for sp_executesql, and a batch's plan doesn't know what a
        // DECLAREd variable will hold (nothing runs while SHOWPLAN is on): it estimates from the average
        // (OPTION (RECOMPILE) doesn't change that). So the Data tab's own text, whose parameters are @pN,
        // gets them as literals, estimated like the sniffed values its page runs with; the console's
        // text is only given its variables.
        const text = (!opts.console && inlinedPlanText(sql, params)) || `${params.map(declareOf).join('\n')}\n${sql}`;
        const sets = await c.request(text, [], { batch: true });
        return sets.map((s) => s.rows[0]?.[0]).find((v) => typeof v === 'string') ?? '';
      } finally {
        await c.request('SET SHOWPLAN_XML OFF', [], { batch: true }).catch(() => c.close());
      }
    });
  }

  async search(database: string, text: string): Promise<SqlSearchHit[]> {
    const rows = await this.rows(
      database,
      `SELECT TOP (200) kind, sch, nm, col, typ FROM (
         SELECT CASE o.type WHEN 'U' THEN 'table' WHEN 'V' THEN 'view' WHEN 'P' THEN 'procedure' ELSE 'function' END AS kind,
                s.name AS sch, o.name AS nm, NULL AS col, NULL AS typ,
                CASE WHEN o.name LIKE @p0 ESCAPE '\\' THEN 0 ELSE 1 END AS rank
           FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
           WHERE o.type IN ('U', 'V', 'P', 'FN', 'IF', 'TF') AND o.is_ms_shipped = 0
             AND (o.name LIKE @p0 ESCAPE '\\' OR (s.name + '.' + o.name) LIKE @p0 ESCAPE '\\')
         UNION ALL
         SELECT 'column', s.name, o.name, c.name, TYPE_NAME(c.user_type_id),
                CASE WHEN c.name LIKE @p0 ESCAPE '\\' THEN 2 ELSE 3 END
           FROM sys.columns c JOIN sys.objects o ON o.object_id = c.object_id JOIN sys.schemas s ON s.schema_id = o.schema_id
           WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0
             AND (c.name LIKE @p0 ESCAPE '\\' OR (o.name + '.' + c.name) LIKE @p0 ESCAPE '\\')) x
       ORDER BY rank, LEN(COALESCE(col, nm)), nm`,
      [likePattern(text, 'contains')],
    );
    return rows.map(([kind, schema, name, column, type]) => ({
      database,
      kind: kind as SqlSearchHit['kind'],
      schema: schema as string,
      name: name as string,
      ...(column ? { column: column as string, type: type as string } : {}),
    }));
  }

  async catalog(database: string): Promise<SqlCatalog> {
    const sets = await this.exec(
      database,
      `SELECT s.name, o.name, CASE o.type WHEN 'V' THEN 'view' ELSE 'table' END, c.name, TYPE_NAME(c.user_type_id), c.max_length, c.precision, c.scale, c.is_nullable
         FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id JOIN sys.columns c ON c.object_id = o.object_id
         WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0 ORDER BY s.name, o.name, c.column_id;
       SELECT ps.name, pt.name, pc.name, rs.name, rt.name, rc.name, fk.name
         FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
         JOIN sys.tables pt ON pt.object_id = fk.parent_object_id JOIN sys.schemas ps ON ps.schema_id = pt.schema_id
         JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
         JOIN sys.tables rt ON rt.object_id = fk.referenced_object_id JOIN sys.schemas rs ON rs.schema_id = rt.schema_id
         JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
         ORDER BY fk.name, fkc.constraint_column_id;
       SELECT s.name, o.name, CASE WHEN o.type = 'P' THEN 'procedure' ELSE 'function' END, p.name, TYPE_NAME(p.user_type_id), p.max_length, p.precision, p.scale
         FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id LEFT JOIN sys.parameters p ON p.object_id = o.object_id AND p.parameter_id > 0
         WHERE o.type IN ('P', 'FN', 'IF', 'TF') AND o.is_ms_shipped = 0 ORDER BY s.name, o.name, p.parameter_id;`,
      [],
      'long',
    );
    const catalog: SqlCatalog = { objects: [], foreignKeys: [], routines: [] };
    for (const [schema, name, kind, col, type, ml, pr, sc, nul] of sets[0]?.rows ?? []) {
      let o = catalog.objects.at(-1);
      if (!o || o.schema !== schema || o.name !== name) {
        o = { schema: schema as string, name: name as string, kind: kind as 'table' | 'view', columns: [] };
        catalog.objects.push(o);
      }
      o.columns.push({ name: col as string, type: sqlServerType(type as string, ml as number, pr as number, sc as number), nullable: !!nul });
    }
    const fks = new Map<string, SqlCatalog['foreignKeys'][number]>();
    for (const [ps, pt, pc, rs, rt, rc, fname] of sets[1]?.rows ?? []) {
      let fk = fks.get(fname as string);
      if (!fk) {
        fk = { schema: ps as string, table: pt as string, columns: [], refSchema: rs as string, refTable: rt as string, refColumns: [] };
        fks.set(fname as string, fk);
      }
      fk.columns.push(pc as string);
      fk.refColumns.push(rc as string);
    }
    catalog.foreignKeys = [...fks.values()];
    for (const [schema, name, kind, pname, type, ml, pr, sc] of sets[2]?.rows ?? []) {
      let r = catalog.routines.at(-1);
      if (!r || r.schema !== schema || r.name !== name) {
        r = { schema: schema as string, name: name as string, kind: kind as 'procedure' | 'function', params: [] };
        catalog.routines.push(r);
      }
      if (pname) r.params.push({ name: pname as string, type: sqlServerType(type as string, ml as number, pr as number, sc as number) });
    }
    return catalog;
  }

  /** The console's connection to a database, apart from the tree's. */
  private consoleOf(database: string): Promise<Conn> {
    return this.pooled(this.consoles, database);
  }

  /** A connection of a pool (long reads, Data tab, console, writer), opened again once closed (it closes when idle). */
  private pooled(map: Map<string, Promise<Conn>>, database: string, lane: Lane = POOL_LANE): Promise<Conn> {
    const key = database.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      return existing.then((c) => {
        if (!c.closed) return c;
        map.delete(key);
        return this.pooled(map, database, lane);
      });
    }
    const opening = this.open(database, lane);
    map.set(key, opening);
    opening.catch(() => map.delete(key));
    return opening;
  }

  async transaction<T>(database: string, fn: (exec: TxExec) => Promise<T>, keep: (result: T) => boolean): Promise<T> {
    const c = await this.pooled(this.writers, database);
    return c.exclusive(async () => {
      // XACT_ABORT: an error rolls the whole transaction back, never half of it.
      await c.request('SET XACT_ABORT ON; BEGIN TRANSACTION', [], { batch: true });
      let kept = false;
      try {
        const result = await fn(async (sql, params) => {
          const sets = await c.request(sql, params);
          return { rows: sets.flatMap((x) => x.rows), rowCount: sets.rowCount };
        });
        kept = keep(result);
        await c.request(kept ? 'COMMIT TRANSACTION' : 'ROLLBACK TRANSACTION', [], { batch: true });
        return result;
      } catch (err) {
        await c.request('IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION', [], { batch: true }).catch(() => c.close());
        throw err;
      } finally {
        await c.reset().catch(() => c.close());
      }
    });
  }

  async runWrite(database: string, text: string, runId: string, maxRows: number, keep: (rows: number) => boolean, opts: WriteOptions = {}): Promise<RawWrite> {
    const c = await this.pooled(this.writers, database);
    return c.exclusive(async () => {
      c.sessionId ??= await c.request('SELECT @@SPID').then((sets) => sets[0]?.rows[0]?.[0] as number | undefined);
      this.runs.set(runId, c);
      c.messages.length = 0;
      const results: SqlResultSet[] = [];
      const messages: SqlRunMessage[] = [];
      let cancelled = false;
      let failed = false;
      let rows = 0;
      let kept = false;
      let preludeRows: unknown[][] | undefined;
      // Rows kept within maxRows and the budget; a change is never stopped for them (only what it returns is cut).
      const collector = new RunCollector(maxRows);
      try {
        await c.request('SET XACT_ABORT ON; BEGIN TRANSACTION', [], { batch: true });
        if (opts.prelude) preludeRows = (await c.request(opts.prelude, [], { batch: true })).flatMap((x) => x.rows);
        for (const batch of splitBatches(text)) {
          const sets: SqlResultSet[] = [];
          try {
            const done = await c.request(batch.text, [], {
              batch: true,
              onColumns: (columns) => sets.push(collector.open(columns)),
              onRow: (cells, _set, dates) => {
                const set = sets.at(-1);
                if (set) collector.add(set, cells, dates);
              },
            });
            // tedious counts the rows read with the rows changed: the result sets' rows come off.
            rows += Math.max(0, done.rowCount - sets.reduce((n, x) => n + x.rowCount, 0));
          } catch (err) {
            if ((err as { code?: string }).code === 'ECANCEL') cancelled = true;
            else messages.push(errorMessage(err, batch.line - 1));
            failed = true;
            results.push(...sets);
            break;
          } finally {
            for (const m of c.messages.splice(0)) messages.push(m.line ? { ...m, line: m.line + batch.line - 1 } : m);
          }
          results.push(...sets);
        }
        kept = !failed && keep(rows);
        await c.request(kept ? 'IF @@TRANCOUNT > 0 COMMIT TRANSACTION' : 'IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION', [], { batch: true });
      } catch (err) {
        await c.request('IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION', [], { batch: true }).catch(() => c.close());
        throw err;
      } finally {
        this.runs.delete(runId);
        await c.reset().catch(() => c.close());
      }
      return { results, messages, rows, kept, failed, ...(cancelled ? { cancelled: true } : {}), ...(preludeRows ? { preludeRows } : {}) };
    });
  }

  async run(database: string, text: string, runId: string, maxRows: number): Promise<RawRun> {
    const c = await this.consoleOf(database);
    return c.exclusive(async () => {
      c.sessionId ??= await c.request('SELECT @@SPID').then((sets) => sets[0]?.rows[0]?.[0] as number | undefined);
      this.runs.set(runId, c);
      c.messages.length = 0;
      const results: SqlResultSet[] = [];
      const messages: SqlRunMessage[] = [];
      let cancelled = false;
      // Once nothing more can be kept, the server is asked to stop (its rows aren't read for nothing):
      // the budget spent stops any read; maxRows only a single read, whose rest is all that's lost.
      const collector = new RunCollector(maxRows);
      const single = stopsAtMaxRows(classifySql('sqlserver', text));
      let capped = false;
      try {
        for (const batch of splitBatches(text)) {
          const sets: SqlResultSet[] = [];
          try {
            await c.request(batch.text, [], {
              batch: true,
              onColumns: (columns) => sets.push(collector.open(columns)),
              onRow: (cells, _set, dates) => {
                const set = sets.at(-1);
                if (!set || !collector.add(set, cells, dates) || capped || !(collector.full || single)) return;
                capped = true;
                set.rowCountAtLeast = true;
                c.connection.cancel();
              },
            });
          } catch (err) {
            if ((err as { code?: string }).code === 'ECANCEL') {
              if (!capped) cancelled = true;
            } else messages.push(errorMessage(err, batch.line - 1));
            results.push(...sets);
            if (capped && !single) messages.push({ kind: 'info', text: BUDGET_STOP_TEXT });
            break;
          } finally {
            for (const m of c.messages.splice(0)) messages.push(m.line ? { ...m, line: m.line + batch.line - 1 } : m);
          }
          results.push(...sets);
          if (capped) break;
        }
      } finally {
        this.runs.delete(runId);
        // Whatever the text set (SET options, an open transaction) goes with it.
        await c.request('IF @@TRANCOUNT > 0 ROLLBACK', [], { batch: true }).catch(() => undefined);
        await c.reset().catch(() => c.close());
      }
      return { results, messages, ...(cancelled ? { cancelled: true } : {}) };
    });
  }

  runningSession(runId: string): number | undefined {
    return this.runs.get(runId)?.sessionId;
  }

  async cancel(runId: string): Promise<void> {
    cancelSqlOp(runId);
    this.runs.get(runId)?.connection.cancel();
  }

  async describe(database: string, text: string): Promise<SqlDescribeResult> {
    const mine = ++this.describeSeq;
    // The long reads' connection, not the console's: a Run never waits behind a check (each batch costs
    // several round trips), and a check waits behind a long read at worst, which only delays a squiggle.
    const c = await this.pooled(this.longReaders, database || this.home);
    return c.exclusive(async () => {
      for (const batch of splitBatches(text)) {
        // Typed again since (waiting behind a long read, or between two batches): the window no longer waits for this one.
        if (mine !== this.describeSeq) return { ok: true };
        try {
          await c.request('SET PARSEONLY ON', [], { batch: true });
          await c.request(batch.text, [], { batch: true });
        } catch (err) {
          const m = errorMessage(err, batch.line - 1);
          return { ok: false, message: m.text, ...(m.line ? { line: m.line } : {}) };
        } finally {
          await c.request('SET PARSEONLY OFF', [], { batch: true }).catch(() => c.close());
        }
        try {
          // Names checked by the server, without running it.
          await c.request('EXEC sp_describe_first_result_set @tsql = @p0', [batch.text]);
        } catch (err) {
          // Several errors (the text's, then the procedure's own "could not be analyzed") arrive as one AggregateError: the first is the text's.
          const first = (err as { errors?: unknown[] }).errors?.[0] ?? err;
          const m = errorMessage(first, batch.line - 1);
          // Its own errors (a temp table, dynamic SQL) say nothing of the text.
          if ((first as { number?: number }).number === 11526 || (first as { number?: number }).number === 11529) continue;
          return { ok: false, message: m.text.replace(/^The metadata could not be determined because /, ''), ...(m.line ? { line: m.line } : {}) };
        }
      }
      return { ok: true };
    });
  }

  async dispose(): Promise<void> {
    const all = [...this.readers.values(), ...this.datas.values(), ...this.longReaders.values(), ...this.consoles.values(), ...this.writers.values()];
    this.readers.clear();
    this.datas.clear();
    this.longReaders.clear();
    this.consoles.clear();
    this.writers.clear();
    await Promise.all(all.map((p) => p.then((c) => c.close(), () => undefined)));
  }
}
