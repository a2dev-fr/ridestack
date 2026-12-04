// Which rows and columns a scroller shows, and how the rest is left out (src/renderer/components/sql/gridWindow.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { COLUMN_WINDOW_MIN, columnOffsets, columnRange, rowRange, runs, sameRange } from '../src/renderer/components/sql/gridWindow.ts';

describe('rowRange', () => {
  it('shows the rows in view and some more on each side', () => {
    // 29 px rows, a 300 px viewport scrolled 580 px: rows 20 … 30 are in view.
    assert.deepEqual(rowRange(580, 300, 29, 5000, 0), { start: 20, end: 31 });
    assert.deepEqual(rowRange(580, 300, 29, 5000, 8), { start: 12, end: 39 });
  });

  it('stays inside the rows', () => {
    assert.deepEqual(rowRange(0, 300, 29, 5000, 8), { start: 0, end: 19 });
    assert.deepEqual(rowRange(0, 300, 29, 5, 8), { start: 0, end: 5 });
    assert.deepEqual(rowRange(-40, 300, 29, 100, 2), { start: 0, end: 13 });
    assert.deepEqual(rowRange(29 * 4990, 300, 29, 5000, 8), { start: 4982, end: 5000 });
  });

  it('is never empty while there are rows, even scrolled past the end', () => {
    assert.deepEqual(rowRange(1_000_000, 300, 29, 10, 0), { start: 9, end: 10 });
    assert.deepEqual(rowRange(0, 0, 29, 10, 0), { start: 0, end: 1 });
  });

  it('has nothing to show without rows', () => {
    assert.deepEqual(rowRange(100, 300, 29, 0, 8), { start: 0, end: 0 });
    assert.deepEqual(rowRange(100, 300, 0, 10, 8), { start: 0, end: 0 });
  });

  it('covers every row in view at every scroll position', () => {
    const count = 777;
    const height = 28.6;
    const viewport = 417;
    for (let top = 0; top <= count * height; top += 13) {
      const range = rowRange(top, viewport, height, count, 3);
      for (let row = 0; row < count; row++) {
        const rowTop = row * height;
        const inView = rowTop + height > top && rowTop < top + viewport;
        if (inView) assert.ok(row >= range.start && row < range.end, `row ${row} at ${top}`);
      }
    }
  });
});

describe('columnOffsets', () => {
  it('gives the left edges, then the right edge of the last', () => {
    assert.deepEqual(columnOffsets([100, 50, 70], 61), [61, 161, 211, 281]);
    assert.deepEqual(columnOffsets([], 61), [61]);
  });
});

describe('columnRange', () => {
  const offsets = columnOffsets([100, 100, 100, 100, 100], 60); // 60 … 560
  it('shows the columns in view and the margin around them', () => {
    assert.deepEqual(columnRange(offsets, 0, 200, 0), { start: 0, end: 2 });
    assert.deepEqual(columnRange(offsets, 150, 200, 0), { start: 0, end: 3 });
    assert.deepEqual(columnRange(offsets, 150, 200, 100), { start: 0, end: 4 });
    assert.deepEqual(columnRange(offsets, 0, 1000, 0), { start: 0, end: 5 });
  });

  it('keeps the edges exact: a column starting where the view ends is out, one ending where it starts too', () => {
    assert.deepEqual(columnRange(offsets, 160, 100, 0), { start: 1, end: 2 });
    assert.deepEqual(columnRange(offsets, 160, 101, 0), { start: 1, end: 3 });
    assert.deepEqual(columnRange(offsets, 161, 99, 0), { start: 1, end: 2 });
  });

  it('is never empty while there are columns', () => {
    assert.deepEqual(columnRange(offsets, 5000, 200, 0), { start: 4, end: 5 });
    assert.deepEqual(columnRange(offsets, -500, 100, 0), { start: 0, end: 1 });
    assert.deepEqual(columnRange([60], 0, 100, 10), { start: 0, end: 0 });
  });

  it('covers every column in view', () => {
    const widths = Array.from({ length: 300 }, (_, i) => 52 + ((i * 37) % 200));
    const edges = columnOffsets(widths, 61);
    for (let left = 0; left < edges[300]; left += 97) {
      const range = columnRange(edges, left, 900, 120);
      for (let i = 0; i < 300; i++) {
        const inView = edges[i + 1] > left && edges[i] < left + 900;
        if (inView) assert.ok(i >= range.start && i < range.end, `column ${i} at ${left}`);
      }
      assert.ok(range.end - range.start < 60);
    }
  });

  it('starts windowing past forty columns', () => {
    assert.equal(COLUMN_WINDOW_MIN, 40);
  });
});

