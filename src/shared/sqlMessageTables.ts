// Message tables (lot 6, decision 10A): the tables a messaging framework keeps its queues in,
// found by their columns, never by their name alone, and opened as Ridestack queues. NServiceBus
// (the SQL Server and PostgreSQL transports: a table per queue, the error queue among them, the
// delayed messages, the outbox of its SQL persistence), MassTransit's SQL transport (its queues
// are rows of `queue`, their messages in `message` and `message_delivery`; each queue has its
// _error and _skipped queues), pgmq (a q_ table per queue, its a_ archive). Reads never take a
// message: SQL Server reads with READPAST (consumers are never blocked or waited for), pgmq's
// visibility time is never touched. Changes are plain statements on the tables, their keys
// written as checked literals so that the rules for database changes (17A) see what runs;
// reads send their cursor as a parameter (one statement text, so one plan on SQL Server).
// Pure: no imports but types (tests/sqlMessageTables.test.mjs reads it directly).
import type { BrokerCapabilities, EntityCapabilities, EntityNode, MessageDto, SqlEngine } from './types';

export type SqlMessageFlavor = 'nservicebus' | 'nservicebusDelayed' | 'nservicebusOutbox' | 'masstransit' | 'pgmq' | 'pgmqArchive';

/** A column's name as compared: lower case, without underscores (CorrelationId = correlation_id). */
export const norm = (name: string): string => name.toLowerCase().replace(/_/g, '');

/** A column of the database, as main reads them (columnsSql). */
export interface ColumnRow {
  schema: string;
  table: string;
  column: string;
  type: string;
}

/** A table recognized: its framework, its columns by their compared name. */
export interface DetectedTable {
  flavor: SqlMessageFlavor;
  schema: string;
  table: string;
  /** Compared name → the column's own name. */
  columns: Record<string, string>;
  /** The column that orders and names its messages (RowVersion, seq, msg_id…). */
  key: string;
  /** NServiceBus: an error queue (its name says so). */
  error?: boolean;
}

/** MassTransit's transport in one schema: its three tables. */
export interface DetectedMassTransit {
  schema: string;
  queue: { table: string; columns: Record<string, string> };
  message: { table: string; columns: Record<string, string> };
  delivery: { table: string; columns: Record<string, string> };
}

export interface Detection {
  tables: DetectedTable[];
  masstransit: DetectedMassTransit[];
}

const has = (cols: Record<string, string>, ...names: string[]): boolean => names.every((n) => n in cols);

/** The message tables among these columns (several schemas, one database). */
export function detectMessageTables(engine: SqlEngine, rows: ColumnRow[]): Detection {
  const byTable = new Map<string, { schema: string; table: string; columns: Record<string, string> }>();
  for (const r of rows) {
    const k = `${r.schema}\u0000${r.table}`;
    const t = byTable.get(k) ?? { schema: r.schema, table: r.table, columns: {} };
    t.columns[norm(r.column)] = r.column;
    byTable.set(k, t);
  }
  const tables: DetectedTable[] = [];
  const schemas = new Map<string, Map<string, { table: string; columns: Record<string, string> }>>();
  for (const t of byTable.values()) {
    const c = t.columns;
    const order = 'rowversion' in c ? 'rowversion' : 'seq' in c ? 'seq' : null;
    // NServiceBus's queue table: Id, Headers, Body and the identity that orders them; CorrelationId or ReplyToAddress.
    if (order && has(c, 'id', 'headers', 'body') && ('correlationid' in c || 'replytoaddress' in c)) {
      tables.push({ flavor: 'nservicebus', schema: t.schema, table: t.table, columns: c, key: c[order], ...(/(^|[._-])error$/i.test(t.table) ? { error: true } : {}) });
    } else if (order && has(c, 'headers', 'body', 'due') && !('id' in c)) {
      tables.push({ flavor: 'nservicebusDelayed', schema: t.schema, table: t.table, columns: c, key: c[order] });
    } else if (has(c, 'messageid', 'dispatched', 'operations')) {
      tables.push({ flavor: 'nservicebusOutbox', schema: t.schema, table: t.table, columns: c, key: c.messageid });
    } else if (engine === 'postgres' && has(c, 'msgid', 'readct', 'enqueuedat', 'vt', 'message') && /^[qa]_/.test(t.table)) {
      tables.push({ flavor: 'archivedat' in c && t.table.startsWith('a_') ? 'pgmqArchive' : 'pgmq', schema: t.schema, table: t.table, columns: c, key: c.msgid });
    }
    const s = schemas.get(t.schema) ?? new Map();
    s.set(norm(t.table), { table: t.table, columns: c });
    schemas.set(t.schema, s);
  }
  const masstransit: DetectedMassTransit[] = [];
  for (const [schema, s] of schemas) {
    const queue = s.get('queue');
    const message = s.get('message');
    const delivery = s.get('messagedelivery');
    if (!queue || !message || !delivery) continue;
    if (!has(queue.columns, 'id', 'name', 'type')) continue;
    if (!has(message.columns, 'transportmessageid', 'headers', 'body', 'messageid')) continue;
    if (!has(delivery.columns, 'messagedeliveryid', 'transportmessageid', 'queueid', 'enqueuetime', 'deliverycount')) continue;
    masstransit.push({ schema, queue, message, delivery });
  }
  const sort = (a: { schema: string; table?: string }, b: { schema: string; table?: string }): number => `${a.schema}.${a.table ?? ''}`.localeCompare(`${b.schema}.${b.table ?? ''}`);
  return { tables: tables.sort(sort), masstransit: masstransit.sort(sort) };
}

/**
 * The columns of the tables that may hold messages, in one pass over the catalogs (never
 * INFORMATION_SCHEMA, which joins half of them for every column): a table with one of the
 * telling columns (compared as `norm` does) or named queue, its columns in their order. SQL
 * Server compares the names in a binary collation, which is several times cheaper than the
 * database's own; PostgreSQL leaves out the system schemas and the temporary tables, and keeps
 * the tables and columns the login may see, as information_schema does.
 */
