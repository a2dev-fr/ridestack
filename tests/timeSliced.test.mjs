// A list made in slices of the event loop's time (src/shared/timeSliced.ts), with a clock of its own.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SlicedList } from '../src/shared/timeSliced.ts';

/** Each item takes `cost` ms; a turn of the event loop runs when the test says so. */
function clock() {
  const c = {
    time: 0,
    waiting: [],
    now: () => c.time,
    later: (run) => {
      const entry = { run, live: true };
      c.waiting.push(entry);
      return () => {
        entry.live = false;
      };
    },
    /** One turn: runs what is waiting, and says whether something was. */
    turn: () => {
      const batch = c.waiting.splice(0);
      let ran = false;
      for (const e of batch)
        if (e.live) {
          ran = true;
          e.run();
        }
      return ran;
    },
    pending: () => c.waiting.filter((e) => e.live).length,
  };
  return c;
}

const make = (c, cost, seen) => (i) => {
  c.time += cost;
  seen?.push(i);
  return `item ${i}`;
};

describe('a list made in slices', () => {
  it('makes what a slice allows at once, and the rest in turns', () => {
    const c = clock();
    const list = new SlicedList(10, make(c, 5), c, 12);
    assert.deepEqual(list.getSnapshot(), { items: [], done: false });
    list.prime();
    // 12 ms of budget, 5 ms an item: the slice stops after the item that passes it.
    assert.equal(list.getSnapshot().items.length, 3);
    assert.equal(list.getSnapshot().done, false);
    assert.equal(c.pending(), 0, 'nobody reads: nothing waits');
    let turns = 0;
    list.subscribe(() => {});
    while (c.turn()) turns++;
    assert.equal(list.getSnapshot().done, true);
    assert.deepEqual(list.getSnapshot().items, Array.from({ length: 10 }, (_, i) => `item ${i}`));
    assert.equal(turns, 3);
  });

  it('is whole at once when it is short', () => {
    const c = clock();
    const list = new SlicedList(3, make(c, 1), c, 12);
    list.prime();
    assert.equal(list.getSnapshot().done, true);
    assert.equal(c.pending(), 0);
  });

  it('tells its readers at each slice, with a new snapshot', () => {
    const c = clock();
    const list = new SlicedList(6, make(c, 10), c, 12);
    const snapshots = [list.getSnapshot()];
    list.subscribe(() => snapshots.push(list.getSnapshot()));
    assert.equal(list.getSnapshot(), snapshots[0], 'the same object until it changes');
    while (c.turn());
    assert.equal(snapshots.length, 4);
    assert.deepEqual(snapshots.map((s) => s.items.length), [0, 2, 4, 6]);
    assert.ok(snapshots.every((s, i) => i === 0 || s !== snapshots[i - 1]));
  });

  it('pauses when the last reader leaves, and goes on when one comes back', () => {
    const c = clock();
    const seen = [];
    const list = new SlicedList(8, make(c, 10, seen), c, 12);
    const stop = list.subscribe(() => {});
    c.turn();
    assert.equal(seen.length, 2);
    stop();
    assert.equal(c.pending(), 0);
    assert.equal(c.turn(), false);
    assert.equal(seen.length, 2, 'no reader, no work');
    const again = list.subscribe(() => {});
    while (c.turn());
    again();
    assert.equal(list.getSnapshot().done, true);
    assert.deepEqual(seen, [0, 1, 2, 3, 4, 5, 6, 7], 'each item made once');
  });

  it('keeps going while one reader is left', () => {
    const c = clock();
    const list = new SlicedList(6, make(c, 10), c, 12);
    const first = list.subscribe(() => {});
    const second = list.subscribe(() => {});
    first();
    while (c.turn());
    second();
    assert.equal(list.getSnapshot().done, true);
  });

  it('stops at an item that throws, and says why', () => {
    const c = clock();
    const list = new SlicedList(
      5,
      (i) => {
        c.time += 1;
        if (i === 2) throw new Error('bad column');
        return i;
      },
      c,
      12,
    );
    list.prime();
    const state = list.getSnapshot();
    assert.deepEqual(state.items, [0, 1]);
    assert.equal(state.done, true);
    assert.equal(state.error.message, 'bad column');
    list.subscribe(() => {});
    assert.equal(c.pending(), 0);
  });

  it('is done with nothing to make', () => {
    const c = clock();
    const list = new SlicedList(0, () => {
      throw new Error('never');
    }, c);
    assert.deepEqual(list.getSnapshot(), { items: [], done: true });
    list.subscribe(() => {});
    assert.equal(c.pending(), 0);
  });
});
