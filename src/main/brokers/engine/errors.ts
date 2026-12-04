// What failed in main, classified for the window (the shape: src/shared/errors.ts).
// Broker SDK errors are read by their shape only, so this file imports no SDK:
// Service Bus codes, AMQP 1.0 conditions (rhea, ActiveMQ, Artemis), AMQP 0-9-1
// reply codes (amqplib, RabbitMQ), SQL Server's and PostgreSQL's (tedious, pg), plus
// the texts Ridestack's own wrappers write.
import {
  AppError,
  encodeIpcError,
  errorChain,
  toAppError,
  type ErrorClassifier,
  type ErrorCode,
} from '../../../shared/errors';
import type { BrokerKind } from '../../../shared/types';
import { isLockTimeout, lockTimeoutText } from '../../sql/lockTimeout';

/** An error a provider throws with its code already known. */
export class BrokerError extends Error {
  constructor(
    message: string,
    readonly code: ErrorCode,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'BrokerError';
  }
}

// Azure Service Bus: ServiceBusError.code, the admin client's RestError.code, and
// the codes of core-amqp's MessagingError (found among the causes).
const SERVICE_BUS_CODES = new Map<string, ErrorCode>([
  ['UnauthorizedAccess', 'auth'],
  ['UnauthorizedRequestError', 'auth'],
  ['UnauthorizedError', 'auth'],
  ['MessagingEntityNotFound', 'notFound'],
  ['MessageEntityNotFoundError', 'notFound'],
  ['MessagingEntityNotFoundError', 'notFound'],
  ['MessageNotFound', 'notFound'],
  ['ServiceBusy', 'busy'],
  ['ServerBusyError', 'busy'],
  ['ServiceTimeout', 'timeout'],
  ['OperationTimeoutError', 'timeout'],
  ['ServiceCommunicationProblem', 'network'],
  ['ServiceCommunicationError', 'network'],
  ['ConnectionForcedError', 'network'],
  ['QuotaExceeded', 'refused'],
  ['QuotaExceededError', 'refused'],
  ['MessagingEntityAlreadyExists', 'refused'],
  ['MessageEntityAlreadyExistsError', 'refused'],
  ['MessagingEntityDisabled', 'refused'],
  ['MessageSizeExceeded', 'refused'],
  ['MessageLockLost', 'refused'],
  ['SessionLockLost', 'refused'],
  ['SessionCannotBeLocked', 'refused'],
  ['InvalidOperationError', 'refused'],
  ['ServiceError', 'refused'],
  // Azure Storage (Queue Storage's RestError.code).
  ['AuthenticationFailed', 'auth'],
  ['AuthorizationFailure', 'auth'],
  ['AuthorizationPermissionMismatch', 'auth'],
  ['AuthorizationResourceTypeMismatch', 'auth'],
  ['AuthorizationServiceMismatch', 'auth'],
  ['KeyBasedAuthenticationNotPermitted', 'auth'],
  ['InsufficientAccountPermissions', 'auth'],
  ['QueueNotFound', 'notFound'],
  ['QueueBeingDeleted', 'busy'],
  ['QueueAlreadyExists', 'refused'],
  ['PopReceiptMismatch', 'refused'],
  ['MessageTooLarge', 'refused'],
  ['RequestBodyTooLarge', 'refused'],
  ['ServerBusy', 'busy'],
  ['OperationTimedOut', 'timeout'],
  ['AccountIsDisabled', 'refused'],
]);

