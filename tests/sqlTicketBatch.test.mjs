// A ticket's consecutive INSERTs as one request (src/shared/sqlTicketBatch.ts): built from the
// statements sqlPaging.ts writes, so the batch holds exactly them.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildEdit } from '../src/shared/sqlPaging.ts';
import { BATCH_CHARS, BATCH_PARAMS, BATCH_ROWS, insertParts, planInsertBatches } from '../src/shared/sqlTicketBatch.ts';

const ss = {
  kind: 'table',
  schema: 'dbo',
  name: 'Orders',
  columns: [
    { name: 'Id', type: 'int', dataType: 'int', nullable: false, identity: true, primaryKey: 1 },
    { name: 'Status', type: 'nvarchar(20)', dataType: 'nvarchar', nullable: false },
    { name: '@p1', type: 'int', dataType: 'int', nullable: true },
    { name: 'Rv', type: 'timestamp', dataType: 'timestamp', nullable: false, rowVersion: true },
  ],
  indexes: [],
  foreignKeys: [],
  referencedBy: [],
  key: ['Id'],
  versionColumn: 'Rv',
};

const pg = {
  kind: 'table',
  schema: 'public',
  name: 'orders',
  columns: [
    { name: 'id', type: 'integer', dataType: 'int4', nullable: false, identity: true, primaryKey: 1 },
    { name: 'status', type: 'text', dataType: 'text', nullable: false },
    { name: 'a VALUES (b', type: 'integer', dataType: 'int4', nullable: true },
    { name: 'total', type: 'numeric(12,2)', dataType: 'numeric', nullable: true },
  ],
  indexes: [],
  foreignKeys: [],
  referencedBy: [],
  key: ['id'],
  versionColumn: 'xmin',
};

const insert = (status, extra = [], column = 'Status') => ({ kind: 'insert', values: [{ column, value: status }, ...extra] });
const stmt = (engine, details, edit) => {
  const q = buildEdit(engine, details, edit);
  return { sql: q.sql, params: q.params };
};

describe('SQL Server', () => {
  it('joins the statements of a run, their parameters moved up in turn', () => {
    const edits = [insert('A', [{ column: '@p1', value: '7' }]), insert('B', [{ column: '@p1', value: null }]), insert('C', [{ column: '@p1', value: '9' }])];
    const inserts = edits.map((e) => stmt('sqlserver', ss, e));
    const [b, ...rest] = planInsertBatches('sqlserver', inserts);
    assert.equal(rest.length, 0);
    assert.deepEqual([b.from, b.to], [0, 3]);
    assert.deepEqual(b.params, ['A', '7', 'B', 'C', '9']);
    const lines = b.sql.split(';\n');
    assert.equal(lines.length, 3);
    // The one-row statement is the edit's own; the next ones name their parameters after the first's.
    assert.equal(lines[0], inserts[0].sql);
    assert.match(lines[1], /VALUES \(CAST\(@p2 AS nvarchar\(20\)\), NULL\)$/);
    assert.match(lines[2], /VALUES \(CAST\(@p3 AS nvarchar\(20\)\), CAST\(@p4 AS int\)\)$/);
  });

  it('leaves a column named like a parameter alone', () => {
    const inserts = [insert('A', [{ column: '@p1', value: '7' }]), insert('B', [{ column: '@p1', value: '8' }])].map((e) => stmt('sqlserver', ss, e));
    const [b] = planInsertBatches('sqlserver', inserts);
    assert.equal(b.sql.split(';\n')[1].startsWith('INSERT INTO [dbo].[Orders] ([Status], [@p1]) OUTPUT'), true);
    assert.match(b.sql.split(';\n')[1], /VALUES \(CAST\(@p2 AS nvarchar\(20\)\), CAST\(@p3 AS int\)\)$/);
  });

  it('keeps identity inserts as they are', () => {
    const edit = (id) => ({ kind: 'insert', values: [{ column: 'Id', value: id }, { column: 'Status', value: 'x' }], withIdentity: true, exact: true });
    const inserts = [edit('1'), edit('2')].map((e) => stmt('sqlserver', ss, e));
    const [b] = planInsertBatches('sqlserver', inserts);
    assert.deepEqual(b.sql.split(';\n').map((x) => x.startsWith('SET IDENTITY_INSERT [dbo].[Orders] ON; INSERT') && x.endsWith('; SET IDENTITY_INSERT [dbo].[Orders] OFF')), [true, true]);
    assert.ok(b.sql.includes('@p2') && b.sql.includes('@p3'));
  });

  it('cuts runs at the rows and the parameters a request takes, and at anything else', () => {
    const one = stmt('sqlserver', ss, insert('A'));
    const many = Array.from({ length: BATCH_ROWS.sqlserver * 2 + 7 }, () => one);
    assert.deepEqual(planInsertBatches('sqlserver', many).map((b) => [b.from, b.to]), [
      [0, BATCH_ROWS.sqlserver],
      [BATCH_ROWS.sqlserver, BATCH_ROWS.sqlserver * 2],
      [BATCH_ROWS.sqlserver * 2, BATCH_ROWS.sqlserver * 2 + 7],
    ]);
    const heavy = { sql: one.sql, params: Array.from({ length: 700 }, () => 'x') };
    assert.deepEqual(planInsertBatches('sqlserver', [heavy, heavy, heavy, heavy]).map((b) => [b.from, b.to]), [[0, 2], [2, 4]]);
    assert.ok(2 * 700 <= BATCH_PARAMS.sqlserver && 3 * 700 > BATCH_PARAMS.sqlserver);
    // Big cells: no more than BATCH_CHARS of values in a request, a row that is too big alone.
    const big = (chars) => ({ sql: one.sql, params: ['x'.repeat(chars)] });
    assert.deepEqual(planInsertBatches('sqlserver', [big(900_000), big(900_000), big(900_000), big(900_000), big(900_000)]).map((b) => [b.from, b.to]), [[0, 2], [2, 4]]);
    assert.deepEqual(planInsertBatches('sqlserver', [big(10), big(BATCH_CHARS + 1), big(10), big(10)]).map((b) => [b.from, b.to]), [[2, 4]]);
    // An update between two inserts, a single insert: no batch.
    assert.deepEqual(planInsertBatches('sqlserver', [one, null, one]), []);
    assert.deepEqual(planInsertBatches('sqlserver', [one, one, null, one, one, one]).map((b) => [b.from, b.to]), [[0, 2], [3, 6]]);
  });
});

