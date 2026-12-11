// Database changes on an environment with rules (src/shared/sqlRules.ts, decision 17A), the rows
// a plan expects (sqlPlan.estimatedRows) and the rows a copy before reads (sqlClassify.copyTarget).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assessChange, changeWindowAt, checkSqlRules, DEFAULT_SQL_RULES, exceptionFor, heldBy, windowWords } from '../src/shared/sqlRules.ts';
import { estimatedRows } from '../src/shared/sqlPlan.ts';
import { copyTarget } from '../src/shared/sqlClassify.ts';

const rules = checkSqlRules({
  ...DEFAULT_SQL_RULES,
  exceptions: [
    { object: 'dbo.AuditLog', allow: 'never', note: 'dbo.AuditLog is never written.' },
    { object: 'Products', kinds: ['update'], maxRows: 5000 },
  ],
  freezes: [{ from: '2026-11-27', to: '2026-11-30', label: 'Black Friday' }],
});
// A Tuesday at 14:00, this computer's time.
const tuesday = new Date(2026, 10, 17, 14, 0);
const night = new Date(2026, 10, 17, 21, 30);
const shape = (statements, rows, extra = {}) => ({ statements, rows, rowsHow: rows === null ? 'unknown' : 'plan', defaultSchema: 'dbo', name: 'Orders', ...extra });
const upd = (tables = ['dbo.Orders'], noWhere = false) => ({ kinds: ['update'], tables, noWhere });

describe('assessChange', () => {
  it('lets an UPDATE through once its needs are met', () => {
    const a = assessChange(rules, shape([upd()], 1), { now: tuesday, dryRunRows: null });
    assert.equal(a.verdict, 'wait');
    assert.deepEqual(a.needs, { reason: true, dryRun: true, ask: false, name: null, writeLogin: false, copyBefore: true });
    const b = assessChange(rules, shape([upd()], 1), { now: tuesday, dryRunRows: 1, reason: 'ticket 4411: wrong status' });
    assert.equal(b.verdict, 'go', heldBy(b));
    assert.equal(b.maxRows, 100);
  });
  it('stops what the plan counts above the limit, and an UPDATE without WHERE', () => {
    assert.match(heldBy(assessChange(rules, shape([upd()], 2400), { now: tuesday, dryRunRows: null })), /2,400 rows by the plan: This environment allows 100 rows/);
    assert.match(heldBy(assessChange(rules, shape([upd(['dbo.Orders'], true)], null), { now: tuesday, dryRunRows: null })), /No WHERE/);
  });
  it('stops Never and several statements', () => {
    assert.match(heldBy(assessChange(rules, shape([{ kinds: ['drop'], tables: ['dbo.X'] }], null), { now: tuesday, dryRunRows: null })), /Never/);
    assert.match(heldBy(assessChange(rules, shape([upd(), upd()], 1), { now: tuesday, dryRunRows: 1, reason: 'a reason here' })), /One statement at a time/);
    // A ticket is one transaction of many edits.
    assert.equal(assessChange(rules, shape([upd(), upd()], 2, { ticket: true, rowsHow: 'counted' }), { now: tuesday, dryRunRows: 2, reason: 'a reason here' }).verdict, 'go');
  });
  it('asks a second look, then the name, and the glass skips the look', () => {
    const del = shape([{ kinds: ['delete'], tables: ['dbo.Orders'] }], 3);
    const st = { now: tuesday, dryRunRows: 3, reason: 'duplicates of ticket 12' };
    const a = assessChange(rules, del, st);
    assert.equal(a.needs.ask, true);
    assert.equal(a.needs.name, 'Orders');
    assert.equal(a.checks.find((c) => c.need === 'ask').light, 'wait');
    assert.equal(assessChange(rules, del, { ...st, askReady: true, named: true }).verdict, 'go');
    const g = assessChange(rules, del, { ...st, glass: true, named: true });
    assert.equal(g.verdict, 'go');
    assert.equal(g.needs.ask, false);
  });
  it('holds schema changes outside the window and in a freeze, the glass lets them through', () => {
    const idx = shape([{ kinds: ['create'], tables: ['dbo.Orders'] }], null, { index: true, online: true });
    const st = { reason: 'index for the report', dryRunRows: null, askReady: true, named: true };
    assert.equal(assessChange(rules, idx, { ...st, now: tuesday }).verdict, 'go');
    assert.equal(assessChange(rules, idx, { ...st, now: night }).checks.find((c) => c.need === 'window').light, 'wait');
    assert.equal(assessChange(rules, idx, { ...st, now: new Date(2026, 10, 27, 10, 0) }).verdict, 'stop');
    assert.equal(assessChange(rules, idx, { ...st, now: night, glass: true }).verdict, 'go');
    assert.match(heldBy(assessChange(rules, { ...idx, online: false }, { ...st, now: tuesday })), /Built offline/);
  });
  it('lets exceptions win in both directions', () => {
    assert.match(heldBy(assessChange(rules, shape([{ kinds: ['insert'], tables: ['AuditLog'] }], 1), { now: tuesday, dryRunRows: 1, reason: 'a reason here' })), /never written/);
    const p = assessChange(rules, shape([upd(['dbo.Products'])], 1200), { now: tuesday, dryRunRows: 1200, reason: 'price list 2027' });
    assert.equal(p.verdict, 'go', heldBy(p));
    assert.equal(p.maxRows, 5000);
  });
  it('a dry run needs neither the reason, nor the look, nor the name', () => {
    const del = shape([{ kinds: ['delete'], tables: ['dbo.Orders'] }], 3);
    assert.equal(assessChange(rules, del, { now: tuesday, dryRunRows: null, forDryRun: true }).verdict, 'go');
  });
  it('says nothing when the rules are off, and a read is free', () => {
    assert.equal(assessChange({ ...rules, on: false }, shape([upd()], 1e6), { now: tuesday, dryRunRows: null }).on, false);
    assert.equal(assessChange(rules, shape([{ kinds: [], tables: ['dbo.Orders'] }], null), { now: tuesday, dryRunRows: null }).verdict, 'go');
  });
});

