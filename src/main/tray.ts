// Ridestack's icon in the Windows notification area (by the clock): its menu
// brings the window back, runs the local brokers (start, stop, restart, copy
// the connection string, connect) and quits. Windows only; Settings › What's
// shown turns it off.
import { app, BrowserWindow, Menu, Tray, clipboard, nativeImage, type MenuItemConstructorOptions } from 'electron';
import path from 'node:path';
import { connectionsStore } from './services/ConnectionsStore';
import { localBrokers } from './brokers/local/LocalBrokers';
import { localConnectionString } from '../shared/local';
import type { LocalBrokerState, TrayCommand } from '../shared/types';

let tray: Tray | null = null;
let window: BrowserWindow | null = null;
let listening = false;

const STATE: Record<LocalBrokerState, string> = {
  running: 'Running',
  starting: 'Starting…',
  stopping: 'Stopping…',
  stopped: 'Stopped',
  failed: 'Stopped',
};

function iconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'ridestack.ico')
    : path.join(app.getAppPath(), 'resources', 'ridestack.ico');
}

/** Shows the window, in front, and optionally asks the page to do something. */
function show(command?: TrayCommand): void {
  const win = window;
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (command) win.webContents.send('tray:command', command);
}

function act(id: string, action: 'start' | 'stop' | 'restart'): void {
  void localBrokers[action](id).catch(() => {
    // The broker's card says what went wrong (port in use, crash).
  });
}

function menu(): Menu {
  const brokers = connectionsStore.localBrokers();
  const items: MenuItemConstructorOptions[] = [
    { label: 'Open Ridestack', click: () => show() },
    { type: 'separator' },
    { label: brokers.length > 0 ? 'Local brokers' : 'No local broker yet', enabled: false },
  ];
  for (const b of brokers) {
    const state = localBrokers.status(b.id).state;
    const running = state === 'running';
    const busy = state === 'starting' || state === 'stopping';
    items.push({
      label: `${b.label}  ·  ${STATE[state]}`,
      submenu: [
        { label: `localhost:${b.port}`, enabled: false },
        { label: 'Connect in Ridestack', click: () => show({ kind: 'open', connectionId: b.id }) },
        { label: 'Copy the connection string', click: () => void clipboard.writeText(localConnectionString(b.port)).catch(() => undefined) },
        { type: 'separator' },
        running
          ? { label: 'Stop', click: () => act(b.id, 'stop') }
          : { label: 'Start', enabled: !busy, click: () => act(b.id, 'start') },
        { label: 'Restart', enabled: running, click: () => act(b.id, 'restart') },
      ],
    });
  }
  items.push(
    { label: 'New local broker…', click: () => show({ kind: 'newLocalBroker' }) },
    { type: 'separator' },
    { label: 'Settings', click: () => show({ kind: 'settings' }) },
    { label: 'Quit Ridestack', click: () => app.quit() },
  );
  return Menu.buildFromTemplate(items);
}

function refresh(): void {
  if (!tray || tray.isDestroyed()) return;
  const running = connectionsStore.localBrokers().filter((b) => localBrokers.status(b.id).state === 'running').length;
  tray.setToolTip(
    running === 0 ? 'Ridestack' : `Ridestack · ${running === 1 ? '1 local broker running' : `${running} local brokers running`}`,
  );
}

/** The window the tray brings back. */
export function setTrayWindow(win: BrowserWindow): void {
  window = win;
}

/** Shows or hides the icon (the page says, from its settings). Windows only. */
export function setTrayEnabled(enabled: boolean): void {
  if (process.platform !== 'win32') return;
  if (!enabled) {
    tray?.destroy();
    tray = null;
    return;
  }
  if (tray && !tray.isDestroyed()) return;
  tray = new Tray(nativeImage.createFromPath(iconPath()));
  tray.on('click', () => show());
  // Built when it opens: brokers added, renamed or moved since show as they are.
  tray.on('right-click', () => tray?.popUpContextMenu(menu()));
  if (!listening) {
    listening = true;
    localBrokers.onStatus(() => refresh());
  }
  refresh();
}
