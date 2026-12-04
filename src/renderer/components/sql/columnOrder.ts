// Pure helpers for reordering columns in SQL result grids and the Data tab.
// Kept dependency-free so `npm test` can run it directly in Node.

/** Horizontal bounds of a rendered column header in viewport (or row) coordinates. */
export interface ColumnSlot {
  left: number;
  width: number;
  /** The column's place in the order, when the slots are only those drawn (a grid that draws the columns in view). */
  index?: number;
}

/**
 * Insertion boundary (0..column count) for a pointer at `pointerX`:
 * returns the first column whose midpoint is to the right of `pointerX`.
 */
export function dropGap(slots: readonly ColumnSlot[], pointerX: number): number {
  for (let i = 0; i < slots.length; i++) {
    if (pointerX < slots[i].left + slots[i].width / 2) return slots[i].index ?? i;
  }
  const last = slots.length - 1;
  return last < 0 ? 0 : (slots[last].index ?? last) + 1;
}

/** Resulting column index when moving `from` to insertion boundary `gap`. */
export function targetIndexForGap(from: number, gap: number): number {
  if (gap <= from) return Math.max(0, gap);
  if (gap > from + 1) return gap - 1;
  return from;
}

/** Returns a new array with the item at `from` moved to `to`. */
export function moveColumn<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) {
    return [...list];
  }
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Keeps the user's column order across schema refreshes: drops removed columns and appends new ones. */
export function reconcileColumnOrder(current: readonly string[], schemaColumns: readonly string[]): string[] {
  const valid = new Set(schemaColumns);
  const kept = current.filter((c) => valid.has(c));
  const seen = new Set(kept);
  for (const c of schemaColumns) {
    if (!seen.has(c)) {
      kept.push(c);
      seen.add(c);
    }
  }
  return kept;
}

/** True when `current` differs in order from `baseline`. */
export function isOrderChanged<T>(current: readonly T[], baseline: readonly T[]): boolean {
  if (current.length !== baseline.length) return true;
  for (let i = 0; i < current.length; i++) {
    if (current[i] !== baseline[i]) return true;
  }
  return false;
}
