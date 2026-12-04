// A SQL tab's message tables as Ridestack queues (lot 6, decision 10A): the tab's broker:* calls
// reach this provider, like a storage account's queues, so its message list, inspector, Resend,
// Resubmit, Move and Purge are the other brokers' own. It finds the tables by their columns
// (shared/sqlMessageTables.ts) in the databases the tree opens, reads without taking anything
// (READPAST on SQL Server; pgmq's visibility time never touched), and changes them in one
// transaction on the tab's write connection: the environment's `allow` first (ipc/broker.ts),
// then, where the environment has rules for database changes (17A), the same gate as the
// console's statements, with its journal and its copy before.
import { randomUUID } from 'node:crypto';
import type {
  BindingInfo,
  BrokerInfo,
  BrokerKind,
  ConfigExport,
  EntityConfig,
  EntityId,
  EntityKind,
  EntityNode,
  EntityProperty,
  ImportReport,
  MessageActionRequest,
  MessageActionResult,
  MessageDto,
  MessagePage,
  MessageStreamOptions,
  PeekOptions,
  PurgeResult,
  RuleInfo,
  SendMessageRequest,
  SendMessagesResult,
  SqlMessageQueue,
  SqlMessageTables,
} from '../../shared/types';
import {
  checkKeys,
  columnsSql,
  countAllSql,
  countFromEstimate,
  countSql,
  estimateSql,
  EXACT_COUNT_BELOW,
  deleteSql,
  detectMessageTables,
  FLAVOR_WORDS,
  headersOf,
  insertSql,
  massTransitCountSql,
  massTransitDeleteSql,
  massTransitInsertSql,
  massTransitMoveSql,
  massTransitOrigin,
  massTransitPeekSql,
  massTransitQueuesSql,
  messageOf,
  moveSql,
  MT_ERROR,
  MT_SKIPPED,
  norm,
  nsbAddress,
  parseQueueId,
  peekSql,
  purgeSql,
  queueNode,
  rowsAsRecords,
  type DetectedMassTransit,
  type DetectedTable,
  type Detection,
  type OutgoingMessage,
  type SqlQueueRef,
} from '../../shared/sqlMessageTables';
import { BrokerError } from '../brokers/engine/errors';
import type { MessageSource } from '../brokers/engine/messageStream';
import type { BrokerProvider, OperationContext } from '../brokers/provider';
import type { TxExec } from './driver';
import type { ChangeGate, SqlService } from './SqlService';

/** A scan this recent is as good as a new one (a tree and a list opening together share it). */
const RECENT_MS = 2000;
/** After a change made here, a table's count is read exactly for this long: PostgreSQL's statistics lag a purge. */
const EXACT_AFTER_CHANGE_MS = 120_000;
/** Tables counted in one statement. */
const COUNT_BATCH = 50;

/** MassTransit's queues of one schema, as its `queue` table lists them. */
interface MtQueue {
  id: string;
  name: string;
  type: number;
  messages: number;
}

interface Found {
  database: string;
  /** The tree's refresh (messageTables) the tables were found for: they are found again with the next. */
  generation?: number;
  /** When it was read. */
  at: number;
  detection: Detection;
  masstransit: Map<string, MtQueue[]>;
  pgmq?: string;
  list: SqlMessageQueue[];
}

const tableKey = (database: string, t: Pick<DetectedTable, 'schema' | 'table'>): string => `${database}\u0000${t.schema}\u0000${t.table}`;

/** What a queue id names, as found again in its database. */
type Resolved =
  | { ref: SqlQueueRef; found: Found; table: DetectedTable; mt?: undefined; queue?: undefined }
  | { ref: SqlQueueRef; found: Found; table?: undefined; mt: DetectedMassTransit; queue: MtQueue };

/** Builds the gate of a change on this tab (null: no rules for database changes). */
export type QueueGate = (database: string, text: string, name: string) => ChangeGate | null;

const NO_ACTIONS: { delete: boolean; resubmit: boolean; move?: boolean } = { delete: false, resubmit: false, move: false };
const later = (what: string): never => {
  throw new BrokerError(`${what} isn’t done on message tables: use the Model or the console.`, 'refused');
};

