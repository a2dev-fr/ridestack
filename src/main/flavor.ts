// Which build is running, and where it keeps its data. Imported first by
// index.ts: the data folder must be set before anything (electron-store,
// Chromium's profile) reads it.
import { app } from 'electron';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { AppFlavor } from '../shared/types';
import { bringFormerFolder, FORMER_NAME } from './legacyData';

/**
 * - `dev`: `npm run dev`, not packaged.
 * - `store`: installed from the Microsoft Store (MSIX); Windows gives it its own data folder.
 * - `installer`: the Squirrel `.exe` (or an unpacked build).
 */
export const appFlavor: AppFlavor = !app.isPackaged
  ? 'dev'
  : process.windowsStore
    ? 'store'
    : 'installer';

/**
 * A test run's own data folder (RIDESTACK_DATA_DIR, dev builds only). Such a
 * run also gets its own MCP pipe (mcp/endpoint.ts): it never answers the
 * assistants of a development instance running next to it.
 */
export const isolatedDataDir: string | null =
  appFlavor === 'dev' && process.env.RIDESTACK_DATA_DIR ? path.resolve(process.env.RIDESTACK_DATA_DIR) : null;

/**
 * A window for an agent, not for the user (RIDESTACK_WINDOW=offscreen, dev builds only: the
 * run-ridestack skill). It is drawn outside every screen and never activated, with no taskbar
 * button, DevTools or tray icon; the agent drives and screenshots it over CDP.
 */
export const offscreenWindow = appFlavor === 'dev' && process.env.RIDESTACK_WINDOW === 'offscreen';

const appData = app.getPath('appData');

/** A message for the console only: this runs before anything can show one. */
function formerDataFailed(folder: string): void {
  console.warn(`Ridestack couldn’t bring the data of ${folder} over: it starts without it, and the former folder is untouched.`);
}

if (appFlavor === 'dev') {
  // Keep development data (connections, settings, cache) apart from the
  // installed app, so both can run side by side without sharing state.
  // RIDESTACK_DATA_DIR gives a test run a folder of its own (e.g. against
  // local brokers), next to a development instance already running.
  const devData = isolatedDataDir ?? path.join(appData, 'Ridestack Dev');
  // The folders of the app's former name (Busrider) come over once, before anything opens them.
  if (!isolatedDataDir && bringFormerFolder(path.join(appData, `${FORMER_NAME} Dev`), devData) === 'failed') {
    formerDataFailed(`${FORMER_NAME} Dev`);
  }
  // The installed app's folder: under the new name, or the former one while it hasn't started yet.
  const installedData =
    [app.getPath('userData'), path.join(appData, FORMER_NAME)].find((dir) => existsSync(path.join(dir, 'connections.json'))) ??
    app.getPath('userData');
  // First run of "Ridestack Dev" only: start with the installed app's saved
  // connections. They are encrypted with a key kept in that folder's "Local
  // State" (itself protected by the Windows account), so both files travel
  // together. A test run's own folder starts empty: it must never list the
  // user's real connections (PROD among them).
  if (!isolatedDataDir && devData !== installedData && !existsSync(devData)) {
    try {
      mkdirSync(devData, { recursive: true });
      for (const file of ['Local State', 'connections.json']) {
        const source = path.join(installedData, file);
        if (existsSync(source)) copyFileSync(source, path.join(devData, file));
      }
    } catch {
      // Not worth failing the start over: the connections can be re-entered.
    }
  }
  app.setPath('userData', devData);
} else if (
  // Only the app itself takes the former folder over: a side build ("Ridestack DEV") must never.
  path.basename(app.getPath('userData')) === 'Ridestack' &&
  bringFormerFolder(path.join(appData, FORMER_NAME), app.getPath('userData')) === 'failed'
) {
  // An installed build: %APPDATA%\Busrider is now %APPDATA%\Ridestack (the Store build's too).
  formerDataFailed(FORMER_NAME);
}
