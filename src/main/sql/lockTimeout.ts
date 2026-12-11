// A read that gave up waiting for a lock (SQL Server's LOCK_TIMEOUT, PostgreSQL's lock_timeout), in
// words that say what happened. The drivers tag the error with how long they waited (`lockWaitMs`);
// brokers/engine/errors.ts words it. Pure, no imports (tests/sqlServerPerf.test.mjs).

/** SQL Server error 1222: "Lock request time out period exceeded". */
const SQLSERVER_LOCK_TIMEOUT = 1222;
/** PostgreSQL's SQLSTATE 55P03, lock_not_available. */
const POSTGRES_LOCK_TIMEOUT = '55P03';

/** One error that is a lock timeout. tedious' RequestError is named "Error" (its class is RequestError, its code EREQUEST). */
export function isLockTimeout(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const o = e as { name?: unknown; number?: unknown; code?: unknown; severity?: unknown };
  if (o.number === SQLSERVER_LOCK_TIMEOUT && (o.code === 'EREQUEST' || o.name === 'RequestError')) return true;
  return o.code === POSTGRES_LOCK_TIMEOUT && typeof o.severity === 'string';
}

/** Tags the lock timeout in `err` (or among an AggregateError's errors) with the time the connection waited. */
export function tagLockTimeout<T>(err: T, waitedMs: number): T {
  const inner = (err as { errors?: unknown } | null)?.errors;
  for (const e of [err, ...(Array.isArray(inner) ? inner : [])]) {
    if (isLockTimeout(e)) (e as { lockWaitMs?: number }).lockWaitMs = waitedMs;
  }
  return err;
}

/** The words for a lock timeout found in an error chain (the error and its causes), or undefined when there is none. */
export function lockTimeoutText(chain: unknown[]): string | undefined {
  const found = chain.find(isLockTimeout);
  if (!found) return undefined;
  const waited = chain
    .map((e) => (e as { lockWaitMs?: unknown } | null)?.lockWaitMs)
    .find((ms): ms is number => typeof ms === 'number' && ms > 0);
  const how = waited ? `Ridestack waited ${Math.round(waited / 100) / 10} s for it, then stopped so nothing else is held up.` : 'Ridestack stopped waiting for it, so nothing else is held up.';
  return `Another session holds a lock this read needs. ${how} Try again in a moment, or look in Activity for the session that blocks it.`;
}
