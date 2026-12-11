// The tools that change something: send (now or scheduled), resubmit, move,
// copy, move to dead-letter, delete, cancel scheduled, purge, create or edit
// entities and rules, delete a rule, bind and unbind, import a configuration
// (what is missing only), pin a queue. Only on connections the user set to
// "Read & change" (never PROD), within what their environment allows, and each
// one approved by the user in Ridestack (changes.ts): the call waits a while
// for the answer, check_change waits again. Deleting an entity or touching
// connections' secrets and settings are never offered.
import * as z from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { BrokerProvider } from '../brokers/provider';
import { connectionsStore } from '../services/ConnectionsStore';
import { copyRequest } from '../../shared/messageCopy';
import { configExportProblem } from '../../shared/namespaceExport';
import type {
  BindingInfo,
  BrokerKind,
  ConfigExport,
  DateRange,
  MessageDto,
  EntityConfig,
  EntityId,
  EntityKind,
  MessageAction,
  MessageEdit,
  PropertyType,
  RuleFilter,
  RuleInfo,
  SendMessageRequest,
} from '../../shared/types';
import type { WriteAction } from '../../shared/environmentRules';
import { checkEdits } from '../../shared/messageEdits';
import { countAhead } from '../brokers/engine/orderedSettle';
import { FEATURE_OTHER_BROKERS } from '../../shared/features';
import { changeableConnection, type McpConnection } from './access';
import { askChange, changeOf, waitForChange, type ChangeSpec } from './changes';
import { withProvider } from './pool';
import {
  PRODUCT,
  connectionArg,
  entityArgs,
  parseTime,
  plural,
  rangeArgs,
  requestedName,
  resolve,
  run,
  text,
  type Extra,
  type Found,
  type ToolContext,
} from './tools';

/** A call waits this long for the user's answer (and the change), then says it still waits. */
const WAIT_MS = 40_000;
const SEND_MAX = 50;
const BODY_MAX = 256 * 1024;
const KEYS_MAX = 500;
/** Characters of a body the approval shows. */
const PREVIEW_MAX = 4 * 1024;

const APPROVAL =
  'The user approves or denies it in Ridestack (2 minutes at most); the call waits a while, then check_change waits again. Ask the user before calling, and never call again while one waits.';

const CHANGE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;

/** What else happens when messages are taken in order (as the window warns). */
const ORDERED_NOTE: Partial<Record<BrokerKind, string>> = {
  servicebus:
    'Service Bus can’t act on a message by its number: messages ahead of them are briefly locked and released, which adds 1 to their delivery count. Any already at the max delivery count would move to the dead-letter queue.',
  rabbitmq:
    'RabbitMQ can’t reach a message by its position: the messages ahead of them are taken and handed back, marked redelivered. Consumers don’t get them meanwhile.',
  queuestorage:
    'Azure Queue Storage can’t act on a message without receiving the ones ahead of it: they are hidden from their consumers for a few seconds and count one more read. Azure Functions gives up on a message after 5 reads, by default.',
};

/** The same, taken from a dead-letter queue: already dead letters, they go nowhere else. */
const ORDERED_DEAD_LETTER_NOTE: Partial<Record<BrokerKind, string>> = {
  servicebus:
    'Service Bus can’t act on a message by its number: the dead letters ahead are briefly locked and released, which adds 1 to their delivery count.',
};

/** Messages peeked, at most, to tell whether any is ahead of those picked: past them, the warning stays. */
const AHEAD_SCAN_MAX = 1_000;

/**
 * How many other messages a pass in order takes and gives back to reach the picked ones, peeked
 * from the start without their bodies. Undefined when it can't tell: an entity not read for
 * assistants (a RabbitMQ queue read by snapshot), a pick further than the scan goes or not
 * found, a failed read.
 */
async function picksAhead(
  p: BrokerProvider,
  e: Found,
  keys: string[],
  dl: { deadLetter: boolean },
  transfer: boolean,
): Promise<number | undefined> {
  if (!e.node.browsable || e.caps.readRefused || e.caps.browse === 'snapshot') return undefined;
  const targets = new Set(keys);
  const order: string[] = [];
  let from: string | undefined;
  try {
    while (order.length < AHEAD_SCAN_MAX) {
      const page = await p.peekMessages(e.id, 100, { deadLetter: dl.deadLetter, transfer: transfer || undefined, from, withoutBody: true });
      order.push(...page.items.map((m) => m.key));
      const ahead = countAhead(order, targets);
      if (ahead !== undefined) return ahead;
      if (!page.next || page.items.length === 0) return undefined;
      from = page.next;
    }
  } catch {
    // The approval then warns, as when it can't tell.
  }
  return undefined;
}

/** The broker's warning about a pass in order, only when messages are (or may be) ahead of the `picked` ones. */
function aheadWarning(note: string | undefined, ahead: number | undefined, picked: number): string | undefined {
  if (!note || ahead === 0) return undefined;
  if (ahead === undefined) return note;
  return `${plural(ahead, 'message')} ${ahead === 1 ? 'comes' : 'come'} before ${picked === 1 ? 'it' : 'them'}. ${note}`;
}

/** What an assistant may change on each resubmitted copy: fields of a JSON body (design 9A). */
const changesArg = z
  .array(
    z.object({
      field: text(1024).describe('A field of the JSON body, by its path: "customer", or "customer.id" for a member of an object.'),
      set: z
        .string()
        .max(100_000)
        .optional()
        .describe(
          'Its new value as JSON, as written: a text with its double quotes ("C-1190" in quotes), 42, true. Variables are filled for each copy: {{$uuid}} and {{$now}} inside quotes, {{$n}} and {{$randomInt}} as numbers.',
        ),
      remove: z.boolean().optional().describe('Take the field out instead.'),
      addMissing: z.boolean().optional().describe('With set: add the field to the copies that lack it.'),
    }),
  )
  .max(50)
  .optional()
  .describe('Changes made to every copy, the same way as the window’s Keep / Set / Remove: the rest of each body stays byte for byte.');

/** The assistant's changes as the window's edits, checked; and how the approval shows them. */
function editsOf(changes: z.infer<typeof changesArg>): { edits: MessageEdit[]; shown: string[] } {
  const raw: MessageEdit[] = (changes ?? []).map((c) => {
    const path = c.field.split('.').map((p) => p.trim());
    if (path.some((p) => p === '')) throw new Error(`"${c.field}" isn’t a field path.`);
    if (c.remove) return { scope: 'body', name: '', path, op: 'remove' };
    if (c.set === undefined) throw new Error(`Say what to do with ${c.field}: set or remove.`);
    return { scope: 'body', name: '', path, op: 'set', value: c.set, ...(c.addMissing ? { addMissing: true } : {}) };
  });
  const edits = checkEdits(raw);
  const shown = edits.map((e) => `${(e.path ?? []).join('.')} ${e.op === 'remove' ? '→ removed' : `→ ${e.value}`}`);
  return { edits, shown };
}

const DATE_PURGE_NOTE: Partial<Record<BrokerKind, string>> = {
  servicebus:
    'Service Bus can’t delete by date directly: messages ahead of the range are briefly locked and released, which adds 1 to their delivery count. Any already at the max delivery count would move to the dead-letter queue.',
  activemq: 'ActiveMQ dates a message by the time its sender gave it, not by its arrival: messages sent without one are in no range.',
  artemis: 'Artemis dates a message by the time its sender gave it, not by its arrival: messages sent without one are in no range.',
};

/** How a request to change ends for the assistant: its outcome, or that it still waits (check_change). */
async function change(
  ctx: ToolContext,
  extra: Extra,
  tool: string,
  connection: string,
  summary: () => string,
  action: WriteAction,
  build: (p: BrokerProvider, c: McpConnection) => Promise<Omit<ChangeSpec, 'tool' | 'summary' | 'action'>>,
): Promise<CallToolResult> {
  return run(ctx, tool, { connection, summary, write: true }, extra, async (job) => {
    const deadline = Date.now() + WAIT_MS;
    const c = changeableConnection(connection, action);
    const spec = await withProvider(c.id, (p) => build(p, c));
    const asked = askChange({ ...spec, tool, summary: summary(), action }, c, ctx.clientName(), ctx.session());
    const answer = await waitForChange(asked, job.signal, deadline);
    return { data: answer.data, isError: answer.isError, silent: true };
  });
}

/** "Claude Desktop wants to". */
function wants(ctx: ToolContext): string {
  return `${ctx.clientName()} wants to`;
}

