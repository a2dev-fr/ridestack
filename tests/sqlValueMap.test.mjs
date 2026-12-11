// Value mappings of integer columns (src/shared/sqlValueMap.ts): the three kinds, enums read from code,
// a pasted answer, the CASE and JOIN written, where a result's columns come from.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  caseSql,
  checkMap,
  compareToSeen,
  flagsLabel,
  insertText,
  intText,
  labelOf,
  mapForReference,
  mapsForResult,
  mappingPrompt,
  parseCsvPairs,
  parseEnum,
  parsePasted,
  provenanceOf,
  suggestionFor,
  guessLabelColumn,
} from '../src/shared/sqlValueMap.ts';

const col = (name, dataType, extra = {}) => ({ name, type: dataType, dataType, nullable: true, ...extra });
const orders = {
  columns: [col('id', 'int', { primaryKey: 1, identity: true }), col('customer_id', 'int'), col('status', 'int'), col('quantity', 'int'), col('total', 'decimal'), col('priority', 'tinyint')],
  foreignKeys: [{ name: 'FK', schema: 'dbo', table: 'orders', columns: ['customer_id'], refSchema: 'dbo', refTable: 'customers', refColumns: ['id'], indexed: true }],
};

describe('which columns are proposed', () => {
  it('a key to another table is a join, a code name an enum, a key or a quantity nothing', () => {
    assert.equal(suggestionFor(orders, 'customer_id')?.kind, 'join');
    assert.equal(suggestionFor(orders, 'status')?.kind, 'enum');
    assert.equal(suggestionFor(orders, 'id'), null);
    assert.equal(suggestionFor(orders, 'quantity'), null);
    assert.equal(suggestionFor(orders, 'total'), null);
  });
  it('few distinct values among enough rows look like a code', () => {
    assert.equal(suggestionFor(orders, 'quantity', { distinct: 3, rows: 50 })?.kind, 'enum');
    assert.equal(suggestionFor(orders, 'quantity', { distinct: 30, rows: 50 }), null);
  });
  it('guesses the label column of a referenced table', () => {
    assert.equal(guessLabelColumn([col('id', 'int', { primaryKey: 1 }), col('email', 'nvarchar'), col('name', 'nvarchar')]), 'name');
    assert.equal(guessLabelColumn([col('id', 'int', { primaryKey: 1 }), col('libelle', 'varchar')]), 'libelle');
  });
});

describe('labels', () => {
  const status = { kind: 'enum', values: { 1: 'Pending', 3: 'Shipped' }, at: 0 };
  it('a value, an unknown value, NULL', () => {
    assert.deepEqual(labelOf(status, 3), { text: 'Shipped', unknown: false });
    assert.deepEqual(labelOf(status, '7'), { text: '?', unknown: true });
    assert.equal(labelOf(status, null), null);
    assert.equal(labelOf(status, 'abc'), null);
  });
  it('flags join their bits and say an unknown bit', () => {
    const v = { 0: 'None', 1: 'Gift', 2: 'Express', 4: 'Fragile' };
    assert.deepEqual(flagsLabel(v, '5'), { text: 'Gift | Fragile', unknown: false });
    assert.deepEqual(flagsLabel(v, '0'), { text: 'None', unknown: false });
    assert.deepEqual(flagsLabel(v, '9'), { text: 'Gift | 8', unknown: true });
  });
  it('a join reads what was found', () => {
    const j = { kind: 'join', join: { schema: 'dbo', table: 'customers', key: 'id', label: 'name' }, at: 0 };
    assert.deepEqual(labelOf(j, 42, { 42: 'Contoso', 9: null }), { text: 'Contoso', unknown: false });
    assert.deepEqual(labelOf(j, 9, { 9: null }), { text: '?', unknown: true });
    assert.equal(labelOf(j, 5, {}), null);
  });
  it('integers as text', () => {
    assert.equal(intText('007'), '7');
    assert.equal(intText(-3), '-3');
    assert.equal(intText('9223372036854775807'), '9223372036854775807');
    assert.equal(intText(1.5), null);
  });
});

