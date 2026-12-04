import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { makeStyles, tokens } from '@fluentui/react-components';
import { Sidebar, type SidebarMode } from './Sidebar';
import { DetailPanel, type PanelTab } from './DetailPanel';
import { NamespaceOverview } from './NamespaceOverview';
import { GlossaryDialog } from './GlossaryDialog';
import { ConnectionDialog } from './ConnectionDialog';
import { HomePage } from './HomePage';
import { ConnectingView } from './ConnectingView';
import { ConfirmDialog } from './ConfirmDialog';
import type { LocalMenu } from './CommandBar';
import { LocalSetupView } from './local/LocalSetupView';
import { LocalOverviewCard } from './local/LocalOverviewCard';
import { LocalStoppedBar } from './local/LocalStoppedBar';
import { localTotals } from './local/localTotals';
import { useLocalBrokers } from '../hooks/useLocalBrokers';
import { CommandBar } from './CommandBar';
import { Composer } from './composer/Composer';
import { onRequests, takeRequests } from './sql/sqlRequests';
import { draftFromFile, emptyDraft, type ComposerDraft } from './composer/draft';
import { useComposerLibrary } from '../hooks/useComposerLibrary';
import { BulkSendDialog, ImportNamespaceDialog, parseMessageFiles } from './NamespaceDialogs';
import { tabName, type ConnectionTab } from '../hooks/useConnection';
import { sameEntity, sendableGroups, toEntityRef, useBroker, type PurgeState } from '../hooks/useBroker';
import type { StatusOperation } from './StatusBar';
import { BrokerInfoContext } from '../hooks/useBrokerInfo';
import type { SavedConnectionsState } from '../hooks/useSavedConnections';
import { useErrors } from '../hooks/useErrors';
import { useNotify } from '../hooks/useNotify';
import { LoadErrorActionsContext, type LoadErrorActions } from './LoadError';
import { ZoneBoundary } from './ZoneBoundary';
import { hostOf, registerNames } from '../knownNames';
import type { KnownName } from '../../shared/redact';
import { useSaveFile } from '../hooks/useSaveFile';
import { useEntityDialogs } from '../hooks/useEntityDialogs';
import { NamespaceContext } from '../hooks/useNamespace';
import { TabEnvironmentContext } from '../hooks/useTabEnvironment';
import { ResendTargetsContext, useResendTargetsOf } from '../hooks/useResendTargets';
import { SnapshotGateContext, type SnapshotGate } from '../hooks/useSnapshotGate';
import { asksBeforeSnapshot, type AppSettings } from '../hooks/useSettings';
import { allows } from '../../shared/environmentRules';
import type { DetailCommands } from '../commands';
import type { Selection } from '../App';
import {
  PROD_ENVIRONMENT_ID,
  type DateRange,
  type EntityNode,
  type EntityRef,
  type MessageFile,
  type ConfigExport,
  type SavedConnection,
} from '../../shared/types';
import { hasDateRange } from '../../shared/dateRange';
import { configExportProblem } from '../../shared/namespaceExport';
import type { ReceiptTab } from '../receipts';
import { electronAPI } from '../electronApi';
import { useEntra } from '../hooks/useEntra';
import {
  WhereTabContext,
  entityKindLabel,
  forgetTab,
  registerTargets,
  takeRequestedEntity,
  useReportPlace,
  type WhereTarget,
} from '../whereRegistry';
import { FEATURE_ENTRA, FEATURE_GRAPHQL, FEATURE_SQL, FEATURE_STORAGE_EXPLORER } from '../../shared/features';
import type { StorageQueues } from './storage/StorageWorkspace';

// A storage account's tab, in a chunk of its own: loaded when one opens, and not in a build
// without Storage Explorer at all (the import is dropped with its feature).
const StorageWorkspace = FEATURE_STORAGE_EXPLORER ? lazy(() => import('./storage/StorageWorkspace').then((m) => ({ default: m.StorageWorkspace }))) : null;
// A SQL Server or PostgreSQL tab (feature sql), in a chunk of its own too.
const SqlWorkspace = FEATURE_SQL ? lazy(() => import('./sql/SqlWorkspace').then((m) => ({ default: m.SqlWorkspace }))) : null;
// A GraphQL API's tab (feature graphql), in a chunk of its own too.
const GraphqlWorkspace = FEATURE_GRAPHQL ? lazy(() => import('./graphql/GraphqlWorkspace').then((m) => ({ default: m.GraphqlWorkspace }))) : null;

/** What the message editor opens with. */
interface ComposeRequest {
  file?: MessageFile;
  destination?: EntityRef;
  /** A routing key to start with (the Routing tab's). */
  subject?: string;
  /** A body to start with (the quick send bar's). */
  text?: string;
}

const useStyles = makeStyles({
  root: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    flexDirection: 'column',
    // Its own background: an environment's theme (EnvironmentThemeScope) is a provider without a box.
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
  },
  body: {
    flex: 1,
    display: 'flex',
    minHeight: 0,
    overflow: 'hidden',
  },
  resizer: {
    width: '6px',
    cursor: 'col-resize',
    backgroundColor: 'transparent',
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
    transition: `background-color ${tokens.durationFast}, border-color ${tokens.durationFast}`,
    flexShrink: 0,
    ':hover': {
      backgroundColor: tokens.colorBrandBackground,
      borderLeftColor: tokens.colorBrandBackground,
    },
  },
  resizerActive: {
    backgroundColor: tokens.colorBrandBackground,
    borderLeftColor: tokens.colorBrandBackground,
  },
  detail: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
});

/** What App shows for a tab outside it: the status bar, the settings guard. */
export interface WorkspaceStatus {
  purgeState: PurgeState;
  cancelPurge: () => void;
  /** Top-level entities listed, per sidebar section. */
  totals: { kind: string; count: number }[];
  /** Whether the broker has answered since the tab connected: not yet, yes, or its first listing failed. */
  reach: 'pending' | 'ok' | 'failed';
  /** Running operation (outside broker purges), e.g. an active SQL query or migration. */
  operation?: StatusOperation | null;
}

