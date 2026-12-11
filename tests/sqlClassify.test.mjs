// What a SQL text does, before it is sent (src/shared/sqlClassify.ts, decisions 5A and 6A).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifySql, readOnlyRefusal, splitBatches, sqlQueryAt, sqlQueryRanges, tokenize } from '../src/shared/sqlClassify.ts';

const kind = (engine, text) => classifySql(engine, text).kind;

describe('tokenizing', () => {
  it('reads strings, quoted names and comments of each engine', () => {
    const t = tokenize('sqlserver', "SELECT [a]]b], N'it''s' /* x /* nested */ y */ -- end\nFROM t");
    assert.deepEqual(t.map((x) => x.kind), ['word', 'quoted', 'punct', 'string', 'word', 'word']);
    assert.equal(t[1].value, 'a]b');
    const p = tokenize('postgres', "SELECT $tag$ DELETE $tag$, E'a\\'b', \"Col\"\"x\" FROM t WHERE id = $1");
    assert.deepEqual(p.map((x) => x.kind).slice(0, 6), ['word', 'string', 'punct', 'string', 'punct', 'quoted']);
    assert.equal(p.at(-1).kind, 'variable');
  });

  it('refuses unclosed strings and comments', () => {
    assert.throws(() => tokenize('sqlserver', "SELECT 'x"), /string/);
    assert.throws(() => tokenize('postgres', 'SELECT /* x'), /comment/);
  });
});

describe('query at the cursor', () => {
  const at = (engine, text, position, end = position) => sqlQueryAt(text, sqlQueryRanges(engine, text), position, end);
  const body = (text, range) => range && text.slice(range.from, range.to);

  it('runs the selection or a single statement, ignoring semicolons inside strings, comments and parentheses', () => {
    const text = "SELECT 1;\n\n/* note ; */\nWITH q AS (SELECT $tag$a;b$tag$ AS name)\nSELECT name FROM q;\n\nDELETE FROM q;";
    const query = at('postgres', text, text.indexOf('name FROM'));
    assert.equal(body(text, query), '/* note ; */\nWITH q AS (SELECT $tag$a;b$tag$ AS name)\nSELECT name FROM q;');
    assert.equal(query.kind, 'statement');
    assert.equal(body(text, at('postgres', text, 0, 'SELECT 1'.length)), 'SELECT 1');
    assert.equal(at('postgres', text, text.indexOf('\n\n') + 1), null);
    assert.equal(at('postgres', text, 9, 11), null);
  });

  it('leaves an unfinished later statement out of an earlier run', () => {
    const text = "SELECT 1;\nSELECT 'unfinished";
    assert.equal(body(text, at('postgres', text, 0)), 'SELECT 1;');
    assert.equal(body(text, at('postgres', text, text.length)), "SELECT 'unfinished");
  });

  it('separates T-SQL reads without semicolons while keeping the CTE and UNION together', () => {
    const read = 'WITH q AS (SELECT 1 AS n)\nSELECT n FROM q\nUNION ALL SELECT 2';
    const text = `${read}\nSELECT 3\nUPDATE t SET n = 0`;
    assert.equal(body(text, at('sqlserver', text, text.indexOf('SELECT n'))), read);
    assert.equal(body(text, at('sqlserver', text, text.indexOf('SELECT 3'))), 'SELECT 3');
    assert.equal(body(text, at('sqlserver', text, text.indexOf('UPDATE'))), 'UPDATE t SET n = 0');
  });

  it('keeps dependent T-SQL together up to a real GO line, preserving original offsets', () => {
    const first = "DECLARE @value nvarchar(max) = N'first\r\nGO\r\nlast';\r\nSELECT @value;";
    const text = `${first}\r\nGO -- a separator\r\nSELECT 2; SELECT 3;`;
    const query = at('sqlserver', text, text.indexOf('SELECT @value'));
    assert.equal(query.kind, 'batch');
    assert.equal(body(text, query), first);
    assert.equal(body(text, at('sqlserver', text, text.indexOf('SELECT 3'))), 'SELECT 3;');
    assert.deepEqual(splitBatches(text), [{ text: first, line: 1 }, { text: 'SELECT 2; SELECT 3;', line: 6 }]);
    assert.equal(classifySql('sqlserver', text).statements.at(-1).start, text.indexOf('SELECT 3'));
  });
});

