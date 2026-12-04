// The server's activity and health (src/shared/sqlActivity.ts, lot 5, decision 7A): traffic jams
// from who waits for whom, the waits, what a cancel or a kill would undo and when it is refused,
// and the health check's stickers.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  activityForAssistant,
  blockingChains,
  checkSessionId,
  duration,
  healthChecks,
  healthLine,
  healthReadFailure,
  killPreview,
  killRefusal,
  killStatement,
  missingIndexFix,
  readFailureWords,
  rollbackWords,
  waitSummary,
} from '../src/shared/sqlActivity.ts';
import { assessChange, checkSqlRules, DEFAULT_SQL_RULES } from '../src/shared/sqlRules.ts';
import { changeKinds, classifySql } from '../src/shared/sqlClassify.ts';

const session = (id, extra = {}) => ({ id, login: 'app', application: 'orders-api', database: 'Sales', state: 'running', blockedBy: [], seconds: 10, system: false, own: false, ...extra });

describe('blockingChains', () => {
  it('starts at the head that blocks and lists who waits, nearest first', () => {
    const jams = blockingChains([
      session(69, { state: 'sleeping', txSeconds: 380 }),
      session(74, { state: 'blocked', blockedBy: [69] }),
      session(88, { state: 'blocked', blockedBy: [69] }),
      session(91, { state: 'blocked', blockedBy: [74] }),
      session(52),
    ]);
    assert.equal(jams.length, 1);
    assert.equal(jams[0].head, 69);
    assert.deepEqual(jams[0].waiting, [
      { id: 74, depth: 1, blockedBy: 69 },
      { id: 88, depth: 1, blockedBy: 69 },
      { id: 91, depth: 2, blockedBy: 74 },
    ]);
    assert.equal(jams[0].circle, undefined);
  });

  it('has no jam when nobody waits, and ignores a session waiting on itself (parallel workers)', () => {
    assert.deepEqual(blockingChains([session(1), session(2)]), []);
    assert.deepEqual(blockingChains([session(1, { blockedBy: [1] })]), []);
  });

  it('starts at what can be seen when the head isn’t listed', () => {
    const jams = blockingChains([session(10, { blockedBy: [99] }), session(11, { blockedBy: [10] })]);
    assert.equal(jams.length, 1);
    assert.equal(jams[0].head, 99);
    assert.deepEqual(
      jams[0].waiting.map((w) => w.id),
      [10, 11],
    );
  });

  it('puts the largest jam first, and finds a circle (a deadlock not broken yet)', () => {
    const jams = blockingChains([
      session(1, { txSeconds: 50 }),
      session(2, { blockedBy: [1] }),
      session(5, { txSeconds: 900 }),
      session(6, { blockedBy: [5] }),
      session(7, { blockedBy: [5] }),
      session(20, { blockedBy: [21] }),
      session(21, { blockedBy: [20] }),
    ]);
    assert.deepEqual(
      jams.map((j) => j.head),
      [5, 1, 20],
    );
    assert.equal(jams[2].circle, true);
    assert.deepEqual(
      jams[2].waiting.map((w) => w.id),
      [21],
    );
  });

  it('lists a session blocked by two heads under the first only', () => {
    const jams = blockingChains([session(1), session(2), session(3, { blockedBy: [1, 2] })]);
    const all = jams.flatMap((j) => j.waiting.map((w) => w.id));
    assert.deepEqual(all, [3, 3]);
    assert.deepEqual(
      jams.map((j) => j.head),
      [1, 2],
    );
  });
});

describe('waitSummary', () => {
  it('counts the sessions per wait, the most first, without sleeping or system sessions', () => {
    const waits = waitSummary([
      session(1, { wait: 'LCK_M_U', state: 'blocked' }),
      session(2, { wait: 'LCK_M_U', state: 'blocked' }),
      session(3, { wait: 'PAGEIOLATCH_SH' }),
      session(4, { wait: 'Client: ClientRead', state: 'sleeping' }),
      session(5, { wait: 'Activity: WalWriterMain', system: true }),
      session(6),
    ]);
    assert.deepEqual(waits, [
      { name: 'LCK_M_U', sessions: 2 },
      { name: 'PAGEIOLATCH_SH', sessions: 1 },
    ]);
  });
});