/** Sequence numbers in words ("4,021 to 4,198"), else the keys' count. */
function keysInWords(p: BrokerProvider, keys: string[]): string {
  if (p.kind === 'servicebus') {
    const nums = keys.map(Number).filter((n) => Number.isSafeInteger(n));
    if (nums.length === keys.length && nums.length > 0) {
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      return `${plural(keys.length, 'message')}, sequence number${keys.length === 1 ? ` ${min.toLocaleString('en')}` : `s ${min.toLocaleString('en')} to ${max.toLocaleString('en')}`}`;
    }
  }
  return plural(keys.length, 'message');
}

function where(e: Found, deadLetter: boolean, transfer: boolean): string {
  if (!deadLetter) return e.label;
  return `${e.label} › ${transfer ? 'transfer dead-letter' : 'dead-letter'}`;
}

// --- Arguments ---

const PROPERTY_TYPES = ['string', 'int', 'long', 'double', 'boolean', 'datetime', 'null'] as const;

const messageArg = z.object({
  body: z.string().max(BODY_MAX).optional().describe('The body as text, sent exactly as given (UTF-8): JSON stays as written.'),
  bodyBase64: z.string().max(BODY_MAX * 2).optional().describe('Or the body as bytes, in base64.'),
  contentType: text(200).optional(),
  subject: text(260).optional().describe('Service Bus label; a RabbitMQ exchange’s routing key; JMSType on ActiveMQ and Artemis.'),
  messageId: text(128).optional(),
  correlationId: text(128).optional(),
  sessionId: text(128).optional().describe('Required by a Service Bus entity with sessions.'),
  partitionKey: text(128).optional(),
  replyTo: text(260).optional(),
  to: text(260).optional(),
  timeToLiveMs: z.number().int().min(1).optional(),
  applicationProperties: z
    .record(z.string().max(128), z.union([z.string().max(4096), z.number(), z.boolean(), z.null()]))
    .optional()
    .describe('Application properties (headers on RabbitMQ). A datetime is an ISO 8601 text with its type set to datetime.'),
  applicationPropertyTypes: z
    .record(z.string().max(128), z.enum(PROPERTY_TYPES))
    .optional()
    .describe('AMQP type of a property (int, long, double…); without it, typed from its value (a whole number is an int).'),
});

type MessageArg = z.infer<typeof messageArg>;

const SEND_FIELD_OF: Record<string, string> = {
  messageId: 'messageId',
  sessionId: 'sessionId',
  subject: 'subject',
  contentType: 'contentType',
  correlationId: 'correlationId',
  replyTo: 'replyTo',
  to: 'to',
  partitionKey: 'partitionKey',
  timeToLiveMs: 'timeToLive',
};

function toSendRequest(m: MessageArg, fields: string[], product: string): Omit<SendMessageRequest, 'destination'> {
  if ((m.body === undefined) === (m.bodyBase64 === undefined)) throw new Error('Give each message body or bodyBase64 (one of them).');
  for (const [arg, field] of Object.entries(SEND_FIELD_OF)) {
    if (m[arg as keyof MessageArg] !== undefined && !fields.includes(field)) {
      throw new Error(`${arg} can’t be set on ${product}.`);
    }
  }
  const body: string | Uint8Array = m.body !== undefined ? m.body : new Uint8Array(Buffer.from(m.bodyBase64 ?? '', 'base64'));
  return {
    body,
    applicationProperties: m.applicationProperties,
    applicationPropertyTypes: m.applicationPropertyTypes as Record<string, PropertyType> | undefined,
    messageId: m.messageId,
    sessionId: m.sessionId,
    subject: m.subject,
    contentType: m.contentType,
    correlationId: m.correlationId,
    timeToLive: m.timeToLiveMs,
    replyTo: m.replyTo,
    to: m.to,
    partitionKey: m.partitionKey,
  };
}

/** What the approval shows of the first message: the body as it will leave, its properties with their type. */
function previewOf(m: Omit<SendMessageRequest, 'destination'>, count: number): NonNullable<ChangeSpec['preview']> {
  const isText = typeof m.body === 'string';
  const shown = isText ? (m.body as string).slice(0, PREVIEW_MAX) : '';
  const bytes = isText ? Buffer.byteLength(m.body as string, 'utf8') : (m.body as Uint8Array).byteLength;
  return {
    body: shown,
    bodyNote: !isText
      ? `${bytes.toLocaleString('en')} bytes, not text`
      : shown.length < (m.body as string).length
        ? `The first ${PREVIEW_MAX.toLocaleString('en')} characters of ${bytes.toLocaleString('en')} bytes`
        : undefined,
    properties: Object.entries(m.applicationProperties ?? {}).map(([name, value]) => ({
      name,
      value: value === null ? 'null' : String(value),
      type: m.applicationPropertyTypes?.[name],
    })),
    count,
  };
}

/** The entity of a message action: where its dead letters are (a Service Bus sub-queue, a RabbitMQ dead-letter queue). */
function deadLetterOf(e: Found, transfer: boolean): { deadLetter: boolean } {
  if (e.node.role === 'dead-letter') {
    if (transfer) throw new Error(`${e.label} has no transfer dead-letter queue.`);
    return { deadLetter: false };
  }
  if (e.caps.deadLetter === 'subqueue') {
    if (transfer && !e.caps.transferDeadLetter) throw new Error(`${e.label} has no transfer dead-letter queue.`);
    return { deadLetter: true };
  }
  throw new Error(`${e.label} has no dead-letter queue of its own: name the dead-letter queue itself (list_entities says which ones are).`);
}

/**
 * A message key: printable text, and the line break of an Azure Queue Storage scheduled message's
 * key (`<id>\n<popReceipt>`, as send_messages with scheduleAt answers it). No other control character.
 */
const keyText = z
  .string()
  .min(1)
  .max(600)
  .refine((s) => [...s].every((ch) => ch === '\n' || (ch >= ' ' && ch !== '\u007f')), 'Control characters are not allowed.');

const keysArg = z
  .array(keyText)
  .min(1)
  .max(KEYS_MAX)
  .describe(`The messages, by their key (peek_messages, search_messages); ${KEYS_MAX} at most.`);

/** Where moved or copied messages go, on the same connection. */
const destinationArgs = {
  toEntity: text(600).optional().describe('Where they go: an entity id from list_entities (a queue, topic, exchange or address).'),
  toQueue: text(600).optional().describe('Or a queue by its name.'),
  toTopic: text(260).optional().describe('Or a topic (a RabbitMQ exchange, an Artemis address) by its name.'),
};

interface DestinationRequest {
  toEntity?: string;
  toQueue?: string;
  toTopic?: string;
}

function destinationName(a: DestinationRequest): string {
  return a.toEntity ?? a.toQueue ?? a.toTopic ?? 'a destination';
}

/** The entity messages go to: sendable, on the same connection. */
async function destinationOf(p: BrokerProvider, a: DestinationRequest): Promise<Found> {
  if ([a.toEntity, a.toQueue, a.toTopic].filter((v) => v !== undefined).length !== 1) {
    throw new Error('Say where they go: one of toEntity, toQueue or toTopic.');
  }
  const to = await resolveAny(p, { entity: a.toEntity, queue: a.toQueue, topic: a.toTopic });
  if (!to.node.sendable) throw new Error(`Messages can’t be sent to ${to.label} (a ${to.node.kind}): name its topic, queue or exchange.`);
  return to;
}

/** Messages copied per call at most. */
const COPY_MAX = 200;
/** Messages read at most to find the ones to copy. */
const COPY_SCAN_MAX = 5_000;

/** The messages named by `keys`, read from the start in order (bodies included, never sent to the assistant). */
async function readByKeys(p: BrokerProvider, e: Found, keys: string[], deadLetter: boolean, transfer: boolean, place: string): Promise<MessageDto[]> {
  if (!e.node.browsable) throw new Error(`${e.label} holds no messages itself (a ${e.node.kind}).`);
  if (e.caps.readRefused || e.caps.browse === 'snapshot') {
    throw new Error(`${e.label} isn’t read for assistants: reading it would take its messages from its consumers. The user can copy them in Ridestack.`);
  }
  const wanted = new Set(keys);
  const found = new Map<string, MessageDto>();
  let from: string | undefined;
  let scanned = 0;
  while (scanned < COPY_SCAN_MAX && found.size < wanted.size) {
    const page = await p.peekMessages(e.id, 100, { deadLetter, transfer: transfer || undefined, from });
    for (const m of page.items) if (wanted.has(m.key)) found.set(m.key, m);
    scanned += page.items.length;
    if (!page.next || page.items.length === 0) break;
    from = page.next;
  }
  const missing = keys.filter((k) => !found.has(k));
  if (missing.length > 0) {
    throw new Error(
      `${plural(missing.length, 'message')} not found among the first ${scanned.toLocaleString('en')} of ${place}: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''}. Peek again for their keys.`,
    );
  }
  return keys.map((k) => found.get(k) as MessageDto);
}

