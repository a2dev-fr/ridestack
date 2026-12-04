// Tabs stacked by environment (src/renderer/tabStacks.ts) and where a tab dragged among stacks
// lands (stackDrop in src/renderer/tabDrag.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  NO_ENVIRONMENT_STACK as NONE,
  START_STACK as START,
  groupTabs,
  hiddenTabs,
  moveIndex,
  readFolded,
  shownOrder,
  visibleTabs,
} from '../src/renderer/tabStacks.ts';
import { moveItem, stackDrop } from '../src/renderer/tabDrag.ts';

const ENVS = ['prod', 'recette', 'dev'];
const tabs = (...pairs) => pairs.map(([id, stack]) => ({ id, stack }));

describe('groupTabs', () => {
  it('puts start pages first, environments in the order of Settings, no environment last', () => {
    const stacks = groupTabs(
      tabs(['a', NONE], ['b', 'dev'], ['c', 'prod'], ['d', START], ['e', 'dev'], ['f', 'prod']),
      ENVS,
    );
    assert.deepEqual(stacks, [
      { key: START, ids: ['d'] },
      { key: 'prod', ids: ['c', 'f'] },
      { key: 'dev', ids: ['b', 'e'] },
      { key: NONE, ids: ['a'] },
    ]);
  });

  it('keeps an environment Settings does not list before the tabs with none', () => {
    const stacks = groupTabs(tabs(['a', NONE], ['b', 'x'], ['c', 'dev'], ['d', 'y']), ENVS);
    assert.deepEqual(stacks.map((s) => s.key), ['dev', 'x', 'y', NONE]);
  });

  it('has no stack for an environment without tabs', () => {
    assert.deepEqual(groupTabs([], ENVS), []);
    assert.deepEqual(groupTabs(tabs(['a', 'dev']), ENVS), [{ key: 'dev', ids: ['a'] }]);
  });

  it('moves a tab whose connection changed environment to its stack', () => {
    const before = groupTabs(tabs(['a', 'dev'], ['b', 'dev']), ENVS);
    const after = groupTabs(tabs(['a', 'prod'], ['b', 'dev']), ENVS);
    assert.deepEqual(before.map((s) => s.key), ['dev']);
    assert.deepEqual(after, [{ key: 'prod', ids: ['a'] }, { key: 'dev', ids: ['b'] }]);
  });
});

describe('folded stacks', () => {
  const stacks = groupTabs(tabs(['h', START], ['p1', 'prod'], ['p2', 'prod'], ['d1', 'dev']), ENVS);
  const folded = new Set(['prod']);

  it('hide their tabs, but never the tab shown', () => {
    assert.deepEqual(visibleTabs(stacks[1], folded, 'd1'), []);
    assert.deepEqual(visibleTabs(stacks[1], folded, 'p2'), ['p2']);
    assert.deepEqual(hiddenTabs(stacks[1], folded, 'p2'), ['p1']);
    assert.deepEqual(hiddenTabs(stacks[2], folded, 'p2'), []);
  });

  it('give the order shown, which the keyboard follows', () => {
    assert.deepEqual(shownOrder(stacks, new Set(), 'h'), ['h', 'p1', 'p2', 'd1']);
    assert.deepEqual(shownOrder(stacks, folded, 'd1'), ['h', 'd1']);
    assert.deepEqual(shownOrder(stacks, folded, 'p1'), ['h', 'p1', 'd1']);
  });

  it('never fold the start pages', () => {
    assert.deepEqual(visibleTabs(stacks[0], new Set([START]), 'd1'), ['h']);
    assert.deepEqual([...readFolded(['prod', START, 3, 'dev'])], ['prod', 'dev']);
    assert.deepEqual([...readFolded('prod')], []);
  });
});

describe('moveIndex', () => {
  // The tabs' own order mixes stacks: the row shows them grouped.
  const all = ['p1', 'd1', 'p2', 'd2', 'p3'];
  const shown = ['p1', 'p2', 'p3', 'd1', 'd2'];
  const moved = (id, to) => {
    const next = moveItem(all, all.indexOf(id), moveIndex(all, shown, id, to));
    return groupTabs(next.map((t) => ({ id: t, stack: t[0] })), ['p', 'd']).flatMap((s) => s.ids);
  };

  it('moves a tab within its stack, whatever lies between in the tabs own order', () => {
    assert.deepEqual(moved('p1', 2), ['p2', 'p3', 'p1', 'd1', 'd2']);
    assert.deepEqual(moved('p3', 0), ['p3', 'p1', 'p2', 'd1', 'd2']);
    assert.deepEqual(moved('p1', 1), ['p2', 'p1', 'p3', 'd1', 'd2']);
    assert.deepEqual(moved('d2', 3), ['p1', 'p2', 'p3', 'd2', 'd1']);
  });

  it('stays in place for its own place', () => {
    assert.equal(moveIndex(all, shown, 'p2', 1), 2);
  });
});

describe('stackDrop', () => {
  // PROD: label 10–40, tabs 40–140, 140–240; DEV: label 250–280, tabs 280–380, 380–480.
  const slots = [
    { left: 40, width: 100 },
    { left: 140, width: 100 },
    { left: 280, width: 100 },
    { left: 380, width: 100 },
  ];
  const spans = [
    { key: 'prod', left: 10, right: 245 },
    { key: 'dev', left: 245, right: 480 },
  ];
  const dev = { key: 'dev', start: 2, end: 4 };
  const prod = { key: 'prod', start: 0, end: 2 };

  it('lands within its own stack', () => {
    assert.deepEqual(stackDrop(slots, 2, 60, dev, spans), { to: 3, over: null });
    assert.deepEqual(stackDrop(slots, 3, -60, dev, spans), { to: 2, over: null });
    assert.deepEqual(stackDrop(slots, 0, 60, prod, spans), { to: 1, over: null });
  });

  it('is refused over another stack, and nothing makes room', () => {
    assert.deepEqual(stackDrop(slots, 2, -150, dev, spans), { to: 2, over: 'prod' });
    assert.deepEqual(stackDrop(slots, 1, 120, prod, spans), { to: 1, over: 'dev' });
  });

  it('keeps to the ends of its stack over its own label or between stacks', () => {
    // Its middle over DEV's own label: the first place of DEV.
    assert.deepEqual(stackDrop(slots, 3, -130, dev, spans), { to: 2, over: null });
    assert.deepEqual(stackDrop(slots, 0, -80, prod, []), { to: 0, over: null });
  });
});
