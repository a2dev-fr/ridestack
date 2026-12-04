// The small pure parts of SQL Server's driver (sqlServer.ts), tested apart
// (tests/sqlServerPerf.test.mjs): imports are types only, so Node can load this file as it is.
import type { SqlToken } from '../../shared/sqlClassify';

/** Every text parameter is declared nvarchar(4000): a length a value, and the server caches one plan per length. */
export const PARAM_CHARS = 4000;

/**
 * tedious' options for a text parameter. Longer than PARAM_CHARS no length is given: tedious then
 * declares nvarchar(max) (and sends it that way), the same plan for all of them.
 */
export function paramOptions(value: string | null): { length: number } | undefined {
  return value !== null && value.length > PARAM_CHARS ? undefined : { length: PARAM_CHARS };
}

/** The tree's reads give up on a lock after this long (the Data tab's: DATA_LOCK_TIMEOUT_MS): no one holds a window's listing for 30 s. */
export const TREE_LOCK_TIMEOUT_MS = 5_000;
export const DATA_LOCK_TIMEOUT_MS = 10_000;

/** A console, change or Data tab connection nothing has asked anything of for this long is closed (a full TCP, TLS and login to open again). */
export const IDLE_CLOSE_MS = 5 * 60_000;

/** What IdleGuard needs of a clock: Node's, or a test's. */
export interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const nodeTimers: Timers = {
  set: (fn, ms) => {
    const handle = setTimeout(fn, ms) as unknown as { unref?: () => void };
    handle.unref?.();
    return handle;
  },
  clear: (handle) => clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
};

/**
 * Says when a connection has been idle long enough to close. A request being queued or running
 * (`begin` … `end`) keeps it busy, and it is armed only once nothing is: an idle close never
 * meets a request, an open transaction or the options a run has set (each of those lives inside
 * one request's turn, and is reset at its end).
 */
export class IdleGuard {
  private readonly idleMs: number;
  private readonly onIdle: () => void;
  private readonly timers: Timers;
  private pending = 0;
  private armed = false;
  private stopped = false;
  private handle: unknown;

  constructor(idleMs: number, onIdle: () => void, timers: Timers = nodeTimers) {
    this.idleMs = idleMs;
    this.onIdle = onIdle;
    this.timers = timers;
  }

  /** A request is queued or starts. */
  begin(): void {
    this.pending++;
    this.disarm();
  }

  /** A request is done (settled, whatever came of it). */
  end(): void {
    if (this.pending > 0) this.pending--;
    this.arm();
  }

  /** Starts counting, once nothing is queued (a connection just opened). */
  arm(): void {
    if (this.stopped || this.armed || this.pending > 0) return;
    this.armed = true;
    this.handle = this.timers.set(() => {
      this.armed = false;
      // A request that came in the meantime, or a stop: nothing to close.
      if (this.stopped || this.pending > 0) return;
      this.stopped = true;
      this.onIdle();
    }, this.idleMs);
  }

  /** The connection is closed (or being): no timer is left. */
  stop(): void {
    this.stopped = true;
    this.disarm();
  }

  private disarm(): void {
    if (!this.armed) return;
    this.armed = false;
    this.timers.clear(this.handle);
  }
}

/** A parameter as the literal of an estimated plan: quoted text, or a NULL that has a type. */
function literalOf(value: string | null): string {
  return value === null ? 'CAST(NULL AS nvarchar(4000))' : `N'${value.replace(/'/g, "''")}'`;
}

/**
 * The text with its parameters (@p0, @p1…) written as literals, outside strings, comments and
 * quoted names (`tokens`: tokenize('sqlserver', sql)). The estimated plan of a batch doesn't know
 * the value a DECLAREd variable is given, so it estimates from the column's average (density);
 * the page, run through sp_executesql, is compiled for its values. A literal is estimated from
 * the histogram, like a sniffed parameter. Null when it can't be done (a @pN with no value).
 */
export function inlineParameters(sql: string, params: (string | null)[], tokens: SqlToken[]): string | null {
  let out = '';
  let from = 0;
  for (const token of tokens) {
    if (token.kind !== 'variable') continue;
    const m = /^@p(\d+)$/i.exec(token.text);
    if (!m) continue;
    const index = Number(m[1]);
    if (index >= params.length) return null;
    out += sql.slice(from, token.start) + literalOf(params[index]);
    from = token.end;
  }
  return out + sql.slice(from);
}
