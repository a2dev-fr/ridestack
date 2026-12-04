import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FluentProvider,
  Toaster,
  makeStyles,
  makeStaticStyles,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowMinimizeVertical20Regular,
  Dismiss20Regular,
  History20Regular,
  Layer20Regular,
  PanelLeftText20Regular,
  Server20Regular,
  Settings20Regular,
  TabAdd20Regular,
  TextBulletListLtr20Regular,
  WeatherMoon20Regular,
  WeatherSunny20Regular,
} from '@fluentui/react-icons';
import { TitleBar } from './components/TitleBar';
import { TabStrip } from './components/TabStrip';
import type { WhereFilter } from './whereTo';
import { WINDOW_COMMANDS, registerCommands, setBoxOpener, setSettingsOpener, type WhereCommand } from './whereRegistry';
import type { SettingsPlace } from './components/settings/settingsIndex';
import { StatusBar, type LocalSetupStatus } from './components/StatusBar';
import { LogConsole } from './components/LogConsole';
import {
  ConnectionWorkspace,
  type SidebarLayout,
  type WorkspaceStatus,
} from './components/ConnectionWorkspace';
import { tabName, useConnections } from './hooks/useConnection';
import { useClosedTabs, useTabShortcuts } from './hooks/useTabShortcuts';
import { useTabStacks } from './hooks/useTabStacks';
import { IDLE_PURGE } from './hooks/useBroker';
import { useSavedConnections } from './hooks/useSavedConnections';
import { useEntra } from './hooks/useEntra';
import { LoggerProvider, useLogger } from './hooks/useLogger';
import { ErrorDetailsContext, type ErrorDetailsApi, type ErrorDetailsInfo } from './hooks/useErrorDetails';
import { ErrorDetailsDialog } from './components/ErrorDetailsDialog';
import { APP_TOASTER } from './components/ErrorToast';
import { ActivityLogContext } from './hooks/useActivityLog';
import { hostOf, registerNames } from './knownNames';
import type { AppError } from '../shared/errors';
import type { KnownName } from '../shared/redact';
import { useErrors } from './hooks/useErrors';
import { useCrashReports } from './hooks/useCrashReports';
import {
  SettingsContext,
  clearLegacySafety,
  layoutPreset,
  pendingLegacySafety,
  useSettings,
  withBuildFeatures,
} from './hooks/useSettings';
import { setTelemetryEnabled, track } from './telemetry';
import { useAppInfo } from './hooks/useAppInfo';
import {
  AppearanceContext,
  ResolvedThemeContext,
  useSystemDark,
  useWindowsAccent,
} from './hooks/useResolvedTheme';
import { buildLook, WINDOWS_ACCENT_FALLBACK } from './theme/look';
import { EnvironmentThemeScope } from './theme/EnvironmentThemeScope';
import { CopyMenuOutlet, useCopyMenuListener } from './components/copy/CopyMenu';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ZoneBoundary } from './components/ZoneBoundary';
import { SettingsPage, type SettingsSectionId } from './components/settings/SettingsPage';
import { NO_ENVIRONMENT_CARD } from './components/settings/EnvironmentsSection';
import { McpContext, useMcp } from './hooks/useMcp';
import { LocalBrokersContext, useLocalBrokersState } from './hooks/useLocalBrokers';
import { AccountContext, useAccountState } from './hooks/useAccount';
import { ProDialog } from './components/account/ProDialog';
import { FEATURE_ACCOUNTS, FEATURE_AI, FEATURE_ENTRA, FEATURE_GRAPHQL, FEATURE_SQL } from '../shared/features';
import { SqlAssistantNotices } from './components/sql/SqlAssistantNotices';
import { GraphqlAssistantNotices } from './components/graphql/GraphqlAssistantNotices';
import { useWorkspaces } from './components/sql/workspace/useWorkspaces';
import { setConnectionOpener } from './components/sql/sqlRequests';

// A workspace's page (lot 4): its own chunk, in builds with the SQL explorer only.
const WorkspacePage = FEATURE_SQL ? lazy(() => import('./components/sql/workspace/WorkspacePage').then((m) => ({ default: m.WorkspacePage }))) : null;
import { EntraSignInNotices } from './components/entra/EntraSignInNotices';
import { AiOverlays } from './components/ai/AiOverlays';
import { useSaveFile } from './hooks/useSaveFile';
import { NewLocalBrokerDialog } from './components/local/NewLocalBrokerDialog';
import { LocalBrokerSettings } from './components/local/LocalBrokerSettings';
import { LocalLogDialog } from './components/local/LocalLogDialog';
import { useUpdate } from './hooks/useUpdate';
import { RatingAskQuietContext } from './hooks/useFeedback';
import { UpdateBanner } from './components/UpdateBanner';
import { StatisticsQuestion } from './components/StatisticsQuestion';
import { UpdateGate } from './components/UpdateGate';
import type { EntityRef, LocalSetupProgress, SavedConnection } from '../shared/types';
import { electronAPI } from './electronApi';

