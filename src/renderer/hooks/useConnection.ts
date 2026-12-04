import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOptionalLogger } from './useLogger';
import { useErrors } from './useErrors';
import { track } from '../telemetry';
import type { BrokerInfo, BrokerKind, ConnectionSecret, ConnectResult, SavedConnection } from '../../shared/types';
import { endpointName, summarizeSecret } from '../../shared/connections';
import { newSessionId } from './sessionApi';
import { electronAPI } from '../electronApi';
import { moveItem } from '../tabDrag';
import { resolveConnectionTabName } from '../tabRename';

/** The connection of one tab, as the tab's views see it. */
export interface ConnectionState {
  connected: boolean;
  connecting: boolean;
  error: string | null;
  namespace: string | null;
  /** The connected broker: its kind, sidebar sections and capabilities. */
  info: BrokerInfo | null;
  /** Kind of broker of the current or last attempt (shown on the tab while connecting). */
  broker: BrokerKind | null;
  /** Custom title set on this tab (inline rename), if any. */
  customName?: string;
  /** When the current connection opened (ms), for the tab's card. */
  connectedAt: number | null;
  epoch: number;
  /**
   * Saved connection of the current or last attempt (the one connected, when
   * connected); null for a connection used once.
   */
  attemptId: string | null;
  /** Connects with a saved connection (by id: its secret stays in main). */
  connect: (saved: SavedConnection) => Promise<void>;
  /** Connects once, without saving (e.g. a pasted connection string). */
  connectOnce: (secret: ConnectionSecret) => Promise<void>;
  /** Connects once with a GraphQL API's draft (the gate's Open without saving): its secret stays in main. */
  connectDraft: (draftId: string, name: string) => Promise<void>;
  disconnect: () => Promise<void>;
}

/**
 * One connection tab: its own session in main (`id`), so tabs list, stream
 * and purge independently. A tab that isn't connected shows the start page.
 */
export interface ConnectionTab extends ConnectionState {
  /** The tab's session id in main, fixed for the tab's lifetime. */
  id: string;
}

export interface ConnectionsState {
  /** The tabs in the order the title bar shows them. */
  tabs: ConnectionTab[];
  /**
   * The same tabs in the order they were opened: the window renders their views in
   * this order, so moving a tab never moves its view in the page (which would lose
   * its scroll positions).
   */
  workspaces: ConnectionTab[];
  activeId: string;
  active: ConnectionTab;
  activate: (id: string) => void;
  /** Opens a tab on the start page and shows it. */
  newTab: () => void;
  /**
   * Opens a saved connection: in the active tab while it shows the start page,
   * otherwise in a new tab. A connection already open is shown instead.
   */
  open: (saved: SavedConnection) => void;
  /**
   * Starts a new local broker, fills it and connects it: in the active tab
   * while it shows the start page, otherwise in a new tab.
   */
  setUpLocal: (saved: SavedConnection) => void;
  /** Opens a saved connection in a new tab (or shows the tab it is open in). */
  openInNewTab: (saved: SavedConnection) => void;
  /** Opens a saved connection in a new tab of its own, even while another tab has it open (a tab's Duplicate). */
  duplicate: (saved: SavedConnection) => void;
  /**
   * Connects once, without saving (a connection string pasted in the command bar's box): in the
   * active tab while it shows the start page, otherwise in a new tab.
   */
  openOnce: (secret: ConnectionSecret) => void;
  /** Connects again the tabs open on a saved connection (a local broker moved to another port). */
  reconnect: (savedId: string) => void;
  /** Disconnects and closes a tab; closing the last one leaves a start page. */
  close: (id: string) => void;
  /** Moves a tab to another place in the title bar (`to`: its index once moved). */
  move: (id: string, to: number) => void;
  /** Renames a tab for this session (empty/whitespace ignored). */
  rename: (id: string, name: string) => void;
}

