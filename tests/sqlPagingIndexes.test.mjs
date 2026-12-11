// The Data tab's generated SQL stays friendly to indexes (src/shared/sqlPaging.ts): varchar columns
// compared as varchar, the keyset seek as a range, PostgreSQL's own NULL order, heavy columns cut
// without a needless cast. The plans themselves were checked on real servers; these tests keep the SQL.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCountQuery, buildPageQuery, buildRowQuery, fromText, insertScript, seekOf, shownExpr, whereOf } from '../src/shared/sqlPaging.ts';

const col = (name, type, dataType, nullable = false, extra = {}) => ({ name, type, dataType, nullable, ...extra });
const table = (columns, key = ['Id'], extra = {}) => ({ kind: 'table', schema: 'dbo', name: 'T', key, columns, indexes: [], foreignKeys: [], referencedBy: [], ...extra });

const ms = table([
  col('Id', 'int', 'int', false, { primaryKey: 1 }),
  col('Code', 'varchar(50)', 'varchar'),
  col('Pad', 'char(8)', 'char', true),
  col('Name', 'nvarchar(50)', 'nvarchar'),
  col('Score', 'int', 'int', true),
  col('Made', 'datetime2(3)', 'datetime2'),
  col('Body', 'nvarchar(max)', 'nvarchar', true, { heavy: true }),
  col('Old', 'text', 'text', true, { heavy: true }),
]);
const pg = {
  ...table(
    [
      col('id', 'bigint', 'int8'),
      col('code', 'character varying(50)', 'varchar'),
      col('score', 'integer', 'int4', true),
      col('score_nn', 'integer', 'int4'),
      col('made', 'timestamp with time zone', 'timestamptz'),
      col('body', 'text', 'text', true, { heavy: true }),
    ],
    ['id'],
  ),
  schema: 'public',
  name: 't',
};

const page = (engine, details, req) => buildPageQuery(engine, details, { database: 'd', schema: details.schema, table: details.name, conditions: [], ...req });
const count = (engine, details, conditions) => buildCountQuery(engine, details, conditions);

