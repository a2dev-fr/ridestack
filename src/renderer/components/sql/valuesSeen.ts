// The "values seen" line of the Data tab: the columns of the rows read that hold only a few values, those values
// counted. Counted as pages are read, adding only the new rows to what was counted before. Pure and on its own, so
// `npm test` can run it.
import type { SqlValue } from '../../../shared/types';

/** Most values a column may hold to be shown. */
export const SEEN_MAX_VALUES = 8;
/** Columns shown. */
export const SEEN_MAX_COLUMNS = 2;
/** Rows needed before the line shows. */
export const SEEN_MIN_ROWS = 4;

export interface SeenValue {
  value: SqlValue;
  count: number;
}

/** One column's counts: absent when it is never shown (a key, a heavy column), `overflow` once it holds too many values. */
export interface SeenColumn {
  counts: Map<string, SeenValue> | null;
  overflow: boolean;
}

export type Seen = SeenColumn[];

/** Which of the columns (by name) may be shown: not a key, a heavy column or a row version. */
export function seenEligibility(
  columns: readonly string[],
  details: { columns: readonly { name: string; heavy?: boolean; primaryKey?: number; rowVersion?: boolean }[]; key?: readonly string[] },
): boolean[] {
  const byName = new Map(details.columns.map((c) => [c.name, c]));
  return columns.map((name) => {
    const c = byName.get(name);
    return !!c && !c.heavy && !c.primaryKey && !details.key?.includes(name) && !c.rowVersion;
  });
}

/** Nothing counted yet. */
export function startSeen(eligible: readonly boolean[]): Seen {
  return eligible.map((yes) => ({ counts: yes ? new Map() : null, overflow: false }));
}

/** The counts once `rows[from]` … `rows[to - 1]` are counted too (the ones given are left as they are). */
export function addRowsToSeen<R>(seen: Seen, rows: readonly R[], cell: (row: R, column: number) => SqlValue, from = 0, to = rows.length): Seen {
  if (from >= to) return seen;
  return seen.map((column, j) => {
    if (!column.counts || column.overflow) return column;
    const counts = new Map(column.counts);
    let overflow = false;
    for (let i = from; i < to; i++) {
      const v = cell(rows[i], j);
      const key = v === null ? '\u0000null' : String(v);
      const entry = counts.get(key);
      if (entry) counts.set(key, { value: entry.value, count: entry.count + 1 });
      else counts.set(key, { value: v, count: 1 });
      if (counts.size > SEEN_MAX_VALUES) {
        overflow = true;
        break;
      }
    }
    return { counts, overflow };
  });
}

/** What the line shows: the first columns (in the order of `columns`) with two to eight values, each value with its count, the most seen first. */
export function seenLine(columns: readonly string[], seen: Seen, rowCount: number): { column: string; values: SeenValue[] }[] {
  if (rowCount < SEEN_MIN_ROWS) return [];
  const out: { column: string; values: SeenValue[] }[] = [];
  columns.forEach((name, j) => {
    const column = seen[j];
    if (!column?.counts || column.overflow) return;
    if (column.counts.size >= 2 && column.counts.size <= SEEN_MAX_VALUES) out.push({ column: name, values: [...column.counts.values()].sort((a, b) => b.count - a.count) });
  });
  return out.slice(0, SEEN_MAX_COLUMNS);
}
