// AMQP 1.0 (rhea) messages to and from Ridestack's shapes, for the brokers
// read over AMQP 1.0 (ActiveMQ Classic, Artemis).
import { createHash, randomUUID } from 'node:crypto';
import rhea, { type Message } from 'rhea';
import type { JmsDestinationKind, JmsHeaders, MessageDto, MessageEdit, SendMessageRequest } from '../../../shared/types';
import { decodeUtf8Exact } from '../../../shared/messageBody';
import { applyEdits, type EditableMessage } from '../../../shared/messageEdits';
import { fromAmqpProperties, toAmqpProperties } from './amqpProperties';

const DATA = 0x75;
const SEQUENCE = 0x76;

interface Section {
  typecode: number;
  content: unknown;
}

function isSection(value: unknown): value is Section {
  return !!value && typeof value === 'object' && typeof (value as Section).typecode === 'number' && 'content' in value;
}

/** A received value as plain data: bytes as text when they are, typed numbers as numbers. */
function plain(value: unknown): unknown {
  if (Buffer.isBuffer(value)) return decodeUtf8Exact(value) ?? new Uint8Array(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

/** The body as Ridestack carries it: the exact text or bytes of a data section, else the value. */
export function receivedBody(body: unknown): unknown {
  if (isSection(body)) {
    if (body.typecode === DATA && Buffer.isBuffer(body.content)) {
      return decodeUtf8Exact(body.content) ?? new Uint8Array(body.content);
    }
    if (body.typecode === SEQUENCE) return plain(body.content);
    return plain(body.content);
  }
  // Several data sections arrive as an array of sections: their bytes joined.
  if (Array.isArray(body) && body.length > 0 && body.every((s) => isSection(s) && s.typecode === DATA)) {
    const bytes = Buffer.concat((body as Section[]).map((s) => s.content as Buffer));
    return decodeUtf8Exact(bytes) ?? new Uint8Array(bytes);
  }
  // An AMQP value: a string, a map, a number…
  return plain(body);
}

/** A short text for a system property. */
function systemValue(value: unknown): string | number | boolean {
  const p = plain(value);
  if (typeof p === 'string' || typeof p === 'number' || typeof p === 'boolean') return p;
  return JSON.stringify(p);
}

/** The message id as text (ids can be strings, numbers, UUIDs or bytes). */
export function messageIdText(id: unknown): string | undefined {
  if (id === undefined || id === null) return undefined;
  if (typeof id === 'string') return id;
  if (typeof id === 'number' || typeof id === 'bigint') return String(id);
  if (Buffer.isBuffer(id)) return id.length === 16 ? rhea.uuid_to_string(id) : id.toString('hex');
  return String(id);
}

/**
 * What identifies a message without an id: a hash of its content and
 * properties. Identical messages share it; `MessageKeys` tells them apart by
 * their order.
 */
export function fingerprint(m: Message): string {
  const hash = createHash('sha1');
  hash.update(
    JSON.stringify(
      [
        messageIdText(m.message_id) ?? null,
        messageIdText(m.correlation_id) ?? null,
        m.subject ?? null,
        m.creation_time instanceof Date ? m.creation_time.getTime() : null,
        m.content_type ?? null,
        Object.entries((m.application_properties as Record<string, unknown> | undefined) ?? {})
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, plain(v)]),
      ],
      (_, v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v),
    ),
  );
  const body = receivedBody(m.body);
  hash.update(body instanceof Uint8Array ? body : JSON.stringify(body ?? null));
  return hash.digest('base64url').slice(0, 22);
}

/**
 * Keys for messages read in order: the message's JMS id when it has one
 * (actions select by it), else its fingerprint; an occurrence number tells
 * repeats apart.
 */
export class MessageKeys {
  private seen = new Map<string, number>();

  constructor(private readonly jmsIdOf: (m: Message) => string | undefined) {}

  next(m: Message): string {
    const id = this.jmsIdOf(m);
    const base = id !== undefined ? `id:${id}` : `fp:${fingerprint(m)}`;
    const n = (this.seen.get(base) ?? 0) + 1;
    this.seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  }
}

