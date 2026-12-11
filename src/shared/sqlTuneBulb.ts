// What the SQL console needs of Optimize on every run: the lightbulb under a slow result (1A).
// Split from sqlTune.ts, which is the whole rules engine (a lot of code the console only loads
// with its Optimize tab); `compact` and `bulbOf` here say the same as theirs, and
// tests/sqlTuneBulb.test.mjs checks they do. Pure.
import type { SqlTuneFinding } from './types';

/** 1.2 M, 38.2 K, 1,820. */
export function compact(n: number): string {
  const r = (x: number, big: boolean): string => (big ? String(Math.round(x)) : x.toFixed(1).replace(/\.0$/, ''));
  if (n >= 1e6) return `${r(n / 1e6, n >= 1e7)} M`;
  if (n >= 1e4) return `${r(n / 1e3, n >= 1e5)} K`;
  return Math.round(n).toLocaleString('en-US');
}

const rowsWord = (n: number): string => `${compact(n)} row${Math.round(n) === 1 ? '' : 's'}`;

/** Whether a run deserves the lightbulb (1A): slow, or a plan that reads far more than it gives. */
export function bulbOf(review: { rowsRead: number; findings: SqlTuneFinding[] } | null, ran: { ms: number; rows: number } | null): { text: string } | null {
  if (!ran) return null;
  const slow = ran.ms >= 1000;
  const reads = review && review.rowsRead >= 10_000 && review.rowsRead >= 100 * Math.max(ran.rows, 1);
  if (!slow && !reads) return null;
  const n = review?.findings.length ?? 0;
  const time = ran.ms >= 1000 ? `${(ran.ms / 1000).toFixed(1)} s` : `${ran.ms} ms`;
  const lead = `${time} for ${rowsWord(ran.rows)}${review && review.rowsRead ? `: ${compact(review.rowsRead)} rows read` : ''}.`;
  return { text: `${lead} ${n ? `Ridestack sees ${n} thing${n === 1 ? '' : 's'} to fix in the plan.` : 'Optimize reads its plan.'}` };
}
