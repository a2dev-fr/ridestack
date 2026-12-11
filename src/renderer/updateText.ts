// Words of a required update (banner, title bar, blocking screen). The rule
// only carries a reason code: every sentence is written here, never by the server.
import type { UpdateReason } from '../shared/types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Follows "Ridestack 1.2.0": "has a security issue, fixed in 1.2.3". */
export function reasonPhrase(reason: UpdateReason | undefined, minimum: string | undefined): string {
  switch (reason) {
    case 'data':
      return `has a bug that can change the messages you send, fixed in ${minimum}`;
    case 'compatibility':
      return 'no longer works with the Ridestack services it relies on';
    default:
      return `has a security issue, fixed in ${minimum}`;
  }
}

/** "15 Nov", or "15 Nov 2026": the date the rule names, in UTC. */
export function ruleDate(ms: number, withYear = false): string {
  return new Date(ms).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: withYear ? 'numeric' : undefined,
    timeZone: 'UTC',
  });
}

/** Whole days left before `from`, at least 1 while it is ahead. */
export function daysLeft(from: number, now = Date.now()): number {
  return Math.max(1, Math.ceil((from - now) / DAY_MS));
}

/** "in 3 days", "in 1 day". */
export function daysLeftText(from: number): string {
  const days = daysLeft(from);
  return days === 1 ? 'in 1 day' : `in ${days} days`;
}
