// RabbitMQ (AMQP 0-9-1, amqplib) messages to and from Ridestack's shapes.
import { createHash, randomUUID } from 'node:crypto';
import type { Message, Options } from 'amqplib';
import type { MessageDto, MessageEdit, PropertyType, SendMessageRequest } from '../../../shared/types';
import { coercePropertyValue, inferPropertyType } from '../../../shared/properties';
import { decodeUtf8Exact } from '../../../shared/messageBody';
import { applyEdits } from '../../../shared/messageEdits';

/** Headers the broker changes while a message waits, left out of its fingerprint. */
const VOLATILE_HEADERS = new Set(['x-delivery-count', 'x-acquired-count']);

/** amqplib's way of giving a value a type in a header table. */
type TypedValue = { '!': string; value: unknown };

function isTyped(value: unknown): value is TypedValue {
  return !!value && typeof value === 'object' && Object.hasOwn(value, '!');
}

/** A header value as plain data: timestamps as ISO strings, bytes as text when they are. */
function plain(value: unknown): unknown {
  if (isTyped(value)) {
    if (value['!'] === 'timestamp' && typeof value.value === 'number') return new Date(value.value * 1000).toISOString();
    return plain(value.value);
  }
  if (Buffer.isBuffer(value)) return decodeUtf8Exact(value) ?? new Uint8Array(value);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

function headerType(value: unknown): PropertyType | undefined {
  if (isTyped(value) && value['!'] === 'timestamp') return 'datetime';
  return inferPropertyType(value);
}

/** A short text for a system property (x-death and other nested values as JSON). */
function systemValue(value: unknown): string | number | boolean {
  const p = plain(value);
  if (typeof p === 'string' || typeof p === 'number' || typeof p === 'boolean') return p;
  return JSON.stringify(p);
}

/** The first x-death entry: why and from where a message was dead-lettered. */
export function firstDeath(m: Message): { queue?: string; reason?: string; exchange?: string; routingKeys?: string[]; count?: number } | undefined {
  const deaths = m.properties.headers?.['x-death'];
  if (!Array.isArray(deaths) || deaths.length === 0) return undefined;
  const d = plain(deaths[0]) as Record<string, unknown>;
  return {
    queue: typeof d.queue === 'string' ? d.queue : undefined,
    reason: typeof d.reason === 'string' ? d.reason : undefined,
    exchange: typeof d.exchange === 'string' ? d.exchange : undefined,
    routingKeys: Array.isArray(d['routing-keys']) ? (d['routing-keys'] as unknown[]).map(String) : undefined,
    count: typeof d.count === 'number' ? d.count : undefined,
  };
}

/**
 * What identifies a message while it waits in a queue: RabbitMQ gives no id
 * of its own, so it is a hash of its content and properties. Identical
 * messages share it; `MessageKeys` tells them apart by their order.
 */
export function fingerprint(m: Message): string {
  const p = m.properties;
  const headers = Object.entries(p.headers ?? {})
    .filter(([k]) => !VOLATILE_HEADERS.has(k))
    .sort(([a], [b]) => a.localeCompare(b));
  const hash = createHash('sha1');
  hash.update(
    JSON.stringify([
      p.messageId ?? null,
      p.correlationId ?? null,
      p.timestamp ?? null,
      p.contentType ?? null,
      m.fields.exchange,
      m.fields.routingKey,
      headers.map(([k, v]) => [k, plain(v)]),
    ]),
  );
  hash.update(m.content);
  return hash.digest('base64url').slice(0, 22);
}

/**
 * Keys for messages read in order: a fingerprint plus its occurrence among
 * identical messages, so the same queue read twice gives the same keys.
 */
export class MessageKeys {
  private seen = new Map<string, number>();

  next(m: Message): string {
    const fp = fingerprint(m);
    const n = (this.seen.get(fp) ?? 0) + 1;
    this.seen.set(fp, n);
    return `${fp}#${n}`;
  }
}

/** A received message as Ridestack shows it. */
export function toMessageDto(m: Message, key: string, opts: { position?: number; metadataOnly?: boolean } = {}): MessageDto {
  const p = m.properties;
  const enqueued = typeof p.timestamp === 'number' ? new Date(p.timestamp * 1000).toISOString() : undefined;
  if (opts.metadataOnly) return { key, sequenceNumber: opts.position, enqueuedTimeUtc: enqueued, body: undefined };

  const properties: Record<string, unknown> = {};
  const propertyTypes: Record<string, PropertyType> = {};
  const system: Record<string, string | number | boolean> = {
    Exchange: m.fields.exchange || '(default)',
  };
  for (const [k, v] of Object.entries(p.headers ?? {})) {
    if (k.startsWith('x-')) {
      system[k] = systemValue(v);
      continue;
    }
    properties[k] = plain(v);
    const type = headerType(v);
    if (type) propertyTypes[k] = type;
  }
  if (p.type) system.Type = String(p.type);
  if (p.appId) system['App id'] = String(p.appId);
  if (p.userId) system['User id'] = String(p.userId);
  if (typeof p.priority === 'number') system.Priority = p.priority;
  if (p.deliveryMode) system.Persistent = p.deliveryMode === 2;

  const death = firstDeath(m);
  const deliveryCount = p.headers?.['x-delivery-count'];
  const ttl = p.expiration !== undefined ? Number(p.expiration) : undefined;
  return {
    key,
    sequenceNumber: opts.position,
    messageId: p.messageId !== undefined ? String(p.messageId) : undefined,
    correlationId: p.correlationId !== undefined ? String(p.correlationId) : undefined,
    subject: m.fields.routingKey || undefined,
    contentType: p.contentType ?? undefined,
    replyTo: p.replyTo ?? undefined,
    body: decodeUtf8Exact(m.content) ?? new Uint8Array(m.content),
    properties: Object.keys(properties).length > 0 ? properties : undefined,
    propertyTypes: Object.keys(propertyTypes).length > 0 ? propertyTypes : undefined,
    enqueuedTimeUtc: enqueued,
    deliveryCount: typeof deliveryCount === 'number' ? deliveryCount : undefined,
    timeToLiveMs: ttl !== undefined && Number.isFinite(ttl) ? ttl : undefined,
    redelivered: m.fields.redelivered || undefined,
    deadLetterReason: death?.reason,
    deadLetterSource: death?.queue,
    system,
  };
}

/** Application properties as AMQP 0-9-1 header values, with their types. */
export function typedHeaders(
  props: Record<string, unknown> | undefined,
  types: Record<string, PropertyType> | undefined,
): Record<string, unknown> | undefined {
  if (!props) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    const type = types?.[key] ?? inferPropertyType(value);
    if (!type) {
      out[key] = value;
      continue;
    }
    const v = coercePropertyValue(key, value, type);
    switch (type) {
      case 'int':
        out[key] = { '!': 'int', value: v };
        break;
      case 'long':
        out[key] = { '!': 'long', value: v };
        break;
      case 'double':
        out[key] = { '!': 'double', value: v };
        break;
      case 'datetime':
        out[key] = { '!': 'timestamp', value: Math.floor(Date.parse(v as string) / 1000) };
        break;
      default:
        out[key] = v;
    }
  }
  return out;
}

