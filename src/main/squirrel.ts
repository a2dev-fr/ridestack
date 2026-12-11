// An installed (Squirrel) build: the root Squirrel installs it in, %LOCALAPPDATA%\ridestack, and
// what Ridestack keeps there.
import { app } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { copyIfChanged } from './copyIfChanged';

/**
 * Squirrel installs each version in its own folder (app-1.2.0) next to Update.exe; that root
 * keeps the same path across updates. Null when Squirrel didn't install this build (Store,
 * unpacked, dev).
 */
export function squirrelRoot(): string | null {
  if (process.platform !== 'win32' || !app.isPackaged || process.windowsStore) return null;
  const root = path.resolve(path.dirname(process.execPath), '..');
  return existsSync(path.join(root, 'Update.exe')) ? root : null;
}

/**
 * The icon of Ridestack's entry in Settings › Apps. Squirrel points the entry at app.ico in its
 * root, and downloads that file from the installer's iconUrl (forge.config.ts) when it installs
 * or updates: without the network, or if the website refuses, it is missing or wrong. Ridestack
 * puts back the icon it ships, with every size up to 256 px, at each start.
 */
export async function keepUninstallIcon(): Promise<void> {
  const root = squirrelRoot();
  if (!root) return;
  try {
    await copyIfChanged(path.join(process.resourcesPath, 'ridestack.ico'), path.join(root, 'app.ico'));
  } catch (err) {
    console.warn('[squirrel] Couldn’t put the uninstall icon back', err);
  }
}
