// A SQL Server or PostgreSQL connection's tab (decisions 2A, 3A, 5A, 6A): Ridestack's frame (a
// command bar, the tree at the left, the view, the status bar's totals), its own chunk. Lot 1
// reads: tables page by key, their structure, relations and DDL, names searched, and the
// console, which sends only what can't change anything. Lot 3: what an AI assistant charts or
// profiles for this saved connection opens in the console (sql:assistant), and the overview
// holds the connection's board of pinned charts. Lot 4: the Model (schema modelling, the
// migration ticket, DEV ↔ PROD), an assistant's proposed migration landing in its ticket, and
// what a workspace asks of this connection (Run on ▾: a query or a migration file in the console).
// Lot 5: the server's Activity (sessions, traffic jams, the guarded kill) and Health (stickers).
// Lot 6: the schema's metro map (8A) and the message tables (10A), opened as the tab's queues:
// the tab's own command bar and message views take the main area, as a storage account's queues.
import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Skeleton, SkeletonItem, makeStyles, tokens } from '@fluentui/react-components';
import {
  ArrowClockwise20Regular,
  ChevronDown12Regular,
  Edit16Regular,
  PlugDisconnected16Regular,
  Search16Regular,
  WindowConsole20Regular,
  BookOpen16Regular,
  DiagramRegular,
  Map20Regular,
} from '@fluentui/react-icons';
import type { ConnectionEnvironment, SavedConnection, SqlAssistantItem, SqlDatabase, SqlModelChange, SqlObjectKind, SqlServerInfo } from '../../../shared/types';
import type { StorageQueues } from '../storage/StorageWorkspace';
import type { AppError } from '../../../shared/errors';
import type { ConnectionTab } from '../../hooks/useConnection';
import type { SidebarLayout } from '../ConnectionWorkspace';
import { useErrors } from '../../hooks/useErrors';
import { registerServerSearch, registerTargets, useReportPlace, type PlaceEntity, type WhereTarget } from '../../whereRegistry';
import { TabCrumbs, useCrumbsShown } from '../TabCrumbs';
import { useNotify } from '../../hooks/useNotify';
import { BetaBadge, BrokerLogo } from '../../brokers/BrokerIdentity';
import { LoadError } from '../LoadError';
import { ZoneBoundary } from '../ZoneBoundary';
import { electronAPI } from '../../electronApi';
import { SqlTree } from './SqlTree';
import { SqlOverview } from './SqlOverview';
import { SqlObjectView } from './SqlObjectView';
import { SqlSearch } from './SqlSearch';
import type { ConsoleRequest } from './SqlConsole';
import { SqlConsoles, type ObjectDocs } from './SqlConsoles';
import { closeObjectTab, moveObjectTab, objectTabId, openObjectTab, pinObjectTab, type ObjectTab } from './sqlObjectTabs';
import { onCatalogsForgotten } from './sqlCatalogCache';
import { SqlTabContext, bindSqlApi, useSqlCaches, useSqlOperations, type SqlActivityFocus, type SqlSelection, type SqlTab } from './useSql';
import type { StatusOperation } from '../StatusBar';
import type { SqlTreeQueues } from './SqlTree';
import { onRequests, takeRequests } from './sqlRequests';
import { addProposal } from './valueMaps';
import { ShortcutKey } from '../ShortcutKey';