/** Publish options of a message from the renderer. */
export function publishOptions(req: Omit<SendMessageRequest, 'destination'>): Options.Publish {
  return {
    messageId: req.messageId,
    correlationId: req.correlationId,
    contentType: req.contentType,
    replyTo: req.replyTo,
    expiration: req.timeToLive !== undefined ? String(Math.round(req.timeToLive)) : undefined,
    timestamp: Math.floor(Date.now() / 1000),
    persistent: true,
    headers: typedHeaders(req.applicationProperties, req.applicationPropertyTypes),
  };
}

/** The body bytes of a message from the renderer: text as UTF-8, bytes as they are. */
export function outgoingBody(body: unknown): Buffer {
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  throw new Error('A message body must be text or bytes');
}

/** How a copy sent by a resubmit or a move differs from the message it copies. */
export interface CopyOptions {
  /** The changes asked for in the Resend dialog, made on every copy. */
  edits?: readonly MessageEdit[];
  /** A new message id; the old one kept in the OriginalMessageId header. */
  newMessageId?: boolean;
  /** The copy's number among those of the action (the variable {{$n}}); 1 when not given. */
  n?: number;
}

/**
 * A received message to publish again, resubmitted or moved: its body and
 * republishOptions, with the changes asked for. `routingKey` is the
 * message's own (its subject), changed where the edits change it.
 */
