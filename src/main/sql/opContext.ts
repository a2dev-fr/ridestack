// Cancellation tracking across async SQL operations using AsyncLocalStorage.
// Dependency-free (Node built-ins only) so `npm test` can test it directly.
import { AsyncLocalStorage } from 'node:async_hooks';

export class SqlCancelledError extends Error {
  readonly code = 'refused' as const;

  constructor() {
    super('Stopped.');
    this.name = 'SqlCancelledError';
  }
}

export const sqlOpContext = new AsyncLocalStorage<string>();

const activeOpCancels = new Map<string, Set<() => void>>();
const cancelledOpIds = new Set<string>();

export function isOpCancelled(opId: string | undefined): boolean {
  return !!opId && cancelledOpIds.has(opId);
}

/** Registers a cancel callback for `opId`. Fires immediately if `opId` was already cancelled. */
export function registerOpCancel(opId: string | undefined, fn: () => void): () => void {
  if (!opId) return () => undefined;
  let set = activeOpCancels.get(opId);
  if (!set) {
    set = new Set();
    activeOpCancels.set(opId, set);
  }
  set.add(fn);
  if (cancelledOpIds.has(opId)) {
    try {
      fn();
    } catch {
      // Best-effort cancellation.
    }
  }
  return () => {
    const current = activeOpCancels.get(opId);
    if (!current) return;
    current.delete(fn);
    if (current.size === 0) activeOpCancels.delete(opId);
  };
}

/** Marks `opId` cancelled and invokes any registered cancel callbacks. */
export function cancelSqlOp(opId: string): void {
  cancelledOpIds.add(opId);
  const set = activeOpCancels.get(opId);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn();
    } catch {
      // Best-effort cancellation.
    }
  }
}

/** Runs `fn` with `opId` bound in AsyncLocalStorage, cleaning up cancellation state afterwards. */
export async function runInSqlOp<T>(opId: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await sqlOpContext.run(opId, fn);
  } finally {
    activeOpCancels.delete(opId);
    cancelledOpIds.delete(opId);
  }
}
