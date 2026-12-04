// The counter's views and their switch (design canvas « Ridestack — Module GraphQL », decisions 1A
// and 18A; lot ① for two views, lot ④ for three). One tablist Ticket · Text · Map, always in that
// order. A click (Alt 1, 2, 3) means "go to", never "hide": a view on screen gets the focus, one
// that isn't comes in place of the one used least recently (never the one you're in). Ctrl E goes
// back to the view before, at the same spot; Shift+click (Alt Shift n) or a tab dropped on an edge
// brings a view beside and you stay where you are; a tab dropped on a view takes its place; Ctrl
// Shift E (Ctrl \, a double-click on a header) shows the current view alone, and the views you had
// again (Esc too). Layout (1A): 1 · 2 · 3 places, two side by side or one over the other, three as
// one big and two stacked, one wide on top or below, or three columns; four presets and the
// user's own, saved by name. A narrow counter folds into the switcher what doesn't fit (two views
// under 1,100 px, one under 760 px): the places are kept, only shown fewer.
// Pure (tests import it directly).

export type ViewId = 'ticket' | 'text' | 'map';

export const VIEW_ORDER: readonly ViewId[] = ['ticket', 'text', 'map'];

/** Two views: side by side, or one over the other. */
export type Arrangement2 = 'cols' | 'rows';
/** Three views: one big and two stacked, one wide on top, one wide below, three columns. */
export type Arrangement3 = 'left' | 'top' | 'bottom' | 'cols3';
export type Arrangement = 'one' | Arrangement2 | Arrangement3;

export const ARRANGEMENTS: Record<1 | 2 | 3, { id: Arrangement; label: string }[]> = {
  1: [{ id: 'one', label: 'One view' }],
  2: [
    { id: 'cols', label: 'Side by side' },
    { id: 'rows', label: 'One over the other' },
  ],
  3: [
    { id: 'left', label: 'One big, two stacked' },
    { id: 'top', label: 'One wide on top' },
    { id: 'bottom', label: 'One wide below' },
    { id: 'cols3', label: 'Three columns' },
  ],
};

export interface ViewState {
  /** The views placed, in screen order (one to three). A narrow counter shows fewer of them. */
  shown: ViewId[];
  /** The one with the focus (always on screen). */
  current: ViewId;
  /** Every view, most recently used first. */
  mru: ViewId[];
  arr2: Arrangement2;
  arr3: Arrangement3;
  /** The first place's share of the stage (the space between the views, dragged). */
  split: number;
  /** The views before "alone", to show again. */
  restore?: ViewId[];
}

/** What a counter of this width shows at most. */
export function capOf(width: number): 1 | 2 | 3 {
  return width < 760 ? 1 : width < 1100 ? 2 : 3;
}

export function initialViews(): ViewState {
  return { shown: ['ticket', 'text'], current: 'text', mru: ['text', 'ticket', 'map'], arr2: 'cols', arr3: 'left', split: 0.5 };
}

const byOrder = (a: ViewId, b: ViewId): number => VIEW_ORDER.indexOf(a) - VIEW_ORDER.indexOf(b);

function touch(mru: readonly ViewId[], v: ViewId): ViewId[] {
  return [v, ...mru.filter((x) => x !== v)];
}

/** Of these views, the one used least recently, never `keep`. */
export function leastRecent(list: readonly ViewId[], mru: readonly ViewId[], keep?: ViewId): ViewId | undefined {
  return [...list].filter((v) => v !== keep).sort((a, b) => mru.indexOf(b) - mru.indexOf(a))[0];
}

export interface Layout {
  /** On screen, in their places' order. */
  vis: ViewId[];
  arr: Arrangement;
  /** Placed views the width leaves in the switcher. */
  folded: ViewId[];
  cap: number;
}