export function copyOf(m: Message, opts: CopyOptions = {}): { content: Buffer; options: Options.Publish; routingKey: string } {
  const options = republishOptions(m);
  const edits = opts.edits ?? [];
  const oldId = options.messageId;
  if (!opts.newMessageId && edits.length === 0) return { content: m.content, options, routingKey: m.fields.routingKey };

  // Headers the application set (not the broker's x- ones), as the window shows them.
  const properties: Record<string, unknown> = {};
  const propertyTypes: Record<string, PropertyType> = {};
  const brokerHeaders: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(options.headers ?? {})) {
    if (k.startsWith('x-')) {
      brokerHeaders[k] = v;
      continue;
    }
    properties[k] = plain(v);
    const type = headerType(v);
    if (type) propertyTypes[k] = type;
  }
  if (opts.newMessageId) {
    options.messageId = randomUUID();
    if (oldId !== undefined) {
      properties.OriginalMessageId = String(oldId);
      propertyTypes.OriginalMessageId = 'string';
    }
  }
  const text = decodeUtf8Exact(m.content);
  const ttl = options.expiration !== undefined ? Number(options.expiration) : undefined;
  const after = applyEdits(
    {
      body: text ?? new Uint8Array(m.content),
      properties,
      propertyTypes,
      subject: m.fields.routingKey || undefined,
      contentType: options.contentType,
      correlationId: options.correlationId,
      replyTo: options.replyTo,
      timeToLive: ttl !== undefined && Number.isFinite(ttl) && ttl > 0 ? ttl : undefined,
    },
    edits,
    { n: opts.n ?? 1 },
  );
  options.contentType = after.contentType || undefined;
  options.correlationId = after.correlationId || undefined;
  options.replyTo = after.replyTo || undefined;
  options.expiration = after.timeToLive !== undefined && after.timeToLive > 0 ? String(Math.round(after.timeToLive)) : undefined;
  options.headers = { ...brokerHeaders, ...typedHeaders(after.properties, after.propertyTypes) };
  const content = text !== null && typeof after.body === 'string' && after.body !== text ? Buffer.from(after.body, 'utf8') : m.content;
  return { content, options, routingKey: after.subject ?? '' };
}

/**
 * A received message's options for publishing it again (resubmit, replay):
 * everything but the broker's dead-lettering headers.
 */
export function republishOptions(m: Message): Options.Publish {
  const p = m.properties;
  const headers = Object.fromEntries(
    Object.entries(p.headers ?? {}).filter(([k]) => !k.startsWith('x-death') && !k.startsWith('x-first-death') && !k.startsWith('x-last-death') && !VOLATILE_HEADERS.has(k)),
  );
  return {
    messageId: p.messageId,
    correlationId: p.correlationId,
    contentType: p.contentType,
    contentEncoding: p.contentEncoding,
    replyTo: p.replyTo,
    expiration: p.expiration,
    timestamp: p.timestamp,
    type: p.type,
    appId: p.appId,
    priority: p.priority,
    persistent: p.deliveryMode === 2,
    headers,
  };
}