export function columnsSql(engine: SqlEngine): string {
  const telling = `('headers', 'message', 'operations', 'transportmessageid', 'messagedeliveryid')`;
  if (engine === 'sqlserver') {
    return `WITH k AS (
  SELECT object_id FROM sys.columns WHERE LOWER(REPLACE(name COLLATE Latin1_General_BIN2, N'_', N'')) IN ${telling}
  UNION
  SELECT object_id FROM sys.tables WHERE LOWER(name) = 'queue'
)
SELECT s.name, t.name, c.name, TYPE_NAME(c.system_type_id)
FROM k
JOIN sys.tables t ON t.object_id = k.object_id
JOIN sys.schemas s ON s.schema_id = t.schema_id
JOIN sys.columns c ON c.object_id = k.object_id
ORDER BY s.name, t.name, c.column_id`;
  }
  return `SELECT n.nspname, c.relname, a.attname, format_type(a.atttypid, NULL)
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
WHERE c.relkind IN ('r', 'p') AND c.relpersistence <> 't' AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND (lower(c.relname) = 'queue' OR c.oid IN (
    SELECT k.attrelid FROM pg_attribute k WHERE k.attnum > 0 AND NOT k.attisdropped AND lower(replace(k.attname, '_', '')) IN ${telling}))
  AND (pg_has_role(c.relowner, 'USAGE') OR has_table_privilege(c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') OR has_any_column_privilege(c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
  AND (pg_has_role(c.relowner, 'USAGE') OR has_column_privilege(c.oid, a.attnum, 'SELECT, INSERT, UPDATE, REFERENCES'))
ORDER BY n.nspname, c.relname, a.attnum`;
}

// ─── Queues, as Ridestack opens them ──────────────────────────────────────────────────────

/** A queue of a message table: what an EntityId names (checked again in main against what it found). */
export interface SqlQueueRef {
  database: string;
  flavor: SqlMessageFlavor;
  schema: string;
  /** The table holding its messages (MassTransit: the schema's `queue` table, its queue named by `queue`). */
  table: string;
  /** MassTransit: the queue's name and id. */
  queue?: string;
  queueId?: string;
}

export function queueIdOf(ref: SqlQueueRef): string {
  return JSON.stringify(['sqlq', ref.database, ref.flavor, ref.schema, ref.table, ref.queue ?? null, ref.queueId ?? null]);
}

export function parseQueueId(id: unknown): SqlQueueRef | null {
  if (typeof id !== 'string' || id.length > 2000) return null;
  let v: unknown;
  try {
    v = JSON.parse(id);
  } catch {
    return null;
  }
  if (!Array.isArray(v) || v[0] !== 'sqlq' || v.length !== 7) return null;
  const [, database, flavor, schema, table, queue, queueId] = v as unknown[];
  const flavors: SqlMessageFlavor[] = ['nservicebus', 'nservicebusDelayed', 'nservicebusOutbox', 'masstransit', 'pgmq', 'pgmqArchive'];
  if (typeof database !== 'string' || typeof schema !== 'string' || typeof table !== 'string' || !flavors.includes(flavor as SqlMessageFlavor)) return null;
  return {
    database,
    flavor: flavor as SqlMessageFlavor,
    schema,
    table,
    ...(typeof queue === 'string' ? { queue } : {}),
    ...(typeof queueId === 'string' && /^\d{1,19}$/.test(queueId) ? { queueId } : {}),
  };
}

/** MassTransit's kinds of queue (the `type` column). */
export const MT_QUEUE = 1;
export const MT_ERROR = 2;
export const MT_SKIPPED = 3;

/** What the tree and the queue's card call it. */
export const FLAVOR_WORDS: Record<SqlMessageFlavor, string> = {
  nservicebus: 'NServiceBus queue',
  nservicebusDelayed: 'NServiceBus delayed messages',
  nservicebusOutbox: 'NServiceBus outbox',
  masstransit: 'MassTransit queue',
  pgmq: 'pgmq queue',
  pgmqArchive: 'pgmq archive',
};

/**
 * What a SQL tab's message tables can do, as the broker views read it (each queue narrows it:
 * queueCapabilities). Read page by page by key, no live tail, no dead-letter queue of their own
 * (an error queue is a queue of its own, which resubmits), moved within one framework.
 */
export const SQL_QUEUE_CAPABILITIES: BrokerCapabilities = {
  browse: 'peek',
  paging: true,
  liveTail: false,
  positions: false,
  enqueuedTime: 'sender',
  deadLetter: 'none',
  scheduledMessages: false,
  sessions: false,
  deliveryCount: true,
  actions: { delete: true, deadLetter: false, resubmit: false, cancelScheduled: false, move: true },
  purge: { full: true, byDate: false },
  manage: { create: [], edit: [], delete: [] },
  routing: null,
  configExport: false,
  sendFields: ['subject', 'contentType', 'correlationId', 'replyTo'],
  typedProperties: false,
};

const ACTIONS_NONE = { delete: false, deadLetter: false, resubmit: false, cancelScheduled: false, move: false };

/** What each kind of queue can do: the error queues resubmit, an outbox is only read. */
export function queueCapabilities(flavor: SqlMessageFlavor, errorQueue: boolean): EntityCapabilities {
  switch (flavor) {
    case 'nservicebusOutbox':
      return { actions: ACTIONS_NONE, purge: { full: false, byDate: false } };
    case 'nservicebusDelayed':
    case 'pgmqArchive':
      return { actions: { ...ACTIONS_NONE, delete: true }, purge: { full: true, byDate: false } };
    default:
      return { actions: { ...ACTIONS_NONE, delete: true, move: true, resubmit: errorQueue }, purge: { full: true, byDate: false } };
  }
}

/** The node of a queue, for the window. */
export function queueNode(ref: SqlQueueRef, opts: { name: string; error?: boolean; count?: number; detail?: string }): EntityNode {
  const sendable = ref.flavor === 'nservicebus' || ref.flavor === 'masstransit' || ref.flavor === 'pgmq';
  return {
    id: queueIdOf(ref),
    kind: 'queue',
    name: opts.name,
    browsable: true,
    sendable,
    detail: opts.detail ?? FLAVOR_WORDS[ref.flavor],
    capabilities: queueCapabilities(ref.flavor, !!opts.error),
    ...(opts.error ? { role: 'dead-letter' as const } : {}),
    ...(opts.count !== undefined ? { counts: { active: opts.count } } : {}),
  };
}

