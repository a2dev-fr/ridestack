// What the activity board compares between two readings, so a poll that found the board as it was
// draws nothing again. Pure, so `node --test` can import it (tests/sqlActivityReading.test.mjs).
import type { SqlActivity, SqlActivitySession } from '../../../shared/types';

/** Seconds as the board writes them: two readings that write the same text draw the same board. */
export type SecondsText = (seconds: number) => string;

/**
 * Everything the board draws from a reading, as text: the time of the read is left out (the board
 * keeps its own) and the seconds are the board's words, so a session idle for hours reads the same
 * until its minute changes.
 */
export function activityShape(a: SqlActivity, clock: SecondsText): string {
  return JSON.stringify({
    ...a,
    at: 0,
    sessions: a.sessions.map((s) => ({
      ...s,
      seconds: clock(s.seconds),
      txSeconds: s.txSeconds === undefined ? undefined : clock(s.txSeconds),
    })),
  });
}

/** Whether a session's row of the departures board is the same in two readings. */
export function sameSessionRow(a: SqlActivitySession, b: SqlActivitySession, clock: SecondsText): boolean {
  return (
    a.id === b.id &&
    a.login === b.login &&
    a.application === b.application &&
    a.database === b.database &&
    a.state === b.state &&
    a.wait === b.wait &&
    a.system === b.system &&
    a.own === b.own &&
    a.sql === b.sql &&
    a.blockedBy.length === b.blockedBy.length &&
    a.blockedBy.every((id, i) => id === b.blockedBy[i]) &&
    clock(a.seconds) === clock(b.seconds)
  );
}