// AMQP 1.0 error conditions (rhea's `condition`), with Service Bus's own.
const AMQP_CONDITIONS = new Map<string, ErrorCode>([
  ['amqp:unauthorized-access', 'auth'],
  ['amqp:not-found', 'notFound'],
  ['amqp:resource-deleted', 'notFound'],
  ['amqp:resource-limit-exceeded', 'busy'],
  ['amqp:resource-locked', 'refused'],
  ['amqp:precondition-failed', 'refused'],
  ['amqp:not-allowed', 'refused'],
  ['amqp:not-implemented', 'refused'],
  ['amqp:invalid-field', 'refused'],
  ['amqp:decode-error', 'refused'],
  ['amqp:link:message-size-exceeded', 'refused'],
  ['amqp:link:stolen', 'refused'],
  ['amqp:link:detach-forced', 'network'],
  ['amqp:connection:forced', 'network'],
  ['amqp:connection:framing-error', 'network'],
  ['amqp:connection:redirect', 'network'],
  ['com.microsoft:timeout', 'timeout'],
  ['com.microsoft:server-busy', 'busy'],
  ['com.microsoft:entity-already-exists', 'refused'],
  ['com.microsoft:entity-disabled', 'refused'],
  ['com.microsoft:message-lock-lost', 'refused'],
  ['com.microsoft:session-lock-lost', 'refused'],
  ['com.microsoft:session-cannot-be-locked', 'refused'],
  ['com.microsoft:argument-out-of-range', 'refused'],
]);

// AMQP 0-9-1 reply codes (amqplib sets `code` and `classId` on channel and connection errors).
const AMQP091_CODES = new Map<number, ErrorCode>([
  [403, 'auth'], // ACCESS_REFUSED
  [404, 'notFound'], // NOT_FOUND
  [320, 'network'], // CONNECTION_FORCED
  [311, 'refused'], // CONTENT_TOO_LARGE
  [312, 'refused'], // NO_ROUTE
  [313, 'refused'], // NO_CONSUMERS
  [402, 'refused'], // INVALID_PATH
  [405, 'refused'], // RESOURCE_LOCKED
  [406, 'refused'], // PRECONDITION_FAILED
  [530, 'refused'], // NOT_ALLOWED
  [540, 'refused'], // NOT_IMPLEMENTED
  [541, 'refused'], // INTERNAL_ERROR
]);

// Microsoft Entra ID (MSAL's AuthError.errorCode): a sign-in refused, or Microsoft unreachable.
const MSAL_CODES = new Map<string, ErrorCode>([
  ['interaction_required', 'auth'],
  ['login_required', 'auth'],
  ['consent_required', 'auth'],
  ['invalid_grant', 'auth'],
  ['no_tokens_found', 'auth'],
  ['access_denied', 'auth'],
  ['network_error', 'network'],
  ['endpoints_resolution_error', 'network'],
]);

// SQL Server (tedious): ConnectionError.code, and RequestError.number (the server's error).
const TEDIOUS_CODES = new Map<string, ErrorCode>([
  ['ELOGIN', 'auth'],
  ['ESOCKET', 'network'],
  ['ETIMEOUT', 'timeout'],
  ['EINSTLOOKUP', 'network'],
  ['ECANCEL', 'refused'],
]);
const SQLSERVER_NUMBERS = new Map<number, ErrorCode>([
  [18456, 'auth'], // Login failed
  [18452, 'auth'], // untrusted domain
  [4060, 'auth'], // cannot open database requested by the login
  [916, 'auth'], // the server principal is not able to access the database
  [40615, 'network'], // Azure SQL's firewall
  [40613, 'busy'], // database not currently available
  [40501, 'busy'], // service busy
  [49918, 'busy'],
  [208, 'notFound'], // invalid object name
  [207, 'notFound'], // invalid column name
  [229, 'refused'], // permission denied on an object
  [230, 'refused'], // permission denied on a column
  [262, 'refused'], // permission denied in database (SHOWPLAN…)
  [297, 'refused'],
  [1222, 'busy'], // lock request time out
  [1205, 'busy'], // deadlock victim
  [-2, 'timeout'],
]);
// PostgreSQL (pg): DatabaseError.code is the SQLSTATE.
const POSTGRES_STATES = new Map<string, ErrorCode>([
  ['28P01', 'auth'], // invalid_password
  ['28000', 'auth'], // invalid_authorization_specification (pg_hba)
  ['42501', 'refused'], // insufficient_privilege
  ['3D000', 'notFound'], // invalid_catalog_name: no such database
  ['42P01', 'notFound'], // undefined_table
  ['42703', 'notFound'], // undefined_column
  ['3F000', 'notFound'], // invalid_schema_name
  ['57014', 'timeout'], // query_canceled (statement_timeout, or Stop)
  ['25006', 'refused'], // read_only_sql_transaction
  ['53300', 'busy'], // too_many_connections
  ['57P03', 'busy'], // cannot_connect_now
  ['40P01', 'busy'], // deadlock_detected
  ['55P03', 'busy'], // lock_not_available
]);