// What is shown on demand loads on demand, each in a chunk of its own (the console, the tree, the
// search and the overview, which the first paint and the keyboard need, stay in this one).
const SqlJournal = lazy(() => import('./SqlJournal').then((m) => ({ default: m.SqlJournal })));
const SqlModel = lazy(() => import('./SqlModel').then((m) => ({ default: m.SqlModel })));
const SqlActivityView = lazy(() => import('./SqlActivity').then((m) => ({ default: m.SqlActivityView })));
const SqlHealthView = lazy(() => import('./SqlHealth').then((m) => ({ default: m.SqlHealthView })));
const SqlMetro = lazy(() => import('./SqlMetro').then((m) => ({ default: m.SqlMetro })));

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0, overflow: 'hidden' },
  bar: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    height: '44px',
    padding: '0 8px',
    flexShrink: 0,
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    '& > *': { flexShrink: 0 },
  },
  cmd: { fontWeight: tokens.fontWeightRegular },
  sep: { width: '1px', height: '20px', margin: '0 6px', backgroundColor: tokens.colorNeutralStroke2 },
  searchBtn: {
    flex: '1 1 320px',
    flexShrink: 1,
    maxWidth: '520px',
    minWidth: '160px',
    justifyContent: 'flex-start',
    fontWeight: tokens.fontWeightRegular,
    color: tokens.colorNeutralForeground4,
  },
  kbd: {
    marginLeft: 'auto',
    padding: '0 5px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderBottomWidth: '2px',
    borderRadius: tokens.borderRadiusMedium,
    fontSize: '11px',
    color: tokens.colorNeutralForeground3,
  },
  spacer: { flex: 1, minWidth: 0 },
  body: { display: 'flex', flex: 1, minHeight: 0 },
  side: { flexShrink: 0, minHeight: 0, position: 'relative' },
  resizer: { position: 'absolute', top: 0, right: '-2px', width: '4px', height: '100%', cursor: 'col-resize', zIndex: 1 },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden', backgroundColor: tokens.colorNeutralBackground1 },
  hidden: { display: 'none' },
});

interface Props {
  connection: ConnectionTab;
  active: boolean;
  savedConnection?: SavedConnection;
  environment?: ConnectionEnvironment;
  sidebar: SidebarLayout;
  onStatus?: (reach: 'pending' | 'ok' | 'failed', counts: { kind: string; count: number }[]) => void;
  onOperation?: (operation: StatusOperation | null) => void;
  onEditConnection?: () => void;
  onDisconnect: () => void;
  /** The message tables, as the tab's queues (lot 6): its command bar and message views. */
  queues?: StorageQueues;
}

const objectSelection = (t: ObjectTab): SqlSelection => ({ kind: 'object', database: t.database, schema: t.schema, name: t.name, objectKind: t.objectKind });

// Constants, so the parts that skip a render when their props are the same do skip it.
const OVERVIEW: SqlSelection = { kind: 'overview' };
const CONSOLE: SqlSelection = { kind: 'console' };
const MODEL: SqlSelection = { kind: 'model' };
const MAP: SqlSelection = { kind: 'map' };
const NO_DATABASES: SqlDatabase[] = [];

function modalOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]') !== null;
}

function PartLoading({ label }: { label: string }) {
  return (
    <Skeleton aria-label={label} style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <SkeletonItem size={28} style={{ width: '40%' }} />
      <SkeletonItem size={16} />
      <SkeletonItem size={16} style={{ width: '70%' }} />
    </Skeleton>
  );
}

