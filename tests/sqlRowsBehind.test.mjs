// The rows behind each row of an assistant's read on a locked connection (src/shared/sqlClassify.ts,
// rowsBehind, lot 3): rows count one; an outer GROUP BY gets COUNT(*); anything Ridestack can't
// count is refused.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ROWS_BEHIND_COLUMN, rowsBehind } from '../src/shared/sqlClassify.ts';

describe('rows behind a read', () => {
  it('counts each row of a query that doesn’t aggregate', () => {
    assert.deepEqual(rowsBehind('postgres', 'SELECT status, total FROM orders WHERE total > 10'), { kind: 'rows' });
    assert.deepEqual(rowsBehind('sqlserver', 'SELECT TOP (5000) Status, Total FROM dbo.Orders;'), { kind: 'rows' });
    assert.deepEqual(rowsBehind('postgres', "SELECT extract(year FROM placed_at) AS y FROM orders"), { kind: 'rows' });
  });

  it('adds COUNT(*) at the end of an outer GROUP BY’s list, so positions stay', () => {
    const r = rowsBehind('postgres', 'SELECT status, count(*) AS orders FROM orders GROUP BY 1 ORDER BY 1');
    assert.equal(r.kind, 'groups');
    assert.equal(r.sql, `SELECT status, count(*) AS orders, COUNT(*) AS "${ROWS_BEHIND_COLUMN}" FROM orders GROUP BY 1 ORDER BY 1`);
    const s = rowsBehind('sqlserver', 'SELECT Status, AVG(Total) AS Avg\nFROM dbo.Orders GROUP BY Status');
    assert.equal(s.sql, `SELECT Status, AVG(Total) AS Avg, COUNT(*) AS [${ROWS_BEHIND_COLUMN}]\nFROM dbo.Orders GROUP BY Status`);
  });

  it('counts a whole table aggregated without GROUP BY, and count(DISTINCT …) in the outer SELECT', () => {
    assert.equal(rowsBehind('postgres', 'SELECT sum(total) FROM orders').kind, 'groups');
    assert.equal(rowsBehind('postgres', 'SELECT country, count(DISTINCT city) FROM customers GROUP BY country').kind, 'groups');
  });

  it('keeps a comment before FROM from swallowing the count', () => {
    const r = rowsBehind('postgres', 'SELECT status, count(*) -- per status\nFROM orders GROUP BY status');
    assert.equal(r.sql, `SELECT status, count(*), COUNT(*) AS "${ROWS_BEHIND_COLUMN}" -- per status\nFROM orders GROUP BY status`);
  });

  it('counts the outer GROUP BY of a query whose CTE only reads rows', () => {
    const r = rowsBehind('postgres', 'WITH o AS (SELECT status, total FROM orders WHERE total > 5) SELECT status, sum(total) FROM o GROUP BY status');
    assert.equal(r.kind, 'groups');
    assert.match(r.sql, /sum\(total\), COUNT\(\*\) AS "ridestack_rows_behind" FROM o GROUP BY status$/);
  });

  it('refuses what hides the rows behind a group', () => {
    const refused = (engine, sql, re) => {
      const r = rowsBehind(engine, sql);
      assert.equal(r.kind, 'refused', sql);
      assert.match(r.reason, re);
    };
    refused('postgres', 'SELECT * FROM (SELECT customer_id, sum(total) AS t FROM orders GROUP BY 1) s', /subquery or a CTE/);
    refused('postgres', 'WITH t AS (SELECT customer_id, count(*) AS n FROM orders GROUP BY 1) SELECT n, count(*) FROM t GROUP BY n', /subquery or a CTE/);
    refused('postgres', 'SELECT id, sum(total) OVER (PARTITION BY customer_id) FROM orders', /window function/);
    refused('postgres', 'SELECT DISTINCT country FROM customers', /DISTINCT/);
    refused('sqlserver', 'SELECT Status, COUNT(*) FROM dbo.Orders GROUP BY Status UNION ALL SELECT N\'x\', 1 FROM dbo.Orders', /UNION/);
    refused('postgres', 'SELECT count(*) FROM a; SELECT count(*) FROM b', /one SELECT/);
    refused('postgres', 'SELECT max(1)', /no FROM/);
  });
});
