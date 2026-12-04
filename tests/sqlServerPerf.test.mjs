// SQL Server's driver, the parts that need no server (src/main/sql/sqlServerPerf.ts, lockTimeout.ts):
// the parameters' declared size, closing an idle connection, parameters written as literals in an
// estimated plan, and the words for a lock timeout.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tokenize } from '../src/shared/sqlClassify.ts';
import { errorMessage } from '../src/main/sql/driver.ts';
import { isLockTimeout, lockTimeoutText, tagLockTimeout } from '../src/main/sql/lockTimeout.ts';
import { IdleGuard, PARAM_CHARS, inlineParameters, paramOptions } from '../src/main/sql/sqlServerPerf.ts';

describe('paramOptions', () => {
  it('declares every text up to 4,000 characters the same size, null included', () => {
    for (const v of ['', 'a', 'x'.repeat(30), 'y'.repeat(PARAM_CHARS), null]) assert.deepEqual(paramOptions(v), { length: PARAM_CHARS });
  });

  it('leaves a longer text without a length: tedious then declares and sends nvarchar(max)', () => {
    assert.equal(paramOptions('z'.repeat(PARAM_CHARS + 1)), undefined);
  });
});

/** A clock of the test's own: timers run when the test advances it. */
function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    timers: {
      set: (fn, ms) => {
        const id = next++;
        timers.set(id, { at: now + ms, fn });
        return id;
      },
      clear: (id) => timers.delete(id),
    },
    pending: () => timers.size,
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers]) {
        if (t.at <= now && timers.delete(id)) t.fn();
      }
    },
  };
}

describe('IdleGuard', () => {
  it('closes a connection nothing used for the idle time', () => {
    const clock = fakeClock();
    let closed = 0;
    const guard = new IdleGuard(1000, () => closed++, clock.timers);
    guard.arm();
    clock.advance(999);
    assert.equal(closed, 0);
    clock.advance(1);
    assert.equal(closed, 1);
    assert.equal(clock.pending(), 0);
  });

  it('never closes while a request is queued or running, and counts from the last one', () => {
    const clock = fakeClock();
    let closed = 0;
    const guard = new IdleGuard(1000, () => closed++, clock.timers);
    guard.arm();
    clock.advance(900);
    guard.begin();
    guard.begin(); // a second one queued behind it
    clock.advance(5000);
    assert.equal(closed, 0);
    assert.equal(clock.pending(), 0);
    guard.end();
    clock.advance(5000);
    assert.equal(closed, 0, 'one request is still queued');
    guard.end();
    assert.equal(clock.pending(), 1);
    clock.advance(999);
    assert.equal(closed, 0);
    clock.advance(1);
    assert.equal(closed, 1);
  });

  it('a request that comes in as the timer fires wins', () => {
    let fire = () => undefined;
    let closed = 0;
    const guard = new IdleGuard(10, () => closed++, { set: (fn) => ((fire = fn), 1), clear: () => undefined });
    guard.arm();
    guard.begin();
    fire(); // the timer's callback runs late, after the request began
    assert.equal(closed, 0);
  });

  it('is cleared by stop, and arms once only', () => {
    const clock = fakeClock();
    let closed = 0;
    const guard = new IdleGuard(1000, () => closed++, clock.timers);
    guard.arm();
    guard.arm();
    guard.end(); // a stray end: still one timer
    assert.equal(clock.pending(), 1);
    guard.stop();
    assert.equal(clock.pending(), 0);
    guard.arm();
    guard.begin();
    guard.end();
    clock.advance(10_000);
    assert.equal(closed, 0);
  });

  it('closes only once', () => {
    const clock = fakeClock();
    let closed = 0;
    const guard = new IdleGuard(100, () => closed++, clock.timers);
    guard.arm();
    clock.advance(100);
    guard.end();
    clock.advance(1000);
    assert.equal(closed, 1);
  });
});