describe('SQL Server: a varchar column compared with ASCII values stays seekable', () => {
  it('is / is not / in compare as varchar', () => {
    const is = count('sqlserver', ms, [{ column: 'Code', op: 'is', value: 'C0500000' }]);
    assert.equal(is.sql, 'SELECT COUNT_BIG(*) FROM [dbo].[T] WHERE [Code] = CAST(@p0 AS varchar(max))');
    assert.deepEqual(is.params, ['C0500000']);
    assert.equal(is.parts[0].text, "SELECT COUNT_BIG(*) FROM [dbo].[T] WHERE [Code] = 'C0500000'");
    assert.equal(count('sqlserver', ms, [{ column: 'Code', op: 'isNot', value: 'x' }]).sql, 'SELECT COUNT_BIG(*) FROM [dbo].[T] WHERE ([Code] <> CAST(@p0 AS varchar(max)) OR [Code] IS NULL)');
    const list = count('sqlserver', ms, [{ column: 'Code', op: 'in', values: ['a', 'b', null] }]);
    assert.equal(list.sql, 'SELECT COUNT_BIG(*) FROM [dbo].[T] WHERE ([Code] IN (CAST(@p0 AS varchar(max)), CAST(@p1 AS varchar(max))) OR [Code] IS NULL)');
    assert.deepEqual(list.params, ['a', 'b']);
  });

  it('starts with is a varchar prefix; contains and the ordering operators keep the nvarchar comparison', () => {
    const starts = count('sqlserver', ms, [{ column: 'Code', op: 'startsWith', value: 'C05_0' }]);
    assert.equal(starts.sql, "SELECT COUNT_BIG(*) FROM [dbo].[T] WHERE [Code] LIKE CAST(@p0 AS varchar(max)) ESCAPE '\\'");
    assert.deepEqual(starts.params, ['C05\\_0%']);
    assert.match(count('sqlserver', ms, [{ column: 'Code', op: 'contains', value: 'x' }]).sql, /WHERE \[Code\] LIKE @p0 ESCAPE/);
    for (const [op, sign] of [['gt', '>'], ['gte', '>='], ['lt', '<'], ['lte', '<=']]) {
      assert.match(count('sqlserver', ms, [{ column: 'Code', op, value: 'x' }]).sql, new RegExp(`WHERE \\[Code\\] ${sign} @p0$`));
    }
  });

  it('char columns count as varchar ones; a value outside printable ASCII keeps the nvarchar comparison', () => {
    assert.match(count('sqlserver', ms, [{ column: 'Pad', op: 'is', value: 'ab' }]).sql, /\[Pad\] = CAST\(@p0 AS varchar\(max\)\)/);
    for (const value of ['café', 'a\tb', 'ア', 'a\nb']) {
      const q = count('sqlserver', ms, [{ column: 'Code', op: 'is', value }]);
      assert.match(q.sql, /WHERE \[Code\] = @p0$/);
    }
    // One value outside is enough for the whole list.
    assert.match(count('sqlserver', ms, [{ column: 'Code', op: 'in', values: ['a', 'é'] }]).sql, /\[Code\] IN \(@p0, @p1\)/);
    assert.match(count('sqlserver', ms, [{ column: 'Code', op: 'is', value: "it's" }]).parts[0].text, /\[Code\] = 'it''s'/);
    assert.match(count('sqlserver', ms, [{ column: 'Code', op: 'is', value: 'é' }]).parts[0].text, /\[Code\] = N'é'/);
  });

  it('leaves nvarchar columns, and PostgreSQL, as they were', () => {
    assert.equal(count('sqlserver', ms, [{ column: 'Name', op: 'is', value: 'x' }]).sql, 'SELECT COUNT_BIG(*) FROM [dbo].[T] WHERE [Name] = @p0');
    assert.equal(count('sqlserver', ms, [{ column: 'Name', op: 'startsWith', value: 'x' }]).sql, "SELECT COUNT_BIG(*) FROM [dbo].[T] WHERE [Name] LIKE @p0 ESCAPE '\\'");
    assert.equal(count('postgres', pg, [{ column: 'code', op: 'is', value: 'x' }]).sql, 'SELECT count(*) FROM "public"."t" WHERE "code" = $1');
    assert.equal(count('postgres', pg, [{ column: 'code', op: 'in', values: ['a', 'b'] }]).sql, 'SELECT count(*) FROM "public"."t" WHERE "code" IN ($1, $2)');
  });

  it('writes a text column’s value quoted in the line shown, a number too', () => {
    assert.equal(count('sqlserver', ms, [{ column: 'Name', op: 'is', value: '5' }]).parts[0].text, "SELECT COUNT_BIG(*) FROM [dbo].[T] WHERE [Name] = N'5'");
    assert.equal(count('sqlserver', ms, [{ column: 'Code', op: 'in', values: ['5', '6'] }]).parts[0].text, "SELECT COUNT_BIG(*) FROM [dbo].[T] WHERE [Code] IN ('5', '6')");
    assert.equal(count('postgres', pg, [{ column: 'code', op: 'is', value: '5' }]).parts[0].text, `SELECT count(*) FROM "public"."t" WHERE "code" = '5'`);
    // A number column keeps its number.
    assert.match(count('sqlserver', ms, [{ column: 'Id', op: 'is', value: '5' }]).parts[0].text, /\[Id\] = CAST\(5 AS int\)/);
  });

  it('the page query stays one SELECT, no semicolon, no OPTION', () => {
    const q = page('sqlserver', ms, { conditions: [{ column: 'Code', op: 'is', value: 'a' }], sort: { column: 'Made', desc: true }, after: ['2026-01-01T00:00:00', '9'] });
    assert.doesNotMatch(q.sql, /;|OPTION/i);
    assert.equal(q.sql.match(/\bSELECT\b/g).length, 1);
  });
});

