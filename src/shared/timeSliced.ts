// A list made one item after another in slices of the event loop's time, so a long piece of work
// (the Statistics of fifty columns) never holds the window for more than a slice: the items so
// far are what readers see, and the work goes on only while somebody reads. Pure
// (tests/timeSliced.test.mjs).

export interface SliceClock {
  now(): number;
  /** Runs `run` in a later turn of the event loop; returns what cancels it. */
  later(run: () => void): () => void;
}

export const eventLoopClock: SliceClock = {
  now: () => performance.now(),
  later: (run) => {
    const timer = setTimeout(run, 0);
    return () => clearTimeout(timer);
  },
};

export interface SlicedState<T> {
  items: readonly T[];
  done: boolean;
  /** What made an item throw: the work stops there. */
  error?: unknown;
}

export class SlicedList<T> {
  private state: SlicedState<T>;
  private readonly listeners = new Set<() => void>();
  private cancel: (() => void) | null = null;
  private readonly count: number;
  private readonly make: (index: number) => T;
  private readonly clock: SliceClock;
  private readonly budgetMs: number;

  constructor(count: number, make: (index: number) => T, clock: SliceClock = eventLoopClock, budgetMs = 12) {
    this.count = count;
    this.make = make;
    this.clock = clock;
    this.budgetMs = budgetMs;
    this.state = { items: [], done: count <= 0 };
  }

  /** The items made so far: the same object until the next slice. */
  getSnapshot = (): SlicedState<T> => this.state;

  /** Readers keep the work going; with none left it pauses, and goes on when one comes back. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.state.done && !this.cancel) this.cancel = this.clock.later(() => this.slice());
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && this.cancel) {
        this.cancel();
        this.cancel = null;
      }
    };
  };

  /** Makes the first items at once, up to one slice: a short list is whole before its first render. */
  prime(): void {
    this.slice();
  }

  private slice(): void {
    this.cancel?.();
    this.cancel = null;
    if (this.state.done) return;
    const items = this.state.items.slice();
    const start = this.clock.now();
    try {
      do items.push(this.make(items.length));
      while (items.length < this.count && this.clock.now() - start < this.budgetMs);
      this.state = { items, done: items.length >= this.count };
    } catch (error) {
      this.state = { items, done: true, error };
    }
    for (const listener of [...this.listeners]) listener();
    if (!this.state.done && this.listeners.size > 0) this.cancel = this.clock.later(() => this.slice());
  }
}
