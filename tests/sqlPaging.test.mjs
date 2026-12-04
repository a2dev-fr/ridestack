// A table read page after page by key, its SELECT * rewritten (src/shared/sqlPaging.ts, 3A).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildCountQuery,
  buildPageQuery,
  buildRowQuery,
  cursorColumnsOf,
  likePattern,
  quoteIdent,
  seekOf,
  sentenceOf,
} from '../src/shared/sqlPaging.ts';

const orders = {
  kind: 'table',
  schema: 'dbo',
  name: 'Orders',
  key: ['Id'],
  versionColumn: 'RowVer',
  columns: [
    { name: 'Id', type: 'int', dataType: 'int', nullable: false, primaryKey: 1 },
    { name: 'Status', type: 'nvarchar(20)', dataType: 'nvarchar', nullable: false },
    { name: 'PlacedAt', type: 'datetime2(7)', dataType: 'datetime2', nullable: true },
    { name: 'Notes', type: 'nvarchar(max)', dataType: 'nvarchar', nullable: true, heavy: true },
    { name: 'RowVer', type: 'timestamp', dataType: 'timestamp', nullable: false, rowVersion: true },
  ],
  indexes: [],
  foreignKeys: [],
  referencedBy: [],
};

const pgOrders = {
  ...orders,
  schema: 'public',
  name: 'orders',
  key: ['id'],
  versionColumn: 'xmin',
  columns: [
    { name: 'id', type: 'bigint', dataType: 'int8', nullable: false },
    { name: 'status', type: 'text', dataType: 'text', nullable: false },
    { name: 'placed_at', type: 'timestamp with time zone', dataType: 'timestamptz', nullable: true },
    { name: 'data', type: 'jsonb', dataType: 'jsonb', nullable: true },
  ],
};

describe('quoting', () => {
  it('quotes names for each engine', () => {
    assert.equal(quoteIdent('sqlserver', 'a]b'), '[a]]b]');
    assert.equal(quoteIdent('postgres', 'a"b'), '"a""b"');
  });
  it('escapes LIKE patterns', () => {
    assert.equal(likePattern('50%_[x]\\', 'contains'), '%50\\%\\_\\[x]\\\\%');
    assert.equal(likePattern('ab', 'startsWith'), 'ab%');
  });
});

describe('the first page', () => {
  it('names the columns, cuts the heavy one, adds the version and the key as text (SQL Server)', () => {
    const q = buildPageQuery('sqlserver', orders, { database: 'Shop', schema: 'dbo', table: 'Orders', conditions: [] });
    assert.equal(
      q.sql,
      'SELECT TOP (51) [Id], [Status], [PlacedAt], LEFT([Notes], 201) AS [Notes], [RowVer], CONVERT(nvarchar(4000), [Id]) AS __c0 FROM [dbo].[Orders] ORDER BY [Id]',
    );
    assert.deepEqual(q.params, []);
    assert.deepEqual(q.cut, [3]);
    assert.equal(q.version, undefined);
    assert.equal(q.asked, 'SELECT * FROM [dbo].[Orders]');
    assert.equal(q.parts.map((p) => p.text).join(''), q.sql);
    assert.ok(q.parts.some((p) => p.rewritten?.startsWith('cut to 200')));
  });

  it('leaves hidden columns out and reads the version column apart', () => {
    const q = buildPageQuery('sqlserver', orders, { database: 'Shop', schema: 'dbo', table: 'Orders', columns: ['Status', 'Id'], conditions: [] });
    assert.match(q.sql, /^SELECT TOP \(51\) \[Status\], \[Id\], \[RowVer\] AS __v, /);
    assert.doesNotMatch(q.sql, /Notes|PlacedAt/);
    assert.equal(q.version, 'RowVer');
  });

  it('reads PostgreSQL with xmin, LIMIT and text casts', () => {
    const q = buildPageQuery('postgres', pgOrders, { database: 'shop', schema: 'public', table: 'orders', conditions: [] });
    assert.equal(
      q.sql,
      'SELECT "id", left("status", 201) AS "status", "placed_at", left("data"::text, 201) AS "data", xmin::text AS __v, "id"::text AS __c0 FROM "public"."orders" ORDER BY "id" LIMIT 51',
    );
  });

  it('stops at 1,000 rows without a key', () => {
    const q = buildPageQuery('postgres', { ...pgOrders, key: undefined, versionColumn: undefined }, { database: 'd', schema: 'public', table: 'orders', conditions: [] });
    assert.equal(q.noKey, true);
    assert.match(q.sql, /LIMIT 1001$/);
    assert.doesNotMatch(q.sql, /ORDER BY/);
  });

  it('refuses a column the table doesn’t have', () => {
    assert.throws(() => buildPageQuery('sqlserver', orders, { database: 'x', schema: 'dbo', table: 'Orders', columns: ['Id; DROP TABLE x'], conditions: [] }), /no column/);
    assert.throws(() => buildPageQuery('sqlserver', orders, { database: 'x', schema: 'dbo', table: 'Orders', conditions: [{ column: 'Nope', op: 'is', value: '1' }] }), /no column/);
  });
});

