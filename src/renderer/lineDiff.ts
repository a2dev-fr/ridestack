// Line by line differences between two texts, for the message editor's Diff
// view and its changed-line marks. Pure.

export interface DiffLine {
  kind: 'same' | 'add' | 'del';
  /** Line number in the old text (same, del), from 1. */
  old?: number;
  /** Line number in the new text (same, add), from 1. */
  now?: number;
  text: string;
}

/** Above this many line pairs left to compare (after the common start and end), no diff. */
const MAX_CELLS = 4_000_000;

/**
 * The lines of `before` and `after`, each kept, removed or added, in order.
 * Null when they are too far apart to compare quickly.
 */
export function diffLines(before: string, after: string): DiffLine[] | null {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  if (n * m > MAX_CELLS) return null;

  // Longest common subsequence of the middle, from the end.
  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] =
        a[start + i] === b[start + j]
          ? lcs[(i + 1) * width + j + 1] + 1
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }

  const out: DiffLine[] = [];
  for (let k = 0; k < start; k++) out.push({ kind: 'same', old: k + 1, now: k + 1, text: a[k] });
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      out.push({ kind: 'same', old: start + i + 1, now: start + j + 1, text: a[start + i] });
      i++;
      j++;
    } else if (i < n && (j === m || lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])) {
      // A changed line reads removed, then added.
      out.push({ kind: 'del', old: start + i + 1, text: a[start + i] });
      i++;
    } else {
      out.push({ kind: 'add', now: start + j + 1, text: b[start + j] });
      j++;
    }
  }
  for (let k = 0; k < a.length - endA; k++) {
    out.push({ kind: 'same', old: endA + k + 1, now: endB + k + 1, text: a[endA + k] });
  }
  return out;
}

/** The new text's lines that were added or changed, by line number (from 1). */
export function changedLines(before: string, after: string): Set<number> | null {
  const diff = diffLines(before, after);
  if (!diff) return null;
  const set = new Set<number>();
  for (const d of diff) if (d.kind === 'add' && d.now !== undefined) set.add(d.now);
  return set;
}

/** How many lines differ: removed plus added, a changed line counting once. */
export function countChanges(diff: DiffLine[]): number {
  let added = 0;
  let removed = 0;
  for (const d of diff) {
    if (d.kind === 'add') added++;
    else if (d.kind === 'del') removed++;
  }
  return Math.max(added, removed);
}

/**
 * `after` with `fill` applied only to the lines it adds to `before` (the lines the user typed),
 * so a message's own text goes out as it came even where it looks like a variable. When the two
 * are too far apart to compare, everything is filled only if `before` held nothing to fill
 * (`isFillable`), else nothing is.
 */
export function fillAddedLines(
  before: string,
  after: string,
  fill: (line: string) => string,
  isFillable: (text: string) => boolean,
): string {
  const diff = diffLines(before, after);
  if (!diff) return isFillable(before) ? after : fill(after);
  return diff
    .filter((l) => l.kind !== 'del')
    .map((l) => (l.kind === 'add' ? fill(l.text) : l.text))
    .join('\n');
}