// Texts that carry no code: amqplib's handshake refusals, and Ridestack's own wrappers.
const MESSAGE_PATTERNS: [RegExp, ErrorCode][] = [
  // Microsoft's sign-in service: "AADSTS50076: …".
  [/\bAADSTS\d{4,6}\b/, 'auth'],
  [/\bACCESS[-_]REFUSED\b/, 'auth'],
  [/user name or password was refused/i, 'auth'],
  [/\bNOT_FOUND - no (?:queue|exchange)\b/, 'notFound'],
  [/: no answer within \d+ s\.$/, 'timeout'],
];

/** One error of a chain, from what the brokers' SDKs and Ridestack's providers throw. */
const classifyBroker: ErrorClassifier = (e) => {
  if (e instanceof BrokerError) return e.code;
  if (!e || typeof e !== 'object') return undefined;
  if (isLockTimeout(e)) return 'busy';
  const o = e as { code?: unknown; condition?: unknown; classId?: unknown; message?: unknown; errorCode?: unknown };
  if (typeof o.errorCode === 'string') {
    const code = MSAL_CODES.get(o.errorCode);
    if (code) return code;
  }
  if (typeof o.code === 'string') {
    const code = SERVICE_BUS_CODES.get(o.code) ?? AMQP_CONDITIONS.get(o.code);
    if (code) return code;
    const name = (e as { name?: unknown }).name;
    if (name === 'ConnectionError' || name === 'RequestError') {
      const tedious = TEDIOUS_CODES.get(o.code);
      if (tedious) return tedious;
    }
    if (/^[0-9A-Z]{5}$/.test(o.code) && typeof (e as { severity?: unknown }).severity === 'string') {
      const pg = POSTGRES_STATES.get(o.code);
      if (pg) return pg;
      // Classes 42 (syntax, names) and 22 (data): what was written is refused.
      if (/^(42|22|23|2B|0A)/.test(o.code)) return 'refused';
    }
  }
  const number = (e as { number?: unknown }).number;
  if (typeof number === 'number' && (e as { name?: unknown }).name === 'RequestError') {
    return SQLSERVER_NUMBERS.get(number) ?? 'refused';
  }
  if (typeof o.condition === 'string') {
    const code = AMQP_CONDITIONS.get(o.condition);
    if (code) return code;
  }
  if (typeof o.code === 'number' && typeof o.classId === 'number') {
    const code = AMQP091_CODES.get(o.code);
    if (code) return code;
  }
  const message = typeof o.message === 'string' ? o.message : '';
  for (const [pattern, code] of MESSAGE_PATTERNS) if (pattern.test(message)) return code;
  return undefined;
};

const MAIN_CLASSIFIERS: readonly ErrorClassifier[] = [classifyBroker];

/** Anything thrown in main, classified. */
export function toMainError(err: unknown, op: string, broker?: BrokerKind): AppError {
  const classified = toAppError(err, { op, broker, classifiers: MAIN_CLASSIFIERS, origin: 'main' });
  // A read that gave up on a lock (SQL Server 1222, PostgreSQL 55P03): what happened, not the engine's line (it stays in the causes).
  const lock = classified.code === 'busy' && !(err instanceof AppError) ? lockTimeoutText(errorChain(err)) : undefined;
  const appError = lock ? new AppError({ ...classified.toDto(), message: lock }) : classified;
  // Bugs show in the terminal of a development build too.
  if (appError.code === 'bug') console.error(`[${appError.id}] ${op}:`, err);
  return appError;
}

/**
 * What an ipcMain.handle listener throws: Electron passes only an error's
 * message to the window, so the classified error rides in it.
 */
export function ipcFailure(err: unknown, op: string, broker?: BrokerKind): Error {
  return new Error(encodeIpcError(toMainError(err, op, broker).toDto()));
}
