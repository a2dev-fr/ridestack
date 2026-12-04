// Tabs stacked by environment (design canvas « Barre de commande et onglets par environnement »,
// 7A): which stack each tab is in, the order the row shows them in, the tabs a folded stack still
// shows, and where a tab moved within its stack goes in the tabs' own order. Pure, so `npm test`
// runs it as it is (tests/tabStacks.test.mjs), and along no axis: the row (lot 2) and the
// vertical rail (lot 3) lay out the same stacks.

/** The tabs on the start page: at the head of the row, outside the stacks, with no label. */
export const START_STACK = '';
/** Connections used once, or saved without an environment (or with one since deleted): last. */
export const NO_ENVIRONMENT_STACK = 'none';

export interface StackedTab {
  id: string;
  /** Its stack: an environment id, NO_ENVIRONMENT_STACK, or START_STACK for a start page. */
  stack: string;
}

export interface TabStack {
  key: string;
  /** Its tabs, in the tabs' own order. */
  ids: string[];
}

/**
 * The stacks of the tabs open: the start pages first, then one stack per environment in the order
 * of Settings › Environments (`environments`), then the tabs with no environment. Within a stack,
 * tabs keep their own order. An environment not in the list is a stack of its own, before the last.
 */
export function groupTabs(tabs: readonly StackedTab[], environments: readonly string[]): TabStack[] {
  const byKey = new Map<string, string[]>();
  for (const t of tabs) {
    const list = byKey.get(t.stack);
    if (list) list.push(t.id);
    else byKey.set(t.stack, [t.id]);
  }
  const rank = (key: string): number => {
    if (key === START_STACK) return -1;
    if (key === NO_ENVIRONMENT_STACK) return Number.MAX_SAFE_INTEGER;
    const i = environments.indexOf(key);
    return i >= 0 ? i : environments.length;
  };
  // Map keeps first appearance: a stable sort leaves unknown environments in that order.
  return [...byKey.entries()]
    .map(([key, ids]) => ({ key, ids }))
    .sort((a, b) => rank(a.key) - rank(b.key));
}

/** Whether a stack is folded: never the start pages' (they have no label to unfold them by). */
export function isFolded(stack: TabStack, folded: ReadonlySet<string>): boolean {
  return stack.key !== START_STACK && folded.has(stack.key);
}

/**
 * The tabs a stack shows: all of them, or, folded, only the tab shown when it is one of them
 * (the tab shown never disappears).
 */
export function visibleTabs(stack: TabStack, folded: ReadonlySet<string>, activeId: string): string[] {
  if (!isFolded(stack, folded)) return stack.ids;
  return stack.ids.includes(activeId) ? [activeId] : [];
}

/** The tabs the row shows, in its order: what Ctrl Tab and Ctrl 1–9 follow. */
export function shownOrder(stacks: readonly TabStack[], folded: ReadonlySet<string>, activeId: string): string[] {
  return stacks.flatMap((s) => visibleTabs(s, folded, activeId));
}

/** The tabs hidden in a folded stack (the tab shown is never hidden). */
export function hiddenTabs(stack: TabStack, folded: ReadonlySet<string>, activeId: string): string[] {
  if (!isFolded(stack, folded)) return [];
  return stack.ids.filter((id) => id !== activeId);
}

/**
 * Where a tab moved to place `to` of the row shown goes in the tabs' own order (`all`, which
 * `connections.move` takes): the place of the tab it lands on. Moving it there keeps the order of
 * every other tab, hidden ones included.
 */
export function moveIndex(all: readonly string[], shown: readonly string[], id: string, to: number): number {
  const from = all.indexOf(id);
  const target = shown[Math.min(shown.length - 1, Math.max(0, to))];
  const index = target === undefined ? -1 : all.indexOf(target);
  return index < 0 ? from : index;
}

/** Folded stacks kept between starts: the environments' keys, read from what was saved. */
export function readFolded(saved: unknown): Set<string> {
  if (!Array.isArray(saved)) return new Set();
  return new Set(saved.filter((k): k is string => typeof k === 'string' && k !== START_STACK));
}