export class SqlQueuesProvider implements BrokerProvider {
  readonly kind: BrokerKind;
  private found = new Map<string, Promise<Found>>();
  /** Tables changed from here: counted exactly until then. */
  private exactUntil = new Map<string, number>();
  /** What each table was last counted at, to know whether an estimate is worth asking for. */
  private lastCounts = new Map<string, number>();

  constructor(
    private readonly sql: SqlService,
    private readonly gateOf: QueueGate,
  ) {
    this.kind = sql.kind;
  }

  async connect(): Promise<void> {
    // The tab's SqlService is connected already.
  }

  displayName(): string | null {
    return this.sql.displayName();
  }

  info(): BrokerInfo {
    return this.sql.info();
  }

  async dispose(): Promise<void> {
    this.found.clear();
    this.exactUntil.clear();
    this.lastCounts.clear();
  }

  // ─── Finding them ─────────────────────────────────────────────────────────────────────

  /** A database's message tables, found again (`again`) or as found last; `base`: only its counts and queues are read again. */
  scan(database: string, again = false, generation?: number, base?: Found): Promise<Found> {
    const known = this.found.get(database);
    if (known && !again) return known;
    const p = this.read(database, generation, base);
    this.found.set(database, p);
    p.catch(() => {
      if (this.found.get(database) === p) this.found.delete(database);
    });
    return p;
  }

  /**
   * What the tree lists (sql:messageTables), each time the database is opened. The tables are
   * found again (the catalogs read whole) only when the tree's refresh `generation` is not the
   * one they were found for, and always when the caller gives none; their counts and MassTransit's
   * queues are read again every time.
   */
  async messageTables(database: string, generation?: number): Promise<SqlMessageTables> {
    if (typeof database !== 'string' || !database || database.length > 128) throw new BrokerError('The database is missing.', 'bug');
    const known = await this.found.get(database)?.catch(() => undefined);
    const sameRefresh = known && (generation === undefined || known.generation === undefined || known.generation === generation);
    let f: Found;
    if (known && sameRefresh && Date.now() - known.at < RECENT_MS) f = known;
    else if (known && generation !== undefined && known.generation === generation) f = await this.scan(database, true, generation, known);
    else f = await this.scan(database, true, generation);
    return { database, queues: f.list, ...(f.pgmq ? { pgmq: f.pgmq } : {}) };
  }

  private async read(database: string, generation?: number, base?: Found): Promise<Found> {
    const engine = this.engine;
    const driver = this.sql.queueDriver();
    // The scan goes on the second reading connection: the tree and the Data tab don't wait for it.
    const long = { long: true };
    let detection: Detection;
    let pgmq: string | undefined;
    if (base) {
      ({ detection, pgmq } = base);
    } else {
      const raw = await driver.query(database, columnsSql(engine), [], long);
      detection = detectMessageTables(
        engine,
        raw.rows.map((r) => ({ schema: String(r[0]), table: String(r[1]), column: String(r[2]), type: String(r[3]) })),
      );
      if (engine === 'postgres' && detection.tables.some((t) => t.flavor === 'pgmq' || t.flavor === 'pgmqArchive')) {
        const v = await driver.query(database, `SELECT extversion FROM pg_extension WHERE extname = 'pgmq'`, [], long).catch(() => null);
        if (v?.rows[0]?.[0]) pgmq = String(v.rows[0][0]);
      }
    }
    const masstransit = new Map<string, MtQueue[]>();
    for (const mt of detection.masstransit) {
      const q = await driver.query(database, massTransitQueuesSql(engine, mt), [], long);
      masstransit.set(
        mt.schema,
        rowsAsRecords(q.columns, q.rows).map((r) => ({ id: String(r.id), name: String(r.name), type: Number(r.type), messages: Number(r.messages ?? 0) })),
      );
    }
    const counts = await this.countTables(database, detection.tables);
    const found: Found = { database, ...(generation !== undefined ? { generation } : {}), at: Date.now(), detection, masstransit, ...(pgmq ? { pgmq } : {}), list: [] };
    found.list = this.listOf(found, counts);
    return found;
  }

