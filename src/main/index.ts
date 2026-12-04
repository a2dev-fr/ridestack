import { app, BrowserWindow, session } from 'electron';
import path from 'node:path';
import started from 'electron-squirrel-startup';
// Must stay above the IPC imports: it picks the data folder, and the
// connections store opens it as soon as its module loads.
import { appFlavor, offscreenWindow } from './flavor';
import { offscreenOptions, showOffscreen } from './offscreen';
import { devServerUrl, indexHtml, isAppUrl } from './appUrl';
import { handle, listen } from './ipc/handle';
import { registerFeedbackIpc, systemLabel } from './feedback';
import { registerSupportIpc } from './support';
import { registerNoticesIpc } from './notices';
import { keepUninstallIcon } from './squirrel';
import { registerCrashIpc, setCrashWindow, watchCrashes } from './crashes';
import { registerBrokerIpc, resetBroker } from './ipc/broker';
import { registerConnectionsIpc } from './ipc/connections';
import { registerAppearanceIpc } from './ipc/appearance';
import { registerDialogIpc } from './ipc/dialog';
import { registerMcpIpc, setMcpWindow } from './ipc/mcp';
import { registerLocalIpc, setLocalWindow } from './ipc/local';
import { setSqlWindow } from './sql/assistantCharts';
import { setValueMapsWindow } from './sql/valueMaps';
import { setGraphqlWindow } from './graphql/assistantProposals';
import { registerResendIpc } from './ipc/resend';
import { registerComposerIpc } from './ipc/composer';
import { registerStorageIpc } from './ipc/storage';
import { registerSqlIpc } from './ipc/sql';
import { registerGraphqlIpc } from './ipc/graphql';
import { localBrokers } from './brokers/local/LocalBrokers';
import { setTrayEnabled, setTrayWindow } from './tray';
import { shutdownMcp, startMcpIfEnabled } from './mcp/server';
import { initTelemetry, registerTelemetryIpc } from './telemetry';
import { registerUpdatesIpc, startUpdateChecks } from './updates';
import { registerAccountIpc, startAccountChecks } from './account/account';
import { connectionsStore } from './services/ConnectionsStore';
import { FEATURE_ACCOUNTS, FEATURE_AI, FEATURE_ENTRA, FEATURE_GRAPHQL, FEATURE_LOCAL_BROKERS, FEATURE_SQL, FEATURE_STORAGE_EXPLORER } from '../shared/features';
import { registerEntraIpc } from './ipc/entra';

if (started) {
  app.quit();
}

// A packaged Ridestack never runs with a debugging port: anything on this computer could
// drive the window through it, connection secrets included. Chromium reads the switch
// itself, so the only answer is not to start.
if (app.isPackaged && (app.commandLine.hasSwitch('remote-debugging-port') || app.commandLine.hasSwitch('remote-debugging-pipe'))) {
  app.exit(1);
}

// What stops Ridestack or part of it is told to the window, or offered at the next start.
watchCrashes();

// The analytics SDK has to be set up before the app is ready.
initTelemetry();

// No remote-debugging port by default: an Electron/Chromium process exposing
// one is how browser-cookie stealers operate, so antivirus heuristics flag it.
// Tooling that needs CDP (e.g. the Electron MCP server) uses `npm run dev:debug`,
// which passes --remote-debugging-port=9222 explicitly.

/** What the app's page may be granted: its copy buttons and the start page's Paste. Nothing else. */
const ALLOWED_PERMISSIONS = new Set<string>(['clipboard-sanitized-write', 'clipboard-read']);

/**
 * Electron grants every permission (camera, microphone, location, notifications…) unless told
 * otherwise: Ridestack refuses them all but the clipboard, and that to its own page only.
 */
function denyPermissions(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(ALLOWED_PERMISSIONS.has(permission) && details.isMainFrame && isAppUrl(details.requestingUrl));
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) =>
    ALLOWED_PERMISSIONS.has(permission) && isAppUrl(details.requestingUrl ?? requestingOrigin),
  );
  ses.setDevicePermissionHandler(() => false);
  ses.setDisplayMediaRequestHandler((_request, callback) => callback(null));
}

// Any web contents, not only the window's (DevTools, one created later): no webview, no pop-up.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

const iconPath = app.isPackaged
  ? path.join(process.resourcesPath, 'ridestack.ico')
  : path.join(__dirname, '../../resources/ridestack.ico');