/** The views on screen at this width: the current one, then those used last, in their places' order. */
export function layoutOf(s: ViewState, cap = 3): Layout {
  const n = Math.max(1, Math.min(cap, s.shown.length));
  const keep: ViewId[] = [s.current];
  for (const v of [...s.mru, ...s.shown]) if (keep.length < n && !keep.includes(v) && s.shown.includes(v)) keep.push(v);
  const vis = s.shown.filter((v) => keep.includes(v));
  if (!vis.includes(s.current)) vis.unshift(s.current);
  const nz = vis.length;
  // Three placed, two on screen: the two keep the direction the three had.
  const arr: Arrangement = nz === 1 ? 'one' : nz === 3 ? s.arr3 : s.shown.length === 3 ? (s.arr3 === 'top' || s.arr3 === 'bottom' ? 'rows' : 'cols') : s.arr2;
  return { vis, arr, folded: s.shown.filter((v) => !vis.includes(v)), cap };
}

/** Go to a view: focused where it is, else in place of the one used least recently but the current. */
export function goTo(s: ViewState, v: ViewId, cap = 3): ViewState {
  const L = layoutOf(s, cap);
  if (L.vis.includes(v)) return s.current === v ? s : { ...s, current: v, mru: touch(s.mru, v) };
  // Placed but folded by the width: it comes on screen, the least used one folds instead.
  if (s.shown.includes(v)) return { ...s, current: v, mru: touch(s.mru, v) };
  let shown: ViewId[];
  if (s.shown.length < 2) shown = [v];
  else {
    const out = leastRecent(L.vis, s.mru, s.current) ?? leastRecent(s.shown, s.mru, s.current) ?? s.shown[0];
    shown = s.shown.map((x) => (x === out ? v : x));
  }
  // Alone, the views to come back to stay (Ctrl Shift E shows them again, with this one in them).
  return { ...s, shown, current: v, mru: touch(s.mru, v), restore: s.shown.length < 2 ? s.restore : undefined };
}

/** Where Ctrl E leads: the view used before the current one. */
export function backTarget(s: ViewState, available: readonly ViewId[] = VIEW_ORDER): ViewId | undefined {
  return s.mru.find((v) => v !== s.current && available.includes(v));
}

/** Ctrl E: back to the view before (again: forth). */
export function back(s: ViewState, available: readonly ViewId[] = VIEW_ORDER, cap = 3): ViewState {
  const target = backTarget(s, available);
  return target ? goTo(s, target, cap) : s;
}

/**
 * Shift+click, or a tab dropped on an edge: the view comes beside the current one, which keeps the
 * focus. Without a side, the views stand in the switcher's order; on a side, in columns. Null: the
 * counter has room for one view only.
 */
export function beside(s: ViewState, v: ViewId, cap = 3, side?: 'left' | 'right'): ViewState | null {
  if (cap < 2) return null;
  const L = layoutOf(s, cap);
  let add = v;
  if (L.vis.includes(add)) {
    if (add !== s.current) return goTo(s, add, cap);
    if (L.vis.length > 1) return s;
    // Alone: the view before comes beside it.
    const other = s.mru.find((x) => x !== s.current);
    if (!other) return s;
    add = other;
  }
  let shown = L.vis.filter((x) => x !== add);
  if (shown.length >= cap) {
    const out = leastRecent(shown, s.mru, s.current);
    shown = shown.filter((x) => x !== out);
  }
  if (side === 'left') shown = [add, ...shown];
  else if (side === 'right') shown = [...shown, add];
  else shown = [...shown, add].sort(byOrder);
  const mru = [s.current, add, ...s.mru.filter((x) => x !== s.current && x !== add)];
  const next: ViewState = { ...s, shown, mru, restore: undefined };
  if (side) {
    if (shown.length === 2) next.arr2 = 'cols';
    if (shown.length === 3) next.arr3 = 'cols3';
  }
  return next;
}

