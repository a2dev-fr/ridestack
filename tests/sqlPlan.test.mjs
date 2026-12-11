// The Data tab's gauge, read from the estimated plan (src/shared/sqlPlan.ts, 3A).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { gaugeFromExplain, gaugeFromShowplan, gaugeWords } from '../src/shared/sqlPlan.ts';

const showplan = (relop) => `<?xml version="1.0"?><ShowPlanXML><BatchSequence><Batch><Statements><StmtSimple StatementSubTreeCost="0.0032" StatementEstRows="1"><QueryPlan><RelOp NodeId="0" PhysicalOp="Top" EstimateRows="51">${relop}</RelOp></QueryPlan></StmtSimple></Statements></Batch></BatchSequence></ShowPlanXML>`;

describe('SQL Server plans', () => {
  it('sees a seek on the key', () => {
    const g = gaugeFromShowplan(
      showplan(
        '<RelOp NodeId="1" PhysicalOp="Clustered Index Seek" EstimateRows="1"><IndexScan Ordered="true"><Object Database="[Shop]" Schema="[dbo]" Table="[Orders]" Index="[PK_Orders]"/><SeekPredicates><SeekPredicateNew><SeekKeys><Prefix ScanType="EQ"><RangeColumns/></Prefix></SeekKeys></SeekPredicateNew></SeekPredicates></IndexScan></RelOp>',
      ),
      'Orders',
    );
    assert.deepEqual(g, { access: 'key', rows: 1, index: 'PK_Orders', cost: 0.0032 });
  });

  it('sees a range of an index', () => {
    const g = gaugeFromShowplan(
      showplan(
        '<RelOp NodeId="1" PhysicalOp="Clustered Index Seek" EstimateRows="51" EstimateRowsWithoutRowGoal="900"><IndexScan Ordered="true"><Object Table="[Orders]" Index="[PK_Orders]"/><SeekPredicates><SeekPredicateNew><SeekKeys><StartRange ScanType="GT"/></SeekKeys></SeekPredicateNew></SeekPredicates></IndexScan></RelOp>',
      ),
    );
    assert.equal(g.access, 'range');
    // The range holds 900 rows, but TOP stops the read at 51.
    assert.equal(g.rows, 51);
  });

  it('sees an ordered read that stops early, and a scan that filters', () => {
    const ordered = gaugeFromShowplan(showplan('<RelOp NodeId="1" PhysicalOp="Clustered Index Scan" EstimateRows="51"><IndexScan Ordered="true"><Object Table="[Orders]" Index="[PK_Orders]"/></IndexScan></RelOp>'));
    assert.equal(ordered.access, 'range');
    const filtered = gaugeFromShowplan(
      showplan('<RelOp NodeId="1" PhysicalOp="Clustered Index Scan" EstimateRows="51" EstimatedRowsRead="1204331"><IndexScan Ordered="true"><Object Table="[Orders]" Index="[PK_Orders]"/><Predicate><ScalarOperator/></Predicate></IndexScan></RelOp>'),
    );
    assert.equal(filtered.access, 'full');
    assert.equal(filtered.rows, 1204331);
    assert.equal(gaugeWords(filtered).title, 'The whole table');
  });

  it('says unknown without a read', () => {
    assert.equal(gaugeFromShowplan('<ShowPlanXML/>').access, 'unknown');
  });
});

describe('PostgreSQL plans', () => {
  const plan = (node) => [{ Plan: { 'Node Type': 'Limit', 'Total Cost': 4.2, Plans: [node] } }];

  it('sees an index scan on equality, on a range, and a filtering sequential scan', () => {
    assert.deepEqual(gaugeFromExplain(plan({ 'Node Type': 'Index Scan', 'Index Name': 'orders_pkey', 'Index Cond': '(id = 5)', 'Relation Name': 'orders', 'Plan Rows': 1 })), {
      access: 'key',
      rows: 1,
      index: 'orders_pkey',
      cost: 4.2,
    });
    assert.equal(gaugeFromExplain(plan({ 'Node Type': 'Index Scan', 'Index Name': 'orders_pkey', 'Index Cond': '(id > 5)', 'Plan Rows': 51 })).access, 'range');
    assert.equal(gaugeFromExplain(plan({ 'Node Type': 'Seq Scan', 'Relation Name': 'orders', 'Plan Rows': 51 })).access, 'range');
    // Under LIMIT, an ordered read stops at the limit's rows.
    const limited = [{ Plan: { 'Node Type': 'Limit', 'Plan Rows': 51, Plans: [{ 'Node Type': 'Index Scan', 'Index Name': 'orders_pkey', 'Plan Rows': 200000 }] } }];
    assert.equal(gaugeFromExplain(limited).rows, 51);
    assert.equal(gaugeFromExplain(JSON.stringify(plan({ 'Node Type': 'Seq Scan', Filter: "(status = 'x')", 'Plan Rows': 300 }))).access, 'full');
  });

  it('sees a sort over the whole table', () => {
    const g = gaugeFromExplain(plan({ 'Node Type': 'Sort', Plans: [{ 'Node Type': 'Seq Scan', 'Relation Name': 'orders', 'Plan Rows': 200000 }] }));
    assert.equal(g.access, 'full');
    assert.equal(g.rows, 200000);
  });

  it('names a bitmap scan’s index', () => {
    const g = gaugeFromExplain(plan({ 'Node Type': 'Bitmap Heap Scan', 'Plan Rows': 30, Plans: [{ 'Node Type': 'Bitmap Index Scan', 'Index Name': 'ix_status' }] }));
    assert.deepEqual([g.access, g.index], ['range', 'ix_status']);
  });

  it('says unknown for what doesn’t parse', () => {
    assert.equal(gaugeFromExplain('not json').access, 'unknown');
  });
});
