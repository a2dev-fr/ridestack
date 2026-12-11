// What the activity board compares between two readings (components/sql/sqlActivityReading.ts):
// a poll that found the board as it was must be seen as the same, a changed one as another.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { duration } from '../src/shared/sqlActivity.ts';
import { activityShape, sameSessionRow } from '../src/renderer/components/sql/sqlActivityReading.ts';

const session = (id, over = {}) => ({
  id,
  login: 'app',
  application: 'Orders API',
  database: 'Shop',
  state: 'sleeping',
  blockedBy: [],
  seconds: 7_260,
  system: false,
  own: false,
  ...over,
});

const reading = (over = {}) => ({
  at: 1_000,
  sessions: [session(51), session(52, { state: 'blocked', blockedBy: [51], wait: 'LCK_M_U', seconds: 12, sql: 'UPDATE t SET a = 1', txSeconds: 40 })],
  jams: [{ head: 51, waiting: [{ id: 52, depth: 1, blockedBy: 51 }] }],
  waits: [{ name: 'LCK_M_U', sessions: 1 }],
  rights: { seeAll: true, signal: false, seeRight: 'VIEW SERVER STATE', signalRight: 'ALTER ANY CONNECTION' },
  ...over,
});

describe('activityShape', () => {
  it('is the same for a reading taken later that shows the same board', () => {
    const later = reading({ at: 6_000, sessions: [session(51, { seconds: 7_290 }), reading().sessions[1]] });
    assert.equal(activityShape(later, duration), activityShape(reading(), duration));
  });

  it('changes with the seconds the board writes, under an hour', () => {
    const next = reading();
    next.sessions[1] = { ...next.sessions[1], seconds: 17 };
    assert.notEqual(activityShape(next, duration), activityShape(reading(), duration));
  });

  it('changes with a transaction’s time, a statement, a state, a wait or a jam', () => {
    const base = activityShape(reading(), duration);
    const sessions = (patch) => [session(51), { ...reading().sessions[1], ...patch }];
    for (const next of [
      reading({ sessions: sessions({ txSeconds: 70 }) }),
      reading({ sessions: sessions({ sql: 'DELETE FROM t' }) }),
      reading({ sessions: sessions({ state: 'running' }) }),
      reading({ sessions: sessions({ wait: 'LCK_M_X' }) }),
      reading({ jams: [] }),
      reading({ waits: [] }),
      reading({ partial: 'Other users’ sessions aren’t listed.' }),
      reading({ rights: { ...reading().rights, signal: true } }),
      reading({ sessions: [session(51)] }),
    ]) {
      assert.notEqual(activityShape(next, duration), base);
    }
  });
});

describe('sameSessionRow', () => {
  it('ignores a second that doesn’t change the words, and sees one that does', () => {
    assert.equal(sameSessionRow(session(51), session(51, { seconds: 7_290 }), duration), true);
    assert.equal(sameSessionRow(session(51, { seconds: 61 }), session(51, { seconds: 62 }), duration), false);
  });

  it('sees every field the row shows', () => {
    const base = session(51, { wait: 'LCK_M_U', blockedBy: [3], sql: 'SELECT 1' });
    assert.equal(sameSessionRow(base, { ...base, blockedBy: [3] }, duration), true);
    for (const patch of [
      { id: 52 },
      { login: 'other' },
      { application: 'Jobs' },
      { database: 'Inventory' },
      { state: 'running' },
      { wait: 'LCK_M_X' },
      { wait: undefined },
      { blockedBy: [3, 4] },
      { blockedBy: [4] },
      { system: true },
      { own: true },
      { sql: 'SELECT 2' },
    ]) {
      assert.equal(sameSessionRow(base, { ...base, ...patch }, duration), false, JSON.stringify(patch));
    }
  });
});