describe('the sentence’s conditions', () => {
  it('sends values as parameters, cast to the column’s type', () => {
    const q = buildPageQuery('sqlserver', orders, {
      database: 'x',
      schema: 'dbo',
      table: 'Orders',
      conditions: [
        { column: 'Status', op: 'is', value: "Ship'd" },
        { column: 'PlacedAt', op: 'gt', value: '2026-01-01' },
        { column: 'Notes', op: 'contains', value: '50%' },
        { column: 'PlacedAt', op: 'isNotNull' },
      ],
    });
    assert.match(q.sql, /WHERE \[Status\] = @p0 AND \[PlacedAt\] > CONVERT\(datetime2\(7\), @p1, 126\) AND \[Notes\] LIKE @p2 ESCAPE '\\' AND \[PlacedAt\] IS NOT NULL ORDER BY/);
    assert.deepEqual(q.params, ["Ship'd", '2026-01-01', '%50\\%%']);
    assert.match(q.asked, /\[Status\] = N'Ship''d'/);
  });

  it('uses ILIKE and $n on PostgreSQL', () => {
    const q = buildCountQuery('postgres', pgOrders, [
      { column: 'status', op: 'startsWith', value: 'sh' },
      { column: 'id', op: 'gte', value: '10' },
    ]);
    assert.equal(q.sql, `SELECT count(*) FROM "public"."orders" WHERE "status" ILIKE $1 ESCAPE '\\' AND "id" >= $2::bigint`);
    assert.deepEqual(q.params, ['sh%', '10']);
  });

  it('writes the sentence', () => {
    assert.equal(
      sentenceOf('Orders', [{ column: 'Status', op: 'is', value: 'Shipped' }, { column: 'PlacedAt', op: 'gt', value: '2026-01-01' }], { column: 'PlacedAt', desc: true }, orders.columns),
      'Show Orders where Status is Shipped and PlacedAt is after 2026-01-01, newest first',
    );
    assert.equal(sentenceOf('Orders', [], { column: 'Id', desc: true }, orders.columns), 'Show Orders, largest Id first');
  });
});

describe('the next pages', () => {
  it('starts after the last row by key', () => {
    const q = buildPageQuery('sqlserver', orders, { database: 'x', schema: 'dbo', table: 'Orders', conditions: [], after: ['50'] });
    assert.match(q.sql, /WHERE \[Id\] > CAST\(@p0 AS int\) ORDER BY \[Id\]$/);
    assert.deepEqual(q.params, ['50']);
    assert.ok(q.parts.some((p) => p.rewritten?.includes('never OFFSET')));
  });

  it('seeks after the sort then the key, the key going the sort’s way (PostgreSQL: NULL is the highest value)', () => {
    const q = buildPageQuery('postgres', pgOrders, {
      database: 'x',
      schema: 'public',
      table: 'orders',
      conditions: [],
      sort: { column: 'placed_at', desc: true },
      after: ['2026-03-01 10:00:00.123456+00', '42'],
    });
    assert.match(q.sql, /__c0, "id"::text AS __c1 FROM/);
    // Descending, PostgreSQL's NULLs come first: none is after a value, and the first column's range is one condition an index seeks.
    assert.match(
      q.sql,
      /WHERE "placed_at" <= \$1::timestamp with time zone AND \("placed_at" < \$1::timestamp with time zone OR \("placed_at" = \$1::timestamp with time zone AND "id" < \$2::bigint\)\) ORDER BY "placed_at" DESC, "id" DESC LIMIT 51$/,
    );
    // Each value is one parameter, used wherever the seek needs it.
    assert.deepEqual(q.params, ['2026-03-01 10:00:00.123456+00', '42']);
  });

  it('after a NULL (SQL Server, NULL the lowest): ascending, the values; descending, only the rest of the NULLs', () => {
    const cols = [orders.columns[2], orders.columns[0]];
    const asc = seekOf('sqlserver', cols, [false, false], [null, '7'], 0);
    assert.equal(asc.sql, '([PlacedAt] IS NOT NULL OR ([PlacedAt] IS NULL AND [Id] > CAST(@p0 AS int)))');
    const desc = seekOf('sqlserver', cols, [true, false], [null, '7'], 0);
    assert.equal(desc.sql, '([PlacedAt] IS NULL AND [Id] > CAST(@p0 AS int))');
  });

  it('reads one row in full by its key', () => {
    const cursorCols = cursorColumnsOf(orders, { column: 'Status' });
    assert.deepEqual(cursorCols.map((c) => c.name), ['Status', 'Id']);
    const q = buildRowQuery('sqlserver', orders, cursorCols, ['Shipped', '12']);
    assert.equal(q.sql, 'SELECT [Id], [Status], [PlacedAt], [Notes], [RowVer] FROM [dbo].[Orders] WHERE [Id] = CAST(@p0 AS int)');
    assert.deepEqual(q.params, ['12']);
  });
});