describe('the window and exceptions', () => {
  it('reads the window and freezes in local time', () => {
    assert.deepEqual(changeWindowAt(rules, tuesday), { open: true });
    assert.deepEqual(changeWindowAt(rules, night), { open: false });
    assert.deepEqual(changeWindowAt(rules, new Date(2026, 10, 22, 10, 0)), { open: false });
    assert.equal(changeWindowAt(rules, new Date(2026, 10, 28, 10, 0)).freeze.label, 'Black Friday');
    assert.equal(windowWords(rules.window), 'Mon–Fri 07:00–19:00');
  });
  it('matches objects by schema.name or by name, quotes and database aside', () => {
    assert.equal(exceptionFor(rules, ['update'], ['Shop.dbo.AuditLog'], 'dbo').object, 'dbo.AuditLog');
    assert.equal(exceptionFor(rules, ['update'], ['sales.Products'], 'dbo').object, 'Products');
    assert.equal(exceptionFor(rules, ['delete'], ['sales.Products'], 'dbo'), null);
  });
  it('checks rules from outside', () => {
    const r = checkSqlRules({ kinds: { update: { allow: 'maybe', maxRows: -3, needs: ['where', 'online'] } }, window: { days: [9, 1], from: '7h', to: '19:00' } });
    assert.equal(r.kinds.update.allow, 'yes');
    assert.equal(r.kinds.update.maxRows, 100);
    assert.deepEqual(r.kinds.update.needs, ['where']);
    assert.deepEqual(r.window, DEFAULT_SQL_RULES.window);
    assert.equal(checkSqlRules({ window: null }).window, null);
  });
});

describe('from a migration (lot 4)', () => {
  const strict = checkSqlRules({ ...DEFAULT_SQL_RULES, kinds: { ...DEFAULT_SQL_RULES.kinds, alter: { allow: 'yes', needs: ['migration'], inWindow: false } } });
  const alter = shape([{ kinds: ['alter'], tables: ['dbo.Orders'] }, { kinds: ['alter'], tables: ['dbo.Orders'] }], null, { migration: true });
  it('stops an ALTER typed, lets one from a workspace’s file through, many statements at once', () => {
    assert.match(heldBy(assessChange(strict, alter, { now: tuesday, dryRunRows: null })), /From a migration only/);
    const a = assessChange(strict, alter, { now: tuesday, dryRunRows: null, fromMigration: 'V43__refunds.sql' });
    assert.equal(a.verdict, 'go', heldBy(a));
    assert.equal(a.how, 'rule: Yes, migration V43__refunds.sql');
  });
});

describe('estimatedRows', () => {
  it('reads SHOWPLAN_XML and EXPLAIN JSON', () => {
    assert.equal(estimatedRows('sqlserver', '<StmtSimple StatementText="UPDATE" StatementEstRows="2400.5" >'), 2401);
    assert.equal(estimatedRows('postgres', [{ Plan: { 'Node Type': 'ModifyTable', 'Plan Rows': 0, Plans: [{ 'Node Type': 'Seq Scan', 'Plan Rows': 312 }] } }]), 312);
    assert.equal(estimatedRows('postgres', 'not json'), null);
  });
});

describe('copyTarget', () => {
  it('finds the table and the WHERE of a simple UPDATE or DELETE', () => {
    assert.deepEqual(copyTarget('sqlserver', "UPDATE dbo.Orders SET Status = N'X' WHERE Id = 3;"), { table: 'dbo.Orders', from: 'dbo.Orders', where: 'Id = 3' });
    assert.deepEqual(copyTarget('postgres', 'DELETE FROM orders o WHERE o.id IN (1, 2) RETURNING id'), { table: 'orders', from: 'orders o', where: 'o.id IN (1, 2)' });
    assert.deepEqual(copyTarget('sqlserver', 'DELETE FROM [dbo].[Orders] OUTPUT deleted.Id WHERE Id = 1'), { table: 'dbo.Orders', from: '[dbo].[Orders]', where: 'Id = 1' });
  });
  it('refuses what it can’t tell', () => {
    assert.equal(copyTarget('sqlserver', 'UPDATE o SET Status = 1 FROM dbo.Orders o JOIN dbo.X x ON x.Id = o.Id WHERE x.A = 1'), null);
    assert.equal(copyTarget('postgres', 'DELETE FROM orders USING customers c WHERE c.id = orders.customer_id'), null);
    assert.equal(copyTarget('sqlserver', 'UPDATE TOP (10) dbo.Orders SET A = 1 WHERE B = 2'), null);
    assert.equal(copyTarget('postgres', 'UPDATE orders SET a = 1'), null);
    assert.equal(copyTarget('postgres', 'UPDATE a SET x = 1 WHERE y = 2; UPDATE b SET x = 1 WHERE y = 2'), null);
  });
});
