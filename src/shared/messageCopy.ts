// How a copy of a message read is built (Resend… in the window, copy_messages for AI
// assistants): what it was sent with, minus the broker's dead-letter markers, with the
// edits made. Pure: no React, no IPC, no Node.
import type { MessageDto, MessageEdit, SendField, SendMessageRequest } from './types';
import { applyEdits, DEAD_LETTER_PROPERTIES, type EditableMessage } from './messageEdits';

/** A message as a copy starts out: what it was sent with, without the broker's dead-letter markers. */
export function editableOf(row: MessageDto, fromDeadLetter: boolean): EditableMessage {
  const properties: Record<string, unknown> = { ...(row.properties ?? {}) };
  const propertyTypes = { ...(row.propertyTypes ?? {}) };
  if (fromDeadLetter) {
    for (const p of DEAD_LETTER_PROPERTIES) {
      delete properties[p];
      delete propertyTypes[p];
    }
  }
  const body = row.body;
  return {
    // Text and bytes as read; an AMQP value body goes out as its JSON text.
    body: typeof body === 'string' || body instanceof Uint8Array ? body : body == null ? '' : JSON.stringify(body),
    properties,
    propertyTypes,
    subject: row.subject,
    contentType: row.contentType,
    correlationId: row.correlationId,
    sessionId: row.sessionId,
    partitionKey: row.partitionKey,
    to: row.to,
    replyTo: row.replyTo,
    timeToLive: row.timeToLiveMs,
  };
}

/**
 * A copy to send, with the edits made: `n` is its number among the copies, for the variables
 * of the new values ({{$n}}; {{$uuid}} and {{$randomInt}} differ for each). Throws when a value
 * doesn't fit its type.
 */
export function copyRequest(
  row: MessageDto,
  opts: { fromDeadLetter: boolean; newIds: boolean; sendFields: readonly SendField[] },
  edits: readonly MessageEdit[],
  n = 1,
): Omit<SendMessageRequest, 'destination'> {
  const m = applyEdits(editableOf(row, opts.fromDeadLetter), edits, { n });
  const has = (f: SendField): boolean => opts.sendFields.includes(f);
  const text = (f: SendField, v: string | undefined): string | undefined => (has(f) && v ? v : undefined);
  const props = Object.keys(m.properties).length > 0 ? m.properties : undefined;
  return {
    body: m.body,
    applicationProperties: props,
    applicationPropertyTypes: props ? m.propertyTypes : undefined,
    messageId: opts.newIds ? undefined : text('messageId', row.messageId),
    sessionId: text('sessionId', m.sessionId),
    subject: text('subject', m.subject),
    contentType: text('contentType', m.contentType),
    correlationId: text('correlationId', m.correlationId),
    replyTo: text('replyTo', m.replyTo),
    to: text('to', m.to),
    partitionKey: text('partitionKey', m.partitionKey),
    timeToLive: has('timeToLive') ? m.timeToLive : undefined,
    // Queue Storage: each copy in its original's encoding.
    encoding: has('encoding') ? row.storedAs : undefined,
  };
}
