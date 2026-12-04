// A GraphQL API's tab (feature graphql, design canvas « Ridestack — Module GraphQL », lot ①):
// Ridestack's frame, a command bar (the schema's source and its menu, Ctrl Shift F, the token's pass, the
// exchange log), the sidebar in three lines (Ctrl B), and the main area: the counter, always
// mounted, and the type pages beside it as tabs. Its own chunk, loaded when a GraphQL tab opens.
// Nitro's gestures (decision 23A): Ctrl Alt Enter runs, Shift Alt F prettifies, Ctrl Alt C copies
// as cURL, Ctrl Alt R reads the schema again, Ctrl B shows or hides the sidebar. Lot ②: the
// sidebar's Saved, the History, the Journal of changes, the values of {{vName}}, the twins, and a
// workspace's .graphql file opened here by its Run on ▾ (sqlRequests' kind graphql). Lot ③: Live
// (a page beside the counter: the tab's subscriptions, 12A), and the connection's settings for
// subscriptions, the trace and persisted queries, and its trusted documents (13A, 21A). Lot ④:
// « Start here », the tour and the coverage ticket (4A), opened at the first visit of an API; the
// Schema page (what changed since the reading before, DEV ↔ PROD, a twin's schema borrowed where
// the API hides its own) and a banner when a reading changed something that breaks.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { registerServerSearch, registerTargets, useReportPlace, type WhereTarget } from '../../whereRegistry';
import { TabCrumbs, useCrumbsShown } from '../TabCrumbs';
import {
  Badge,
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Menu,
  MenuDivider,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  ChevronDown12Regular,
  Dismiss12Regular,
  DocumentArrowDown16Regular,
  Edit16Regular,
  History16Regular,
  Notebook16Regular,
  PanelLeft16Regular,
  PlugDisconnected16Regular,
  Live16Regular,
  Search16Regular,
  Settings16Regular,
  ShieldCheckmark16Regular,
  TicketDiagonal16Regular,
  Receipt16Regular,
  BranchCompare16Regular,
} from '@fluentui/react-icons';
import type { ConnectionEnvironment, GraphqlAssistantItem, GraphqlRegistryView, GraphqlSavedOperation, SavedConnection } from '../../../shared/types';
import { schemaCounts, schemaSdl, type RootKind } from '../../../shared/gqlSchema';
import type { ConnectionTab } from '../../hooks/useConnection';
import type { SidebarLayout } from '../ConnectionWorkspace';
import { BrokerLogo } from '../../brokers/BrokerIdentity';
import { ZoneBoundary } from '../ZoneBoundary';
import { useSaveFile } from '../../hooks/useSaveFile';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { bindGraphqlApi, useApiInfo, useCoverage, useGraphqlSchema, useLibrary, useSchemaChanges, useTabRules } from './useGraphql';
import { GraphqlTour } from './GraphqlTour';
import { GraphqlSchemaChanges, type SchemaPage } from './GraphqlSchemaChanges';
import { diffWords, savedWords } from '../../../shared/gqlSchemaDiff';
import { HistoryDialog, JournalDialog, TwinsDialog, ValuesDialog } from './GraphqlLibrary';
import { onRequests, runOnConnection, takeRequests } from '../sql/sqlRequests';
import { GraphqlSidebar } from './GraphqlSidebar';
import { GraphqlTypePage } from './GraphqlTypePage';
import { GraphqlSearch } from './GraphqlSearch';
import { GraphqlCounter, type CounterHandle } from './GraphqlCounter';
import { GraphqlExchanges } from './GraphqlExchanges';
import { BoardingPassCard } from './GraphqlPass';
import { lastDocument, takePendingOperation } from './pending';
import { GraphqlLive } from './GraphqlLive';
import { SettingsDialog, TrustedDialog } from './GraphqlSettings';
import { ProposalsBar, RegistryDialog, ResendEventDialog, StandbyDialog } from './GraphqlBridges';
import { backendOf, BACKEND_NAMES } from '../../../shared/gqlBridges';
import { REGISTRY_NAMES } from '../../../shared/gqlRegistry';
import { FEATURE_STANDBY } from '../../../shared/features';
import { useLive } from './useLive';
import { electronAPI } from '../../electronApi';
import { ShortcutKey } from '../ShortcutKey';