/** The JMS id a key selects, if it names one ("id:ID:abc#2" → "ID:abc"). */
export function jmsIdOfKey(key: string): string | undefined {
  if (!key.startsWith('id:')) return undefined;
  const id = key.slice(3);
  const hash = id.search(/#\d+$/);
  return hash >= 0 ? id.slice(0, hash) : id;
}

/** A text literal of a JMS selector. */
export function selectorLiteral(text: string): string {
  return `'${text.replace(/'/g, "''")}'`;
}

/** A selector matching any of these JMS ids. */
export function idSelector(ids: string[]): string {
  return ids.length === 1 ? `JMSMessageID = ${selectorLiteral(ids[0])}` : `JMSMessageID IN (${ids.map(selectorLiteral).join(', ')})`;
}

/** A selector on the sender's timestamp (JMSTimestamp, epoch ms), inclusive. */
export function timeSelector(from: number, to: number): string | undefined {
  const parts: string[] = [];
  if (Number.isFinite(from)) parts.push(`JMSTimestamp >= ${Math.floor(from)}`);
  if (Number.isFinite(to)) parts.push(`JMSTimestamp <= ${Math.floor(to)}`);
  return parts.length > 0 ? parts.join(' AND ') : undefined;
}

/** Both selectors, when both are given. */
export function andSelectors(...selectors: (string | undefined)[]): string | undefined {
  const given = selectors.filter((s): s is string => !!s);
  if (given.length <= 1) return given[0];
  return given.map((s) => `(${s})`).join(' AND ');
}

/** Message annotations shown as they are, minus the JMS client's bookkeeping. */
const HIDDEN_ANNOTATIONS = new Set(['x-opt-jms-dest', 'x-opt-jms-reply-to']);

const JMS_TYPES: Record<number, string> = { 0: 'Message', 1: 'ObjectMessage', 2: 'MapMessage', 3: 'BytesMessage', 4: 'StreamMessage', 5: 'TextMessage' };

export interface ToDtoOptions {
  position?: number;
  metadataOnly?: boolean;
  /** Broker-specific fields the provider reads itself (dead-letter origin…). */
  extra?: Partial<MessageDto>;
}

/** A received message as Ridestack shows it. */
export function toMessageDto(m: Message, key: string, opts: ToDtoOptions = {}): MessageDto {
  const created = m.creation_time instanceof Date && !Number.isNaN(m.creation_time.getTime()) ? m.creation_time.toISOString() : undefined;
  if (opts.metadataOnly) return { key, sequenceNumber: opts.position, enqueuedTimeUtc: created, body: undefined };

  const system: Record<string, string | number | boolean> = {};
  if (m.durable !== undefined) system.Durable = !!m.durable;
  if (typeof m.priority === 'number') system.Priority = m.priority;
  if (m.group_id !== undefined) system['Group id'] = String(m.group_id);
  if (m.group_sequence !== undefined) system['Group sequence'] = Number(m.group_sequence);
  if (m.user_id !== undefined) system['User id'] = systemValue(m.user_id);
  if (m.content_encoding !== undefined) system['Content encoding'] = String(m.content_encoding);
  if (m.first_acquirer) system['First acquirer'] = true;
  for (const [k, v] of Object.entries((m.message_annotations as Record<string, unknown> | undefined) ?? {})) {
    if (HIDDEN_ANNOTATIONS.has(k)) continue;
    if (k === 'x-opt-jms-msg-type' && typeof v === 'number' && JMS_TYPES[v]) {
      system['JMS type'] = JMS_TYPES[v];
      continue;
    }
    system[k] = systemValue(v);
  }

  const { properties, propertyTypes } = fromAmqpProperties(m.application_properties as Record<string, unknown> | undefined);
  const expires = m.absolute_expiry_time instanceof Date && m.absolute_expiry_time.getTime() > 0 ? m.absolute_expiry_time.toISOString() : undefined;
  const annotations = (m.message_annotations as Record<string, unknown> | undefined) ?? {};
  const msgType = annotations['x-opt-jms-msg-type'];
  const legacyType = annotations['x-opt-jms-type'];
  const jms: JmsHeaders = {
    persistent: !!m.durable,
    priority: typeof m.priority === 'number' ? m.priority : undefined,
    deliveryCount: typeof m.delivery_count === 'number' ? m.delivery_count : 0,
    destinationKind: jmsDestinationKind(annotations['x-opt-jms-dest']),
    replyToKind: jmsDestinationKind(annotations['x-opt-jms-reply-to']),
    legacyType: typeof legacyType === 'string' ? legacyType : undefined,
    groupId: m.group_id !== undefined ? String(m.group_id) : undefined,
    groupSeq: m.group_sequence !== undefined ? Number(m.group_sequence) : undefined,
    userId: m.user_id !== undefined ? String(systemValue(m.user_id)) : undefined,
    messageType: typeof msgType === 'number' ? JMS_TYPES[msgType] : undefined,
  };
  return {
    key,
    sequenceNumber: opts.position,
    messageId: messageIdText(m.message_id),
    correlationId: messageIdText(m.correlation_id),
    subject: m.subject ?? undefined,
    contentType: m.content_type ?? undefined,
    replyTo: m.reply_to ?? undefined,
    to: m.to ?? undefined,
    body: receivedBody(m.body),
    properties: properties && Object.keys(properties).length > 0 ? properties : undefined,
    propertyTypes: propertyTypes && Object.keys(propertyTypes).length > 0 ? propertyTypes : undefined,
    enqueuedTimeUtc: created,
    deliveryCount: typeof m.delivery_count === 'number' && m.delivery_count > 0 ? m.delivery_count : undefined,
    timeToLiveMs: typeof m.ttl === 'number' && m.ttl > 0 ? m.ttl : undefined,
    expiresAtUtc: expires,
    system: Object.keys(system).length > 0 ? system : undefined,
    jms,
    ...opts.extra,
  };
}

/** x-opt-jms-dest / x-opt-jms-reply-to: 0 queue, 1 topic, 2 temporary queue, 3 temporary topic. */
function jmsDestinationKind(v: unknown): JmsDestinationKind | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : undefined;
  return n === 0 ? 'queue' : n === 1 ? 'topic' : n === 2 ? 'temporary queue' : n === 3 ? 'temporary topic' : undefined;
}

