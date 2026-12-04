// Where a connection tab dragged along the title bar lands (src/renderer/tabDrag.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clampOffset, dropIndex, moveItem, shiftOf } from '../src/renderer/tabDrag.ts';

/** Tabs side by side from x = 10, with these widths. */
const row = (...widths) => {
  let left = 10;
  return widths.map((width) => {
    const slot = { left, width };
    left += width;
    return slot;
  });
};

describe('dropIndex', () => {
  const tabs = row(100, 100, 100, 100);

  it('stays in place until the leading edge passes the middle of a neighbour', () => {
    assert.equal(dropIndex(tabs, 1, 0), 1);
    assert.equal(dropIndex(tabs, 1, 49), 1);
    assert.equal(dropIndex(tabs, 1, 51), 2);
    assert.equal(dropIndex(tabs, 1, -49), 1);
    assert.equal(dropIndex(tabs, 1, -51), 0);
  });

  it('passes several tabs at once', () => {
    assert.equal(dropIndex(tabs, 0, 151), 2);
    assert.equal(dropIndex(tabs, 0, 251), 3);
    assert.equal(dropIndex(tabs, 3, -251), 0);
  });

  it('never goes past either end', () => {
    assert.equal(dropIndex(tabs, 0, 5000), 3);
    assert.equal(dropIndex(tabs, 3, -5000), 0);
    assert.equal(dropIndex(tabs, 0, -50), 0);
    assert.equal(dropIndex(tabs, 3, 50), 3);
  });

  it('handles tabs of different widths', () => {
    const mixed = row(300, 60, 60);
    // The wide tab's right edge (310 + dx) passes the next tab's middle (340) at dx > 30.
    assert.equal(dropIndex(mixed, 0, 29), 0);
    assert.equal(dropIndex(mixed, 0, 31), 1);
    // A narrow tab passes the wide one once its left edge crosses the wide tab's middle (160).
    assert.equal(dropIndex(mixed, 1, -149), 1);
    assert.equal(dropIndex(mixed, 1, -151), 0);
  });

  it('keeps a lone tab where it is', () => {
    assert.equal(dropIndex(row(120), 0, 300), 0);
  });
});

describe('clampOffset', () => {
  const tabs = row(100, 50, 100);

  it('keeps the dragged tab inside the row', () => {
    assert.equal(clampOffset(tabs, 0, -20), 0);
    assert.equal(clampOffset(tabs, 0, 500), 150);
    assert.equal(clampOffset(tabs, 1, -500), -100);
    assert.equal(clampOffset(tabs, 1, 500), 100);
    assert.equal(clampOffset(tabs, 2, 30), 0);
  });

  it('lets it move freely in between', () => {
    assert.equal(clampOffset(tabs, 1, 42), 42);
    assert.equal(clampOffset(tabs, 1, -42), -42);
  });

  it('keeps the tab in the part of a scrolling row that is shown', () => {
    const many = row(100, 100, 100, 100, 100, 100); // 10 to 610
    const view = { start: 200, end: 450 };
    // Tab 3 (310–410) can't go left of 200 nor right of 450.
    assert.equal(clampOffset(many, 3, -500, view), -110);
    assert.equal(clampOffset(many, 3, 500, view), 40);
    assert.equal(clampOffset(many, 3, 20, view), 20);
    // The row's own ends still hold where the view goes past them.
    assert.equal(clampOffset(many, 0, -50, { start: 0, end: 300 }), 0);
  });

  it('a view narrower than the tab leaves it to the row', () => {
    assert.equal(clampOffset(tabs, 1, 30, { start: 120, end: 140 }), 30);
    assert.equal(clampOffset(tabs, 1, 500, { start: 120, end: 140 }), 100);
  });

  it('at the last place, the tab lands last', () => {
    assert.equal(dropIndex(tabs, 0, clampOffset(tabs, 0, 10_000)), 2);
    assert.equal(dropIndex(tabs, 2, clampOffset(tabs, 2, -10_000)), 0);
  });
});

describe('shiftOf', () => {
  it('slides the tabs passed toward where the dragged one was', () => {
    // Tab 1 dragged to 3: tabs 2 and 3 move left by its width.
    assert.deepEqual([0, 1, 2, 3, 4].map((i) => shiftOf(i, 1, 3, 80)), [0, 0, -80, -80, 0]);
    // Tab 3 dragged to 1: tabs 1 and 2 move right.
    assert.deepEqual([0, 1, 2, 3, 4].map((i) => shiftOf(i, 3, 1, 80)), [0, 80, 80, 0, 0]);
    // Not moved yet: nothing slides.
    assert.deepEqual([0, 1, 2].map((i) => shiftOf(i, 1, 1, 80)), [0, 0, 0]);
  });
});

describe('moveItem', () => {
  it('moves one item and keeps the others in order', () => {
    assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
    assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
    assert.deepEqual(moveItem(['a', 'b', 'c'], 1, 1), ['a', 'b', 'c']);
  });

  it('leaves the list it was given as it was', () => {
    const list = ['a', 'b'];
    moveItem(list, 0, 1);
    assert.deepEqual(list, ['a', 'b']);
  });
});
