// The vertical rail of tabs (8A): the drag arithmetic along y (src/renderer/tabDrag.ts) and the
// rail's folding (src/renderer/tabRail.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  dropIndex,
  edgeSpeed,
  scrollToShow,
  shiftOf,
  slotAlong,
  spanAlong,
  stackDrop,
} from '../src/renderer/tabDrag.ts';
import { RAIL_NARROW, railMini, readRailFolded } from '../src/renderer/tabRail.ts';

const box = (left, top, width, height) => ({ left, top, width, height });

describe('slotAlong', () => {
  it('reads x along the row', () => {
    assert.deepEqual(slotAlong(box(120, 40, 90, 34), 100, 'x'), { left: 20, width: 90 });
  });
  it('reads y down the rail', () => {
    assert.deepEqual(slotAlong(box(0, 172, 236, 32), 100, 'y'), { left: 72, width: 32 });
  });
  it('gives a stack its span, label included', () => {
    assert.deepEqual(spanAlong('prod', box(0, 140, 236, 126), 100, 'y'), { key: 'prod', left: 40, right: 166 });
  });
});

describe('a tab dragged down the rail', () => {
  // Two stacks: PROD (a 30 px label, then 3 tabs of 32 px) and DEV (its label, then 2 tabs).
  const base = 50;
  const tabsOnScreen = [box(0, 86, 236, 32), box(0, 118, 236, 32), box(0, 150, 236, 32), box(0, 218, 236, 32), box(0, 250, 236, 32)];
  const slots = tabsOnScreen.map((b) => slotAlong(b, base, 'y'));
  const spans = [spanAlong('prod', box(0, 56, 236, 126), base, 'y'), spanAlong('dev', box(0, 188, 236, 94), base, 'y')];
  const prod = { key: 'prod', start: 0, end: 3 };

  it('passes the stop below once its lower edge crosses its middle', () => {
    assert.equal(dropIndex(slots, 0, 15), 0);
    assert.equal(dropIndex(slots, 0, 17), 1);
    assert.equal(shiftOf(1, 0, 1, slots[0].width), -32);
  });
  it('lands within its stack', () => {
    assert.deepEqual(stackDrop(slots, 0, 70, prod, spans), { to: 2, over: null });
  });
  it('is refused over the next stack, its label included', () => {
    // Its middle over DEV's label (y 188 to 218 on screen).
    assert.deepEqual(stackDrop(slots, 2, 40, prod, spans), { to: 2, over: 'dev' });
  });
});

describe('edgeSpeed', () => {
  it('is still away from the ends', () => {
    assert.equal(edgeSpeed(300, 100, 700, 32), 0);
  });
  it('speeds up towards an end, and past it', () => {
    assert.equal(edgeSpeed(116, 100, 700, 32), -0.5);
    assert.equal(edgeSpeed(20, 100, 700, 32), -1);
    assert.equal(edgeSpeed(684, 100, 700, 32), 0.5);
    assert.equal(edgeSpeed(900, 100, 700, 32), 1);
  });
});

describe('scrollToShow', () => {
  it('leaves a tab that shows where it is', () => {
    assert.equal(scrollToShow(100, 132, 0, 400, 24), 0);
  });
  it('scrolls up to a tab above, its fade kept clear', () => {
    assert.equal(scrollToShow(100, 132, 200, 400, 24), 76);
  });
  it('scrolls down to a tab below', () => {
    assert.equal(scrollToShow(600, 632, 0, 400, 24), 256);
  });
  it('never scrolls before the start', () => {
    assert.equal(scrollToShow(10, 42, 200, 400, 24), 0);
  });
});

describe('railMini', () => {
  it('follows the user’s fold on a wide window', () => {
    assert.equal(railMini({ folded: true, narrowFold: true, width: 1400, keptOpen: false }), true);
    assert.equal(railMini({ folded: false, narrowFold: true, width: 1400, keptOpen: false }), false);
  });
  it('folds by itself under 1100 px, unless kept open or switched off', () => {
    assert.equal(RAIL_NARROW, 1100);
    assert.equal(railMini({ folded: false, narrowFold: true, width: 1099, keptOpen: false }), true);
    assert.equal(railMini({ folded: false, narrowFold: true, width: 1100, keptOpen: false }), false);
    assert.equal(railMini({ folded: false, narrowFold: true, width: 900, keptOpen: true }), false);
    assert.equal(railMini({ folded: false, narrowFold: false, width: 900, keptOpen: false }), false);
  });
});

describe('readRailFolded', () => {
  it('reads what was kept, and anything else as open', () => {
    assert.equal(readRailFolded('1'), true);
    assert.equal(readRailFolded('0'), false);
    assert.equal(readRailFolded(null), false);
    assert.equal(readRailFolded('yes'), false);
  });
});