  /**
   * The tables' rows: the statistics' estimate in one query for the large ones (a large table
   * isn't read whole at each opening), the others counted exactly, a handful of tables to a
   * statement. A table changed from here is counted exactly whatever its statistics say.
   */
  private async countTables(database: string, tables: DetectedTable[]): Promise<Map<DetectedTable, number>> {
    const engine = this.engine;
    const driver = this.sql.queueDriver();
    const long = { long: true };
    const counts = new Map<DetectedTable, number>();
    const now = Date.now();
    const asked = tables.filter((t) => (this.exactUntil.get(tableKey(database, t)) ?? 0) <= now);
    if (asked.length > 0) {
      const est = estimateSql(engine, asked);
      const rows = await driver.query(database, est.sql, est.params, long).then((r) => r.rows, () => [] as unknown[][]);
      const byName = new Map(rows.map((x) => [`${String(x[0])}\u0000${String(x[1])}`, x]));
      for (const t of asked) {
        const n = countFromEstimate(byName.get(`${t.schema}\u0000${t.table}`));
        if (n !== null && n >= EXACT_COUNT_BELOW) counts.set(t, n);
      }
    }
    const rest = tables.filter((t) => !counts.has(t));
    for (let i = 0; i < rest.length; i += COUNT_BATCH) {
      const batch = rest.slice(i, i + COUNT_BATCH);
      const got = await driver.query(database, countAllSql(engine, batch), [], long).then((r) => r.rows, () => null);
      if (got) {
        for (const row of got) {
          const t = batch[Number(row[0])];
          if (t) counts.set(t, Number(row[1]));
        }
        continue;
      }
      // One of them can't be read: the others still are.
      for (const t of batch) {
        const c = await driver.query(database, countSql(engine, t), [], long).catch(() => null);
        if (c?.rows[0]) counts.set(t, Number(c.rows[0][0]));
      }
    }
    for (const [t, n] of counts) this.lastCounts.set(tableKey(database, t), n);
    return counts;
  }

  /** A change made from here: these tables are counted exactly for a while, and not from the statistics. */
  private touched(database: string, tables: Pick<DetectedTable, 'schema' | 'table'>[]): void {
    for (const t of tables) this.exactUntil.set(tableKey(database, t), Date.now() + EXACT_AFTER_CHANGE_MS);
  }

  private nameOf(t: DetectedTable): string {
    if (t.flavor === 'pgmq') return `${t.schema}.${t.table.slice(2)}`;
    if (t.flavor === 'pgmqArchive') return `${t.schema}.${t.table.slice(2)} (archive)`;
    return `${t.schema}.${t.table}`;
  }

  private listOf(found: Found, counts: Map<DetectedTable, number>): SqlMessageQueue[] {
    const db = found.database;
    const out: SqlMessageQueue[] = [];
    const errors = found.detection.tables.filter((t) => t.flavor === 'nservicebus' && t.error);
    for (const t of found.detection.tables) {
      const ref: SqlQueueRef = { database: db, flavor: t.flavor, schema: t.schema, table: t.table };
      const related: { label: string; name: string }[] = [];
      if (t.flavor === 'nservicebus' && !t.error) for (const e of errors) related.push({ label: 'Error queue', name: this.nameOf(e) });
      if (t.flavor === 'pgmq') {
        const archive = found.detection.tables.find((x) => x.flavor === 'pgmqArchive' && x.schema === t.schema && x.table === `a_${t.table.slice(2)}`);
        if (archive) related.push({ label: 'Archive', name: this.nameOf(archive) });
      }
      const count = counts.get(t);
      out.push({
        node: queueNode(ref, { name: this.nameOf(t), ...(t.error ? { error: true } : {}), ...(count !== undefined ? { count } : {}), detail: t.error ? 'NServiceBus error queue' : FLAVOR_WORDS[t.flavor] }),
        kind: t.error ? 'NServiceBus error queue' : FLAVOR_WORDS[t.flavor],
        table: `${t.schema}.${t.table}`,
        columns: Object.values(t.columns),
        ...(related.length > 0 ? { related } : {}),
      });
    }
    for (const mt of found.detection.masstransit) {
      const queues = found.masstransit.get(mt.schema) ?? [];
      for (const q of queues) {
        const ref: SqlQueueRef = { database: db, flavor: 'masstransit', schema: mt.schema, table: mt.queue.table, queue: q.name, queueId: q.id };
        const error = q.type === MT_ERROR || q.type === MT_SKIPPED;
        const kind = q.type === MT_ERROR ? 'MassTransit error queue' : q.type === MT_SKIPPED ? 'MassTransit skipped queue' : 'MassTransit queue';
        const related: { label: string; name: string }[] = [];
        const origin = error ? massTransitOrigin(q.name) : null;
        if (origin) related.push({ label: 'Its queue', name: `${mt.schema}.${origin}` });
        for (const x of queues) if (massTransitOrigin(x.name) === q.name) related.push({ label: x.type === MT_SKIPPED ? 'Skipped queue' : 'Error queue', name: `${mt.schema}.${x.name}` });
        out.push({
          node: queueNode(ref, { name: `${mt.schema}.${q.name}`, error, count: q.messages, detail: kind }),
          kind,
          table: `${mt.schema}.${mt.delivery.table}`,
          columns: [...Object.values(mt.delivery.columns), ...Object.values(mt.message.columns)],
          ...(related.length > 0 ? { related } : {}),
        });
      }
    }
    return out;
  }

