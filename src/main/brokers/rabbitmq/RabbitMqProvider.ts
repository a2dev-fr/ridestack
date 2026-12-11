// RabbitMQ provider: the management HTTP API lists and administers one
// virtual host; AMQP 0-9-1 (amqplib) reads and sends messages.
//
// Classic and quorum queues can't be read without taking their messages:
// a read takes the first ones and hands them all back at once (a snapshot).
// Streams are logs, read from an offset without changing anything.
import amqp, { type Channel, type ChannelModel, type ConfirmChannel, type Message } from 'amqplib';
import type {
  BindingInfo,
  BrokerInfo,
  ConfigExport,
  DateRange,
  EntityCapabilities,
  EntityConfig,
  EntityId,
  EntityKind,
  EntityNode,
  EntityProperty,
  EntityRates,
  ImportReport,
  MessageActionRequest,
  MessageActionResult,
  MessagePage,
  MessageStreamOptions,
  PeekOptions,
  PurgeResult,
  RabbitMqDefinitions,
  RabbitMqExchangeConfig,
  RabbitMqQueueConfig,
  RuleInfo,
  SendMessageRequest,
  SendMessagesResult,
  StreamStart,
} from '../../../shared/types';
import { hasDateRange } from '../../../shared/dateRange';
import { configExportProblem } from '../../../shared/namespaceExport';
import { parseStartCursor } from '../../../shared/streamStart';
import type { MessageSource } from '../engine/messageStream';
import { releaseAll, settleInOrder, type OrderedReceiver } from '../engine/orderedSettle';
import { errorMessage } from '../engine/util';
import type { BrokerProvider, ConnectionSecret, OperationContext } from '../provider';
import { ManagementApi, type MgmtExchange, type MgmtQueue, type MgmtRate } from './managementApi';
import { exchangeId, parseRabbitId, queueId, queueNameOf } from './ids';
import { checkEdits } from '../../../shared/messageEdits';
import {
  MessageKeys,
  copyOf,
  type CopyOptions,
  firstDeath,
  outgoingBody,
  publishOptions,
  toMessageDto,
} from './messages';

/** Messages a snapshot read takes (and hands back): as asked (Settings › Loading messages), at most this. */
const SNAPSHOT_MIN = 1;
const SNAPSHOT_MAX = 1000;
/** Stream reads: wait this long for a first message, then this long between messages. */
const STREAM_FIRST_WAIT_MS = 1500;
const STREAM_IDLE_MS = 300;
/** How long an ordered settle pass may hold messages before giving up. */
const SETTLE_BUDGET_MS = 120_000;
/** Dead-letter queue resolutions are kept this long. */
const DLQ_CACHE_MS = 30_000;

type QueueType = 'classic' | 'quorum' | 'stream';

/** A message read in order, with the key it is shown under. */
interface Keyed {
  m: Message;
  key: string;
}

/** Binding arguments as plain values (headers exchanges match on them). */
function plainArguments(args: Record<string, unknown> | undefined): Record<string, string | number | boolean> | undefined {
  if (!args) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(args)) {
    out[k] = typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : JSON.stringify(v);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** A binding's arguments in a fixed order, so two equal ones compare equal. */
function sortedArguments(args: Record<string, unknown> | undefined): [string, unknown][] {
  return Object.entries(args ?? {}).sort(([a], [b]) => a.localeCompare(b));
}

/** What a stream read gives on top of the message: its offset. */
function streamOffset(m: Message): number | undefined {
  const v = m.properties.headers?.['x-stream-offset'];
  return typeof v === 'number' ? v : undefined;
}

function queueTypeOf(q: Pick<MgmtQueue, 'type' | 'arguments'>): QueueType {
  const t = q.type ?? q.arguments?.['x-queue-type'];
  return t === 'quorum' || t === 'stream' ? t : 'classic';
}

function deadLetterExchangeOf(q: MgmtQueue): string | undefined {
  const fromArgs = q.arguments?.['x-dead-letter-exchange'];
  if (typeof fromArgs === 'string') return fromArgs;
  const fromPolicy = q.effective_policy_definition?.['dead-letter-exchange'];
  return typeof fromPolicy === 'string' ? fromPolicy : undefined;
}

// `move` too: merged over the broker's own actions, a missing key would leave its `move: true`.
const NO_ACTIONS = { delete: false, deadLetter: false, resubmit: false, cancelScheduled: false, move: false };

const AGE_UNITS: Record<string, [string, string]> = {
  Y: ['year', 'years'],
  M: ['month', 'months'],
  D: ['day', 'days'],
  h: ['hour', 'hours'],
  m: ['minute', 'minutes'],
  s: ['second', 'seconds'],
};

/** What a stream keeps, from its x-max-age and x-max-length-bytes (or its policy): "7 days or 1 GB". */
function retentionOf(q: MgmtQueue): string | undefined {
  const arg = (name: string, policy: string): unknown => q.arguments?.[name] ?? q.effective_policy_definition?.[policy];
  const parts: string[] = [];
  const age = arg('x-max-age', 'max-age');
  const m = typeof age === 'string' ? /^(\d+)([YMDhms])$/.exec(age) : null;
  if (m) parts.push(`${m[1]} ${AGE_UNITS[m[2]][m[1] === '1' ? 0 : 1]}`);
  const bytes = arg('x-max-length-bytes', 'max-length-bytes');
  if (typeof bytes === 'number' && bytes > 0) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = bytes;
    let u = 0;
    while (v >= 1024 && u < units.length - 1) {
      v /= 1024;
      u += 1;
    }
    parts.push(`${Number.isInteger(v) ? v : v.toFixed(1)} ${units[u]}`);
  }
  return parts.length > 0 ? parts.join(' or ') : undefined;
}