/** Ctrl Shift E (Ctrl \, a double-click on a header): this view alone, and the views you had again. */
export function alone(s: ViewState, cap = 3, v?: ViewId): ViewState {
  const L = layoutOf(s, cap);
  const keep = v ?? s.current;
  if (L.vis.length > 1 || !L.vis.includes(keep)) {
    return { ...s, shown: [keep], current: keep, mru: touch(s.mru, keep), restore: L.vis.length > 1 ? L.vis : s.restore };
  }
  if (cap < 2) return s;
  let back = (s.restore ?? []).filter((x) => VIEW_ORDER.includes(x)).slice(0, cap);
  if (back.length > 1 && !back.includes(s.current)) {
    const out = leastRecent(back, s.mru);
    back = back.map((x) => (x === out ? s.current : x));
  }
  if (back.length < 2) {
    const other = s.mru.find((x) => x !== s.current);
    back = other ? [s.current, other].sort(byOrder) : [s.current];
  }
  return { ...s, shown: back, restore: undefined };
}

/** Esc: back to the views you had, when "alone" took them. */
export function canRestore(s: ViewState, cap = 3): boolean {
  return !!s.restore && s.restore.length > 1 && layoutOf(s, cap).vis.length === 1 && cap > 1;
}

/** 1 · 2 · 3: how many views at once (never more than fit). */
export function setPlaces(s: ViewState, n: number, cap = 3): ViewState {
  const L = layoutOf(s, cap);
  if (n > cap || n < 1) return s;
  if (n === 1) return L.vis.length > 1 ? alone(s, cap) : s;
  if (n === L.vis.length && s.shown.length === n) return s;
  let shown = [...L.vis];
  for (const v of [...s.mru, ...VIEW_ORDER]) if (shown.length < n && !shown.includes(v)) shown.push(v);
  while (shown.length > n) {
    const out = leastRecent(shown, s.mru, s.current);
    shown = shown.filter((x) => x !== out);
  }
  if (L.vis.length === 1) shown.sort(byOrder);
  return { ...s, shown, restore: undefined };
}

/** A view dropped on another's place takes it; both on screen, they swap. */
export function placeAt(s: ViewState, x: ViewId, target: ViewId, cap = 3): ViewState {
  const L = layoutOf(s, cap);
  const vis = [...L.vis];
  const j = vis.indexOf(target);
  if (j < 0 || x === target) return s;
  const i = vis.indexOf(x);
  if (i >= 0) {
    vis[i] = target;
    vis[j] = x;
    return { ...s, shown: vis, restore: undefined };
  }
  vis[j] = x;
  return { ...s, shown: vis, current: x, mru: touch(s.mru, x), restore: undefined };
}

/** Back into the switcher: one click away, never lost. Null: it is the only view on screen. */
export function hideView(s: ViewState, v: ViewId, cap = 3): ViewState | null {
  const L = layoutOf(s, cap);
  if (L.vis.length < 2 || !L.vis.includes(v)) return null;
  const shown = L.vis.filter((x) => x !== v);
  const current = s.current !== v ? s.current : (s.mru.find((x) => shown.includes(x)) ?? shown[0]);
  return { ...s, shown, current, mru: touch(s.mru, current), restore: undefined };
}

/** The two (or first two) views on screen change places. */
export function swap(s: ViewState, cap = 3): ViewState {
  const L = layoutOf(s, cap);
  if (L.vis.length < 2) return s;
  return placeAt(s, L.vis[1], L.vis[0], cap);
}

/** F6: the next view on screen (Shift F6: the one before). */
export function nextShown(s: ViewState, cap = 3, d: 1 | -1 = 1): ViewId {
  const vis = layoutOf(s, cap).vis;
  const i = vis.indexOf(s.current);
  return vis[(i + d + vis.length) % vis.length];
}

export function setArrangement(s: ViewState, arr: Arrangement): ViewState {
  if (arr === 'cols' || arr === 'rows') return s.arr2 === arr ? s : { ...s, arr2: arr, split: 0.5 };
  if (arr === 'one') return s;
  return s.arr3 === arr ? s : { ...s, arr3: arr, split: arr === 'cols3' ? 1 / 3 : 0.55 };
}

export function setSplit(s: ViewState, split: number): ViewState {
  const v = Math.min(0.8, Math.max(0.2, split));
  return Math.abs(v - s.split) < 0.001 ? s : { ...s, split: v };
}

// ─── Presets and the user's layouts ───────────────────────────────────────────────────────────