interface TabData {
  id: string;
  /** When the tab was opened, in the order of the window: where its view stays in the page. */
  opened: number;
  connected: boolean;
  connecting: boolean;
  error: string | null;
  namespace: string | null;
  info: BrokerInfo | null;
  broker: BrokerKind | null;
  customName?: string;
  connectedAt: number | null;
  epoch: number;
  attemptId: string | null;
}

let openedCount = 0;

/** How a Service Bus connection signs in, for the statistics: a key (sas) or Entra ID; nothing for the other brokers. */
function authOf(broker: BrokerKind, entra: boolean): { auth?: 'sas' | 'entra' } {
  return broker === 'servicebus' ? { auth: entra ? 'entra' : 'sas' } : {};
}

function emptyTab(): TabData {
  return {
    id: newSessionId(),
    opened: openedCount++,
    connected: false,
    connecting: false,
    error: null,
    namespace: null,
    info: null,
    broker: null,
    connectedAt: null,
    epoch: 0,
    attemptId: null,
  };
}

/**
 * What a tab is called: its custom title if renamed, else its saved connection's name,
 * else what the broker reached is called ("contoso", a host…).
 */
export function tabName(tab: ConnectionState, saved: SavedConnection | undefined): string {
  return resolveConnectionTabName(tab, saved?.label);
}

/** Whether a tab can close: a connected last tab closes too, back to the start page; a lone start page stays. */
export function tabClosable(connections: Pick<ConnectionsState, 'tabs'>, tab: ConnectionState): boolean {
  return connections.tabs.length > 1 || tab.connected || tab.connecting;
}

/**
 * What a saved connection is called while connecting ("contoso", a host…). A local
 * broker goes by its name: its port can change between the click and the connection.
 */
function nameOf(saved: SavedConnection): string {
  return saved.endpoint && !saved.local ? endpointName(saved.broker, saved.endpoint) : saved.label;
}

const isIdle = (t: TabData): boolean => !t.connected && !t.connecting;

