// The tables open beside the console's queries (src/renderer/components/sql/sqlObjectTabs.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { closeObjectTab, moveObjectTab, objectTabId, objectTabLabel, openObjectTab, pinObjectTab } from '../src/renderer/components/sql/sqlObjectTabs.ts';

const target = (name, database = 'shop', schema = 'public') => ({ database, schema, name, objectKind: 'table' });
const none = () => false;
const open = (tabs, name, hasWork = none) => openObjectTab(tabs, target(name), hasWork);
const names = (tabs) => tabs.map((t) => t.name);

describe('objectTabId', () => {
  it('names an object by its database, schema and name, whatever they hold', () => {
    assert.notEqual(objectTabId(target('a/b')), objectTabId({ ...target('b'), schema: 'public/a' }));
    assert.match(objectTabId(target('we"ird]\u0000')), /^[\w%./-]+$/);
  });
});

describe('openObjectTab', () => {
  it('opens a first object as the preview', () => {
    const tabs = open([], 'orders');
    assert.deepEqual(names(tabs), ['orders']);
    assert.equal(tabs[0].pinned, false);
  });

  it('replaces the preview with the next object, in the same place', () => {
    let tabs = open([], 'orders');
    tabs = open(tabs, 'customers');
    assert.deepEqual(names(tabs), ['customers']);
  });

  it('leaves a kept tab alone and puts the next preview after it', () => {
    let tabs = open([], 'orders');
    tabs = pinObjectTab(tabs, tabs[0].id);
    tabs = open(tabs, 'customers');
    assert.deepEqual(names(tabs), ['orders', 'customers']);
    assert.deepEqual(tabs.map((t) => t.pinned), [true, false]);
    tabs = open(tabs, 'audit_log');
    assert.deepEqual(names(tabs), ['orders', 'audit_log']);
  });

  it('keeps a preview that holds changes waiting instead of replacing it', () => {
    let tabs = open([], 'orders');
    tabs = open(tabs, 'customers', (t) => t.name === 'orders');
    assert.deepEqual(names(tabs), ['orders', 'customers']);
    assert.deepEqual(tabs.map((t) => t.pinned), [true, false]);
  });

  it('does nothing for an object already open', () => {
    const tabs = open(open([], 'orders'), 'orders');
    assert.deepEqual(names(tabs), ['orders']);
    assert.equal(open(tabs, 'orders'), tabs);
  });

  it('tells apart the same name in two databases', () => {
    let tabs = open([], 'orders');
    tabs = pinObjectTab(tabs, tabs[0].id);
    tabs = openObjectTab(tabs, target('orders', 'messaging'), none);
    assert.equal(tabs.length, 2);
  });
});

describe('closeObjectTab', () => {
  const three = () => {
    let tabs = [];
    for (const n of ['a', 'b', 'c']) tabs = pinObjectTab(open(tabs, n), objectTabId(target(n)));
    return tabs;
  };

  it('moves to the right neighbour', () => {
    const tabs = three();
    const closed = closeObjectTab(tabs, tabs[1].id);
    assert.deepEqual(names(closed.tabs), ['a', 'c']);
    assert.equal(closed.next?.name, 'c');
  });

  it('moves to the left neighbour when the last one closes', () => {
    const tabs = three();
    assert.equal(closeObjectTab(tabs, tabs[2].id).next?.name, 'b');
  });

  it('has no next when the last tab closes', () => {
    const tabs = open([], 'a');
    assert.deepEqual(closeObjectTab(tabs, tabs[0].id), { tabs: [], next: null });
  });

  it('ignores a tab that is not open', () => {
    const tabs = three();
    assert.equal(closeObjectTab(tabs, 'nope').tabs, tabs);
  });
});

describe('moveObjectTab', () => {
  it('moves a tab and clamps the place', () => {
    let tabs = [];
    for (const n of ['a', 'b', 'c']) tabs = pinObjectTab(open(tabs, n), objectTabId(target(n)));
    assert.deepEqual(names(moveObjectTab(tabs, tabs[0].id, 2)), ['b', 'c', 'a']);
    assert.deepEqual(names(moveObjectTab(tabs, tabs[2].id, -4)), ['c', 'a', 'b']);
    assert.equal(moveObjectTab(tabs, tabs[1].id, 1), tabs);
  });
});

describe('objectTabLabel', () => {
  it('shows the name, in full only where it is ambiguous', () => {
    let tabs = open([], 'orders');
    tabs = pinObjectTab(tabs, tabs[0].id);
    tabs = open(tabs, 'customers');
    assert.equal(objectTabLabel(tabs[0], tabs), 'orders');
    tabs = openObjectTab(pinObjectTab(tabs, tabs[1].id), target('orders', 'messaging', 'dbo'), none);
    assert.equal(objectTabLabel(tabs[0], tabs), 'shop.public.orders');
    assert.equal(objectTabLabel(tabs[2], tabs), 'messaging.dbo.orders');
    assert.equal(objectTabLabel(tabs[1], tabs), 'customers');
  });
});
