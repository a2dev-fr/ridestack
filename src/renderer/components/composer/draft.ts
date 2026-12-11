// The message being written in the Composer: kept by its tab while the tab is
// open (closing the Composer keeps it, Discard drops it), saved to and read
// from a message file.
import type { EntityKind, MessageDto, MessageFile, PropertyType } from '../../../shared/types';
import { fileBodyToEditor, receivedBodyToEditor, toFileBody } from '../../../shared/messageBody';
import { ttlFromMs, ttlMs, type TtlUnit } from '../../../shared/composer';
import { newPropRow, recordToRows, type PropRow } from '../PropertiesEditor';

export interface ComposerHeaders {
  subject: string;
  contentType: string;
  correlationId: string;
  replyTo: string;
  to: string;
  partitionKey: string;
  sessionId: string;
  /** Time to live: a number in `ttlUnit`; empty is the destination's default. */
  ttl: string;
  ttlUnit: TtlUnit;
}

export interface ComposerDraft {
  /** Where it goes: a kind of entity and a name (listed or typed). */
  kind: EntityKind;
  name: string;
  /** The body as typed (UTF-8 text), or bytes from a file that aren't text. */
  text: string;
  binary: Uint8Array | null;
  rows: PropRow[];
  headers: ComposerHeaders;
  /** A new message ID for each send, or this one. */
  idMode: 'new' | 'custom';
  customId: string;
  /** Artemis, an address with both routing types. */
  routingType: 'anycast' | 'multicast';
}

export const EMPTY_HEADERS: ComposerHeaders = {
  subject: '',
  contentType: 'application/json',
  correlationId: '',
  replyTo: '',
  to: '',
  partitionKey: '',
  sessionId: '',
  ttl: '',
  ttlUnit: 'minutes',
};

export function emptyDraft(kind: EntityKind, name = ''): ComposerDraft {
  return {
    kind,
    name,
    text: '',
    binary: null,
    rows: [newPropRow()],
    headers: { ...EMPTY_HEADERS },
    idMode: 'new',
    customId: '',
    routingType: 'multicast',
  };
}

/**
 * A message file as a draft. Fields the file leaves out are empty: keeping the
 * previous message's id or session would send the new one under them.
 * Throws on a malformed body.
 */
export function draftFromFile(file: MessageFile, kind: EntityKind, name: string): ComposerDraft {
  const body = file.body === undefined ? { text: '', binary: null } : fileBodyToEditor(file);
  const rows = recordToRows(file.applicationProperties, file.applicationPropertyTypes);
  const ttl = file.timeToLive != null ? ttlFromMs(file.timeToLive) : { value: '', unit: 'minutes' as TtlUnit };
  return {
    kind,
    name,
    text: body.text,
    binary: body.binary,
    rows: rows.length > 0 ? rows : [newPropRow()],
    headers: {
      // A file without a content type keeps none, as the original message had.
      contentType: file.contentType ?? '',
      subject: file.subject ?? '',
      correlationId: file.correlationId ?? '',
      replyTo: file.replyTo ?? '',
      to: file.to ?? '',
      partitionKey: file.partitionKey ?? '',
      sessionId: file.sessionId ?? '',
      ttl: ttl.value,
      ttlUnit: ttl.unit,
    },
    idMode: file.messageId ? 'custom' : 'new',
    customId: file.messageId ?? '',
    routingType: 'multicast',
  };
}

/** A copy of a message read from the broker (Start from › the next message): a new ID for each send. */
export function draftFromMessage(m: MessageDto, kind: EntityKind, name: string): ComposerDraft {
  const body = receivedBodyToEditor(m.body);
  const rows = recordToRows(m.properties, m.propertyTypes);
  const ttl = m.timeToLiveMs !== undefined ? ttlFromMs(m.timeToLiveMs) : { value: '', unit: 'minutes' as TtlUnit };
  return {
    kind,
    name,
    text: body.text,
    binary: body.binary,
    rows: rows.length > 0 ? rows : [newPropRow()],
    headers: {
      contentType: m.contentType ?? '',
      subject: m.subject ?? '',
      correlationId: m.correlationId ?? '',
      replyTo: m.replyTo ?? '',
      to: m.to ?? '',
      partitionKey: m.partitionKey ?? '',
      sessionId: m.sessionId ?? '',
      ttl: ttl.value,
      ttlUnit: ttl.unit,
    },
    idMode: 'new',
    customId: '',
    routingType: 'multicast',
  };
}

/** The draft as a message file (Save to a file), with the properties as converted for a send. */
export function draftToFile(
  draft: ComposerDraft,
  properties: { record: Record<string, unknown>; types: Record<string, PropertyType> },
): MessageFile {
  const h = draft.headers;
  const file: MessageFile = { version: 1, ...toFileBody(draft.binary ?? draft.text) };
  if (h.contentType) file.contentType = h.contentType;
  if (draft.idMode === 'custom' && draft.customId.trim()) file.messageId = draft.customId.trim();
  if (h.sessionId.trim()) file.sessionId = h.sessionId.trim();
  if (h.subject.trim()) file.subject = h.subject.trim();
  if (h.correlationId.trim()) file.correlationId = h.correlationId.trim();
  if (h.replyTo.trim()) file.replyTo = h.replyTo.trim();
  if (h.to.trim()) file.to = h.to.trim();
  if (h.partitionKey.trim()) file.partitionKey = h.partitionKey.trim();
  const ttl = ttlMs(h.ttl, h.ttlUnit).ms;
  if (ttl !== undefined) file.timeToLive = ttl;
  if (Object.keys(properties.record).length > 0) {
    file.applicationProperties = properties.record;
    file.applicationPropertyTypes = properties.types;
  }
  return file;
}

/** Everything a send takes from the draft: the same signature means "Send again". */
export function draftSignature(draft: ComposerDraft): string {
  return JSON.stringify([
    draft.kind,
    draft.name,
    draft.text,
    draft.binary ? draft.binary.byteLength : -1,
    draft.rows.map(({ key, type, value }) => [key, type, value]),
    draft.headers,
    draft.idMode,
    draft.customId,
    draft.routingType,
  ]);
}