describe('classifying', () => {
  it('reads', () => {
    for (const engine of ['sqlserver', 'postgres']) {
      assert.equal(kind(engine, 'SELECT * FROM Orders o JOIN Customers c ON c.Id = o.CustomerId WHERE o.Status = 1'), 'read');
      assert.equal(kind(engine, 'WITH x AS (SELECT 1 AS a) SELECT a FROM x UNION ALL SELECT 2'), 'read');
    }
    assert.equal(kind('sqlserver', "SELECT 'DELETE FROM t' AS text"), 'read');
    assert.equal(kind('sqlserver', "-- DROP TABLE t\nSELECT 1"), 'read');
    assert.equal(kind('postgres', 'EXPLAIN SELECT 1'), 'read');
    assert.equal(kind('postgres', 'SHOW search_path'), 'read');
    assert.equal(kind('sqlserver', 'DECLARE @n int = 5; SELECT TOP (@n) * FROM t'), 'read');
    assert.equal(kind('sqlserver', "EXEC sp_help 'dbo.Orders'"), 'read');
    assert.equal(kind('sqlserver', 'SET NOCOUNT ON; SELECT 1'), 'read');
  });

  it('names the tables', () => {
    const c = classifySql('sqlserver', 'SELECT * FROM [dbo].[Orders] o JOIN sales.Customers c ON 1=1 WHERE EXISTS (SELECT 1 FROM Lines)');
    assert.deepEqual(c.tables, ['dbo.Orders', 'sales.Customers', 'Lines']);
  });

  it('writes', () => {
    for (const engine of ['sqlserver', 'postgres']) {
      assert.equal(kind(engine, "UPDATE Orders SET Status = 'x' WHERE Id = 1"), 'write');
      assert.equal(kind(engine, 'INSERT INTO t (a) SELECT a FROM s'), 'write');
      assert.equal(kind(engine, 'SELECT 1; DELETE FROM t'), 'write');
      assert.equal(kind(engine, 'TRUNCATE TABLE t'), 'write');
      assert.equal(kind(engine, 'CREATE INDEX ix ON t (a)'), 'write');
      assert.equal(kind(engine, 'DROP TABLE t'), 'write');
    }
    assert.equal(kind('sqlserver', 'SELECT * INTO #copy FROM t'), 'write');
    assert.equal(kind('sqlserver', 'SELECT 1\nUPDATE t SET a = 1'), 'write');
    assert.equal(kind('sqlserver', 'IF EXISTS (SELECT 1 FROM t) DELETE FROM t WHERE a = 1'), 'write');
    assert.equal(kind('postgres', 'SELECT * FROM t FOR UPDATE'), 'write');
    assert.equal(kind('postgres', 'WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d'), 'write');
  });

  it('flags an UPDATE or a DELETE without WHERE', () => {
    const c = classifySql('postgres', 'DELETE FROM t');
    assert.equal(c.statements[0].noWhere, true);
    assert.equal(classifySql('postgres', 'DELETE FROM t WHERE id = 1').statements[0].noWhere, undefined);
  });

  it('can’t tell dynamic SQL, procedures and outside reads', () => {
    assert.equal(kind('sqlserver', 'EXEC dbo.DoThings'), 'unknown');
    assert.equal(kind('sqlserver', "EXEC('DELETE FROM t')"), 'unknown');
    assert.equal(kind('sqlserver', "EXEC sp_executesql N'SELECT 1'"), 'unknown');
    assert.equal(kind('sqlserver', "SELECT * FROM OPENROWSET('x', 'y', 'z')"), 'unknown');
    assert.equal(kind('sqlserver', 'USE master'), 'unknown');
    assert.equal(kind('sqlserver', 'DBCC CHECKDB'), 'unknown');
    assert.equal(kind('postgres', 'CALL do_things()'), 'unknown');
    assert.equal(kind('postgres', "SELECT dblink_exec('x', 'DELETE FROM t')"), 'unknown');
    assert.equal(kind('postgres', 'SELECT pg_terminate_backend(42)'), 'unknown');
    assert.equal(kind('sqlserver', 'frobnicate the table'), 'unknown');
    assert.equal(kind('sqlserver', "SELECT 'open"), 'unknown');
  });

  it('sees transaction control', () => {
    assert.equal(classifySql('postgres', 'COMMIT').transactionControl, true);
    assert.equal(classifySql('postgres', 'END').transactionControl, true);
    assert.equal(classifySql('postgres', 'SET TRANSACTION READ WRITE').transactionControl, true);
    assert.equal(classifySql('sqlserver', 'BEGIN TRAN; SELECT 1; ROLLBACK').transactionControl, true);
    assert.equal(classifySql('sqlserver', 'BEGIN SELECT 1 END').transactionControl, false);
  });

  it('splits T-SQL batches at GO and keeps their lines', () => {
    assert.deepEqual(splitBatches('SELECT 1\nGO\n\nSELECT 2\ngo 3\n'), [
      { text: 'SELECT 1', line: 1 },
      { text: '\nSELECT 2', line: 3 },
    ]);
    const c = classifySql('sqlserver', 'SELECT 1\nGO\nDELETE FROM t');
    assert.equal(c.statements[1].line, 3);
  });
});

