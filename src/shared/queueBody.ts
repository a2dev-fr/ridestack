// Azure Queue Storage message bodies. A message is stored as text: Azure Functions
// (and the old SDKs) write it in Base64, the current SDK writes the text as it is.
// Nothing in a message says which, so a body is read as Base64 only when it can
// hardly be anything else, and written back the way the queue's messages are.
// Shared by main and the renderer, and tested on its own (tests/queueBody.test.mjs):
// keep it free of imports.

export type QueueEncoding = 'base64' | 'text';

/** The largest message a queue takes: 64 KiB of stored text. */
export const QUEUE_MESSAGE_MAX_BYTES = 65536;

/** A stored text shorter than this is never read as Base64: "test", "abcd" and "1234" are words. */
const BASE64_MIN_LENGTH = 8;

/** Standard Base64: its alphabet, then at most two "=" at the end. Length is checked apart. */
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Stored texts taken as they are, though they could be Base64: a short word of letters
 * ("Shipping", "Complete"), a number or hexadecimal digits (an order number, a hash).
 * Their letters often decode to valid text by chance; the Base64 of a real text almost
 * always mixes cases with digits, "+", "/" or padding.
 */
const PLAIN_WORD = /^[A-Za-z]{1,12}$/;
const NUMBER_OR_HEX = /^(?:[0-9a-f]+|[0-9A-F]+)$/;

/** Control characters a text body doesn't hold: all of C0 but tab, LF and CR, DEL and C1. */
// eslint-disable-next-line no-control-regex -- finding control characters is the point.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

/**
 * A decoded body of this many bytes or fewer must also look like a text (looksLikeShortText):
 * an 8 to 20 character code decodes to a valid but meaningless text far too often otherwise.
 */
const SHORT_BYTES = 15;

/**
 * Where the characters of a short text are, past ASCII: 'latin' and 'common' (punctuation,
 * symbols, emoji, combining marks) go with anything, a text has at most one other script.
 * Ranges a short text doesn't use (IPA, NKo, Syriac, rare scripts…) are left out.
 */
const RANGES: readonly (readonly [number, number, string])[] = [
  [0x00a0, 0x024f, 'latin'],
  [0x0300, 0x036f, 'common'],
  [0x0370, 0x03ff, 'greek'],
  [0x0400, 0x052f, 'cyrillic'],
  [0x0530, 0x058f, 'armenian'],
  [0x0590, 0x05ff, 'hebrew'],
  [0x0600, 0x06ff, 'arabic'],
  [0x0900, 0x0dff, 'indic'],
  [0x0e00, 0x0e7f, 'thai'],
  [0x10a0, 0x10ff, 'georgian'],
  [0x1e00, 0x1eff, 'latin'],
  [0x2000, 0x2bff, 'common'],
  [0x3000, 0x30ff, 'cjk'],
  [0x3100, 0x318f, 'cjk'],
  [0x3400, 0x4dbf, 'cjk'],
  [0x4e00, 0x9fff, 'cjk'],
  [0xac00, 0xd7af, 'cjk'],
  [0xfe00, 0xfe0f, 'common'],
  [0xfeff, 0xfeff, 'common'],
  [0xff00, 0xffef, 'cjk'],
  [0x1f000, 0x1faff, 'common'],
];

/** The group of a character past ASCII (RANGES), or '' when short texts don't use it. */
function scriptOf(codePoint: number): string {
  let lo = 0;
  let hi = RANGES.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [start, end, group] = RANGES[mid];
    if (codePoint < start) hi = mid - 1;
    else if (codePoint > end) lo = mid + 1;
    else return group;
  }
  return '';
}

/**
 * Whether a short decoded text reads as a text: tabs and line breaks only as a final line
 * break; characters past ASCII from one script at most, not mixed with ASCII letters; and
 * a JSON object or array, or at most a quarter of punctuation and symbols. A byte-order
 * mark at the start doesn't count.
 */
function looksLikeShortText(body: string): boolean {
  const text = body.replace(/^\uFEFF/, '');
  if (/[\t\r\n]/.test(text.replace(/\r?\n$/, ''))) return false;
  let script = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x80) continue;
    const group = scriptOf(cp);
    if (!group) return false;
    if (group === 'latin' || group === 'common') continue;
    if (script && script !== group) return false;
    script = group;
  }
  if (script && /[A-Za-z]/.test(text)) return false;
  try {
    const value: unknown = JSON.parse(text);
    if (value !== null && typeof value === 'object') return true;
  } catch {
    // Not JSON: counted below.
  }
  const chars = [...text];
  const other = chars.filter((c) => !/[\p{L}\p{N}\s]/u.test(c)).length;
  return other * 4 <= chars.length;
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  // Chunked: spreading a large array into fromCharCode overflows the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** The bytes of strict, canonical Base64, else null (atob alone accepts spaces and missing padding). */
function strictBase64ToBytes(text: string): Uint8Array | null {
  if (text.length % 4 !== 0 || !BASE64.test(text)) return null;
  let bin: string;
  try {
    bin = atob(text);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // Canonical: the unused bits of the last character are zero, so writing it back gives the same text.
  return bytesToBase64(bytes) === text ? bytes : null;
}

/**
 * A stored message's body and how it was written. Base64 when the stored text is strict
 * Base64 of 8 characters or more (not a short word of letters, a number or hexadecimal
 * digits) whose bytes are valid UTF-8 without control characters (tab, CR and LF allowed),
 * and, for a body of 15 bytes or fewer, that reads as a text; the body is then the decoded
 * text. Otherwise the stored text as it is. A body read as Base64 and written back with
 * encodeQueueText gives the same stored text.
 */
export function decodeQueueText(stored: string): { body: string; encoding: QueueEncoding } {
  const asText = { body: stored, encoding: 'text' as const };
  if (stored.length < BASE64_MIN_LENGTH || PLAIN_WORD.test(stored) || NUMBER_OR_HEX.test(stored)) return asText;
  const bytes = strictBase64ToBytes(stored);
  if (!bytes) return asText;
  let body: string;
  try {
    body = utf8.decode(bytes);
  } catch {
    return asText;
  }
  if (CONTROL.test(body)) return asText;
  if (bytes.length <= SHORT_BYTES && !looksLikeShortText(body)) return asText;
  return { body, encoding: 'base64' };
}

/** The text a queue stores for a body: its UTF-8 bytes in Base64, or the text itself. */
export function encodeQueueText(body: string, encoding: QueueEncoding): string {
  return encoding === 'base64' ? bytesToBase64(encoder.encode(body)) : body;
}

/**
 * The encoding most of the messages read use, for a new message to the same queue:
 * a tie goes to Base64 (what Azure Functions reads); undefined when none was read.
 */
export function guessQueueEncoding(encodings: readonly QueueEncoding[]): QueueEncoding | undefined {
  if (encodings.length === 0) return undefined;
  let base64 = 0;
  for (const e of encodings) if (e === 'base64') base64++;
  return base64 * 2 >= encodings.length ? 'base64' : 'text';
}

/** Bytes of the stored text: UTF-8 of the body, or the length of its Base64 (4 for every 3 bytes). */
export function storedSize(body: string, encoding: QueueEncoding): number {
  const bytes = encoder.encode(body).length;
  return encoding === 'base64' ? Math.ceil(bytes / 3) * 4 : bytes;
}

/** Whether a body, written this way, fits in a queue message. */
export function fitsQueueMessage(body: string, encoding: QueueEncoding): boolean {
  return storedSize(body, encoding) <= QUEUE_MESSAGE_MAX_BYTES;
}
