import { useCallback, useMemo, useState } from 'react';
import type { ConnectionsState, ConnectionTab } from './useConnection';
import type { SavedConnectionsState } from './useSavedConnections';
import {
  NO_ENVIRONMENT_STACK,
  START_STACK,
  groupTabs,
  readFolded,
  shownOrder,
  type TabStack,
} from '../tabStacks';

/** The stacks folded, kept between starts (and in settings backups, like the window's sizes). */
const FOLDED_KEY = 'ridestack.tabStacks.folded';

function loadFolded(): Set<string> {
  try {
    return readFolded(JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}

function saveFolded(folded: ReadonlySet<string>): void {
  try {
    localStorage.setItem(FOLDED_KEY, JSON.stringify([...folded]));
  } catch {
    // Not kept: the stacks open unfolded next time.
  }
}

export interface TabStacks {
  /** Whether the row stacks its tabs (`ui.features.tabStacks`). */
  on: boolean;
  /** The stacks, in the row's order; one stack holding every tab, in its own order, when off. */
  stacks: TabStack[];
  /** The tabs the row shows, in its order: what Ctrl Tab, Ctrl 1–9 and the arrows follow. */
  shown: string[];
  folded: ReadonlySet<string>;
  /** A tab's stack (an environment id, START_STACK, NO_ENVIRONMENT_STACK). */
  stackOf: (id: string) => string;
  toggle: (key: string) => void;
  /** Folds every stack (the start pages have none), or unfolds them all when all are folded. */
  toggleAll: () => void;
  /** Whether every stack that can fold is folded. */
  allFolded: boolean;
}

/**
 * Tabs stacked by environment (7A): each tab goes in its connection's environment's stack, never
 * one the user picks, so a tab whose connection changes environment moves to its stack. The tabs
 * keep their own order (`connections.tabs`); the row shows them grouped.
 */
export function useTabStacks(connections: ConnectionsState, saved: SavedConnectionsState, on: boolean): TabStacks {
  const [folded, setFolded] = useState(loadFolded);
  const { tabs, activeId } = connections;

  const stackOfTab = useCallback(
    (tab: ConnectionTab): string => {
      if (!tab.connected && !tab.connecting) return START_STACK;
      const env = saved.connections.find((c) => c.id === tab.attemptId)?.environment;
      return env && saved.environments.some((e) => e.id === env) ? env : NO_ENVIRONMENT_STACK;
    },
    [saved.connections, saved.environments],
  );

  const stacks = useMemo<TabStack[]>(() => {
    if (!on) return [{ key: START_STACK, ids: tabs.map((t) => t.id) }];
    return groupTabs(
      tabs.map((t) => ({ id: t.id, stack: stackOfTab(t) })),
      saved.environments.map((e) => e.id),
    );
  }, [on, tabs, stackOfTab, saved.environments]);

  // A stack of one tab isn't a stack yet: no label, so nothing to unfold it by, and never folded.
  const shownFolded = useMemo(() => {
    if (!on) return new Set<string>();
    const lone = new Set(stacks.filter((s) => s.ids.length < 2).map((s) => s.key));
    return new Set([...folded].filter((k) => !lone.has(k)));
  }, [on, folded, stacks]);
  const shown = useMemo(() => shownOrder(stacks, shownFolded, activeId), [stacks, shownFolded, activeId]);

  const stackOf = useCallback(
    (id: string): string => stacks.find((s) => s.ids.includes(id))?.key ?? START_STACK,
    [stacks],
  );

  const update = useCallback((change: (prev: Set<string>) => Set<string>) => {
    setFolded((prev) => {
      const next = change(new Set(prev));
      saveFolded(next);
      return next;
    });
  }, []);

  const toggle = useCallback(
    (key: string) =>
      update((s) => {
        if (key === START_STACK) return s;
        if (s.has(key)) s.delete(key);
        else s.add(key);
        return s;
      }),
    [update],
  );

  const foldable = useMemo(
    () => stacks.filter((s) => s.key !== START_STACK && s.ids.length > 1).map((s) => s.key),
    [stacks],
  );
  const allFolded = on && foldable.length > 0 && foldable.every((k) => shownFolded.has(k));
  const toggleAll = useCallback(
    () =>
      update((s) => {
        for (const k of foldable) {
          if (allFolded) s.delete(k);
          else s.add(k);
        }
        return s;
      }),
    [update, foldable, allFolded],
  );

  return { on, stacks, shown, folded: shownFolded, stackOf, toggle, toggleAll, allFolded };
}