  /** What an id names, found again among the tables Ridestack recognized: never a table it didn't. */
  private async resolve(id: EntityId): Promise<Resolved> {
    const ref = parseQueueId(id);
    if (!ref) throw new BrokerError('This isn’t a message table Ridestack found.', 'notFound');
    const found = await this.scan(ref.database);
    if (ref.flavor === 'masstransit') {
      const mt = found.detection.masstransit.find((m) => m.schema === ref.schema);
      const queue = (found.masstransit.get(ref.schema) ?? []).find((q) => q.id === ref.queueId && q.name === ref.queue);
      if (!mt || !queue) throw new BrokerError(`${ref.queue ?? 'This queue'} isn’t in ${ref.schema}’s queues any more.`, 'notFound');
      return { ref, found, mt, queue };
    }
    const table = found.detection.tables.find((t) => t.flavor === ref.flavor && t.schema === ref.schema && t.table === ref.table);
    if (!table) throw new BrokerError(`${ref.schema}.${ref.table} isn’t a message table any more.`, 'notFound');
    return { ref, found, table };
  }

  private get engine(): 'sqlserver' | 'postgres' {
    return this.kind === 'postgres' ? 'postgres' : 'sqlserver';
  }

  // ─── The sidebar's listing (the tab's broker state) ───────────────────────────────────

  async *streamEntities(section: EntityKind): AsyncGenerator<EntityNode[]> {
    if (section !== 'queue') return;
    // The databases the tree opened; at first, the connection's own.
    if (this.found.size === 0) {
      try {
        await this.scan(this.sql.serverInfo().database);
      } catch {
        // The tree says what it couldn't read; the broker views list nothing.
      }
    }
    for (const database of [...this.found.keys()]) {
      const f = await this.scan(database).catch(() => null);
      if (f && f.list.length > 0) yield f.list.map((q) => q.node);
    }
  }

  async listChildren(): Promise<EntityNode[]> {
    return [];
  }

  async getEntity(id: EntityId): Promise<EntityNode | null> {
    const r = await this.resolve(id).catch(() => null);
    if (!r) return null;
    const before = r.found.list.find((q) => q.node.id === id)?.node;
    if (!before) return null;
    const count = await this.countOf(r);
    return { ...before, ...(count !== undefined ? { counts: { active: count } } : {}) };
  }

