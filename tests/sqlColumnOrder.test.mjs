// Unit tests for SQL result column reordering helpers (src/renderer/components/sql/columnOrder.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  dropGap,
  isOrderChanged,
  moveColumn,
  reconcileColumnOrder,
  targetIndexForGap,
} from '../src/renderer/components/sql/columnOrder.ts';

const slots = (...widths) => {
  let left = 44;
  return widths.map((width) => {
    const slot = { left, width };
    left += width;
    return slot;
  });
};

describe('dropGap', () => {
  const row = slots(100, 120, 80); // [44..144], [144..264], [264..344]

  it('picks the boundary before the first column whose midpoint is past pointerX', () => {
    assert.equal(dropGap(row, 0), 0);
    assert.equal(dropGap(row, 93), 0);
    assert.equal(dropGap(row, 95), 1);
    assert.equal(dropGap(row, 203), 1);
    assert.equal(dropGap(row, 205), 2);
    assert.equal(dropGap(row, 303), 2);
    assert.equal(dropGap(row, 305), 3);
    assert.equal(dropGap(row, 1000), 3);
  });

  it('handles an empty row', () => {
    assert.equal(dropGap([], 100), 0);
  });

  it('gives the place in the order when only the columns drawn are measured', () => {
    // Columns 120, 121 and 122 of 300 are drawn: [1000..1100], [1100..1220], [1220..1300].
    const drawn = [
      { left: 1000, width: 100, index: 120 },
      { left: 1100, width: 120, index: 121 },
      { left: 1220, width: 80, index: 122 },
    ];
    assert.equal(dropGap(drawn, 900), 120);
    assert.equal(dropGap(drawn, 1049), 120);
    assert.equal(dropGap(drawn, 1051), 121);
    assert.equal(dropGap(drawn, 1259), 122);
    assert.equal(dropGap(drawn, 1261), 123);
    assert.equal(dropGap(drawn, 9999), 123);
  });
});

describe('targetIndexForGap', () => {
  it('maps insertion boundaries to destination array indexes', () => {
    // Column 1 (adjacent gaps 1 and 2 are no-ops)
    assert.equal(targetIndexForGap(1, 0), 0);
    assert.equal(targetIndexForGap(1, 1), 1);
    assert.equal(targetIndexForGap(1, 2), 1);
    assert.equal(targetIndexForGap(1, 3), 2);
    assert.equal(targetIndexForGap(1, 4), 3);
  });
});

describe('moveColumn', () => {
  it('moves an element without mutating the source array', () => {
    const original = ['Id', 'CodeSite', 'Date', 'Payload'];
    assert.deepEqual(moveColumn(original, 0, 2), ['CodeSite', 'Date', 'Id', 'Payload']);
    assert.deepEqual(moveColumn(original, 3, 1), ['Id', 'Payload', 'CodeSite', 'Date']);
    assert.deepEqual(moveColumn(original, 2, 2), original);
    assert.deepEqual(moveColumn(original, -1, 2), original);
    assert.deepEqual(original, ['Id', 'CodeSite', 'Date', 'Payload']);
  });
});

describe('reconcileColumnOrder', () => {
  it('preserves user order, removes dropped columns, and appends new ones', () => {
    const current = ['Date', 'Removed', 'Id', 'Description'];
    const schema = ['Id', 'CodeSite', 'Date', 'Description'];
    assert.deepEqual(reconcileColumnOrder(current, schema), ['Date', 'Id', 'Description', 'CodeSite']);
  });
});

describe('isOrderChanged', () => {
  it('detects whether the order differs from the baseline', () => {
    assert.equal(isOrderChanged(['a', 'b', 'c'], ['a', 'b', 'c']), false);
    assert.equal(isOrderChanged(['b', 'a', 'c'], ['a', 'b', 'c']), true);
    assert.equal(isOrderChanged(['a', 'b'], ['a', 'b', 'c']), true);
  });
});