describe('read-only refusals', () => {
  it('refuses anything but reads on SQL Server', () => {
    assert.equal(readOnlyRefusal('sqlserver', classifySql('sqlserver', 'SELECT 1')), null);
    assert.match(readOnlyRefusal('sqlserver', classifySql('sqlserver', 'SELECT 1\nDELETE FROM t')), /DELETE, line 2/);
    assert.match(readOnlyRefusal('sqlserver', classifySql('sqlserver', 'EXEC dbo.x')), /counts as a change/);
  });

  it('lets PostgreSQL refuse writes itself, but not what ends its transaction', () => {
    assert.equal(readOnlyRefusal('postgres', classifySql('postgres', 'DELETE FROM t')), null);
    assert.match(readOnlyRefusal('postgres', classifySql('postgres', 'COMMIT; DELETE FROM t')), /read-only transaction/);
    assert.match(readOnlyRefusal('postgres', classifySql('postgres', "SELECT set_config('x', 'y', false)")), /acts even/);
    assert.equal(readOnlyRefusal('postgres', classifySql('postgres', 'ROLLBACK TO SAVEPOINT a')), null);
  });
});

describe('IntelliSense helpers', () => {
  it('reads the aliases of a statement', async () => {
    const { aliasesOf } = await import('../src/shared/sqlClassify.ts');
    const a = aliasesOf('sqlserver', 'SELECT * FROM dbo.Orders o JOIN [sales].[Customers] AS c ON 1=1, Lines WHERE');
    assert.deepEqual([...a], [['o', 'dbo.Orders'], ['c', 'sales.Customers']]);
    assert.deepEqual([...aliasesOf('postgres', 'SELECT * FROM orders, lines l WHERE')], [['orders', 'orders'], ['l', 'lines']]);
  });

  it('offers the joins of the foreign keys', async () => {
    const { joinSuggestions } = await import('../src/shared/sqlClassify.ts');
    const catalog = {
      foreignKeys: [
        { schema: 'dbo', table: 'Orders', columns: ['CustomerId'], refSchema: 'dbo', refTable: 'Customers', refColumns: ['Id'] },
        { schema: 'dbo', table: 'OrderLines', columns: ['OrderId'], refSchema: 'dbo', refTable: 'Orders', refColumns: ['Id'] },
      ],
    };
    const s = joinSuggestions('sqlserver', catalog, 'SELECT * FROM Orders o JOIN ');
    assert.deepEqual(s.map((x) => x.apply), ['Customers c ON c.Id = o.CustomerId', 'OrderLines ol ON ol.OrderId = o.Id']);
    assert.deepEqual(joinSuggestions('sqlserver', catalog, 'SELECT * FROM Orders o WHERE '), []);
  });
});

describe('CASE expressions', () => {
  it('a CASE’s END is no statement: PostgreSQL reads it as a read, a bare END still commits', () => {
    const kinds = (e, t) => classifySql(e, t).statements.map((s) => s.kind);
    assert.deepEqual(kinds('postgres', "SELECT t.*,\nCASE t.state\n  WHEN 1 THEN 'Created'\n  ELSE '? ' || t.state\nEND AS state_label\nFROM public.shipments t"), ['read']);
    assert.deepEqual(kinds('postgres', 'SELECT CASE WHEN a THEN 1 ELSE 2 END FROM t'), ['read']);
    assert.deepEqual(kinds('postgres', 'SELECT 1; END'), ['read', 'transaction']);
    assert.deepEqual(kinds('sqlserver', 'BEGIN SELECT CASE WHEN 1 = 1 THEN 1 END END'), ['read']);
  });
});
