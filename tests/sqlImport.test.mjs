// Rows dropped on a table (src/shared/sqlImport.ts): CSV and JSON read, fields matched to columns.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCsv, parseRecords, planImport, toCsv } from '../src/shared/sqlImport.ts';

const columns = [
  { name: 'Id', type: 'int', dataType: 'int', nullable: false, identity: true, primaryKey: 1 },
  { name: 'Status', type: 'nvarchar(20)', dataType: 'nvarchar', nullable: false },
  { name: 'Total', type: 'decimal(12,2)', dataType: 'decimal', nullable: true },
  { name: 'Country', type: 'char(2)', dataType: 'char', nullable: false, default: "('FR')" },
  { name: 'Customer', type: 'int', dataType: 'int', nullable: false },
];

describe('parseCsv', () => {
  it('reads quotes, doubled quotes, line breaks in quotes and CRLF', () => {
    assert.deepEqual(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\r\n1,\r\n'), [
      ['a', 'b'],
      ['x, y', 'say "hi"\nthere'],
      ['1', ''],
    ]);
  });
  it('finds a semicolon or tab separator from the header', () => {
    assert.deepEqual(parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
    assert.deepEqual(parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  });
  it('refuses an unclosed quote', () => {
    assert.throws(() => parseCsv('a\n"oops'), /isn’t closed/);
  });
});

describe('parseRecords', () => {
  it('reads CSV with empty fields as NULL', () => {
    const r = parseRecords('orders.csv', '\uFEFFStatus,Total\nNew,10.50\nPaid,\n');
    assert.equal(r.format, 'csv');
    assert.deepEqual(r.records, [{ Status: 'New', Total: '10.50' }, { Status: 'Paid', Total: null }]);
  });
  it('reads a JSON array and JSON Lines, objects kept as JSON', () => {
    const a = parseRecords('x.json', '[{"Status":"New","Total":1.5,"Meta":{"a":1}},{"Status":null}]');
    assert.deepEqual(a.fields, ['Status', 'Total', 'Meta']);
    assert.deepEqual(a.records[0], { Status: 'New', Total: '1.5', Meta: '{"a":1}' });
    assert.deepEqual(a.records[1], { Status: null });
    const l = parseRecords('x.jsonl', '{"Status":"A"}\n{"Status":"B"}\n');
    assert.equal(l.records.length, 2);
  });
  it('says which line has too many fields', () => {
    assert.throws(() => parseRecords('x.csv', 'a,b\n1,2,3'), /Line 2 has 3 fields/);
  });
});

describe('planImport', () => {
  it('matches fields to columns case aside, says what is left out and what is missing', () => {
    const plan = planImport(columns, parseRecords('x.csv', 'id,status,TOTAL,Note\n1,New,2.5,hello'));
    assert.deepEqual(plan.matched, [{ field: 'status', column: 'Status' }, { field: 'TOTAL', column: 'Total' }]);
    assert.deepEqual(plan.unknown, ['Note']);
    assert.deepEqual(plan.filledByTable, ['id']);
    assert.deepEqual(plan.missing, ['Customer']);
    assert.deepEqual(plan.edits, [{ kind: 'insert', values: [{ column: 'Status', value: 'New' }, { column: 'Total', value: '2.5' }] }]);
  });
});

describe('toCsv', () => {
  it('quotes what needs it, NULL empty', () => {
    assert.equal(toCsv(['a', 'b'], [['x,y', null], [1, true]]), 'a,b\r\n"x,y",\r\n1,true\r\n');
  });
});