export function useConnections(): ConnectionsState {
  const [first] = useState(emptyTab);
  const [tabs, setTabs] = useState<TabData[]>(() => [first]);
  const [activeId, setActiveId] = useState(first.id);
  const tabsRef = useRef(tabs);
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);
  const { log } = useOptionalLogger();
  const { report } = useErrors();

  const patch = useCallback((id: string, change: (t: TabData) => Partial<TabData>): void => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...change(t) } : t)));
  }, []);

  const run = useCallback(
    async (
      id: string,
      savedId: string | null,
      ns: string,
      broker: BrokerKind,
      call: () => Promise<ConnectResult>,
      /** Signs in with Entra ID rather than a key (statistics: auth). */
      entra = false,
    ) => {
      patch(id, () => ({ connecting: true, attemptId: savedId, broker, error: null }));
      log({ level: 'info', source: 'connection', message: `Connecting to ${ns}…` });
      try {
        const result = await call();
        if (!tabsRef.current.some((t) => t.id === id)) {
          // The tab was closed meanwhile: don't leave its connection open.
          if (result.ok) void electronAPI.disconnect(id);
          return;
        }
        if (result.ok) {
          patch(id, (t) => ({
            connected: true,
            namespace: result.namespace ?? ns,
            info: result.info,
            connectedAt: Date.now(),
            epoch: t.epoch + 1,
          }));
          log({ level: 'success', source: 'connection', message: `Connected to ${ns}` });
          track('connected', { broker, ...authOf(broker, entra) });
        } else {
          // No reason attached: error texts can contain the namespace name.
          track('connect_failed', { broker, ...authOf(broker, entra) });
          // Main has already closed the tab's previous client: bump epoch so
          // its views flush any stale entities and selection.
          patch(id, (t) => ({
            error: result.error,
            connected: false,
            namespace: null,
            info: null,
            epoch: t.epoch + 1,
          }));
          report(result.failure ?? result.error, { source: 'connection', message: `Failed to connect to ${ns}` });
        }
      } finally {
        patch(id, () => ({ connecting: false }));
      }
    },
    [log, report, patch],
  );

  const closeTab = useCallback(
    (id: string): void => {
      const tab = tabsRef.current.find((t) => t.id === id);
      if (!tab) return;
      if (!isIdle(tab)) {
        void electronAPI.disconnect(id);
        log({ level: 'info', source: 'connection', message: `Disconnected from ${tab.namespace ?? 'the namespace'}` });
      }
      const fresh = emptyTab();
      setTabs((prev) => {
        const rest = prev.filter((t) => t.id !== id);
        return rest.length > 0 ? rest : [fresh];
      });
      setActiveId((current) => {
        if (current !== id) return current;
        const prev = tabsRef.current;
        const index = prev.findIndex((t) => t.id === id);
        const rest = prev.filter((t) => t.id !== id);
        return rest.length > 0 ? rest[Math.max(0, index - 1)].id : fresh.id;
      });
    },
    [log],
  );

  /**
   * Shows the tab a connection is already open in. A local broker stopped meanwhile
   * starts (nothing happens if it runs), and its tab connects again once it runs.
   */
  const showOpen = useCallback(
    (tabId: string, saved: SavedConnection): void => {
      setActiveId(tabId);
      if (!saved.local) return;
      electronAPI.startLocalBroker(saved.id).catch((e: unknown) =>
        report(e, { source: 'local', message: `${saved.label}: start failed`, toast: { title: `Couldn’t start ${saved.label}` } }),
      );
    },
    [report],
  );

  const connectSaved = useCallback(
    async (id: string, saved: SavedConnection): Promise<void> => {
      // Already open in another tab: show it rather than opening it twice.
      const other = tabsRef.current.find(
        (t) => t.id !== id && t.attemptId === saved.id && !isIdle(t),
      );
      if (other) {
        showOpen(other.id, saved);
        const self = tabsRef.current.find((t) => t.id === id);
        if (self && isIdle(self)) closeTab(id);
        return;
      }
      await run(id, saved.id, nameOf(saved), saved.broker, () => electronAPI.connectSaved(saved.id, id), !!saved.account);
    },
    [run, closeTab, showOpen],
  );

  const connectOnce = useCallback(
    (id: string, secret: ConnectionSecret) =>
      run(
        id,
        null,
        summarizeSecret(secret)?.name ?? 'the broker',
        secret.broker,
        () => electronAPI.connectOnce(secret, id),
        secret.broker === 'servicebus' && secret.auth === 'entra',
      ),
    [run],
  );

  const connectDraft = useCallback(
    (id: string, draftId: string, name: string) => run(id, null, name, 'graphql', () => electronAPI.gqlConnectDraft(draftId, id), false),
    [run],
  );

  const disconnect = useCallback(
    async (id: string): Promise<void> => {
      await electronAPI.disconnect(id);
      patch(id, () => ({ connected: false, namespace: null, info: null, customName: undefined }));
      log({ level: 'info', source: 'connection', message: 'Disconnected' });
    },
    [log, patch],
  );

  const newTab = useCallback((): void => {
    const tab = emptyTab();
    setTabs((prev) => [...prev, tab]);
    setActiveId(tab.id);
  }, []);

  const open = useCallback(
    (saved: SavedConnection): void => {
      const active = tabsRef.current.find((t) => t.id === activeId);
      if (active && isIdle(active)) {
        void connectSaved(active.id, saved);
        return;
      }
      const other = tabsRef.current.find((t) => t.attemptId === saved.id && !isIdle(t));
      if (other) {
        showOpen(other.id, saved);
        return;
      }
      const tab = emptyTab();
      setTabs((prev) => [...prev, tab]);
      setActiveId(tab.id);
      void run(tab.id, saved.id, nameOf(saved), saved.broker, () => electronAPI.connectSaved(saved.id, tab.id), !!saved.account);
    },
    [activeId, connectSaved, run, showOpen],
  );

  const openInNewTab = useCallback(
    (saved: SavedConnection): void => {
      const other = tabsRef.current.find((t) => t.attemptId === saved.id && !isIdle(t));
      if (other) {
        showOpen(other.id, saved);
        return;
      }
      const tab = emptyTab();
      setTabs((prev) => [...prev, tab]);
      setActiveId(tab.id);
      void run(tab.id, saved.id, nameOf(saved), saved.broker, () => electronAPI.connectSaved(saved.id, tab.id), !!saved.account);
    },
    [run, showOpen],
  );

  const duplicate = useCallback(
    (saved: SavedConnection): void => {
      const tab = emptyTab();
      setTabs((prev) => [...prev, tab]);
      setActiveId(tab.id);
      void run(tab.id, saved.id, nameOf(saved), saved.broker, () => electronAPI.connectSaved(saved.id, tab.id), !!saved.account);
    },
    [run],
  );

  const openOnce = useCallback(
    (secret: ConnectionSecret): void => {
      const active = tabsRef.current.find((t) => t.id === activeId);
      let tabId = active && isIdle(active) ? active.id : null;
      if (!tabId) {
        const tab = emptyTab();
        setTabs((prev) => [...prev, tab]);
        setActiveId(tab.id);
        tabId = tab.id;
      }
      void connectOnce(tabId, secret);
    },
    [activeId, connectOnce],
  );

  const setUpLocal = useCallback(
    (saved: SavedConnection): void => {
      const active = tabsRef.current.find((t) => t.id === activeId);
      let tabId = active && isIdle(active) ? active.id : null;
      if (!tabId) {
        const tab = emptyTab();
        setTabs((prev) => [...prev, tab]);
        setActiveId(tab.id);
        tabId = tab.id;
      }
      const id = tabId;
      void run(id, saved.id, saved.label, 'servicebus', () => electronAPI.setUpLocalBroker(saved.id, id));
    },
    [activeId, run],
  );

  const reconnect = useCallback(
    (savedId: string): void => {
      for (const t of tabsRef.current) {
        // A tab already connecting (asked twice for one restart) is left to finish.
        if (t.attemptId !== savedId || !t.connected || t.connecting) continue;
        void run(t.id, savedId, t.namespace ?? 'the local broker', t.broker ?? 'servicebus', () =>
          electronAPI.connectSaved(savedId, t.id),
        );
      }
    },
    [run],
  );

  const move = useCallback((id: string, to: number): void => {
    setTabs((prev) => {
      const from = prev.findIndex((t) => t.id === id);
      if (from < 0) return prev;
      const index = Math.min(prev.length - 1, Math.max(0, to));
      return index === from ? prev : moveItem(prev, from, index);
    });
  }, []);

  const rename = useCallback(
    (id: string, name: string): void => {
      const trimmed = name.trim();
      if (!trimmed) return;
      patch(id, () => ({ customName: trimmed }));
    },
    [patch],
  );

  const views = useMemo<ConnectionTab[]>(
    () =>
      tabs.map((t) => ({
        ...t,
        connect: (saved: SavedConnection) => connectSaved(t.id, saved),
        connectOnce: (secret: ConnectionSecret) => connectOnce(t.id, secret),
        connectDraft: (draftId: string, name: string) => connectDraft(t.id, draftId, name),
        disconnect: () => disconnect(t.id),
      })),
    [tabs, connectSaved, connectOnce, connectDraft, disconnect],
  );
  const workspaces = useMemo(
    () =>
      views
        .map((view, i) => ({ view, opened: tabs[i].opened }))
        .sort((a, b) => a.opened - b.opened)
        .map((w) => w.view),
    [tabs, views],
  );

  const active = views.find((t) => t.id === activeId) ?? views[0];

  return {
    tabs: views,
    workspaces,
    activeId: active.id,
    active,
    activate: setActiveId,
    newTab,
    open,
    openInNewTab,
    duplicate,
    openOnce,
    setUpLocal,
    reconnect,
    close: closeTab,
    move,
    rename,
  };
}