export interface SidebarLayout {
  width: number;
  resizing: boolean;
  startResize: (e: React.MouseEvent) => void;
}

interface Props {
  connection: ConnectionTab;
  /** The tab shown; the others stay mounted so their live tails and purges go on. */
  active: boolean;
  saved: SavedConnectionsState;
  settings: AppSettings;
  sidebar: SidebarLayout;
  onStatus: (id: string, status: WorkspaceStatus | null) => void;
  /** Disconnects and closes this tab. */
  onClose: () => void;
  /** Where opened messages show (a setting, also switched from the message panel). */
  onDockChange: (dock: 'right' | 'bottom') => void;
  /** Saves the settings ("Don't ask again" before a snapshot read). */
  onSaveSettings: (next: AppSettings) => void;
  /** Opens Settings › AI assistants (from the start page). */
  onOpenAiSettings: () => void;
  /** Opens a saved connection in another tab (a local broker card's menu). */
  onOpenInNewTab: (c: SavedConnection) => void;
  /** Saves a local broker's configuration to a file. */
  onExportLocal: (c: SavedConnection) => void;
  /** Turns off a start page element from its own Hide or Not now (the saved settings, not the shown ones). */
  onHideStartItem: (item: 'yourAzure' | 'entraInvite') => void;
  /** Brings this tab to the front (a receipt's Show), leaving the settings if they are open. */
  onActivate: () => void;
}

const NO_COMMANDS: DetailCommands = { list: null, message: null };

/** Something modal is open (dialog, editor): tab shortcuts wait. */
function modalOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]') !== null;
}

