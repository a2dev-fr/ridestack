// Moving a connection tab along the row of tabs: where a dragged tab lands and how the
// others make room. Pure, so `npm test` runs it as it is (tests/tabDrag.test.mjs).

/** A tab's place in the strip, in the strip's own coordinates (its scroll included). */
export interface TabSlot {
  left: number;
  width: number;
}

/** The part of a scrolling row that is shown, in the row's coordinates. */
export interface RowView {
  start: number;
  end: number;
}

const center = (s: TabSlot): number => s.left + s.width / 2;

/**
 * How far the dragged tab may go: from the first tab's place to the last one's, never
 * out of the row; given the part of the row shown, never out of it either (the row
 * scrolls under the tab instead).
 */
export function clampOffset(slots: readonly TabSlot[], from: number, dx: number, view?: RowView): number {
  const s = slots[from];
  const first = slots[0];
  const last = slots[slots.length - 1];
  let min = first.left - s.left;
  let max = last.left + last.width - (s.left + s.width);
  if (view) {
    min = Math.max(min, view.start - s.left);
    max = Math.min(max, view.end - (s.left + s.width));
  }
  // A view narrower than the tab: it keeps to the row.
  if (min > max) return Math.min(last.left + last.width - (s.left + s.width), Math.max(first.left - s.left, dx));
  return Math.min(max, Math.max(min, dx));
}

/**
 * Where the tab at `from`, moved by `dx`, lands: it passes a neighbour once its
 * leading edge crosses that neighbour's middle.
 */
export function dropIndex(slots: readonly TabSlot[], from: number, dx: number): number {
  const s = slots[from];
  let to = from;
  if (dx > 0) {
    const edge = s.left + s.width + dx;
    for (let i = from + 1; i < slots.length && edge > center(slots[i]); i++) to = i;
  } else if (dx < 0) {
    const edge = s.left + dx;
    for (let i = from - 1; i >= 0 && edge < center(slots[i]); i--) to = i;
  }
  return to;
}

/** How far the tab at `index` slides aside while the one at `from` is dragged to `to`. */
export function shiftOf(index: number, from: number, to: number, width: number): number {
  if (from < to && index > from && index <= to) return -width;
  if (to < from && index >= to && index < from) return width;
  return 0;
}

/** The list with the item at `from` moved to `to`. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Where a stack of tabs is along the row (its label included), in the row's coordinates. */
export interface StackSpan {
  key: string;
  left: number;
  right: number;
}

/** Where a tab dragged among stacks lands: a place within its own stack, or refused over another. */
export interface StackDrop {
  /** Its place in the row once dropped; `from` while it is over another stack. */
  to: number;
  /** The other stack it is over, which refuses it; null within its own (or between stacks). */
  over: string | null;
}

/**
 * Tabs stacked by environment (7A): the dragged tab follows the pointer along the whole row
 * (`dx` already clamped to it), but only lands within its own stack, the tabs from `own.start` to
 * `own.end` (excluded) of `slots`. While its middle is over another stack's span it is refused
 * there and the others don't make room.
 */
export function stackDrop(
  slots: readonly TabSlot[],
  from: number,
  dx: number,
  own: { key: string; start: number; end: number },
  spans: readonly StackSpan[],
): StackDrop {
  const s = slots[from];
  const middle = s.left + s.width / 2 + dx;
  const over = spans.find((sp) => sp.key !== own.key && middle >= sp.left && middle < sp.right);
  if (over) return { to: from, over: over.key };
  const mine = slots.slice(own.start, own.end);
  const at = from - own.start;
  return { to: own.start + dropIndex(mine, at, clampOffset(mine, at, dx)), over: null };
}

// --- Along either axis: the row (x) or the vertical rail (y, 8A) --------------------------------

/** The row of tabs runs along x; the rail on the left (8A) along y. */
export type Axis = 'x' | 'y';

/** A box on screen (a DOMRect's edges). */
export interface ScreenBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * A tab's slot along `axis`, in the strip's own coordinates: `base` is where the strip's content
 * starts on screen along that axis (its edge minus its scroll). The rest of the arithmetic
 * (clampOffset, dropIndex, stackDrop…) then reads `left` and `width` as the start and the length
 * along either axis.
 */
export function slotAlong(box: ScreenBox, base: number, axis: Axis): TabSlot {
  return axis === 'x' ? { left: box.left - base, width: box.width } : { left: box.top - base, width: box.height };
}

/** A stack's span along `axis` (its label included), in the strip's coordinates. */
export function spanAlong(key: string, box: ScreenBox, base: number, axis: Axis): StackSpan {
  const s = slotAlong(box, base, axis);
  return { key, left: s.left, right: s.left + s.width };
}

/**
 * How fast the strip scrolls under a dragged tab, from -1 to 1: within `zone` of its start
 * (`start` to `end` on screen) or past it, the closer to the end, the faster; 0 elsewhere.
 */
export function edgeSpeed(pointer: number, start: number, end: number, zone: number): number {
  if (pointer < start + zone) return -Math.min(1, (start + zone - pointer) / zone);
  if (pointer > end - zone) return Math.min(1, (pointer - (end - zone)) / zone);
  return 0;
}

/**
 * Where the strip scrolls to show a tab from `start` to `end` (its coordinates), with `margin`
 * kept clear at either end (the fade): the scroll it has when the tab already shows.
 */
export function scrollToShow(start: number, end: number, scroll: number, client: number, margin: number): number {
  const from = start - margin;
  const to = end + margin;
  if (from < scroll) return Math.max(0, from);
  if (to > scroll + client) return Math.max(0, to - client);
  return scroll;
}
