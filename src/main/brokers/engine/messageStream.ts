// Long-running message reads (live tail, load-all, timeline scans), the same
// for every broker: a provider only says how to read one page from a cursor
// and how to get the entity's counts.
import type {
  EntityNode,
  MessageDto,
  MessagePage,
  MessageStreamOptions,
  MessageStreamPhase,
} from '../../../shared/types';
import { abortableSleep, clamp } from './util';

/**
 * What a provider hands the engine for one stream. Cursors are the
 * provider's own strings (MessagePage.next); the renderer passes them back.
 */
export interface MessageSource {
  /** One page of at most `max` messages from `cursor` (undefined: the start); `next` undefined keeps the cursor. */
  read(cursor: string | undefined, max: number): Promise<MessagePage>;
  /** The entity with fresh counts; best-effort, null when unknown. */
  counts?(): Promise<EntityNode | null>;
}

export interface MessageStreamHandlers {
  /** `next` is where reading continues after this batch. */
  onBatch: (items: MessageDto[], phase: MessageStreamPhase, next: string | undefined) => void;
  onCounts: (entity: EntityNode) => void;
}

export class MessageStreams {
  private running = new Map<string, AbortController>();

  /**
   * Drains the backlog at full speed (no sleep between non-empty pages), then
   * either ends (`follow: false`) or keeps polling at `intervalMs`. Counts are
   * pushed alongside, throttled to `countsIntervalMs`, fetched without
   * holding up the reading, and best-effort (a counts failure never ends the
   * stream).
   */
  async run(
    requestId: string,
    source: MessageSource,
    start: string | undefined,
    opts: MessageStreamOptions,
    handlers: MessageStreamHandlers,
  ): Promise<{ cancelled: boolean; drained: boolean }> {
    if (this.running.has(requestId)) {
      throw new Error(`Message stream "${requestId}" is already running`);
    }
    const abort = new AbortController();
    this.running.set(requestId, abort);
    const { signal } = abort;

    const batchSize = clamp(opts.batchSize ?? 100, 10, 250);
    const intervalMs = clamp(opts.intervalMs ?? 2000, 500, 60000);
    const countsIntervalMs = clamp(opts.countsIntervalMs ?? 3000, 2000, 10000);
    const follow = !!opts.follow;

    let cursor = start;
    let phase: MessageStreamPhase = 'catchup';
    let consecutiveErrors = 0;
    let lastCountsAt = 0;
    // The counts call under way: reading goes on meanwhile (a Service Bus
    // counts call is an admin round trip, as long as a page or more).
    let countsCall: Promise<void> | null = null;

    /** Fetches the counts in the background, at most one call at a time; resolves when that call ends. */
    const pushCounts = (force = false): Promise<void> => {
      const counts = source.counts;
      if (!counts || countsCall) return countsCall ?? Promise.resolve();
      if (!force && Date.now() - lastCountsAt < countsIntervalMs) return Promise.resolve();
      lastCountsAt = Date.now();
      countsCall = (async () => {
        try {
          const entity = await counts();
          if (entity && !signal.aborted) handlers.onCounts(entity);
        } catch {
          // Counts are best-effort (e.g. the Service Bus emulator lacks admin endpoints).
        } finally {
          countsCall = null;
        }
      })();
      return countsCall;
    };

    try {
      for (;;) {
        if (signal.aborted) return { cancelled: true, drained: false };
        let page: MessagePage;
        try {
          page = await source.read(cursor, batchSize);
        } catch (err) {
          // A link closed by dispose() rejects mid-flight: that is a
          // cancellation, not a failure.
          if (signal.aborted) return { cancelled: true, drained: false };
          if (phase === 'catchup' || !follow) throw err;
          consecutiveErrors += 1;
          if (consecutiveErrors >= 5) throw err;
          await abortableSleep(intervalMs, signal);
          continue;
        }
        consecutiveErrors = 0;
        if (page.items.length > 0) {
          if (page.next !== undefined) cursor = page.next;
          if (signal.aborted) return { cancelled: true, drained: false };
          handlers.onBatch(page.items, phase, cursor);
          void pushCounts();
          // More may follow at once; a page with no cursor after it (a
          // broker that can only read a snapshot) is as far as reading goes.
          if (page.next !== undefined) continue;
        }
        if (phase === 'catchup') {
          phase = 'tail';
          // Empty marker batch lets the renderer flip from "loading
          // backlog" to "listening" exactly when the backlog is drained.
          if (follow && !signal.aborted) handlers.onBatch([], 'tail', cursor);
        }
        if (!follow) {
          // Fresh counts once everything is read, before the stream ends.
          await countsCall;
          await pushCounts(true);
          return { cancelled: signal.aborted, drained: true };
        }
        void pushCounts();
        await abortableSleep(intervalMs, signal);
      }
    } finally {
      this.running.delete(requestId);
    }
  }

  cancel(requestId: string): void {
    const abort = this.running.get(requestId);
    if (abort) {
      this.running.delete(requestId);
      abort.abort();
    }
  }

  cancelAll(): void {
    for (const abort of this.running.values()) abort.abort();
    this.running.clear();
  }
}