describe('enums', () => {
  it('C# with [Flags], values, shifts and Description', () => {
    const e = parseEnum(`namespace Shop;
      /// <summary>Order flags</summary>
      [Flags]
      public enum OrderFlags : int {
        None = 0, // nothing
        Gift = 1 << 0,
        [Description("Express delivery")] Express = 0x2,
        Fragile = 4,
        GiftFragile = Gift | Fragile,
      }`);
    assert.equal(e.name, 'OrderFlags');
    assert.equal(e.flags, true);
    assert.equal(e.language, 'csharp');
    assert.deepEqual(e.values, { 0: 'None', 1: 'Gift', 2: 'Express delivery', 4: 'Fragile', 5: 'GiftFragile' });
  });
  it('C# without values counts from 0, then from the last one', () => {
    assert.deepEqual(parseEnum('enum S { A, B, C = 10, D }').values, { 0: 'A', 1: 'B', 10: 'C', 11: 'D' });
  });
  it('TypeScript (string enums are not integers)', () => {
    const e = parseEnum('export enum OrderStatus { Pending = 1, Paid, Shipped }');
    assert.equal(e.language, 'typescript');
    assert.deepEqual(e.values, { 1: 'Pending', 2: 'Paid', 3: 'Shipped' });
    assert.equal(parseEnum("export enum K { A = 'a' }"), null);
  });
  it('Java with a constructor argument', () => {
    const e = parseEnum('public enum Status { PENDING(1, "p"), SHIPPED(3, "s"); private final int code; Status(int c, String s) { code = c; } }');
    assert.equal(e.language, 'java');
    assert.deepEqual(e.values, { 1: 'PENDING', 3: 'SHIPPED' });
  });
  it('Python IntEnum and IntFlag', () => {
    const e = parseEnum('class OrderStatus(IntEnum):\n    PENDING = 1\n    SHIPPED = 3  # out\n\ndef f(): pass\n');
    assert.deepEqual(e.values, { 1: 'PENDING', 3: 'SHIPPED' });
    assert.equal(parseEnum('class F(enum.IntFlag):\n    A = 1\n    B = 2\n').flags, true);
  });
});

describe('a pasted answer', () => {
  it('the JSON the prompt asks for, in prose and a fence', () => {
    const p = parsePasted('Here it is:\n```json\n{ "column": "status", "kind": "enum", "name": "OrderStatus", "source": "src/Order.cs:4", "values": { "1": "Pending", "2": "Paid" } }\n```\nDone.');
    assert.equal(p.read, 'json');
    assert.equal(p.column, 'status');
    assert.deepEqual(p.map.values, { 1: 'Pending', 2: 'Paid' });
    assert.equal(p.map.source, 'src/Order.cs:4');
  });
  it('a join answer', () => {
    const p = parsePasted('{"kind":"join","join":{"schema":"dbo","table":"order_statuses","key":"id","label":"name"}}');
    assert.equal(p.map.kind, 'join');
    assert.equal(p.map.join.table, 'order_statuses');
  });
  it('an enum, or CSV lines', () => {
    assert.equal(parsePasted('public enum S { A = 1, B = 2 }').read, 'enum');
    const csv = parsePasted('value,label\n1,Pending\n2;"Paid"');
    assert.equal(csv.read, 'csv');
    assert.deepEqual(csv.map.values, { 1: 'Pending', 2: 'Paid' });
    assert.deepEqual(parseCsvPairs('1\tA\n2\tB'), { 1: 'A', 2: 'B' });
  });
  it('refuses text without a mapping, and keys that are not integers', () => {
    assert.throws(() => parsePasted('nothing here'), /no mapping/);
    assert.throws(() => checkMap({ kind: 'enum', values: { a: 'x' } }), /isn’t an integer/);
    assert.throws(() => checkMap({ kind: 'join', join: { schema: 'dbo', table: 't' } }), /key column/);
  });
});

describe('compared to the values seen', () => {
  it('ok, never seen, seen without a label', () => {
    const c = compareToSeen({ values: { 1: 'Pending', 5: 'Refunded' } }, new Map([['1', 2], ['7', 1]]));
    assert.deepEqual(c.map((x) => [x.value, x.state, x.seen]), [['1', 'ok', 2], ['5', 'never', 0], ['7', 'unmapped', 1]]);
  });
  it('a flags value made of known bits is mapped', () => {
    const c = compareToSeen({ flags: true, values: { 1: 'A', 2: 'B' } }, new Map([['3', 4]]));
    assert.deepEqual(c.map((x) => x.state), ['ok', 'ok']);
  });
});