describe('inlineParameters', () => {
  const inline = (sql, params) => inlineParameters(sql, params, tokenize('sqlserver', sql));

  it('writes @pN as quoted literals', () => {
    assert.equal(inline('SELECT TOP (100) id FROM [dbo].[items] WHERE status = @p0 AND code > @p1 ORDER BY id', ['rare', "O'Neil"]), "SELECT TOP (100) id FROM [dbo].[items] WHERE status = N'rare' AND code > N'O''Neil' ORDER BY id");
  });

  it('gives a NULL a type, and tells @p1 from @p10', () => {
    const params = Array.from({ length: 11 }, (_, i) => (i === 10 ? 'ten' : i === 1 ? null : `v${i}`));
    assert.equal(inline('WHERE a = @p10 OR b = @p1 OR c = @p0', params), "WHERE a = N'ten' OR b = CAST(NULL AS nvarchar(4000)) OR c = N'v0'");
  });

  it('leaves strings, comments, quoted names and other variables as they are', () => {
    assert.equal(inline("SELECT '@p0', [@p0], \"@p0\" /* @p0 */ -- @p0\n, @other, @p0", ['x']), "SELECT '@p0', [@p0], \"@p0\" /* @p0 */ -- @p0\n, @other, N'x'");
  });

  it('is case-insensitive like T-SQL variables, and repeats a parameter used twice', () => {
    assert.equal(inline('WHERE @P0 IS NULL OR a = @p0', ['v']), "WHERE N'v' IS NULL OR a = N'v'");
  });

  it('gives up when a @pN has no value, or the text does not tokenize', () => {
    assert.equal(inline('WHERE a = @p2', ['x']), null);
    assert.throws(() => inline("WHERE a = 'open", ['x']));
  });

  it('keeps a text without parameters as it is', () => {
    assert.equal(inline('SELECT 1', []), 'SELECT 1');
  });
});

describe('lock timeouts', () => {
  // tedious names a RequestError "Error": its class is RequestError, its code EREQUEST.
  const sqlServer = () => Object.assign(new Error('Lock request time out period exceeded.'), { code: 'EREQUEST', number: 1222 });
  const postgres = () => Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03', severity: 'ERROR' });

  it('recognizes both engines’ errors, and nothing else', () => {
    assert.equal(isLockTimeout(sqlServer()), true);
    assert.equal(isLockTimeout(postgres()), true);
    assert.equal(isLockTimeout(Object.assign(new Error('x'), { code: 'EREQUEST', number: 208 })), false);
    assert.equal(isLockTimeout(Object.assign(new Error('x'), { code: '55P03' })), false);
    assert.equal(isLockTimeout(null), false);
    assert.equal(isLockTimeout('1222'), false);
  });

  it('says what happened and how long Ridestack waited', () => {
    const e = tagLockTimeout(sqlServer(), 5000);
    assert.equal(e.lockWaitMs, 5000);
    const text = lockTimeoutText([e]);
    assert.match(text, /^Another session holds a lock this read needs\. Ridestack waited 5 s for it/);
    assert.match(text, /Activity/);
    assert.match(lockTimeoutText([tagLockTimeout(postgres(), 7500)]), /waited 7\.5 s/);
  });

  it('still words it when the wait is unknown, and finds it among causes', () => {
    assert.match(lockTimeoutText([new Error('wrapper'), sqlServer()]), /Ridestack stopped waiting for it/);
    assert.equal(lockTimeoutText([new Error('Divide by zero'), Object.assign(new Error('x'), { code: 'EREQUEST', number: 8134 })]), undefined);
  });

  it('tags the lock timeout of an AggregateError too', () => {
    const inner = sqlServer();
    const agg = new AggregateError([inner, new Error('other')], '');
    tagLockTimeout(agg, 10_000);
    assert.equal(inner.lockWaitMs, 10_000);
  });
});

describe('errorMessage', () => {
  it('reads one error as before', () => {
    assert.deepEqual(errorMessage(Object.assign(new Error('Divide by zero error encountered.'), { lineNumber: 3 }), 10), { kind: 'error', text: 'Divide by zero error encountered.', line: 13 });
    assert.deepEqual(errorMessage('plain'), { kind: 'error', text: 'plain' });
    assert.deepEqual(errorMessage(Object.assign(new Error('in a procedure'), { lineNumber: 3, procName: 'p' })), { kind: 'error', text: 'in a procedure' });
  });

  it('speaks for an AggregateError, which tedious gives for several errors of one batch, with their words and the first one’s line', () => {
    const agg = new AggregateError([Object.assign(new Error('first'), { lineNumber: 1 }), Object.assign(new Error('second'), { lineNumber: 2 })], '');
    assert.deepEqual(errorMessage(agg, 4), { kind: 'error', text: 'first\nsecond', line: 5 });
  });
});
