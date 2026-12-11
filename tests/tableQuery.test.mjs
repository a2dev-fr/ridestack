import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chipFields, columnsOf, opWords, parseOData, querySpeed, toOData, valueChips, valueProblem } from '../src/shared/tableQuery.ts';

const S = (value) => ({ type: 'String', value });
const entities = [
  { partitionKey: 'checkout', rowKey: 'evt-1', properties: { status: S('FAILED'), retries: { type: 'Int32', value: '3' }, big: { type: 'Int64', value: '9007199254740993' } } },
  { partitionKey: 'checkout', rowKey: 'evt-2', properties: { status: S('SHIPPED') } },
  { partitionKey: 'worker', rowKey: 'evt-3', properties: { status: S('FAILED') } },
];

test('conditions become OData with typed literals', () => {
  assert.equal(
    toOData([
      { field: 'PartitionKey', op: 'eq', value: "o'brien", type: 'String' },
      { field: 'big', op: 'gt', value: '9007199254740993', type: 'Int64' },
      { field: 'Timestamp', op: 'ge', value: '2026-11-15T17:00:00Z', type: 'DateTime' },
      { field: 'ok', op: 'eq', value: 'TRUE', type: 'Boolean' },
    ]),
    "PartitionKey eq 'o''brien' and big gt 9007199254740993L and Timestamp ge datetime'2026-11-15T17:00:00.000Z' and ok eq true",
  );
  assert.equal(toOData([{ field: 'RowKey', op: 'startsWith', value: 'evt-1', type: 'String' }]), "(RowKey ge 'evt-1' and RowKey lt 'evt-2')");
  assert.equal(toOData([]), '');
});

test('a simple filter written by hand comes back as conditions, anything else stays text', () => {
  assert.deepEqual(parseOData("PartitionKey eq 'checkout' and retries gt 2"), [
    { field: 'PartitionKey', op: 'eq', value: 'checkout', type: 'String' },
    { field: 'retries', op: 'gt', value: '2', type: 'Int32' },
  ]);
  assert.deepEqual(parseOData("big eq 12L"), [{ field: 'big', op: 'eq', value: '12', type: 'Int64' }]);
  assert.equal(parseOData("a eq 'x' or b eq 'y'"), null);
  assert.equal(parseOData('(a eq 1)'), null);
  assert.deepEqual(parseOData('  '), []);
});

test('the speed: one entity, one partition, the whole table', () => {
  assert.equal(querySpeed([{ field: 'PartitionKey', op: 'eq', value: 'a', type: 'String' }, { field: 'RowKey', op: 'eq', value: 'b', type: 'String' }]), 3);
  assert.equal(querySpeed([{ field: 'PartitionKey', op: 'eq', value: 'a', type: 'String' }]), 2);
  assert.equal(querySpeed([{ field: 'PartitionKey', op: 'ne', value: 'a', type: 'String' }]), 1);
  assert.equal(querySpeed([]), 1);
});

test('columns, value chips and the fields worth chips come from what was read', () => {
  assert.deepEqual(columnsOf(entities).map((c) => `${c.name}:${c.type}`), ['PartitionKey:String', 'RowKey:String', 'status:String', 'retries:Int32', 'big:Int64']);
  assert.deepEqual(valueChips(entities, 'status'), [{ value: 'FAILED', count: 2 }, { value: 'SHIPPED', count: 1 }]);
  assert.deepEqual(valueChips(entities, 'PartitionKey'), [{ value: 'checkout', count: 2 }, { value: 'worker', count: 1 }]);
  assert.deepEqual(chipFields(entities), ['PartitionKey', 'status']);
});

test('words and value checks', () => {
  assert.equal(opWords('gt', 'DateTime'), 'is after');
  assert.equal(opWords('gt', 'Int32'), 'is more than');
  assert.equal(valueProblem('Int64', '12.5'), 'A whole number.');
  assert.equal(valueProblem('String', ''), null);
  assert.equal(valueProblem('Guid', 'nope'), 'A GUID.');
});