/**
 * The body of a message from the renderer. Text goes as an AMQP string value
 * (a JMS TextMessage), bytes as a data section (a BytesMessage): either way
 * exactly what was given.
 */
export function outgoingBody(body: unknown): unknown {
  if (typeof body === 'string') return body;
  if (body instanceof Uint8Array) return rhea.message.data_section(Buffer.from(body.buffer, body.byteOffset, body.byteLength));
  throw new Error('A message body must be text or bytes');
}

/**
 * A message from the renderer, ready for rhea. Without an id it gets one, as
 * a JMS client gives every message: these brokers give none, and Ridestack
 * acts on a message by its id (a copy sent with "a new ID" would otherwise
 * be out of reach).
 */
export function outgoingMessage(req: Omit<SendMessageRequest, 'destination'>): Message {
  const m: Message = {
    body: outgoingBody(req.body),
    durable: true,
    creation_time: new Date(),
  } as Message;
  m.message_id = req.messageId || `ID:${randomUUID()}`;
  if (req.correlationId) m.correlation_id = req.correlationId;
  if (req.subject) m.subject = req.subject;
  if (req.contentType) m.content_type = req.contentType;
  if (req.replyTo) m.reply_to = req.replyTo;
  if (req.timeToLive !== undefined && req.timeToLive > 0) m.ttl = Math.round(req.timeToLive);
  const props = toAmqpProperties(req.applicationProperties, req.applicationPropertyTypes);
  if (props && Object.keys(props).length > 0) m.application_properties = props;
  return m;
}

/** Annotations a broker adds when it dead-letters or moves a message, dropped from a copy. */
function brokerAnnotation(name: string): boolean {
  return name.startsWith('x-opt-ORIG-') || name === 'x-opt-jms-dest' || name.startsWith('x-opt-ACTUAL-EXPIRY');
}