/** A MassTransit queue's name without its suffix: the queue its errors and skipped messages came from. */
export function massTransitOrigin(name: string): string | null {
  const m = /^(.+)_(error|skipped)$/.exec(name);
  return m ? m[1] : null;
}

/**
 * NServiceBus's address of a queue (NServiceBus.FailedQ): "Orders", "Orders@[dbo]", "Orders@[dbo]@[Sales]"
 * (PostgreSQL: "orders@public"): its table and schema.
 */
export function nsbAddress(address: string, defaultSchema: string): { table: string; schema: string } | null {
  const parts = address.split('@').map((p) => p.trim().replace(/^\[(.*)\]$/, '$1').replace(/^"(.*)"$/, '$1'));
  if (!parts[0]) return null;
  return { table: parts[0], schema: parts[1] || defaultSchema };
}

// ─── SQL ─────────────────────────────────────────────────────────────────────────────────

export function quoteId(engine: SqlEngine, name: string): string {
  return engine === 'sqlserver' ? `[${name.replace(/]/g, ']]')}]` : `"${name.replace(/"/g, '""')}"`;
}
const qualified = (engine: SqlEngine, schema: string, table: string): string => `${quoteId(engine, schema)}.${quoteId(engine, table)}`;

/** A message's key, checked: digits (an identity) or text for an outbox; never anything else in SQL. */
export function checkKeys(keys: readonly string[], max = 5000): string[] {
  if (keys.length > max) throw new Error(`At most ${max.toLocaleString('en-US')} messages at a time.`);
  for (const k of keys) if (!/^\d{1,19}$/.test(k)) throw new Error('A message’s key isn’t one Ridestack gave.');
  return [...new Set(keys)];
}