describe('PostgreSQL', () => {
  it('makes one multi-row INSERT of a run that names the same columns', () => {
    const edits = [insert('A', [{ column: 'a VALUES (b', value: '1' }], 'status'), insert('B', [{ column: 'a VALUES (b', value: null }], 'status'), insert('C', [{ column: 'a VALUES (b', value: '3' }], 'status')];
    const inserts = edits.map((e) => stmt('postgres', pg, e));
    const [b, ...rest] = planInsertBatches('postgres', inserts);
    assert.equal(rest.length, 0);
    assert.deepEqual(b.params, ['A', '1', 'B', 'C', '3']);
    assert.equal(
      b.sql,
      'INSERT INTO "public"."orders" ("status", "a VALUES (b") VALUES ($1::text, $2::integer), ($3::text, NULL), ($4::text, $5::integer) RETURNING "id"::text, xmin::text',
    );
  });

  it('keeps OVERRIDING SYSTEM VALUE', () => {
    const edit = (id) => ({ kind: 'insert', values: [{ column: 'id', value: id }, { column: 'status', value: 'x' }], withIdentity: true, exact: true });
    const [b] = planInsertBatches('postgres', [edit('1'), edit('2')].map((e) => stmt('postgres', pg, e)));
    assert.match(b.sql, /^INSERT INTO "public"."orders" \("id", "status"\) OVERRIDING SYSTEM VALUE VALUES \(.*\), \(\$3.*\$4.*\) RETURNING /);
  });

  it('splits where the columns differ, and leaves DEFAULT VALUES and lone rows', () => {
    const a = stmt('postgres', pg, insert('A', [], 'status'));
    const b = stmt('postgres', pg, { kind: 'insert', values: [{ column: 'status', value: 'x' }, { column: 'total', value: '5' }] });
    const none = stmt('postgres', pg, { kind: 'insert', values: [] });
    assert.deepEqual(planInsertBatches('postgres', [a, a, b, b, none, none, a]).map((x) => [x.from, x.to]), [[0, 2], [2, 4]]);
    assert.deepEqual(planInsertBatches('postgres', [a, b, a, b]), []);
  });

  it('reads the parts of one INSERT, quotes and parentheses included', () => {
    const p = insertParts('INSERT INTO "public"."t" ("a)", "b") VALUES ($1::text, \'(\'\'x\', coalesce($2, 3)) RETURNING "id"::text');
    assert.deepEqual(p, { head: 'INSERT INTO "public"."t" ("a)", "b") VALUES ', tuple: "($1::text, '(''x', coalesce($2, 3))", tail: ' RETURNING "id"::text' });
    assert.equal(insertParts('INSERT INTO "t" DEFAULT VALUES'), null);
    assert.equal(insertParts('UPDATE "t" SET "a" = 1'), null);
  });
});