const BAR_NARROW = '@container (max-width: 1000px)';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0, overflow: 'hidden' },
  bar: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    height: '44px',
    padding: '0 8px',
    flexShrink: 0,
    // A narrow bar first shrinks the schema's source and the search, then
    // shows its commands as icons; past that it scrolls rather than cutting
    // them off.
    containerType: 'inline-size',
    overflowX: 'auto',
    overflowY: 'hidden',
    scrollbarWidth: 'thin',
    whiteSpace: 'nowrap',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    '& > *': { flexShrink: 0 },
    '& > [data-shrink]': { flexShrink: 1 },
  },
  name: { display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '0 8px 0 4px', fontWeight: tokens.fontWeightSemibold },
  source: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, padding: '0 6px', overflow: 'hidden', textOverflow: 'ellipsis', flexShrink: 1, minWidth: 0 },
  cmd: { fontWeight: tokens.fontWeightRegular },
  label: { [BAR_NARROW]: { display: 'none' } },
  sep: { width: '1px', height: '20px', margin: '0 6px', backgroundColor: tokens.colorNeutralStroke2 },
  searchBtn: { flex: '1 1 260px', flexShrink: 1, maxWidth: '420px', minWidth: '140px', justifyContent: 'flex-start', fontWeight: tokens.fontWeightRegular, color: tokens.colorNeutralForeground4 },
  kbd: { marginLeft: 'auto', padding: '0 5px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderBottomWidth: '2px', borderRadius: tokens.borderRadiusMedium, fontSize: '11px', color: tokens.colorNeutralForeground3 },
  spacer: { flex: 1, minWidth: 0 },
  body: { display: 'flex', flex: 1, minHeight: 0 },
  side: { flexShrink: 0, minHeight: 0, position: 'relative' },
  resizer: { position: 'absolute', top: 0, right: '-2px', width: '4px', height: '100%', cursor: 'col-resize', zIndex: 1 },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden', backgroundColor: tokens.colorNeutralBackground1 },
  docTabs: { display: 'flex', alignItems: 'stretch', gap: '2px', height: '32px', padding: '0 6px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2, overflowX: 'auto', flexShrink: 0 },
  docTab: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '0 10px',
    border: 'none',
    borderBottom: '2px solid transparent',
    background: 'transparent',
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  docTabOn: { borderBottomColor: tokens.colorCompoundBrandStroke, color: tokens.colorNeutralForeground1, fontWeight: tokens.fontWeightSemibold },
  close: { display: 'inline-flex', padding: '2px', borderRadius: tokens.borderRadiusSmall, ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover } },
  banner: { margin: '8px 10px 0' },
  passSurface: { width: '520px', maxWidth: 'calc(100vw - 48px)', padding: '10px' },
});

interface Props {
  connection: ConnectionTab;
  active: boolean;
  savedConnection?: SavedConnection;
  /** Every saved connection (the twins dialog lists the GraphQL ones). */
  connections: SavedConnection[];
  environment?: ConnectionEnvironment;
  sidebar: SidebarLayout;
  onStatus?: (reach: 'pending' | 'ok' | 'failed', counts: { kind: string; count: number }[]) => void;
  onEditConnection?: () => void;
  onDisconnect: () => void;
}

interface DocPage {
  type: string;
  field?: string;
}

function modalOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]') !== null;
}

const SIDEBAR_KEY = 'ridestack.graphql.sidebar';

