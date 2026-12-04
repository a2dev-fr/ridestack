// Errors the app shows, as one shape on both sides of IPC. Main classifies what
// failed (src/main/brokers/engine/errors.ts) and sends an AppErrorDto; the window
// rebuilds an AppError from it (src/renderer/electronApi.ts). No Node or Electron
// imports here: the renderer and the preload bundle this file too.
import type { BrokerKind } from './types';

/**
 * What went wrong, as far as the user is concerned. Every code but `bug` is
 * expected: the environment, the broker or the user's input, not Ridestack.
 */
export type ErrorCode =
  | 'auth' // the broker refused the credentials or the rights
  | 'network' // nothing answered: DNS, refused connection, TLS, VPN
  | 'notFound' // the entity (or message) isn't there any more
  | 'busy' // the broker asked to slow down (throttling, 429, 503)
  | 'timeout' // no answer in time
  | 'refused' // the broker (or Ridestack) said no to this request
  | 'bug'; // unexpected: an error in Ridestack itself

export const ERROR_CODES: readonly ErrorCode[] = ['auth', 'network', 'notFound', 'busy', 'timeout', 'refused', 'bug'];

/** Where error reports go: "Email support" in the Error details dialog. */
export const SUPPORT_EMAIL = 'support@ridestack.dev';

/** One error of a cause chain (the outer one first). */
export interface ErrorCause {
  name: string;
  /** The SDK's or the system's code: "UnauthorizedAccess", "ECONNREFUSED", "403"… */
  code?: string;
  message: string;
}

export interface AppErrorDto {
  /** "BR-7F3K2Q": one per occurrence, what support asks for. */
  id: string;
  code: ErrorCode;
  /** What was being done: the IPC call ("peekMessages", "conn:connect") or a step of the window ("render"). */
  op: string;
  broker?: BrokerKind;
  /** The text to show: the broker's own words, without any IPC prefix. */
  message: string;
  causes: ErrorCause[];
  /** Where it was thrown (main's stack for an IPC call). */
  stack?: string;
  /** Which process it was thrown in. */
  origin?: 'main' | 'window';
  /** busy: when the broker said to try again. */
  retryAfterMs?: number;
  /** When it happened, ms since the epoch. */
  at: number;
}

/** An error with its classification; what the window's hooks catch. */
export class AppError extends Error implements AppErrorDto {
  readonly id: string;
  readonly code: ErrorCode;
  readonly op: string;
  readonly broker?: BrokerKind;
  readonly causes: ErrorCause[];
  readonly retryAfterMs?: number;
  readonly origin?: 'main' | 'window';
  readonly at: number;

  constructor(dto: AppErrorDto) {
    super(dto.message);
    this.name = 'AppError';
    this.id = dto.id;
    this.code = dto.code;
    this.op = dto.op;
    this.broker = dto.broker;
    this.causes = dto.causes;
    this.retryAfterMs = dto.retryAfterMs;
    this.origin = dto.origin;
    this.at = dto.at;
    // Where it was thrown, never where it was rebuilt: no stack is better than a wrong one.
    this.stack = dto.stack;
  }

  /** An unexpected error: the only kind whose report is pushed forward. */
  get isBug(): boolean {
    return this.code === 'bug';
  }

  toDto(): AppErrorDto {
    return {
      id: this.id,
      code: this.code,
      op: this.op,
      broker: this.broker,
      message: this.message,
      causes: this.causes,
      stack: this.stack,
      retryAfterMs: this.retryAfterMs,
      origin: this.origin,
      at: this.at,
    };
  }
}

// Crockford's base 32: no I, L, O or U, so an ID read aloud or retyped stays right.
const ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A new error ID, "BR-" and 6 characters. */
export function newErrorId(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  let id = '';
  for (const b of bytes) id += ID_ALPHABET[b % 32];
  return `BR-${id}`;
}

const MAX_CAUSES = 5;
const MAX_MESSAGE = 2_000;

/** The message of anything thrown. */
function rawMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return String(err);
}

const IPC_PREFIX = /^(?:Error: )?Error invoking remote method '[^']+':\s*(?:[A-Za-z]*Error:\s*)?/;

/** Takes off what Electron adds to an IPC failure ("Error invoking remote method 'x': Error: "). */
export function stripIpcPrefix(message: string): string {
  return message.replace(IPC_PREFIX, '');
}

/** The text to show for anything thrown: its message, without IPC prefixes. */
export function errorText(err: unknown): string {
  return stripIpcPrefix(rawMessage(err)).slice(0, MAX_MESSAGE);
}

/** The error and its causes (`cause`, and the errors of an AggregateError), the outer one first. */
export function errorChain(err: unknown): unknown[] {
  const chain: unknown[] = [];
  const queue: unknown[] = [err];
  while (queue.length && chain.length < MAX_CAUSES) {
    const e = queue.shift();
    if (e == null || chain.includes(e)) continue;
    chain.push(e);
    if (typeof e === 'object') {
      const inner = e as { cause?: unknown; errors?: unknown };
      if (inner.cause != null) queue.push(inner.cause);
      if (Array.isArray(inner.errors)) queue.push(...inner.errors.slice(0, MAX_CAUSES));
    }
  }
  return chain;
}