const useStaticStyles = makeStaticStyles({
  ':root': {
    '--titlebar-height': 'env(titlebar-area-height, 32px)',
    '--wco-inset':
      'clamp(0px, calc(100vw - env(titlebar-area-width, calc(100vw - 140px)) - env(titlebar-area-x, 0px)), 200px)',
  },
  '*': {
    scrollbarWidth: 'thin',
    scrollbarColor: `${tokens.colorNeutralStroke1} transparent`,
  },
  '::-webkit-scrollbar': {
    width: '10px',
    height: '10px',
  },
  '::-webkit-scrollbar-track': {
    backgroundColor: 'transparent',
  },
  '::-webkit-scrollbar-thumb': {
    backgroundColor: tokens.colorNeutralStroke1,
    borderRadius: tokens.borderRadiusCircular,
    border: '2px solid transparent',
    backgroundClip: 'padding-box',
  },
  '::-webkit-scrollbar-thumb:hover': {
    backgroundColor: tokens.colorNeutralForeground3,
    backgroundClip: 'padding-box',
  },
  '::-webkit-scrollbar-thumb:active': {
    backgroundColor: tokens.colorNeutralForeground2,
    backgroundClip: 'padding-box',
  },
  '::-webkit-scrollbar-corner': {
    backgroundColor: 'transparent',
  },
});