export function GraphqlWorkspace({ connection, active, savedConnection, connections, sidebar, onStatus, onEditConnection, onDisconnect }: Props) {
  const styles = useStyles();
  const crumbs = useCrumbsShown();
  const saveFile = useSaveFile();
  const { report } = useErrors();
  const notify = useNotify();
  const api = useMemo(() => bindGraphqlApi(connection.id), [connection.id]);
  const schemaState = useGraphqlSchema(api);
  const { info, refresh: refreshInfo } = useApiInfo(api);
  const { tab, setTab, refresh: refreshTab } = useTabRules(api);
  const { library, setLibrary, refresh: refreshLibrary } = useLibrary(api);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [journalOpen, setJournalOpen] = useState(false);
  const [valuesOpen, setValuesOpen] = useState(false);
  const [twinsOpen, setTwinsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [trustedOpen, setTrustedOpen] = useState(false);
  const { store: live, version: liveVersion } = useLive(api, connection.id);
  const { coverage, setCoverage, refresh: refreshCoverage } = useCoverage(api);
  const [schemaPage, setSchemaPage] = useState<SchemaPage>('since');
  const [refused, setRefused] = useState<string[]>([]);
  const [dismissedChange, setDismissedChange] = useState<number | null>(null);
  const [liveShown, setLiveShown] = useState<string | null>(null);
  // Lot ⑤: the registry (22A), the operations assistants proposed (17A), an event to resend (15A), standby.
  const [registry, setRegistry] = useState<GraphqlRegistryView | null>(null);
  const [registryOpen, setRegistryOpen] = useState(false);
  const [proposals, setProposals] = useState<GraphqlAssistantItem[]>([]);
  const [resendEvent, setResendEvent] = useState<string | null>(null);
  const [standbyOpen, setStandbyOpen] = useState(false);
  const [sqlLinked, setSqlLinked] = useState(false);
  // A connection saved, renamed or deleted elsewhere may be a twin: the rules and twins are read again.
  const connectionsKey = connections.map((c) => `${c.id}:${c.label}:${c.environment ?? ''}`).join('|');
  const [lastConnections, setLastConnections] = useState(connectionsKey);
  if (connectionsKey !== lastConnections) {
    setLastConnections(connectionsKey);
    refreshTab();
  }
  const counter = useRef<CounterHandle | null>(null);
  const [initial] = useState(() => takePendingOperation(savedConnection?.id ?? 'once') ?? (savedConnection ? lastDocument(savedConnection.id) : undefined));
  const [docs, setDocs] = useState<DocPage[]>([]);
  // -1: the counter; -2: Live; -3: Start here (the tour); -4: the Schema page; else the index of the type page shown.
  const [shownDoc, setShownDoc] = useState(-1);
  const [history, setHistory] = useState<DocPage[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState<string | undefined>(undefined);
  const [exchangesOpen, setExchangesOpen] = useState(false);
  const [sdlAsk, setSdlAsk] = useState(false);
  const [sdlUrl, setSdlUrl] = useState('');
  const [sideOpen, setSideOpen] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'hidden');
  const name = savedConnection?.label ?? connection.namespace ?? 'GraphQL API';
  const { schema, index, read, status, error } = schemaState;
  const changes = useSchemaChanges(api, read);
  const prod = tab?.environment?.id === 'prod';
  // At the first visit of an API (nothing tried yet, the tour not hidden): « Start here », once per tab.
  const [toured, setToured] = useState(false);
  if (!toured && coverage && schema) {
    setToured(true);
    const c = coverage.coverage;
    if (!coverage.tourHidden && !c.query.length && !c.mutation.length && !c.subscription.length && shownDoc === -1 && !initial) setShownDoc(-3);
  }
  const ran = useCallback(() => {
    refreshLibrary();
    refreshCoverage();
  }, [refreshLibrary, refreshCoverage]);
  const noteRefused = useCallback((fields: string[]) => setRefused((r) => (fields.every((f) => r.includes(f)) ? r : [...new Set([...r, ...fields])])), []);
  const since = changes?.since;
  const changeShown = !!since && since.diff.counts.breaking + since.diff.counts.dangerous > 0 && dismissedChange !== since.at;

  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, sideOpen ? 'shown' : 'hidden');
  }, [sideOpen]);

  // The status bar: what the schema holds.
  useEffect(() => {
    if (status === 'reading') onStatus?.('pending', []);
    else if (index) {
      const c = schemaCounts(index);
      onStatus?.('ok', [
        { kind: 'type', count: c.types },
        { kind: 'query', count: c.queries },
        ...(c.mutations ? [{ kind: 'mutation', count: c.mutations }] : []),
      ]);
    } else onStatus?.(status === 'failed' ? 'failed' : 'ok', []);
  }, [status, index, onStatus]);

  const openType = useCallback((type: string, field?: string) => {
    setDocs((list) => {
      const at = list.findIndex((d) => d.type === type);
      if (at >= 0) {
        const next = [...list];
        next[at] = { type, field };
        setShownDoc(at);
        return next;
      }
      setShownDoc(list.length);
      return [...list, { type, field }];
    });
    setHistory((h) => [...h.slice(-30), { type, field }]);
  }, []);

  const closeDoc = (i: number): void => {
    setDocs((list) => list.filter((_, j) => j !== i));
    setShownDoc((s) => (s === i ? -1 : s > i ? s - 1 : s));
  };

  const goBack = (): void => {
    const prev = history[history.length - 2];
    setHistory((h) => h.slice(0, -1));
    if (prev) openType(prev.type, prev.field);
    else setShownDoc(-1);
  };

  const addRoot = useCallback((kind: RootKind, field: string) => {
    setShownDoc(-1);
    counter.current?.addRootField(kind, field);
  }, []);

  const reload = useCallback(() => {
    schemaState.reload();
    refreshInfo();
    refreshTab();
  }, [schemaState, refreshInfo, refreshTab]);

  const libraryCall = useCallback(
    (work: Promise<unknown>, what: string) =>
      work.then(
        (l) => setLibrary(l as NonNullable<typeof library>),
        (err: unknown) => {
          report(err, { source: 'graphql', message: `Couldn’t ${what}`, toast: { title: `Couldn’t ${what}` } });
        },
      ),
    [report, setLibrary],
  );

  const openSaved = useCallback((op: { query: string; variables?: string; operationName?: string }) => {
    setShownDoc(-1);
    counter.current?.openOperation(op);
  }, []);

  // The command bar (the tab's crumbs and the search box): the page shown, and what the box finds here
  // (the schema's types and the saved operations, read when it opens).
  const placeType = shownDoc >= 0 ? (docs[shownDoc]?.type ?? null) : null;
  useReportPlace(
    'graphql',
    placeType
      ? { kind: 'Type', name: placeType }
      : shownDoc === -2
        ? { kind: '', name: 'Live' }
        : shownDoc === -3
          ? { kind: '', name: 'Start here' }
          : shownDoc === -4
            ? { kind: '', name: 'Schema' }
            : null,
  );
  const whereRef = useRef({ index, saved: library?.saved ?? [], openType, openSaved });
  useEffect(() => {
    whereRef.current = { index, saved: library?.saved ?? [], openType, openSaved };
  });
  const tabId = connection.id;
  useEffect(
    () =>
      registerTargets(tabId, () => {
        const { index: ix, saved, openType: open, openSaved: openOp } = whereRef.current;
        const out: WhereTarget[] = [];
        for (const o of saved)
          out.push({
            key: `gql-op:${o.id}`,
            title: o.name,
            detail: 'Saved operation',
            icon: 'graphql-operation',
            open: () => openOp({ query: o.query, ...(o.variables ? { variables: o.variables } : {}) }),
          });
        for (const t of ix?.types ?? [])
          out.push({ key: `gql-type:${t.name}`, title: t.name, detail: `Type · ${t.kind}`, icon: 'graphql-type', open: () => open(t.name) });
        return out;
      }),
    [tabId],
  );
  useEffect(
    () =>
      registerServerSearch(tabId, 'Search the schema', (text) => {
        setSearchText(text);
        setSearchOpen(true);
      }),
    [tabId],
  );

  // A subscription listened to (the counter's Listen): it opens in Live.
  const listen = useCallback(
    async (req: { query: string; variables: string; operationName?: string; name: string }) => {
      setShownDoc(-2);
      try {
        setLiveShown(await live.start(req));
      } catch (err) {
        report(err, { source: 'graphql', message: `Couldn’t listen to ${req.name}`, toast: { title: `Couldn’t listen to ${req.name}` } });
      }
    },
    [live, report],
  );
  const copy = useCallback(
    (value: string, what: string) => {
      electronAPI.copyText(value).then(
        () => notify.done(`Copied ${what}`),
        (err: unknown) => report(err, { source: 'graphql', message: `Couldn’t copy ${what}`, toast: { title: 'Couldn’t copy' } }),
      );
    },
    [notify, report],
  );
  const lives = live.list();
  const listening = lives.filter((l) => l.state === 'live' || l.state === 'connecting' || l.state === 'reconnecting').length;
  void liveVersion;

  // A workspace's .graphql file run here (Run on ▾ of its page), now and whenever one comes.
  const savedId = savedConnection?.id;
  useEffect(() => {
    if (!savedId) return;
    const take = (): void => {
      for (const r of takeRequests(savedId)) if (r.kind === 'graphql') openSaved({ query: r.query, ...(r.variables ? { variables: r.variables } : {}) });
    };
    const t = setTimeout(take, 0);
    const off = onRequests((id) => id === savedId && take());
    return () => {
      clearTimeout(t);
      off();
    };
  }, [savedId, openSaved]);

  // Lot ⑤: the registry linked to this saved connection, and whether a database is behind it.
  useEffect(() => {
    if (!savedId) return;
    let live = true;
    api.gqlRegistry().then(
      (v) => live && setRegistry(v),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, savedId]);
  useEffect(() => {
    if (settingsOpen) return;
    let live = true;
    api.gqlSettings().then(
      (s) => live && setSqlLinked(!!s.sqlLink),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, settingsOpen]);
  // The operations assistants proposed for this connection: taken when the tab opens and whenever one comes.
  useEffect(() => {
    if (!savedId) return;
    const take = (): void => {
      api.gqlAssistantTake().then(
        (items) => items.length && setProposals((p) => [...p, ...items.filter((i) => !p.some((x) => x.id === i.id))]),
        () => undefined,
      );
    };
    take();
    return electronAPI.onGqlAssistant((e) => e.connectionId === savedId && take());
  }, [api, savedId]);
  const usage = useCallback((type: string, fields: string[]) => api.gqlRegistryUsage(type, fields), [api]);
  const currentQuery = useCallback(() => counter.current?.currentText() ?? '', []);
  const openTable = useCallback(
    (type: string) => {
      api.gqlTableFor(type).then(
        (t) => {
          if (!t.table) {
            notify.done(`No table for ${type}`, t.note ?? 'No table of the linked database matches this type.');
            return;
          }
          runOnConnection(t.connectionId, { kind: 'table', ...(t.database ? { database: t.database } : {}), schema: t.table.schema, name: t.table.name });
        },
        (err: unknown) => report(err, { source: 'graphql', message: `Couldn’t find ${type}’s table`, toast: { title: `Couldn’t find ${type}’s table` } }),
      );
    },
    [api, notify, report],
  );
  const backend = useMemo(() => (schema ? backendOf(schema) : null), [schema]);
  const sqlConnections = useMemo(() => connections.filter((c) => (c.broker === 'sqlserver' || c.broker === 'postgres') && !c.unreadable), [connections]);

  // The tab's keys (not over a dialog, not in a hidden tab).
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent): void => {
      if (modalOpen()) return;
      const ctrl = e.ctrlKey || e.metaKey;
      // Ctrl K is the command bar's search box, whose last line opens this search too.
      if (ctrl && e.shiftKey && !e.altKey && e.code === 'KeyF') {
        e.preventDefault();
        setSearchText(undefined);
        setSearchOpen(true);
      } else if (ctrl && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSideOpen((v) => !v);
      } else if (ctrl && e.altKey && e.code === 'KeyR') {
        e.preventDefault();
        reload();
      } else if (e.key === 'F6' && !ctrl) {
        // The zones in turn: the sidebar, the counter.
        const zones = [document.querySelector<HTMLElement>(`[data-gql-zone="side-${connection.id}"] [role="treeitem"], [data-gql-zone="side-${connection.id}"] input`)];
        const sideHas = zones[0] && zones[0].closest(`[data-gql-zone="side-${connection.id}"]`)?.contains(document.activeElement);
        e.preventDefault();
        if (sideHas || !sideOpen) {
          setShownDoc(-1);
          counter.current?.focus();
        } else zones[0]?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, reload, connection.id, sideOpen]);

  const exportSdl = (): void => {
    if (schema) void saveFile(`${name.replace(/[^\w-]+/g, '_')}.graphql`, schemaSdl(schema), 'the schema as SDL');
  };
  const exportJson = (): void => {
    if (read?.introspection) void saveFile(`${name.replace(/[^\w-]+/g, '_')}.introspection.json`, JSON.stringify({ data: read.introspection }, null, 2), 'the introspection');
  };

  const sourceText = read
    ? `${read.borrowedFrom ? `Borrowed from ${read.borrowedFrom} · ` : ''}${read.source === 'introspection' ? 'Introspection' : read.source === 'introspection-legacy' ? 'Introspection (older server)' : read.source === 'sdl-file' ? `SDL from ${read.origin ?? 'a file'}` : read.source === 'registry' ? `Registry: ${read.origin ?? 'its stage'}` : `SDL from ${read.origin ?? 'an address'}`}${index ? ` · ${index.types.length.toLocaleString()} types` : ''} · read ${new Date(read.readAt).toLocaleTimeString()}`
    : status === 'reading'
      ? 'Reading the schema…'
      : 'No schema';

  return (
    <div className={styles.root}>
      <div className={styles.bar} role="toolbar" aria-label="GraphQL API">
        {crumbs ? (
          <TabCrumbs
            broker="graphql"
            menuTitle="The API: its connection"
            menu={
              <>
                {onEditConnection && (
                  <MenuItem icon={<Edit16Regular />} onClick={onEditConnection}>
                    Edit the connection…
                  </MenuItem>
                )}
                <MenuItem icon={<PlugDisconnected16Regular />} onClick={onDisconnect}>
                  Disconnect
                </MenuItem>
              </>
            }
          />
        ) : (
          <span className={styles.name}>
            <BrokerLogo broker="graphql" size={20} />
            {name}
          </span>
        )}
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <Button className={styles.cmd} appearance="subtle" size="small" icon={<ChevronDown12Regular />} iconPosition="after">
              Schema
            </Button>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<ArrowClockwise16Regular />} secondaryContent="Ctrl Alt R" onClick={reload}>
                Read it again
              </MenuItem>
              <MenuItem onClick={() => void schemaState.fromFile()}>From a file (.graphql, .json)…</MenuItem>
              <MenuItem onClick={() => setSdlAsk(true)}>From an address…</MenuItem>
              <MenuItem disabled={!registry} onClick={() => void schemaState.fromRegistry()}>
                {registry ? `From the registry (${REGISTRY_NAMES[registry.kind]} · ${registry.stage})` : 'From the registry'}
              </MenuItem>
              <MenuItem disabled={!savedConnection} onClick={() => setRegistryOpen(true)}>
                {registry ? 'The registry…' : 'Link a registry (Nitro, GraphOS, Hive)…'}
              </MenuItem>
              <MenuDivider />
              <MenuItem icon={<DocumentArrowDown16Regular />} disabled={!schema} onClick={exportSdl}>
                Export as SDL
              </MenuItem>
              <MenuItem disabled={!read?.introspection} onClick={exportJson}>
                Export the introspection (JSON)
              </MenuItem>
              <MenuDivider />
              <MenuItem disabled={!schema} onClick={() => openType('@directives')}>
                Directives
              </MenuItem>
              <MenuDivider />
              <MenuItem
                icon={<History16Regular />}
                onClick={() => {
                  setSchemaPage('since');
                  setShownDoc(-4);
                }}
              >
                What changed since the last read
              </MenuItem>
              <MenuItem
                icon={<BranchCompare16Regular />}
                disabled={!tab?.twins.length}
                onClick={() => {
                  setSchemaPage('twin');
                  setShownDoc(-4);
                }}
              >
                DEV ↔ PROD: compare with a twin
              </MenuItem>
              <MenuItem
                disabled={!tab?.twins.length}
                onClick={() => {
                  setSchemaPage('borrow');
                  setShownDoc(-4);
                }}
              >
                Borrow a twin’s schema…
              </MenuItem>
            </MenuList>
          </MenuPopover>
        </Menu>
        <span className={styles.source} title={sourceText} data-shrink>
          {sourceText}
        </span>
        <span className={styles.sep} />
        <Button className={styles.searchBtn} data-shrink appearance="outline" size="small" icon={<Search16Regular />} disabled={!index} onClick={() => setSearchOpen(true)}>
          Search the schema
          <ShortcutKey keys="Ctrl Shift F" className={styles.kbd} bare />
        </Button>
        <span className={styles.spacer} />
        <Tooltip content={sideOpen ? 'Hide the sidebar (Ctrl B)' : 'Show the sidebar (Ctrl B)'} relationship="label">
          <Button appearance="subtle" size="small" icon={<PanelLeft16Regular />} onClick={() => setSideOpen((v) => !v)} />
        </Tooltip>
        {info?.pass && (
          <Popover withArrow>
            <PopoverTrigger disableButtonEnhancement>
              <Button className={styles.cmd} appearance="subtle" size="small" icon={<TicketDiagonal16Regular />} aria-label="Token">
                <span className={styles.label}>Token</span>
              </Button>
            </PopoverTrigger>
            <PopoverSurface className={styles.passSurface}>
              <BoardingPassCard pass={info.pass} gate={info.host} />
            </PopoverSurface>
          </Popover>
        )}
        <Tooltip content="Start here: a tour of six stops traced from the schema, and the coverage ticket" relationship="description">
          <Button className={styles.cmd} appearance="subtle" size="small" icon={<Receipt16Regular />} onClick={() => setShownDoc(-3)} aria-label="Tour">
            <span className={styles.label}>Tour</span>
          </Button>
        </Tooltip>
        <Tooltip content={lives.length ? `Live: ${listening} listening, each its own connection` : 'Live: subscriptions arrive here like messages'} relationship="description">
          <Button className={styles.cmd} appearance="subtle" size="small" icon={<Live16Regular />} onClick={() => setShownDoc(-2)} aria-label="Live">
            <span className={styles.label}>Live</span>
            {listening > 0 && (
              <Badge size="small" appearance="filled" color="success" style={{ marginLeft: '6px' }}>
                {listening}
              </Badge>
            )}
          </Button>
        </Tooltip>
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <Tooltip content="Live, trace, persisted queries, trusted documents" relationship="label">
              <Button appearance="subtle" size="small" icon={<Settings16Regular />} />
            </Tooltip>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<Settings16Regular />} onClick={() => setSettingsOpen(true)}>
                Live, trace and persisted queries…
              </MenuItem>
              <MenuItem icon={<ShieldCheckmark16Regular />} onClick={() => setTrustedOpen(true)}>
                Trusted documents…
              </MenuItem>
              <MenuItem disabled={!savedConnection} onClick={() => setRegistryOpen(true)}>
                The API’s registry…
              </MenuItem>
              {FEATURE_STANDBY && (
                <MenuItem disabled={!savedConnection} onClick={() => setStandbyOpen(true)}>
                  Send to Claude Code…
                </MenuItem>
              )}
            </MenuList>
          </MenuPopover>
        </Menu>
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <Button className={styles.cmd} appearance="subtle" size="small" icon={<History16Regular />} aria-label="History">
              <span className={styles.label}>History</span>
            </Button>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<History16Regular />} onClick={() => setHistoryOpen(true)}>
                Operations run (30 days)
              </MenuItem>
              <MenuItem icon={<Notebook16Regular />} onClick={() => setJournalOpen(true)}>
                Journal of changes
              </MenuItem>
              <MenuItem onClick={() => setExchangesOpen(true)}>Exchanges (HTTP, this session)</MenuItem>
              <MenuDivider />
              <MenuItem onClick={() => setValuesOpen(true)}>Values ({'{{vName}}'})…</MenuItem>
              <MenuItem disabled={!savedConnection} onClick={() => setTwinsOpen(true)}>
                Twins of this API…
              </MenuItem>
            </MenuList>
          </MenuPopover>
        </Menu>
        {!crumbs && onEditConnection && (
          <Tooltip content="Edit the connection" relationship="label">
            <Button appearance="subtle" size="small" icon={<Edit16Regular />} onClick={onEditConnection} />
          </Tooltip>
        )}
        {!crumbs && (
          <Tooltip content="Disconnect" relationship="label">
            <Button appearance="subtle" size="small" icon={<PlugDisconnected16Regular />} onClick={onDisconnect} />
          </Tooltip>
        )}
      </div>
      <div className={styles.body}>
        {sideOpen && (
          <div className={styles.side} style={{ width: `min(${sidebar.width}px, 40%)` }} data-gql-zone={`side-${connection.id}`}>
            <ZoneBoundary title="The schema couldn’t be shown" zone="the sidebar">
              <GraphqlSidebar
                index={index}
                reading={status === 'reading'}
                openType={shownDoc >= 0 ? (docs[shownDoc]?.type ?? null) : null}
                onOpenType={openType}
                onAdd={addRoot}
                onSearch={() => setSearchOpen(true)}
                width={sidebar.width}
                saved={library?.saved ?? []}
                onOpenSaved={(o: GraphqlSavedOperation) => openSaved({ query: o.query, ...(o.variables ? { variables: o.variables } : {}) })}
                onDeleteSaved={(o: GraphqlSavedOperation) => void libraryCall(api.gqlDeleteOperation(o.id), 'take the operation out')}
              />
            </ZoneBoundary>
            <div className={styles.resizer} onMouseDown={sidebar.startResize} role="separator" aria-orientation="vertical" aria-label="Resize the sidebar" />
          </div>
        )}
        <div className={styles.main}>
          {status === 'failed' && (
            <MessageBar className={styles.banner} intent="warning" layout="multiline">
              <MessageBarBody>
                <MessageBarTitle>No schema</MessageBarTitle>
                {error?.message ?? 'The schema couldn’t be read.'} The ticket, completion and checks wait for one; Text and Run work without.
              </MessageBarBody>
              <MessageBarActions>
                <Button size="small" onClick={() => void schemaState.fromFile()}>
                  From a file…
                </Button>
                <Button size="small" onClick={() => setSdlAsk(true)}>
                  From an address…
                </Button>
                <Button size="small" onClick={reload}>
                  Read again
                </Button>
                {registry && (
                  <Button size="small" appearance="primary" onClick={() => void schemaState.fromRegistry()}>
                    From the registry ({registry.stage})
                  </Button>
                )}
                {(tab?.twins ?? []).slice(0, 2).map((t) => (
                  <Button key={t.savedId} size="small" appearance="primary" onClick={() => void schemaState.borrow(t.savedId)}>
                    Borrow {t.label}’s schema
                  </Button>
                ))}
              </MessageBarActions>
            </MessageBar>
          )}
          {changeShown && since && (
            <MessageBar className={styles.banner} intent={since.diff.counts.breaking ? 'warning' : 'info'} layout="multiline">
              <MessageBarBody>
                <MessageBarTitle>The schema changed since {new Date(since.before).toLocaleString()}</MessageBarTitle>
                {diffWords(since.diff)}. {savedWords(since.diff)}
              </MessageBarBody>
              <MessageBarActions>
                <Button
                  size="small"
                  appearance="primary"
                  onClick={() => {
                    setSchemaPage('since');
                    setShownDoc(-4);
                    setDismissedChange(since.at);
                  }}
                >
                  See what changed
                </Button>
                <Button size="small" onClick={() => setDismissedChange(since.at)}>
                  Not now
                </Button>
              </MessageBarActions>
            </MessageBar>
          )}
          <ProposalsBar
            items={proposals}
            onOpen={(p) => {
              setProposals((list) => list.filter((x) => x.id !== p.id));
              openSaved({ query: p.query, ...(p.variables ? { variables: p.variables } : {}), ...(p.name ? { operationName: p.name } : {}) });
            }}
            onDismiss={(id) => setProposals((list) => list.filter((x) => x.id !== id))}
          />
          {(docs.length > 0 || lives.length > 0 || shownDoc < -1) && (
            <div className={styles.docTabs} role="tablist" aria-label="Pages">
              <button type="button" role="tab" aria-selected={shownDoc === -1} className={mergeClasses(styles.docTab, shownDoc === -1 && styles.docTabOn)} onClick={() => setShownDoc(-1)}>
                Counter
              </button>
              <button type="button" role="tab" aria-selected={shownDoc === -2} className={mergeClasses(styles.docTab, shownDoc === -2 && styles.docTabOn)} onClick={() => setShownDoc(-2)}>
                <Live16Regular />
                Live {listening > 0 ? listening : ''}
              </button>
              {shownDoc === -3 && (
                <button type="button" role="tab" aria-selected className={mergeClasses(styles.docTab, styles.docTabOn)}>
                  <Receipt16Regular />
                  Start here
                </button>
              )}
              {shownDoc === -4 && (
                <button type="button" role="tab" aria-selected className={mergeClasses(styles.docTab, styles.docTabOn)}>
                  Schema
                </button>
              )}
              {docs.map((d, i) => (
                <button key={d.type} type="button" role="tab" aria-selected={shownDoc === i} className={mergeClasses(styles.docTab, shownDoc === i && styles.docTabOn)} onClick={() => setShownDoc(i)}>
                  {d.type === '@directives' ? 'Directives' : d.type}
                  <span
                    className={styles.close}
                    role="button"
                    aria-label={`Close ${d.type}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      closeDoc(i);
                    }}
                  >
                    <Dismiss12Regular />
                  </span>
                </button>
              ))}
            </div>
          )}
          <div style={{ display: shownDoc === -1 ? 'flex' : 'none', flex: 1, minHeight: 0 }}>
            <ZoneBoundary title="The counter couldn’t be shown" zone="the counter">
              <GraphqlCounter
                ref={counter}
                docKey={savedConnection?.id}
                api={api}
                schema={schema}
                info={info}
                apiName={connection.namespace ?? name}
                active={active && shownDoc === -1}
                initial={initial}
                onOpenType={openType}
                tab={tab}
                onRan={ran}
                onRefused={read?.borrowedFrom ? noteRefused : undefined}
                onSave={(op) =>
                  libraryCall(api.gqlSaveOperation(op), 'save the operation').then(() => notify.done(`Saved ${op.name}`, 'Kept with this connection, encrypted on this computer: Saved, in the sidebar.'))
                }
                onDeclareTwins={() => setTwinsOpen(true)}
                sessionId={connection.id}
                onListen={listen}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            </ZoneBoundary>
          </div>
          {shownDoc === -2 && (
            <ZoneBoundary title="Live couldn’t be shown" zone="Live">
              <GraphqlLive
                store={live}
                version={liveVersion}
                shown={liveShown}
                onShow={setLiveShown}
                onCopy={copy}
                onOpenInCounter={(sub) => openSaved({ query: sub.query, ...(sub.variables ? { variables: sub.variables } : {}), ...(sub.operationName ? { operationName: sub.operationName } : {}) })}
                onNew={() => setShownDoc(-1)}
                connections={connections}
                onResendEvent={setResendEvent}
              />
            </ZoneBoundary>
          )}
          {shownDoc === -3 && (
            <ZoneBoundary title="The tour couldn’t be shown" zone="the tour">
              <GraphqlTour
                api={api}
                sessionId={connection.id}
                schema={schema}
                name={name}
                prod={prod}
                coverage={coverage}
                onCoverage={(c) => {
                  setCoverage(c);
                  if (c.tourHidden) setShownDoc(-1);
                }}
                onRan={ran}
                onOpenInCounter={openSaved}
                onSaveAll={async (ops) => {
                  for (const op of ops) await libraryCall(api.gqlSaveOperation(op), 'save the tour’s operations');
                  notify.done(`Saved ${ops.length} operations`, 'In Saved, in the sidebar: Tour · …');
                }}
              />
            </ZoneBoundary>
          )}
          {shownDoc === -4 && (
            <ZoneBoundary title="The schema’s page couldn’t be shown" zone="the schema’s page">
              <GraphqlSchemaChanges
                key={schemaPage}
                initial={schemaPage}
                api={api}
                tab={tab}
                changes={changes}
                {...(read?.borrowedFrom ? { borrowedFrom: read.borrowedFrom } : {})}
                refused={refused}
                saved={library?.saved ?? []}
                onOpenSaved={(o) => openSaved({ query: o.query, ...(o.variables ? { variables: o.variables } : {}) })}
                onBorrow={(id) => void schemaState.borrow(id)}
                onReload={reload}
                registry={registry}
                onFromRegistry={() => void schemaState.fromRegistry()}
              />
            </ZoneBoundary>
          )}
          {shownDoc >= 0 && docs[shownDoc] && schema && index && (
            <ZoneBoundary title="The type’s page couldn’t be shown" zone="the type’s page">
              <GraphqlTypePage
                schema={schema}
                index={index}
                typeName={docs[shownDoc].type}
                field={docs[shownDoc].field}
                onOpen={openType}
                onBack={history.length > 1 ? goBack : undefined}
                onAdd={addRoot}
                {...(sqlLinked ? { onOpenTable: openTable } : {})}
                {...(registry ? { usage } : {})}
              />
            </ZoneBoundary>
          )}
        </div>
      </div>
      <GraphqlSearch open={searchOpen} index={index} initialText={searchText} onClose={() => setSearchOpen(false)} onOpen={openType} onAdd={addRoot} />
      <GraphqlExchanges open={exchangesOpen} api={api} onClose={() => setExchangesOpen(false)} />
      <HistoryDialog
        open={historyOpen}
        library={library}
        onClose={() => setHistoryOpen(false)}
        onOpen={(h) => {
          setHistoryOpen(false);
          openSaved({ query: h.query, ...(h.variables ? { variables: h.variables } : {}), ...(h.operationName ? { operationName: h.operationName } : {}) });
        }}
        onClear={() => void libraryCall(api.gqlClearHistory(), 'clear the history')}
        onKeepAnswers={(on) => void libraryCall(api.gqlKeepAnswers(on), 'change the history')}
      />
      <JournalDialog
        open={journalOpen}
        api={api}
        name={name}
        onClose={() => setJournalOpen(false)}
        onOpen={(e) => {
          setJournalOpen(false);
          openSaved({ query: e.query, ...(e.variables ? { variables: e.variables } : {}), ...(e.operationName ? { operationName: e.operationName } : {}) });
        }}
      />
      <SettingsDialog open={settingsOpen} api={api} onClose={() => setSettingsOpen(false)} sqlConnections={sqlConnections} {...(backend ? { backend: BACKEND_NAMES[backend.kind] } : {})} />
      <TrustedDialog open={trustedOpen} api={api} onClose={() => setTrustedOpen(false)} onOpen={openSaved} registry={registry} />
      <RegistryDialog open={registryOpen} api={api} onClose={() => setRegistryOpen(false)} onChanged={setRegistry} />
      <ResendEventDialog eventText={resendEvent} connections={connections} onClose={() => setResendEvent(null)} />
      {FEATURE_STANDBY && <StandbyDialog open={standbyOpen} api={api} getQuery={currentQuery} onClose={() => setStandbyOpen(false)} />}
      <ValuesDialog open={valuesOpen} library={library} onClose={() => setValuesOpen(false)} onSave={(values) => libraryCall(api.gqlSetValues(values), 'save the values')} />
      <TwinsDialog
        open={twinsOpen}
        tab={tab}
        connections={connections}
        onClose={() => setTwinsOpen(false)}
        onSave={(ids) =>
          api.gqlSetTwins(ids).then(setTab, (err: unknown) => {
            report(err, { source: 'graphql', message: 'Couldn’t save the twins', toast: { title: 'Couldn’t save the twins' } });
          })
        }
      />
      <Dialog open={sdlAsk} onOpenChange={(_, d) => !d.open && setSdlAsk(false)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>A schema at an address</DialogTitle>
            <DialogContent>
              <Field label="The SDL’s address (or an introspection JSON’s)" hint="The token goes along only when it is the API’s own origin.">
                <Input value={sdlUrl} onChange={(_, d) => setSdlUrl(d.value)} placeholder="https://api.contoso.com/schema.graphql" />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setSdlAsk(false)}>Cancel</Button>
              <Button
                appearance="primary"
                disabled={!/^https?:\/\//i.test(sdlUrl.trim())}
                onClick={() => {
                  setSdlAsk(false);
                  void schemaState.fromUrl(sdlUrl.trim());
                }}
              >
                Read it
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