const isGuid = (v: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** GUIDs as SQL literals, checked. */
export function guidList(engine: SqlEngine, ids: readonly string[]): string {
  for (const id of ids) if (!isGuid(id)) throw new Error('Not a message id.');
  return ids.map((id) => (engine === 'sqlserver' ? `'${id}'` : `'${id}'::uuid`)).join(', ');
}

/** Columns PostgreSQL keeps as json or jsonb: read as text (pg parses them otherwise, losing their exact text). */
const JSON_COLUMNS = ['message', 'headers', 'operations', 'transportheaders', 'host'];

/** A table's columns, as a SELECT list aliased by their compared names. */
function selectList(engine: SqlEngine, columns: Record<string, string>, wanted: readonly string[], prefix = ''): string {
  return wanted
    .filter((n) => n in columns)
    .map((n) => {
      const col = `${prefix}${quoteId(engine, columns[n])}`;
      // Bodies and headers as text where they are JSON (PostgreSQL's jsonb comes back parsed otherwise).
      const text = engine === 'postgres' && JSON_COLUMNS.includes(n) ? `${col}::text` : col;
      return `${text} AS ${quoteId(engine, n)}`;
    })
    .join(', ');
}

const NSB_COLUMNS = ['id', 'correlationid', 'replytoaddress', 'recoverable', 'expires', 'headers', 'body', 'rowversion', 'seq', 'due'] as const;
const OUTBOX_COLUMNS = ['messageid', 'dispatched', 'dispatchedat', 'persistenceversion', 'operations'] as const;
const PGMQ_COLUMNS = ['msgid', 'readct', 'enqueuedat', 'vt', 'message', 'headers', 'archivedat'] as const;
const MT_MESSAGE = ['transportmessageid', 'contenttype', 'messagetype', 'body', 'binarybody', 'messageid', 'correlationid', 'conversationid', 'requestid', 'initiatorid', 'sourceaddress', 'destinationaddress', 'responseaddress', 'faultaddress', 'senttime', 'headers'] as const;
const MT_DELIVERY = ['messagedeliveryid', 'queueid', 'priority', 'enqueuetime', 'expirationtime', 'partitionkey', 'routingkey', 'consumerid', 'lockid', 'deliverycount', 'maxdeliverycount', 'lastdelivered'] as const;

/**
 * A checked key as a parameter, cast in SQL (the parameters are text): a statement whose text
 * never changes from one page to the next, so SQL Server keeps one plan for it instead of
 * compiling and caching one for every cursor (a TOP query isn't parameterized by itself).
 */
function keyParam(engine: SqlEngine, i: number): string {
  return engine === 'sqlserver' ? `CAST(@p${i} AS bigint)` : `$${i + 1}::bigint`;
}

/** A message table's first messages from `after` (a key), oldest first; READPAST on SQL Server. */
export function peekSql(engine: SqlEngine, t: DetectedTable, count: number, after?: string): { sql: string; params: (string | null)[] } {
  const n = Math.max(1, Math.min(Math.round(count), 1000));
  const from = `${qualified(engine, t.schema, t.table)}${engine === 'sqlserver' ? ' WITH (READPAST)' : ''}`;
  const key = quoteId(engine, t.key);
  const cols = t.flavor === 'nservicebusOutbox' ? OUTBOX_COLUMNS : t.flavor === 'pgmq' || t.flavor === 'pgmqArchive' ? PGMQ_COLUMNS : NSB_COLUMNS;
  const list = selectList(engine, t.columns, cols);
  const params: (string | null)[] = [];
  let where = '';
  if (after !== undefined) {
    if (t.flavor === 'nservicebusOutbox') {
      params.push(after);
      where = ` WHERE ${key} > ${engine === 'sqlserver' ? '@p0' : '$1'}`;
    } else {
      checkKeys([after]);
      params.push(after);
      where = ` WHERE ${key} > ${keyParam(engine, 0)}`;
    }
  }
  const sql =
    engine === 'sqlserver'
      ? `SELECT TOP (${n}) ${list} FROM ${from}${where} ORDER BY ${key}`
      : `SELECT ${list} FROM ${from}${where} ORDER BY ${key} LIMIT ${n}`;
  return { sql, params };
}

/** Below this many rows estimated, a message table is counted exactly; above it, the estimate is shown. */
export const EXACT_COUNT_BELOW = 100_000;

/** PostgreSQL's pages (8 KB) below which a table the statistics don't know yet is counted exactly. */
const UNKNOWN_SMALL_PAGES = 1000;

/**
 * What the statistics give the tables, one query for them all. Row: schema, table, rows
 * (SQL Server: sys.partitions, kept up to date as rows come and go; PostgreSQL: pg_class.reltuples
 * as of the last ANALYZE or VACUUM, -1 when there was none), then PostgreSQL's pages now (none for
 * a partitioned table) and the live tuples its counters hold. Names as parameters.
 */
export function estimateSql(engine: SqlEngine, tables: Pick<DetectedTable, 'schema' | 'table'>[]): { sql: string; params: string[] } {
  const params = tables.map((t) => qualified(engine, t.schema, t.table));
  if (engine === 'sqlserver') {
    const ids = params.map((_, i) => `OBJECT_ID(@p${i})`).join(', ');
    return {
      sql: `SELECT OBJECT_SCHEMA_NAME(object_id), OBJECT_NAME(object_id), SUM(rows) FROM sys.partitions WHERE index_id IN (0, 1) AND object_id IN (${ids}) GROUP BY object_id`,
      params,
    };
  }
  const ids = params.map((_, i) => `to_regclass($${i + 1})`).join(', ');
  return {
    sql: `SELECT n.nspname, c.relname, c.reltuples::bigint, CASE WHEN c.relkind = 'r' THEN pg_relation_size(c.oid) / current_setting('block_size')::int END, pg_stat_get_live_tuples(c.oid) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid IN (${ids})`,
    params,
  };
}

/**
 * The rows a table has by its statistics (a row of estimateSql), or null to count it exactly: no
 * statistics, or statistics that disagree. PostgreSQL's live counters follow the rows as they
 * come and go (some seconds late) where reltuples waits for the next ANALYZE, but they start at
 * zero after a crash or a reset: they are taken when they are not far below reltuples, and a
 * table they put far below it is counted. A table it has never analyzed (-1) is known by its
 * counters when it is large, and counted when it is small.
 */
export function countFromEstimate(row: readonly unknown[] | undefined): number | null {
  const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const rows = row ? num(row[2]) : null;
  if (!row || rows === null) return null;
  const pages = num(row[3]);
  const live = num(row[4]);
  if (rows >= 0) {
    if (pages === null || live === null) return rows;
    return live >= 0.8 * rows ? live : null;
  }
  if (pages === null || pages <= UNKNOWN_SMALL_PAGES) return null;
  return live !== null && live >= EXACT_COUNT_BELOW ? live : null;
}

export function countSql(engine: SqlEngine, t: DetectedTable): string {
  return engine === 'sqlserver' ? `SELECT COUNT_BIG(*) FROM ${qualified(engine, t.schema, t.table)} WITH (READPAST)` : `SELECT COUNT(*) FROM ${qualified(engine, t.schema, t.table)}`;
}

/** Several tables counted in one round trip: their place in `tables`, then their rows. */
export function countAllSql(engine: SqlEngine, tables: Pick<DetectedTable, 'schema' | 'table'>[]): string {
  const count = engine === 'sqlserver' ? 'COUNT_BIG(*)' : 'COUNT(*)';
  const lock = engine === 'sqlserver' ? ' WITH (READPAST)' : '';
  return tables.map((t, i) => `SELECT ${i}, ${count} FROM ${qualified(engine, t.schema, t.table)}${lock}`).join('\nUNION ALL\n');
}

/** MassTransit: a queue's deliveries and their messages, from `after` (a delivery id); the ids as parameters. */
export function massTransitPeekSql(engine: SqlEngine, mt: DetectedMassTransit, queueId: string, count: number, after?: string): { sql: string; params: string[] } {
  checkKeys([queueId, ...(after !== undefined ? [after] : [])]);
  const n = Math.max(1, Math.min(Math.round(count), 1000));
  const d = mt.delivery.columns;
  const m = mt.message.columns;
  const lock = engine === 'sqlserver' ? ' WITH (READPAST)' : '';
  const list = [selectList(engine, d, MT_DELIVERY, 'd.'), selectList(engine, m, MT_MESSAGE.filter((x) => x !== 'body' || engine === 'sqlserver'), 'm.'), ...(engine === 'postgres' && 'body' in m ? [`m.${quoteId(engine, m.body)}::text AS "body"`] : [])].filter(Boolean).join(', ');
  const from = `${qualified(engine, mt.schema, mt.delivery.table)} AS d${lock} JOIN ${qualified(engine, mt.schema, mt.message.table)} AS m${lock} ON m.${quoteId(engine, m.transportmessageid)} = d.${quoteId(engine, d.transportmessageid)}`;
  const params = [queueId, ...(after !== undefined ? [after] : [])];
  const where = `d.${quoteId(engine, d.queueid)} = ${keyParam(engine, 0)}${after !== undefined ? ` AND d.${quoteId(engine, d.messagedeliveryid)} > ${keyParam(engine, 1)}` : ''}`;
  const order = `d.${quoteId(engine, d.messagedeliveryid)}`;
  const sql = engine === 'sqlserver' ? `SELECT TOP (${n}) ${list} FROM ${from} WHERE ${where} ORDER BY ${order}` : `SELECT ${list} FROM ${from} WHERE ${where} ORDER BY ${order} LIMIT ${n}`;
  return { sql, params };
}

/** MassTransit: the queues and their message counts, the deliveries counted once for all of them. */
export function massTransitQueuesSql(engine: SqlEngine, mt: DetectedMassTransit): string {
  const q = mt.queue.columns;
  const d = mt.delivery.columns;
  const lock = engine === 'sqlserver' ? ' WITH (READPAST)' : '';
  const count = engine === 'sqlserver' ? 'COUNT_BIG' : 'COUNT';
  const counted = `SELECT d.${quoteId(engine, d.queueid)} AS ${quoteId(engine, 'queueid')}, ${count}(*) AS ${quoteId(engine, 'n')} FROM ${qualified(engine, mt.schema, mt.delivery.table)} AS d${lock} GROUP BY d.${quoteId(engine, d.queueid)}`;
  return `SELECT q.${quoteId(engine, q.id)} AS ${quoteId(engine, 'id')}, q.${quoteId(engine, q.name)} AS ${quoteId(engine, 'name')}, q.${quoteId(engine, q.type)} AS ${quoteId(engine, 'type')}, COALESCE(c.${quoteId(engine, 'n')}, 0) AS ${quoteId(engine, 'messages')} FROM ${qualified(engine, mt.schema, mt.queue.table)} AS q${lock} LEFT JOIN (${counted}) AS c ON c.${quoteId(engine, 'queueid')} = q.${quoteId(engine, q.id)} ORDER BY q.${quoteId(engine, q.name)}`;
}

/** MassTransit: one queue's message count (the queue's own deliveries, not every queue's). */
export function massTransitCountSql(engine: SqlEngine, mt: DetectedMassTransit, queueId: string): { sql: string; params: string[] } {
  checkKeys([queueId]);
  const d = mt.delivery.columns;
  const lock = engine === 'sqlserver' ? ' WITH (READPAST)' : '';
  return {
    sql: `SELECT ${engine === 'sqlserver' ? 'COUNT_BIG' : 'COUNT'}(*) FROM ${qualified(engine, mt.schema, mt.delivery.table)}${lock} WHERE ${quoteId(engine, d.queueid)} = ${keyParam(engine, 0)}`,
    params: [queueId],
  };
}

const inList = (keys: readonly string[]): string => checkKeys(keys).join(', ');

/** Deletes messages by key (a plain table). */
export function deleteSql(engine: SqlEngine, t: DetectedTable, keys: readonly string[]): string {
  return `DELETE FROM ${qualified(engine, t.schema, t.table)} WHERE ${quoteId(engine, t.key)} IN (${inList(keys)})`;
}

/** Empties a plain table. */
export function purgeSql(engine: SqlEngine, t: DetectedTable): string {
  return `DELETE FROM ${qualified(engine, t.schema, t.table)}`;
}

/** The columns a copy between two tables of one framework carries (the key and computed ones made anew). */
export function copyColumns(from: DetectedTable, to: DetectedTable): [string, string][] {
  const skip = new Set(['rowversion', 'seq', 'msgid', 'bodystring', 'archivedat']);
  return Object.keys(to.columns)
    .filter((n) => !skip.has(n) && n in from.columns)
    .map((n) => [from.columns[n], to.columns[n]]);
}

/**
 * Moves messages to another table of the same framework: copies, then deletes, in one
 * transaction. pgmq's copies are enqueued anew (visible now, never read).
 */
export function moveSql(engine: SqlEngine, from: DetectedTable, to: DetectedTable, keys: readonly string[]): string[] {
  if (from.flavor !== to.flavor || (from.flavor !== 'nservicebus' && from.flavor !== 'pgmq')) throw new Error('Messages move between queues of the same framework.');
  const pairs = copyColumns(from, to).filter(([, dest]) => !(from.flavor === 'pgmq' && ['enqueuedat', 'vt', 'readct'].includes(norm(dest))));
  const cols = pairs.map(([, d]) => quoteId(engine, d));
  const vals = pairs.map(([s]) => quoteId(engine, s));
  if (from.flavor === 'pgmq') {
    for (const [c, v] of [
      ['enqueuedat', 'now()'],
      ['vt', 'now()'],
      ['readct', '0'],
    ] as const) {
      if (c in to.columns) {
        cols.push(quoteId(engine, to.columns[c]));
        vals.push(v);
      }
    }
  }
  const list = inList(keys);
  return [
    `INSERT INTO ${qualified(engine, to.schema, to.table)} (${cols.join(', ')}) SELECT ${vals.join(', ')} FROM ${qualified(engine, from.schema, from.table)} WHERE ${quoteId(engine, from.key)} IN (${list}) ORDER BY ${quoteId(engine, from.key)}`,
    `DELETE FROM ${qualified(engine, from.schema, from.table)} WHERE ${quoteId(engine, from.key)} IN (${list})`,
  ];
}

/** MassTransit: moves deliveries to another queue (a resubmit: back to its queue, counted anew). */
export function massTransitMoveSql(engine: SqlEngine, mt: DetectedMassTransit, fromQueue: string, toQueue: string, keys: readonly string[]): string {
  checkKeys([fromQueue, toQueue]);
  const d = mt.delivery.columns;
  const now = engine === 'sqlserver' ? 'SYSUTCDATETIME()' : 'now()';
  const sets = [`${quoteId(engine, d.queueid)} = ${toQueue}`, `${quoteId(engine, d.enqueuetime)} = ${now}`, `${quoteId(engine, d.deliverycount)} = 0`];
  for (const c of ['lockid', 'consumerid', 'lastdelivered']) if (c in d) sets.push(`${quoteId(engine, d[c])} = NULL`);
  return `UPDATE ${qualified(engine, mt.schema, mt.delivery.table)} SET ${sets.join(', ')} WHERE ${quoteId(engine, d.messagedeliveryid)} IN (${inList(keys)}) AND ${quoteId(engine, d.queueid)} = ${fromQueue}`;
}

/** MassTransit: deletes deliveries of a queue (all of them without keys), then the messages left without one. */
export function massTransitDeleteSql(engine: SqlEngine, mt: DetectedMassTransit, queueId: string, keys: readonly string[] | null): { deliveries: string; messagesOf: (ids: string[]) => string | null; ids: string } {
  checkKeys([queueId]);
  const d = mt.delivery.columns;
  const m = mt.message.columns;
  const where = `${quoteId(engine, d.queueid)} = ${queueId}${keys ? ` AND ${quoteId(engine, d.messagedeliveryid)} IN (${inList(keys)})` : ''}`;
  const delivery = qualified(engine, mt.schema, mt.delivery.table);
  return {
    ids: `SELECT DISTINCT ${quoteId(engine, d.transportmessageid)} FROM ${delivery} WHERE ${where}`,
    deliveries: `DELETE FROM ${delivery} WHERE ${where}`,
    messagesOf: (ids) =>
      ids.length === 0
        ? null
        : `DELETE FROM ${qualified(engine, mt.schema, mt.message.table)} WHERE ${quoteId(engine, m.transportmessageid)} IN (${guidList(engine, ids)}) AND NOT EXISTS (SELECT 1 FROM ${delivery} AS x WHERE x.${quoteId(engine, d.transportmessageid)} = ${qualified(engine, mt.schema, mt.message.table)}.${quoteId(engine, m.transportmessageid)})`,
  };
}

// ─── Sending ─────────────────────────────────────────────────────────────────────────────

export interface OutgoingMessage {
  /** A GUID, made by main. */
  id: string;
  body: string | Uint8Array;
  contentType?: string;
  subject?: string;
  correlationId?: string;
  replyTo?: string;
  properties?: Record<string, unknown>;
}

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
const bytesOf = (body: string | Uint8Array): Uint8Array => (typeof body === 'string' ? utf8(body) : body);

/** NServiceBus's time format: "2026-11-17 10:32:05:123456 Z". */
export function nsbTime(d: Date): string {
  const iso = d.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}:${iso.slice(20, 23)}000 Z`;
}

/** Reads NServiceBus's time ("2026-11-17 10:32:05:123456 Z") as ISO-8601. */
export function fromNsbTime(text: string): string | undefined {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?::(\d{1,7}))? ?Z$/.exec(text.trim());
  if (!m) return undefined;
  const d = new Date(`${m[1]}T${m[2]}.${(m[3] ?? '0').padEnd(3, '0').slice(0, 3)}Z`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** An NServiceBus message's headers: its properties, then its own fields. */
export function nsbHeaders(msg: OutgoingMessage, now: Date): Record<string, string> {
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(msg.properties ?? {})) if (v !== null && v !== undefined) h[k] = typeof v === 'string' ? v : JSON.stringify(v);
  h['NServiceBus.MessageId'] = msg.id;
  h['NServiceBus.TimeSent'] = nsbTime(now);
  if (msg.contentType) h['NServiceBus.ContentType'] = msg.contentType;
  if (msg.subject) h['NServiceBus.EnclosedMessageTypes'] = msg.subject;
  if (msg.correlationId) h['NServiceBus.CorrelationId'] = msg.correlationId;
  if (msg.replyTo) h['NServiceBus.ReplyToAddress'] = msg.replyTo;
  return h;
}

/** The INSERT of one message into a table (NServiceBus, pgmq), its values as parameters. */
export function insertSql(engine: SqlEngine, t: DetectedTable, msg: OutgoingMessage, now: Date): { sql: string; params: (string | null)[] } {
  const p = (i: number): string => (engine === 'sqlserver' ? `@p${i}` : `$${i + 1}`);
  const cols: string[] = [];
  const vals: string[] = [];
  const params: (string | null)[] = [];
  const add = (name: string, value: string | null, cast: (ph: string) => string = (x) => x): void => {
    if (!(name in t.columns)) return;
    cols.push(quoteId(engine, t.columns[name]));
    params.push(value);
    vals.push(cast(p(params.length - 1)));
  };
  if (t.flavor === 'nservicebus') {
    add('id', msg.id, (x) => (engine === 'sqlserver' ? `CAST(${x} AS uniqueidentifier)` : `${x}::uuid`));
    add('correlationid', msg.correlationId ?? null);
    add('replytoaddress', msg.replyTo ?? null);
    if ('recoverable' in t.columns) {
      cols.push(quoteId(engine, t.columns.recoverable));
      vals.push(engine === 'sqlserver' ? '1' : 'true');
    }
    add('headers', JSON.stringify(nsbHeaders(msg, now)));
    add('body', `0x${hex(bytesOf(msg.body))}`, (x) => (engine === 'sqlserver' ? `CONVERT(varbinary(max), ${x}, 1)` : `decode(substr(${x}, 3), 'hex')`));
  } else if (t.flavor === 'pgmq') {
    const text = typeof msg.body === 'string' ? msg.body : new TextDecoder().decode(msg.body);
    try {
      JSON.parse(text);
    } catch {
      throw new Error('A pgmq message is JSON: this body isn’t.');
    }
    add('message', text, (x) => `${x}::jsonb`);
    const props = Object.fromEntries(Object.entries(msg.properties ?? {}).filter(([, v]) => v !== undefined));
    if (Object.keys(props).length > 0) add('headers', JSON.stringify(props), (x) => `${x}::jsonb`);
    for (const [c, v] of [
      ['enqueuedat', 'now()'],
      ['vt', 'now()'],
      ['readct', '0'],
    ] as const) {
      if (c in t.columns) {
        cols.push(quoteId(engine, t.columns[c]));
        vals.push(v);
      }
    }
  } else {
    throw new Error('Messages aren’t sent to this table.');
  }
  return { sql: `INSERT INTO ${qualified(engine, t.schema, t.table)} (${cols.join(', ')}) VALUES (${vals.join(', ')})`, params };
}

/** MassTransit: the message, then its delivery to a queue. */
export function massTransitInsertSql(engine: SqlEngine, mt: DetectedMassTransit, queueId: string, msg: OutgoingMessage): { sql: string; params: (string | null)[] }[] {
  checkKeys([queueId]);
  const p = (i: number): string => (engine === 'sqlserver' ? `@p${i}` : `$${i + 1}`);
  const m = mt.message.columns;
  const d = mt.delivery.columns;
  const now = engine === 'sqlserver' ? 'SYSUTCDATETIME()' : 'now()';
  const uuid = (x: string): string => (engine === 'sqlserver' ? `CAST(${x} AS uniqueidentifier)` : `${x}::uuid`);
  const json = (x: string): string => (engine === 'postgres' ? `${x}::jsonb` : x);
  const text = typeof msg.body === 'string' ? msg.body : null;
  let isJson = false;
  if (text !== null) {
    try {
      JSON.parse(text);
      isJson = true;
    } catch {
      isJson = false;
    }
  }
  const cols: string[] = [];
  const vals: string[] = [];
  const params: (string | null)[] = [];
  const add = (name: string, value: string | null, cast: (ph: string) => string = (x) => x): void => {
    if (!(name in m)) return;
    cols.push(quoteId(engine, m[name]));
    params.push(value);
    vals.push(cast(p(params.length - 1)));
  };
  add('transportmessageid', msg.id, uuid);
  add('messageid', msg.id, uuid);
  add('contenttype', msg.contentType ?? (isJson ? 'application/vnd.masstransit+json' : 'application/octet-stream'));
  add('messagetype', msg.subject ?? null);
  if (isJson) add('body', text, json);
  else add('binarybody', `0x${hex(bytesOf(msg.body))}`, (x) => (engine === 'sqlserver' ? `CONVERT(varbinary(max), ${x}, 1)` : `decode(substr(${x}, 3), 'hex')`));
  if (msg.correlationId && isGuid(msg.correlationId)) add('correlationid', msg.correlationId, uuid);
  if (msg.replyTo) add('responseaddress', msg.replyTo);
  const props = Object.fromEntries(Object.entries(msg.properties ?? {}).filter(([, v]) => v !== undefined));
  add('headers', Object.keys(props).length > 0 ? JSON.stringify(props) : null, json);
  if ('senttime' in m) {
    cols.push(quoteId(engine, m.senttime));
    vals.push(now);
  }
  const first = { sql: `INSERT INTO ${qualified(engine, mt.schema, mt.message.table)} (${cols.join(', ')}) VALUES (${vals.join(', ')})`, params };
  const dc: string[] = [quoteId(engine, d.transportmessageid), quoteId(engine, d.queueid), quoteId(engine, d.enqueuetime), quoteId(engine, d.deliverycount)];
  const dv: string[] = [uuid(p(0)), queueId, now, '0'];
  if ('priority' in d) {
    dc.push(quoteId(engine, d.priority));
    dv.push('100');
  }
  if ('maxdeliverycount' in d) {
    dc.push(quoteId(engine, d.maxdeliverycount));
    dv.push('10');
  }
  return [first, { sql: `INSERT INTO ${qualified(engine, mt.schema, mt.delivery.table)} (${dc.join(', ')}) VALUES (${dv.join(', ')})`, params: [msg.id] }];
}

// ─── Reading their formats ───────────────────────────────────────────────────────────────

/** A row as main reads it: the values by the compared names the SELECT gave them. */
export type MessageRow = Record<string, unknown>;

const iso = (v: unknown): string | undefined => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v.toISOString();
  if (typeof v === 'string' && v) {
    const d = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(v) ? v : `${v.replace(' ', 'T')}Z`);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  return undefined;
};
const text = (v: unknown): string | undefined => (v === null || v === undefined ? undefined : typeof v === 'string' ? v : typeof v === 'bigint' ? v.toString() : String(v));

/** Bytes as their UTF-8 text when they are valid UTF-8, else the bytes. */
export function bodyOf(v: unknown): string | Uint8Array {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (v instanceof Uint8Array) return utf8OrBytes(v);
  return String(v);
}

/** A binary column's value: bytes, or PostgreSQL's bytea as the driver gives it in text ("\x7b22…"). */
export function bytesBodyOf(v: unknown): string | Uint8Array {
  if (typeof v === 'string' && /^\\x([0-9a-f]{2})*$/i.test(v)) {
    const hexText = v.slice(2);
    const bytes = new Uint8Array(hexText.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hexText.slice(i * 2, i * 2 + 2), 16);
    return utf8OrBytes(bytes);
  }
  return bodyOf(v);
}

function utf8OrBytes(v: Uint8Array): string | Uint8Array {
  const bytes = new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return bytes;
  }
}

/** Headers kept as JSON text: an object of their values, or none. */
export function headersOf(v: unknown): Record<string, unknown> | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'object' && !(v instanceof Uint8Array)) return v as Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(String(v));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** "MyApp.Messages.OrderPlaced, MyApp.Messages, Version=1.0.0.0;…" → "OrderPlaced"; "urn:message:Ns:OrderPlaced" → "OrderPlaced". */
export function shortType(type: string | undefined): string | undefined {
  if (!type) return undefined;
  const first = type.split(';')[0].split(',')[0].trim();
  const urn = /^urn:message:(.+)$/.exec(first);
  const name = urn ? urn[1].split(':').pop()! : first.split('.').pop()!;
  return name.replace(/\+/g, '.') || undefined;
}

const str = (h: Record<string, unknown> | undefined, k: string): string | undefined => {
  const v = h?.[k];
  return v === undefined || v === null ? undefined : typeof v === 'string' ? v : JSON.stringify(v);
};

/** A row of an NServiceBus table (queue, error queue, delayed messages) as a Ridestack message. */
export function nsbMessage(row: MessageRow, delayed = false): MessageDto {
  const headers = headersOf(row.headers);
  const key = text(row.rowversion ?? row.seq) ?? '';
  const failed = str(headers, 'NServiceBus.ExceptionInfo.Message');
  const sent = str(headers, 'NServiceBus.TimeSent');
  const retries = str(headers, 'NServiceBus.Retries');
  const due = iso(row.due);
  return {
    key,
    messageId: text(row.id) ?? str(headers, 'NServiceBus.MessageId'),
    ...(text(row.correlationid) ?? str(headers, 'NServiceBus.CorrelationId') ? { correlationId: text(row.correlationid) ?? str(headers, 'NServiceBus.CorrelationId') } : {}),
    ...(text(row.replytoaddress) ?? str(headers, 'NServiceBus.ReplyToAddress') ? { replyTo: text(row.replytoaddress) ?? str(headers, 'NServiceBus.ReplyToAddress') } : {}),
    ...(str(headers, 'NServiceBus.ContentType') ? { contentType: str(headers, 'NServiceBus.ContentType') } : {}),
    ...(shortType(str(headers, 'NServiceBus.EnclosedMessageTypes')) ? { subject: shortType(str(headers, 'NServiceBus.EnclosedMessageTypes')) } : {}),
    body: bytesBodyOf(row.body),
    ...(headers ? { properties: headers } : {}),
    ...(sent && fromNsbTime(sent) ? { enqueuedTimeUtc: fromNsbTime(sent) } : {}),
    ...(iso(row.expires) ? { expiresAtUtc: iso(row.expires) } : {}),
    ...(delayed ? { state: 'scheduled' as const, ...(due ? { scheduledEnqueueTimeUtc: due } : {}) } : {}),
    ...(retries && /^\d+$/.test(retries) ? { deliveryCount: Number(retries) } : {}),
    ...(failed ? { deadLetterReason: failed } : {}),
    ...(str(headers, 'NServiceBus.ExceptionInfo.ExceptionType') ? { deadLetterErrorDescription: str(headers, 'NServiceBus.ExceptionInfo.ExceptionType') } : {}),
    ...(str(headers, 'NServiceBus.FailedQ') ? { deadLetterSource: str(headers, 'NServiceBus.FailedQ') } : {}),
    system: {
      [row.seq !== undefined ? 'seq' : 'RowVersion']: key,
      ...(row.recoverable !== undefined && row.recoverable !== null ? { Recoverable: row.recoverable === true || row.recoverable === 1 || row.recoverable === '1' } : {}),
      ...(str(headers, 'NServiceBus.OriginatingEndpoint') ? { 'Originating endpoint': str(headers, 'NServiceBus.OriginatingEndpoint')! } : {}),
    },
  };
}

/** A row of NServiceBus's outbox: one incoming message, its outgoing operations as its body. */
export function outboxMessage(row: MessageRow): MessageDto {
  const ops = row.operations === null || row.operations === undefined ? '' : String(row.operations);
  let count: number | undefined;
  try {
    const parsed: unknown = JSON.parse(ops);
    if (Array.isArray(parsed)) count = parsed.length;
  } catch {
    count = undefined;
  }
  const dispatched = row.dispatched === true || row.dispatched === 1 || row.dispatched === '1';
  return {
    key: text(row.messageid) ?? '',
    messageId: text(row.messageid),
    body: ops,
    contentType: 'application/json',
    subject: dispatched ? 'Dispatched' : 'Not dispatched yet',
    ...(iso(row.dispatchedat) ? { enqueuedTimeUtc: iso(row.dispatchedat) } : {}),
    system: { Dispatched: dispatched, ...(count !== undefined ? { Operations: count } : {}), ...(text(row.persistenceversion) ? { 'Persistence version': text(row.persistenceversion)! } : {}) },
  };
}

/** A row of a pgmq queue or archive. */
export function pgmqMessage(row: MessageRow): MessageDto {
  const headers = headersOf(row.headers);
  const key = text(row.msgid) ?? '';
  const vt = iso(row.vt);
  const archived = iso(row.archivedat);
  const body = bodyOf(row.message);
  // pgmq's messages have no type: the list's Type column shows the body on one line.
  const preview = typeof body === 'string' ? body.slice(0, 120).replace(/\s+/g, ' ').trim() : '';
  return {
    key,
    messageId: key,
    sequenceNumber: Number(key),
    ...(preview ? { subject: preview } : {}),
    body,
    contentType: 'application/json',
    ...(headers ? { properties: headers } : {}),
    ...(iso(row.enqueuedat) ? { enqueuedTimeUtc: iso(row.enqueuedat) } : {}),
    ...(row.readct !== undefined && row.readct !== null ? { deliveryCount: Number(row.readct) } : {}),
    system: { msg_id: key, ...(vt ? { 'Visible from': vt } : {}), ...(archived ? { 'Archived at': archived } : {}) },
  };
}

/** A delivery of MassTransit's SQL transport, with its message. */
export function massTransitMessage(row: MessageRow, errorQueue: boolean): MessageDto {
  const headers = headersOf(row.headers);
  const key = text(row.messagedeliveryid) ?? '';
  const body = row.body !== null && row.body !== undefined ? bodyOf(row.body) : bytesBodyOf(row.binarybody);
  return {
    key,
    messageId: text(row.messageid) ?? text(row.transportmessageid),
    sequenceNumber: Number(key),
    ...(text(row.correlationid) ? { correlationId: text(row.correlationid) } : {}),
    ...(text(row.contenttype) ? { contentType: text(row.contenttype) } : {}),
    ...(shortType(text(row.messagetype)) ? { subject: shortType(text(row.messagetype)) } : {}),
    ...(text(row.responseaddress) ? { replyTo: text(row.responseaddress) } : {}),
    ...(text(row.destinationaddress) ? { to: text(row.destinationaddress) } : {}),
    ...(text(row.partitionkey) ? { partitionKey: text(row.partitionkey) } : {}),
    body,
    ...(headers ? { properties: headers } : {}),
    ...(iso(row.enqueuetime) ? { enqueuedTimeUtc: iso(row.enqueuetime) } : {}),
    ...(iso(row.expirationtime) ? { expiresAtUtc: iso(row.expirationtime) } : {}),
    ...(row.deliverycount !== undefined && row.deliverycount !== null ? { deliveryCount: Number(row.deliverycount) } : {}),
    ...(errorQueue && str(headers, 'MT-Fault-Message') ? { deadLetterReason: str(headers, 'MT-Fault-Message') } : {}),
    ...(errorQueue && str(headers, 'MT-Fault-ExceptionType') ? { deadLetterErrorDescription: str(headers, 'MT-Fault-ExceptionType') } : {}),
    ...(errorQueue && str(headers, 'MT-Fault-InputAddress') ? { deadLetterSource: str(headers, 'MT-Fault-InputAddress') } : {}),
    system: {
      'Delivery id': key,
      ...(text(row.priority) ? { Priority: Number(row.priority) } : {}),
      ...(text(row.routingkey) ? { 'Routing key': text(row.routingkey)! } : {}),
      ...(text(row.sourceaddress) ? { Source: text(row.sourceaddress)! } : {}),
      ...(text(row.lockid) ? { Locked: true } : {}),
      ...(text(row.maxdeliverycount) ? { 'Max deliveries': Number(row.maxdeliverycount) } : {}),
    },
  };
}

/** A row read by peekSql (or massTransitPeekSql), as its framework's message. */
export function messageOf(flavor: SqlMessageFlavor, row: MessageRow, errorQueue = false): MessageDto {
  switch (flavor) {
    case 'nservicebus':
      return nsbMessage(row);
    case 'nservicebusDelayed':
      return nsbMessage(row, true);
    case 'nservicebusOutbox':
      return outboxMessage(row);
    case 'pgmq':
    case 'pgmqArchive':
      return pgmqMessage(row);
    case 'masstransit':
      return massTransitMessage(row, errorQueue);
  }
}

/** The columns read, row by row, as records by their names. */
export function rowsAsRecords(columns: { name: string }[], rows: unknown[][]): MessageRow[] {
  return rows.map((r) => Object.fromEntries(columns.map((c, i) => [c.name.toLowerCase(), r[i]])));
}