/** How a copy sent by a resubmit or a move differs from the message it copies. */
export interface CopyOptions {
  /** The changes asked for in the Resend dialog, made on every copy. */
  edits?: readonly MessageEdit[];
  /** A new message id; the old one kept as the OriginalMessageId property. */
  newMessageId?: boolean;
  /** A moved message keeps its time to live; a resubmitted dead letter gets the destination's. */
  keepTimeToLive?: boolean;
  /** The copy's number among those of the action (the variable {{$n}}); 1 when not given. */
  n?: number;
}

/** A body as the same kind of section it came in: a data section stays one, a value stays a value. */
function sameKindOfBody(received: unknown, text: string): unknown {
  return typeof received === 'string' ? text : rhea.message.data_section(Buffer.from(text, 'utf8'));
}

/**
 * A received message to send again, resubmitted or moved: copyForResend,
 * with the properties typed as they were read (a received integer would
 * otherwise go out as uint), and the changes asked for.
 */
export function copyOf(m: Message, opts: CopyOptions = {}): Message {
  const copy = copyForResend(m);
  if (opts.keepTimeToLive && typeof m.ttl === 'number' && m.ttl > 0) copy.ttl = m.ttl;
  const read = fromAmqpProperties(m.application_properties as Record<string, unknown> | undefined);
  const properties = read.properties ?? {};
  const propertyTypes = read.propertyTypes ?? {};
  const oldId = messageIdText(m.message_id);
  if (opts.newMessageId) {
    copy.message_id = `ID:${randomUUID()}`;
    if (oldId !== undefined) {
      properties.OriginalMessageId = oldId;
      propertyTypes.OriginalMessageId = 'string';
    }
  }
  const edits = opts.edits ?? [];
  let after: EditableMessage = { body: '', properties, propertyTypes };
  if (edits.length > 0) {
    const body = receivedBody(m.body);
    const text = typeof body === 'string' ? body : null;
    after = applyEdits(
      {
        body: text ?? (body instanceof Uint8Array ? body : new Uint8Array()),
        properties,
        propertyTypes,
        subject: m.subject ?? undefined,
        contentType: m.content_type ?? undefined,
        correlationId: messageIdText(m.correlation_id),
        to: m.to ?? undefined,
        replyTo: m.reply_to ?? undefined,
        timeToLive: typeof copy.ttl === 'number' ? copy.ttl : undefined,
      },
      edits,
      { n: opts.n ?? 1 },
    );
    if (text !== null && typeof after.body === 'string' && after.body !== text) copy.body = sameKindOfBody(m.body, after.body);
    // The system fields as they are now: changed, removed or kept.
    const set = (field: 'subject' | 'content_type' | 'to' | 'reply_to', value: string | undefined): void => {
      if (value === undefined || value === '') delete copy[field];
      else copy[field] = value;
    };
    set('subject', after.subject);
    set('content_type', after.contentType);
    set('to', after.to);
    set('reply_to', after.replyTo);
    if (after.correlationId !== messageIdText(m.correlation_id)) {
      if (after.correlationId) copy.correlation_id = after.correlationId;
      else delete copy.correlation_id;
    }
    if (after.timeToLive !== undefined && after.timeToLive > 0) copy.ttl = Math.round(after.timeToLive);
    else delete copy.ttl;
  }
  const props = toAmqpProperties(after.properties, after.propertyTypes);
  if (props && Object.keys(props).length > 0) copy.application_properties = props;
  else delete copy.application_properties;
  return copy;
}

/**
 * A received message to send again (resubmit): the same body, id and
 * properties, without where it was going, its expiry or the broker's marks.
 */
export function copyForResend(m: Message): Message {
  const copy: Message = { body: m.body } as Message;
  for (const field of [
    'message_id',
    'user_id',
    'subject',
    'reply_to',
    'correlation_id',
    'content_type',
    'content_encoding',
    'creation_time',
    'group_id',
    'group_sequence',
    'reply_to_group_id',
    'durable',
    'priority',
    'application_properties',
  ] as const) {
    if (m[field] !== undefined && m[field] !== null) (copy as unknown as Record<string, unknown>)[field] = m[field];
  }
  const annotations = Object.entries((m.message_annotations as Record<string, unknown> | undefined) ?? {}).filter(([k]) => !brokerAnnotation(k));
  if (annotations.length > 0) copy.message_annotations = Object.fromEntries(annotations);
  return copy;
}