describe('legacy text and ntext (SQL Server)', () => {
  it('are compared through a cast, LIKE as is', () => {
    assert.equal(count('sqlserver', ms, [{ column: 'Old', op: 'is', value: 'x' }]).sql, 'SELECT COUNT_BIG(*) FROM [dbo].[T] WHERE CAST([Old] AS nvarchar(max)) = @p0');
    assert.equal(count('sqlserver', ms, [{ column: 'Old', op: 'in', values: ['x', 'y'] }]).sql, 'SELECT COUNT_BIG(*) FROM [dbo].[T] WHERE CAST([Old] AS nvarchar(max)) IN (@p0, @p1)');
    assert.match(count('sqlserver', ms, [{ column: 'Old', op: 'gt', value: 'x' }]).sql, /WHERE CAST\(\[Old\] AS nvarchar\(max\)\) > @p0$/);
    assert.match(count('sqlserver', ms, [{ column: 'Old', op: 'isNot', value: 'x' }]).sql, /\(CAST\(\[Old\] AS nvarchar\(max\)\) <> @p0 OR \[Old\] IS NULL\)/);
    assert.match(count('sqlserver', ms, [{ column: 'Old', op: 'startsWith', value: 'x' }]).sql, /WHERE \[Old\] LIKE @p0 ESCAPE/);
    assert.match(count('sqlserver', ms, [{ column: 'Old', op: 'isNull' }]).sql, /WHERE \[Old\] IS NULL$/);
  });
});