describe('the kill', () => {
  it('builds its statement from a whole number only', () => {
    assert.equal(killStatement('sqlserver', 'kill', 69), 'KILL 69');
    assert.equal(killStatement('postgres', 'cancel', 51877), 'SELECT pg_cancel_backend(51877)');
    assert.equal(killStatement('postgres', 'kill', 51877), 'SELECT pg_terminate_backend(51877)');
    assert.equal(checkSessionId('42'), 42);
    for (const bad of ['69; DROP TABLE x', '-1', 0, 1.5, '1e3', null, 3_000_000_000]) assert.throws(() => checkSessionId(bad));
    assert.throws(() => killStatement('sqlserver', 'kill', '69 WITH STATUSONLY'));
  });

  it('refuses a system session, Ridestack’s own, one that is gone', () => {
    assert.match(killRefusal('sqlserver', 'kill', session(12, { system: true })), /server’s own/);
    assert.match(killRefusal('postgres', 'kill', session(48213, { own: true })), /Ridestack’s own connection/);
    assert.match(killRefusal('postgres', 'kill', undefined), /isn’t on the server any more/);
    assert.equal(killRefusal('sqlserver', 'kill', session(69, { state: 'sleeping', txSeconds: 300 })), null);
  });

  it('says SQL Server can’t cancel another session, and that cancelling an idle one frees nothing', () => {
    assert.match(killRefusal('sqlserver', 'cancel', session(69)), /only KILL|KILL ends/);
    assert.match(killRefusal('postgres', 'cancel', session(51877, { state: 'idleInTx', txSeconds: 380 })), /frees nothing/);
    assert.equal(killRefusal('postgres', 'cancel', session(51902, { state: 'blocked', blockedBy: [51877] })), null);
  });

  it('shows what a kill undoes: the transaction, its rows, the rollback, who goes on', () => {
    const head = session(69, { state: 'sleeping', txSeconds: 380, wrote: true, logRecords: 3, logBytes: 4000, locks: 3, login: 'sam' });
    const sessions = [head, session(74, { blockedBy: [69], state: 'blocked' }), session(88, { blockedBy: [69], state: 'blocked' })];
    const p = killPreview('sqlserver', 'kill', 69, { sessions, jams: blockingChains(sessions), rights: { seeAll: true, signal: false, seeRight: '', signalRight: '' } });
    assert.equal(p.statement, 'KILL 69');
    assert.equal(p.refused, undefined);
    assert.equal(p.freed, 2);
    assert.equal(p.name, '69');
    assert.equal(p.hasRight, false);
    const text = p.effects.join(' ');
    assert.match(text, /rolls back/);
    assert.match(text, /3 rows/);
    assert.match(text, /second or two/);
    assert.match(text, /3 locks are released/);
    assert.match(text, /2 sessions waiting behind it go on/);
  });

  it('words the rollback by engine and by the log it undoes', () => {
    assert.match(rollbackWords('postgres', { wrote: true }), /immediate on PostgreSQL/);
    assert.match(rollbackWords('sqlserver', { wrote: false }), /immediate/);
    assert.match(rollbackWords('sqlserver', { wrote: true, logBytes: 2000 * 1048576, txSeconds: 3600 }), /about 01:40/);
  });

  it('goes through the environment’s rules as its own kind, the id typed', () => {
    const rules = checkSqlRules(DEFAULT_SQL_RULES);
    assert.equal(rules.kinds.kill.allow, 'yes');
    const shape = { statements: [{ kinds: ['kill'], tables: [] }], rows: null, rowsHow: 'unknown', defaultSchema: 'dbo', name: '69' };
    const waiting = assessChange(rules, shape, { now: new Date(2026, 10, 17, 3, 0), dryRunRows: null, confirm: true });
    assert.equal(waiting.verdict, 'wait');
    assert.equal(waiting.needs.name, '69');
    assert.equal(waiting.needs.reason, true);
    // At 3 in the morning, outside the change window: an incident doesn't wait for it.
    const go = assessChange(rules, shape, { now: new Date(2026, 10, 17, 3, 0), dryRunRows: null, confirm: true, named: true, reason: 'blocks the orders' });
    assert.equal(go.verdict, 'go');
    // Rules from before lot 5 take the kill's default.
    assert.equal(checkSqlRules({ ...DEFAULT_SQL_RULES, kinds: { ...DEFAULT_SQL_RULES.kinds, kill: undefined } }).kinds.kill.allow, 'yes');
    assert.equal(checkSqlRules({ kinds: { kill: { allow: 'never' } } }).kinds.kill.allow, 'never');
  });

  it('counts a KILL typed in the console as a kill', () => {
    assert.deepEqual(changeKinds(classifySql('sqlserver', 'KILL 69')), ['kill']);
  });
});