/** Header arguments in a stable order, to compare two bindings'. */
function sortedArgs(a: Record<string, unknown> | undefined): [string, unknown][] {
  return Object.entries(a ?? {}).sort(([x], [y]) => x.localeCompare(y));
}

/** What a configuration holds, in words, for the approval. */
function configInWords(data: ConfigExport): string {
  if ('exchanges' in data) {
    return [
      plural(data.queues.length, 'queue'),
      plural(data.exchanges.length, 'exchange'),
      plural(data.bindings.length, 'binding'),
      plural(data.policies?.length ?? 0, 'policy').replace(/policys$/, 'policies'),
    ].join(', ');
  }
  const subscriptions = data.topics.flatMap((t) => t.subscriptions ?? []);
  return [
    plural(data.queues.length, 'queue'),
    plural(data.topics.length, 'topic'),
    plural(subscriptions.length, 'subscription'),
    plural(subscriptions.reduce((n, s) => n + (s.rules?.length ?? 0), 0), 'rule'),
  ].join(', ');
}

// --- Entities ---

/** Fields an assistant may set on a Service Bus entity (EntityConfig, ServiceBusEntityConfig). */
const SERVICE_BUS_FIELDS = {
  status: z.enum(['Active', 'Disabled', 'SendDisabled', 'ReceiveDisabled']).optional(),
  lockDuration: text(40).optional().describe('ISO 8601 duration, e.g. PT1M.'),
  maxDeliveryCount: z.number().int().min(1).max(2000).optional(),
  defaultMessageTimeToLive: text(40).optional().describe('ISO 8601 duration, e.g. P14D.'),
  autoDeleteOnIdle: text(40).optional(),
  deadLetteringOnMessageExpiration: z.boolean().optional(),
  deadLetteringOnFilterEvaluationExceptions: z.boolean().optional(),
  requiresSession: z.boolean().optional().describe('Fixed at creation.'),
  enablePartitioning: z.boolean().optional().describe('Fixed at creation.'),
  requiresDuplicateDetection: z.boolean().optional().describe('Fixed at creation.'),
  duplicateDetectionHistoryTimeWindow: text(40).optional(),
  maxSizeInMegabytes: z.number().int().min(1).optional(),
  supportOrdering: z.boolean().optional(),
  enableBatchedOperations: z.boolean().optional(),
  forwardTo: text(260).optional().describe('An entity name of the same namespace; "" stops forwarding.').or(z.literal('')),
  forwardDeadLetteredMessagesTo: text(260).optional().or(z.literal('')),
  userMetadata: z.string().max(1024).optional(),
  maxMessageSizeInKilobytes: z.number().int().min(256).max(102400).optional(),
  enableExpress: z.boolean().optional(),
};

const FIXED_AT_CREATION = ['requiresSession', 'enablePartitioning', 'requiresDuplicateDetection'] as const;

const settingsArg = z
  .object({
    ...SERVICE_BUS_FIELDS,
    // RabbitMQ
    queueType: z.enum(['classic', 'quorum', 'stream']).optional(),
    durable: z.boolean().optional(),
    autoDelete: z.boolean().optional(),
    deadLetterExchange: text(255).optional(),
    deadLetterRoutingKey: text(255).optional(),
    messageTtlMs: z.number().int().min(0).optional(),
    maxLength: z.number().int().min(0).optional(),
    deliveryLimit: z.number().int().min(0).optional(),
    exchangeType: text(64).optional(),
    internal: z.boolean().optional(),
    // Artemis
    address: text(255).optional(),
    routingType: z.enum(['anycast', 'multicast']).optional(),
    routingTypes: z.array(z.enum(['anycast', 'multicast'])).min(1).optional(),
    filter: text(1000).optional(),
    maxConsumers: z.number().int().min(-1).optional(),
  })
  .strict()
  .optional()
  .describe(
    'Settings, by broker. Service Bus: status, lockDuration, maxDeliveryCount, defaultMessageTimeToLive, autoDeleteOnIdle, deadLetteringOnMessageExpiration, requiresSession, requiresDuplicateDetection, duplicateDetectionHistoryTimeWindow, maxSizeInMegabytes, forwardTo, forwardDeadLetteredMessagesTo, userMetadata… RabbitMQ queue: queueType, durable, autoDelete, deadLetterExchange, deadLetterRoutingKey, messageTtlMs, maxLength, deliveryLimit; exchange: exchangeType, durable, autoDelete, internal. Artemis queue: address, routingType, durable, filter, maxConsumers; address: routingTypes. On an update, only the settings given change.',
  );

type Settings = NonNullable<z.infer<typeof settingsArg>>;

/** Keeps the fields given (undefined left out). */
function given<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** The fields of `settings` a broker's entity kind takes; any other is refused. */
function pick(settings: Settings, allowed: readonly string[], what: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(given(settings))) {
    if (!allowed.includes(k)) throw new Error(`${k} is not a setting of ${what}.`);
    out[k] = v;
  }
  return out;
}

const RABBIT_QUEUE = ['queueType', 'durable', 'autoDelete', 'deadLetterExchange', 'deadLetterRoutingKey', 'messageTtlMs', 'maxLength', 'deliveryLimit'];
const RABBIT_EXCHANGE = ['exchangeType', 'durable', 'autoDelete', 'internal'];
const ARTEMIS_QUEUE = ['address', 'routingType', 'durable', 'filter', 'maxConsumers'];
const ARTEMIS_ADDRESS = ['routingTypes'];

/** A new entity's configuration, in its broker's shape. */
function newConfig(broker: BrokerKind, kind: EntityKind, name: string, topic: string | undefined, settings: Settings): EntityConfig {
  switch (broker) {
    case 'servicebus': {
      if (kind !== 'queue' && kind !== 'topic' && kind !== 'subscription') throw new Error('Service Bus has queues, topics and subscriptions.');
      if (kind === 'subscription' && !topic) throw new Error('A subscription needs its topic.');
      const fields = pick(settings, Object.keys(SERVICE_BUS_FIELDS), 'a Service Bus entity');
      return { kind, name, ...(kind === 'subscription' ? { topicName: topic } : {}), ...fields };
    }
    case 'rabbitmq':
      if (kind === 'queue') {
        const f = pick(settings, RABBIT_QUEUE, 'a RabbitMQ queue');
        return { broker, kind, name, queueType: 'classic', durable: true, ...f } as EntityConfig;
      }
      if (kind === 'exchange') {
        const f = pick(settings, RABBIT_EXCHANGE, 'a RabbitMQ exchange');
        return { broker, kind, name, exchangeType: 'direct', durable: true, ...f } as EntityConfig;
      }
      throw new Error('RabbitMQ has queues and exchanges.');
    case 'activemq':
      if (kind !== 'queue' && kind !== 'topic') throw new Error('ActiveMQ has queues and topics.');
      pick(settings, [], 'an ActiveMQ destination');
      return { broker, kind, name };
    case 'artemis':
      if (kind === 'queue') {
        const f = pick(settings, ARTEMIS_QUEUE, 'an Artemis queue');
        if (!f.address) throw new Error('An Artemis queue needs its address (settings.address).');
        return { broker, kind, name, routingType: 'anycast', durable: true, ...f } as EntityConfig;
      }
      if (kind === 'address') {
        const f = pick(settings, ARTEMIS_ADDRESS, 'an Artemis address');
        return { broker, kind, name, routingTypes: ['anycast'], ...f } as EntityConfig;
      }
      throw new Error('Artemis has addresses and queues.');
    case 'queuestorage':
    case 'storage':
      if (kind !== 'queue') throw new Error('Azure Queue Storage has queues only.');
      pick(settings, [], 'an Azure Queue Storage queue');
      // A storage account's queues are Queue Storage's.
      return { broker: 'queuestorage', kind, name };
    case 'sqlserver':
    case 'postgres':
      throw new Error('Assistants don’t reach SQL Server or PostgreSQL connections yet.');
    case 'graphql':
      throw new Error('A GraphQL API has no queues or topics: propose_operation puts an operation at its counter, for the user to run.');
  }
}