function causeOf(e: unknown): ErrorCause {
  const o = (e && typeof e === 'object' ? e : {}) as { name?: unknown; code?: unknown; condition?: unknown };
  const code = o.code ?? o.condition;
  return {
    name: typeof o.name === 'string' ? o.name : typeof e,
    code: typeof code === 'string' || typeof code === 'number' ? String(code) : undefined,
    message: rawMessage(e).slice(0, MAX_MESSAGE),
  };
}

// System error codes (Node, undici, Electron's net) that mean nothing answered.
const NETWORK_CODES = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'EHOSTUNREACH', 'EHOSTDOWN',
  'ENETUNREACH', 'ENETDOWN', 'EPIPE', 'EPROTO', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT',
  'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_SSL_WRONG_VERSION_NUMBER',
]);
const TIMEOUT_CODES = new Set(['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);
// The system calls of a connection: one of them failing means the broker wasn't reached.
const SOCKET_CALLS = new Set(['connect', 'getaddrinfo', 'read', 'write']);

/**
 * A system error an SDK gave a code of its own: core-amqp's MessagingError keeps
 * `syscall` and `errno` but sets `code` to "GeneralError", and its message
 * ("ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:5671") still starts with the system code.
 */
function recodedSystemError(o: { code?: unknown; syscall?: unknown; errno?: unknown }, message: string): ErrorCode | undefined {
  if (typeof o.syscall !== 'string' || typeof o.errno !== 'number') return undefined;
  const system = /^([A-Z][A-Z0-9_]+):/.exec(message)?.[1];
  if (system && TIMEOUT_CODES.has(system)) return 'timeout';
  if (system && NETWORK_CODES.has(system)) return 'network';
  return SOCKET_CALLS.has(o.syscall) ? 'network' : undefined;
}

/** An HTTP status as a code: the management APIs, Jolokia, the Ridestack service. */
export function httpStatusCode(status: number): ErrorCode | undefined {
  if (!Number.isInteger(status) || status < 400 || status > 599) return undefined;
  if (status === 401 || status === 403 || status === 407) return 'auth';
  if (status === 404 || status === 410) return 'notFound';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 429 || status === 503) return 'busy';
  if (status === 502) return 'network';
  return 'refused';
}

/** One error of a chain, from shapes every side knows: system codes, HTTP statuses, names. */
function classifyOne(e: unknown): ErrorCode | undefined {
  if (e instanceof AppError) return e.code;
  if (!e || typeof e !== 'object') return undefined;
  const o = e as { name?: unknown; code?: unknown; status?: unknown; statusCode?: unknown; message?: unknown; syscall?: unknown; errno?: unknown };
  if (typeof o.code === 'string') {
    if (NETWORK_CODES.has(o.code)) return 'network';
    if (TIMEOUT_CODES.has(o.code)) return 'timeout';
  }
  if (o.name === 'TimeoutError') return 'timeout';
  const status = typeof o.statusCode === 'number' ? o.statusCode : typeof o.status === 'number' ? o.status : undefined;
  if (status !== undefined) {
    const byStatus = httpStatusCode(status);
    if (byStatus) return byStatus;
  }
  const message = typeof o.message === 'string' ? o.message : '';
  const recoded = recodedSystemError(o, message);
  if (recoded) return recoded;
  // Chromium's network stack (Electron's net, fetch in the window).
  if (/\bnet::ERR_(?:TIMED_OUT|CONNECTION_TIMED_OUT)\b/.test(message)) return 'timeout';
  if (/\bnet::ERR_[A-Z_]+/.test(message)) return 'network';
  if (o.name === 'TypeError' && /^(?:fetch failed|Failed to fetch)$/.test(message)) return 'network';
  // The Service Bus SDK refuses a message's fields with a TypeError: the user's input, not a bug.
  if (o.name === 'TypeError' && /^The fields? '[^']+'(?: and '[^']+')? (?:cannot|must|should) /.test(message)) return 'refused';
  return undefined;
}

/** A classifier: the code of one error of a chain, or undefined when it can't tell. */
export type ErrorClassifier = (e: unknown) => ErrorCode | undefined;

// Errors that come from code that is wrong, not from the environment. Not
// SyntaxError: at run time it comes from parsing input (JSON.parse of a file).
const PROGRAMMING_ERRORS = new Set(['TypeError', 'ReferenceError', 'RangeError', 'EvalError']);

/**
 * The code of an error, from its whole chain (the outer error first; `classifiers`
 * before the shapes every side knows). An error nothing recognizes is a `bug` when
 * it's a programming error, else `refused`: a plain Error is most often a refusal
 * Ridestack or the broker worded ("Not connected", "A purge is already running").
 */
