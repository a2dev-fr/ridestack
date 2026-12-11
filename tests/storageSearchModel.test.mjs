import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AGES,
  SIZES,
  TYPES,
  addTokens,
  allChipCounts,
  applyChips,
  chipCounts,
  contentText,
  listingFilter,
  parseSearchInput,
  sameListing,
  toggleToken,
  tokenLabel,
} from '../src/shared/storageSearchModel.ts';

const classify = (name) => (name.endsWith('.json') ? 'json' : name.endsWith('.png') ? 'image' : name.endsWith('.log') ? 'text' : 'binary');
const NOW = Date.parse('2026-11-15T18:00:00Z');
const at = (h) => new Date(NOW - h * 3600_000).toISOString();
const blobs = [
  { container: 'orders', name: '2026/02/o-1.json', size: 116, lastModified: at(0.5) },
  { container: 'orders', name: '2026/01/o-2.json', size: 109, lastModified: at(300) },
  { container: 'logs', name: 'worker/errors.log', size: 12000, lastModified: at(2) },
  { container: 'media', name: 'icons/a.png', size: 244, lastModified: at(400) },
];

test('typed text becomes tokens: quotes search inside, prefixes set filters, the rest is a name', () => {
  assert.deepEqual(parseSearchInput('*.json in:orders "status FAILED" modified:24h size:>1kb meta:env=prod type:JSON order'), [
    { kind: 'name', value: '*.json' },
    { kind: 'in', value: 'orders' },
    { kind: 'text', value: 'status FAILED' },
    { kind: 'modified', value: '24h' },
    { kind: 'size', value: '>1kb' },
    { kind: 'meta', value: 'env=prod' },
    { kind: 'type', value: 'json' },
    { kind: 'name', value: 'order' },
  ]);
  assert.deepEqual(parseSearchInput('type:pdf'), [{ kind: 'name', value: 'type:pdf' }]);
  assert.equal(tokenLabel({ kind: 'text', value: 'FAILED' }), '"FAILED"');
});

test('a filter of a kind replaces the one before; a chip toggles', () => {
  const t = addTokens([{ kind: 'in', value: 'orders' }, { kind: 'name', value: 'x' }], [{ kind: 'in', value: 'logs' }, { kind: 'name', value: 'x' }]);
  assert.deepEqual(t, [{ kind: 'name', value: 'x' }, { kind: 'in', value: 'logs' }]);
  assert.deepEqual(toggleToken(t, { kind: 'in', value: 'logs' }), [{ kind: 'name', value: 'x' }]);
});

test('main lists with names and metadata only; chips and text need no new listing', () => {
  const tokens = [{ kind: 'name', value: '*.json' }, { kind: 'meta', value: 'env=prod' }, { kind: 'in', value: 'orders' }, { kind: 'text', value: 'FAILED' }];
  assert.deepEqual(listingFilter(tokens, 50000), { query: '*.json env=prod', includeMetadata: true, budget: 50000 });
  assert.equal(sameListing(tokens, [{ kind: 'meta', value: 'env=prod' }, { kind: 'name', value: '*.json' }]), true);
  assert.equal(sameListing(tokens, [{ kind: 'name', value: '*.log' }]), false);
  assert.equal(contentText(tokens), 'FAILED');
});

test('chips filter what was listed, and count with the other chips as they are', () => {
  const tokens = [{ kind: 'type', value: 'json' }, { kind: 'modified', value: '24h' }];
  assert.deepEqual(applyChips(blobs, tokens, classify, NOW).map((b) => b.name), ['2026/02/o-1.json']);
  assert.deepEqual(chipCounts(blobs, tokens, 'type', ['json', 'text', 'image', 'binary'], classify, NOW), { json: 1, text: 1, image: 0, binary: 0 });
  assert.deepEqual(chipCounts(blobs, tokens, 'in', ['orders', 'logs', 'media'], classify, NOW), { orders: 1, logs: 0, media: 0 });
  assert.deepEqual(chipCounts(blobs, [], 'size', ['>1kb', '>100kb', '>1mb', '>100mb'], classify, NOW), { '>1kb': 1, '>100kb': 0, '>1mb': 0, '>100mb': 0 });
});

test('allChipCounts gives what chipCounts gives, kind by kind, in one pass', () => {
  const now = Date.parse('2026-11-15T12:00:00Z');
  const blob = (container, name, size, hoursAgo, contentType) => ({
    container,
    name,
    size,
    contentType,
    lastModified: new Date(now - hoursAgo * 3600_000).toISOString(),
  });
  const list = [
    blob('orders', 'a.json', 10, 1, 'application/json'),
    blob('orders', 'b.csv', 3_000_000, 30),
    blob('logs', 'c.log', 200, 2),
    blob('logs', 'd.json', 50_000_000, 400, 'application/json'),
  ];
  const classify2 = (name) => (name.endsWith('.json') ? 'json' : name.endsWith('.csv') ? 'csv' : 'text');
  const values = { in: ['orders', 'logs'], type: TYPES.map((t) => t.id), modified: AGES.map((a) => a.id), size: SIZES.map((s) => s.id) };
  for (const tokens of [[], [{ kind: 'in', value: 'logs' }], [{ kind: 'type', value: 'json' }, { kind: 'size', value: SIZES[0].id }]]) {
    const all = allChipCounts(list, tokens, values, classify2, now);
    for (const kind of ['in', 'type', 'modified', 'size']) {
      assert.deepEqual(all[kind], chipCounts(list, tokens, kind, values[kind], classify2, now), `${kind} with ${JSON.stringify(tokens)}`);
    }
  }
});
