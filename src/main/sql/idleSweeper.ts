// Closes what stays unused: the connections a SQL driver keeps beside the tree's (PostgreSQL's long,
// data, console and write connections, Stop's own) cost a session each on the server, and a managed
// server allows few. A call marks its slot busy while it runs or waits; a slot idle for `afterMs` is
// handed to `onIdle`, whoever uses it next opens a new one. Pure, no imports (tests/sqlIdleSweeper.test.mjs).

/** How long a connection may stay unused before it is closed. */
export const IDLE_CLOSE_MS = 5 * 60 * 1000;

export interface IdleSlot {
  /** Calls running or waiting on it: a slot is never closed while there is one. */
  busy: number;
  /** When it was last needed, by the sweeper's clock. */
  last: number;
}

/** The sweeper's clock and its repeating timer, replaced by a fake one in tests. */
export interface IdleClock {
  now(): number;
  every(ms: number, fn: () => void): { stop(): void };
}

/** The real one: its timer never keeps the process alive. */
export const realClock: IdleClock = {
  now: () => Date.now(),
  every(ms, fn) {
    const timer = setInterval(fn, ms);
    timer.unref();
    return { stop: () => clearInterval(timer) };
  },
};

export class IdleSweeper<S extends IdleSlot> {
  private readonly slots = new Set<S>();
  private timer: { stop(): void } | null = null;
  private readonly onIdle: (slot: S) => void;
  private readonly afterMs: number;
  private readonly clock: IdleClock;

  // Plain fields, no parameter properties: Node strips the types of this module for its tests.
  constructor(onIdle: (slot: S) => void, afterMs = IDLE_CLOSE_MS, clock: IdleClock = realClock) {
    this.onIdle = onIdle;
    this.afterMs = afterMs;
    this.clock = clock;
  }

  /** Watches a slot that is open and unused from now on. */
  add(slot: S): void {
    slot.last = this.clock.now();
    this.slots.add(slot);
    this.timer ??= this.clock.every(Math.min(60_000, Math.max(1000, this.afterMs / 2)), () => this.sweep());
  }

  /** The slot is gone (closed, dropped): nothing to watch. */
  delete(slot: S): void {
    this.slots.delete(slot);
    this.stopWhenEmpty();
  }

  /** A call starts on the slot, or waits for it. */
  begin(slot: S): void {
    slot.busy++;
  }

  /** That call is over: the slot counts as unused from now. */
  end(slot: S): void {
    slot.busy = Math.max(0, slot.busy - 1);
    slot.last = this.clock.now();
  }

  /** Hands over the slots unused for `afterMs`, leaving the watch first so a new call finds none. Returns how many. */
  sweep(): number {
    const now = this.clock.now();
    let closed = 0;
    for (const slot of [...this.slots]) {
      if (slot.busy > 0 || now - slot.last < this.afterMs) continue;
      this.slots.delete(slot);
      closed++;
      this.onIdle(slot);
    }
    this.stopWhenEmpty();
    return closed;
  }

  /** Stops watching, and the timer. */
  dispose(): void {
    this.slots.clear();
    this.stopWhenEmpty();
  }

  private stopWhenEmpty(): void {
    if (this.slots.size > 0 || !this.timer) return;
    this.timer.stop();
    this.timer = null;
  }
}