/** Where a queue differs from the broker's capabilities (a dead-letter queue resubmits its messages). */
function queueCapabilities(q: MgmtQueue, deadLetterQueue: boolean): EntityCapabilities | undefined {
  if (queueTypeOf(q) === 'stream') {
    return {
      browse: 'peek',
      paging: true,
      liveTail: true,
      readFrom: true,
      positions: true,
      enqueuedTime: 'sender',
      deadLetter: 'none',
      actions: NO_ACTIONS,
      purge: { full: false, byDate: false },
    };
  }
  if (deadLetterExchangeOf(q) === undefined) {
    return { deadLetter: 'none', actions: { delete: true, deadLetter: false, resubmit: deadLetterQueue, cancelScheduled: false, move: true } };
  }
  return undefined;
}

export class RabbitMqProvider implements BrokerProvider {
  readonly kind = 'rabbitmq' as const;
  private secret: Extract<ConnectionSecret, { broker: 'rabbitmq' }> | null = null;
  private api: ManagementApi | null = null;
  private conn: ChannelModel | null = null;
  private connecting: Promise<ChannelModel> | null = null;
  private disposed = false;
  private version: [number, number] = [0, 0];
  private versionText = '';
  /** Queues bound to some queue's dead-letter exchange, from the last listing. */
  private deadLetterTargets = new Set<string>();
  /** Last known queues, for the counts of child nodes (queues bound to an exchange). */
  private queueCache = new Map<string, MgmtQueue>();
  private dlqCache = new Map<string, { queue: string; at: number }>();

  async connect(secret: ConnectionSecret): Promise<void> {
    if (secret.broker !== 'rabbitmq') throw new Error('Not a RabbitMQ connection.');
    this.secret = secret;
    this.api = new ManagementApi(secret.managementUrl, secret.username, secret.password, secret.vhost);
    const overview = await this.api.overview();
    this.versionText = overview.rabbitmq_version ?? '';
    const [major, minor] = (overview.rabbitmq_version ?? '0.0').split('.').map((n) => Number.parseInt(n, 10) || 0);
    this.version = [major, minor];
    await this.amqpConnection();
  }

  /** The AMQP connection, opened again if it was lost. */
  private async amqpConnection(): Promise<ChannelModel> {
    if (this.conn) return this.conn;
    if (this.disposed || !this.secret) throw new Error('Not connected to RabbitMQ.');
    if (!this.connecting) {
      const s = this.secret;
      const u = new URL(s.amqpUrl);
      const tls = u.protocol === 'amqps:';
      this.connecting = amqp
        .connect(
          {
            protocol: tls ? 'amqps' : 'amqp',
            hostname: u.hostname,
            port: Number(u.port) || (tls ? 5671 : 5672),
            username: s.username,
            password: s.password,
            vhost: s.vhost,
            heartbeat: 30,
          },
          { clientProperties: { connection_name: 'Ridestack' }, timeout: 15_000 },
        )
        .then((conn) => {
          // Without listeners, amqplib turns a dropped connection into an uncaught error.
          conn.on('error', () => undefined);
          conn.on('close', () => {
            if (this.conn === conn) this.conn = null;
          });
          if (this.disposed) {
            void conn.close().catch(() => undefined);
            throw new Error('Not connected to RabbitMQ.');
          }
          this.conn = conn;
          return conn;
        })
        .catch((err: unknown) => {
          throw new Error(`RabbitMQ refused the AMQP connection at ${s.amqpUrl}: ${errorMessage(err)}`, { cause: err });
        })
        .finally(() => {
          this.connecting = null;
        });
    }
    return this.connecting;
  }

  private async channel(): Promise<Channel> {
    const ch = await (await this.amqpConnection()).createChannel();
    // A channel the broker closes (missing queue…) must not crash main.
    ch.on('error', () => undefined);
    return ch;
  }

  private async confirmChannel(): Promise<ConfirmChannel> {
    const ch = await (await this.amqpConnection()).createConfirmChannel();
    ch.on('error', () => undefined);
    return ch;
  }

  private requireApi(): ManagementApi {
    if (!this.api) throw new Error('Not connected to RabbitMQ.');
    return this.api;
  }

  displayName(): string | null {
    if (!this.secret) return null;
    let host = this.secret.amqpUrl;
    try {
      host = new URL(this.secret.amqpUrl).hostname;
    } catch {
      // Keep the URL as given.
    }
    return this.secret.vhost && this.secret.vhost !== '/' ? `${host}/${this.secret.vhost}` : host;
  }

  info(): BrokerInfo {
    return {
      broker: 'rabbitmq',
      sections: [
        { kind: 'queue', label: 'Queues' },
        { kind: 'exchange', label: 'Exchanges' },
      ],
      capabilities: {
        browse: 'snapshot',
        paging: false,
        liveTail: false,
        positions: false,
        enqueuedTime: 'none',
        deadLetter: 'subqueue',
        scheduledMessages: false,
        sessions: false,
        deliveryCount: true,
        actions: { delete: true, deadLetter: true, resubmit: true, cancelScheduled: false, move: true },
        // Resubmitted and moved copies can be changed (copyOf).
        resubmitEdits: true,
        purge: { full: true, byDate: false },
        manage: { create: ['queue', 'exchange'], edit: [], delete: ['queue', 'exchange'] },
        routing: { tab: 'bindings', kinds: ['queue', 'exchange'] },
        // The virtual host's definitions, in RabbitMQ's own format.
        configExport: true,
        sendFields: ['messageId', 'subject', 'contentType', 'correlationId', 'replyTo', 'timeToLive'],
        typedProperties: true,
        rates: true,
      },
      about: this.secret
        ? {
            version: this.versionText || undefined,
            user: this.secret.username,
            endpoints: [
              { label: 'Messages', value: this.secret.amqpUrl },
              { label: 'Virtual host', value: this.secret.vhost || '/' },
              { label: 'Management', value: this.secret.managementUrl },
            ],
            console: { label: 'Open the management UI', url: this.secret.managementUrl },
          }
        : undefined,
    };
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const conn = this.conn ?? (await this.connecting?.catch(() => null)) ?? null;
    this.conn = null;
    this.api = null;
    await conn?.close().catch(() => undefined);
  }