  /**
   * A queue's rows, read at each tick of a live list. A MassTransit queue's own deliveries are
   * counted, on the second reading connection. A table: by its statistics when it is large (and
   * was not changed from here), where a read costs a scan of the table; a table known to be
   * small, by its last count or its statistics, is counted at once on the tree's connection
   * (the read is short); any other is counted on the second one.
   */
  private async countOf(r: Resolved): Promise<number | undefined> {
    const driver = this.sql.queueDriver();
    const database = r.ref.database;
    if (r.mt) {
      const { sql, params } = massTransitCountSql(this.engine, r.mt, r.queue.id);
      const c = await driver.query(database, sql, params, { long: true });
      return c.rows[0] ? Number(c.rows[0][0]) : undefined;
    }
    const t = r.table;
    const key = tableKey(database, t);
    let known = this.lastCounts.get(key);
    if ((known === undefined || known >= EXACT_COUNT_BELOW) && (this.exactUntil.get(key) ?? 0) <= Date.now()) {
      const est = estimateSql(this.engine, [t]);
      const rows = await driver.query(database, est.sql, est.params).then((x) => x.rows, () => [] as unknown[][]);
      const n = countFromEstimate(rows[0]);
      if (n !== null && n >= EXACT_COUNT_BELOW) {
        this.lastCounts.set(key, n);
        return n;
      }
      if (n !== null) known = n;
    }
    const small = known !== undefined && known < EXACT_COUNT_BELOW;
    const c = await driver.query(database, countSql(this.engine, t), [], small ? undefined : { long: true });
    const n = c.rows[0] ? Number(c.rows[0][0]) : undefined;
    if (n !== undefined && Number.isFinite(n)) this.lastCounts.set(key, n);
    return n;
  }

  resolveEntity(): EntityId {
    throw new BrokerError('Message tables are opened from the tree.', 'refused');
  }

  async getEntityProperties(id: EntityId): Promise<EntityProperty[]> {
    const r = await this.resolve(id);
    const q = r.found.list.find((x) => x.node.id === id);
    const props: EntityProperty[] = [
      { label: 'Framework', value: q?.kind ?? FLAVOR_WORDS[r.ref.flavor] },
      { label: 'Database', value: r.ref.database },
      { label: 'Table', value: q?.table ?? `${r.ref.schema}.${r.ref.table}` },
    ];
    if (r.found.pgmq && (r.ref.flavor === 'pgmq' || r.ref.flavor === 'pgmqArchive')) props.push({ label: 'Extension', value: `pgmq ${r.found.pgmq}` });
    if (r.mt) props.push({ label: 'Queue id', value: r.queue.id });
    if (q) props.push({ label: 'Columns', value: q.columns.join(', '), category: 'Recognized by' });
    for (const rel of q?.related ?? []) props.push({ label: rel.label, value: rel.name });
    return props;
  }

  // ─── Reading, never taking ────────────────────────────────────────────────────────────

  async peekMessages(target: EntityId, count: number, opts?: PeekOptions): Promise<MessagePage> {
    if (opts?.deadLetter) throw new BrokerError('A message table’s error queue is a queue of its own: open it in the tree.', 'refused');
    const r = await this.resolve(target);
    const driver = this.sql.queueDriver();
    const n = Math.max(1, Math.min(Math.round(count) || 100, 1000));
    const after = opts?.from;
    let items: MessageDto[];
    if (r.mt) {
      const { sql, params } = massTransitPeekSql(this.engine, r.mt, r.queue.id, n, after);
      const q = await driver.query(r.ref.database, sql, params, { data: true });
      const error = r.queue.type === MT_ERROR || r.queue.type === MT_SKIPPED;
      items = rowsAsRecords(q.columns, q.rows).map((row) => messageOf('masstransit', row, error));
    } else {
      const { sql, params } = peekSql(this.engine, r.table, n, after);
      const q = await driver.query(r.ref.database, sql, params, { data: true });
      items = rowsAsRecords(q.columns, q.rows).map((row) => messageOf(r.table.flavor, row, !!r.table.error));
    }
    if (opts?.withoutBody) items = items.map((m) => ({ ...m, body: '' }));
    const last = items[items.length - 1];
    return { items, ...(items.length === n && last ? { next: last.key } : {}) };
  }

  messageSource(target: EntityId, opts: MessageStreamOptions): MessageSource {
    return {
      read: (cursor, max) => this.peekMessages(target, max, { ...(cursor ? { from: cursor } : {}), ...(opts.metadataOnly ? { withoutBody: true } : {}) }),
      counts: () => this.getEntity(target),
    };
  }

  // ─── Changes: one transaction each, through the tab's gate ────────────────────────────