describe('the board for assistants', () => {
  it('masks statements and hosts on a locked connection only', () => {
    const a = { at: 1, sessions: [session(1, { sql: 'SELECT secret', host: 'PC-1' })], jams: [], waits: [], rights: { seeAll: true, signal: true, seeRight: '', signalRight: '' } };
    assert.equal(activityForAssistant(a, false).sessions[0].sql, 'SELECT secret');
    const masked = activityForAssistant(a, true).sessions[0];
    assert.equal(masked.sql, undefined);
    assert.equal(masked.host, undefined);
    assert.equal(masked.login, 'app');
    assert.equal(a.sessions[0].sql, 'SELECT secret');
  });
});

describe('health stickers', () => {
  it('reports partial visibility without declaring transactions healthy, and flags a new blockage immediately', () => {
    const checks = healthChecks({
      engine: 'sqlserver',
      database: 'Sales',
      transactionVisibility: 'VIEW SERVER STATE',
      longTransactions: [session(12, { state: 'idleInTx', txSeconds: 2 })],
      blockedBehind: { 12: 1, 99: 2 },
    });
    assert.deepEqual(checks.map((c) => [c.level, c.activitySession]), [['act', 12], ['act', 99], ['partial', undefined]]);
    assert.match(checks[2].why, /VIEW SERVER STATE/);
  });

  it('says who blocks, for how long the longest waits and what the blocker does, before any transaction is old', () => {
    const checks = healthChecks({
      engine: 'sqlserver',
      database: 'Sales',
      longTransactions: [],
      blockedBehind: { 69: 2, 70: 1, 71: 1, 4: 1 },
      blockers: {
        69: { login: 'sam', application: 'SSMS', database: 'Sales', state: 'idleInTx', txSeconds: 42, system: false, waitedSeconds: 31 },
        70: { login: 'batch', application: '', database: '', state: 'running', txSeconds: 8, system: false, waitedSeconds: 3 },
        4: { login: 'sa', application: '', database: '', state: 'running', system: true, waitedSeconds: 9 },
      },
    });
    const [idle, running, unseen, own] = [69, 70, 71, 4].map((id) => checks.find((c) => c.id === `blocking:${id}`));
    assert.equal(idle.level, 'act');
    assert.equal(idle.title, 'Session 69 is blocking queries');
    assert.match(idle.why, /sam · SSMS, in Sales\. 2 sessions wait behind it, the longest for 00:31\. It runs nothing and has kept its transaction open for 00:42: they wait for its locks\./);
    assert.match(running.why, /batch\. 1 session waits behind it, the longest for 00:03\. It is still running/);
    assert.match(unseen.why, /The login can’t see this session\. 1 session waits behind it\.$/);
    assert.match(own.why, /The server’s own session\./);
    assert.equal(idle.action, 'View blocking sessions');
    assert.equal(idle.activitySession, 69);
  });

  it('only says no long transaction or blocking when every session could be seen', () => {
    const none = healthChecks({ engine: 'sqlserver', database: 'Sales', longTransactions: [], blockedBehind: {} });
    assert.deepEqual(none.map((c) => [c.id, c.level]), [['tx', 'ok']]);
    assert.match(none[0].title, /No blocking, no long transaction/);
    const partial = healthChecks({ engine: 'sqlserver', database: 'Sales', longTransactions: [], blockedBehind: {}, transactionVisibility: 'VIEW SERVER PERFORMANCE STATE' });
    assert.deepEqual(partial.map((c) => [c.id, c.level]), [['tx-visibility', 'partial']]);
    assert.match(partial[0].why, /can’t be ruled out\. Full visibility requires VIEW SERVER PERFORMANCE STATE\./);
    const blocked = healthChecks({ engine: 'sqlserver', database: 'Sales', longTransactions: [], blockedBehind: { 7: 1 } });
    assert.deepEqual(blocked.map((c) => c.id), ['blocking:7']);
  });

  it('never calls a read the server failed locked, nor healthy', () => {
    const checks = healthChecks({
      engine: 'sqlserver',
      database: 'Sales',
      longTransactions: [],
      locked: [{ title: 'Fragmentation', right: 'VIEW DATABASE STATE' }],
      failed: [{ title: 'Missing indexes', message: 'Timeout: request failed to complete in 15000ms' }],
    });
    assert.deepEqual(checks.map((c) => [c.id, c.level]), [['failed:Missing indexes', 'partial'], ['locked:Fragmentation', 'locked'], ['tx', 'ok']]);
    assert.match(checks[0].why, /didn’t answer it \(Timeout: request failed to complete in 15000ms\)/);
    assert.equal(healthLine(checks), '1 OK · 1 partial · 1 locked');
  });

  it('tells a refusal (a right to ask for) from a stop and from a failure of the server', () => {
    assert.equal(healthReadFailure(Object.assign(new Error('VIEW SERVER STATE permission was denied'), { name: 'RequestError', number: 300 })), 'denied');
    assert.equal(healthReadFailure(new AggregateError([Object.assign(new Error('refused'), { number: 297 })], '')), 'denied');
    assert.equal(healthReadFailure(Object.assign(new Error('permission denied for view pg_stat_activity'), { code: '42501' })), 'denied');
    assert.equal(healthReadFailure(Object.assign(new Error('stopped'), { name: 'SqlCancelledError' })), 'cancelled');
    assert.equal(healthReadFailure(Object.assign(new Error('Timeout'), { code: 'ETIMEOUT' })), 'failed');
    assert.equal(healthReadFailure(Object.assign(new Error('Invalid object name'), { number: 208 })), 'failed');
    assert.equal(healthReadFailure(null), 'failed');
    assert.equal(healthReadFailure('boom'), 'failed');
  });

  it('words what the server said in one line, whichever way the driver gave it', () => {
    assert.equal(readFailureWords(new Error('  Timeout  ')), 'Timeout');
    assert.equal(readFailureWords(new AggregateError([new Error('first'), new Error('second')], '')), 'first second');
    assert.equal(readFailureWords('plain'), 'plain');
    assert.equal(readFailureWords(new Error('x'.repeat(300))).length, 201);
  });

  it('says to act on a transaction others wait behind, to look at a long one, OK otherwise', () => {
    const checks = healthChecks({
      engine: 'postgres',
      database: 'sales',
      longTransactions: [
        { id: 51877, login: 'sam', application: 'psql', state: 'idleInTx', txSeconds: 380, blockedBy: [] },
        { id: 51530, login: 'reports', application: 'pg_cron', state: 'running', txSeconds: 400, blockedBy: [] },
        { id: 3, login: 'x', application: '', state: 'running', txSeconds: 20, blockedBy: [] },
      ],
      blockedBehind: { 51877: 3 },
    });
    assert.deepEqual(
      checks.map((c) => [c.id, c.level]),
      [
        ['tx:51877', 'act'],
        ['tx:51530', 'look'],
      ],
    );
    assert.match(checks[0].title, /idle in transaction for 06:20/);
    assert.match(checks[0].why, /3 sessions wait behind it/);
    assert.equal(checks[0].activity, true);
    assert.deepEqual(
      healthChecks({ engine: 'postgres', database: 'x', longTransactions: [] }).map((c) => c.level),
      ['ok'],
    );
  });

  it('turns SQL Server’s missing index into a CREATE INDEX to review, ONLINE where it can', () => {
    const checks = healthChecks({
      engine: 'sqlserver',
      database: 'Sales',
      online: true,
      statsAgeSeconds: 30 * 86_400,
      missingIndexes: [
        { schema: 'dbo', table: 'OrderLines', equality: '[ProductId]', include: '[Quantity], [Price]', uses: 1840, impact: 81.5 },
        { schema: 'dbo', table: 'Tiny', equality: '[A]', uses: 3, impact: 90 },
      ],
    });
    assert.equal(checks.length, 1);
    assert.equal(checks[0].level, 'look');
    assert.equal(checks[0].ddl, true);
    assert.equal(checks[0].fix, 'CREATE NONCLUSTERED INDEX [IX_OrderLines_ProductId] ON [dbo].[OrderLines] ([ProductId]) INCLUDE ([Quantity], [Price]) WITH (ONLINE = ON);');
    assert.match(checks[0].why, /1,840 times since the server started 30 d 0 h ago/);
    assert.equal(missingIndexFix('postgres', { schema: 'public', table: 'order_lines', equality: 'product_id' }, false), 'CREATE INDEX CONCURRENTLY "ix_order_lines_product_id" ON "public"."order_lines" ("product_id");');
    assert.equal(missingIndexFix('sqlserver', { schema: 'dbo', table: 'T' }, false), null);
  });

  it('quotes names in remedies so a name can’t end the statement', () => {
    const [c] = healthChecks({ engine: 'sqlserver', database: 'x', statsAgeSeconds: 30 * 86_400, unusedIndexes: [{ schema: 'dbo', table: 'a]; DROP TABLE b; --', index: 'IX', sizeKb: 4096, writes: 10 }] });
    assert.match(c.fix, /ON \[dbo\]\.\[a\]\]; DROP TABLE b; --\];$/);
    const [p] = healthChecks({ engine: 'postgres', database: 'x', staleStats: [{ schema: 'public', table: 'o"rders', rows: 10_000, modified: 5000 }] });
    assert.equal(p.fix, 'ANALYZE "public"."o""rders";');
  });

  it('doesn’t call an index unused when the counters are a few days old', () => {
    const checks = healthChecks({ engine: 'sqlserver', database: 'x', statsAgeSeconds: 2 * 86_400, unusedIndexes: [{ schema: 'dbo', table: 'T', index: 'IX', sizeKb: 99_999, writes: 1 }] });
    assert.deepEqual(
      checks.map((c) => [c.level, c.title]),
      [['ok', 'Too early to call an index unused']],
    );
  });

  it('reads dead rows, fragmentation, stale statistics by their thresholds', () => {
    const pg = healthChecks({
      engine: 'postgres',
      database: 'sales',
      bloat: [
        { schema: 'public', table: 'orders', live: 66_000, dead: 34_000, lastVacuumDays: 3 },
        { schema: 'public', table: 'events', live: 10_000, dead: 90_000 },
        { schema: 'public', table: 'small', live: 10, dead: 900 },
      ],
      staleStats: [{ schema: 'public', table: 'orders', rows: 100_000, modified: 18_000 }],
    });
    assert.deepEqual(
      pg.map((c) => [c.id, c.level]),
      [
        ['bloat:public.events', 'act'],
        ['bloat:public.orders', 'look'],
        ['stats', 'ok'],
      ],
    );
    assert.equal(pg[0].fix, 'VACUUM (ANALYZE) "public"."events";');
    const ss = healthChecks({ engine: 'sqlserver', database: 'x', online: false, fragmentation: [{ schema: 'dbo', table: 'Orders', index: 'IX_Date', percent: 64, pages: 5000 }, { schema: 'dbo', table: 'Orders', index: 'IX_Small', percent: 90, pages: 10 }] });
    assert.equal(ss.length, 1);
    assert.equal(ss[0].fix, 'ALTER INDEX [IX_Date] ON [dbo].[Orders] REBUILD;');
  });

  it('watches the log, the disks, a file near its maximum, an inactive slot, a late replica', () => {
    const checks = healthChecks({
      engine: 'sqlserver',
      database: 'Sales',
      files: [
        { name: 'Sales', kind: 'data', sizeKb: 950_000, maxKb: 1_000_000 },
        { name: 'Sales_log', kind: 'log', sizeKb: 100_000, usedKb: 85_000 },
      ],
      volumes: [{ name: 'D:\\', totalKb: 1000, freeKb: 150 }],
      replication: [{ name: 'Sales AG · replica 2', kind: 'ag', active: true, lagSeconds: 120 }],
    });
    assert.deepEqual(
      checks.map((c) => [c.id, c.level]),
      [
        ['max:Sales', 'act'],
        ['log:Sales_log', 'act'],
        ['rep:Sales AG · replica 2', 'look'],
        ['vol:D:\\', 'look'],
      ],
    );
    const slot = healthChecks({ engine: 'postgres', database: 'x', replication: [{ name: "debezium's", kind: 'slot', active: false, lagBytes: 2.1 * 1024 ** 3 }] });
    assert.equal(slot[0].level, 'act');
    assert.match(slot[0].fix, /pg_drop_replication_slot\('debezium''s'\)/);
    assert.equal(healthChecks({ engine: 'postgres', database: 'x', files: [{ name: 'x', kind: 'data', sizeKb: 4_823_449 }] })[0].title, 'Database 4.6 GB');
  });

  it('shows what the login can’t read, with the right to ask, after what to do', () => {
    const checks = healthChecks({ engine: 'postgres', database: 'x', longTransactions: [], locked: [{ title: 'Other sessions', right: 'pg_monitor' }] });
    assert.deepEqual(
      checks.map((c) => c.level),
      ['locked', 'ok'],
    );
    assert.equal(checks[0].right, 'pg_monitor');
    assert.equal(healthLine(checks), '1 OK · 1 locked');
  });
});

describe('duration', () => {
  it('is mm:ss under an hour, then hours and days', () => {
    assert.equal(duration(48), '00:48');
    assert.equal(duration(380), '06:20');
    assert.equal(duration(4320), '1 h 12 min');
    assert.equal(duration(3 * 86_400 + 4 * 3600), '3 d 4 h');
  });
});