  // --- Entities ---

  private queueNode(q: MgmtQueue, parent?: EntityNode['parent']): EntityNode {
    this.queueCache.set(q.name, q);
    const role = this.deadLetterTargets.has(q.name) ? ('dead-letter' as const) : undefined;
    const type = queueTypeOf(q);
    const ready = q.messages_ready ?? q.messages;
    const caps = queueCapabilities(q, role === 'dead-letter');
    const refused = this.quorumRefused(q);
    return {
      id: queueId(q.name),
      kind: 'queue',
      name: q.name,
      parent,
      browsable: true,
      sendable: true,
      detail: type,
      counts: typeof ready === 'number' ? { active: ready } : undefined,
      capabilities: refused ? { ...caps, readRefused: refused } : caps,
      role,
      retention: type === 'stream' ? retentionOf(q) : undefined,
    };
  }

  private exchangeNode(e: Pick<MgmtExchange, 'name' | 'type'>): EntityNode {
    return {
      id: exchangeId(e.name),
      kind: 'exchange',
      name: e.name,
      browsable: false,
      sendable: true,
      childKind: 'queue',
      detail: e.type,
      // amq.direct, amq.topic…: declared by RabbitMQ itself.
      builtIn: e.name.startsWith('amq.') || undefined,
    };
  }

  async *streamEntities(section: EntityKind): AsyncGenerator<EntityNode[]> {
    const api = this.requireApi();
    if (section === 'queue') {
      // Dead-letter targets: the queues bound to some queue's dead-letter
      // exchange. Found while listing; one listed before is listed again.
      const exchanges = new Set<string>();
      const targets = new Set<string>();
      const shown: MgmtQueue[] = [];
      for await (const page of api.queues()) {
        if (this.api !== api) return;
        for (const q of page) {
          const dlx = deadLetterExchangeOf(q);
          if (dlx === undefined) continue;
          if (dlx === '') {
            // The default exchange routes by the dead-letter routing key: a queue's name.
            const key = q.arguments?.['x-dead-letter-routing-key'] ?? q.effective_policy_definition?.['dead-letter-routing-key'];
            if (typeof key === 'string') targets.add(key);
          } else if (!exchanges.has(dlx)) {
            exchanges.add(dlx);
            const bound = await api.bindingsFrom(dlx).catch(() => []);
            for (const b of bound) if (b.destination_type === 'queue') targets.add(b.destination);
          }
        }
        for (const t of targets) this.deadLetterTargets.add(t);
        shown.push(...page);
        yield page.map((q) => this.queueNode(q));
      }
      const late = shown.filter((q) => targets.has(q.name));
      this.deadLetterTargets = targets;
      if (late.length > 0) yield late.map((q) => this.queueNode(q));
    } else if (section === 'exchange') {
      for await (const page of api.exchanges()) {
        if (this.api !== api) return;
        // The default exchange is the queues themselves; internal ones can't be published to.
        yield page.filter((e) => e.name !== '' && !e.internal).map((e) => this.exchangeNode(e));
      }
    }
  }

  /** The queues an exchange routes to. */
  async listChildren(parent: EntityId): Promise<EntityNode[]> {
    const ref = parseRabbitId(parent);
    if (ref.kind !== 'exchange') return [];
    const bindings = await this.requireApi().bindingsFrom(ref.name);
    const names = [...new Set(bindings.filter((b) => b.destination_type === 'queue').map((b) => b.destination))];
    const parentRef = { id: parent, kind: 'exchange' as const, name: ref.name };
    return names
      .sort((a, b) => a.localeCompare(b))
      .map((name) => this.queueNode(this.queueCache.get(name) ?? { name }, parentRef));
  }

  async getEntity(id: EntityId): Promise<EntityNode | null> {
    const ref = parseRabbitId(id);
    const api = this.requireApi();
    if (ref.kind === 'queue') return this.queueNode(await api.queue(ref.name));
    return this.exchangeNode(await api.exchange(ref.name));
  }

  resolveEntity(kind: EntityKind, name: string): EntityId {
    if (kind === 'queue') return queueId(name);
    if (kind === 'exchange') return exchangeId(name);
    throw new Error(`RabbitMQ has no ${kind}s.`);
  }