  /**
   * Runs a change on the write connection. `shown` is what the rules (17A) assess and the
   * journal keeps; `run` does it, statement by statement, and gives the rows changed. `tables`
   * are the plain tables it changes (their counts are read exactly for a while after).
   */
  private async change(database: string, name: string, shown: string, run: (exec: TxExec) => Promise<number>, tables: DetectedTable[] = []): Promise<number> {
    const gate = this.gateOf(database, shown, name);
    const started = Date.now();
    let plan: { prelude?: string } | void = undefined;
    try {
      plan = await gate?.before({ statements: [shown], fingerprint: JSON.stringify(['queue', database, shown]), dryRun: false, database });
    } catch (err) {
      gate?.done?.();
      if (err instanceof BrokerError && err.code === 'refused') {
        throw new BrokerError(`${err.message} From the message list, Ridestack can’t give what the rules ask: run it in the console.`, 'refused');
      }
      throw err;
    }
    const driver = gate?.driver() ?? this.sql.queueDriver();
    let rows = 0;
    let preludeRows: unknown[][] | undefined;
    this.touched(database, tables);
    try {
      await driver.transaction(
        database,
        async (exec) => {
          if (plan?.prelude) preludeRows = (await exec(plan.prelude, [])).rows;
          rows = await run(exec);
          return rows;
        },
        (n) => gate?.keep(n) ?? true,
      );
    } catch (err) {
      gate?.done?.();
      throw err;
    } finally {
      this.touched(database, tables);
    }
    if (gate && !gate.keep(rows)) {
      gate.done?.();
      throw new BrokerError(gate.stopOf(rows)?.text ?? 'More rows than this environment allows: rolled back.', 'refused');
    }
    await gate?.after({ result: { mode: 'applied', rows, conflicts: [], ms: Date.now() - started }, statements: [shown], ...(preludeRows ? { preludeRows } : {}) });
    gate?.done?.();
    return rows;
  }

  async runMessageAction(req: MessageActionRequest, op: OperationContext): Promise<MessageActionResult> {
    const r = await this.resolve(req.target);
    const keys = checkKeys(req.items.map((i) => i.key));
    const requested = keys.length;
    if (requested === 0) return { done: 0, requested: 0, cancelled: false };
    if (op.signal.aborted) return { done: 0, requested, cancelled: true };
    const caps = r.found.list.find((q) => q.node.id === req.target)?.node.capabilities?.actions ?? NO_ACTIONS;
    const engine = this.engine;
    const db = r.ref.database;
    const name = r.mt ? r.queue.name : r.table.table;
    let done = 0;
    if (req.action === 'delete') {
      if (!caps.delete) throw new BrokerError('Messages aren’t deleted from this table.', 'refused');
      if (r.mt) {
        const del = massTransitDeleteSql(engine, r.mt, r.queue.id, keys);
        done = await this.change(db, name, del.deliveries, async (exec) => {
          const ids = (await exec(del.ids, [])).rows.map((x) => String(x[0]));
          const n = (await exec(del.deliveries, [])).rowCount;
          const orphans = del.messagesOf(ids);
          if (orphans) await exec(orphans, []);
          return n;
        });
      } else {
        const sql = deleteSql(engine, r.table, keys);
        done = await this.change(db, name, sql, async (exec) => (await exec(sql, [])).rowCount, [r.table]);
      }
    } else if (req.action === 'move') {
      if (!caps.move) throw new BrokerError('Messages aren’t moved from this table.', 'refused');
      const to = await this.resolve(req.destination ?? '');
      if (to.ref.database !== db) throw new BrokerError('Messages move between queues of the same database.', 'refused');
      done = await this.moveTo(r, to, keys);
    } else if (req.action === 'resubmit') {
      if (!caps.resubmit) throw new BrokerError('Only an error queue’s messages are resubmitted.', 'refused');
      done = await this.resubmit(r, keys);
    } else {
      throw new BrokerError('Message tables have no dead-letter queue of their own nor scheduled messages to cancel.', 'refused');
    }
    op.onProgress({ deleted: done });
    return { done, requested, cancelled: false };
  }