/** One connection tab: its entities, selection, filters, commands and dialogs. */
export function ConnectionWorkspace({
  connection,
  active,
  saved,
  settings,
  sidebar,
  onStatus,
  onClose,
  onDockChange,
  onSaveSettings,
  onOpenAiSettings,
  onOpenInNewTab,
  onExportLocal,
  onHideStartItem,
  onActivate,
}: Props) {
  const styles = useStyles();
  const { report } = useErrors();
  const saveFile = useSaveFile();
  // What a receipt says of this tab, read when a purge or bulk action ends (kept current below).
  const receiptTab = useRef<ReceiptTab | null>(null);
  const isSql = connection.connected && (connection.broker === 'sqlserver' || connection.broker === 'postgres');
  const isGraphql = connection.connected && connection.broker === 'graphql';
  // A SQL tab is a page of its own (SqlWorkspace) with the storage tab's status reporting; a GraphQL tab too.
  const isStorage = (connection.connected && connection.broker === 'storage') || isSql || isGraphql;
  // A storage account's queues (decision 2A): the session lists them as Queue Storage does.
  const storageQueues = isStorage && (connection.info?.sections.length ?? 0) > 0;
  // A SQL tab's message tables (lot 6) are its queues the same way: the tab's broker views read them.
  const broker = useBroker(connection.id, connection.connected && (!isStorage || storageQueues), connection.epoch, connection.info, receiptTab);
  const info = connection.connected ? connection.info : null;
  const tabId = connection.id;
  const local = useLocalBrokers();
  // A local broker being set up in this tab (start, fill, connect).
  const [localConfirm, setLocalConfirm] = useState<'empty' | 'recopy' | null>(null);

  const [selection, setSelection] = useState<Selection>(null);
  const [filterText, setFilterText] = useState('');
  const [mode, setMode] = useState<SidebarMode>('all');
  // Enqueued-date filter per entity (keyed by entity id), shared by the
  // Messages and Dead-letter tabs and applied by every purge of that entity.
  const [dateRanges, setDateRanges] = useState<Record<string, DateRange>>({});
  const setDateRange = useCallback((key: string, range: DateRange) => {
    setDateRanges((prev) => {
      const next = { ...prev };
      if (hasDateRange(range)) next[key] = range;
      else delete next[key];
      return next;
    });
  }, []);
  const [commands, setCommands] = useState<DetailCommands>(NO_COMMANDS);
  // The saved connection's dialog, from the broker menu (its label names the tab).
  const [editingConnection, setEditingConnection] = useState(false);
  // "Same idea, different words", from the overview's passport or a section's ?.
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  // A tab the entity area should show (the overview opens dead-letters).
  const [requestedTab, setRequestedTab] = useState<{ tab: PanelTab; nonce: number; search?: string } | undefined>();
  const openEntity = useCallback((next: NonNullable<Selection>, deadLetter?: boolean, search?: string) => {
    setSelection(next);
    setRequestedTab((prev) => ({ tab: deadLetter ? 'dead-letter' : 'messages', nonce: (prev?.nonce ?? 0) + 1, search }));
  }, []);
  const closeSelection = useCallback(() => setSelection(null), []);
  // Picked in the sidebar: the entity opens on the tab it had.
  const selectFromSidebar = useCallback((next: Selection) => {
    setRequestedTab(undefined);
    setSelection(next);
  }, []);

  // A new connection starts on the overview. Connecting again to the same saved
  // connection while connected (a local broker restarted) keeps what was open.
  const lastConnectionRef = useRef({ connected: connection.connected, attemptId: connection.attemptId });
  useEffect(() => {
    const last = lastConnectionRef.current;
    if (last.connected && connection.connected && last.attemptId !== null && last.attemptId === connection.attemptId) return;
    setSelection(null);
    setFilterText('');
    setMode('all');
    setDateRanges({});
    // Once per connection attempt; the refs say what the tab was before it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.epoch]);
  useEffect(() => {
    lastConnectionRef.current = { connected: connection.connected, attemptId: connection.attemptId };
  });

  // "Reopen" on the start page, or a closed tab reopened (Ctrl Shift T): the entity opens once
  // the connection is made.
  const pendingSelectionRef = useRef<Selection>(null);
  useEffect(() => {
    const pending = pendingSelectionRef.current ?? takeRequestedEntity(connection.connected ? connection.attemptId : null);
    pendingSelectionRef.current = null;
    if (pending && connection.connected) setSelection(pending);
    // Once per connection attempt, right after the reset above; `connected`
    // is that attempt's outcome.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.epoch]);
  const { connect } = connection;
  const reopen = useCallback(
    (c: SavedConnection) => {
      pendingSelectionRef.current = c.lastEntity ?? null;
      void connect(c);
    },
    [connect],
  );

  // Remembers the entity open with a saved connection, for "Reopen". Each
  // value is written once, so a failing write can't loop through refresh.
  const connectedId = connection.connected ? connection.attemptId : null;
  const { connections: savedConnections, updateMeta, refresh: refreshSaved } = saved;
  const lastEntityWriteRef = useRef('');
  useEffect(() => {
    if (!connectedId || !selection) return;
    const current = savedConnections.find((c) => c.id === connectedId);
    if (!current || sameEntity(current.lastEntity, selection)) return;
    const key = `${connectedId}|${selection.id}`;
    if (lastEntityWriteRef.current === key) return;
    lastEntityWriteRef.current = key;
    updateMeta(connectedId, { lastEntity: toEntityRef(selection) }).catch(() => {
      // Only a shortcut: the start page keeps offering the previous entity.
    });
  }, [connectedId, selection, savedConnections, updateMeta]);

  // Back on the start page: main has updated the last use (and entity) since.
  useEffect(() => {
    if (!connection.connected && connection.epoch > 0) void refreshSaved();
  }, [connection.connected, connection.epoch, refreshSaved]);

  // The tab's running operation and totals, for the status bar and the settings guard.
  const totalsKey = broker.sections.map((s) => `${s.kind}:${broker.roots[s.kind]?.length ?? 0}`).join('|');
  const totals = useMemo(
    () => broker.sections.map((s) => ({ kind: s.kind, count: broker.roots[s.kind]?.length ?? 0 })),
    // totalsKey says when the counts change; the lists themselves change on every batch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [totalsKey],
  );
  // Whether the broker has answered yet. Opening a connection doesn't prove it (Service Bus
  // opens its link without waiting): the first listing does. Kept once it has, for this
  // connection: a later refresh doesn't make the tab "connecting" again.
  const answered = broker.sections.some((s) => broker.roots[s.kind] !== undefined || (broker.loadingRoots[s.kind] === false && !broker.sectionErrors[s.kind]));
  const refused = broker.sections.length > 0 && broker.sections.every((s) => broker.sectionErrors[s.kind]);
  const reachNow: WorkspaceStatus['reach'] = broker.sections.length === 0 || answered ? 'ok' : refused ? 'failed' : 'pending';
  const [reach, setReach] = useState<{ epoch: number; state: WorkspaceStatus['reach'] }>({ epoch: connection.epoch, state: 'pending' });
  if (reach.epoch !== connection.epoch) setReach({ epoch: connection.epoch, state: reachNow });
  else if (reach.state !== reachNow && reach.state !== 'ok') setReach({ epoch: connection.epoch, state: reachNow });
  // A storage tab says how its account answered and what it holds; its queues' purges and totals
  // come from the tab's broker state, as any tab's.
  const [storageStatus, setStorageStatus] = useState<{ reach: WorkspaceStatus['reach']; totals: { kind: string; count: number }[] }>({
    reach: 'pending',
    totals: [],
  });
  const [sqlOperation, setSqlOperation] = useState<StatusOperation | null>(null);
  const reportStorageStatus = useCallback(
    (reachState: WorkspaceStatus['reach'], countList: { kind: string; count: number }[]) => setStorageStatus({ reach: reachState, totals: countList }),
    [],
  );
  const shownTotals = useMemo(
    () => (isStorage ? [...storageStatus.totals, ...(storageQueues ? totals.filter((t) => t.count > 0) : [])] : totals),
    [isStorage, storageQueues, storageStatus.totals, totals],
  );
  const shownReach = isStorage ? storageStatus.reach : reach.state;
  useEffect(() => {
    onStatus(tabId, { purgeState: broker.purgeState, cancelPurge: broker.cancelPurge, totals: shownTotals, reach: shownReach, operation: sqlOperation });
  }, [onStatus, tabId, broker.purgeState, broker.cancelPurge, shownTotals, shownReach, sqlOperation]);
  useEffect(() => () => onStatus(tabId, null), [onStatus, tabId]);

  // An entity just created: it opens (a topic, which doesn't, gets a toast), lands in the sidebar,
  // and the panel says it's ready until its first message. Forgotten once another entity is shown.
  const notify = useNotify();
  const [fresh, setFresh] = useState<{ node: EntityRef; summary: string; from: string | null; dismissed?: boolean } | null>(null);
  const selectionIdRef = useRef<string | null>(null);
  selectionIdRef.current = selection?.id ?? null;
  // What the topic's toast offers, set once the editor and the dialogs exist (below).
  const afterCreateRef = useRef<{ compose: (to: EntityRef) => void; addChild: (parent: EntityRef) => void } | null>(null);
  const onCreated = useCallback(
    (node: EntityNode, summary: string) => {
      const ref = toEntityRef(node);
      if (node.browsable) {
        setFresh({ node: ref, summary, from: ref.id });
        openEntity(ref);
        return;
      }
      setFresh({ node: ref, summary, from: selectionIdRef.current });
      const actions = [{ label: 'Send a test message', onClick: () => afterCreateRef.current?.compose(ref) }];
      if (node.childKind) actions.push({ label: `Add a ${node.childKind}`, onClick: () => afterCreateRef.current?.addChild(ref) });
      notify.done(`${node.name} is ready`, summary, actions);
    },
    [notify, openEntity],
  );
  useEffect(() => {
    if (!fresh) return;
    const id = selection?.id ?? null;
    if (id !== fresh.node.id && id !== fresh.from) setFresh(null);
  }, [selection?.id, fresh]);
  useEffect(() => setFresh(null), [connection.epoch]);

  const { api: dialogs, dialogs: entityDialogs } = useEntityDialogs({
    broker,
    selection,
    onSelect: setSelection,
    dateRanges,
    onCreated,
  });

  const savedConnection = savedConnections.find((c) => c.id === connectedId);
  const environment = saved.environments.find((e) => e.id === savedConnection?.environment);
  // Its environment's rules, or those of connections without one (Settings › Environments).
  const allow = environment ? environment.allow : saved.untagged.allow;
  const confirm = environment ? environment.confirm : saved.untagged.confirm;
  const tabEnvironment = useMemo(
    () => ({
      environment,
      connectionLabel: savedConnection?.label ?? connection.namespace ?? undefined,
      rules: { allow, confirm },
    }),
    [environment, savedConnection?.label, connection.namespace, allow, confirm],
  );
  useEffect(() => {
    receiptTab.current = {
      name: tabName(connection, savedConnection),
      environment,
      shown: active,
      openId: selection?.id ?? null,
      // A local broker is Ridestack's emulator, not Azure.
      brokerName: savedConnection?.local ? 'the local broker' : undefined,
      show: (entity, deadLetter) => {
        onActivate();
        openEntity(entity, deadLetter);
      },
      purge: dialogs.purge,
    };
  });
  const canSend = allows(allow, 'send');

  // The message being written opens in the Composer, which keeps it for the
  // tab while it is closed (New message opens it again), until Discard.
  const [compose, setCompose] = useState<ComposerDraft | null>(null);
  const draftRef = useRef<ComposerDraft | null>(null);
  const composerLibrary = useComposerLibrary(connection.id);
  useEffect(() => {
    draftRef.current = null;
  }, [connection.epoch]);
  // The editor only opens where sending is allowed; its commands are greyed elsewhere.
  const openCompose = (request: ComposeRequest): void => {
    if (!canSend) return;
    const groups = sendableGroups(broker);
    const kept = draftRef.current;
    // Where it goes: asked, else the draft's, else the entity open when it can take messages.
    const shown = selection?.sendable ? selection : null;
    const dest = request.destination ?? (kept?.name.trim() ? null : shown);
    const kind = dest?.kind ?? kept?.kind ?? groups[0]?.kind ?? 'queue';
    const name = dest?.name ?? kept?.name ?? '';
    let draft: ComposerDraft;
    try {
      draft = request.file ? draftFromFile(request.file, kind, name) : { ...(kept ?? emptyDraft(kind)), kind, name };
    } catch (e) {
      report(e, { source: 'app', message: 'Could not open the message file', op: 'openMessageFile', toast: { title: 'Couldn’t open the message file' } });
      return;
    }
    if (request.subject !== undefined) draft = { ...draft, headers: { ...draft.headers, subject: request.subject } };
    if (request.text !== undefined) draft = { ...draft, text: request.text, binary: null };
    setCompose(draft);
  };
  // GraphQL lot ⑤ (15A): a subscription's event opened here as a message, from a GraphQL tab.
  const composeRef = useRef(openCompose);
  useLayoutEffect(() => {
    composeRef.current = openCompose;
  });
  useEffect(() => {
    if (!connectedId || isSql || isGraphql) return;
    const take = (): void => {
      for (const r of takeRequests(connectedId)) if (r.kind === 'compose') composeRef.current({ text: r.text, ...(r.subject !== undefined ? { subject: r.subject } : {}) });
    };
    const t = setTimeout(take, 0);
    const off = onRequests((id) => id === connectedId && take());
    return () => {
      clearTimeout(t);
      off();
    };
  }, [connectedId, isSql, isGraphql]);
  afterCreateRef.current = {
    compose: (to) => openCompose({ destination: to }),
    addChild: (parent) =>
      parent.childKind && dialogs.create(parent.childKind, { id: parent.id, kind: parent.kind, name: parent.name }),
  };
  const [bulkSend, setBulkSend] = useState<{ messages: MessageFile[]; fileName?: string } | null>(null);
  const [importData, setImportData] = useState<ConfigExport | null>(null);

  // One message opens the editor; an exported list goes to the bulk sender.
  const openFileToCompose = async (): Promise<void> => {
    try {
      const result = await electronAPI.showOpenDialog();
      if (result.canceled || !result.content) return;
      const parsed = parseMessageFiles(result.content);
      if (Array.isArray(parsed)) {
        setBulkSend({ messages: parsed, fileName: result.filePath?.split(/[\\/]/).pop() });
      } else {
        openCompose({ file: parsed });
      }
    } catch (e) {
      report(e, { source: 'app', message: 'Could not open the message file', op: 'openMessageFile', toast: { title: 'Couldn’t open the message file' } });
    }
  };

  const exportNamespace = async (): Promise<void> => {
    let data: ConfigExport;
    try {
      data = await broker.exportNamespace();
    } catch {
      return; // logged by the hook
    }
    const date = new Date().toISOString().slice(0, 10);
    const name = (connection.namespace ?? 'namespace').split('.')[0];
    // Logs a failed write too (it used to look like a cancel).
    // RabbitMQ's own format: its management UI imports the file too.
    const rabbit = !('topics' in data);
    await saveFile(
      `${name}-${rabbit ? 'definitions' : 'config'}_${date}.json`,
      JSON.stringify(data, null, 2),
      rabbit ? 'the RabbitMQ definitions' : 'the namespace configuration',
    );
  };

  const importNamespace = async (): Promise<void> => {
    try {
      const result = await electronAPI.showOpenDialog();
      if (result.canceled || !result.content) return;
      let data: unknown;
      try {
        data = JSON.parse(result.content);
      } catch {
        throw new Error('This file is not valid JSON: it may be cut short or damaged. Export the configuration again.');
      }
      // Checked in full here: the import dialog renders the file's contents.
      const problem = configExportProblem(data, info?.broker ?? 'servicebus');
      if (problem) throw new Error(problem);
      setImportData(data as ConfigExport);
    } catch (e) {
      report(e, { source: 'app', message: 'Could not open the namespace file', op: 'openNamespaceFile', toast: { title: 'Couldn’t open the namespace file' } });
    }
  };

  const refreshEntity = (): void => {
    if (selection) broker.refreshCounts(selection.id);
  };

  // Shortcuts of the tab shown: Ctrl N new message, Ctrl O open a file,
  // F5 refresh all, Ctrl Shift F the sidebar's filter (Ctrl K is the command bar's box).
  const searchRef = useRef<HTMLInputElement>(null);
  const shortcutsRef = useRef({ compose: () => openCompose({}), openFile: openFileToCompose, refresh: broker.refresh, canSend });
  shortcutsRef.current = { compose: () => openCompose({}), openFile: openFileToCompose, refresh: broker.refresh, canSend };
  // A storage tab has shortcuts of its own (StorageWorkspace): no Composer, no entity search here.
  const shortcutsOn = active && connection.connected && !isStorage;
  useEffect(() => {
    if (!shortcutsOn) return;
    const onKey = (e: KeyboardEvent): void => {
      if (modalOpen()) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (ctrl && !e.shiftKey && !e.altKey && key === 'n' && settings.ui.topBar.newMessage) {
        e.preventDefault();
        shortcutsRef.current.compose();
      } else if (ctrl && !e.shiftKey && !e.altKey && key === 'o' && settings.ui.topBar.openFile) {
        e.preventDefault();
        // Sending is locked by the tab's environment: the command is greyed, the shortcut does nothing.
        if (shortcutsRef.current.canSend) void shortcutsRef.current.openFile();
      } else if (ctrl && e.shiftKey && !e.altKey && key === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.key === 'F5' && !ctrl) {
        e.preventDefault();
        void shortcutsRef.current.refresh();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcutsOn, settings.ui.topBar.newMessage, settings.ui.topBar.openFile]);

  // A filter needs every parent's children; parents that failed to list them
  // aren't pending: nothing retries them.
  const anyFilter = filterText.trim().length > 0 || mode !== 'all';
  const searchPending =
    anyFilter &&
    Object.values(broker.roots).some((list) =>
      list.some(
        (n) =>
          !!n.childKind &&
          ((broker.children[n.id] === undefined && !broker.childErrors[n.id]) || broker.loadingChildren[n.id]),
      ),
    );
  // Export and import of the configuration, where the broker has them.
  const canExport = !!info?.capabilities.configExport;

  // Where Resend can send copies besides this connection (Pro).
  const resendTargets = useResendTargetsOf(savedConnections, saved.environments, connectedId, saved.untagged);
  const selectedRange = selection ? dateRanges[selection.id] : undefined;

  // A new local broker being set up in this tab: its steps show in place of the start page.
  const setupId = connection.connecting ? connection.attemptId : null;
  const setupProgress = setupId ? local.setup(setupId) : undefined;
  const setupConnection = setupId ? savedConnections.find((c) => c.id === setupId) : undefined;
  const settingUp = !!setupProgress && !!setupConnection?.local && setupProgress.finished.connect === undefined && !setupProgress.error;

  // The broker menu of a local broker: its emulator's commands.
  const localBroker = savedConnection?.local ? savedConnection : undefined;
  const localSource = localBroker?.local?.source;
  // Its queues, topics and messages: shown on its card while it is stopped (saved
  // once every list is read), on its overview and next to "Empty all messages".
  const { sections, roots, children, loadingRoots, loadingChildren } = broker;
  const localCounts = useMemo(
    () => (localBroker ? localTotals({ sections, roots, children, loadingRoots, loadingChildren }) : undefined),
    [localBroker, sections, roots, children, loadingRoots, loadingChildren],
  );
  const savedCounts = localBroker?.local?.counts;
  const localId = localBroker?.id;
  useEffect(() => {
    if (!localId || !localCounts?.complete || !connection.connected) return;
    const { queues, topics, messages } = localCounts;
    if (savedCounts && savedCounts.queues === queues && savedCounts.topics === topics && savedCounts.messages === messages) return;
    const structureChanged = !savedCounts || savedCounts.queues !== queues || savedCounts.topics !== topics;
    electronAPI
      .recordLocalCounts(localId, { queues, topics, messages })
      .then(() => (structureChanged ? refreshSaved() : undefined))
      .catch(() => undefined);
  }, [localId, localCounts, savedCounts, connection.connected, refreshSaved]);
  const reconnectLocal = (): void => {
    if (localBroker) void connect(localBroker);
  };
  const localMenu: LocalMenu | undefined = localBroker
    ? {
        label: `Ridestack emulator · localhost:${localBroker.local?.port}`,
        onCopyConnectionString: () => void local.copyConnectionString(localBroker.id, localBroker.label),
        // Once it runs again, App connects the tabs on it again.
        onRestart: () => void local.act(localBroker.id, localBroker.label, 'restart'),
        onEmpty: () => setLocalConfirm('empty'),
        messages: localCounts?.complete ? localCounts.messages : undefined,
        recopyLabel: localSource?.kind === 'copy' ? localSource.label : undefined,
        onRecopy: localSource?.kind === 'copy' ? () => setLocalConfirm('recopy') : undefined,
        onShowLog: () => local.openLog(localBroker.id),
        onSettings: () => local.openSettings(localBroker.id),
        onDisconnectAndStop: () => {
          onClose();
          void local.act(localBroker.id, localBroker.label, 'stop');
        },
      }
    : undefined;

  // Before a snapshot read (RabbitMQ): asked once per tab, always on PROD (design D6).
  const prod = environment?.id === PROD_ENVIRONMENT_ID;
  const [snapshotConfirmed, setSnapshotConfirmed] = useState(false);
  const snapshotGate = useMemo<SnapshotGate>(
    () => ({
      ask:
        prod ||
        (!snapshotConfirmed &&
          asksBeforeSnapshot(settings.snapshot, { prod, environmentId: environment?.id, connectionId: connectedId })),
      prod,
      connectionLabel: savedConnection?.label ?? connection.namespace ?? undefined,
      canRemember: !prod && !!connectedId,
      size: settings.snapshot.size,
      confirm: (remember) => {
        if (prod) return;
        setSnapshotConfirmed(true);
        if (remember && connectedId && !settings.snapshot.skip.includes(connectedId)) {
          onSaveSettings({ ...settings, snapshot: { ...settings.snapshot, skip: [...settings.snapshot.skip, connectedId] } });
        }
      },
    }),
    [prod, snapshotConfirmed, settings, environment?.id, connectedId, savedConnection?.label, connection.namespace, onSaveSettings],
  );

  // What a failed read in this tab can offer: edit the connection (access refused),
  // list the entities again (something gone).
  const editConnection = savedConnection ? (): void => setEditingConnection(true) : undefined;
  const hasSaved = !!savedConnection;
  const refreshList = broker.refresh;
  const scopeConnection = savedConnection?.label ?? connection.namespace ?? undefined;
  const scopeEnvironment = environment?.name;
  // An Entra ID connection: its account signs in again from the failed part.
  const entraUser = FEATURE_ENTRA ? savedConnection?.account?.username : undefined;
  const { signIn: entraSignIn } = useEntra();
  const loadErrorActions = useMemo<LoadErrorActions>(
    () => ({
      editConnection: hasSaved ? () => setEditingConnection(true) : undefined,
      signIn: entraUser ? () => entraSignIn(entraUser).then((account) => account !== null) : undefined,
      refreshList: () => void refreshList(),
      scope: { connection: scopeConnection, environment: scopeEnvironment },
    }),
    [hasSaved, entraUser, entraSignIn, refreshList, scopeConnection, scopeEnvironment],
  );

  // This tab's names (its connection, its endpoint, its entities): an error
  // report masks them. Read when a report is made, not on each render.
  const tabNamesRef = useRef<() => KnownName[]>(() => []);
  tabNamesRef.current = () => {
    const out: KnownName[] = [];
    if (connection.customName) out.push({ value: connection.customName, kind: 'connection' });
    if (savedConnection) out.push({ value: savedConnection.label, kind: 'connection' });
    const host = hostOf(savedConnection?.endpoint);
    if (host) out.push({ value: host, kind: 'namespace' });
    if (connection.namespace) out.push({ value: connection.namespace, kind: 'namespace' });
    for (const list of Object.values(broker.roots)) for (const n of list) out.push({ value: n.name, kind: n.kind });
    for (const list of Object.values(broker.children)) for (const n of list) out.push({ value: n.name, kind: n.kind });
    return out;
  };
  useEffect(() => registerNames(() => tabNamesRef.current()), []);

  // The command bar (2A, 4A): what the crumbs say of this tab, and what the box finds in it, from
  // the entities the sidebar has listed (read when the box opens, never listed again for it).
  useReportPlace(
    'broker',
    connection.connected && selection
      ? { kind: entityKindLabel(selection.kind), name: selection.parent ? `${selection.parent.name}/${selection.name}` : selection.name }
      : null,
    null,
    tabId,
  );
  const listedRef = useRef({ roots: broker.roots, children: broker.children, open: selectFromSidebar, connected: connection.connected });
  useEffect(() => {
    listedRef.current = { roots: broker.roots, children: broker.children, open: selectFromSidebar, connected: connection.connected };
  });
  useEffect(() => {
    const unregister = registerTargets(tabId, () => {
      const { roots, children, open, connected } = listedRef.current;
      if (!connected) return [];
      const out: WhereTarget[] = [];
      const add = (n: EntityNode): void => {
        out.push({
          // A RabbitMQ queue is listed again under each exchange bound to it:
          // its parent tells the lines apart.
          key: n.parent ? `broker:${n.parent.id}/${n.id}` : `broker:${n.id}`,
          title: n.name,
          detail: n.parent ? `${entityKindLabel(n.kind)} of ${n.parent.name}` : entityKindLabel(n.kind),
          icon: n.kind,
          words: n.parent?.name,
          open: () => open(toEntityRef(n)),
        });
      };
      for (const list of Object.values(roots)) for (const n of list) add(n);
      for (const list of Object.values(children)) for (const n of list) add(n);
      return out;
    });
    return () => {
      unregister();
      forgetTab(tabId);
    };
  }, [tabId]);

  // The command bar and an entity's views: the tab's own, and a storage account's queues'.
  const commandBar = connection.connected ? (
    <CommandBar
      broker={broker}
      selection={selection}
      commands={selection ? commands : NO_COMMANDS}
      dialogs={dialogs}
      dateRange={selectedRange}
      onCompose={(destination) => openCompose({ destination })}
      liveIntervalMs={settings.liveIntervalMs}
      onOpenFile={() => void openFileToCompose()}
      onOverview={() => setSelection(null)}
      onRefreshEntity={refreshEntity}
      onExportNamespace={canExport ? () => void exportNamespace() : undefined}
      onImportNamespace={canExport ? () => void importNamespace() : undefined}
      onDisconnect={onClose}
      onOpenConsole={() => void electronAPI.openBrokerConsole(connection.id)}
      onEditConnection={editConnection}
      local={localMenu}
    />
  ) : null;
  const detailPanel = (selection: NonNullable<Selection>) => (
    <DetailPanel
      broker={broker}
      selection={selection}
      epoch={connection.epoch}
      settings={settings}
      dateRanges={dateRanges}
      onDateRangeChange={setDateRange}
      onCommands={setCommands}
      onDockChange={onDockChange}
      requestedTab={requestedTab}
      onEditEntity={
        info?.capabilities.manage.edit.includes(selection.kind) ? () => dialogs.edit(selection) : undefined
      }
      onCompose={(destination, subject, text) => openCompose({ destination, subject, text })}
      fresh={
        fresh && !fresh.dismissed && fresh.node.id === selection.id
          ? { summary: fresh.summary, onDismiss: () => setFresh((f) => f && { ...f, dismissed: true }) }
          : undefined
      }
    />
  );

  // A storage account's queues, a SQL tab's message tables: the tab's own command bar and views in their frame.
  const queuesEntities = broker.loadingRoots.queue ? null : (broker.roots.queue ?? null);
  const queuesError = broker.sectionErrors.queue ?? null;
  const refreshRef = useRef(broker.refresh);
  useEffect(() => {
    refreshRef.current = broker.refresh;
  });
  const refreshQueues = useCallback(() => void refreshRef.current(), []);
  const canCreateQueue = !!info?.capabilities.manage.create.includes('queue');
  const createQueue = useMemo(() => (canCreateQueue ? () => dialogs.create('queue') : undefined), [canCreateQueue, dialogs]);
  // With no queue open, the frame's bar and view are never drawn: it stays one object (and so does what
  // the SQL and storage tabs derive from it) until a queue opens, whatever else the tab renders for.
  const idleQueuesFrame = useMemo<StorageQueues>(
    () => ({
      entities: queuesEntities,
      error: queuesError,
      onRetry: refreshQueues,
      selected: null,
      open: selectFromSidebar,
      close: closeSelection,
      create: createQueue,
      bar: null,
      view: null,
    }),
    [queuesEntities, queuesError, refreshQueues, selectFromSidebar, closeSelection, createQueue],
  );
  const queuesFrame: StorageQueues = selection
    ? {
        entities: queuesEntities,
        error: queuesError,
        onRetry: refreshQueues,
        selected: selection,
        open: selectFromSidebar,
        close: closeSelection,
        create: createQueue,
        bar: commandBar,
        view: (
          <ZoneBoundary title={`${selection.name} couldn’t be shown`} zone="the entity" resetKey={selection.id}>
            {detailPanel(selection)}
          </ZoneBoundary>
        ),
      }
    : idleQueuesFrame;

  // What is being opened, while it connects (a saved connection's name; a host once connected).
  const attemptName = connection.attemptId ? (savedConnections.find((c) => c.id === connection.attemptId)?.label ?? null) : connection.namespace;
  const loadingView = <ConnectingView broker={connection.broker} name={tabName(connection, savedConnection)} sidebarWidth={sidebar.width} connected />;

  return (
    <WhereTabContext.Provider value={tabId}>
    <LoadErrorActionsContext.Provider value={loadErrorActions}>
    <NamespaceContext.Provider value={connection.connected ? connection.namespace : null}>
      <BrokerInfoContext.Provider value={info}>
      <TabEnvironmentContext.Provider value={tabEnvironment}>
      <ResendTargetsContext.Provider value={resendTargets}>
      <SnapshotGateContext.Provider value={snapshotGate}>
        <div className={styles.root} style={{ display: active ? 'flex' : 'none' }}>
          {isGraphql && GraphqlWorkspace ? (
            <Suspense fallback={loadingView}>
              <GraphqlWorkspace
                key={connection.epoch}
                active={active}
                connection={connection}
                savedConnection={savedConnection}
                connections={saved.connections}
                environment={environment}
                sidebar={sidebar}
                onStatus={reportStorageStatus}
                onEditConnection={editConnection}
                onDisconnect={onClose}
              />
            </Suspense>
          ) : isSql && SqlWorkspace ? (
            <Suspense fallback={loadingView}>
              <SqlWorkspace
                key={connection.epoch}
                active={active}
                connection={connection}
                savedConnection={savedConnection}
                environment={environment}
                sidebar={sidebar}
                onStatus={reportStorageStatus}
                onOperation={setSqlOperation}
                onEditConnection={editConnection}
                onDisconnect={onClose}
                queues={storageQueues ? queuesFrame : undefined}
              />
            </Suspense>
          ) : isStorage && StorageWorkspace ? (
            <Suspense fallback={loadingView}>
              <StorageWorkspace
                key={connection.epoch}
                active={active}
                connection={connection}
                savedConnection={savedConnection}
                environment={environment}
                sidebar={sidebar}
                onStatus={reportStorageStatus}
                onEditConnection={editConnection}
                onDisconnect={onClose}
                queues={storageQueues ? queuesFrame : undefined}
              />
            </Suspense>
          ) : connection.connected ? (
            <>
              {commandBar}
              {localBroker && <LocalStoppedBar connection={localBroker} />}
              <div className={styles.body}>
                <div style={{ width: sidebar.width, minWidth: sidebar.width, display: 'flex', minHeight: 0 }}>
                  <ZoneBoundary title="The list of entities couldn’t be shown" zone="the sidebar">
                  <Sidebar
                    broker={broker}
                    onGlossary={info && info.broker !== 'servicebus' ? () => setGlossaryOpen(true) : undefined}
                    savedId={connectedId}
                    width={sidebar.width}
                    selection={selection}
                    onSelect={selectFromSidebar}
                    filter={filterText}
                    onFilterChange={setFilterText}
                    mode={mode}
                    onModeChange={setMode}
                    pending={searchPending}
                    dialogs={dialogs}
                    namespace={connection.namespace}
                    searchRef={searchRef}
                    landed={fresh?.node ?? null}
                  />
                  </ZoneBoundary>
                </div>
                <div
                  className={sidebar.resizing ? `${styles.resizer} ${styles.resizerActive}` : styles.resizer}
                  onMouseDown={sidebar.startResize}
                  role="separator"
                  aria-orientation="vertical"
                />
                <div className={styles.detail}>
                  <ZoneBoundary
                    title={selection ? `${selection.name} couldn’t be shown` : "The overview couldn’t be shown"}
                    zone={selection ? 'the entity' : 'the overview'}
                    resetKey={selection?.id ?? null}
                  >
                  {selection ? (
                    detailPanel(selection)
                  ) : (
                    <NamespaceOverview
                      broker={broker}
                      title={tabName(connection, savedConnection)}
                      onGlossary={() => setGlossaryOpen(true)}
                      environment={environment}
                      onOpen={openEntity}
                      extra={
                        localBroker ? (
                          <LocalOverviewCard connection={localBroker} messages={localCounts?.complete ? localCounts.messages : undefined} />
                        ) : undefined
                      }
                    />
                  )}
                  </ZoneBoundary>
                </div>
              </div>
            </>
          ) : settingUp && setupConnection && setupProgress ? (
            <LocalSetupView
              connection={setupConnection}
              progress={setupProgress}
              onCancel={() => void saved.remove(setupConnection.id)}
            />
          ) : (
            <>
              {connection.connecting && (
                <ConnectingView broker={connection.broker} name={attemptName} sidebarWidth={sidebar.width} />
              )}
              {/* Kept mounted while connecting (hidden), so a failure finds the page as it was: the
                  Your Azure picker, a pasted address. */}
              <div style={{ display: connection.connecting ? 'none' : 'contents' }}>
            <ZoneBoundary title="The start page couldn’t be shown" zone="the start page">
              <HomePage
                connection={connection}
                saved={saved}
                onReopen={reopen}
                onOpenAiSettings={onOpenAiSettings}
                onOpenInNewTab={onOpenInNewTab}
                onExportLocal={onExportLocal}
                onHideStartItem={onHideStartItem}
              />
            </ZoneBoundary>
              </div>
            </>
          )}
        </div>

        {entityDialogs}
        <GlossaryDialog open={glossaryOpen} current={info?.broker} onClose={() => setGlossaryOpen(false)} />
        <ConnectionDialog
          open={editingConnection && !!savedConnection}
          editing={savedConnection ?? null}
          loadDetails={saved.details}
          connections={saved.connections}
          environments={saved.environments}
          onCreateEnvironment={saved.saveEnvironment}
          onClose={() => setEditingConnection(false)}
          onSave={async (input) => {
            await saved.save(input);
          }}
        />

        {compose && (
          <Composer
            draft={compose}
            destinations={sendableGroups(broker)}
            resolveEntity={broker.resolveEntity}
            send={broker.sendMessage}
            readCounts={async (id) => {
              // The list behind shows the new message once the Composer closes.
              broker.reloadMessages(id);
              return (await broker.refreshEntity(id, { quiet: true }))?.counts;
            }}
            getEntityConfig={broker.getEntityConfig}
            topicRoutes={info?.capabilities.routing?.tab === 'rules' ? broker.topicRoutes : undefined}
            routing={broker}
            onOpenEntity={(node, messageId) => openEntity(toEntityRef(node), false, messageId)}
            onClose={(draft) => {
              draftRef.current = draft;
              setCompose(null);
            }}
            library={composerLibrary}
            peekNext={async (id) => (await broker.peekMessages(id, 1)).items[0]}
            sendMany={broker.sendMessages}
            schedule={info?.capabilities.schedule ? broker.scheduleMessage : undefined}
            cancelScheduled={async (target, sequenceNumber) =>
              // The Composer's own receipt says it: no second one.
              (
                await broker.messageAction(
                  { target, deadLetter: false, action: 'cancelScheduled', items: [{ key: sequenceNumber, state: 'scheduled' }] },
                  { receipt: false },
                )
              ).done > 0
            }
          />
        )}

        <BulkSendDialog
          messages={bulkSend?.messages ?? null}
          fileName={bulkSend?.fileName}
          broker={broker}
          onClose={() => setBulkSend(null)}
        />
        <ImportNamespaceDialog data={importData} broker={broker} onClose={() => setImportData(null)} />
        {localBroker && (
          <ConfirmDialog
            open={localConfirm !== null}
            title={localConfirm === 'recopy' ? `Copy ${localMenu?.recopyLabel ?? ''} again?` : `Empty ${localBroker.label}?`}
            confirmLabel={localConfirm === 'recopy' ? 'Copy again' : 'Empty'}
            onCancel={() => setLocalConfirm(null)}
            onConfirm={async () => {
              const action = localConfirm === 'recopy' ? 'recopy' : 'empty';
              setLocalConfirm(null);
              if (await local.act(localBroker.id, localBroker.label, action)) reconnectLocal();
            }}
          >
            {localConfirm === 'recopy'
              ? 'The emulator restarts with the current queues, topics, subscriptions and rules of the copied connection. Every message here is deleted, and none is copied again.'
              : `The emulator restarts with the same queues, topics, subscriptions and rules, and no message${localCounts?.complete ? `: ${localCounts.messages.toLocaleString('en-US')} ${localCounts.messages === 1 ? 'message is' : 'messages are'} deleted` : ''}.`}
          </ConfirmDialog>
        )}
      </SnapshotGateContext.Provider>
      </ResendTargetsContext.Provider>
      </TabEnvironmentContext.Provider>
      </BrokerInfoContext.Provider>
    </NamespaceContext.Provider>
    </LoadErrorActionsContext.Provider>
    </WhereTabContext.Provider>
  );
}