const useStyles = makeStyles({
  root: {
    height: '100vh',
    display: 'grid',
    gridTemplateRows: 'auto 1fr auto auto',
    // One column that never grows past the window: bars fit themselves to it.
    gridTemplateColumns: 'minmax(0, 1fr)',
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    minHeight: 0,
  },
  // Between the command bar and the status bar: the rail of vertical tabs (8A), when on, beside
  // the page. The page keeps its place in the tree either way, so its tabs stay mounted.
  body: {
    display: 'flex',
    minHeight: 0,
    minWidth: 0,
  },
  main: {
    flex: '1 1 0',
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    minWidth: 0,
  },
  // Wider than Fluent's 292 px: a receipt's board (label, before → after) fits on one line.
  toaster: { width: '344px', maxWidth: 'calc(100vw - 32px)' },
  tabs: {
    flex: 1,
    flexDirection: 'column',
    minHeight: 0,
    minWidth: 0,
  },
  // Behind Windows' own buttons: the bar's ground, so the top line runs from edge to edge (as in
  // VS Code), without a box of its own around them.
  wcoNotch: {
    position: 'fixed',
    top: 0,
    right: 0,
    height: 'var(--titlebar-height, 32px)',
    width: 'var(--wco-inset, 140px)',
    zIndex: 3000,
    pointerEvents: 'none',
    boxSizing: 'border-box',
    backgroundColor: tokens.colorNeutralBackground3,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
});

const SIDEBAR_KEY = 'ridestack.sidebarWidth';
const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 640;
const SIDEBAR_DEFAULT = 320;

/** The entity open in a tab's entity area. */
export type Selection = EntityRef | null;

/** Sidebar width shared by every tab, dragged from the separator, kept across launches. */
function useSidebarLayout(): SidebarLayout {
  const [width, setWidth] = useState<number>(() => {
    const stored = Number(localStorage.getItem(SIDEBAR_KEY));
    return Number.isFinite(stored) && stored >= SIDEBAR_MIN ? stored : SIDEBAR_DEFAULT;
  });
  const [resizing, setResizing] = useState(false);
  const resizingRef = useRef(false);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, String(width));
  }, [width]);

  useEffect(() => {
    const onMove = (e: MouseEvent): void => {
      if (!resizingRef.current) return;
      setWidth(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, e.clientX)));
    };
    const onUp = (): void => {
      if (!resizingRef.current) return;
      resizingRef.current = false;
      setResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const startResize = useCallback((e: React.MouseEvent): void => {
    e.preventDefault();
    resizingRef.current = true;
    setResizing(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, []);

  return useMemo(() => ({ width, resizing, startResize }), [width, resizing, startResize]);
}

export function App() {
  return (
    <LoggerProvider>
      <AppInner />
    </LoggerProvider>
  );
}

/** A local broker's setup step, as the status bar says it. */
function setupStatusOf(p: LocalSetupProgress, c: SavedConnection): LocalSetupStatus {
  const source = c.local?.source;
  const from = source?.kind === 'copy' ? source.label : source?.kind === 'file' ? source.fileName : c.label;
  const counts = { done: p.done, total: p.total };
  switch (p.step) {
    case 'start':
      return { verb: 'Starting', label: c.label };
    case 'read':
      return { verb: 'Reading', label: from };
    case 'create':
      return source?.kind === 'empty' ? { verb: 'Creating', label: c.label, ...counts } : { verb: 'Copying', label: from, ...counts };
    case 'messages':
      return { verb: 'Copying the messages of', label: from, ...counts };
    default:
      return { verb: 'Connecting to', label: c.label };
  }
}

function AppInner() {
  const { settings, setSettings } = useSettings();
  // What the components see: the features this build leaves out are off (Settings edits `settings`).
  const shown = useMemo(() => withBuildFeatures(settings), [settings]);
  const systemDark = useSystemDark();
  const isDark = settings.ui.theme === 'system' ? systemDark : settings.ui.theme === 'dark';

  // The look: Fluent themes built from the accent, and the app's own colours
  // as CSS variables on the page (menus and dialogs are portals: they read
  // them from there too).
  const { look } = settings;
  const windowsAccent = useWindowsAccent(look.followWindows);
  const accent = look.followWindows ? windowsAccent ?? WINDOWS_ACCENT_FALLBACK : look.accent;
  const built = useMemo(() => buildLook(look, accent), [look, accent]);
  const appearance = useMemo(() => ({ built, accent }), [built, accent]);
  useEffect(() => {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(built.vars[isDark ? 'dark' : 'light'])) {
      root.style.setProperty(name, value);
    }
    root.style.colorScheme = isDark ? 'dark' : 'light';
    // The window buttons follow the theme too.
    const symbol = (isDark ? built.dark : built.light).colorNeutralForeground2;
    if (/^#[0-9a-f]{6}$/i.test(symbol)) electronAPI.setTitleBarSymbolColor(symbol);
  }, [built, isDark]);

  // The development build says so in the window title (taskbar, Alt+Tab).
  const appInfo = useAppInfo();
  useEffect(() => {
    document.title = appInfo?.flavor === 'dev' ? 'Ridestack (Dev)' : 'Ridestack';
  }, [appInfo?.flavor]);

  // Apply the statistics preference before anything is tracked; the start
  // event goes out once, as soon as statistics are (or become) allowed.
  // Nothing is sent before the user answers the statistics question.
  const usageOn = settings.statisticsAsked && settings.usageStatistics;
  const errorsOn = settings.statisticsAsked && settings.errorStatistics;
  const startTrackedRef = useRef(false);
  useEffect(() => {
    setTelemetryEnabled(usageOn, errorsOn);
    if (usageOn && !startTrackedRef.current) {
      startTrackedRef.current = true;
      track('app_started', { theme: settings.ui.theme, layout: layoutPreset(settings.ui) });
    }
    // Only the preference matters here; theme/layout are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usageOn, errorsOn]);
  const toggleTheme = useCallback(
    () => setSettings({ ...settings, ui: { ...settings.ui, theme: isDark ? 'light' : 'dark' } }),
    [settings, setSettings, isDark],
  );

  const setDock = useCallback(
    (dock: 'right' | 'bottom') => setSettings({ ...settings, ui: { ...settings.ui, detailDock: dock } }),
    [settings, setSettings],
  );
  // The start page's Hide (Your Azure) and Not now (the Entra ID invitation), over the saved settings.
  const hideStartItem = useCallback(
    (item: 'yourAzure' | 'entraInvite') =>
      setSettings({ ...settings, ui: { ...settings.ui, features: { ...settings.ui.features, [item]: false } } }),
    [settings, setSettings],
  );

  const connections = useConnections();
  const saved = useSavedConnections();

  // Once: the switches Settings › Safety had become the closest level in every environment.
  const { refresh: refreshSaved } = saved;
  useEffect(() => {
    const level = pendingLegacySafety();
    if (!level) return;
    electronAPI
      .migrateLegacySafety(level)
      .then(() => {
        clearLegacySafety();
        return refreshSaved();
      })
      .catch(() => undefined); // tried again at next start
  }, [refreshSaved]);

  // The Error details dialog: one for the window, opened from any error.
  const [details, setDetails] = useState<{ error: AppError; info?: ErrorDetailsInfo } | null>(null);
  const detailsApi = useMemo<ErrorDetailsApi>(() => ({ show: (error, info) => setDetails({ error, info }) }), []);
  // The saved connections' labels, endpoints and Entra ID accounts, and the accounts signed in
  // (user names, display names, directories): names an error report masks.
  const savedConnectionsRef = useRef(saved.connections);
  savedConnectionsRef.current = saved.connections;
  const entraAccounts = useEntra().state?.accounts;
  const entraAccountsRef = useRef(entraAccounts);
  entraAccountsRef.current = entraAccounts;
  useEffect(
    () =>
      registerNames(() => [
        ...savedConnectionsRef.current.flatMap((c): KnownName[] => {
          const host = hostOf(c.endpoint);
          return [
            { value: c.label, kind: 'connection' },
            ...(host ? [{ value: host, kind: 'namespace' as const }] : []),
            ...(c.account ? [{ value: c.account.username, kind: 'user' as const }, { value: c.account.id, kind: 'user' as const }] : []),
          ];
        }),
        ...(entraAccountsRef.current ?? []).flatMap((a): KnownName[] => [
          { value: a.username, kind: 'user' },
          { value: a.id, kind: 'user' },
          ...(a.name ? [{ value: a.name, kind: 'user' as const }] : []),
          { value: a.homeTenantId, kind: 'directory' },
        ]),
      ]),
    [],
  );
  const sidebar = useSidebarLayout();

  // Each tab reports its running operation and totals (status bar, settings guard).
  const [statuses, setStatuses] = useState<Record<string, WorkspaceStatus>>({});
  const onStatus = useCallback((id: string, status: WorkspaceStatus | null) => {
    setStatuses((prev) => {
      if (!status && !(id in prev)) return prev;
      const next = { ...prev };
      if (status) next[id] = status;
      else delete next[id];
      return next;
    });
  }, []);
  const activeStatus = statuses[connections.activeId];
  const operationRunning = Object.values(statuses).some((s) => s.purgeState.active);
  // What a folded stack of tabs shows on its label (7A): an operation running, a broker that failed to answer.
  const busyTabs = useMemo(() => {
    const busy: Record<string, 'op' | 'err'> = {};
    for (const [id, s] of Object.entries(statuses)) {
      if (s.purgeState.active || s.operation) busy[id] = 'op';
      else if (s.reach === 'failed') busy[id] = 'err';
    }
    return busy;
  }, [statuses]);

  const logger = useLogger();
  const { report } = useErrors();
  // What stopped Ridestack or part of it, kept or told by main: a toast offers the report.
  useCrashReports();
  // The right-click menu of the whole window (components/copy/CopyMenu.tsx).
  useCopyMenuListener();
  const local = useLocalBrokersState();
  const account = useAccountState();
  const { showPro } = account;
  // With accounts, AI assistants are part of Pro: turning them on without it opens the
  // Pro dialog (main refuses it too). Local brokers are free.
  const pro = !FEATURE_ACCOUNTS || account.state?.pro === true;
  const saveFile = useSaveFile();
  // A local broker's structure, as Namespace › Export configuration saves it.
  const exportLocal = useCallback(
    async (c: SavedConnection) => {
      try {
        const data = await electronAPI.exportLocalBroker(c.id);
        track('namespace_exported', { broker: 'servicebus', local: 1 });
        await saveFile(`${c.label}-config_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'the configuration');
      } catch (e) {
        report(e, { source: 'local', message: `Could not export ${c.label}`, toast: { title: `Couldn’t export ${c.label}` } });
      }
    },
    // The logger is stable; saveFile too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [saveFile],
  );
  const [consoleOpen, setConsoleOpen] = useState<boolean>(
    () => localStorage.getItem('ridestack.consoleOpen') === '1',
  );
  // A toast's "Activity log" link.
  const openLog = useCallback(() => setConsoleOpen(true), []);
  // Unread entries are counted by id, which keeps growing: the list itself
  // stops at its cap (1000), so its length would freeze the badge there.
  const lastLogId = logger.entries.length > 0 ? logger.entries[logger.entries.length - 1].id : 0;
  const [seenLogId, setSeenLogId] = useState<number>(lastLogId);

  useEffect(() => {
    localStorage.setItem('ridestack.consoleOpen', consoleOpen ? '1' : '0');
    if (consoleOpen) setSeenLogId(lastLogId);
  }, [consoleOpen, lastLogId]);

  const unread = consoleOpen
    ? 0
    : Math.min(logger.entries.length, Math.max(0, lastLogId - seenLogId));
  // Errors among them: the badge turns red and counts those.
  const unreadErrors = consoleOpen ? 0 : logger.entries.filter((e) => e.id > seenLogId && e.level === 'error').length;

  const [settingsOpen, setSettingsOpen] = useState(false);
  // Where the settings open; `n` remounts them when asked for another section while open.
  const [settingsAt, setSettingsAt] = useState<{
    section: SettingsSectionId;
    n: number;
    environment?: string;
    /** Where in the section (a setting found in the command bar's box). */
    at?: Omit<SettingsPlace, 'section'>;
  }>({
    section: 'theme',
    n: 0,
  });
  const { closeSettings: closeLocalSettings, settingsId: localSettingsId } = local;
  const openSettingsAt = useCallback(
    (section: SettingsSectionId, environment?: string, at?: Omit<SettingsPlace, 'section'>) => {
      setSettingsAt((prev) => ({ section, n: prev.n + 1, environment, at }));
      setSettingsOpen(true);
      closeLocalSettings();
    },
    [closeLocalSettings],
  );
  // The command bar's box opens a setting where it is (4A).
  useEffect(() => {
    setSettingsOpener(({ section, ...at }) => openSettingsAt(section, undefined, at));
    return () => setSettingsOpener(null);
  }, [openSettingsAt]);
  // A local broker's settings page replaces the app's.
  useEffect(() => {
    if (localSettingsId) setSettingsOpen(false);
  }, [localSettingsId]);
  const localSettingsOf = localSettingsId ? saved.connections.find((c) => c.id === localSettingsId && c.local) : undefined;
  // A workspace (lot 4, 15A) shows in place of the tabs too, like Settings.
  const leaveSettings = useCallback(() => {
    setSettingsOpen(false);
    closeLocalSettings();
  }, [closeLocalSettings]);
  const workspaces = useWorkspaces(leaveSettings);
  const { hide: hideWorkspace } = workspaces;
  const workspaceShown = FEATURE_SQL && !settingsOpen && !localSettingsOf ? workspaces.shown : null;
  const pageOpen = settingsOpen || localSettingsOf !== undefined || workspaceShown !== null;
  const openAiSettings = useCallback(() => openSettingsAt('ai'), [openSettingsAt]);
  const mcp = useMcp(saved.connections, saved.environments);
  const mcpShown = useMemo(
    () => (pro ? mcp : { ...mcp, setEnabled: async (on: boolean) => (on ? showPro('ai') : mcp.setEnabled(on)) }),
    [pro, mcp, showPro],
  );
  // Picking or opening a tab leaves the settings, and the workspace shown.
  useEffect(() => {
    setSettingsOpen(false);
    closeLocalSettings();
    hideWorkspace();
  }, [connections.activeId, closeLocalSettings, hideWorkspace]);
  // The settings opened leave the workspace (a workspace shown leaves the settings: useWorkspaces' onShow).
  useEffect(() => {
    if (settingsOpen || localSettingsId) hideWorkspace();
  }, [settingsOpen, localSettingsId, hideWorkspace]);

  // A required update (src/main/updates.ts). Before its date, a banner that
  // can be hidden until next start. After it, the open connections go on
  // under a red banner; once none is left, the blocking screen takes the
  // window and stays until the rule no longer applies, so nothing can be
  // opened behind it.
  const update = useUpdate();
  const updateState = update.status?.state ?? 'ok';
  const anyOpen = connections.tabs.some((t) => t.connected || t.connecting);
  const [gated, setGated] = useState(false);
  useEffect(() => {
    if (updateState !== 'required') setGated(false);
    else if (!anyOpen) setGated(true);
  }, [updateState, anyOpen]);
  const updateReason = update.status?.reason;
  useEffect(() => {
    if (gated) track('update_blocked', { reason: updateReason ?? 'security' });
    // Once per blocking screen; the reason is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gated]);
  const [updateBannerHidden, setUpdateBannerHidden] = useState(false);
  // The start page asks for a rating of this version only when nothing else is going on:
  // no purge or bulk action, no tab connecting (a local broker's setup is one), no update due.
  const ratingAskQuiet = !operationRunning && !connections.tabs.some((t) => t.connecting) && updateState === 'ok';
  const showUpdateBanner =
    !gated && (updateState === 'required' || (updateState === 'soon' && !updateBannerHidden));

  // Window shortcuts: Ctrl T opens a tab, Ctrl , the settings.
  const { newTab } = connections;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (gated) return;
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return;
      if (e.key.toLowerCase() === 't') {
        e.preventDefault();
        newTab();
      } else if (e.key === ',') {
        e.preventDefault();
        setSettingsOpen(true);
        closeLocalSettings();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newTab, closeLocalSettings, gated]);

  // Closed tabs are remembered (Reopen closed tab), and the browser's tab shortcuts (10A).
  const closedTabs = useClosedTabs(connections, saved);
  // The row stacks its tabs by environment (7A): the keyboard follows the order it shows.
  const tabStacks = useTabStacks(connections, saved, settings.ui.features.tabStacks);
  const setTabStacks = useCallback(
    (on: boolean) => setSettings({ ...settings, ui: { ...settings.ui, features: { ...settings.ui.features, tabStacks: on } } }),
    [settings, setSettings],
  );
  const closePage = useCallback(() => {
    leaveSettings();
    hideWorkspace();
  }, [leaveSettings, hideWorkspace]);
  useTabShortcuts({ connections, order: tabStacks.shown, closed: closedTabs, enabled: !gated, pageOpen, onClosePage: closePage });
  // The tabs in a row under the command bar, or in a rail on the left (8A, 9A).
  const tabOrientation = settings.ui.tabOrientation;
  const setTabOrientation = useCallback(
    (orientation: 'horizontal' | 'vertical') => setSettings({ ...settings, ui: { ...settings.ui, tabOrientation: orientation } }),
    [settings, setSettings],
  );
  // The search box ("Search or paste"): opened from the command bar's field, Ctrl K, and All tabs….
  const [whereBox, setWhereBox] = useState<WhereFilter | null>(null);
  // A tab's crumbs open it too (Find another…).
  useEffect(() => {
    setBoxOpener(setWhereBox);
    return () => setBoxOpener(null);
  }, []);
  const openTabSettings = useCallback(() => openSettingsAt('layout'), [openSettingsAt]);

  // The window's own commands, which the box finds beside the tab's (4A): read when it opens.
  const windowCommands = useRef<WhereCommand[]>([]);
  useEffect(() => {
    const tabs = connections.tabs;
    const activeTab = connections.active;
    const here = 'The window';
    const list: WhereCommand[] = [
      { key: 'new-tab', label: 'New tab', icon: <TabAdd20Regular />, detail: 'The start page', shortcut: 'Ctrl T', words: 'add connection open', run: connections.newTab },
      {
        key: 'close-tab',
        label: 'Close this tab',
        icon: <Dismiss20Regular />,
        detail: activeTab.connected || activeTab.connecting ? 'Ctrl Shift T reopens it' : 'The start page',
        shortcut: 'Ctrl W',
        disabled: tabs.length === 1 && !activeTab.connected && !activeTab.connecting,
        run: () => closedTabs.close(activeTab.id),
      },
      {
        key: 'reopen-tab',
        label: 'Reopen closed tab',
        icon: <History20Regular />,
        detail: closedTabs.reopen ? 'The last one closed' : 'None closed yet',
        shortcut: 'Ctrl Shift T',
        disabled: !closedTabs.reopen,
        run: () => closedTabs.reopen?.(),
      },
      {
        key: 'orientation',
        label: tabOrientation === 'vertical' ? 'Horizontal tabs' : 'Vertical tabs',
        icon: <PanelLeftText20Regular />,
        detail: here,
        words: 'rail row tabs left orientation',
        run: () => setTabOrientation(tabOrientation === 'vertical' ? 'horizontal' : 'vertical'),
      },
      {
        key: 'stacks',
        label: tabStacks.on ? 'Don’t stack tabs by environment' : 'Stack tabs by environment',
        icon: <Layer20Regular />,
        detail: here,
        words: 'group environment prod dev',
        run: () => setTabStacks(!tabStacks.on),
      },
      ...(tabStacks.on
        ? [
            {
              key: 'fold-stacks',
              label: tabStacks.allFolded ? 'Expand all stacks' : 'Collapse all stacks',
              icon: <ArrowMinimizeVertical20Regular />,
              detail: here,
              words: 'fold unfold stacks',
              run: tabStacks.toggleAll,
            },
          ]
        : []),
      {
        key: 'theme',
        label: isDark ? 'Switch to light theme' : 'Switch to dark theme',
        icon: isDark ? <WeatherSunny20Regular /> : <WeatherMoon20Regular />,
        detail: here,
        words: 'theme dark light mode',
        run: toggleTheme,
      },
      { key: 'settings', label: 'Settings', icon: <Settings20Regular />, detail: here, shortcut: 'Ctrl ,', words: 'preferences options', run: () => openSettingsAt('theme') },
      {
        key: 'activity-log',
        label: consoleOpen ? 'Hide the activity log' : 'Show the activity log',
        icon: <TextBulletListLtr20Regular />,
        detail: here,
        words: 'log console errors',
        run: () => setConsoleOpen((open) => !open),
      },
      ...(local.emulator?.available
        ? [{ key: 'new-local', label: 'New local broker…', icon: <Server20Regular />, detail: 'A Service Bus emulator on this computer', words: 'emulator local create', run: local.openCreate }]
        : []),
    ];
    windowCommands.current = list.map((c) => ({ ...c, key: `window:${c.key}` }));
  });
  useEffect(() => registerCommands(WINDOW_COMMANDS, () => windowCommands.current), []);

  // A local broker deleted (here, or from its settings page): its emulator and
  // folder are gone, so the tabs on it close.
  const localIdsRef = useRef<Set<string>>(new Set());
  const tabsRef = useRef(connections.tabs);
  tabsRef.current = connections.tabs;
  const { close: closeTab } = connections;
  useEffect(() => {
    const now = new Set(saved.connections.filter((c) => c.local).map((c) => c.id));
    for (const id of localIdsRef.current) {
      if (now.has(id)) continue;
      for (const t of tabsRef.current) if (t.attemptId === id) closeTab(t.id);
    }
    localIdsRef.current = now;
  }, [saved.connections, closeTab]);

  // An assistant created or emptied a local broker: the list, and tabs on it, catch up.
  const { reconnect } = connections;
  useEffect(
    () =>
      electronAPI.onConnectionsChanged((change) => {
        void refreshSaved();
        if (change.reconnect) reconnect(change.reconnect);
      }),
    [refreshSaved, reconnect],
  );
  // A local broker runs again (started, restarted, after a crash): the tabs on it
  // connect again, their old connection having gone with the emulator.
  const { onStarted } = local;
  useEffect(() => onStarted(reconnect), [onStarted, reconnect]);

  // Ridestack's icon by the clock (Windows), and what its menu asks for.
  useEffect(() => {
    electronAPI.setTrayIcon(shown.ui.features.trayIcon);
  }, [shown.ui.features.trayIcon]);
  const { open: openConnection } = connections;
  const { openCreate } = local;
  const savedList = saved.connections;
  useEffect(
    () =>
      electronAPI.onTrayCommand((command) => {
        // Behind the blocking screen of a required update, nothing opens.
        if (gated) return;
        if (command.kind === 'newLocalBroker') openCreate();
        else if (command.kind === 'settings') openSettingsAt('theme');
        else {
          const c = savedList.find((x) => x.id === command.connectionId);
          if (c) openConnection(c);
        }
      }),
    [openConnection, openCreate, openSettingsAt, savedList, gated],
  );

  // A workspace's Run on ▾ and the Model's DEV ↔ PROD open a saved connection's tab (lot 4), and
  // GraphQL's bridges a broker's Composer or a SQL table (GraphQL lot ⑤).
  useEffect(() => {
    if (!FEATURE_SQL && !FEATURE_GRAPHQL) return;
    setConnectionOpener((id) => {
      if (gated) return;
      const c = savedList.find((x) => x.id === id);
      if (!c) return;
      hideWorkspace();
      openConnection(c);
    });
    return () => setConnectionOpener(null);
  }, [savedList, openConnection, hideWorkspace, gated]);

  const active = connections.active;
  const activeSaved = active.attemptId ? saved.connections.find((c) => c.id === active.attemptId) : undefined;
  const activeEnvironment = saved.environments.find((e) => e.id === activeSaved?.environment);
  // A tab's environment, for its theme (EnvironmentThemeScope): its saved connection's.
  const environmentOf = (tab: { attemptId: string | null }) => {
    const tag = tab.attemptId ? saved.connections.find((c) => c.id === tab.attemptId)?.environment : undefined;
    return tag ? saved.environments.find((e) => e.id === tag) : undefined;
  };
  // A new local broker being set up in the tab shown: its step in the status bar.
  const activeSetup = active.connecting && activeSaved?.local ? local.setup(activeSaved.id) : undefined;
  const setupStatus: LocalSetupStatus | undefined =
    activeSaved?.local && activeSetup && !activeSetup.error && activeSetup.finished.connect === undefined
      ? setupStatusOf(activeSetup, activeSaved)
      : undefined;


  const styles = useStyles();
  useStaticStyles();

  return (
    <FluentProvider theme={isDark ? built.dark : built.light}>
      <AppearanceContext.Provider value={appearance}>
      <ResolvedThemeContext.Provider value={isDark ? 'dark' : 'light'}>
      <SettingsContext.Provider value={shown}>
      <RatingAskQuietContext.Provider value={ratingAskQuiet}>
      <AccountContext.Provider value={account}>
      <McpContext.Provider value={mcpShown}>
      <LocalBrokersContext.Provider value={local}>
      <ErrorDetailsContext.Provider value={detailsApi}>
      <ErrorBoundary
        onError={(e) => {
          // The whole page failed: the report is kept, and offered once the window is reloaded.
          const error = report(e, { source: 'app', message: 'Display error', op: 'render', code: 'bug', surface: 'crash' });
          void electronAPI.recordCrash(error.toDto()).catch(() => undefined);
        }}
      >
      <div className={styles.root}>
        <TitleBar
          flavor={appInfo?.flavor}
          connections={connections}
          saved={saved}
          onOpenSettings={() => (settingsOpen ? setSettingsOpen(false) : openSettingsAt('theme'))}
          onOpenAi={openAiSettings}
          onOpenAccount={() => openSettingsAt('account')}
          locked={gated}
          {...(FEATURE_SQL ? { workspaces } : {})}
          updateDue={updateState === 'soon' && updateBannerHidden ? update.status?.from : undefined}
          onShowUpdate={() => setUpdateBannerHidden(false)}
          onNavigate={closePage}
          onCloseTab={closedTabs.close}
          onCloseTabs={closedTabs.closeMany}
          onReopen={closedTabs.reopen}
          stacks={tabStacks}
          onStacks={setTabStacks}
          tabSignals={busyTabs}
          box={whereBox}
          onBox={setWhereBox}
          orientation={tabOrientation}
          onOrientation={setTabOrientation}
          onTabSettings={openTabSettings}
        />
        <div className={styles.body}>
        {tabOrientation === 'vertical' && !gated && (
          <TabStrip
            connections={connections}
            saved={saved}
            onClose={closedTabs.close}
            onCloseMany={closedTabs.closeMany}
            onReopen={closedTabs.reopen}
            onAllTabs={() => setWhereBox('tabs')}
            stacks={tabStacks}
            onStacks={setTabStacks}
            signals={busyTabs}
            orientation="vertical"
            onOrientation={setTabOrientation}
            narrowFold={settings.ui.features.railNarrowFold}
            onTabSettings={openTabSettings}
          />
        )}
        <div className={styles.main}>
          {!settings.statisticsAsked && !gated && (
            <StatisticsQuestion
              onAnswer={(send) =>
                setSettings({ ...settings, statisticsAsked: true, usageStatistics: send, errorStatistics: send })
              }
              onShowDetails={() => openSettingsAt('privacy')}
            />
          )}
          {showUpdateBanner && update.status && (
            <UpdateBanner
              status={update.status}
              error={update.error}
              onOpenStore={() => update.openStore('banner')}
              onHide={updateState === 'soon' ? () => setUpdateBannerHidden(true) : undefined}
            />
          )}
          {gated && update.status && (
            <UpdateGate
              status={update.status}
              flavor={appInfo?.flavor}
              checking={update.checking}
              error={update.error}
              onOpenStore={() => update.openStore('gate')}
              onCheck={() => void update.check()}
            />
          )}
          {/* Settings show in place of the tabs, which stay mounted (live tails go on). */}
          {localSettingsOf && !gated && (
            <ZoneBoundary title="The local broker’s settings couldn’t be shown" zone="the local broker settings">
              <LocalBrokerSettings
                key={localSettingsOf.id}
                connection={localSettingsOf}
                saved={saved}
                onClose={local.closeSettings}
                onExport={(c) => void exportLocal(c)}
              />
            </ZoneBoundary>
          )}
          {settingsOpen && !gated && (
            <ZoneBoundary title="Settings couldn’t be shown" zone="settings">
            <SettingsPage
              key={settingsAt.n}
              initialSection={settingsAt.section}
              initialAt={settingsAt.at}
              settings={settings}
              onClose={() => setSettingsOpen(false)}
              onSave={setSettings}
              operationRunning={operationRunning}
              environments={saved.environments}
              connections={saved.connections}
              onSaveEnvironment={saved.saveEnvironment}
              onDeleteEnvironment={saved.removeEnvironment}
              untagged={saved.untagged}
              onSaveUntagged={saved.saveUntagged}
              initialEnvironment={settingsAt.environment}
              onTagConnection={(id, environment) => saved.updateMeta(id, { environment })}
            />
            </ZoneBoundary>
          )}
          {workspaceShown && WorkspacePage && !gated && (
            <ZoneBoundary title="The workspace couldn’t be shown" zone="the workspace">
              <Suspense fallback={null}>
                <WorkspacePage
                  key={workspaceShown}
                  id={workspaceShown}
                  saved={saved.connections}
                  environments={saved.environments}
                  onClose={workspaces.hide}
                  onCloseWorkspace={() => workspaces.close(workspaceShown)}
                />
              </Suspense>
            </ZoneBoundary>
          )}
          <div className={styles.tabs} style={{ display: pageOpen || gated ? 'none' : 'flex' }}>
            {connections.workspaces.map((tab) => (
              // A tab that fails alone: the other tabs (their live tails, their purges) go on.
              <ZoneBoundary
                key={tab.id}
                title="This tab couldn’t be shown"
                zone="a connection tab"
                hidden={pageOpen || tab.id !== connections.activeId}
              >
              <EnvironmentThemeScope environment={environmentOf(tab)} applied={tab.connected || tab.connecting}>
              <ConnectionWorkspace
                connection={tab}
                active={!pageOpen && tab.id === connections.activeId}
                saved={saved}
                settings={shown}
                sidebar={sidebar}
                onStatus={onStatus}
                onClose={() => closedTabs.close(tab.id)}
                onDockChange={setDock}
                onSaveSettings={setSettings}
                onOpenAiSettings={openAiSettings}
                onOpenInNewTab={connections.openInNewTab}
                onExportLocal={(c) => void exportLocal(c)}
                onHideStartItem={hideStartItem}
                onActivate={() => {
                  setSettingsOpen(false);
                  closeLocalSettings();
                  connections.activate(tab.id);
                }}
              />
              </EnvironmentThemeScope>
              </ZoneBoundary>
            ))}
          </div>
        </div>
        </div>
        {consoleOpen && (
          <LogConsole
            entries={logger.entries}
            onClear={logger.clear}
            onClose={() => setConsoleOpen(false)}
          />
        )}
        <EnvironmentThemeScope environment={activeEnvironment} applied={!pageOpen && (active.connected || active.connecting)}>
        <StatusBar
          connected={active.connected}
          connecting={active.connecting}
          name={tabName(active, activeSaved)}
          info={active.info}
          environment={activeEnvironment}
          allow={activeEnvironment ? activeEnvironment.allow : saved.untagged.allow}
          onOpenRules={() => openSettingsAt('environments', activeEnvironment?.id ?? NO_ENVIRONMENT_CARD)}
          reach={activeStatus?.reach}
          totals={activeStatus?.totals ?? []}
          purgeState={activeStatus?.purgeState ?? IDLE_PURGE}
          onCancelPurge={() => activeStatus?.cancelPurge()}
          logOpen={consoleOpen}
          unread={unread}
          unreadErrors={unreadErrors}
          onToggleLog={() => setConsoleOpen((v) => !v)}
          localRunning={local.runningCount}
          localStopped={!!activeSaved?.local && local.status(activeSaved.id).state !== 'running'}
          onEmulatorLog={active.connected && activeSaved?.local ? () => local.openLog(activeSaved.id) : undefined}
          setup={setupStatus}
          operation={activeStatus?.operation ?? null}
        />
        </EnvironmentThemeScope>
      </div>

      <NewLocalBrokerDialog
        open={local.createOpen}
        saved={saved}
        onClose={local.closeCreate}
        onCreated={connections.setUpLocal}
      />
      <LocalLogDialog
        id={local.logId}
        label={saved.connections.find((c) => c.id === local.logId)?.label ?? ''}
        onClose={local.closeLog}
      />

      {FEATURE_ACCOUNTS && <ProDialog />}

      {FEATURE_AI && <AiOverlays connections={saved.connections} environments={saved.environments} />}
      {FEATURE_ENTRA && <EntraSignInNotices connections={saved.connections} />}
      {FEATURE_SQL && FEATURE_AI && <SqlAssistantNotices connections={saved.connections} onOpen={openConnection} />}
      {FEATURE_GRAPHQL && FEATURE_AI && <GraphqlAssistantNotices connections={saved.connections} onOpen={openConnection} />}

      <ActivityLogContext.Provider value={openLog}>
        <Toaster className={styles.toaster} toasterId={APP_TOASTER} position="bottom-end" offset={{ vertical: 40 }} limit={4} />
      </ActivityLogContext.Provider>

      <ErrorDetailsDialog
        error={details?.error ?? null}
        info={details?.info}
        app={appInfo}
        statistics={errorsOn}
        onClose={() => setDetails(null)}
      />

      <CopyMenuOutlet root />

      <div className={styles.wcoNotch} aria-hidden="true" />
      </ErrorBoundary>
      </ErrorDetailsContext.Provider>
      </LocalBrokersContext.Provider>
      </McpContext.Provider>
      </AccountContext.Provider>
      </RatingAskQuietContext.Provider>
      </SettingsContext.Provider>
      </ResolvedThemeContext.Provider>
      </AppearanceContext.Provider>
    </FluentProvider>
  );
}