  async getEntityProperties(id: EntityId): Promise<EntityProperty[]> {
    const ref = parseRabbitId(id);
    const api = this.requireApi();
    const str = (v: unknown): string => (v === undefined || v === null || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
    if (ref.kind === 'exchange') {
      const [e, bindings] = await Promise.all([api.exchange(ref.name), api.bindingsFrom(ref.name)]);
      return [
        { label: 'Name', value: e.name, category: 'General' },
        { label: 'Type', value: e.type, category: 'General' },
        { label: 'Durable', value: str(e.durable), category: 'General' },
        { label: 'Auto delete', value: str(e.auto_delete), category: 'General' },
        { label: 'Internal', value: str(e.internal), category: 'General' },
        ...Object.entries(e.arguments ?? {}).map(([k, v]) => ({ label: k, value: str(v), category: 'Arguments' })),
        ...bindings.map((b) => ({
          label: `${b.destination_type} ${b.destination}`,
          value: b.routing_key || '(any key)',
          category: 'Bindings',
        })),
      ];
    }
    const q = await api.queue(ref.name);
    this.queueCache.set(q.name, q);
    const props: EntityProperty[] = [
      { label: 'Name', value: q.name, category: 'General' },
      { label: 'Type', value: queueTypeOf(q), category: 'General' },
      { label: 'State', value: str(q.state), category: 'General' },
      { label: 'Durable', value: str(q.durable), category: 'General' },
      { label: 'Auto delete', value: str(q.auto_delete), category: 'General' },
      { label: 'Exclusive', value: str(q.exclusive), category: 'General' },
      { label: 'Policy', value: str(q.policy), category: 'General' },
      { label: 'Dead-letter exchange', value: str(deadLetterExchangeOf(q)), category: 'General' },
      { label: 'Messages ready', value: str(q.messages_ready), category: 'Runtime' },
      { label: 'Messages unacknowledged', value: str(q.messages_unacknowledged), category: 'Runtime' },
      { label: 'Messages', value: str(q.messages), category: 'Runtime' },
      { label: 'Consumers', value: str(q.consumers), category: 'Runtime' },
    ];
    if (q.delivery_limit !== undefined) props.push({ label: 'Delivery limit', value: str(q.delivery_limit), category: 'Settings' });
    if (typeof q.first_timestamp === 'number') {
      props.push({ label: 'First message', value: new Date(q.first_timestamp).toISOString(), category: 'Runtime' });
    }
    for (const [k, v] of Object.entries(q.arguments ?? {})) props.push({ label: k, value: str(v), category: 'Arguments' });
    for (const [k, v] of Object.entries(q.effective_policy_definition ?? {})) {
      props.push({ label: k, value: str(v), category: 'Effective policy' });
    }
    return props;
  }

  // --- Reading ---

  private async queueInfo(name: string): Promise<MgmtQueue> {
    const q = await this.requireApi().queue(name);
    this.queueCache.set(name, q);
    return q;
  }

  /**
   * Reading a quorum queue hands its messages back; before 4.3 each return
   * counts as a delivery, and the default delivery limit (20) would
   * dead-letter or drop them after a few reads.
   */
  private checkQuorumReads(q: MgmtQueue): void {
    const refused = this.quorumRefused(q);
    if (refused) throw new Error(refused);
  }

  /** Why a quorum queue isn't read on this RabbitMQ (before 4.3), or undefined. */
  private quorumRefused(q: MgmtQueue): string | undefined {
    const [major, minor] = this.version;
    if (queueTypeOf(q) !== 'quorum' || major > 4 || (major === 4 && minor >= 3)) return undefined;
    return `Reading quorum queue "${q.name}" hands its messages back, which RabbitMQ ${major}.${minor} counts as a delivery: after a few reads they would reach the delivery limit and be dead-lettered or dropped. Ridestack reads quorum queues from RabbitMQ 4.3.`;
  }

  /**
   * Takes up to `max` messages from the head of a classic or quorum queue,
   * then hands them all back at once (they keep their place). Keys follow
   * the reading order, so a second read finds the same keys.
   */
  private async snapshot(queue: string, max: number): Promise<Keyed[]> {
    const ch = await this.channel();
    const got: Message[] = [];
    try {
      while (got.length < max) {
        const m = await ch.get(queue, { noAck: false });
        if (m === false) break;
        got.push(m);
      }
    } finally {
      if (got.length > 0) ch.nackAll(true);
      await ch.close().catch(() => undefined);
    }
    const keys = new MessageKeys();
    return got.map((m) => ({ m, key: keys.next(m) }));
  }

  /** Up to `max` messages of a stream, from where asked. */
  private async readStream(queue: string, start: StreamStart, max: number): Promise<Message[]> {
    // x-stream-offset: "first", "last" (the last chunk), an offset, or a timestamp in seconds.
    const offset =
      start.from === 'offset'
        ? start.offset
        : start.from === 'time'
          ? { '!': 'timestamp', value: Math.floor(start.at / 1000) }
          : start.from;
    const ch = await this.channel();
    const got: Message[] = [];
    try {
      await ch.prefetch(Math.min(Math.max(max, 1), 1000));
      let finish: () => void = () => undefined;
      const done = new Promise<void>((resolve) => {
        finish = resolve;
      });
      let timer = setTimeout(finish, STREAM_FIRST_WAIT_MS);
      const { consumerTag } = await ch.consume(
        queue,
        (m) => {
          if (!m) {
            finish();
            return;
          }
          if (got.length < max) got.push(m);
          ch.ack(m);
          clearTimeout(timer);
          if (got.length >= max) finish();
          else timer = setTimeout(finish, STREAM_IDLE_MS);
        },
        { noAck: false, arguments: { 'x-stream-offset': offset } },
      );
      await done;
      clearTimeout(timer);
      await ch.cancel(consumerTag).catch(() => undefined);
    } finally {
      await ch.close().catch(() => undefined);
    }
    return got;
  }

  /**
   * The queue a queue's messages are dead-lettered to: the one bound to its
   * dead-letter exchange (the routing key decides when several are).
   */
  private async deadLetterQueueOf(queue: string): Promise<string> {
    const cached = this.dlqCache.get(queue);
    if (cached && Date.now() - cached.at < DLQ_CACHE_MS) return cached.queue;
    const api = this.requireApi();
    const q = await api.queue(queue);
    const dlx = deadLetterExchangeOf(q);
    if (dlx === undefined) {
      throw new Error(`Queue "${queue}" has no dead-letter exchange: messages it rejects or expires are dropped.`);
    }
    const dlKey = q.arguments?.['x-dead-letter-routing-key'] ?? q.effective_policy_definition?.['dead-letter-routing-key'];
    let target: string | undefined;
    if (dlx === '') {
      // The default exchange routes by queue name.
      target = typeof dlKey === 'string' ? dlKey : undefined;
    } else {
      const bound = (await api.bindingsFrom(dlx)).filter((b) => b.destination_type === 'queue');
      target = (bound.find((b) => typeof dlKey === 'string' && b.routing_key === dlKey) ?? bound[0])?.destination;
    }
    if (!target) {
      throw new Error(`No queue is bound to dead-letter exchange "${dlx || '(default)'}" of queue "${queue}": its dead letters are dropped.`);
    }
    this.dlqCache.set(queue, { queue: target, at: Date.now() });
    return target;
  }

  /** One page of a queue (or of its dead letters), with the cursor of the next. */
  private async readPage(
    queue: string,
    deadLetter: boolean,
    from: string | undefined,
    count: number,
    metadataOnly: boolean,
  ): Promise<MessagePage> {
    const source = deadLetter ? await this.deadLetterQueueOf(queue) : queue;
    const info = await this.queueInfo(source);
    if (queueTypeOf(info) === 'stream') {
      const messages = await this.readStream(source, parseStartCursor(from), count);
      const items = messages.map((m) => {
        const position = streamOffset(m);
        return toMessageDto(m, `o:${position ?? ''}`, { position, metadataOnly });
      });
      const last = items[items.length - 1]?.sequenceNumber;
      return { items, next: typeof last === 'number' ? String(last + 1) : from };
    }
    this.checkQuorumReads(info);
    const size = Math.min(SNAPSHOT_MAX, Math.max(count, SNAPSHOT_MIN));
    const keyed = await this.snapshot(source, size);
    // A shared dead-letter queue: only what came from this queue.
    const mine = deadLetter ? keyed.filter((k) => firstDeath(k.m)?.queue === queue) : keyed;
    // A snapshot has no further page: reading again starts from the head.
    return { items: mine.map((k) => toMessageDto(k.m, k.key, { metadataOnly })) };
  }

  peekMessages(target: EntityId, count: number, opts: PeekOptions = {}): Promise<MessagePage> {
    return this.readPage(queueNameOf(target), !!opts.deadLetter, opts.from, count, false);
  }

  /**
   * A queue's traffic over the last `periodSeconds`, from the management API's
   * cumulative counts. Consumed: acknowledged, or taken without
   * acknowledgement; Ridestack's snapshot reads are handed back, not counted.
   */
  async getRates(id: EntityId, periodSeconds: number): Promise<EntityRates> {
    const queue = queueNameOf(id);
    // About 20 steps whatever the period, on the API's 5-second grain.
    const step = Math.max(5, Math.round(periodSeconds / 20 / 5) * 5);
    const q = await this.requireApi().queueRates(queue, periodSeconds, step);
    const stats = q.message_stats ?? {};
    const detail = (name: string): MgmtRate | undefined => {
      const d = stats[`${name}_details`];
      return d && typeof d === 'object' ? d : undefined;
    };
    const publish = detail('publish');
    const consume = [detail('ack'), detail('deliver_no_ack'), detail('get_no_ack')].filter((d): d is MgmtRate => !!d);
    // Cumulative counts by time, summed over the details given.
    const cumulative = (details: MgmtRate[]): Map<number, number> => {
      const m = new Map<number, number>();
      for (const d of details) for (const s of d.samples ?? []) m.set(s.timestamp, (m.get(s.timestamp) ?? 0) + s.sample);
      return m;
    };
    const pub = cumulative(publish ? [publish] : []);
    const con = cumulative(consume);
    let times = [...new Set([...pub.keys(), ...con.keys()])].sort((a, b) => a - b);
    const counted = times.length > 1;
    if (!counted) {
      // Nothing to go by: an empty axis ending now.
      const last = Math.floor(Date.now() / (step * 1000)) * step * 1000;
      const n = Math.round(periodSeconds / step) + 1;
      times = Array.from({ length: n }, (_, i) => last - (n - 1 - i) * step * 1000);
    }
    // A count missing at a time is the one before it (no change); before its first sample, that first one.
    const filled = (m: Map<number, number>): number[] => {
      let prev = m.size > 0 ? (m.get(Math.min(...m.keys())) ?? 0) : 0;
      return times.map((t) => (prev = m.get(t) ?? prev));
    };
    const p = filled(pub);
    const c = filled(con);
    const samples = times.slice(1).map((at, i) => ({
      at,
      published: Math.max(0, p[i + 1] - p[i]),
      consumed: Math.max(0, c[i + 1] - c[i]),
    }));
    return {
      step,
      samples,
      publishRate: publish?.rate ?? 0,
      consumeRate: consume.reduce((sum, d) => sum + (d.rate ?? 0), 0),
      waiting: typeof q.messages_ready === 'number' ? q.messages_ready : undefined,
      consumers: typeof q.consumers === 'number' ? q.consumers : undefined,
      counted,
    };
  }

  messageSource(id: EntityId, opts: MessageStreamOptions): MessageSource {
    const queue = queueNameOf(id);
    return {
      read: (from, max) => this.readPage(queue, !!opts.deadLetter, from, max, !!opts.metadataOnly),
      counts: () => this.getEntity(id),
    };
  }

  // --- Sending ---

  /**
   * Publishes in order with publisher confirms; a message no queue takes
   * (no matching binding) is an error, not a silent loss.
   */
  private async publishAll(
    destination: EntityId,
    list: Omit<SendMessageRequest, 'destination'>[],
  ): Promise<SendMessagesResult> {
    const ref = parseRabbitId(destination);
    let sent = 0;
    let ch: ConfirmChannel | null = null;
    try {
      ch = await this.confirmChannel();
      const returned: string[] = [];
      ch.on('return', (m: Message) => returned.push(m.fields.routingKey));
      const check = async (upTo: number): Promise<void> => {
        await ch?.waitForConfirms();
        if (returned.length > 0) {
          throw new Error(
            ref.kind === 'exchange'
              ? `No queue is bound to exchange "${ref.name}" for routing key "${returned[0]}": the message was not delivered.`
              : `Queue "${ref.name}" doesn't exist: the message was not delivered.`,
          );
        }
        sent = upTo;
      };
      for (let i = 0; i < list.length; i++) {
        const req = list[i];
        let body: Buffer;
        let options;
        try {
          body = outgoingBody(req.body);
          options = { ...publishOptions(req), mandatory: true };
        } catch (err) {
          throw new Error(`Message ${i + 1}: ${errorMessage(err)}`);
        }
        if (ref.kind === 'exchange') ch.publish(ref.name, req.subject ?? '', body, options);
        else ch.publish('', ref.name, body, options);
        if ((i + 1) % 100 === 0) await check(i + 1);
      }
      await check(list.length);
      return { sent };
    } catch (err) {
      return { sent, error: errorMessage(err) };
    } finally {
      await ch?.close().catch(() => undefined);
    }
  }

  async sendMessage(req: SendMessageRequest): Promise<void> {
    const { destination, ...message } = req;
    const result = await this.publishAll(destination, [message]);
    if (result.error) throw new Error(result.error);
  }

  sendMessages(destination: EntityId, messages: Omit<SendMessageRequest, 'destination'>[]): Promise<SendMessagesResult> {
    return this.publishAll(destination, messages);
  }

  // --- Acting on messages ---

  /**
   * Takes messages from the head of `source` in order, applies `apply` to
   * the matching ones and hands the others back at the end (they keep
   * their place, marked redelivered).
   */
  private async settle(
    source: string,
    matches: (k: Keyed) => boolean,
    apply: (ch: Channel, k: Keyed) => Promise<void>,
    targets: Set<string> | undefined,
    op: OperationContext,
    onSettled: (n: number) => void,
  ): Promise<'done' | 'cancelled' | 'timeout'> {
    const ch = await this.channel();
    const keys = new MessageKeys();
    const held: Keyed[] = [];
    const receiver: OrderedReceiver<Keyed> = {
      receive: async (max) => {
        const out: Keyed[] = [];
        while (out.length < max) {
          const m = await ch.get(source, { noAck: false });
          if (m === false) break;
          out.push({ m, key: keys.next(m) });
        }
        return out;
      },
      key: (k) => k.key,
    };
    try {
      return await settleInOrder(receiver, matches, held, {
        targets,
        deadline: Date.now() + SETTLE_BUDGET_MS,
        signal: op.signal,
        apply: (k) => apply(ch, k),
        onSettled,
      });
    } finally {
      await releaseAll(held, async (k) => ch.nack(k.m, false, true));
      await ch.close().catch(() => undefined);
    }
  }

  async runMessageAction(req: MessageActionRequest, op: OperationContext): Promise<MessageActionResult> {
    const queue = queueNameOf(req.target);
    const requested = req.items.length;
    if (req.action === 'cancelScheduled') throw new Error('RabbitMQ has no scheduled messages.');
    const info = await this.queueInfo(queue);
    if (queueTypeOf(info) === 'stream') throw new Error('Messages of a stream can’t be deleted or moved: a stream is an append-only log.');
    if (req.action === 'deadLetter' && req.deadLetter) throw new Error('These messages are already dead letters.');
    if (req.action === 'move') {
      if (req.deadLetter) throw new Error('Dead letters are resubmitted, not moved.');
      if (!req.destination) throw new Error('Moving messages needs a destination.');
      if (req.destination === req.target) throw new Error('These messages are already there.');
    }
    // A dead-letter exchange's queue holds dead letters too: resubmitted to the queue each came from.
    const fromDeadLetterQueue = req.action === 'resubmit' && !req.deadLetter && this.deadLetterTargets.has(queue);
    if (req.action === 'resubmit' && !req.deadLetter && !fromDeadLetterQueue) throw new Error('Only dead letters can be resubmitted.');
    if (req.action === 'deadLetter' && deadLetterExchangeOf(info) === undefined) {
      throw new Error(`Queue "${queue}" has no dead-letter exchange: a rejected message would be dropped.`);
    }
    const source = req.deadLetter ? await this.deadLetterQueueOf(queue) : queue;
    const sourceInfo = source === queue ? info : await this.queueInfo(source);
    this.checkQuorumReads(sourceInfo);

    const targets = new Set(req.items.map((i) => i.key));
    let done = 0;
    const report = (): void => op.onProgress({ deleted: done, phase: 'delete', matched: requested });
    const copying = req.action === 'resubmit' || req.action === 'move';
    const copyOptions: CopyOptions = { edits: checkEdits(req.resubmit?.edits), newMessageId: !!req.resubmit?.newMessageIds };
    // Each copy's number, in the order sent: what {{$n}} gives.
    let copies = 0;
    const destination = req.action === 'move' && req.destination ? parseRabbitId(req.destination) : null;
    const publisher = copying ? await this.confirmChannel() : null;
    // Published as mandatory: a copy no queue takes comes back, and its original stays.
    let returned = false;
    publisher?.on('return', () => {
      returned = true;
    });
    const republish = async (exchange: string, routingKey: string, copy: ReturnType<typeof copyOf>): Promise<void> => {
      if (!publisher) return;
      returned = false;
      publisher.publish(exchange, routingKey, copy.content, { ...copy.options, mandatory: true });
      await publisher.waitForConfirms();
      if (returned) {
        throw new Error(
          exchange
            ? `No queue is bound to exchange "${exchange}" for routing key "${routingKey}": the message stays where it was.`
            : `Queue "${routingKey}" doesn't exist: the message stays where it was.`,
        );
      }
    };
    try {
      const stop = await this.settle(
        source,
        (k) => targets.has(k.key) && (!req.deadLetter || firstDeath(k.m)?.queue === queue),
        async (ch, k) => {
          if (req.action === 'delete') {
            ch.ack(k.m);
          } else if (req.action === 'deadLetter') {
            // Rejected without requeue: the broker dead-letters it.
            ch.reject(k.m, false);
          } else if (destination) {
            // To the queue by its name, or to the exchange with the message's
            // routing key (or the one the edits give it); then removed here.
            const copy = copyOf(k.m, { ...copyOptions, n: (copies += 1) });
            if (destination.kind === 'exchange') await republish(destination.name, copy.routingKey, copy);
            else await republish('', destination.name, copy);
            ch.ack(k.m);
          } else if (fromDeadLetterQueue) {
            // Straight back to the queue it died in (its x-death says which), then removed here.
            const origin = firstDeath(k.m)?.queue;
            if (!origin) throw new Error('A message doesn’t say which queue it came from (no x-death header): it stays here.');
            await republish('', origin, copyOf(k.m, { ...copyOptions, n: (copies += 1) }));
            ch.ack(k.m);
          } else if (publisher) {
            // Back where it was first published, then removed from the dead letters:
            // a failure can leave a duplicate, never a loss.
            const death = firstDeath(k.m);
            const exchange = death?.exchange ?? '';
            const routingKey = death?.routingKeys?.[0] ?? queue;
            await republish(exchange, routingKey, copyOf(k.m, { ...copyOptions, n: (copies += 1) }));
            ch.ack(k.m);
          }
        },
        targets,
        op,
        (n) => {
          done += n;
          report();
        },
      );
      return { done, requested, cancelled: stop === 'cancelled', incomplete: stop === 'timeout' };
    } finally {
      await publisher?.close().catch(() => undefined);
    }
  }

  async purge(id: EntityId, deadLetter: boolean, range: DateRange | undefined, op: OperationContext): Promise<PurgeResult> {
    if (hasDateRange(range)) throw new Error('RabbitMQ can’t purge by date: messages carry no enqueued time.');
    const queue = queueNameOf(id);
    const info = await this.queueInfo(queue);
    if (queueTypeOf(info) === 'stream') throw new Error('A stream can’t be purged: its retention settings decide what it keeps.');
    if (!deadLetter) {
      const before = info.messages_ready ?? 0;
      await this.requireApi().purgeQueue(queue);
      op.onProgress({ deleted: before });
      return { deleted: before, cancelled: false };
    }
    // Dead letters may share their queue with other queues': only this queue's go.
    const source = await this.deadLetterQueueOf(queue);
    this.checkQuorumReads(await this.queueInfo(source));
    let deleted = 0;
    const stop = await this.settle(
      source,
      (k) => firstDeath(k.m)?.queue === queue,
      async (ch, k) => ch.ack(k.m),
      undefined,
      op,
      (n) => {
        deleted += n;
        op.onProgress({ deleted, phase: 'delete' });
      },
    );
    return { deleted, cancelled: stop === 'cancelled', incomplete: stop === 'timeout' };
  }

  // --- Administration ---

  async getEntityConfig(id: EntityId): Promise<EntityConfig> {
    const ref = parseRabbitId(id);
    const api = this.requireApi();
    if (ref.kind === 'exchange') {
      const e = await api.exchange(ref.name);
      const config: RabbitMqExchangeConfig = {
        broker: 'rabbitmq',
        kind: 'exchange',
        name: e.name,
        exchangeType: e.type,
        durable: e.durable !== false,
        autoDelete: e.auto_delete,
        internal: e.internal,
      };
      return config;
    }
    const q = await api.queue(ref.name);
    const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
    const config: RabbitMqQueueConfig = {
      broker: 'rabbitmq',
      kind: 'queue',
      name: q.name,
      queueType: queueTypeOf(q),
      durable: q.durable !== false,
      autoDelete: q.auto_delete,
      deadLetterExchange: typeof q.arguments?.['x-dead-letter-exchange'] === 'string' ? (q.arguments['x-dead-letter-exchange'] as string) : undefined,
      deadLetterRoutingKey:
        typeof q.arguments?.['x-dead-letter-routing-key'] === 'string' ? (q.arguments['x-dead-letter-routing-key'] as string) : undefined,
      messageTtlMs: num(q.arguments?.['x-message-ttl']),
      maxLength: num(q.arguments?.['x-max-length']),
      deliveryLimit: num(q.arguments?.['x-delivery-limit']),
    };
    return config;
  }

  async createEntity(config: EntityConfig): Promise<EntityNode> {
    if (!('broker' in config) || config.broker !== 'rabbitmq') throw new Error('These are not RabbitMQ settings.');
    const api = this.requireApi();
    const name = config.name.trim();
    if (!name) throw new Error('A name is required.');
    if (config.kind === 'exchange') {
      await api.putExchange(name, {
        type: config.exchangeType,
        durable: config.durable,
        auto_delete: config.autoDelete ?? false,
        internal: config.internal ?? false,
      });
      return this.exchangeNode({ name, type: config.exchangeType });
    }
    const args: Record<string, unknown> = { 'x-queue-type': config.queueType };
    if (config.deadLetterExchange !== undefined) args['x-dead-letter-exchange'] = config.deadLetterExchange;
    if (config.deadLetterRoutingKey) args['x-dead-letter-routing-key'] = config.deadLetterRoutingKey;
    if (config.messageTtlMs !== undefined) args['x-message-ttl'] = config.messageTtlMs;
    if (config.maxLength !== undefined) args['x-max-length'] = config.maxLength;
    if (config.deliveryLimit !== undefined) args['x-delivery-limit'] = config.deliveryLimit;
    // Streams and quorum queues are durable and never auto-deleted.
    const replicated = config.queueType !== 'classic';
    await api.putQueue(name, {
      durable: replicated ? true : config.durable,
      auto_delete: replicated ? false : (config.autoDelete ?? false),
      arguments: args,
    });
    return (await this.getEntity(queueId(name)).catch(() => null)) ?? this.queueNode({ name, type: config.queueType });
  }

  async updateEntity(): Promise<void> {
    throw new Error('RabbitMQ queues and exchanges keep their settings: change them with a policy, or delete and create again.');
  }

  async deleteEntity(id: EntityId): Promise<void> {
    const ref = parseRabbitId(id);
    const api = this.requireApi();
    if (ref.kind === 'queue') {
      await api.deleteQueue(ref.name);
      this.queueCache.delete(ref.name);
    } else {
      await api.deleteExchange(ref.name);
    }
    this.dlqCache.clear();
  }

  listRules(): Promise<RuleInfo[]> {
    return Promise.reject(new Error('RabbitMQ routes with bindings, not rules.'));
  }

  createRule(): Promise<void> {
    return Promise.reject(new Error('RabbitMQ routes with bindings, not rules.'));
  }

  updateRule(): Promise<void> {
    return Promise.reject(new Error('RabbitMQ routes with bindings, not rules.'));
  }

  deleteRule(): Promise<void> {
    return Promise.reject(new Error('RabbitMQ routes with bindings, not rules.'));
  }

  // --- Bindings ---

  async listBindings(entity: EntityId): Promise<BindingInfo[]> {
    const ref = parseRabbitId(entity);
    const api = this.requireApi();
    const raw = ref.kind === 'exchange' ? await api.bindingsFrom(ref.name) : await api.queueBindings(ref.name);
    return (
      raw
        // Every queue is bound to the default exchange by its name: implicit, not editable.
        .filter((b) => b.source !== '')
        .map((b) => ({
          source: b.source,
          destination: b.destination,
          destinationType: b.destination_type,
          routingKey: b.routing_key,
          arguments: plainArguments(b.arguments),
          key: b.properties_key,
        }))
    );
  }

  async createBinding(binding: Omit<BindingInfo, 'key'>): Promise<void> {
    if (!binding.source) throw new Error('Pick the exchange messages come from.');
    if (!binding.destination) throw new Error('Pick where messages go.');
    await this.requireApi().bind(binding.source, binding.destination, binding.destinationType, binding.routingKey ?? '', binding.arguments);
    this.dlqCache.clear();
  }

  async deleteBinding(binding: BindingInfo): Promise<void> {
    await this.requireApi().unbind(binding.source, binding.destination, binding.destinationType, binding.key);
    this.dlqCache.clear();
  }

  // --- Configuration ---

  /**
   * The virtual host's definitions as RabbitMQ exports them, so its own
   * tools can import the file too: queues, exchanges, bindings and policies.
   * The runtime parameters are left out: a shovel's or a federation
   * upstream's URI can hold a password.
   */
  async exportNamespace(): Promise<RabbitMqDefinitions> {
    const raw = await this.requireApi().definitions();
    // Without a vhost key on any item, so the file imports into any virtual host.
    const list = <T>(key: string): T[] =>
      (Array.isArray(raw[key]) ? (raw[key] as Record<string, unknown>[]) : []).map((item) => {
        const copy = { ...item };
        delete copy.vhost;
        return copy as T;
      });
    return {
      rabbitmq_version: typeof raw.rabbitmq_version === 'string' ? raw.rabbitmq_version : this.versionText || undefined,
      exported_at: new Date().toISOString(),
      vhost: this.secret?.vhost || '/',
      queues: list('queues'),
      exchanges: list('exchanges'),
      bindings: list('bindings'),
      policies: list('policies'),
    };
  }

  /**
   * Creates what the definitions have and the virtual host lacks, one by
   * one (exchanges, queues, bindings, then policies): what exists already is
   * left as it is, never changed, and each failure is reported on its own.
   */
  async importNamespace(data: ConfigExport): Promise<ImportReport> {
    const problem = configExportProblem(data, 'rabbitmq');
    if (problem) throw new Error(problem);
    const defs = data as RabbitMqDefinitions;
    const api = this.requireApi();
    const now = await this.exportNamespace();
    const report: ImportReport = { created: [], skipped: [], failed: [] };
    const attempt = async (label: string, exists: boolean, create: () => Promise<void>): Promise<void> => {
      if (exists) {
        report.skipped.push(label);
        return;
      }
      try {
        await create();
        report.created.push(label);
      } catch (err) {
        report.failed.push({ name: label, error: errorMessage(err) });
      }
    };

    const exchanges = new Set(now.exchanges.map((e) => e.name));
    for (const e of defs.exchanges ?? []) {
      // The default and amq.* exchanges are the broker's own: never declared.
      const builtIn = e.name === '' || e.name.startsWith('amq.');
      await attempt(`exchange ${e.name || '(default)'}`, builtIn || exchanges.has(e.name), () =>
        api.putExchange(e.name, {
          type: e.type,
          durable: e.durable !== false,
          auto_delete: e.auto_delete ?? false,
          internal: e.internal ?? false,
          arguments: e.arguments ?? {},
        }),
      );
    }
    const queues = new Set(now.queues.map((q) => q.name));
    for (const q of defs.queues ?? []) {
      await attempt(`queue ${q.name}`, queues.has(q.name), () =>
        api.putQueue(q.name, { durable: q.durable !== false, auto_delete: q.auto_delete ?? false, arguments: q.arguments ?? {} }),
      );
    }
    const bindingKey = (b: RabbitMqDefinitions['bindings'][number]): string =>
      JSON.stringify([b.source, b.destination_type, b.destination, b.routing_key ?? '', sortedArguments(b.arguments)]);
    const bindings = new Set(now.bindings.map(bindingKey));
    for (const b of defs.bindings ?? []) {
      const label = `binding ${b.source || '(default)'} → ${b.destination}${b.routing_key ? ` (${b.routing_key})` : ''}`;
      // Every queue is bound to the default exchange by its name already.
      await attempt(label, b.source === '' || bindings.has(bindingKey(b)), () =>
        api.bind(b.source, b.destination, b.destination_type, b.routing_key ?? '', b.arguments),
      );
    }
    const policies = new Set((now.policies ?? []).map((p) => p.name));
    for (const p of defs.policies ?? []) {
      await attempt(`policy ${p.name}`, policies.has(p.name), () =>
        api.putPolicy(p.name, { pattern: p.pattern, definition: p.definition, priority: p.priority ?? 0, 'apply-to': p['apply-to'] ?? 'all' }),
      );
    }
    this.dlqCache.clear();
    return report;
  }
}