export interface LayoutPreset {
  id: string;
  name: string;
  desc?: string;
  /** One view: the current one, whichever it is. */
  views: ViewId[];
  arr2?: Arrangement2;
  arr3?: Arrangement3;
  split?: number;
  /** The view that gets the focus. */
  at?: ViewId;
  /** The user's own, saved by name. */
  mine?: boolean;
}

export const PRESETS: readonly LayoutPreset[] = [
  { id: 'one', name: 'One at a time', desc: 'One view big, the other two one click away', views: ['ticket'] },
  { id: 'compose', name: 'Compose', desc: 'The ticket and the text, side by side', views: ['ticket', 'text'], arr2: 'cols', at: 'ticket' },
  { id: 'explore', name: 'Explore', desc: 'The map beside the ticket', views: ['map', 'ticket'], arr2: 'cols', at: 'map' },
  { id: 'all', name: 'Everything', desc: 'The map big, the ticket over the text', views: ['map', 'ticket', 'text'], arr3: 'left', at: 'ticket' },
];

/** What makes two layouts the same: the views in their places and how they stand. */
export function signature(views: readonly ViewId[], arr2: Arrangement2 = 'cols', arr3: Arrangement3 = 'left'): string {
  if (views.length < 2) return 'one';
  return `${views.join(',')}|${views.length === 3 ? arr3 : arr2}`;
}

export function currentSignature(s: ViewState, cap = 3): string {
  return signature(layoutOf(s, cap).vis, s.arr2, s.arr3);
}

export function presetSignature(p: LayoutPreset): string {
  return signature(p.views, p.arr2, p.arr3);
}

/** A preset (or a layout of the user's) applied: its views, the focus where it says, else where you are. */
export function applyPreset(s: ViewState, p: LayoutPreset, available: readonly ViewId[] = VIEW_ORDER): ViewState {
  const views = (p.views.length === 1 ? [s.current] : p.views).filter((v) => available.includes(v));
  if (!views.length) return s;
  const at = views.length === 1 ? views[0] : p.at && views.includes(p.at) ? p.at : views.includes(s.current) ? s.current : views[0];
  const mru = [at, ...views.filter((v) => v !== at), ...s.mru.filter((v) => !views.includes(v))];
  return { ...s, shown: [...views], current: at, mru, restore: undefined, ...(p.arr2 ? { arr2: p.arr2 } : {}), ...(p.arr3 ? { arr3: p.arr3 } : {}), split: p.split ?? (views.length === 3 && (p.arr3 ?? s.arr3) === 'cols3' ? 1 / 3 : views.length === 3 ? 0.55 : 0.5) };
}

/** The layout on screen, saved under a name (for every connection). */
export function layoutToSave(s: ViewState, name: string, cap = 3, id = `mine-${Date.now()}`): LayoutPreset {
  const L = layoutOf(s, cap);
  return { id, name: name.trim().slice(0, 60) || 'My layout', views: L.vis, arr2: s.arr2, arr3: s.arr3, split: s.split, at: s.current, mine: true };
}

const isView = (x: unknown): x is ViewId => typeof x === 'string' && (VIEW_ORDER as readonly string[]).includes(x);

