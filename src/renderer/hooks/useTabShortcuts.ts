import { useCallback, useEffect, useRef, useState } from 'react';
import { tabClosable, tabName, type ConnectionsState } from './useConnection';
import type { SavedConnectionsState } from './useSavedConnections';
import { useNotify } from './useNotify';
import { requestEntity } from '../whereRegistry';

/** Tabs remembered for Reopen closed tab (Ctrl Shift T). */
const CLOSED_KEPT = 10;

interface ClosedTab {
  savedId: string;
  label: string;
}

export interface ClosedTabs {
  /** Closes a tab; a connected one is remembered, and a toast offers to reopen it. */
  close: (id: string) => void;
  /** Closes several tabs (Close the other tabs, Close the tabs to the right): one toast for them all. */
  closeMany: (ids: readonly string[]) => void;
  /** Reopens the tab closed last, on the entity it showed when it can; undefined when none is left. */
  reopen?: () => void;
}

/**
 * The tabs closed this session (10A): a connected tab on a saved connection, closed by its cross,
 * Ctrl W, Delete or Disconnect, says so in a toast with Reopen, and Ctrl Shift T opens it again on
 * the entity it showed (the one its saved connection remembers).
 */
export function useClosedTabs(connections: ConnectionsState, saved: SavedConnectionsState): ClosedTabs {
  const notify = useNotify();
  const [closed, setClosed] = useState<ClosedTab[]>([]);
  const latest = useRef({ connections, saved });
  useEffect(() => {
    latest.current = { connections, saved };
  });

  const reopenOne = useCallback((entry: ClosedTab): void => {
    setClosed((list) => list.filter((c) => c !== entry));
    const { connections: tabs, saved: list } = latest.current;
    const c = list.connections.find((x) => x.id === entry.savedId);
    if (!c) return;
    const already = tabs.tabs.some((t) => t.attemptId === c.id && (t.connected || t.connecting));
    if (!already && c.lastEntity) requestEntity(c.id, c.lastEntity);
    tabs.open(c);
  }, []);

  const close = useCallback(
    (id: string): void => {
      const { connections: tabs, saved: list } = latest.current;
      const tab = tabs.tabs.find((t) => t.id === id);
      if (!tab) return;
      tabs.close(id);
      if (!tab.connected || !tab.attemptId) return;
      const s = list.connections.find((c) => c.id === tab.attemptId);
      if (!s) return;
      const entry: ClosedTab = { savedId: s.id, label: tabName(tab, s) };
      setClosed((prev) => [entry, ...prev.filter((c) => c.savedId !== s.id)].slice(0, CLOSED_KEPT));
      notify.done(`${entry.label} closed`, undefined, [{ label: 'Reopen (Ctrl Shift T)', onClick: () => reopenOne(entry) }]);
    },
    [notify, reopenOne],
  );

  const closeMany = useCallback(
    (ids: readonly string[]): void => {
      const { connections: tabs, saved: list } = latest.current;
      const entries: ClosedTab[] = [];
      for (const id of ids) {
        const tab = tabs.tabs.find((t) => t.id === id);
        if (!tab) continue;
        tabs.close(id);
        const s = tab.connected && tab.attemptId ? list.connections.find((c) => c.id === tab.attemptId) : undefined;
        if (s) entries.push({ savedId: s.id, label: tabName(tab, s) });
      }
      if (entries.length === 0) return;
      const ids2 = new Set(entries.map((e) => e.savedId));
      setClosed((prev) => [...entries, ...prev.filter((c) => !ids2.has(c.savedId))].slice(0, CLOSED_KEPT));
      const title = entries.length === 1 ? `${entries[0].label} closed` : `${entries.length} tabs closed`;
      notify.done(title, undefined, [
        { label: entries.length === 1 ? 'Reopen' : 'Reopen them', onClick: () => entries.forEach((e) => reopenOne(e)) },
      ]);
    },
    [notify, reopenOne],
  );

  const last = closed[0];
  const reopen = useCallback(() => {
    if (last) reopenOne(last);
  }, [last, reopenOne]);
  return { close, closeMany, reopen: last ? reopen : undefined };
}

const modalOpen = (): boolean => !!document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]');

interface ShortcutOptions {
  connections: ConnectionsState;
  /** The tabs in the order the row shows them (stacked by environment, a folded stack's hidden ones left out). */
  order: readonly string[];
  closed: ClosedTabs;
  /** Off behind a required update's blocking screen. */
  enabled: boolean;
  /** A page shown in place of the tabs (Settings, a workspace): Ctrl W closes it rather than the tab. */
  pageOpen: boolean;
  onClosePage: () => void;
}

/**
 * The browser's tab shortcuts (10A), in the order the row shows the tabs: Ctrl Tab and
 * Ctrl PageDown the next, Ctrl Shift Tab and Ctrl PageUp the previous, Ctrl 1–8 by place,
 * Ctrl 9 the last, Ctrl W closes, Ctrl Shift T reopens. Ctrl Shift PageUp / PageDown move the tab
 * (useTabStrip). Nothing while a dialog is open.
 */
export function useTabShortcuts({ connections, order, closed, enabled, pageOpen, onClosePage }: ShortcutOptions): void {
  const latest = useRef({ connections, order, closed, pageOpen, onClosePage });
  useEffect(() => {
    latest.current = { connections, order, closed, pageOpen, onClosePage };
  });
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
      if (modalOpen()) return;
      const { connections: c, order: tabs, closed: memory, pageOpen: page, onClosePage: closePage } = latest.current;
      const index = tabs.indexOf(c.activeId);
      const key = e.key.toLowerCase();
      const go = (to: number): void => {
        e.preventDefault();
        const target = tabs[(to + tabs.length) % tabs.length];
        if (target) c.activate(target);
      };
      if (key === 'tab') go(index + (e.shiftKey ? -1 : 1));
      else if (!e.shiftKey && (key === 'pagedown' || key === 'pageup')) go(index + (key === 'pagedown' ? 1 : -1));
      else if (!e.shiftKey && /^[1-8]$/.test(key)) {
        if (Number(key) <= tabs.length) go(Number(key) - 1);
        else e.preventDefault();
      } else if (!e.shiftKey && key === '9') go(tabs.length - 1);
      else if (!e.shiftKey && key === 'w') {
        // Also keeps Electron's own Close Window (Ctrl W) from closing Ridestack.
        e.preventDefault();
        if (page) closePage();
        else if (c.active && tabClosable(c, c.active)) memory.close(c.active.id);
      } else if (e.shiftKey && key === 't') {
        e.preventDefault();
        memory.reopen?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}