describe('runs', () => {
  it('draws the range and leaves out the rest as gaps', () => {
    assert.deepEqual(runs(100, { start: 10, end: 20 }), [
      { from: 0, to: 10, skip: true },
      { from: 10, to: 20, skip: false },
      { from: 20, to: 100, skip: true },
    ]);
    assert.deepEqual(runs(100, { start: 0, end: 100 }), [{ from: 0, to: 100, skip: false }]);
    assert.deepEqual(runs(100, { start: 0, end: 20 }), [
      { from: 0, to: 20, skip: false },
      { from: 20, to: 100, skip: true },
    ]);
  });

  it('keeps extra items drawn wherever they are', () => {
    assert.deepEqual(runs(100, { start: 40, end: 50 }, [5]), [
      { from: 0, to: 5, skip: true },
      { from: 5, to: 6, skip: false },
      { from: 6, to: 40, skip: true },
      { from: 40, to: 50, skip: false },
      { from: 50, to: 100, skip: true },
    ]);
    assert.deepEqual(runs(100, { start: 40, end: 50 }, [90, 95]).map((r) => [r.from, r.to, r.skip]), [
      [0, 40, true],
      [40, 50, false],
      [50, 90, true],
      [90, 91, false],
      [91, 95, true],
      [95, 96, false],
      [96, 100, true],
    ]);
  });

  it('joins an extra item to the range it touches and ignores one already in it or out of bounds', () => {
    assert.deepEqual(runs(100, { start: 40, end: 50 }, [50]), [
      { from: 0, to: 40, skip: true },
      { from: 40, to: 51, skip: false },
      { from: 51, to: 100, skip: true },
    ]);
    assert.deepEqual(runs(100, { start: 40, end: 50 }, [45, -1, 100, 2.5]), runs(100, { start: 40, end: 50 }));
  });

  it('copes with an empty range or no items', () => {
    assert.deepEqual(runs(10, { start: 0, end: 0 }), [{ from: 0, to: 10, skip: true }]);
    assert.deepEqual(runs(10, { start: 4, end: 4 }, [7]), [
      { from: 0, to: 7, skip: true },
      { from: 7, to: 8, skip: false },
      { from: 8, to: 10, skip: true },
    ]);
    assert.deepEqual(runs(0, { start: 0, end: 0 }), []);
    assert.deepEqual(runs(10, { start: -5, end: 99 }), [{ from: 0, to: 10, skip: false }]);
  });

  it('accounts for every item exactly once', () => {
    const total = 57;
    for (const extra of [[], [3], [3, 30, 56], [0, 56]]) {
      const all = runs(total, { start: 20, end: 33 }, extra);
      let at = 0;
      for (const run of all) {
        assert.equal(run.from, at);
        assert.ok(run.to > run.from);
        at = run.to;
      }
      assert.equal(at, total);
    }
  });
});

describe('sameRange', () => {
  it('compares both ends', () => {
    assert.equal(sameRange({ start: 1, end: 5 }, { start: 1, end: 5 }), true);
    assert.equal(sameRange({ start: 1, end: 5 }, { start: 1, end: 6 }), false);
  });
});