const createWindow = (): void => {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    // Smaller, the sidebar and the send bar leave the message list a line or two.
    minWidth: 800,
    minHeight: 560,
    ...(offscreenWindow ? offscreenOptions(1280, 800) : {}),
    icon: iconPath,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#999999',
      height: 32,
    },
    webPreferences: {
      preload: path.join(__dirname, 'index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // The preload only needs contextBridge/ipcRenderer, which sandboxed
      // preloads keep; Node stays out of reach of anything in the page.
      sandbox: true,
      // No DevTools in a packaged build: they would run anything in the page, under its bridge.
      devTools: !app.isPackaged,
    },
  });

  // The window only ever shows the app: no pop-ups, and no navigation away
  // from it (a link in a message body must not replace the UI with a page
  // that would get the preload's API).
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  setMcpWindow(mainWindow.webContents);
  setLocalWindow(mainWindow.webContents);
  if (FEATURE_SQL) {
    setSqlWindow(mainWindow.webContents);
    setValueMapsWindow(mainWindow.webContents);
  }
  if (FEATURE_GRAPHQL) setGraphqlWindow(mainWindow.webContents);
  setCrashWindow(mainWindow.webContents);
  setTrayWindow(mainWindow);
  mainWindow.webContents.on('will-navigate', (details) => {
    if (!isAppUrl(details.url)) details.preventDefault();
  });

  // A (re)load starts the UI disconnected, unable to see or cancel what the
  // previous page left running: stop it (purges, bulk actions, live tails) and
  // drop every tab's connection.
  mainWindow.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) void resetBroker();
  });

  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(indexHtml);
  }

  if (offscreenWindow) {
    showOffscreen(mainWindow);
  } else if (!app.isPackaged) {
    mainWindow.webContents.openDevTools();
  }
};

app.on('ready', async () => {
  denyPermissions();
  registerBrokerIpc();
  if (FEATURE_STORAGE_EXPLORER) registerStorageIpc();
  if (FEATURE_SQL) registerSqlIpc();
  if (FEATURE_GRAPHQL) registerGraphqlIpc();
  registerComposerIpc();
  registerConnectionsIpc();
  registerAppearanceIpc();
  registerDialogIpc();
  registerTelemetryIpc();
  registerFeedbackIpc();
  registerSupportIpc();
  registerCrashIpc();
  if (FEATURE_AI) registerMcpIpc();
  if (FEATURE_LOCAL_BROKERS) {
    registerLocalIpc();
    // The tray icon follows Settings › What's shown (the page says once its settings are read).
    // An agent's window off screen adds no icon by the clock either.
    listen('app:trayIcon', (_e, enabled: unknown) => setTrayEnabled(enabled === true && !offscreenWindow));
  }
  registerUpdatesIpc();
  if (FEATURE_ENTRA) registerEntraIpc();
  if (FEATURE_ACCOUNTS) {
    registerAccountIpc();
    // Copies to another connection come with Pro.
    registerResendIpc();
  }
  handle('app:info', () => ({ flavor: appFlavor, version: app.getVersion(), os: systemLabel(), arch: process.arch }));
  registerNoticesIpc();
  // The saved secrets are checked once (which ones this account can read) before the
  // window or an assistant asks for them; safeStorage only answers asynchronously.
  try {
    await connectionsStore.init();
  } catch (err) {
    console.error('[connections:init]', err);
  }
  createWindow();
  // An installed (Squirrel) build: its own icon in Settings › Apps.
  void keepUninstallIcon();
  // Whether this version is still allowed (ridestack.dev/updates/v1.json).
  startUpdateChecks();
  // The account's plan: Pro opens AI assistants and copies to another connection.
  if (FEATURE_ACCOUNTS) startAccountChecks();
  // AI assistants (Settings › AI assistants), if the user left it on. They
  // have their own connections: a window reload doesn't stop them.
  if (FEATURE_AI) void startMcpIfEnabled();
  // Local brokers kept running are found again; some start with Ridestack.
  // A window reload doesn't stop them either.
  if (FEATURE_LOCAL_BROKERS) void localBrokers.init();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

app.on('before-quit', () => {
  void resetBroker();
  if (FEATURE_AI) void shutdownMcp();
  if (FEATURE_LOCAL_BROKERS) localBrokers.stopForQuit();
});
