import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  environmentsOf,
  flatHits,
  fold,
  highlight,
  matchEntry,
  moveIndex,
  parseWhereText,
  pasteChoices,
  searchWhereTo,
  sectionOf,
} from '../src/renderer/whereTo.ts';

const entries = [
  { key: 'e1', kind: 'entity', title: 'orders', tabId: 'A', environmentId: 'prod' },
  { key: 'e2', kind: 'entity', title: 'orders-dlq-replay', tabId: 'A', environmentId: 'prod' },
  { key: 'e3', kind: 'entity', title: 'billing', words: 'orders topic', tabId: 'A', environmentId: 'prod' },
  { key: 'e4', kind: 'entity', title: 'archive.orders', tabId: 'B', environmentId: 'dev' },
  { key: 't1', kind: 'tab', title: 'Contoso PROD', tabId: 'A', environmentId: 'prod' },
  { key: 't2', kind: 'tab', title: 'Contoso DEV orders', tabId: 'B', environmentId: 'dev' },
  { key: 'c1', kind: 'connection', title: 'Orders staging' },
];

const q = (text, more = {}) => searchWhereTo({ text, filter: 'all', environment: null, activeTabId: 'A', entries, ...more });

test('sections come in their order, each with its hits', () => {
  const sections = q('orders');
  assert.deepEqual(
    sections.map((s) => s.id),
    ['here', 'others', 'tabs', 'saved'],
  );
  assert.deepEqual(
    sections[0].hits.map((h) => h.entry.key),
    ['e1', 'e2', 'e3'],
  );
  assert.equal(sections[1].hits[0].entry.key, 'e4');
});

test('the best match goes first: equal, then start, then a word, then anywhere, then the words', () => {
  const list = [
    { key: 'any', kind: 'entity', title: 'xordersx', tabId: 'A' },
    { key: 'word', kind: 'entity', title: 'eu.orders', tabId: 'A' },
    { key: 'start', kind: 'entity', title: 'orders-v2', tabId: 'A' },
    { key: 'equal', kind: 'entity', title: 'Orders', tabId: 'A' },
    { key: 'words', kind: 'entity', title: 'x', words: 'orders', tabId: 'A' },
  ];
  const [here] = searchWhereTo({ text: 'orders', filter: 'all', environment: null, activeTabId: 'A', entries: list });
  assert.deepEqual(
    here.hits.map((h) => h.entry.key),
    ['equal', 'start', 'word', 'any', 'words'],
  );
});

test('every word must match; ranges are merged and sorted', () => {
  assert.equal(matchEntry('ord zz', 'orders'), null);
  assert.deepEqual(matchEntry('ers ord', 'orders').ranges, [[0, 6]]);
  assert.deepEqual(matchEntry('dlq ord', 'orders-dlq').ranges, [
    [0, 3],
    [7, 10],
  ]);
});

test('case and accents are ignored, ranges fit the title as written', () => {
  assert.equal(fold('Café'), 'cafe');
  const m = matchEntry('cafe', 'Le Café');
  assert.deepEqual(m.ranges, [[3, 7]]);
  assert.deepEqual(highlight('Le Café', m.ranges), [
    { text: 'Le ', hit: false },
    { text: 'Café', hit: true },
  ]);
});

test('a section shows at most the limit, and says how many more', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, kind: 'entity', title: `queue-${i}`, tabId: 'A' }));
  const [here] = searchWhereTo({ text: 'queue', filter: 'all', environment: null, activeTabId: 'A', entries: many });
  assert.equal(here.hits.length, 6);
  assert.equal(here.more, 3);
});

test('kind and environment filters', () => {
  assert.deepEqual(
    q('orders', { filter: 'tabs' }).map((s) => s.id),
    ['tabs'],
  );
  assert.deepEqual(
    flatHits(q('orders', { environment: 'dev' })).map((h) => h.entry.key),
    ['e4', 't2'],
  );
  assert.deepEqual(
    flatHits(q('orders', { environment: 'none' })).map((h) => h.entry.key),
    ['c1'],
  );
  assert.deepEqual(environmentsOf(entries), ['prod', 'dev', 'none']);
});

test('nothing typed: every entry in the order given, recent first', () => {
  const sections = q('', { recent: [entries[6]] });
  assert.equal(sections[0].id, 'recent');
  assert.deepEqual(
    sections[1].hits.map((h) => h.entry.key),
    ['e1', 'e2', 'e3'],
  );
  // Recent picks only while nothing is typed.
  assert.equal(q('orders', { recent: [entries[6]] })[0].id, 'here');
});

test('sections and arrows', () => {
  assert.equal(sectionOf(entries[3], 'A'), 'others');
  assert.equal(sectionOf(entries[3], 'B'), 'here');
  assert.equal(moveIndex(-1, 3, 1), 0);
  assert.equal(moveIndex(-1, 3, -1), 2);
  assert.equal(moveIndex(2, 3, 1), 0);
  assert.equal(moveIndex(0, 3, -1), 2);
  assert.equal(moveIndex(0, 0, 1), -1);
});

// ─── Lot 4: commands, settings, paste ───────────────────────────────────────

