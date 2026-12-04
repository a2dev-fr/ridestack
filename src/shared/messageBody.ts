// Message body encoding shared by main and renderer. Bodies are carried
// exactly: as their UTF-8 text when they are valid UTF-8, as bytes otherwise.
// Nothing here re-encodes a body through JSON.parse/JSON.stringify unless that
// gives back the exact same text. Keep this file free of Node/Electron imports.
import type { MessageFile } from './types';

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Exact text of UTF-8 bytes (a byte-order mark is kept), or null when they aren't valid UTF-8. */
export function decodeUtf8Exact(bytes: Uint8Array): string | null {
  try {
    return utf8.decode(bytes);
  } catch {
    return null;
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  // Chunked: spreading a large array into fromCharCode overflows the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function base64ToBytes(base64: string): Uint8Array {
  const bin = atob(base64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** The JSON value of `text`, only when serializing it again gives `text` back byte for byte. */
function exactJsonValue(text: string): { value: unknown } | null {
  try {
    const value: unknown = JSON.parse(text);
    return JSON.stringify(value) === text ? { value } : null;
  } catch {
    return null;
  }
}

/**
 * The `body`/`bodyEncoding` pair of a MessageFile for a peeked or edited body.
 * Compact JSON is stored as a readable JSON value; any other text (XML,
 * indented JSON, JSON whose numbers would be rounded…) is stored verbatim, and
 * bytes as base64.
 */
export function toFileBody(body: unknown): Pick<MessageFile, 'body' | 'bodyEncoding'> {
  if (body === undefined || body === null) return { body: '', bodyEncoding: 'text' };
  if (body instanceof Uint8Array) return { body: bytesToBase64(body), bodyEncoding: 'base64' };
  if (typeof body === 'string') {
    const json = exactJsonValue(body);
    return json ? { body: json.value, bodyEncoding: 'json' } : { body, bodyEncoding: 'text' };
  }
  // An AMQP value/sequence body: already a value, sent again as its JSON text.
  return { body, bodyEncoding: 'json' };
}

/**
 * What to send for a MessageFile's body: text (sent as its UTF-8 bytes) or
 * raw bytes. Files without `bodyEncoding` (hand-written, or saved by older
 * versions) send a string as-is and anything else as JSON.
 */
export function fromFileBody(file: Pick<MessageFile, 'body' | 'bodyEncoding'>): string | Uint8Array {
  const { body, bodyEncoding } = file;
  switch (bodyEncoding) {
    case 'base64':
      if (typeof body !== 'string') throw new Error('A base64 body must be a string');
      try {
        return base64ToBytes(body);
      } catch {
        throw new Error('The body is not valid base64');
      }
    case 'text':
      if (typeof body !== 'string') throw new Error('A text body must be a string');
      return body;
    case 'json':
      return body === undefined ? '' : JSON.stringify(body);
    case undefined:
      if (body === undefined) return '';
      return typeof body === 'string' ? body : JSON.stringify(body);
    default:
      throw new Error(`Unknown body encoding "${String(bodyEncoding)}"`);
  }
}

/** A body as an editor holds it: text, or bytes that aren't text (shown read-only). */
export interface EditorBody {
  text: string;
  binary: Uint8Array | null;
}

/** Editor content for a MessageFile body. JSON values are shown indented. */
export function fileBodyToEditor(file: Pick<MessageFile, 'body' | 'bodyEncoding'>): EditorBody {
  const sent = fromFileBody(file);
  if (sent instanceof Uint8Array) return { text: '', binary: sent };
  const json = file.bodyEncoding === 'json' || (file.bodyEncoding === undefined && typeof file.body !== 'string');
  return { text: json && file.body !== undefined ? JSON.stringify(file.body, null, 2) : sent, binary: null };
}

/** Editor content for a peeked body: its exact text, or its bytes when it isn't text. */
export function receivedBodyToEditor(body: unknown): EditorBody {
  if (body === undefined || body === null) return { text: '', binary: null };
  if (body instanceof Uint8Array) return { text: '', binary: body };
  if (typeof body === 'string') return { text: body, binary: null };
  return { text: JSON.stringify(body, null, 2), binary: null };
}
