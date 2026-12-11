// Acting on specific messages of a broker that only hands them out in order
// (Service Bus active messages, RabbitMQ queues): receive up to the last
// target, act on the targets, hold the others and release them at the end.

/** How the pass receives messages and tells them apart. */
export interface OrderedReceiver<M> {
  /** Up to `max` messages; resolves with [] when nothing comes within a short wait. */
  receive(max: number): Promise<M[]>;
  /** Stable identity of a message (sequence number, fingerprint…). */
  key(m: M): string;
}

export type SettleStop = 'done' | 'cancelled' | 'timeout';

/** Largest receive asked for in one go. */
export const SETTLE_RECEIVE_BATCH = 250;

/**
 * Receives in order, applying `apply` to matching messages and pushing the
 * others onto `held` (the caller releases them). Stops once every known
 * target is settled, the entity is drained, only redeliveries come back, or
 * the deadline passes.
 */
export async function settleInOrder<M>(
  rx: OrderedReceiver<M>,
  matches: (m: M) => boolean,
  held: M[],
  opts: {
    /** From a scan: stop as soon as all of these are settled. */
    targets?: Set<string>;
    /** From a scan: receivable messages not yet seen up to the last target; sizes each receive. */
    pending?: Set<string>;
    deadline: number;
    signal: AbortSignal | undefined;
    onSettled: (count: number) => void;
    apply: (m: M) => Promise<void>;
  },
): Promise<SettleStop> {
  const seen = new Set<string>();
  for (;;) {
    if (opts.targets && opts.targets.size === 0) return 'done';
    if (opts.signal?.aborted) return 'cancelled';
    if (Date.now() >= opts.deadline) return 'timeout';
    // Asking for no more than what's left before the last target keeps the
    // messages after the range from being locked (and their count bumped).
    const want = opts.pending
      ? Math.min(SETTLE_RECEIVE_BATCH, Math.max(1, opts.pending.size))
      : SETTLE_RECEIVE_BATCH;
    const batch = await rx.receive(want);
    if (batch.length === 0) return 'done';
    const toApply: M[] = [];
    let fresh = 0;
    for (const m of batch) {
      const key = rx.key(m);
      if (!seen.has(key)) {
        fresh += 1;
        seen.add(key);
      }
      opts.pending?.delete(key);
      if (matches(m)) {
        toApply.push(m);
        opts.targets?.delete(key);
      } else {
        held.push(m);
      }
    }
    await Promise.all(toApply.map(opts.apply));
    if (toApply.length > 0) opts.onSettled(toApply.length);
    // Only redeliveries of messages already seen: nothing new is reachable.
    if (fresh === 0) return 'done';
  }
}

/**
 * Of the messages a broker shows in order without receiving them, those a pass has to receive
 * to reach every target: up to the last target, included. None when a target isn't shown:
 * how far the pass must go is then unknown.
 */
export function messagesAhead(order: readonly string[], targets: ReadonlySet<string>): string[] {
  let last = -1;
  let found = 0;
  order.forEach((key, i) => {
    if (!targets.has(key)) return;
    last = i;
    found += 1;
  });
  return found === targets.size ? order.slice(0, last + 1) : [];
}

/**
 * How many other messages a pass in order takes and gives back before it has reached every
 * target: those ahead of the last target in `order` (the messages from the start, as the
 * broker hands them out). Undefined when a target isn't in `order`: how far the pass must
 * go is then unknown.
 */
export function countAhead(order: readonly string[], targets: ReadonlySet<string>): number | undefined {
  const found = new Set<string>();
  let others = 0;
  for (const key of order) {
    if (found.size === targets.size) break;
    if (targets.has(key)) found.add(key);
    else others += 1;
  }
  return found.size === targets.size ? others : undefined;
}

/** Releases held messages so they're immediately available again, in chunks. */
export async function releaseAll<M>(
  held: M[],
  release: (m: M) => Promise<void>,
  chunk = 200,
): Promise<void> {
  for (let i = 0; i < held.length; i += chunk) {
    await Promise.all(held.slice(i, i + chunk).map((m) => release(m).catch(() => undefined)));
  }
  held.length = 0;
}
