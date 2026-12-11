// Takes messages off a queue (distribution mode move) and settles each one:
// how ActiveMQ deletes, dead-letters or resubmits chosen messages. A
// selector picks them, so messages ahead of them are never touched.
import type { AmqpClient, Received } from './client';

/** What becomes of a taken message: removed, dead-lettered by the broker, or handed back. */
export type Outcome = 'accept' | 'reject' | 'release';

/** Messages taken per round. */
const BATCH = 100;

export interface ConsumeOptions {
  address: string;
  selector?: string;
  /** Stop after settling this many (undefined: every match). */
  limit?: number;
  signal?: AbortSignal;
  /** Messages accepted or rejected so far, after each round. */
  onProgress?: (done: number) => void;
  handle: (r: Received) => Promise<Outcome> | Outcome;
}

export async function consume(client: AmqpClient, opts: ConsumeOptions): Promise<{ done: number; cancelled: boolean }> {
  const reader = await client.openReceiver({ address: opts.address, browse: false, selector: opts.selector });
  let done = 0;
  try {
    for (;;) {
      if (opts.signal?.aborted) return { done, cancelled: true };
      const max = opts.limit !== undefined ? Math.min(BATCH, opts.limit - done) : BATCH;
      if (max <= 0) return { done, cancelled: false };
      const { items, end } = await reader.read(max);
      for (let i = 0; i < items.length; i++) {
        const r = items[i];
        if (opts.signal?.aborted) {
          for (const rest of items.slice(i)) rest.delivery.release({ delivery_failed: false });
          opts.onProgress?.(done);
          return { done, cancelled: true };
        }
        let outcome: Outcome;
        try {
          outcome = await opts.handle(r);
        } catch (err) {
          // Not settled: handed back untouched, with the ones after it.
          for (const rest of items.slice(i)) rest.delivery.release({ delivery_failed: false });
          throw err;
        }
        if (outcome === 'accept') {
          r.delivery.accept();
          done += 1;
        } else if (outcome === 'reject') {
          r.delivery.reject({ condition: 'ridestack:dead-lettered', description: 'Moved to the dead-letter queue from Ridestack' });
          done += 1;
        } else {
          r.delivery.release({ delivery_failed: false });
        }
      }
      opts.onProgress?.(done);
      if (end) return { done, cancelled: false };
    }
  } finally {
    reader.close();
  }
}
