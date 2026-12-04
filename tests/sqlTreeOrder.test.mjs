import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderTablesByRelations } from '../src/renderer/components/sql/sqlTreeOrder.ts';

const ref = (name, schema = 'dbo') => ({ schema, name });
const table = (name, references = [], schema = 'dbo') => ({ kind: 'table', ...ref(name, schema), references });
const names = (tables) => tables.map(({ schema, name }) => `${schema}.${name}`);

test('SQL tree follows a foreign-key chain across schemas and preserves each group’s position', () => {
  const tables = [
    table('Audit'),
    table('Customers', [ref('Regions', 'sales')]),
    table('Inventory'),
    table('OrderLines', [ref('Orders'), ref('Products')]),
    table('Orders', [ref('Customers')]),
    table('Products'),
    table('Regions', [], 'sales'),
  ];
  assert.deepEqual(names(orderTablesByRelations(tables)), [
    'dbo.Audit', 'dbo.Products', 'dbo.OrderLines', 'dbo.Orders', 'dbo.Customers', 'sales.Regions', 'dbo.Inventory',
  ]);
  assert.equal(tables[1].name, 'Customers');
});

test('SQL tree keeps cycles together and ignores self references and missing tables', () => {
  const tables = [
    table('A', [ref('A'), ref('C', 'sales'), ref('C', 'sales')]),
    table('C', [ref('Hidden')]),
    table('D', [ref('A')]),
    table('C', [ref('D')], 'sales'),
  ];
  assert.deepEqual(names(orderTablesByRelations(tables)), ['dbo.A', 'dbo.D', 'sales.C', 'dbo.C']);
});

test('SQL tree preserves catalog order without foreign keys', () => {
  const tables = [table('A'), table('B'), table('C')];
  assert.deepEqual(orderTablesByRelations(tables), tables);
});
