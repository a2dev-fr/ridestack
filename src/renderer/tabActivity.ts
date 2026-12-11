// What runs in a tab that the row of tabs shows on a folded stack's label (7A): its live tails.
// Kept outside React state, as whereRegistry.ts is: a message list turning Live on or off
// renders only the row, never the window.
import { useContext, useEffect, useSyncExternalStore } from 'react';
import { WhereTabContext } from './whereRegistry';

/** tab id → the lists of that tab whose live tail is on. */
const live = new Map<string, Set<string>>();
const listeners = new Set<() => void>();
let snapshot: ReadonlySet<string> = new Set();

function changed(): void {
  snapshot = new Set([...live.entries()].filter(([, lists]) => lists.size > 0).map(([tab]) => tab));
  for (const l of listeners) l();
}

/** A list of a tab turns its live tail on or off. */
export function reportLive(tabId: string, source: string, on: boolean): void {
  const lists = live.get(tabId) ?? new Set<string>();
  if (on === lists.has(source)) return;
  if (on) lists.add(source);
  else lists.delete(source);
  if (lists.size) live.set(tabId, lists);
  else live.delete(tabId);
  changed();
}

/** The tabs with a live tail on. */
export function useLiveTabs(): ReadonlySet<string> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}

/** Reports a list's live tail for the tab it is in (WhereTabContext), until it unmounts. */
export function useReportLive(source: string, on: boolean): void {
  const tabId = useContext(WhereTabContext);
  useEffect(() => {
    if (!tabId) return;
    reportLive(tabId, source, on);
    return () => reportLive(tabId, source, false);
  }, [tabId, source, on]);
}
