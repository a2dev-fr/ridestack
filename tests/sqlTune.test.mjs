// Optimize's rules (src/shared/sqlTune.ts, lot ① of « Optimiser une requête SQL avec
// l'assistant »): the whole estimated plan read, SQL Server's SHOWPLAN_XML and PostgreSQL's
// EXPLAIN (VERBOSE, FORMAT JSON), as a route of operators with their part of the cost, and the
// findings of Ridestack's rules, each pointing at its operator. The fixtures are real plans of
// "Best sellers this week" from dev/brokers (SQL Server 2022, PostgreSQL 17).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { bulbOf, compact, indexSizeKb, muteKey, normalizeQuery, parseXml, planTables, queryFingerprint, readableScalar, tuneReview } from '../src/shared/sqlTune.ts';
import { indexText } from '../src/shared/sqlModel.ts';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const NOW = '2026-11-17T20:00:00Z';

const col = (name, type, extra = {}) => ({ name, type, dataType: type.replace(/\(.*/, ''), ...extra });
const ix = (name, columns, extra = {}) => ({ name, columns, unique: false, primary: false, ...extra });
const fk = (name, table, columns, refTable, refColumns, indexed, schema) => ({ name, schema, table, columns, refSchema: schema, refTable, refColumns, indexed });

const MS_FACTS = {
  now: NOW,
  tables: [
    {
      schema: 'dbo',
      name: 'Orders',
      rows: 200000,
      columns: [col('Id', 'int', { primaryKey: 1 }), col('CustomerId', 'int'), col('Status', 'nvarchar(20)'), col('PlacedAt', 'datetime2(7)'), col('Total', 'decimal(12,2)'), col('Notes', 'nvarchar(max)', { heavy: true })],
      indexes: [ix('PK_Orders', ['Id'], { unique: true, primary: true }), ix('IX_Orders_CustomerId', ['CustomerId']), ix('IX_Orders_Status', ['Status'], { include: ['PlacedAt'] }), ix('IX_Orders_PlacedAt', ['PlacedAt'])],
      foreignKeys: [],
    },
    {
      schema: 'dbo',
      name: 'OrderLines',
      rows: 333334,
      writesPerDay: 12000,
      columns: [col('Id', 'int', { primaryKey: 1 }), col('OrderId', 'int'), col('ProductId', 'int'), col('Qty', 'int'), col('Price', 'decimal(10,2)')],
      indexes: [ix('PK_OrderLines', ['Id'], { unique: true, primary: true }), ix('IX_OrderLines_ProductId', ['ProductId'])],
      foreignKeys: [fk('FK_OrderLines_Orders', 'OrderLines', ['OrderId'], 'Orders', ['Id'], false, 'dbo'), fk('FK_OrderLines_Products', 'OrderLines', ['ProductId'], 'Products', ['Id'], true, 'dbo')],
    },
    { schema: 'dbo', name: 'Products', rows: 300, columns: [col('Id', 'int', { primaryKey: 1 }), col('Name', 'nvarchar(120)')], indexes: [ix('PK_Products', ['Id'], { unique: true, primary: true })], foreignKeys: [] },
  ],
};

const PG_FACTS = {
  now: NOW,
  workMemKb: 4096,
  tables: [
    {
      schema: 'public',
      name: 'orders',
      rows: 200000,
      columns: [col('id', 'integer', { primaryKey: 1 }), col('customer_id', 'integer'), col('status', 'varchar(20)'), col('placed_at', 'timestamptz'), col('total', 'numeric(12,2)'), col('notes', 'text', { heavy: true })],
      indexes: [ix('orders_pkey', ['id'], { unique: true, primary: true }), ix('ix_orders_customer_id', ['customer_id']), ix('ix_orders_status', ['status']), ix('ix_orders_placed_at', ['placed_at'])],
      foreignKeys: [],
      stats: [{ name: 'pg_stat_user_tables', updated: '2026-11-17T19:50:07Z', modified: 0 }],
    },
    {
      schema: 'public',
      name: 'order_lines',
      rows: 333334,
      writesPerDay: 12000,
      columns: [col('id', 'integer', { primaryKey: 1 }), col('order_id', 'integer'), col('product_id', 'integer'), col('qty', 'integer'), col('price', 'numeric(10,2)')],
      indexes: [ix('order_lines_pkey', ['id'], { unique: true, primary: true }), ix('ix_order_lines_product_id', ['product_id'])],
      foreignKeys: [fk('order_lines_order_id_fkey', 'order_lines', ['order_id'], 'orders', ['id'], false, 'public'), fk('order_lines_product_id_fkey', 'order_lines', ['product_id'], 'products', ['id'], true, 'public')],
      stats: [{ name: 'pg_stat_user_tables', updated: '2026-11-08T10:00:00Z', modified: 74000 }],
    },
    { schema: 'public', name: 'products', rows: 300, columns: [col('id', 'integer', { primaryKey: 1 }), col('name', 'text')], indexes: [ix('products_pkey', ['id'], { unique: true, primary: true })], foreignKeys: [], stats: [{ name: 'pg_stat_user_tables', modified: 0, updated: '2026-11-17T19:50:07Z' }] },
  ],
};

const MS_BEST = `-- Best sellers this week
SELECT TOP (100) l.ProductId, p.Name, SUM(l.Qty) AS Sold
FROM dbo.OrderLines AS l
JOIN dbo.Orders AS o ON o.Id = l.OrderId
JOIN dbo.Products AS p ON p.Id = l.ProductId
WHERE DATEDIFF(day, o.PlacedAt, '2026-11-15') <= 7
GROUP BY l.ProductId, p.Name
ORDER BY Sold DESC;`;
const PG_BEST = `-- Best sellers this week
SELECT l.product_id, p.name, sum(l.qty) AS sold
FROM order_lines AS l
JOIN orders AS o ON o.id = l.order_id
JOIN products AS p ON p.id = l.product_id
WHERE o.placed_at::date >= date '2026-11-15' - 7
GROUP BY l.product_id, p.name
ORDER BY sold DESC LIMIT 100;`;

const rules = (r) => r.findings.map((f) => f.rule);
const byRule = (r, rule) => r.findings.find((f) => f.rule === rule);

describe('compact and the fingerprint', () => {
  it('writes counts as the route says them', () => {
    assert.equal(compact(1820), '1,820');
    assert.equal(compact(38_200), '38.2 K');
    assert.equal(compact(410_000), '410 K');
    assert.equal(compact(1_204_331), '1.2 M');
    assert.equal(compact(48_000_000), '48 M');
  });
  it('matches the same query with other values, not another query', () => {
    assert.equal(normalizeQuery("SELECT *  FROM t -- note\nWHERE a = 'x' AND b = 12;"), 'select * from t where a = ? and b = ?');
    assert.equal(queryFingerprint("SELECT * FROM t WHERE a = 'x'"), queryFingerprint("select *\nfrom t where a = N'yy' -- other"));
    assert.notEqual(queryFingerprint('SELECT * FROM t'), queryFingerprint('SELECT * FROM u'));
    assert.match(queryFingerprint('SELECT 1'), /^[0-9a-f]{16}$/);
  });
  it('keys a mute by rule and table', () => {
    assert.equal(muteKey({ rule: 'nonSargable', table: 'dbo.Orders' }), 'nonSargable:dbo.orders');
    assert.equal(muteKey({ rule: 'bigSort' }), 'bigSort:');
  });
});

describe('reading SHOWPLAN_XML', () => {
  it('parses elements and attributes, entities decoded', () => {
    const doc = parseXml('<?xml version="1.0"?><A x="1 &lt; 2"><B y=\'&apos;q&apos;\'/><C>text</C></A>');
    assert.equal(doc.c[0].n, 'A');
    assert.equal(doc.c[0].a.x, '1 < 2');
    assert.equal(doc.c[0].c[0].a.y, "'q'");
    assert.equal(doc.c[0].c[1].n, 'C');
  });
  it('makes scalar strings readable', () => {
    assert.equal(readableScalar('datediff(day,[Shop].[dbo].[Orders].[PlacedAt] as [o].[PlacedAt],sysutcdatetime())<=(7)'), 'datediff(day,o.PlacedAt,sysutcdatetime())<=(7)');
  });
  it('names the tables the plan reads, the missing index’s too', () => {
    const t = planTables('sqlserver', fixture('showplan-bestsellers.xml'));
    assert.deepEqual(t.map((x) => `${x.schema}.${x.name}`).sort(), ['dbo.OrderLines', 'dbo.Orders', 'dbo.Products']);
  });
});

describe('Best sellers this week, SQL Server', () => {
  const r = tuneReview('sqlserver', fixture('showplan-bestsellers.xml'), MS_BEST, MS_FACTS, { ms: 6080, rows: 100 });
  it('draws the route from the reads to the sort, Compute Scalar left out', () => {
    assert.deepEqual(
      r.operators.map((o) => o.name),
      ['Index Scan', 'Clustered Index Scan', 'Clustered Index Scan', 'Hash Match', 'Hash Match', 'Hash Match', 'Top N Sort'],
    );
    assert.equal(r.operators[0].on, 'IX_Orders_PlacedAt · Orders');
    assert.equal(r.operators[0].read, 200000);
    assert.equal(r.operators[3].on, 'Inner Join');
    const total = r.operators.reduce((s, o) => s + o.share, 0);
    assert.ok(total > 0.99 && total <= 1.01, `shares add up: ${total}`);
    assert.equal(r.rowsRead, 200000 + 300 + 333334);
    assert.equal(r.rowsOut, 100);
    assert.equal(r.tables, 3);
    assert.equal(r.cost, 2.20611);
  });
  it('finds DATEDIFF on PlacedAt, the missing index and the unindexed foreign key', () => {
    assert.deepEqual(rules(r).sort(), ['fkNoIndex', 'missingIndex', 'nonSargable']);
    const f = byRule(r, 'nonSargable');
    assert.equal(f.severity, 'hot');
    assert.equal(f.title, 'DATEDIFF on PlacedAt keeps IX_Orders_PlacedAt from seeking');
    assert.equal(f.operator, 0);
    assert.equal(f.table, 'dbo.Orders');
    assert.match(f.evidence, /Predicate: datediff\(day,CONVERT_IMPLICIT\(datetimeoffset\(7\),o\.PlacedAt,0\)/);
    assert.match(f.text, /CONVERT_IMPLICIT/);
  });
  it('widens the index that leads with the missing index’s key, rather than adding one', () => {
    const f = byRule(r, 'missingIndex');
    assert.equal(f.index.overlaps, 'IX_OrderLines_ProductId');
    assert.deepEqual(f.index.changes.map((c) => c.kind), ['dropIndex', 'addIndex']);
    assert.deepEqual(f.index.changes[1].index, { name: 'IX_OrderLines_ProductId', columns: ['ProductId'], include: ['OrderId', 'Qty'], unique: false });
    assert.match(f.evidence, /^MissingIndex · Impact 64\.7 · dbo\.OrderLines \(ProductId\) INCLUDE \(OrderId, Qty\)$/);
    assert.equal(f.operator, 2);
    assert.match(indexText('sqlserver', f.index), /WITH \(DROP_EXISTING = ON\)/);
  });
  it('keeps the engine hint visible when table metadata is unavailable', () => {
    const r = tuneReview('sqlserver', fixture('showplan-bestsellers.xml'), MS_BEST, { ...MS_FACTS, tables: [] });
    const f = byRule(r, 'missingIndex');
    assert.match(f.evidence, /dbo\.OrderLines \(ProductId\) INCLUDE \(OrderId, Qty\)/);
    assert.equal(f.index, undefined);
  });
  it('proposes the foreign key’s index with the columns the query takes, its size and its write cost', () => {
    const f = byRule(r, 'fkNoIndex');
    assert.equal(f.table, 'dbo.OrderLines');
    assert.deepEqual(f.index.changes, [{ kind: 'addIndex', schema: 'dbo', table: 'OrderLines', index: { name: 'IX_OrderLines_OrderId', columns: ['OrderId'], include: ['ProductId', 'Qty'], unique: false } }]);
    assert.equal(f.index.writesPerDay, 12000);
    assert.ok(f.index.sizeKb > 5000 && f.index.sizeKb < 20000, `about 10 MB: ${f.index.sizeKb}`);
    assert.equal(indexText('sqlserver', f.index), 'CREATE INDEX [IX_OrderLines_OrderId]\n  ON [dbo].[OrderLines] ([OrderId]) INCLUDE ([ProductId], [Qty]);');
  });
  it('puts the hot ones first, the costliest stop first', () => {
    assert.ok(r.findings.every((f) => f.severity === 'hot'));
    assert.equal(r.findings[r.findings.length - 1].rule, 'nonSargable');
  });
  it('lights the bulb for a slow run, and says what it read', () => {
    const b = bulbOf(r, { ms: 6080, rows: 100 });
    assert.equal(b.text, '6.1 s for 100 rows: 534 K rows read. Ridestack sees 3 things to fix in the plan.');
    assert.ok(bulbOf(r, { ms: 120, rows: 100 }), 'reads 5,000× what it gives');
    assert.equal(bulbOf({ rowsRead: 300, findings: [] }, { ms: 40, rows: 100 }), null);
    assert.equal(bulbOf(null, null), null);
  });
});

describe('Best sellers this week, PostgreSQL', () => {
  const r = tuneReview('postgres', JSON.parse(fixture('explain-bestsellers.json')), PG_BEST, PG_FACTS, { ms: 420, rows: 100 });
  it('draws the route, Hash nodes folded into their joins', () => {
    assert.deepEqual(r.operators.map((o) => o.name), ['Seq Scan', 'Seq Scan', 'Hash Join', 'Seq Scan', 'Hash Join', 'HashAggregate', 'Sort', 'Limit']);
    assert.equal(r.operators[1].on, 'orders');
    // A Seq Scan reads the whole table, whatever its filter keeps.
    assert.equal(r.operators[1].read, 200000);
    assert.equal(r.operators[1].rows, 66667);
    assert.equal(r.operators[2].on, '(l.order_id = o.id)');
    const total = r.operators.reduce((s, o) => s + o.share, 0);
    assert.ok(total > 0.99 && total <= 1.01, `shares add up: ${total}`);
  });
  it('finds the cast on placed_at, the foreign key without an index, the old statistics and the sort past work_mem', () => {
    assert.deepEqual(rules(r).sort(), ['fkNoIndex', 'nonSargable', 'spill', 'staleStats']);
    const f = byRule(r, 'nonSargable');
    assert.equal(f.title, 'placed_at::date keeps ix_orders_placed_at from being used');
    assert.equal(f.evidence, "Seq Scan · orders · Filter: ((o.placed_at)::date >= '2026-11-08'::date)");
    assert.equal(f.operator, 1);
  });
  it('finds the key from the join, with the columns used above it', () => {
    const f = byRule(r, 'fkNoIndex');
    assert.match(f.text, /PostgreSQL gives no missing-index hint/);
    assert.deepEqual(f.index.changes[0].index, { name: 'order_lines_order_id_idx', columns: ['order_id'], include: ['product_id', 'qty'], unique: false });
    assert.equal(indexText('postgres', f.index), 'CREATE INDEX CONCURRENTLY order_lines_order_id_idx\n  ON public.order_lines (order_id) INCLUDE (product_id, qty);');
  });
  it('dates the statistics and opens ANALYZE', () => {
    const f = byRule(r, 'staleStats');
    assert.equal(f.title, 'order_lines was last analyzed 9 days ago');
    assert.equal(f.sql, 'ANALYZE public.order_lines;');
    assert.match(f.evidence, /n_mod_since_analyze/);
  });
});

describe('the other rules', () => {
  it('SELECT * on a heavy column (SQL Server)', () => {
    const r = tuneReview('sqlserver', fixture('showplan-star.xml'), "SELECT * FROM dbo.Orders WHERE Status = N'Paid' AND CustomerId = 12;", MS_FACTS);
    const f = byRule(r, 'selectStar');
    assert.equal(f.title, 'SELECT * brings Notes with each row');
    assert.equal(f.table, 'dbo.Orders');
    assert.equal(f.severity, 'minor');
  });
  it('SELECT * and a filter that keeps few (PostgreSQL)', () => {
    const r = tuneReview('postgres', JSON.parse(fixture('explain-star.json')), 'SELECT * FROM orders WHERE total > 800 ORDER BY placed_at DESC LIMIT 50;', PG_FACTS);
    assert.ok(byRule(r, 'selectStar'));
    assert.equal(r.operators[0].name, 'Index Scan');
  });
  it('SELECT * without a plan reads the tables main named', () => {
    const r = tuneReview('sqlserver', null, 'SELECT o.* FROM dbo.Orders o', { now: NOW, tables: [MS_FACTS.tables[0]] });
    assert.deepEqual(rules(r), ['selectStar']);
    assert.equal(r.operators.length, 0);
  });
  it('a scan that reads many rows for few kept, with the index its filter wants', () => {
    const plan = [{ Plan: { 'Node Type': 'Seq Scan', 'Relation Name': 'orders', Schema: 'public', Alias: 'orders', 'Total Cost': 5000, 'Plan Rows': 12, 'Plan Width': 40, Filter: "((orders.notes)::text = 'x'::text) AND (orders.total = 12.5)", Output: ['id'] } }];
    const r = tuneReview('postgres', plan, "SELECT id FROM orders WHERE total = 12.5 AND notes = 'x'", PG_FACTS);
    const f = byRule(r, 'wideScan');
    assert.equal(f.title, 'orders is read whole to keep 12 rows');
    assert.deepEqual(f.index.changes[0].index.columns, ['total']);
  });
  it('puts equality first in a scan candidate and skips a key prefix already indexed', () => {
    const plan = [{ Plan: { 'Node Type': 'Seq Scan', 'Relation Name': 'orders', Schema: 'public', Alias: 'o', 'Total Cost': 5000, 'Plan Rows': 12, Filter: "((o.total > '100'::numeric) AND (o.customer_id = 42))" } }];
    const query = 'SELECT id FROM orders o WHERE total > 100 AND customer_id = 42';
    const r = tuneReview('postgres', plan, query, PG_FACTS);
    assert.deepEqual(byRule(r, 'wideScan').index.changes[0].index.columns, ['customer_id', 'total']);
    const [orders] = PG_FACTS.tables;
    const covered = { ...PG_FACTS, tables: [{ ...orders, indexes: [...orders.indexes, ix('orders_by_customer_total', ['customer_id', 'total', 'id'], { kind: 'btree' })] }] };
    assert.equal(byRule(tuneReview('postgres', plan, query, covered), 'wideScan').index, undefined);
    plan[0].Plan.Filter = plan[0].Plan.Filter.replace('AND', 'OR');
    assert.equal(byRule(tuneReview('postgres', plan, query.replace('AND', 'OR'), PG_FACTS), 'wideScan').index, undefined);
  });
  it('gets a scan candidate from SHOWPLAN predicates without a MissingIndex hint', () => {
    const xml = `<ShowPlanXML><StmtSimple StatementSubTreeCost="2" StatementEstRows="50"><QueryPlan>
      <RelOp PhysicalOp="Clustered Index Scan" EstimateRows="50" EstimatedRowsRead="200000" EstimatedTotalSubtreeCost="2">
        <IndexScan><Object Database="[Shop]" Schema="[dbo]" Table="[Orders]" Alias="[o]" />
        <Predicate><ScalarOperator ScalarString="[o].[Total]&gt;(900)"><Compare CompareOp="GT">
          <ScalarOperator><Identifier><ColumnReference Database="[Shop]" Schema="[dbo]" Table="[Orders]" Alias="[o]" Column="Total" /></Identifier></ScalarOperator>
          <ScalarOperator><Const ConstValue="(900)" /></ScalarOperator>
        </Compare></ScalarOperator></Predicate></IndexScan>
      </RelOp></QueryPlan></StmtSimple></ShowPlanXML>`;
    const query = 'SELECT Id FROM dbo.Orders o WHERE Total > 900';
    const f = byRule(tuneReview('sqlserver', xml, query, { ...MS_FACTS, database: 'Shop' }), 'wideScan');
    assert.equal(indexText('sqlserver', f.index), 'CREATE INDEX [IX_Orders_Total]\n  ON [dbo].[Orders] ([Total]);');
    assert.equal(byRule(tuneReview('sqlserver', xml, query, { ...MS_FACTS, database: 'Other' }), 'wideScan').index, undefined);
  });
  it('a conversion the query didn’t write keeps an index from seeking (SQL Server)', () => {
    const xml = `<ShowPlanXML><BatchSequence><Batch><Statements><StmtSimple StatementSubTreeCost="1" StatementEstRows="1"><QueryPlan>
      <RelOp NodeId="0" PhysicalOp="Index Scan" LogicalOp="Index Scan" EstimateRows="1" EstimatedRowsRead="200000" EstimatedTotalSubtreeCost="1" TableCardinality="200000">
        <OutputList/><IndexScan><Object Database="[Shop]" Schema="[dbo]" Table="[Orders]" Index="[IX_Orders_Status]" Alias="[o]"/>
        <Predicate><ScalarOperator ScalarString="CONVERT_IMPLICIT(int,[o].[Status],0)=(5)"><Compare CompareOp="EQ"><ScalarOperator><Convert DataType="int" Implicit="1"><ScalarOperator><Identifier><ColumnReference Database="[Shop]" Schema="[dbo]" Table="[Orders]" Alias="[o]" Column="Status"/></Identifier></ScalarOperator></Convert></ScalarOperator><ScalarOperator><Const ConstValue="(5)"/></ScalarOperator></Compare></ScalarOperator></Predicate>
      </IndexScan></RelOp></QueryPlan></StmtSimple></Statements></Batch></BatchSequence></ShowPlanXML>`;
    const r = tuneReview('sqlserver', xml, 'SELECT Id FROM dbo.Orders o WHERE o.Status = 5', MS_FACTS);
    const f = byRule(r, 'implicitConvert');
    assert.equal(f.title, 'Status is converted to be compared: IX_Orders_Status can’t seek');
    assert.equal(f.severity, 'hot');
    assert.ok(!byRule(r, 'nonSargable'));
  });
  it('varchar compared as text is how PostgreSQL works: no finding', () => {
    const plan = [{ Plan: { 'Node Type': 'Seq Scan', 'Relation Name': 'orders', Schema: 'public', Alias: 'o', 'Total Cost': 10, 'Plan Rows': 50000, Filter: "((o.status)::text = 'Paid'::text)" } }];
    const r = tuneReview('postgres', plan, "SELECT * FROM orders o WHERE o.status = 'Paid'", { ...PG_FACTS, tables: [{ ...PG_FACTS.tables[0], columns: PG_FACTS.tables[0].columns.filter((c) => !c.heavy) }] });
    assert.deepEqual(rules(r), []);
  });
  it('statistics past SQL Server’s own threshold, from the plan', () => {
    const xml = fixture('showplan-bestsellers.xml').replace('LastUpdate="2026-11-17T19:50:29.06" ModificationCount="0"', 'LastUpdate="2026-11-08T10:00:00" ModificationCount="74000"');
    const r = tuneReview('sqlserver', xml, MS_BEST, MS_FACTS);
    const f = byRule(r, 'staleStats');
    assert.equal(f.table, 'dbo.Orders');
    assert.equal(f.sql, 'UPDATE STATISTICS [dbo].[Orders] WITH FULLSCAN;');
    assert.match(f.evidence, /IX_Orders_PlacedAt · updated 2026-11-08 · 74,000 rows changed since \(OptimizerStatsUsage\)/);
  });
  it('a spill the engine reports', () => {
    const plan = [{ Plan: { 'Node Type': 'Sort', 'Total Cost': 10, 'Plan Rows': 100, 'Plan Width': 8, 'Sort Key': ['x'], 'Sort Method': 'external merge', 'Sort Space Type': 'Disk', Plans: [{ 'Node Type': 'Seq Scan', 'Relation Name': 'products', Schema: 'public', Alias: 'p', 'Total Cost': 5, 'Plan Rows': 100 }] } }];
    const r = tuneReview('postgres', plan, 'SELECT id FROM products p ORDER BY x', PG_FACTS);
    const f = byRule(r, 'spill');
    assert.equal(f.severity, 'hot');
    assert.equal(f.evidence, 'Sort · Sort Method: external merge · Disk');
  });
  it('estimates far from the rows that came back', () => {
    const r = tuneReview('postgres', JSON.parse(fixture('explain-star.json')), 'SELECT id FROM orders WHERE total > 800 ORDER BY placed_at DESC LIMIT 50', PG_FACTS, { ms: 30, rows: 50 });
    assert.ok(!byRule(r, 'estimateOff'));
    const plan = [{ Plan: { 'Node Type': 'Seq Scan', 'Relation Name': 'products', Schema: 'public', Alias: 'p', 'Total Cost': 5, 'Plan Rows': 12 } }];
    const r2 = tuneReview('postgres', plan, 'SELECT id FROM products p', PG_FACTS, { ms: 30, rows: 38200 });
    assert.equal(byRule(r2, 'estimateOff').title, 'The plan expected 12 rows; 38.2 K rows came back');
  });
  it('a join without a condition', () => {
    const plan = [{ Plan: { 'Node Type': 'Nested Loop', 'Total Cost': 9000, 'Plan Rows': 90000, Plans: [
      { 'Node Type': 'Seq Scan', 'Relation Name': 'products', Schema: 'public', Alias: 'p', 'Total Cost': 5, 'Plan Rows': 300, 'Parent Relationship': 'Outer' },
      { 'Node Type': 'Materialize', 'Total Cost': 6, 'Plan Rows': 300, 'Parent Relationship': 'Inner', Plans: [{ 'Node Type': 'Seq Scan', 'Relation Name': 'products', Schema: 'public', Alias: 'q', 'Total Cost': 5, 'Plan Rows': 300 }] },
    ] } }];
    const r = tuneReview('postgres', plan, 'SELECT p.id FROM products p, products q', PG_FACTS);
    assert.equal(byRule(r, 'noJoinPredicate').title, 'A join without a condition: every row meets every row');
  });
  it('key lookups by the thousand, ended by including the columns', () => {
    const xml = `<ShowPlanXML><BatchSequence><Batch><Statements><StmtSimple StatementSubTreeCost="3" StatementEstRows="5000"><QueryPlan>
      <RelOp NodeId="0" PhysicalOp="Nested Loops" LogicalOp="Inner Join" EstimateRows="5000" EstimatedTotalSubtreeCost="3"><OutputList/><NestedLoops>
        <RelOp NodeId="1" PhysicalOp="Index Seek" LogicalOp="Index Seek" EstimateRows="5000" EstimatedTotalSubtreeCost="0.1"><OutputList/><IndexScan><Object Schema="[dbo]" Table="[Orders]" Index="[IX_Orders_CustomerId]" Alias="[o]"/></IndexScan></RelOp>
        <RelOp NodeId="2" PhysicalOp="Clustered Index Seek" LogicalOp="Clustered Index Seek" EstimateRows="1" EstimateRebinds="4999" EstimatedTotalSubtreeCost="2.8"><OutputList><ColumnReference Schema="[dbo]" Table="[Orders]" Alias="[o]" Column="Total"/></OutputList><IndexScan Lookup="1"><Object Schema="[dbo]" Table="[Orders]" Index="[PK_Orders]" Alias="[o]"/></IndexScan></RelOp>
    </NestedLoops></RelOp></QueryPlan></StmtSimple></Statements></Batch></BatchSequence></ShowPlanXML>`;
    const r = tuneReview('sqlserver', xml, 'SELECT o.Total FROM dbo.Orders o WHERE o.CustomerId BETWEEN 1 AND 50', MS_FACTS);
    const f = byRule(r, 'keyLookup');
    assert.equal(f.title, '5,000 lookups into Orders for Total');
    assert.equal(f.index.overlaps, 'IX_Orders_CustomerId');
    assert.deepEqual(f.index.changes[1].index, { name: 'IX_Orders_CustomerId', columns: ['CustomerId'], include: ['Total'], unique: false });
  });
  it('a big sort for a few rows', () => {
    const sort = { 'Node Type': 'Sort', 'Total Cost': 30000, 'Plan Rows': 333334, 'Plan Width': 8, 'Sort Key': ['l.price DESC'], 'Parent Relationship': 'Outer', Plans: [{ 'Node Type': 'Seq Scan', 'Relation Name': 'order_lines', Schema: 'public', Alias: 'l', 'Total Cost': 5457, 'Plan Rows': 333334, 'Parent Relationship': 'Outer' }] };
    const plan = [{ Plan: { 'Node Type': 'Limit', 'Total Cost': 30000, 'Plan Rows': 10, Plans: [{ 'Node Type': 'Gather Merge', 'Total Cost': 31000, Plans: [sort] }] } }];
    const r = tuneReview('postgres', plan, 'SELECT price FROM order_lines l ORDER BY price DESC LIMIT 10', PG_FACTS);
    const f = byRule(r, 'bigSort');
    assert.equal(f.title, '333 K rows are sorted to keep 10 rows');
    assert.equal(indexText('postgres', f.index), 'CREATE INDEX CONCURRENTLY order_lines_price_idx\n  ON public.order_lines (price);');
    sort['Sort Key'] = ['(l.price * l.qty) DESC'];
    assert.equal(byRule(tuneReview('postgres', plan, 'SELECT price FROM order_lines l ORDER BY price * qty DESC LIMIT 10', PG_FACTS), 'bigSort').index, undefined);
  });
});

describe('an index’s size', () => {
  it('counts its keys, its included columns and, on SQL Server, the clustered key', () => {
    const t = MS_FACTS.tables[1];
    const ms = indexSizeKb('sqlserver', t, ['OrderId']);
    const pg = indexSizeKb('postgres', PG_FACTS.tables[1], ['order_id']);
    assert.ok(ms > 0 && pg > 0);
    assert.ok(indexSizeKb('sqlserver', t, ['OrderId'], ['ProductId', 'Qty']) > ms);
    assert.equal(indexSizeKb('sqlserver', { ...t, rows: undefined }, ['OrderId']), undefined);
  });
});