export function classifyError(err: unknown, classifiers: readonly ErrorClassifier[] = []): ErrorCode {
  const chain = errorChain(err);
  for (const e of chain) {
    for (const classify of [...classifiers, classifyOne]) {
      const code = classify(e);
      if (code) return code;
    }
  }
  const name = err && typeof err === 'object' ? (err as { name?: unknown }).name : undefined;
  return typeof name === 'string' && PROGRAMMING_ERRORS.has(name) ? 'bug' : 'refused';
}

/** "Please wait 8 seconds" and the like, in a busy broker's answer. */
function retryAfterOf(chain: unknown[]): number | undefined {
  for (const e of chain) {
    const o = (e && typeof e === 'object' ? e : {}) as { retryAfterMs?: unknown; retryAfterInMs?: unknown };
    const ms = typeof o.retryAfterMs === 'number' ? o.retryAfterMs : typeof o.retryAfterInMs === 'number' ? o.retryAfterInMs : undefined;
    if (ms !== undefined && ms > 0) return ms;
    const m = /\bwait (\d{1,4}) seconds?\b/i.exec(rawMessage(e));
    if (m) return Number(m[1]) * 1000;
  }
  return undefined;
}

export interface ToAppErrorOptions {
  op: string;
  broker?: BrokerKind;
  classifiers?: readonly ErrorClassifier[];
  /** Known already: no classification. */
  code?: ErrorCode;
  origin?: 'main' | 'window';
}

/** Anything thrown, as an AppError (an AppError stays as it is). */
export function toAppError(err: unknown, options: ToAppErrorOptions): AppError {
  if (err instanceof AppError) return err;
  const chain = errorChain(err);
  const code = options.code ?? classifyError(err, options.classifiers);
  return new AppError({
    id: newErrorId(),
    code,
    op: options.op,
    broker: options.broker,
    // An error without words of its own (an AggregateError of refused connections) speaks through its cause.
    message: chain.map(errorText).find((text) => text !== '' && text !== '[object Object]') ?? 'Unknown error',
    causes: chain.map(causeOf),
    stack: err instanceof Error ? err.stack : undefined,
    retryAfterMs: code === 'busy' ? retryAfterOf(chain) : undefined,
    origin: options.origin,
    at: Date.now(),
  });
}

/** The first position of a stack ("main.js:23544:31"): where it broke, in the built code. */
export function errorWhere(error: Pick<AppErrorDto, 'stack'>): string | undefined {
  const m = /([\w.-]+\.(?:js|mjs|cjs|ts|tsx)):(\d+):(\d+)/.exec(error.stack ?? '');
  return m ? `${m[1]}:${m[2]}:${m[3]}` : undefined;
}

/**
 * An error's signature: the same failure in the same place gives the same 8
 * characters (code, operation, error class, first position), never a text.
 * What the error statistics count, and what a report carries to match them.
 */
export function errorFingerprint(error: Pick<AppErrorDto, 'code' | 'op' | 'causes' | 'stack'>): string {
  const source = [error.code, error.op, error.causes[0]?.name ?? '', error.causes[0]?.code ?? '', errorWhere(error) ?? ''].join('|');
  // FNV-1a, 32 bits.
  let hash = 0x811c9dc5;
  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function isAppErrorDto(value: unknown): value is AppErrorDto {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<AppErrorDto>;
  return (
    typeof v.id === 'string' &&
    typeof v.message === 'string' &&
    typeof v.op === 'string' &&
    typeof v.at === 'number' &&
    Array.isArray(v.causes) &&
    ERROR_CODES.includes(v.code as ErrorCode)
  );
}

// An IPC failure carries its AppErrorDto in its message, after this mark: Electron
// passes only the message of an error thrown by an ipcMain.handle listener.
const IPC_MARK = '[ridestack-error]';

/** The message main throws for an IPC failure. */
export function encodeIpcError(dto: AppErrorDto): string {
  return IPC_MARK + JSON.stringify(dto);
}

/** The AppErrorDto in an IPC failure's message, or null for any other message. */
export function decodeIpcError(message: string): AppErrorDto | null {
  const at = message.indexOf(IPC_MARK);
  if (at < 0) return null;
  try {
    const dto: unknown = JSON.parse(message.slice(at + IPC_MARK.length));
    return isAppErrorDto(dto) ? dto : null;
  } catch {
    return null;
  }
}

/**
 * A failed IPC call as an AppError: the one main sent, or, for a handler that threw
 * a plain error, its message cleaned and classified here.
 */
export function fromIpcFailure(err: unknown, op: string): AppError {
  if (err instanceof AppError) return err;
  const message = rawMessage(err);
  const dto = decodeIpcError(message);
  if (dto) return new AppError(dto);
  // The remote error's name survives only in the prefix: "…method 'x': TypeError: …".
  const remoteName = /Error invoking remote method '[^']+':\s*(\w*Error):/.exec(message)?.[1];
  return toAppError(err, { op, code: remoteName && PROGRAMMING_ERRORS.has(remoteName) ? 'bug' : undefined });
}