  private async moveTo(from: Resolved, to: Resolved, keys: string[]): Promise<number> {
    const engine = this.engine;
    if (from.mt) {
      if (!to.mt || to.mt.schema !== from.mt.schema) throw new BrokerError('MassTransit’s messages move between its queues.', 'refused');
      const sql = massTransitMoveSql(engine, from.mt, from.queue.id, to.queue.id, keys);
      return this.change(from.ref.database, from.queue.name, sql, async (exec) => (await exec(sql, [])).rowCount);
    }
    if (!to.table || to.table.flavor !== from.table.flavor) throw new BrokerError('Messages move between queues of the same framework.', 'refused');
    const [insert, remove] = moveSql(engine, from.table, to.table, keys);
    return this.change(from.ref.database, from.table.table, `${insert};\n${remove}`, async (exec) => {
      const copied = (await exec(insert, [])).rowCount;
      const removed = (await exec(remove, [])).rowCount;
      if (copied !== removed) throw new BrokerError('The messages changed while they were moved: nothing was kept.', 'refused');
      return removed;
    }, [from.table, to.table]);
  }

  /** Error queue → the queue each message failed in (NServiceBus.FailedQ; MassTransit: its name without _error). */
  private async resubmit(r: Resolved, keys: string[]): Promise<number> {
    const engine = this.engine;
    if (r.mt) {
      const origin = massTransitOrigin(r.queue.name);
      const target = (r.found.masstransit.get(r.mt.schema) ?? []).find((q) => q.name === origin && q.type !== MT_ERROR && q.type !== MT_SKIPPED);
      if (!target) throw new BrokerError(`${origin ?? r.queue.name}, the queue these messages came from, isn’t in ${r.mt.schema}’s queues.`, 'notFound');
      const sql = massTransitMoveSql(engine, r.mt, r.queue.id, target.id, keys);
      return this.change(r.ref.database, r.queue.name, sql, async (exec) => (await exec(sql, [])).rowCount);
    }
    // NServiceBus: each message's FailedQ header names its queue; grouped by queue.
    const t = r.table;
    const head = await this.sql.queueDriver().query(
      r.ref.database,
      `SELECT ${quote(engine, t.key)}, ${engine === 'postgres' ? `${quote(engine, t.columns.headers)}::text` : quote(engine, t.columns.headers)} FROM ${quote(engine, t.schema)}.${quote(engine, t.table)} WHERE ${quote(engine, t.key)} IN (${keys.join(', ')})`,
      [],
      { data: true },
    );
    const groups = new Map<DetectedTable, string[]>();
    const queues = r.found.detection.tables.filter((x) => x.flavor === 'nservicebus' && !x.error);
    for (const [key, headers] of head.rows) {
      const failed = headersOf(headers)?.['NServiceBus.FailedQ'];
      const at = typeof failed === 'string' ? nsbAddress(failed, this.sql.defaultSchema()) : null;
      const target = at ? queues.find((q) => norm(q.table) === norm(at.table) && q.schema.toLowerCase() === at.schema.toLowerCase()) : undefined;
      if (!target) continue;
      groups.set(target, [...(groups.get(target) ?? []), String(key)]);
    }
    if (groups.size === 0) throw new BrokerError('None of these messages says which queue of this database it failed in (NServiceBus.FailedQ).', 'notFound');
    const statements = [...groups].flatMap(([to, ks]) => moveSql(engine, t, to, ks));
    return this.change(r.ref.database, t.table, statements.join(';\n'), async (exec) => {
      let moved = 0;
      for (const [to, ks] of groups) {
        const [insert, remove] = moveSql(engine, t, to, ks);
        const copied = (await exec(insert, [])).rowCount;
        const removed = (await exec(remove, [])).rowCount;
        if (copied !== removed) throw new BrokerError('The messages changed while they were resubmitted: nothing was kept.', 'refused');
        moved += removed;
      }
      return moved;
    }, [t, ...groups.keys()]);
  }