function SqlWorkspaceView({ connection, active, savedConnection, environment, sidebar, onStatus, onOperation, onEditConnection, onDisconnect, queues }: Props) {
  const styles = useStyles();
  const crumbs = useCrumbsShown();
  const { report } = useErrors();
  const notify = useNotify();
  const api = useMemo(() => bindSqlApi(connection.id), [connection.id]);
  // The operations go to the status bar through `onOperation`: they never render this tab.
  const { runOp, trackOp } = useSqlOperations(api, onOperation);
  const caches = useSqlCaches(runOp);
  const [server, setServer] = useState<SqlServerInfo | null>(null);
  const [databases, setDatabases] = useState<SqlDatabase[] | null>(null);
  const [loadError, setLoadError] = useState<AppError | null>(null);
  const [selection, setPicked] = useState<SqlSelection>({ kind: 'overview' });
  // The tables, views and routines opened, as tabs beside the console's queries (a click opens the
  // preview, a double-click keeps it). A table with changes waiting in its ticket is never replaced.
  const [objectTabs, setObjectTabs] = useState<ObjectTab[]>([]);
  const { tickets } = caches;
  const hasTicket = useCallback((t: ObjectTab): boolean => (tickets.get([t.database, t.schema, t.name].join('\u0000'))?.length ?? 0) > 0, [tickets]);
  // A message table open as a queue takes the main area; anything else picked closes it.
  const queueOpen = queues?.selected ?? null;
  const closeQueue = queues?.close;
  const setSelection = useCallback(
    (s: SqlSelection): void => {
      closeQueue?.();
      if (s.kind === 'object') setObjectTabs((list) => openObjectTab(list, s, hasTicket));
      setPicked(s);
    },
    [closeQueue, hasTicket],
  );
  const pinObject = useCallback(
    (s: SqlSelection): void => {
      setSelection(s);
      if (s.kind === 'object') setObjectTabs((list) => pinObjectTab(list, objectTabId(s)));
    },
    [setSelection],
  );
  // The map stays mounted once opened: its trip survives a look at a table.
  const [mapOpened, setMapOpened] = useState(false);
  // The console stays mounted once opened: its text and results survive a look at a table.
  const [consoleOpened, setConsoleOpened] = useState(false);
  const [consoleRequest, setConsoleRequest] = useState<ConsoleRequest | null>(null);
  // The Model stays mounted once opened too: its ticket survives a look at a table (lot 4).
  const [modelOpened, setModelOpened] = useState(false);
  const [proposal, setProposal] = useState<(SqlAssistantItem & { taken: number }) | null>(null);
  const [reads, setReads] = useState(0);
  // The Model applied a migration: the map reads the schema again the next time it shows.
  const [schemaChanges, setSchemaChanges] = useState(0);
  const onSchemaChange = useCallback(() => setSchemaChanges((n) => n + 1), []);
  // So does a change the console applied (a CREATE TABLE run in a panel).
  useEffect(() => onCatalogsForgotten(api, onSchemaChange), [api, onSchemaChange]);
  const [searchSeed, setSearchSeed] = useState<{ text: string; seq: number }>({ text: '', seq: 0 });
  const [expandRequest, setExpandRequest] = useState<{ database: string; at: number } | null>(null);
  const openSearch = useCallback(
    (initialText = '') => {
      setSearchSeed((s) => ({ text: initialText, seq: s.seq + 1 }));
      setSelection({ kind: 'search' });
    },
    [setSelection],
  );
  const openDatabase = useCallback((database: string) => setExpandRequest({ database, at: Date.now() }), []);
  const showOverview = useCallback(() => setSelection(OVERVIEW), [setSelection]);
  // The environment has rules for database changes (17A): the Journal shows.
  const [rulesOn, setRulesOn] = useState(false);
  useEffect(() => {
    let live = true;
    api.sqlAssess({ kind: 'console', database: '', text: '' }).then(
      (a) => live && setRulesOn(a.on),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, reads]);
  const engine = connection.broker === 'postgres' ? 'postgres' : 'sqlserver';

  const { reset } = caches;
  const connectLabel = savedConnection?.label ?? connection.namespace ?? 'SQL';
  useEffect(() => {
    let live = true;
    onStatus?.('pending', []);
    reset();
    runOp({ verb: 'Connecting', label: connectLabel }, (opApi) => Promise.all([opApi.sqlInfo(), opApi.sqlDatabases()])).then(
      ([i, d]) => {
        if (!live) return;
        setServer(i);
        setDatabases(d);
        setLoadError(null);
        onStatus?.('ok', [{ kind: 'database', count: d.filter((x) => !x.system || x.current).length }]);
      },
      (err: unknown) => {
        if (!live) return;
        setLoadError(report(err, { source: 'sql', message: 'Couldn’t read the server' }));
        onStatus?.('failed', []);
      },
    );
    return () => {
      live = false;
    };
  }, [runOp, connectLabel, reads, report, onStatus, reset]);

  const openActivity = useCallback((focus: SqlActivityFocus) => setSelection({ kind: 'activity', focus }), [setSelection]);
  // Changes only with the server: the lists the tree reads and the operations are not in it.
  const tab: SqlTab = useMemo(
    () => ({
      api,
      server,
      openActivity,
      table: caches.table,
      objects: caches.objects,
      objectsStore: caches.objectsStore,
      ensureObjects: caches.ensureObjects,
      tickets: caches.tickets,
      runOp,
      trackOp,
    }),
    [api, server, openActivity, caches.table, caches.objects, caches.objectsStore, caches.ensureObjects, caches.tickets, runOp, trackOp],
  );

  const copy = useCallback(
    (text: string, what: string) => {
      electronAPI.copyText(text).then(
        () => notify.done(`Copied ${what}`),
        (err: unknown) => report(err, { source: 'sql', message: `Couldn’t copy ${what}`, toast: { title: 'Couldn’t copy' } }),
      );
    },
    [notify, report],
  );

  const openConsole = useCallback((request?: ConsoleRequest) => {
    setConsoleOpened(true);
    if (request) setConsoleRequest(request);
    setSelection(CONSOLE);
  }, [setSelection]);
  const openBlankConsole = useCallback(() => openConsole(), [openConsole]);
  const query = useCallback((database: string, text: string) => openConsole({ database, text, at: Date.now() }), [openConsole]);
  const openModel = useCallback(() => {
    setModelOpened(true);
    setSelection(MODEL);
  }, [setSelection]);
  const openMap = useCallback(() => {
    setMapOpened(true);
    setSelection(MAP);
  }, [setSelection]);

  // The row of tabs over the console (SqlConsoles): the queries, then the objects opened.
  const selectedObject = selection.kind === 'object' ? selection : null;
  const selectedObjectId = selectedObject ? objectTabId(selectedObject) : null;
  const showQuery = useCallback((): void => {
    if (selection.kind !== 'console') setSelection(CONSOLE);
  }, [selection.kind, setSelection]);
  const showObject = useCallback(
    (id: string): void => {
      const t = objectTabs.find((x) => x.id === id);
      if (t) setSelection(objectSelection(t));
    },
    [objectTabs, setSelection],
  );
  const closeObject = useCallback(
    (id: string): void => {
      const { tabs, next } = closeObjectTab(objectTabs, id);
      setObjectTabs(tabs);
      if (selectedObjectId !== id) return;
      // The tab that takes its place, else the queries.
      setSelection(next ? objectSelection(next) : CONSOLE);
    },
    [objectTabs, selectedObjectId, setSelection],
  );
  const pinObjectById = useCallback((id: string): void => setObjectTabs((list) => pinObjectTab(list, id)), []);
  const moveObject = useCallback((id: string, to: number): void => setObjectTabs((list) => moveObjectTab(list, id, to)), []);
  // Suggest an index (the map), an index of Optimize (8A): the changes go into the Model's ticket, never applied from here.
  const savedIdForProposal = savedConnection?.id ?? '';
  const propose = useCallback(
    (database: string, change: SqlModelChange | SqlModelChange[], title: string, client = 'The map') => {
      const at = Date.now();
      const changes = Array.isArray(change) ? change : [change];
      setProposal({ id: `${client === 'The map' ? 'map' : 'optimize'}:${at}`, kind: 'migration', connectionId: savedIdForProposal, database, sql: '', title, client, aggregatesOnly: false, changes, at, taken: at });
      openModel();
    },
    [savedIdForProposal, openModel],
  );
  const proposeFromOptimize = useCallback((database: string, changes: SqlModelChange[], title: string) => propose(database, changes, title, 'Optimize'), [propose]);
  const queueSelectedId = queueOpen?.id ?? null;
  const queueOpenNode = queues?.open;
  const queueNodes = queues?.entities ?? null;
  const queueRelist = queues?.onRetry;
  const queueTree: SqlTreeQueues | undefined = useMemo(
    () => (queueOpenNode && queueRelist ? { selectedId: queueSelectedId, open: queueOpenNode, nodes: queueNodes, relist: queueRelist, generation: reads } : undefined),
    [queueSelectedId, queueOpenNode, queueNodes, queueRelist, reads],
  );

  // What assistants sent for this saved connection (lot 3): taken once the server is read, then
  // whenever main says more came. The last one opens in the console; a reading comes alone.
  const savedId = savedConnection?.id;
  const ready = server !== null;
  useEffect(() => {
    if (!savedId || !ready) return;
    let live = true;
    const take = (): void => {
      api.sqlAssistantTake().then(
        (items) => {
          if (!live || items.length === 0) return;
          // A proposed migration goes into the Model's ticket; a chart or statistics into the console.
          const migration = items.filter((i) => i.kind === 'migration').pop();
          if (migration) {
            setProposal({ ...migration, taken: Date.now() });
            openModel();
            if (!active) notify.done(`${migration.client} proposed a migration in ${savedConnection?.label ?? 'a SQL tab'}`, 'It is in the Model’s ticket: nothing is applied.');
          }
          // A proposed value mapping waits for its table's Data tab, which opens on it (nothing is kept before the user accepts).
          for (const m of items) {
            if (m.kind !== 'mapping' || !m.mapping) continue;
            const t = m.mapping.target;
            addProposal({ target: t, map: m.mapping.map, client: m.client, id: m.id, ...(m.mapping.why ? { why: m.mapping.why } : {}) });
            pinObject({ kind: 'object', database: t.database, schema: t.schema, name: t.table, objectKind: 'table' });
            if (!active) notify.done(`${m.client} proposed labels for ${t.table}.${t.column} in ${savedConnection?.label ?? 'a SQL tab'}`, 'They show in the table’s Data tab: nothing is kept until you accept them.');
          }
          const charts = items.filter((i) => i.kind !== 'migration' && i.kind !== 'mapping');
          const last = charts[charts.length - 1];
          if (!last) return;
          openConsole({ database: last.database, text: last.sql, at: Date.now(), item: last });
          if (!active) notify.done(`${last.client} ${last.kind === 'chart' ? 'drew a chart' : 'made statistics'} in ${savedConnection?.label ?? 'a SQL tab'}`, 'It is in the tab’s console.');
        },
        () => undefined,
      );
    };
    take();
    const off = electronAPI.onSqlAssistant((e) => {
      if (e.connectionId === savedId) take();
    });
    return () => {
      live = false;
      off();
    };
    // Taken again only when the tab is on another connection or reconnects; `active` and the label only word a notice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, savedId, ready, openConsole, openModel, pinObject]);

  // What another part of the window asks of this connection (lot 4): a workspace's Run on ▾, the Model's DEV ↔ PROD.
  const defaultDb = server?.database;
  useEffect(() => {
    if (!savedId || !defaultDb) return;
    const take = (): void => {
      for (const r of takeRequests(savedId)) {
        if (r.kind === 'model') openModel();
        // GraphQL lot ⑤ (15A): a type's table, from the API in front of this database.
        else if (r.kind === 'table') pinObject({ kind: 'object', database: r.database ?? defaultDb, schema: r.schema, name: r.name, objectKind: 'table' });
        else if (r.kind === 'console') openConsole({ ...r.request, database: r.request.database ?? defaultDb, at: Date.now() });
      }
    };
    take();
    return onRequests((id) => id === savedId && take());
  }, [savedId, defaultDb, openConsole, openModel, pinObject]);

  // Ctrl Shift F searches the server, Ctrl Shift N opens the console, Ctrl N a new query tab (as
  // SSMS; the console's first tab when it isn't open yet): while this tab is shown, no dialog open
  // (Ctrl K is the command bar's box, whose last line opens this search too).
  const [newQueryAt, setNewQueryAt] = useState<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent): void => {
      if (modalOpen()) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (ctrl && e.shiftKey && !e.altKey && key === 'f') {
        e.preventDefault();
        openSearch();
      } else if (ctrl && e.shiftKey && key === 'n') {
        e.preventDefault();
        openConsole();
      } else if (ctrl && !e.shiftKey && !e.altKey && key === 'n') {
        e.preventDefault();
        if (consoleOpened) setNewQueryAt(Date.now());
        openConsole();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, consoleOpened, openConsole, openSearch]);

  const label = savedConnection?.label ?? server?.server ?? 'Server';

  // The command bar (2A, 4A): what the crumbs say, what the box finds (the objects the tree has
  // listed, read when it opens), and its last line, this tab's own search.
  useReportPlace('sql', placeOf(selection));
  const tabId = connection.id;
  const objectsStore = caches.objectsStore;
  const pickRef = useRef(setSelection);
  useEffect(() => {
    pickRef.current = setSelection;
  });
  useEffect(
    () =>
      registerTargets(tabId, () => {
        const out: WhereTarget[] = [];
        for (const [database, list] of Object.entries(objectsStore.get())) {
          if (list.state !== 'read') continue;
          for (const o of list.objects) {
            out.push({
              key: `sql:${database}\u0000${o.schema}\u0000${o.name}`,
              title: o.name,
              detail: `${SQL_KIND_WORDS[o.kind]} · ${database}.${o.schema}`,
              icon: o.kind,
              words: `${o.schema} ${database}`,
              open: () => pickRef.current({ kind: 'object', database, schema: o.schema, name: o.name, objectKind: o.kind }),
            });
          }
        }
        return out;
      }),
    [tabId, objectsStore],
  );
  useEffect(() => registerServerSearch(tabId, 'Search the whole server', (text) => openSearch(text)), [tabId, openSearch]);

  // Once the console is open, the object's page is shown by the console's row of tabs, with the queries
  // kept beside it; before, it takes the main area alone.
  const docsOn = consoleOpened && !!server;
  // The element is kept while the object stays the same: a render of the tab doesn't reach its page.
  const objectView = useMemo(
    () =>
      selectedObject ? (
        <ZoneBoundary title={`${selectedObject.name} couldn’t be shown`} zone="the object" resetKey={`${selectedObject.database}.${selectedObject.schema}.${selectedObject.name}`}>
          <SqlObjectView
            key={`${selectedObject.database}\u0000${selectedObject.schema}\u0000${selectedObject.name}`}
            engine={engine}
            selection={selectedObject}
            onOpen={setSelection}
            onQuery={query}
            onCopy={copy}
          />
        </ZoneBoundary>
      ) : null,
    [selectedObject, engine, setSelection, query, copy],
  );
  const currentObjectId = selectedObjectId && !queueOpen ? selectedObjectId : null;
  const objects: ObjectDocs = useMemo(
    () => ({
      tabs: objectTabs,
      currentId: currentObjectId,
      view: objectView,
      showQuery,
      show: showObject,
      close: closeObject,
      pin: pinObjectById,
      move: moveObject,
    }),
    [objectTabs, currentObjectId, objectView, showQuery, showObject, closeObject, pinObjectById, moveObject],
  );
  const databaseList = databases ?? NO_DATABASES;
  const retryRead = useCallback(() => setReads((r) => r + 1), []);
  const openActivityOf = useCallback((database: string, id?: number) => openActivity({ database, id }), [openActivity]);

  // The console's panels are the heaviest part of the tab: its element is kept while what it is given is the same.
  const consoleShown = (selection.kind === 'console' || selection.kind === 'object') && !queueOpen;
  const consoleActive = selection.kind === 'console' && !queueOpen;
  const environmentName = environment?.name;
  const canPin = !!savedConnection;
  const consoles = useMemo(
    () =>
      docsOn && server ? (
        <SqlConsoles
          engine={engine}
          databases={databaseList}
          defaultDatabase={server.database}
          serverName={server.server}
          savedId={savedId}
          request={consoleRequest}
          newQueryAt={newQueryAt}
          environmentName={environmentName}
          active={active && consoleActive}
          shown={active && consoleShown}
          canPin={canPin}
          onPropose={proposeFromOptimize}
          objects={objects}
        />
      ) : null,
    [docsOn, server, engine, databaseList, savedId, consoleRequest, newQueryAt, environmentName, active, consoleActive, consoleShown, canPin, proposeFromOptimize, objects],
  );

  const view = (() => {
    if (queueOpen && queues) return queues.view;
    if (loadError && !server) {
      return <LoadError size="page" title="Couldn’t read the server" error={loadError} onRetry={retryRead} />;
    }
    if (selection.kind === 'object') return docsOn ? null : objectView;
    if (selection.kind === 'search') {
      return (
        <ZoneBoundary title="The search couldn’t be shown" zone="the search">
          <SqlSearch
            key={searchSeed.seq}
            engine={engine}
            databases={databaseList}
            defaultDatabase={server?.database}
            initialText={searchSeed.text}
            onOpen={setSelection}
            onOpenDatabase={openDatabase}
            onQuery={query}
            onCopy={copy}
            onClose={showOverview}
          />
        </ZoneBoundary>
      );
    }
    if (selection.kind === 'journal') {
      return (
        <ZoneBoundary title="The journal couldn’t be shown" zone="the journal">
          <Suspense fallback={<PartLoading label="Loading the journal" />}>
            <SqlJournal engine={engine} {...(environment ? { environmentName: environment.name } : {})} />
          </Suspense>
        </ZoneBoundary>
      );
    }
    if (selection.kind === 'activity') {
      return (
        <ZoneBoundary title="The activity couldn’t be shown" zone="the activity">
          <Suspense fallback={<PartLoading label="Loading the activity" />}>
            <SqlActivityView key={selection.focus ? JSON.stringify(selection.focus) : 'server'} engine={engine} shown={active} focus={selection.focus} />
          </Suspense>
        </ZoneBoundary>
      );
    }
    if (selection.kind === 'health') {
      return (
        <ZoneBoundary title="The health check couldn’t be shown" zone="the health check">
          <Suspense fallback={<PartLoading label="Loading the health check" />}>
            <SqlHealthView
              engine={engine}
              databases={databaseList}
              defaultDatabase={server?.database ?? ''}
              shown={active}
              onOpenActivity={openActivityOf}
              onQuery={query}
              onCopy={copy}
            />
          </Suspense>
        </ZoneBoundary>
      );
    }
    if (selection.kind === 'console' || selection.kind === 'model' || selection.kind === 'map') return null;
    return (
      <ZoneBoundary title="The overview couldn’t be shown" zone="the overview">
        <SqlOverview server={server} databases={databases} environment={environment} saved={!!savedConnection} onOpenConsole={openBlankConsole} onOpenChart={openConsole} />
      </ZoneBoundary>
    );
  })();

  const serverMenu = (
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
  );

  return (
    <SqlTabContext.Provider value={tab}>
      {/* A right-click's As a SQL literal is written for this engine (copy/copyTargets.ts). */}
      <div className={styles.root} data-copy-dialect={engine}>
        {queueOpen && queues ? (
          queues.bar
        ) : (
        <div className={styles.bar} role="toolbar" aria-label={`${label} commands`}>
          {crumbs ? (
            <TabCrumbs broker={engine} menu={serverMenu} menuTitle="The server: its connection" connectionExtra={<BetaBadge broker={engine} size="small" tooltip={false} />} />
          ) : (
            <>
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <Button appearance="subtle" className={styles.cmd} icon={<BrokerLogo broker={engine} size={20} />} iconPosition="before">
                    Server <ChevronDown12Regular />
                  </Button>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>{serverMenu}</MenuList>
                </MenuPopover>
              </Menu>
              <BetaBadge broker={engine} size="small" />
            </>
          )}
          <Button appearance="subtle" className={styles.cmd} icon={<WindowConsole20Regular />} onClick={() => openConsole()} title="Ctrl Shift N">
            Console
          </Button>
          <Button appearance="subtle" className={styles.cmd} icon={<DiagramRegular />} onClick={openModel} title="The schema on a plan, its changes in a migration ticket">
            Model
          </Button>
          <Button appearance="subtle" className={styles.cmd} icon={<Map20Regular />} onClick={openMap} title="The schema as a metro map: find the joins between two tables">
            Map
          </Button>
          {rulesOn && (
            <Button appearance="subtle" className={styles.cmd} icon={<BookOpen16Regular />} onClick={() => setSelection({ kind: 'journal' })}>
              Journal
            </Button>
          )}
          <span className={styles.sep} />
          <Button appearance="outline" className={styles.searchBtn} icon={<Search16Regular />} onClick={() => openSearch()}>
            Search databases, tables, columns
            <ShortcutKey keys="Ctrl Shift F" className={styles.kbd} bare />
          </Button>
          <span className={styles.spacer} />
          <Button
            appearance="subtle"
            className={styles.cmd}
            icon={<ArrowClockwise20Regular />}
            onClick={() => {
              setDatabases(null);
              setReads((r) => r + 1);
            }}
          >
            Refresh
          </Button>
        </div>
        )}
        <div className={styles.body}>
          <div className={styles.side} style={{ width: sidebar.width }}>
            <ZoneBoundary title="The tree couldn’t be shown" zone="the sidebar">
              {server && (
                <SqlTree
                  key={reads}
                  databases={databases}
                  selection={queueOpen ? OVERVIEW : selection}
                  onSelect={setSelection}
                  onPin={pinObject}
                  onCopy={copy}
                  onQuery={query}
                  onOpenSearch={openSearch}
                  expandRequest={expandRequest}
                  {...(queueTree ? { queues: queueTree } : {})}
                />
              )}
            </ZoneBoundary>
            <div className={styles.resizer} onMouseDown={sidebar.startResize} role="separator" aria-orientation="vertical" aria-label="Resize the tree" />
          </div>
          <main className={styles.main}>
            {view}
            {mapOpened && server && (
              <div className={selection.kind === 'map' && !queueOpen ? styles.main : styles.hidden}>
                <ZoneBoundary title="The map couldn’t be shown" zone="the map">
                  <Suspense fallback={<PartLoading label="Loading the map" />}>
                    <SqlMetro
                      engine={engine}
                      databases={databaseList}
                      defaultDatabase={server.database}
                      shown={selection.kind === 'map' && !queueOpen}
                      schemaVersion={reads + schemaChanges}
                      onOpen={setSelection}
                      onQuery={query}
                      onEditModel={openModel}
                      onPropose={propose}
                    />
                  </Suspense>
                </ZoneBoundary>
              </div>
            )}
            {modelOpened && server && (
              <div className={selection.kind === 'model' && !queueOpen ? styles.main : styles.hidden}>
                <ZoneBoundary title="The Model couldn’t be shown" zone="the model">
                  <Suspense fallback={<PartLoading label="Loading the Model" />}>
                    <SqlModel
                      engine={engine}
                      databases={databaseList}
                      defaultDatabase={server.database}
                      environmentName={environment?.name}
                      {...(savedId ? { savedId } : {})}
                      proposal={proposal}
                      shown={selection.kind === 'model' && !queueOpen}
                      onSchemaChange={onSchemaChange}
                    />
                  </Suspense>
                </ZoneBoundary>
              </div>
            )}
            {docsOn && (
              <div className={(selection.kind === 'console' || selection.kind === 'object') && !queueOpen ? styles.main : styles.hidden}>
                <ZoneBoundary title="The console couldn’t be shown" zone="the console">
                  {consoles}
                </ZoneBoundary>
              </div>
            )}
          </main>
        </div>
      </div>
    </SqlTabContext.Provider>
  );
}

const SQL_KIND_WORDS: Record<SqlObjectKind, string> = { table: 'Table', view: 'View', procedure: 'Procedure', function: 'Function' };

/** What the command bar's sign says of the page shown. */
function placeOf(s: SqlSelection): PlaceEntity | null {
  switch (s.kind) {
    case 'object':
      return { kind: SQL_KIND_WORDS[s.objectKind], name: `${s.schema}.${s.name}` };
    case 'overview':
      return null;
    case 'console':
      return { kind: '', name: 'Console' };
    case 'search':
      return { kind: '', name: 'Search' };
    case 'journal':
      return { kind: '', name: 'Journal' };
    case 'model':
      return { kind: '', name: 'Model' };
    case 'activity':
      return { kind: '', name: 'Activity' };
    case 'health':
      return { kind: '', name: 'Health' };
    case 'map':
      return { kind: '', name: 'Map' };
  }
}

const SqlWorkspaceBody = memo(SqlWorkspaceView);

/**
 * The tab renders when what it is given changes, not each time the window around it does (an operation
 * ending, a status read). Two of its callbacks are new functions at every render of the window (they close over
 * the tab): they reach the tab through a ref, which is set in an effect so a click always calls the latest.
 */
export function SqlWorkspace({ onEditConnection, onDisconnect, ...rest }: Props) {
  const latest = useRef({ onEditConnection, onDisconnect });
  useEffect(() => {
    latest.current = { onEditConnection, onDisconnect };
  });
  const edit = useCallback(() => latest.current.onEditConnection?.(), []);
  const disconnect = useCallback(() => latest.current.onDisconnect(), []);
  return <SqlWorkspaceBody {...rest} onDisconnect={disconnect} {...(onEditConnection ? { onEditConnection: edit } : {})} />;
}