describe('the keyset seek is a range an index can seek', () => {
  it('SQL Server, ascending: the first column’s bound, then the OR', () => {
    const q = page('sqlserver', ms, { sort: { column: 'Made' }, after: ['2026-01-01T10:00:00', '9'] });
    assert.match(
      q.sql,
      /WHERE \[Made\] >= CONVERT\(datetime2\(3\), @p0, 126\) AND \(\[Made\] > CONVERT\(datetime2\(3\), @p0, 126\) OR \(\[Made\] = CONVERT\(datetime2\(3\), @p0, 126\) AND \[Id\] > CAST\(@p1 AS int\)\)\) ORDER BY \[Made\], \[Id\]$/,
    );
    assert.deepEqual(q.params, ['2026-01-01T10:00:00', '9']);
    // What the window shows has the bound too, the values in place.
    assert.match(q.parts.map((p) => p.text).join(''), /WHERE \[Made\] >= CONVERT\(datetime2\(3\), N'2026-01-01T10:00:00', 126\) AND \(/);
  });

  it('SQL Server, descending: the key goes the same way, so one index read backward gives the order', () => {
    const q = page('sqlserver', ms, { sort: { column: 'Made', desc: true }, after: ['2026-01-01T10:00:00', '9'] });
    assert.match(q.sql, /WHERE \[Made\] <= CONVERT\(datetime2\(3\), @p0, 126\) AND \(\[Made\] < CONVERT\(datetime2\(3\), @p0, 126\) OR \(\[Made\] = CONVERT\(datetime2\(3\), @p0, 126\) AND \[Id\] < CAST\(@p1 AS int\)\)\)/);
    assert.match(q.sql, / ORDER BY \[Made\] DESC, \[Id\] DESC$/);
    assert.equal(q.asked, 'SELECT * FROM [dbo].[T] ORDER BY [Made] DESC');
    assert.equal(page('sqlserver', ms, { sort: { column: 'Made', desc: true } }).sql.endsWith(' ORDER BY [Made] DESC, [Id] DESC'), true);
  });

  it('SQL Server, a nullable column descending: NULLs come last, the bound has two ranges', () => {
    const q = page('sqlserver', ms, { sort: { column: 'Score', desc: true }, after: ['40', '9'] });
    assert.match(q.sql, /WHERE \(\[Score\] <= CAST\(@p0 AS int\) OR \[Score\] IS NULL\) AND \(\(\[Score\] < CAST\(@p0 AS int\) OR \[Score\] IS NULL\) OR \(\[Score\] = CAST\(@p0 AS int\) AND \[Id\] < CAST\(@p1 AS int\)\)\)/);
    // Ascending, NULLs come first: none is after a value.
    assert.match(page('sqlserver', ms, { sort: { column: 'Score' }, after: ['40', '9'] }).sql, /WHERE \[Score\] >= CAST\(@p0 AS int\) AND \(\[Score\] > CAST\(@p0 AS int\) OR /);
  });

  it('SQL Server, after a NULL: the NULLs left, no bound to add', () => {
    assert.match(page('sqlserver', ms, { sort: { column: 'Score', desc: true }, after: [null, '9'] }).sql, /WHERE \(\[Score\] IS NULL AND \[Id\] < CAST\(@p0 AS int\)\) ORDER BY/);
    assert.match(page('sqlserver', ms, { sort: { column: 'Score' }, after: [null, '9'] }).sql, /WHERE \(\[Score\] IS NOT NULL OR \(\[Score\] IS NULL AND \[Id\] > CAST\(@p0 AS int\)\)\) ORDER BY/);
  });

  it('a key alone, or a sort that is the key, is already one range', () => {
    assert.match(page('sqlserver', ms, { after: ['5'] }).sql, /WHERE \[Id\] > CAST\(@p0 AS int\) ORDER BY \[Id\]$/);
    assert.match(page('sqlserver', ms, { sort: { column: 'Id', desc: true }, after: ['5'] }).sql, /WHERE \[Id\] < CAST\(@p0 AS int\) ORDER BY \[Id\] DESC$/);
    assert.match(page('postgres', pg, { sort: { column: 'id', desc: true }, after: ['5'] }).sql, /WHERE "id" < \$1::bigint ORDER BY "id" DESC LIMIT 51$/);
  });

  it('PostgreSQL compares the columns as one row when none is NULL and they go the same way', () => {
    const asc = page('postgres', pg, { sort: { column: 'score_nn' }, after: ['40', '9'] });
    assert.match(asc.sql, /WHERE \("score_nn", "id"\) > \(\$1::integer, \$2::bigint\) ORDER BY "score_nn", "id" LIMIT 51$/);
    assert.match(asc.parts.map((p) => p.text).join(''), /WHERE \("score_nn", "id"\) > \(40::integer, 9::bigint\) ORDER BY/);
    const desc = page('postgres', pg, { sort: { column: 'made', desc: true }, after: ['2026-03-01 10:00:00+00', '9'] });
    assert.match(desc.sql, /WHERE \("made", "id"\) < \(\$1::timestamp with time zone, \$2::bigint\) ORDER BY "made" DESC, "id" DESC LIMIT 51$/);
    // A composite key: the sort, then each key column.
    const composite = { ...pg, key: ['id', 'score_nn'] };
    assert.match(page('postgres', composite, { sort: { column: 'made' }, after: ['2026-03-01 10:00:00+00', '9', '3'] }).sql, /WHERE \("made", "id", "score_nn"\) > \(\$1::timestamp with time zone, \$2::bigint, \$3::integer\)/);
  });

  it('PostgreSQL: a column that can be NULL keeps the OR form, with the NULLs where PostgreSQL puts them', () => {
    const asc = page('postgres', pg, { sort: { column: 'score' }, after: ['40', '9'] });
    // Ascending, NULLs come last: they are after every value, and no one bound holds them.
    assert.match(asc.sql, /WHERE \(\("score" > \$1::integer OR "score" IS NULL\) OR \("score" = \$1::integer AND "id" > \$2::bigint\)\) ORDER BY "score", "id" LIMIT 51$/);
    // Descending, NULLs come first: none is after a value.
    const desc = page('postgres', pg, { sort: { column: 'score', desc: true }, after: ['40', '9'] });
    assert.match(desc.sql, /WHERE "score" <= \$1::integer AND \("score" < \$1::integer OR \("score" = \$1::integer AND "id" < \$2::bigint\)\) ORDER BY "score" DESC, "id" DESC LIMIT 51$/);
  });

  it('PostgreSQL after a NULL', () => {
    assert.match(page('postgres', pg, { sort: { column: 'score' }, after: [null, '9'] }).sql, /WHERE \("score" IS NULL AND "id" > \$1::bigint\) ORDER BY "score", "id"/);
    assert.match(page('postgres', pg, { sort: { column: 'score', desc: true }, after: [null, '9'] }).sql, /WHERE \("score" IS NOT NULL OR \("score" IS NULL AND "id" < \$1::bigint\)\) ORDER BY "score" DESC, "id" DESC/);
  });

  it('mixed directions (seekOf called directly) are the OR with its bound, never a row value', () => {
    const cols = [pg.columns[3], pg.columns[0]];
    const s = seekOf('postgres', cols, [true, false], ['7', '9'], 0);
    assert.equal(s.sql, '"score_nn" <= $1::integer AND ("score_nn" < $1::integer OR ("score_nn" = $1::integer AND "id" > $2::bigint))');
    assert.deepEqual(s.params, ['7', '9']);
    assert.equal(seekOf('sqlserver', [ms.columns[0]], [false], ['7'], 0).sql, '[Id] > CAST(@p0 AS int)');
  });

  it('PostgreSQL has its own NULL order: no NULLS FIRST or LAST in the ORDER BY', () => {
    for (const desc of [false, true]) {
      const q = page('postgres', pg, { sort: { column: 'score', ...(desc ? { desc } : {}) } });
      assert.doesNotMatch(q.sql, /NULLS/);
      assert.match(q.sql, desc ? /ORDER BY "score" DESC, "id" DESC LIMIT 51$/ : /ORDER BY "score", "id" LIMIT 51$/);
    }
  });

  it('a table without a key keeps its path', () => {
    const q = page('postgres', { ...pg, key: undefined }, { sort: { column: 'score' }, after: ['4', '9'] });
    assert.equal(q.noKey, true);
    assert.doesNotMatch(q.sql, /WHERE/);
    assert.match(q.sql, /ORDER BY "score" LIMIT 1001$/);
  });

  it('the parts of the line shown read as the query sent', () => {
    const q = page('sqlserver', ms, { sort: { column: 'Made', desc: true }, after: ['2026-01-01T10:00:00', '9'] });
    const shown = q.parts.map((p) => p.text).join('');
    assert.match(shown, / ORDER BY \[Made\] DESC, \[Id\] DESC$/);
    assert.ok(q.parts.some((p) => p.rewritten?.includes('never OFFSET')));
    assert.ok(q.parts.some((p) => p.rewritten?.startsWith('the key after the sort')));
  });
});

describe('a sort on a cut column orders by the table’s own', () => {
  it('names the table in ORDER BY for a heavy column that is shown', () => {
    assert.match(page('sqlserver', ms, { sort: { column: 'Body' } }).sql, /ORDER BY \[T\]\.\[Body\], \[Id\]$/);
    assert.match(page('sqlserver', ms, { sort: { column: 'Body', desc: true }, after: ['abc', '4'] }).sql, /ORDER BY \[T\]\.\[Body\] DESC, \[Id\] DESC$/);
    assert.match(page('postgres', pg, { sort: { column: 'body' } }).sql, /ORDER BY "t"\."body", "id" LIMIT 51$/);
  });

  it('leaves the others as they are: a plain column, or a heavy one that is not read', () => {
    assert.match(page('sqlserver', ms, { sort: { column: 'Made' } }).sql, /ORDER BY \[Made\], \[Id\]$/);
    assert.match(page('sqlserver', ms, { sort: { column: 'Body' }, columns: ['Id', 'Made'] }).sql, /ORDER BY \[Body\], \[Id\]$/);
  });
});

describe('heavy columns are cut without a needless cast', () => {
  it('SQL Server: text and ntext can’t be LEFT; (n)varchar(max) can; xml and the others are written as text first', () => {
    assert.equal(shownExpr('sqlserver', ms.columns[7]).expr, 'SUBSTRING([Old], 1, 201) AS [Old]');
    assert.equal(shownExpr('sqlserver', col('N', 'ntext', 'ntext', true)).expr, 'SUBSTRING([N], 1, 201) AS [N]');
    assert.equal(shownExpr('sqlserver', ms.columns[6]).expr, 'LEFT([Body], 201) AS [Body]');
    assert.equal(shownExpr('sqlserver', col('X', 'xml', 'xml', true)).expr, 'LEFT(CAST([X] AS nvarchar(max)), 201) AS [X]');
    assert.equal(shownExpr('sqlserver', col('Im', 'image', 'image', true)).expr, 'SUBSTRING([Im], 1, 101) AS [Im]');
    assert.equal(shownExpr('sqlserver', ms.columns[7]).cut, true);
  });

  it('PostgreSQL: text and varchar as they are; json, jsonb and the rest as text', () => {
    assert.equal(shownExpr('postgres', pg.columns[5]).expr, 'left("body", 201) AS "body"');
    assert.equal(shownExpr('postgres', col('v', 'character varying', 'varchar', true)).expr, 'left("v", 201) AS "v"');
    assert.equal(shownExpr('postgres', col('j', 'jsonb', 'jsonb', true)).expr, 'left("j"::text, 201) AS "j"');
    assert.equal(shownExpr('postgres', col('x', 'xml', 'xml', true)).expr, 'left("x"::text, 201) AS "x"');
    assert.equal(shownExpr('postgres', col('b', 'bytea', 'bytea', true)).expr, 'substring("b" from 1 for 101) AS "b"');
    assert.equal(shownExpr('postgres', col('c', 'citext', 'citext', true)).expr, 'left("c"::text, 201) AS "c"');
    assert.equal(shownExpr('postgres', col('n', 'integer', 'int4')).cut, false);
  });
});

describe('a varchar read back in its own code page', () => {
  it('casts as before unless the column says its collation', () => {
    const plain = col('Code', 'varchar(20)', 'varchar');
    assert.equal(fromText('sqlserver', plain, '@p0'), 'CAST(@p0 AS varchar(20))');
    const japanese = { ...plain, collation: 'Japanese_CI_AS' };
    assert.equal(fromText('sqlserver', japanese, '@p0'), 'CAST(@p0 COLLATE Japanese_CI_AS AS varchar(20))');
    assert.equal(fromText('sqlserver', { ...japanese, collation: 'x; DROP TABLE y' }, '@p0'), 'CAST(@p0 AS varchar(20))');
    assert.equal(fromText('sqlserver', { ...col('Name', 'nvarchar(20)', 'nvarchar'), collation: 'Japanese_CI_AS' }, '@p0'), 'CAST(@p0 AS nvarchar(20))');
    const q = page('sqlserver', table([col('Id', 'int', 'int'), { ...plain, collation: 'Japanese_CI_AS' }]), { sort: { column: 'Code' }, after: ['アあ0', '3'] });
    assert.match(q.sql, /\[Code\] >= CAST\(@p0 COLLATE Japanese_CI_AS AS varchar\(20\)\) AND /);
  });
});

describe('a text value written in place keeps its digits', () => {
  it('Copy as INSERT, the row query and the seek write a text column’s number quoted', () => {
    const zips = table([col('Id', 'int', 'int'), col('Zip', 'varchar(10)', 'varchar', true), col('Note', 'nvarchar(20)', 'nvarchar', true)]);
    assert.equal(
      insertScript('sqlserver', zips, ['Id', 'Zip', 'Note'], [['1', '00123', '007']]),
      "INSERT INTO [dbo].[T] ([Id], [Zip], [Note]) VALUES (CAST(1 AS int), CAST(N'00123' AS varchar(10)), CAST(N'007' AS nvarchar(20)));",
    );
    const pgZips = { ...zips, schema: 'public', name: 't', columns: [col('id', 'integer', 'int4'), col('zip', 'character varying(10)', 'varchar', true)] };
    assert.equal(insertScript('postgres', pgZips, ['id', 'zip'], [['1', '00123']]), `INSERT INTO "public"."t" ("id", "zip") VALUES (1::integer, '00123'::character varying(10));`);
    const row = buildRowQuery('sqlserver', { ...zips, key: ['Zip'] }, zips.columns, ['1', '00123', null]);
    assert.equal(row.parts[0].text, "SELECT [Id], [Zip], [Note] FROM [dbo].[T] WHERE [Zip] = CAST(N'00123' AS varchar(10))");
    assert.match(page('sqlserver', { ...zips, key: ['Zip'] }, { after: ['00123'] }).parts.map((p) => p.text).join(''), /WHERE \[Zip\] > CAST\(N'00123' AS varchar\(10\)\)/);
  });
});

describe('whereOf keeps its shape', () => {
  it('returns the conditions, their parameters and the line shown', () => {
    const w = whereOf('sqlserver', ms, [{ column: 'Code', op: 'is', value: 'a' }, { column: 'Score', op: 'gt', value: '4' }], 2);
    assert.deepEqual(w.sql, ['[Code] = CAST(@p2 AS varchar(max))', '[Score] > CAST(@p3 AS int)']);
    assert.deepEqual(w.params, ['a', '4']);
    assert.deepEqual(w.shown, ["[Code] = 'a'", '[Score] > CAST(4 AS int)']);
  });
});
