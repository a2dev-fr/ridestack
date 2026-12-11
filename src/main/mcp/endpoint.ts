// Where the relay (relay/, the `ridestack-mcp` command assistants start) and
// this app meet, and where the relay itself lives.
import { app } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appFlavor, isolatedDataDir } from '../flavor';
import { squirrelRoot } from '../squirrel';

const RELAY_FILE = process.platform === 'win32' ? 'ridestack-mcp.exe' : 'ridestack-mcp';

/**
 * Pipe name (Windows) or socket path the relay is given with --endpoint.
 * Pipe names are shared by the whole machine: the user and the build are in
 * it, so two accounts or a dev build next to the installed app never collide
 * (the relay also checks that the pipe belongs to its own user).
 */
export function relayEndpoint(): string {
  if (process.platform !== 'win32') return path.join(mcpDataDir(), 'mcp.sock');
  let user = 'user';
  try {
    user = os.userInfo().username || user;
  } catch {
    // No user name (unusual accounts): the default still works for one user.
  }
  // A test run with its own data folder gets its own pipe as well.
  const run = isolatedDataDir
    ? `-${createHash('sha256').update(isolatedDataDir.toLowerCase()).digest('hex').slice(0, 8)}`
    : '';
  return `ridestack-mcp-${appFlavor}-${user.replace(/[^A-Za-z0-9_.-]/g, '_')}${run}`;
}

/**
 * Folder of the key file (and of the socket outside Windows), in the data
 * folder: only this account can read it.
 */
export function mcpDataDir(): string {
  return path.join(app.getPath('userData'), 'mcp');
}

/** The key the relay must send first, rewritten at each start of the server. */
export function relayKeyFile(): string {
  return path.join(mcpDataDir(), 'key');
}

/** What `net.Server.listen` takes for that endpoint. */
export function listenPath(): string {
  const endpoint = relayEndpoint();
  return process.platform === 'win32' ? `\\\\.\\pipe\\${endpoint}` : endpoint;
}

/** The relay as built (dev: cargo's output, see README) or packaged (resources). */
function bundledRelay(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, RELAY_FILE)
    : path.join(app.getAppPath(), 'relay', 'target', 'release', RELAY_FILE);
}

/**
 * Keeps `to` identical to `from`. A relay an assistant is running can be
 * renamed but not overwritten (Windows), so it is moved aside first.
 */
function refreshCopy(from: string, to: string): void {
  if (!existsSync(from)) return;
  // Copies moved aside earlier, once no assistant runs them any more.
  const dir = path.dirname(to);
  for (const name of readdirSync(dir)) {
    if (name.startsWith(`${RELAY_FILE}.`) && name.endsWith('.old')) {
      try {
        rmSync(path.join(dir, name), { force: true });
      } catch {
        // Still running: next time.
      }
    }
  }
  const fresh = readFileSync(from);
  if (existsSync(to) && readFileSync(to).equals(fresh)) return;
  const next = `${to}.new`;
  writeFileSync(next, fresh);
  try {
    renameSync(next, to);
  } catch {
    renameSync(to, `${to}.${Date.now()}.old`);
    renameSync(next, to);
  }
}

let commandPath: string | undefined;

/**
 * The Store build's alias of the relay (build/relayAlias.ts): a command that
 * survives updates, run with the package's identity (so it reads the key the
 * app wrote in its own data folder, which Windows keeps per package).
 */
function storeAlias(): string | undefined {
  if (appFlavor !== 'store' || process.platform !== 'win32') return undefined;
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  const alias = path.join(local, 'Microsoft', 'WindowsApps', RELAY_FILE);
  // An alias is a link only Windows reads: it can be seen, not opened.
  try {
    lstatSync(alias);
    return alias;
  } catch {
    return undefined;
  }
}

/**
 * Path for the assistant's configuration. An installed (Squirrel) build keeps
 * a copy at its root, and the Store build has an alias, so the configuration
 * survives updates.
 */
export function relayCommandPath(): string {
  if (commandPath) return commandPath;
  const alias = storeAlias();
  if (alias) {
    commandPath = alias;
    return alias;
  }
  const bundled = bundledRelay();
  const root = squirrelRoot();
  commandPath = bundled;
  if (root) {
    const stable = path.join(root, RELAY_FILE);
    try {
      refreshCopy(bundled, stable);
      commandPath = stable;
    } catch {
      // Keep pointing at this version's copy: it works until the next update.
    }
  }
  return commandPath;
}

export function relayCommandMissing(): boolean {
  const command = relayCommandPath();
  if (command === storeAlias()) return false;
  return !existsSync(command);
}