/** A setting's value in words, for the approval. */
function shown(v: unknown): string {
  if (v === undefined) return '(default)';
  if (v === '') return '(none)';
  return Array.isArray(v) ? v.join(', ') : String(v);
}

// --- Rules and bindings ---

const ruleArg = z.object({
  name: text(50),
  filter: z.union([
    z.object({
      type: z.literal('sql'),
      sqlExpression: z.string().min(1).max(1024),
      sqlParameters: z.record(z.string().max(64), z.union([z.string(), z.number(), z.boolean()])).optional(),
    }),
    z.object({
      type: z.literal('correlation'),
      correlationId: z.string().max(128).optional(),
      messageId: z.string().max(128).optional(),
      to: z.string().max(260).optional(),
      replyTo: z.string().max(260).optional(),
      subject: z.string().max(260).optional(),
      sessionId: z.string().max(128).optional(),
      replyToSessionId: z.string().max(128).optional(),
      contentType: z.string().max(128).optional(),
      applicationProperties: z.record(z.string().max(128), z.union([z.string(), z.number(), z.boolean()])).optional(),
    }),
  ]),
  action: z.string().max(1024).optional().describe('SQL action, e.g. SET priority = \'high\'.'),
  actionParameters: z.record(z.string().max(64), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

function filterInWords(f: RuleFilter): string {
  if (f.type === 'sql') return `SQL: ${f.sqlExpression}`;
  const parts = Object.entries(given({ ...f, type: undefined, applicationProperties: undefined }))
    .map(([k, v]) => `${k} = ${String(v)}`)
    .concat(Object.entries(f.applicationProperties ?? {}).map(([k, v]) => `${k} = ${String(v)}`));
  return parts.length ? `Correlation: ${parts.join(', ')}` : 'Correlation: every message';
}

// --- The tools ---

export function registerWriteTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'send_messages',
    {
      title: 'Send messages',
      description: `Sends messages to a queue, topic, exchange or address: bodies exactly as given, application properties with their AMQP type. At most ${SEND_MAX} per call. With scheduleAt (where the broker can: Service Bus, Artemis, Azure Queue Storage, ActiveMQ with its scheduler on), they are enqueued at that time instead, and the answer gives their keys for cancel_scheduled_messages. Only where list_connections gives access "change". ${APPROVAL}`,
      inputSchema: {
        connection: connectionArg,
        entity: entityArgs.entity,
        queue: entityArgs.queue,
        topic: text(260).optional().describe('Or a topic (an exchange, an address) by its name.'),
        messages: z.array(messageArg).min(1).max(SEND_MAX),
        routingType: z.enum(['anycast', 'multicast']).optional().describe('Artemis, an address with both: a copy to each multicast queue, or one anycast queue.'),
        scheduleAt: text(40).optional().describe('Enqueue them at this time (ISO 8601, UTC), in the future, instead of now, where the broker can schedule.'),
      },
      annotations: CHANGE,
    },
    (args, extra) => {
      const n = args.messages.length;
      const summary = (): string => `${args.scheduleAt ? 'Schedule' : 'Send'} ${plural(n, 'message')} · ${requestedName(args)}`;
      return change(ctx, extra, 'send_messages', args.connection, summary, 'send', async (p) => {
        const e = await resolveAny(p, args);
        if (!e.node.sendable) throw new Error(`Messages can’t be sent to ${e.label} (a ${e.node.kind}): send to its topic, queue or exchange.`);
        const at = parseTime(args.scheduleAt, 'scheduleAt');
        if (at !== undefined) {
          if (!p.info().capabilities.schedule || !p.scheduleMessage) throw new Error(`${PRODUCT[p.kind]} can’t schedule a message.`);
          if (at <= Date.now()) throw new Error('scheduleAt is in the past: give a time to come, or leave it out to send now.');
        }
        const when = at !== undefined ? new Date(at) : undefined;
        const fields: string[] = p.info().capabilities.sendFields;
        const messages = args.messages.map((m) => ({
          ...toSendRequest(m, fields, PRODUCT[p.kind]),
          ...(args.routingType ? { routingType: args.routingType } : {}),
        }));
        const first = messages[0];
        return {
          kind: when ? 'schedule' : 'send',
          title: `${wants(ctx)} ${when ? 'schedule' : 'send'} ${plural(n, 'message')}`,
          entity: e.label,
          facts: [
            { label: 'To', value: `${e.label} (${e.node.kind})` },
            ...(when ? [{ label: 'Enqueued at', value: `${when.toISOString().replace('T', ' ').slice(0, 19)} UTC` }] : []),
            { label: 'Messages', value: n === 1 ? '1 message' : `${n} messages; the first one below` },
            ...(first.subject ? [{ label: p.kind === 'rabbitmq' ? 'Routing key' : 'Subject', value: first.subject }] : []),
            ...(first.sessionId ? [{ label: 'Session', value: first.sessionId }] : []),
            ...(first.contentType ? [{ label: 'Content type', value: first.contentType }] : []),
          ],
          preview: previewOf(first, n),
          // "Allow sends until Ridestack closes" covers sending now only.
          standing: when ? undefined : { key: e.id, label: e.label },
          run: async (provider) => {
            if (when) {
              if (!provider.scheduleMessage) throw new Error(`${PRODUCT[provider.kind]} can’t schedule a message.`);
              // A Service Bus sequence number, an Artemis message id, a Queue Storage id and pop receipt.
              const keys: string[] = [];
              for (const m of messages) keys.push(await provider.scheduleMessage({ destination: e.id, ...m }, when));
              return {
                outcome: `${plural(keys.length, 'message')} scheduled on ${e.label} for ${when.toISOString()}`,
                data: { scheduled: keys.length, keys, at: when.toISOString(), note: 'cancel_scheduled_messages takes these keys.' },
              };
            }
            if (messages.length === 1) {
              await provider.sendMessage({ destination: e.id, ...messages[0] });
              return { outcome: `1 message sent to ${e.label}`, data: { sent: 1 } };
            }
            const result = await provider.sendMessages(e.id, messages);
            if (result.error) throw new Error(`${result.sent} of ${n} sent, then: ${result.error}`);
            return { outcome: `${plural(result.sent, 'message')} sent to ${e.label}`, data: { sent: result.sent } };
          },
        };
      });
    },
  );

  const messageAction = (
    tool: 'resubmit_messages' | 'dead_letter_messages' | 'delete_messages',
    action: Extract<MessageAction, 'resubmit' | 'deadLetter' | 'delete'>,
    title: string,
    description: string,
  ): void => {
    server.registerTool(
      tool,
      {
        title,
        description: `${description} ${APPROVAL}`,
        inputSchema: {
          ...entityArgs,
          messages: keysArg,
          ...(action === 'delete' ? { deadLetter: z.boolean().optional().describe('From the dead-letter queue (default false: active messages).') } : {}),
          ...(action !== 'deadLetter'
            ? { transferDeadLetter: z.boolean().optional().describe('Service Bus: from the transfer dead-letter queue.') }
            : {}),
          ...(action === 'resubmit'
            ? {
                newMessageIds: z.boolean().optional().describe('Service Bus: give each copy a new message id (the old one kept as OriginalMessageId).'),
                changes: changesArg,
              }
            : {}),
        },
        annotations: action === 'delete' ? DESTRUCTIVE : { ...DESTRUCTIVE, destructiveHint: false },
      },
      (args, extra) => {
        const a = args as typeof args & {
          deadLetter?: boolean;
          transferDeadLetter?: boolean;
          newMessageIds?: boolean;
          changes?: z.infer<typeof changesArg>;
        };
        const transfer = !!a.transferDeadLetter;
        const fromDeadLetter = action === 'resubmit' || (action === 'delete' && (!!a.deadLetter || transfer));
        const verb = action === 'resubmit' ? 'Resubmit' : action === 'deadLetter' ? 'Move to dead-letter' : 'Delete';
        const summary = (): string => `${verb} ${plural(a.messages.length, 'message')} · ${requestedName(a, fromDeadLetter)}`;
        return change(ctx, extra, tool, a.connection, summary, 'change', async (p) => {
          const e = await resolve(p, a);
          if (!e.caps.actions[action]) throw new Error(`${PRODUCT[p.kind]} can’t ${verb.toLowerCase()} messages of ${e.label}.`);
          const dl = fromDeadLetter ? deadLetterOf(e, transfer) : { deadLetter: false };
          if (a.newMessageIds && !e.caps.resubmitEdits) throw new Error(`${PRODUCT[p.kind]} resubmits dead letters as they are.`);
          const changes = editsOf(a.changes);
          if (changes.edits.length > 0 && !e.caps.resubmitEdits) throw new Error(`${PRODUCT[p.kind]} resubmits dead letters as they are.`);
          const keys = [...new Set(a.messages)];
          // Picked from the front (the first dead letters…): nothing else is locked and released.
          const note = (dl.deadLetter ? ORDERED_DEAD_LETTER_NOTE[p.kind] : undefined) ?? ORDERED_NOTE[p.kind];
          const ahead = note ? await picksAhead(p, e, keys, dl, transfer) : undefined;
          const place = where(e, dl.deadLetter, transfer);
          const outcomeVerb = action === 'resubmit' ? 'resubmitted' : action === 'deadLetter' ? 'moved to the dead-letter queue' : 'deleted';
          return {
            kind: action,
            title: `${wants(ctx)} ${verb.toLowerCase()} ${plural(keys.length, 'message')}`,
            entity: e.label,
            destructive: true,
            facts: [
              {
                label: 'Action',
                value:
                  action === 'resubmit'
                    ? `Resubmit from the dead-letter queue to ${e.node.role === 'dead-letter' ? 'where each came from' : e.label}`
                    : action === 'deadLetter'
                      ? 'Move to the dead-letter queue'
                      : 'Delete, for good',
              },
              { label: 'Entity', value: place },
              { label: 'Messages', value: `${keysInWords(p, keys)}, picked by the assistant` },
              ...(a.newMessageIds ? [{ label: 'Message ids', value: 'A new one for each copy' }] : []),
              ...(changes.shown.length > 0 ? [{ label: 'Changes', value: changes.shown.join(' · ') }] : []),
            ],
            items: keys,
            warning: aheadWarning(note, ahead, keys.length),
            run: async (provider, op) => {
              const result = await provider.runMessageAction(
                {
                  target: e.id,
                  deadLetter: dl.deadLetter,
                  transfer: transfer || undefined,
                  action,
                  items: keys.map((key) => ({ key })),
                  ...(a.newMessageIds || changes.edits.length > 0
                    ? { resubmit: { ...(a.newMessageIds ? { newMessageIds: true } : {}), ...(changes.edits.length > 0 ? { edits: changes.edits } : {}) } }
                    : {}),
                },
                op,
              );
              const done = `${result.done.toLocaleString('en')} of ${plural(result.requested, 'message')} ${outcomeVerb}`;
              return {
                outcome: result.incomplete ? `${done}; stopped before the end, run it again to go on` : done,
                data: { done: result.done, requested: result.requested, ...(result.incomplete ? { incomplete: true } : {}) },
              };
            },
          };
        });
      },
    );
  };

  messageAction(
    'resubmit_messages',
    'resubmit',
    'Resubmit dead-letters',
    'Sends dead-lettered messages back to their entity (Service Bus: the queue or subscription; RabbitMQ: where each came from; Azure Queue Storage: the queue whose Azure Functions dead letters they are) and takes them out of the dead-letter queue. Name a queue or subscription (its dead-letter queue is meant) or a RabbitMQ dead-letter queue. `changes` fixes fields of their JSON bodies on the way.',
  );
  messageAction(
    'dead_letter_messages',
    'deadLetter',
    'Move messages to dead-letter',
    'Moves active messages of a queue or subscription to its dead-letter queue.',
  );
  messageAction(
    'delete_messages',
    'delete',
    'Delete messages',
    'Deletes messages of a queue or subscription (or of its dead-letter queue): they can’t be brought back.',
  );

  server.registerTool(
    'purge',
    {
      title: 'Purge',
      description: `Deletes every message of a queue or subscription, or of its dead-letter queue, or only those enqueued in a time range. They can’t be brought back. ${APPROVAL}`,
      inputSchema: {
        ...entityArgs,
        deadLetter: z.boolean().optional().describe('Purge the dead-letter queue (default false).'),
        transferDeadLetter: z.boolean().optional().describe('Service Bus: purge the transfer dead-letter queue.'),
        ...rangeArgs,
      },
      annotations: { ...DESTRUCTIVE, idempotentHint: true },
    },
    (args, extra) => {
      const transfer = !!args.transferDeadLetter;
      const deadLetter = !!args.deadLetter || transfer;
      const summary = (): string => `Purge · ${requestedName(args, deadLetter)}`;
      return change(ctx, extra, 'purge', args.connection, summary, 'purge', async (p) => {
        const e = await resolve(p, args);
        if (!e.node.browsable) throw new Error(`${e.label} holds no messages itself (a ${e.node.kind}).`);
        const after = parseTime(args.enqueuedAfter, 'enqueuedAfter');
        const before = parseTime(args.enqueuedBefore, 'enqueuedBefore');
        const byDate = after !== undefined || before !== undefined;
        if (byDate ? !e.caps.purge.byDate : !e.caps.purge.full) {
          throw new Error(`${PRODUCT[p.kind]} can’t purge ${e.label}${byDate ? ' by date' : ''}.`);
        }
        const dl = deadLetter ? deadLetterOf(e, transfer) : { deadLetter: false };
        const range: DateRange | undefined = byDate
          ? { from: after !== undefined ? new Date(after).toISOString() : undefined, to: before !== undefined ? new Date(before).toISOString() : undefined }
          : undefined;
        const counts = e.node.counts;
        const count = dl.deadLetter ? (transfer ? counts?.transferDeadLetter : counts?.deadLetter) : counts?.active;
        const place = where(e, dl.deadLetter, transfer);
        return {
          kind: 'purge',
          title: `${wants(ctx)} purge ${place}`,
          entity: e.label,
          destructive: true,
          facts: [
            { label: 'Entity', value: place },
            {
              label: 'Messages',
              value: byDate
                ? `Enqueued ${range?.from ? `from ${range.from}` : ''}${range?.from && range?.to ? ' ' : ''}${range?.to ? `to ${range.to}` : ''}, set by the assistant`
                : count !== undefined
                  ? `All of them: ${count.toLocaleString('en')} at the last count`
                  : 'All of them',
            },
          ],
          warning: byDate ? DATE_PURGE_NOTE[p.kind] : undefined,
          run: async (provider, op) => {
            const result = await provider.purge(e.id, dl.deadLetter, range, op, transfer || undefined);
            const done = `${plural(result.deleted, 'message')} deleted from ${place}`;
            return {
              outcome: result.incomplete || result.leftover ? `${done}; some are left, run it again to go on` : done,
              data: { deleted: result.deleted, ...(result.incomplete || result.leftover ? { messagesLeft: true } : {}) },
            };
          },
        };
      });
    },
  );

  server.registerTool(
    'save_entity',
    {
      title: 'Create or edit an entity',
      description: `Creates a queue, topic, subscription, exchange or address, or changes the settings of one (only the settings given change). Never deletes one. ${APPROVAL}`,
      inputSchema: {
        connection: connectionArg,
        mode: z.enum(['create', 'update']),
        kind: z.enum(['queue', 'topic', 'subscription', 'exchange', 'address']),
        name: text(260),
        topic: text(260).optional().describe('A subscription’s topic (Service Bus).'),
        settings: settingsArg,
        rule: ruleArg.optional().describe('A new Service Bus subscription: the rule it starts with, instead of every message.'),
      },
      annotations: CHANGE,
    },
    (args, extra) => {
      const named = args.kind === 'subscription' && args.topic ? `${args.topic} › ${args.name}` : args.name;
      const summary = (): string => `${args.mode === 'create' ? 'Create' : 'Edit'} the ${args.kind} ${named}`;
      return change(ctx, extra, 'save_entity', args.connection, summary, 'manage', async (p) => {
        const caps = p.info().capabilities;
        const kind = args.kind as EntityKind;
        const settings: Settings = args.settings ?? {};
        if (args.mode === 'create') {
          if (!caps.manage.create.includes(kind)) throw new Error(`Ridestack can’t create a ${kind} on ${PRODUCT[p.kind]}.`);
          const config = newConfig(p.kind, kind, args.name, args.topic, settings);
          if (args.rule) {
            if (p.kind !== 'servicebus' || kind !== 'subscription') throw new Error('A rule goes with a new Service Bus subscription only.');
            (config as { rule?: RuleInfo }).rule = args.rule as RuleInfo;
          }
          const set = Object.entries(given(settings));
          return {
            kind: 'saveEntity',
            title: `${wants(ctx)} create the ${kind} ${named}`,
            entity: named,
            facts: [
              { label: 'Create', value: `${kind} ${named}` },
              ...set.map(([k, v]) => ({ label: k, value: shown(v) })),
              ...(args.rule ? [{ label: 'Rule', value: `${args.rule.name} · ${filterInWords(args.rule.filter as RuleFilter)}` }] : []),
              ...(set.length === 0 ? [{ label: 'Settings', value: `${PRODUCT[p.kind]}’s defaults` }] : []),
            ],
            run: async (provider) => {
              const node = await provider.createEntity(config);
              return { outcome: `${kind} ${named} created`, data: { id: node.id, name: node.name } };
            },
          };
        }
        if (!caps.manage.edit.includes(kind)) throw new Error(`Ridestack can’t change a ${kind} on ${PRODUCT[p.kind]}.`);
        if (args.rule) throw new Error('Rules are changed with save_rule.');
        const e = await resolve(p, kind === 'subscription' ? { topic: args.topic, subscription: args.name } : kind === 'topic' ? { topic: args.name } : kind === 'queue' ? { queue: args.name } : { entity: p.resolveEntity(kind, args.name) });
        const currentConfig = await p.getEntityConfig(e.id);
        const changes = given(settings) as Record<string, unknown>;
        if (Object.keys(changes).length === 0) throw new Error('Give the settings to change.');
        const before = currentConfig as unknown as Record<string, unknown>;
        for (const fixed of FIXED_AT_CREATION) {
          if (fixed in changes && changes[fixed] !== before[fixed]) throw new Error(`${fixed} is fixed at creation: it can’t be changed.`);
        }
        const allowedKeys = p.kind === 'servicebus' ? Object.keys(SERVICE_BUS_FIELDS) : Object.keys(before);
        pick(settings, allowedKeys, `this ${kind}`);
        const next = { ...before, ...changes } as unknown as EntityConfig;
        return {
          kind: 'saveEntity',
          title: `${wants(ctx)} change the ${kind} ${named}`,
          entity: named,
          facts: [
            { label: 'Change', value: `${kind} ${named}` },
            ...Object.entries(changes).map(([k, v]) => ({ label: k, value: `${shown(before[k])} → ${shown(v)}` })),
          ],
          run: async (provider) => {
            await provider.updateEntity(next);
            return { outcome: `${kind} ${named} changed`, data: { changed: Object.keys(changes) } };
          },
        };
      });
    },
  );

  server.registerTool(
    'save_rule',
    {
      title: 'Create or edit a subscription rule',
      description: `Adds a rule to a Service Bus subscription, or replaces the filter and action of the rule with that name. Never deletes one. ${APPROVAL}`,
      inputSchema: {
        connection: connectionArg,
        mode: z.enum(['create', 'update']),
        topic: text(260),
        subscription: text(260),
        rule: ruleArg,
      },
      annotations: CHANGE,
    },
    (args, extra) => {
      const summary = (): string => `${args.mode === 'create' ? 'Add' : 'Edit'} the rule ${args.rule.name} · ${args.topic} › ${args.subscription}`;
      return change(ctx, extra, 'save_rule', args.connection, summary, 'manage', async (p) => {
        const e = await resolve(p, { topic: args.topic, subscription: args.subscription });
        if (e.caps.routing?.tab !== 'rules') throw new Error(`${PRODUCT[p.kind]} has no subscription rules.`);
        const rules = await p.listRules(e.id);
        const existing = rules.find((r) => r.name === args.rule.name);
        if (args.mode === 'create' && existing) throw new Error(`${e.label} already has a rule ${args.rule.name}: use mode update.`);
        if (args.mode === 'update' && !existing) throw new Error(`${e.label} has no rule ${args.rule.name}.`);
        const rule = args.rule as RuleInfo;
        return {
          kind: 'saveRule',
          title: `${wants(ctx)} ${args.mode === 'create' ? 'add' : 'change'} the rule ${rule.name}`,
          entity: e.label,
          facts: [
            { label: 'Subscription', value: e.label },
            { label: 'Rule', value: rule.name },
            ...(existing ? [{ label: 'Filter now', value: filterInWords(existing.filter) }] : []),
            { label: existing ? 'New filter' : 'Filter', value: filterInWords(rule.filter) },
            ...(rule.action ? [{ label: 'Action', value: rule.action }] : []),
          ],
          run: async (provider) => {
            if (args.mode === 'create') await provider.createRule(e.id, rule);
            else await provider.updateRule(e.id, rule);
            return { outcome: `Rule ${rule.name} ${args.mode === 'create' ? 'added to' : 'changed on'} ${e.label}` };
          },
        };
      });
    },
  );

  // Bindings are RabbitMQ's: a build without it has no such tool.
  if (FEATURE_OTHER_BROKERS) server.registerTool(
    'create_binding',
    {
      title: 'Bind a queue or exchange',
      description: `RabbitMQ: binds a queue or an exchange to an exchange, so messages published there with a matching routing key reach it. Never deletes a binding. ${APPROVAL}`,
      inputSchema: {
        connection: connectionArg,
        exchange: text(255).describe('The exchange messages are published to.'),
        destination: text(255),
        destinationType: z.enum(['queue', 'exchange']),
        routingKey: z.string().max(255).optional(),
        arguments: z.record(z.string().max(128), z.union([z.string(), z.number(), z.boolean()])).optional().describe('Header arguments (headers exchanges).'),
      },
      annotations: CHANGE,
    },
    (args, extra) => {
      const summary = (): string => `Bind ${args.destination} to ${args.exchange}`;
      return change(ctx, extra, 'create_binding', args.connection, summary, 'manage', async (p) => {
        if (p.info().capabilities.routing?.tab !== 'bindings') throw new Error(`${PRODUCT[p.kind]} has no bindings.`);
        const key = args.routingKey ?? '';
        return {
          kind: 'createBinding',
          title: `${wants(ctx)} bind ${args.destination} to ${args.exchange}`,
          entity: args.destination,
          facts: [
            { label: 'Exchange', value: args.exchange },
            { label: args.destinationType === 'queue' ? 'Queue' : 'Exchange', value: args.destination },
            { label: 'Routing key', value: key === '' ? '(empty)' : key },
            ...Object.entries(args.arguments ?? {}).map(([k, v]) => ({ label: k, value: String(v) })),
          ],
          run: async (provider) => {
            await provider.createBinding({
              source: args.exchange,
              destination: args.destination,
              destinationType: args.destinationType,
              routingKey: key,
              arguments: args.arguments,
            });
            return { outcome: `${args.destination} bound to ${args.exchange}` };
          },
        };
      });
    },
  );

  server.registerTool(
    'move_messages',
    {
      title: 'Move messages',
      description: `Moves active messages of a queue or subscription to another queue or topic of the same connection: each one is sent there, then taken out of where it was. Dead letters are resubmitted (resubmit_messages), not moved. \`changes\` fixes fields of their JSON bodies on the way (Service Bus). ${APPROVAL}`,
      inputSchema: {
        ...entityArgs,
        messages: keysArg,
        ...destinationArgs,
        newMessageIds: z.boolean().optional().describe('Service Bus: give each copy a new message id (the old one kept as OriginalMessageId).'),
        changes: changesArg,
      },
      annotations: DESTRUCTIVE,
    },
    (args, extra) => {
      const summary = (): string => `Move ${plural(args.messages.length, 'message')} · ${requestedName(args)} → ${destinationName(args)}`;
      return change(ctx, extra, 'move_messages', args.connection, summary, 'change', async (p) => {
        const e = await resolve(p, args);
        if (!e.caps.actions.move) throw new Error(`${PRODUCT[p.kind]} can’t move messages of ${e.label}.`);
        if (e.node.role === 'dead-letter') throw new Error(`${e.label} is a dead-letter queue: resubmit its messages instead.`);
        const to = await destinationOf(p, args);
        if (to.id === e.id) throw new Error('The messages are already there: name another destination.');
        const changes = editsOf(args.changes);
        if ((args.newMessageIds || changes.edits.length > 0) && !e.caps.resubmitEdits) {
          throw new Error(`${PRODUCT[p.kind]} moves messages as they are.`);
        }
        const keys = [...new Set(args.messages)];
        const note = ORDERED_NOTE[p.kind];
        const ahead = note ? await picksAhead(p, e, keys, { deadLetter: false }, false) : undefined;
        return {
          kind: 'move',
          title: `${wants(ctx)} move ${plural(keys.length, 'message')} to ${to.label}`,
          entity: e.label,
          destructive: true,
          facts: [
            { label: 'From', value: e.label },
            { label: 'To', value: `${to.label} (${to.node.kind})` },
            { label: 'Messages', value: `${keysInWords(p, keys)}, picked by the assistant` },
            { label: 'Originals', value: 'Taken out once their copy is sent' },
            ...(args.newMessageIds ? [{ label: 'Message ids', value: 'A new one for each copy' }] : []),
            ...(changes.shown.length > 0 ? [{ label: 'Changes', value: changes.shown.join(' · ') }] : []),
          ],
          items: keys,
          warning: aheadWarning(note, ahead, keys.length),
          run: async (provider, op) => {
            const result = await provider.runMessageAction(
              {
                target: e.id,
                deadLetter: false,
                action: 'move',
                destination: to.id,
                items: keys.map((key) => ({ key })),
                ...(args.newMessageIds || changes.edits.length > 0
                  ? { resubmit: { ...(args.newMessageIds ? { newMessageIds: true } : {}), ...(changes.edits.length > 0 ? { edits: changes.edits } : {}) } }
                  : {}),
              },
              op,
            );
            const done = `${result.done.toLocaleString('en')} of ${plural(result.requested, 'message')} moved to ${to.label}`;
            return {
              outcome: result.incomplete ? `${done}; stopped before the end, run it again to go on` : done,
              data: { done: result.done, requested: result.requested, ...(result.incomplete ? { incomplete: true } : {}) },
            };
          },
        };
      });
    },
  );

  server.registerTool(
    'copy_messages',
    {
      title: 'Copy messages',
      description: `Sends copies of messages read in a queue or subscription (or its dead-letter queue) to a queue or topic of the same connection, as the window’s Resend… does: the originals stay where they are. Each copy keeps its body byte for byte, its properties (without the dead-letter reason) and its system fields; \`changes\` fixes fields of the JSON bodies. The messages are read by Ridestack, never passed through you. ${APPROVAL}`,
      inputSchema: {
        ...entityArgs,
        messages: keysArg,
        deadLetter: z.boolean().optional().describe('From the dead-letter queue (default false: active messages).'),
        transferDeadLetter: z.boolean().optional().describe('Service Bus: from the transfer dead-letter queue.'),
        ...destinationArgs,
        newMessageIds: z.boolean().optional().describe('Give each copy a new message id (default: the original’s, where the broker keeps one).'),
        changes: changesArg,
      },
      annotations: CHANGE,
    },
    (args, extra) => {
      const transfer = !!args.transferDeadLetter;
      const fromDeadLetter = !!args.deadLetter || transfer;
      const summary = (): string =>
        `Copy ${plural(args.messages.length, 'message')} · ${requestedName(args, fromDeadLetter)} → ${destinationName(args)}`;
      return change(ctx, extra, 'copy_messages', args.connection, summary, 'send', async (p) => {
        const e = await resolve(p, args);
        const dl = fromDeadLetter ? deadLetterOf(e, transfer) : { deadLetter: false };
        const to = await destinationOf(p, args);
        if (!to.node.sendable) throw new Error(`Messages can’t be sent to ${to.label} (a ${to.node.kind}): send to its topic, queue or exchange.`);
        const keys = [...new Set(args.messages)];
        if (keys.length > COPY_MAX) throw new Error(`${COPY_MAX} messages at most per call.`);
        const place = where(e, dl.deadLetter, transfer);
        const rows = await readByKeys(p, e, keys, dl.deadLetter, transfer, place);
        const changes = editsOf(args.changes);
        const sendFields = p.info().capabilities.sendFields;
        const copies = rows.map((row, i) =>
          copyRequest(row, { fromDeadLetter: dl.deadLetter || e.node.role === 'dead-letter', newIds: !!args.newMessageIds, sendFields }, changes.edits, i + 1),
        );
        return {
          kind: 'copy',
          title: `${wants(ctx)} copy ${plural(keys.length, 'message')} to ${to.label}`,
          entity: to.label,
          facts: [
            { label: 'From', value: place },
            { label: 'To', value: `${to.label} (${to.node.kind})` },
            { label: 'Messages', value: `${keysInWords(p, keys)}, picked by the assistant` },
            { label: 'Originals', value: 'Stay where they are' },
            ...(args.newMessageIds ? [{ label: 'Message ids', value: 'A new one for each copy' }] : []),
            ...(changes.shown.length > 0 ? [{ label: 'Changes', value: changes.shown.join(' · ') }] : []),
          ],
          preview: previewOf(copies[0], copies.length),
          run: async (provider) => {
            const result = await provider.sendMessages(to.id, copies);
            if (result.error) throw new Error(`${result.sent} of ${copies.length} copies sent, then: ${result.error}`);
            return { outcome: `${result.sent.toLocaleString('en')} ${result.sent === 1 ? 'copy' : 'copies'} sent to ${to.label}`, data: { sent: result.sent } };
          },
        };
      });
    },
  );

  server.registerTool(
    'cancel_scheduled_messages',
    {
      title: 'Cancel scheduled messages',
      description: `Cancels messages scheduled on a queue or topic, by their key (as send_messages with scheduleAt answered, or as peek_messages gives it for a scheduled message), where the broker can take one back: Service Bus, Artemis, Azure Queue Storage. They are never enqueued. ${APPROVAL}`,
      inputSchema: {
        connection: connectionArg,
        entity: entityArgs.entity,
        queue: entityArgs.queue,
        topic: text(260).optional().describe('Or a topic by its name.'),
        messages: keysArg,
      },
      annotations: DESTRUCTIVE,
    },
    (args, extra) => {
      const summary = (): string => `Cancel ${plural(args.messages.length, 'scheduled message')} · ${requestedName(args)}`;
      return change(ctx, extra, 'cancel_scheduled_messages', args.connection, summary, 'change', async (p) => {
        const e = await resolve(p, args);
        if (e.node.kind === 'subscription') throw new Error(`Scheduled messages wait on the topic: name ${e.node.parent?.name ?? 'the topic'}.`);
        if (!e.caps.actions.cancelScheduled) throw new Error(`${PRODUCT[p.kind]} has no scheduled messages to cancel on ${e.label}.`);
        const keys = [...new Set(args.messages)];
        return {
          kind: 'cancelScheduled',
          title: `${wants(ctx)} cancel ${plural(keys.length, 'scheduled message')}`,
          entity: e.label,
          destructive: true,
          facts: [
            { label: 'Entity', value: e.label },
            { label: 'Messages', value: `${keysInWords(p, keys)}, picked by the assistant` },
            { label: 'Action', value: 'Cancelled: never enqueued' },
          ],
          items: keys,
          run: async (provider, op) => {
            const result = await provider.runMessageAction(
              { target: e.id, deadLetter: false, action: 'cancelScheduled', items: keys.map((key) => ({ key, state: 'scheduled' as const })) },
              op,
            );
            return {
              outcome: `${result.done.toLocaleString('en')} of ${plural(result.requested, 'scheduled message')} cancelled on ${e.label}`,
              data: { done: result.done, requested: result.requested },
            };
          },
        };
      });
    },
  );

  server.registerTool(
    'delete_rule',
    {
      title: 'Delete a subscription rule',
      description: `Deletes a rule of a Service Bus subscription. A subscription left without rules receives no message. ${APPROVAL}`,
      inputSchema: {
        connection: connectionArg,
        topic: text(260),
        subscription: text(260),
        rule: text(50).describe('The rule’s name (get_entity lists them).'),
      },
      annotations: DESTRUCTIVE,
    },
    (args, extra) => {
      const summary = (): string => `Delete the rule ${args.rule} · ${args.topic} › ${args.subscription}`;
      return change(ctx, extra, 'delete_rule', args.connection, summary, 'manage', async (p) => {
        const e = await resolve(p, { topic: args.topic, subscription: args.subscription });
        if (e.caps.routing?.tab !== 'rules') throw new Error(`${PRODUCT[p.kind]} has no subscription rules.`);
        const rules = await p.listRules(e.id);
        const existing = rules.find((r) => r.name === args.rule);
        if (!existing) throw new Error(`${e.label} has no rule ${args.rule}.`);
        return {
          kind: 'deleteRule',
          title: `${wants(ctx)} delete the rule ${existing.name}`,
          entity: e.label,
          destructive: true,
          facts: [
            { label: 'Subscription', value: e.label },
            { label: 'Rule', value: existing.name },
            { label: 'Filter', value: filterInWords(existing.filter) },
            ...(existing.action ? [{ label: 'Action', value: existing.action }] : []),
          ],
          warning: rules.length === 1 ? 'It is the subscription’s only rule: without one, it receives no message.' : undefined,
          run: async (provider) => {
            await provider.deleteRule(e.id, existing.name);
            return { outcome: `Rule ${existing.name} deleted from ${e.label}` };
          },
        };
      });
    },
  );

  // Bindings are RabbitMQ's: a build without it has no such tool.
  if (FEATURE_OTHER_BROKERS) server.registerTool(
    'delete_binding',
    {
      title: 'Delete a binding',
      description: `RabbitMQ: deletes a binding of an exchange (get_entity lists them): messages published there with that routing key no longer reach the queue or exchange. ${APPROVAL}`,
      inputSchema: {
        connection: connectionArg,
        exchange: text(255).describe('The exchange messages are published to.'),
        destination: text(255),
        destinationType: z.enum(['queue', 'exchange']),
        routingKey: z.string().max(255).optional(),
        arguments: z
          .record(z.string().max(128), z.union([z.string(), z.number(), z.boolean()]))
          .optional()
          .describe('Its header arguments, when two bindings differ only by them.'),
      },
      annotations: DESTRUCTIVE,
    },
    (args, extra) => {
      const key = args.routingKey ?? '';
      const summary = (): string => `Unbind ${args.destination} from ${args.exchange}`;
      return change(ctx, extra, 'delete_binding', args.connection, summary, 'manage', async (p) => {
        if (p.info().capabilities.routing?.tab !== 'bindings') throw new Error(`${PRODUCT[p.kind]} has no bindings.`);
        let exchange: EntityId;
        try {
          exchange = p.resolveEntity('exchange', args.exchange);
        } catch {
          throw new Error(`No exchange "${args.exchange}" here. Call list_entities for the names.`);
        }
        const sameArguments = (b: BindingInfo): boolean =>
          args.arguments === undefined || JSON.stringify(sortedArgs(b.arguments)) === JSON.stringify(sortedArgs(args.arguments));
        const matches = (await p.listBindings(exchange)).filter(
          (b) =>
            b.source === args.exchange &&
            b.destination === args.destination &&
            b.destinationType === args.destinationType &&
            b.routingKey === key &&
            sameArguments(b),
        );
        if (matches.length === 0) throw new Error(`No such binding of ${args.exchange}: get_entity lists its bindings.`);
        if (matches.length > 1) throw new Error('Several bindings match: give their arguments to tell them apart.');
        const binding = matches[0];
        return {
          kind: 'deleteBinding',
          title: `${wants(ctx)} unbind ${args.destination} from ${args.exchange}`,
          entity: args.destination,
          destructive: true,
          facts: [
            { label: 'Exchange', value: binding.source },
            { label: binding.destinationType === 'queue' ? 'Queue' : 'Exchange', value: binding.destination },
            { label: 'Routing key', value: key === '' ? '(empty)' : key },
            ...Object.entries(binding.arguments ?? {}).map(([k, v]) => ({ label: k, value: String(v) })),
          ],
          run: async (provider) => {
            await provider.deleteBinding(binding);
            return { outcome: `${binding.destination} unbound from ${binding.source}` };
          },
        };
      });
    },
  );

  server.registerTool(
    'import_config',
    {
      title: 'Import a configuration',
      description: `Creates what a configuration holds and the connection lacks, as export_config writes it (Service Bus: queues, topics, subscriptions and rules; RabbitMQ: its definitions, queues, exchanges, bindings and policies). What exists already is left as it is: nothing is changed or deleted. ${APPROVAL}`,
      inputSchema: {
        connection: connectionArg,
        config: z.record(z.string(), z.unknown()).describe('The configuration, as export_config gives it.'),
      },
      annotations: CHANGE,
    },
    (args, extra) => {
      const summary = (): string => 'Import a configuration';
      return change(ctx, extra, 'import_config', args.connection, summary, 'manage', async (p) => {
        if (!p.info().capabilities.configExport) throw new Error(`${PRODUCT[p.kind]} has no configuration to import.`);
        const data: ConfigExport =
          p.kind === 'servicebus'
            ? ({ version: 1, exportedAt: new Date().toISOString(), queues: [], topics: [], ...args.config } as unknown as ConfigExport)
            : (args.config as unknown as ConfigExport);
        const problem = configExportProblem(data, p.kind);
        if (problem) throw new Error(problem);
        return {
          kind: 'importConfig',
          title: `${wants(ctx)} import a configuration`,
          entity: p.displayName() ?? PRODUCT[p.kind],
          facts: [{ label: 'Holds', value: configInWords(data) }, { label: 'What exists', value: 'Left as it is: nothing is changed or deleted' }],
          run: async (provider) => {
            const report = await provider.importNamespace(data);
            const outcome = `${plural(report.created.length, 'item')} created, ${report.skipped.length.toLocaleString('en')} already there${report.failed.length > 0 ? `, ${report.failed.length.toLocaleString('en')} failed` : ''}`;
            return {
              outcome,
              data: { created: report.created, skipped: report.skipped.length, failed: report.failed.slice(0, 50) },
            };
          },
        };
      });
    },
  );

  // Pinned queues are ActiveMQ's and Artemis's, without their console.
  if (FEATURE_OTHER_BROKERS) server.registerTool(
    'pin_queue',
    {
      title: 'Pin or unpin a queue',
      description: `ActiveMQ and Artemis without their console (Jolokia): the queues Ridestack shows are the ones the user named. Adds a queue to them by its name, or takes one out; the list is kept with the saved connection. ${APPROVAL}`,
      inputSchema: {
        connection: connectionArg,
        add: text(600).optional().describe('A queue to show, by its name (an Artemis queue may be "address::queue").'),
        remove: text(600).optional().describe('Or a queue to take out, by its id from list_entities or its name.'),
      },
      annotations: CHANGE,
    },
    (args, extra) => {
      const summary = (): string => (args.add ? `Pin the queue ${args.add}` : `Unpin the queue ${args.remove ?? ''}`);
      return change(ctx, extra, 'pin_queue', args.connection, summary, 'manage', async (p, c) => {
        if (!p.info().capabilities.pinQueues || !p.changePinnedQueues) throw new Error(`${PRODUCT[p.kind]} lists its queues itself here: nothing to pin.`);
        if ((args.add === undefined) === (args.remove === undefined)) throw new Error('Give add or remove (one of them).');
        let remove: EntityId | undefined;
        if (args.remove !== undefined) {
          const named = args.remove;
          remove = (await resolve(p, { entity: named }).catch(() => resolve(p, { queue: named }))).id;
        }
        return {
          kind: 'pinQueues',
          title: `${wants(ctx)} ${args.add ? 'show' : 'stop showing'} the queue ${args.add ?? args.remove}`,
          entity: args.add ?? args.remove ?? '',
          facts: [
            { label: args.add ? 'Pin' : 'Unpin', value: args.add ?? args.remove ?? '' },
            { label: 'Kept with', value: c.label },
          ],
          run: async (provider) => {
            if (!provider.changePinnedQueues) throw new Error('This connection lists its queues itself.');
            const { entries } = await provider.changePinnedQueues({ add: args.add, remove });
            await connectionsStore.updatePinnedQueues(c.id, entries);
            return { outcome: `${args.add ? 'Pinned' : 'Unpinned'}: ${plural(entries.length, 'queue')} shown`, data: { pinned: entries } };
          },
        };
      });
    },
  );

  server.registerTool(
    'check_change',
    {
      title: 'Check a change',
      description:
        'Waits a while for the user’s answer to a change you asked for (its changeId), then gives its outcome, or says it still waits or runs. Call it again as long as it waits.',
      inputSchema: { changeId: text(64) },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args, extra) =>
      run(ctx, 'check_change', { summary: () => 'Check a change' }, extra, async (job) => {
        const c = changeOf(args.changeId, ctx.session());
        const answer = await waitForChange(c, job.signal, Date.now() + WAIT_MS);
        return { data: answer.data, isError: answer.isError, silent: true };
      }),
  );
}

/** A send's destination: a queue or topic by name (an exchange, an address), or any entity by id. */
async function resolveAny(p: BrokerProvider, a: { entity?: string; queue?: string; topic?: string }): Promise<Found> {
  if (a.topic && p.kind !== 'servicebus' && p.kind !== 'activemq') {
    // RabbitMQ exchanges and Artemis addresses are their brokers' "topics".
    const kind: EntityKind = p.kind === 'rabbitmq' ? 'exchange' : 'address';
    let id: EntityId;
    try {
      id = p.resolveEntity(kind, a.topic);
    } catch {
      throw new Error(`No ${kind} "${a.topic}" here. Call list_entities for the names.`);
    }
    return resolve(p, { entity: id });
  }
  return resolve(p, a);
}
