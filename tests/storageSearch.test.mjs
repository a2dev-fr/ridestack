import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyBlobKind,
  formatBytes,
  globPrefix,
  globToRegex,
  isPdfBlob,
  matchesStorageBlob,
  parseHumanSize,
  parseStorageSearchQuery,
} from '../src/shared/storageSearch.ts';

const SAMPLE_BLOBS = [
  {
    container: 'orders-archive',
    name: '2026/01/order-10421.json',
    size: 4096,
    contentType: 'application/json',
    lastModified: '2026-11-14T10:00:00.000Z',
    metadata: { service: 'checkout', env: 'prod' },
  },
  {
    container: 'diagnostics-logs',
    name: 'worker/2026-11-15-errors.log',
    size: 2 * 1024 * 1024,
    contentType: 'text/plain',
    lastModified: '2026-11-15T09:00:00.000Z',
    metadata: { service: 'worker' },
  },
  {
    container: 'media-assets',
    name: 'icons/logo.svg',
    size: 512,
    contentType: 'image/svg+xml',
    lastModified: '2026-10-01T00:00:00.000Z',
  },
];

describe('storageSearch', () => {
  it('parses human sizes and formats byte counts', () => {
    assert.equal(parseHumanSize('10kb'), 10 * 1024);
    assert.equal(parseHumanSize('2.5MB'), Math.round(2.5 * 1024 * 1024));
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(2048), '2.00 KB');
  });

  it('classifies blob kinds by extension and content-type', () => {
    assert.equal(classifyBlobKind('a/b.json'), 'json');
    assert.equal(classifyBlobKind('a/b.log'), 'text');
    assert.equal(classifyBlobKind('a/b.svg', 'image/svg+xml'), 'image');
    assert.equal(classifyBlobKind('a/b.bin', 'application/octet-stream'), 'binary');
  });

  it('tells PDFs by extension or content type', () => {
    assert.equal(isPdfBlob('invoices/2026/INV-1.PDF'), true);
    assert.equal(isPdfBlob('scan', 'application/pdf; charset=binary'), true);
    assert.equal(isPdfBlob('a/pdf'), false);
    assert.equal(isPdfBlob('a/b.bin', 'application/octet-stream'), false);
  });

  it('matches glob patterns anywhere in filename or path', () => {
    const re = globToRegex('*.json');
    assert.equal(re.test('2026/01/order-10421.json'), true);
    assert.equal(re.test('worker/2026-11-15-errors.log'), false);
  });

  it('parses and filters regex queries, inline size/ext/container qualifiers, and metadata', () => {
    const now = Date.parse('2026-11-15T12:00:00.000Z');

    const regexParsed = parseStorageSearchQuery({ query: '/order-\\d+/' }, now);
    const regexHits = SAMPLE_BLOBS.filter((b) => matchesStorageBlob(b, { query: '/order-\\d+/' }, regexParsed));
    assert.equal(regexHits.length, 1);
    assert.equal(regexHits[0].name, '2026/01/order-10421.json');

    const qualifierFilter = { query: 'ext:log size:>1mb modified:3d in:diagnostics' };
    const qualifierParsed = parseStorageSearchQuery(qualifierFilter, now);
    const qualifierHits = SAMPLE_BLOBS.filter((b) => matchesStorageBlob(b, qualifierFilter, qualifierParsed));
    assert.equal(qualifierHits.length, 1);
    assert.equal(qualifierHits[0].container, 'diagnostics-logs');

    const metaFilter = { query: 'checkout', includeMetadata: true };
    const metaParsed = parseStorageSearchQuery(metaFilter, now);
    const metaHits = SAMPLE_BLOBS.filter((b) => matchesStorageBlob(b, metaFilter, metaParsed));
    assert.equal(metaHits.length, 1);
    assert.equal(metaHits[0].container, 'orders-archive');
  });
});

it('a folder matches everything under it, ** goes through folders, * stays in one', () => {
  assert.ok(globToRegex('device-7/').test('device-7/2026/11/000007.json'));
  assert.ok(globToRegex('device-7/**').test('device-7/2026/11/000007.json'));
  assert.ok(!globToRegex('device-7/*').test('device-7/2026/11/000007.json'));
  assert.ok(globToRegex('device-7/*').test('device-7/a.json'));
  assert.ok(globToRegex('*.json').test('device-7/2026/11/000007.json'));
});

it('a path pattern lists from its folders only, matched as typed', () => {
  assert.equal(globPrefix('2026/02/*.json'), '2026/02/');
  assert.equal(globPrefix('device-7/**'), 'device-7/');
  assert.equal(globPrefix('device-7/'), 'device-7/');
  assert.equal(globPrefix('dev*/x.json'), undefined);
  assert.equal(globPrefix('*.json'), undefined);
  assert.equal(parseStorageSearchQuery({ query: 'device-7/' }, 0).listPrefix, 'device-7/');
  assert.equal(parseStorageSearchQuery({ query: 'device-7/' }, 0).mode, 'glob');
});