  async purge(target: EntityId, deadLetter: boolean, _range: unknown, op: OperationContext): Promise<PurgeResult> {
    if (deadLetter) throw new BrokerError('A message table’s error queue is a queue of its own: purge it there.', 'refused');
    const r = await this.resolve(target);
    const node = r.found.list.find((q) => q.node.id === target)?.node;
    if (!node?.capabilities?.purge?.full) throw new BrokerError('This table isn’t purged from Ridestack.', 'refused');
    const engine = this.engine;
    let deleted: number;
    if (r.mt) {
      const del = massTransitDeleteSql(engine, r.mt, r.queue.id, null);
      deleted = await this.change(r.ref.database, r.queue.name, del.deliveries, async (exec) => {
        const ids = (await exec(del.ids, [])).rows.map((x) => String(x[0]));
        const n = (await exec(del.deliveries, [])).rowCount;
        for (let i = 0; i < ids.length; i += 500) {
          const orphans = del.messagesOf(ids.slice(i, i + 500));
          if (orphans) await exec(orphans, []);
        }
        return n;
      });
    } else {
      const sql = purgeSql(engine, r.table);
      deleted = await this.change(r.ref.database, r.table.table, sql, async (exec) => (await exec(sql, [])).rowCount, [r.table]);
    }
    op.onProgress({ deleted });
    return { deleted, cancelled: false };
  }

  // ─── Sending (Resend…, the Composer) ──────────────────────────────────────────────────

  async sendMessage(req: SendMessageRequest): Promise<void> {
    const { destination, ...message } = req;
    const r = await this.sendMessages(destination, [message]);
    if (r.error) throw new BrokerError(r.error, 'refused');
  }

  async sendMessages(destination: EntityId, messages: Omit<SendMessageRequest, 'destination'>[]): Promise<SendMessagesResult> {
    const r = await this.resolve(destination);
    const node = r.found.list.find((q) => q.node.id === destination)?.node;
    if (!node?.sendable) throw new BrokerError('Messages aren’t sent to this table.', 'refused');
    if (messages.length > 500) throw new BrokerError('At most 500 messages at a time.', 'refused');
    const engine = this.engine;
    const now = new Date();
    const outgoing: OutgoingMessage[] = messages.map((m) => ({
      id: randomUUID(),
      body: m.body,
      ...(m.contentType ? { contentType: m.contentType } : {}),
      ...(m.subject ? { subject: m.subject } : {}),
      ...(m.correlationId ? { correlationId: m.correlationId } : {}),
      ...(m.replyTo ? { replyTo: m.replyTo } : {}),
      ...(m.applicationProperties ? { properties: m.applicationProperties } : {}),
    }));
    const statements = outgoing.map((m) => (r.mt ? massTransitInsertSql(engine, r.mt, r.queue.id, m) : [insertSql(engine, r.table, m, now)]));
    const shown = statements[0].map((s) => s.sql).join(';\n');
    const name = r.mt ? r.queue.name : r.table.table;
    try {
      await this.change(r.ref.database, name, shown, async (exec) => {
        let n = 0;
        for (const list of statements) {
          for (const s of list) await exec(s.sql, s.params);
          n++;
        }
        return n;
      }, r.mt ? [] : [r.table]);
    } catch (err) {
      return { sent: 0, error: err instanceof Error ? err.message : String(err) };
    }
    return { sent: messages.length };
  }

  // ─── What message tables don't do ─────────────────────────────────────────────────────

  getEntityConfig(): Promise<EntityConfig> {
    return later('Settings');
  }
  createEntity(): Promise<EntityNode> {
    return later('Creating a queue');
  }
  updateEntity(): Promise<void> {
    return later('Changing a queue');
  }
  deleteEntity(): Promise<void> {
    return later('Deleting a queue');
  }
  listRules(): Promise<RuleInfo[]> {
    return Promise.resolve([]);
  }
  createRule(): Promise<void> {
    return later('A rule');
  }
  updateRule(): Promise<void> {
    return later('A rule');
  }
  deleteRule(): Promise<void> {
    return later('A rule');
  }
  listBindings(): Promise<BindingInfo[]> {
    return Promise.resolve([]);
  }
  createBinding(): Promise<void> {
    return later('A binding');
  }
  deleteBinding(): Promise<void> {
    return later('A binding');
  }
  exportNamespace(): Promise<ConfigExport> {
    return later('An export');
  }
  importNamespace(): Promise<ImportReport> {
    return later('An import');
  }
}

const quote = (engine: 'sqlserver' | 'postgres', name: string): string => (engine === 'sqlserver' ? `[${name.replace(/]/g, ']]')}]` : `"${name.replace(/"/g, '""')}"`);
