// The data folder the app had under its former name. Ridestack was called Busrider, and Electron
// names the data folder after the product (%APPDATA%\Busrider, and "Busrider Dev" for a development
// build). A build that starts under the new name would find nothing there: the saved connections
// (encrypted with a key kept in that folder's "Local State"), the settings, the account, the local
// brokers and the Store's installation identity would all be left behind. The first start brings the
// folder over instead.
//
// Only node:fs and node:path: tests/legacyData.test.mjs runs this file as it is.
import { cpSync, existsSync, readdirSync, renameSync, rmdirSync, rmSync } from 'node:fs';
import path from 'node:path';

/** The product's name before Ridestack: what its data folders are called (and "Busrider Dev"). */
export const FORMER_NAME = 'Busrider';

/** What Chromium builds again by itself: not worth copying. */
const REBUILT = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache', 'Crashpad']);

/** What only a running process holds: a copy of it is no use, and a process that runs holds it open. */
const PROCESS_LOCKS = new Set(['LOCK', 'lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket']);

/** `none`: nothing to bring over; `moved` / `copied`: the former folder's data is now in the new one. */
export type FormerFolderResult = 'none' | 'moved' | 'copied' | 'failed';

/** Has the app used this folder, rather than Chromium just making it? */
export function hasAppData(dir: string): boolean {
  return ['Local State', 'connections.json', 'Local Storage'].some((name) => existsSync(path.join(dir, name)));
}

/**
 * Brings the former folder's data to the new one, once: only when the former folder holds data
 * and the new one holds none. The folder is moved (nothing copied: the local brokers' messages
 * can be large) unless a process still has a file of it open, then copied. Either way a folder
 * the app can use is never left half done: a copy is made beside the new folder and put in place
 * at the end, and a copy that fails leaves the former folder as it was.
 */
export function bringFormerFolder(from: string, to: string): FormerFolderResult {
  const source = path.resolve(from);
  const target = path.resolve(to);
  if (source.toLowerCase() === target.toLowerCase()) return 'none';
  if (!hasAppData(source) || hasAppData(target)) return 'none';

  // Electron makes its default data folder before the first line of the app runs: an empty one is
  // as good as none, and the former folder can still be moved into its place.
  if (isEmptyFolder(target)) {
    try {
      rmdirSync(target);
    } catch {
      // Held open: the data is copied into it instead.
    }
  }

  if (!existsSync(target)) {
    try {
      renameSync(source, target);
      return 'moved';
    } catch {
      // A file of it is open (the former build still runs), or the folder can't be renamed: copy it.
    }
  }

  const staging = `${target}.migrating`;
  try {
    rmSync(staging, { recursive: true, force: true });
    cpSync(source, staging, { recursive: true, filter: (file) => wanted(file, source) });
    if (existsSync(target)) {
      // Made by Chromium before the app ran: what it lacks comes in, what it has stays.
      cpSync(staging, target, { recursive: true, force: false, errorOnExist: false });
      rmSync(staging, { recursive: true, force: true });
    } else {
      renameSync(staging, target);
    }
    return 'copied';
  } catch {
    try {
      rmSync(staging, { recursive: true, force: true });
    } catch {
      // Left there: the next start clears it before copying again.
    }
    return 'failed';
  }
}

function isEmptyFolder(dir: string): boolean {
  try {
    return readdirSync(dir).length === 0;
  } catch {
    return false;
  }
}

function wanted(file: string, root: string): boolean {
  const name = path.basename(file);
  if (path.dirname(file) === root && REBUILT.has(name)) return false;
  return !PROCESS_LOCKS.has(name);
}