/** The user's layouts, checked (they come from localStorage): at most 12. */
export function checkLayouts(value: unknown): LayoutPreset[] {
  if (!Array.isArray(value)) return [];
  const out: LayoutPreset[] = [];
  for (const v of value.slice(0, 12)) {
    if (!v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    const views = Array.isArray(o.views) ? [...new Set(o.views.filter(isView))].slice(0, 3) : [];
    if (!views.length || typeof o.name !== 'string' || !o.name.trim()) continue;
    out.push({
      id: typeof o.id === 'string' ? o.id.slice(0, 80) : `mine-${out.length}`,
      name: o.name.trim().slice(0, 60),
      views,
      ...(o.arr2 === 'cols' || o.arr2 === 'rows' ? { arr2: o.arr2 } : {}),
      ...(['left', 'top', 'bottom', 'cols3'].includes(o.arr3 as string) ? { arr3: o.arr3 as Arrangement3 } : {}),
      ...(typeof o.split === 'number' && o.split >= 0.2 && o.split <= 0.8 ? { split: o.split } : {}),
      ...(isView(o.at) ? { at: o.at } : {}),
      mine: true,
    });
  }
  return out;
}

/** A saved state, checked (it comes from localStorage; lot ①'s `layout` is read too). */
export function restoreViews(value: unknown, available: readonly ViewId[] = VIEW_ORDER): ViewState {
  const base = initialViews();
  if (!value || typeof value !== 'object') return clampViews(base, available);
  const v = value as Partial<ViewState> & { layout?: unknown };
  const shown = Array.isArray(v.shown) ? [...new Set(v.shown.filter(isView))].slice(0, 3) : base.shown;
  const current = isView(v.current) && shown.includes(v.current) ? v.current : (shown[0] ?? base.current);
  const mru = Array.isArray(v.mru) ? [...new Set([...v.mru.filter(isView), ...VIEW_ORDER])] : base.mru;
  const arr2: Arrangement2 = v.arr2 === 'rows' || v.layout === 'stacked' ? 'rows' : 'cols';
  const arr3: Arrangement3 = ['left', 'top', 'bottom', 'cols3'].includes(v.arr3 as string) ? (v.arr3 as Arrangement3) : 'left';
  const split = typeof v.split === 'number' && v.split >= 0.2 && v.split <= 0.8 ? v.split : 0.5;
  return clampViews({ shown: shown.length ? shown : base.shown, current, mru, arr2, arr3, split }, available);
}

/** Without the views a build lacks. */
export function clampViews(s: ViewState, available: readonly ViewId[]): ViewState {
  const shown = s.shown.filter((v) => available.includes(v));
  const keep = shown.length ? shown : [available[0]];
  return { ...s, shown: keep, current: keep.includes(s.current) ? s.current : keep[0], restore: s.restore?.filter((v) => available.includes(v)) };
}

/**
 * Where each view on screen stands in the stage's grid (CSS grid areas over a 2 × 2 grid, or 1 × 3
 * for three columns): the first place is the big one.
 */
export function gridOf(arr: Arrangement, n: number): { columns: number; rows: number; areas: string[] } {
  if (n <= 1 || arr === 'one') return { columns: 1, rows: 1, areas: ['1 / 1 / 2 / 2'] };
  if (n === 2) return arr === 'rows' ? { columns: 1, rows: 2, areas: ['1 / 1 / 2 / 2', '2 / 1 / 3 / 2'] } : { columns: 2, rows: 1, areas: ['1 / 1 / 2 / 2', '1 / 2 / 2 / 3'] };
  switch (arr) {
    case 'top':
      return { columns: 2, rows: 2, areas: ['1 / 1 / 2 / 3', '2 / 1 / 3 / 2', '2 / 2 / 3 / 3'] };
    case 'bottom':
      return { columns: 2, rows: 2, areas: ['2 / 1 / 3 / 3', '1 / 1 / 2 / 2', '1 / 2 / 2 / 3'] };
    case 'cols3':
      return { columns: 3, rows: 1, areas: ['1 / 1 / 2 / 2', '1 / 2 / 2 / 3', '1 / 3 / 2 / 4'] };
    default:
      return { columns: 2, rows: 2, areas: ['1 / 1 / 3 / 2', '1 / 2 / 2 / 3', '2 / 2 / 3 / 3'] };
  }
}

/** A tab dragged over the stage: where it would go (an edge: beside; a view: in its place). */
export function dropTarget(x: number, width: number, onScreen: number, cap: number, dragged: ViewId, vis: readonly ViewId[], over?: ViewId): { kind: 'beside'; side: 'left' | 'right' } | { kind: 'place'; view: ViewId } | null {
  const band = onScreen === 1 ? width * 0.3 : Math.min(110, width * 0.16);
  const canAdd = !vis.includes(dragged) && cap > onScreen;
  if (canAdd && x < band) return { kind: 'beside', side: 'left' };
  if (canAdd && x > width - band) return { kind: 'beside', side: 'right' };
  if (over && over !== dragged) return { kind: 'place', view: over };
  return null;
}
