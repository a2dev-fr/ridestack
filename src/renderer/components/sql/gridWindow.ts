// The arithmetic of the grids that draw only what a scroller shows (rows of one height, columns of their own
// widths): which ones, and how to lay out the rest as gaps. Pure and on its own, so `npm test` can run it.

/** Items `start` … `end - 1`. */
export interface Range {
  start: number;
  end: number;
}

/** A stretch of items drawn (`skip: false`) or left out and replaced by one gap. */
export interface Run {
  from: number;
  to: number;
  skip: boolean;
}

/** Columns fewer than this are all drawn: windowing them would save nothing. */
export const COLUMN_WINDOW_MIN = 40;

/**
 * The rows of `count` rows `rowHeight` tall that a viewport `viewport` tall shows when scrolled `scrollTop` past
 * the top of the first, and `overscan` more on each side. Never empty while there are rows.
 */
export function rowRange(scrollTop: number, viewport: number, rowHeight: number, count: number, overscan: number): Range {
  if (count <= 0 || !(rowHeight > 0)) return { start: 0, end: 0 };
  const top = Math.max(0, scrollTop);
  const first = Math.floor(top / rowHeight);
  const last = Math.ceil((top + Math.max(0, viewport)) / rowHeight);
  const start = Math.max(0, Math.min(first - overscan, count - 1));
  return { start, end: Math.min(count, Math.max(last + overscan, start + 1)) };
}

/** The left edge of each column (then the right edge of the last: `widths.length + 1` numbers), the first at `origin`. */
export function columnOffsets(widths: readonly number[], origin = 0): number[] {
  const offsets = new Array<number>(widths.length + 1);
  let at = origin;
  for (let i = 0; i < widths.length; i++) {
    offsets[i] = at;
    at += widths[i];
  }
  offsets[widths.length] = at;
  return offsets;
}

/** The first index of `offsets` (ascending) past `value`. */
function firstAbove(offsets: readonly number[], value: number): number {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (offsets[mid] > value) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** The first index of `offsets` (ascending) at or past `value`. */
function firstAtLeast(offsets: readonly number[], value: number): number {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (offsets[mid] >= value) high = mid;
    else low = mid + 1;
  }
  return low;
}

/**
 * The columns (their edges from `columnOffsets`) a viewport `viewport` wide shows when scrolled to `left`, and
 * `margin` more on each side. Never empty while there are columns.
 */
export function columnRange(offsets: readonly number[], left: number, viewport: number, margin: number): Range {
  const count = offsets.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  const from = left - margin;
  const to = left + Math.max(0, viewport) + margin;
  const start = Math.max(0, Math.min(firstAbove(offsets, from) - 1, count - 1));
  return { start, end: Math.min(count, Math.max(firstAtLeast(offsets, to), start + 1)) };
}

/**
 * `total` items in order as stretches drawn and gaps: the ones in `range`, and `extra` (items to keep drawn
 * wherever they are, such as a cell being edited), everything else left out.
 */
export function runs(total: number, range: Range, extra: readonly number[] = []): Run[] {
  const start = Math.min(Math.max(range.start, 0), total);
  const end = Math.min(Math.max(range.end, start), total);
  const kept: Range[] = [{ start, end }];
  for (const index of extra) {
    if (Number.isInteger(index) && index >= 0 && index < total && (index < start || index >= end)) kept.push({ start: index, end: index + 1 });
  }
  kept.sort((a, b) => a.start - b.start);
  const out: Run[] = [];
  const add = (from: number, to: number, skip: boolean): void => {
    if (to <= from) return;
    const last = out[out.length - 1];
    if (last && last.skip === skip && last.to === from) last.to = to;
    else out.push({ from, to, skip });
  };
  let at = 0;
  for (const piece of kept) {
    add(at, piece.start, true);
    add(piece.start, piece.end, false);
    at = Math.max(at, piece.end);
  }
  add(at, total, true);
  return out;
}

/** Whether two ranges are the same one. */
export function sameRange(a: Range, b: Range): boolean {
  return a.start === b.start && a.end === b.end;
}
