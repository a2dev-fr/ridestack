// Persistent broker family and kind filters on the start page (src/renderer/homeFilter.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BROKER_FAMILIES,
  filterIncludesKind,
  isFamilySelected,
  parseHomeFilter,
  resolveHomeFilter,
  serializeHomeFilter,
  toggleFamilyFilter,
  toggleKindFilter,
} from '../src/renderer/homeFilter.ts';

const microsoft = BROKER_FAMILIES[0];
const other = BROKER_FAMILIES[1];

describe('homeFilter serialization', () => {
  it('normalizes, serializes and ignores malformed values', () => {
    assert.equal(serializeHomeFilter('all'), 'all');
    assert.equal(parseHomeFilter(null), 'all');
    assert.equal(parseHomeFilter('not-json'), 'all');
    assert.equal(parseHomeFilter('["unknown"]'), 'all');
    assert.deepEqual(parseHomeFilter('["rabbitmq","servicebus","rabbitmq"]'), ['servicebus', 'rabbitmq']);
    assert.deepEqual(parseHomeFilter('["sqlserver"]'), ['sqlserver']);
    assert.deepEqual(parseHomeFilter('["postgres","sqlserver"]'), ['sqlserver', 'postgres']);
    assert.equal(
      parseHomeFilter('["servicebus","queuestorage","storage","rabbitmq","activemq","artemis","sqlserver","postgres","graphql"]'),
      'all',
    );
    assert.deepEqual(parseHomeFilter(serializeHomeFilter(microsoft.kinds)), ['servicebus', 'queuestorage', 'storage']);
  });
});

describe('resolveHomeFilter and family presets', () => {
  const present = ['servicebus', 'queuestorage', 'storage', 'rabbitmq', 'artemis', 'sqlserver', 'postgres'];

  it('activates Microsoft and Other brokers presets and toggles back to all', () => {
    const ms = toggleFamilyFilter('all', microsoft, present, false);
    assert.deepEqual(ms, ['servicebus', 'queuestorage', 'storage']);
    const resolvedMs = resolveHomeFilter(ms, present);
    assert.equal(isFamilySelected(microsoft, resolvedMs, present), true);
    assert.equal(isFamilySelected(other, resolvedMs, present), false);
    assert.equal(filterIncludesKind(resolvedMs, 'servicebus'), true);
    assert.equal(filterIncludesKind(resolvedMs, 'queuestorage'), true);
    assert.equal(filterIncludesKind(resolvedMs, 'rabbitmq'), false);

    // Clicking Microsoft again resets to 'all'.
    assert.equal(toggleFamilyFilter(ms, microsoft, present, false), 'all');
  });

  it('keeps the full family stored even when only one kind of it is currently saved', () => {
    const sparsePresent = ['servicebus', 'rabbitmq'];
    const ms = toggleFamilyFilter('all', microsoft, sparsePresent, false);
    assert.deepEqual(ms, ['servicebus', 'queuestorage', 'storage']);
    const resolvedSparse = resolveHomeFilter(ms, sparsePresent);
    assert.deepEqual(resolvedSparse, ['servicebus']);
    assert.equal(isFamilySelected(microsoft, resolvedSparse, sparsePresent), true);
  });

  it('falls back to all when a stored filter matches nothing or only one broker kind exists', () => {
    assert.equal(resolveHomeFilter(['rabbitmq'], ['servicebus', 'queuestorage']), 'all');
    assert.equal(resolveHomeFilter(['servicebus'], ['servicebus']), 'all');
  });

  it('supports single-click switch and Ctrl+click multi-selection', () => {
    const onlyRmq = toggleKindFilter('all', 'rabbitmq', present, false);
    assert.deepEqual(onlyRmq, ['rabbitmq']);
    assert.equal(toggleKindFilter(onlyRmq, 'rabbitmq', present, false), 'all');

    const rmqPlusSb = toggleKindFilter(onlyRmq, 'servicebus', present, true);
    assert.deepEqual(rmqPlusSb, ['servicebus', 'rabbitmq']);
    assert.deepEqual(toggleKindFilter(rmqPlusSb, 'servicebus', present, true), ['rabbitmq']);

    const onlySql = toggleKindFilter('all', 'sqlserver', present, false);
    assert.deepEqual(onlySql, ['sqlserver']);
    assert.equal(filterIncludesKind(resolveHomeFilter(onlySql, present), 'sqlserver'), true);
    assert.equal(filterIncludesKind(resolveHomeFilter(onlySql, present), 'servicebus'), false);
    assert.equal(toggleKindFilter(onlySql, 'sqlserver', present, false), 'all');
  });
});