const more = [
  ...entries,
  { key: 'cmd1', kind: 'command', title: 'Purge messages…', words: 'Purge', tabId: 'A', environmentId: 'prod' },
  { key: 'cmd2', kind: 'command', title: 'New message', words: 'compose', tabId: 'A', environmentId: 'prod' },
  { key: 'cmd3', kind: 'command', title: 'Refresh all', tabId: 'A' },
  { key: 'cmd4', kind: 'command', title: 'Vertical tabs', words: 'rail' },
  { key: 's1', kind: 'setting', title: 'Tabs: horizontal or vertical', words: 'rail row' },
  { key: 's2', kind: 'setting', title: 'Environments', words: 'settings' },
];
const q4 = (text, more2 = {}) => searchWhereTo({ text, filter: 'all', environment: null, activeTabId: 'A', entries: more, ...more2 });

test('"> " keeps the commands only, and the text after it', () => {
  assert.deepEqual(parseWhereText('> vert', 'all'), { text: 'vert', filter: 'commands', commandsOnly: true });
  assert.deepEqual(parseWhereText('>', 'tabs'), { text: '', filter: 'commands', commandsOnly: true });
  assert.deepEqual(parseWhereText('  orders ', 'tabs'), { text: 'orders', filter: 'tabs', commandsOnly: false });
  const { text, filter } = parseWhereText('>vert', 'all');
  assert.deepEqual(
    flatHits(q4(text, { filter })).map((h) => h.entry.key),
    ['cmd4'],
  );
});

test('commands and settings come after the rest, in their order', () => {
  assert.deepEqual(
    q4('vert').map((s) => s.id),
    ['commands', 'settings'],
  );
  assert.deepEqual(
    q4('purge').map((s) => s.id),
    ['commands'],
  );
  assert.equal(sectionOf(more[7], 'A'), 'commands');
  assert.equal(sectionOf(more[11], 'A'), 'settings');
  // The words find a command too ("rail" for Vertical tabs).
  assert.deepEqual(
    flatHits(q4('rail')).map((h) => h.entry.key),
    ['cmd4', 's1'],
  );
});

test('nothing typed: recent, this tab, the tabs, a few commands; no saved connection, no setting', () => {
  const sections = q4('');
  assert.deepEqual(
    sections.map((s) => s.id),
    ['here', 'tabs', 'commands'],
  );
  const commands = sections.find((s) => s.id === 'commands');
  assert.equal(commands.hits.length, 3);
  assert.equal(commands.more, 1);
  // A chip shows its kind whole, even with nothing typed.
  assert.deepEqual(
    q4('', { filter: 'settings' }).map((s) => s.id),
    ['settings'],
  );
  assert.equal(q4('', { filter: 'commands' })[0].hits.length, 4);
  assert.deepEqual(
    q4('', { filter: 'connections' }).map((s) => s.id),
    ['saved'],
  );
});

test('nothing typed: the tab shown alone is no line to switch to, and this tab shows its first four', () => {
  const lone = [{ key: 't', kind: 'tab', title: 'Start page', tabId: 'A' }, ...Array.from({ length: 6 }, (_, i) => ({ key: `e${i}`, kind: 'entity', title: `q${i}`, tabId: 'A' }))];
  const sections = searchWhereTo({ text: '', filter: 'all', environment: null, activeTabId: 'A', entries: lone });
  assert.deepEqual(
    sections.map((s) => s.id),
    ['here'],
  );
  assert.equal(sections[0].hits.length, 4);
  assert.equal(sections[0].more, 2);
});

test('typed: the commands show up to eight', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ key: `c${i}`, kind: 'command', title: `Do ${i}`, tabId: 'A' }));
  const [commands] = searchWhereTo({ text: 'do', filter: 'all', environment: null, activeTabId: 'A', entries: many });
  assert.equal(commands.hits.length, 8);
  assert.equal(commands.more, 2);
});

test('a pasted key: connect without saving, save; production asks Enter again', () => {
  const plain = pasteChoices({ kind: 'secret', name: 'contoso-dev', production: false });
  assert.deepEqual(
    plain.map((c) => c.action),
    ['once', 'save'],
  );
  assert.equal(plain[0].confirm, undefined);
  const prod = pasteChoices({ kind: 'secret', name: 'contoso-prod', production: true });
  assert.equal(prod[0].action, 'once');
  assert.equal(prod[0].confirm, true);
  assert.match(prod[0].detail, /looks like production/);
});

test('a paste already saved or open goes there first; the Entra ID account last, for a key only', () => {
  assert.deepEqual(
    pasteChoices({ kind: 'secret', name: 'x', production: false, saved: { id: 's', label: 'Orders' }, azure: { account: 'me@contoso.com' } }).map((c) => c.action),
    ['openSaved', 'once', 'save', 'entra'],
  );
  const open = pasteChoices({ kind: 'secret', name: 'x', production: false, saved: { id: 's', label: 'Orders' }, openTab: { id: 't', label: 'Orders' } });
  assert.deepEqual(
    open.map((c) => c.action),
    ['switch', 'once', 'save'],
  );
  assert.equal(open[0].title, 'Go to Orders');
});

test('what needs a form goes on to the start page, never connected from the box', () => {
  for (const kind of ['namespace', 'sql', 'address']) {
    const choices = pasteChoices({ kind, name: 'contoso', production: false, azure: { account: 'me' } });
    assert.deepEqual(
      choices.map((c) => c.action),
      ['startPage'],
      kind,
    );
  }
  assert.match(pasteChoices({ kind: 'namespace', name: 'contoso', production: false })[0].title, /Find contoso/);
});