describe('SQL written', () => {
  const t = { database: 'shop', schema: 'dbo', table: 'orders', column: 'status' };
  it('a CASE, by engine', () => {
    const s = caseSql('sqlserver', 'o.status', { kind: 'enum', values: { 2: 'Paid', 1: "O'k" }, name: 'OrderStatus', at: 0 }, 'status_label');
    assert.match(s, /^CASE o\.status\n {2}WHEN 1 THEN N'O''k'\n {2}WHEN 2 THEN N'Paid'\n {2}ELSE CONCAT\(N'\? ', o\.status\)\nEND AS status_label {3}-- OrderStatus$/);
    assert.match(caseSql('postgres', 'status', { kind: 'custom', values: { 1: 'a' }, at: 0 }, 'Label'), /ELSE '\? ' \|\| status\nEND AS "Label"/);
  });
  it('flags as one CASE per bit', () => {
    const s = caseSql('sqlserver', 'flags', { kind: 'enum', flags: true, values: { 0: 'None', 1: 'Gift', 4: 'Fragile', 5: 'Both' }, at: 0 }, 'flags_label');
    assert.match(s, /^CASE WHEN flags = 0 THEN N'None' ELSE CONCAT_WS/);
    assert.ok(s.includes("CASE WHEN flags & 4 <> 0 THEN N'Fragile' END"));
    assert.ok(!s.includes('& 5'));
  });
  it('a LEFT JOIN with its filter', () => {
    const s = insertText('postgres', { ...t, column: 'customer_id' }, { kind: 'join', join: { schema: 'public', table: 'customers', key: 'id', label: 'name', filter: { column: 'lang', value: 'fr' } }, at: 0 }, 'o');
    assert.equal(s, "customer_id_l.name AS customer_id_label\n-- and after FROM:\nLEFT JOIN public.customers customer_id_l ON customer_id_l.id = o.customer_id AND customer_id_l.lang = 'fr'");
  });
});

describe('where a result’s columns come from', () => {
  const maps = [
    { target: { database: 'shop', schema: 'dbo', table: 'orders', column: 'status' }, map: { kind: 'enum', values: { 1: 'A' }, at: 0 } },
    { target: { database: 'shop', schema: 'dbo', table: 'returns', column: 'status' }, map: { kind: 'enum', values: { 1: 'B' }, at: 0 } },
  ];
  it('qualified, aliased, unqualified with one table', () => {
    const r = mapsForResult('SELECT o.id, o.status AS st, r.status FROM dbo.orders o JOIN dbo.returns AS r ON r.order_id = o.id WHERE o.status = 3', [{ name: 'id' }, { name: 'st' }, { name: 'status' }], maps, 'shop');
    assert.equal(r[0], null);
    assert.equal(r[1], maps[0]);
    assert.equal(r[2], maps[1]);
    assert.equal(mapsForResult('SELECT TOP (10) * FROM [dbo].[orders]', [{ name: 'id' }, { name: 'status' }], maps, 'shop')[1], maps[0]);
  });
  it('an unqualified column of two mapped tables is not guessed', () => {
    assert.equal(mapsForResult('SELECT status FROM orders, returns', [{ name: 'status' }], maps, 'shop')[0], null);
    assert.equal(mapsForResult('SELECT status FROM orders', [{ name: 'status' }], maps, 'other')[0], null);
  });
  it('reads the FROM and aliases', () => {
    const p = provenanceOf('select x.a as b from public."Orders" x left join y on y.id = x.id');
    assert.deepEqual(p.tables.get('x'), { schema: 'public', table: 'Orders' });
    assert.deepEqual(p.columns.get('b'), { qualifier: 'x', column: 'a' });
    assert.equal(mapForReference('select * from orders o where o.status = 1', 'o', 'status', maps, 'shop'), maps[0]);
  });
});

describe('the prompt', () => {
  it('names the column, the values seen and the JSON wanted', () => {
    const p = mappingPrompt({ database: 'shop', schema: 'dbo', table: 'orders', column: 'status' }, { type: 'int' }, 'sqlserver', ['1', '2']);
    assert.match(p, /dbo\.orders\.status \(int\)/);
    assert.match(p, /Values found in the column: 1, 2\./);
    assert.match(p, /"kind": "enum"/);
    assert.doesNotMatch(mappingPrompt({ database: 'd', schema: 's', table: 't', column: 'c' }, undefined, 'postgres', null), /Values found/);
  });
});
