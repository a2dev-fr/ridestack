// Local brokers: the emulator processes, their settings and keys, and the
// setting up of a new one. Keys added to a broker never reach the renderer:
// their connection strings go to the clipboard from here.
import { clipboard, shell, type WebContents } from 'electron';
import { handle } from './handle';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { connectionsStore } from '../services/ConnectionsStore';
import { localBrokers } from '../brokers/local/LocalBrokers';
import { emulatorAvailable, emulatorVersion } from '../brokers/local/paths';
import {
  cancelSetup,
  createLocalBroker,
  emptyLocalBroker,
  exportLocalBroker,
  onSetupProgress,
  recopyLocalBroker,
  setUpLocalBroker,
} from '../brokers/local/setup';
import { LOCAL_ROOT_KEY_NAME, localConnectionString } from '../../shared/local';
import type { LocalBrokerCreateInput, LocalBrokerRight, LocalBrokerSettings, SavedConnection } from '../../shared/types';

let window: WebContents | null = null;

/** The window that gets status and setup events. */
export function setLocalWindow(contents: WebContents): void {
  window = contents;
}

function send(channel: string, payload: unknown): void {
  if (window && !window.isDestroyed()) window.send(channel, payload);
}

/** The window's list of saved connections is stale (a broker created or emptied elsewhere); tabs on `reconnect` connect again. */
export function connectionsChanged(reconnect?: string): void {
  send('conn:changed', { reconnect });
}

/** Bytes of the files in a folder and its subfolders. */
function folderSize(dir: string): number {
  let total = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      total += entry.isDirectory() ? folderSize(full) : statSync(full).size;
    }
  } catch {
    // Not created yet, or a file went away meanwhile.
  }
  return total;
}

/** Settings the emulator reads only at start. */
export const RESTART_ON: readonly (keyof LocalBrokerSettings)[] =['port', 'network', 'checkKeys', 'autoCreate', 'tls'];

function id(value: unknown): string {
  if (typeof value !== 'string' || !connectionsStore.localBroker(value)) throw new Error('This local broker no longer exists.');
  return value;
}

/** A change to keys or start settings applies at once to a running broker. */
async function restartIfRunning(brokerId: string): Promise<void> {
  if (localBrokers.isRunning(brokerId)) await localBrokers.restart(brokerId);
}

/** What saving a local broker's settings did. */
export interface LocalUpdate {
  saved: SavedConnection;
  /** It ran and a setting the emulator reads only at start changed: it was started again on it. */
  restarted: boolean;
  /** Why it didn't start again (the settings are saved all the same). */
  restartError?: Error;
}

/**
 * Saves a local broker's settings, whoever changed them (its settings, its card's
 * "Use port", an assistant); a running broker restarts when the emulator reads one
 * only at start.
 */
export async function updateLocalBroker(brokerId: string, patch: Partial<LocalBrokerSettings>): Promise<LocalUpdate> {
  const target = id(brokerId);
  const before = connectionsStore.localBroker(target);
  const saved = await connectionsStore.updateLocal(target, patch);
  const after = connectionsStore.localBroker(target);
  // The window's list now shows the new port in every card, overview and connection string.
  connectionsChanged();
  if (!before || !after || !RESTART_ON.some((k) => before[k] !== after[k]) || !localBrokers.isRunning(target)) {
    return { saved, restarted: false };
  }
  // On its old port while running: stopped there, started on the new one.
  try {
    await localBrokers.stop(target);
    await localBrokers.start(target);
    return { saved, restarted: true };
  } catch (err) {
    return { saved, restarted: false, restartError: err instanceof Error ? err : new Error(String(err)) };
  }
}

export function registerLocalIpc(): void {
  localBrokers.onStatus((status) => send('local:status', status));
  onSetupProgress((progress) => send('local:setup', progress));

  handle('local:emulator', () => ({ available: emulatorAvailable(), version: emulatorVersion() }));
  handle('local:statuses', () => localBrokers.statuses());
  handle('local:suggestPort', (_e, after: unknown) =>
    localBrokers.freePort(typeof after === 'number' && Number.isInteger(after) ? after + 1 : undefined),
  );
  handle('local:create', async (_e, input: LocalBrokerCreateInput) => {
    const saved = await createLocalBroker(input);
    if (saved.local) mkdirSync(saved.local.dataDir, { recursive: true });
    return saved;
  });
  handle('local:setUp', (_e, brokerId: unknown, sessionId: unknown) =>
    setUpLocalBroker(id(brokerId), String(sessionId)),
  );
  handle('local:start', (_e, brokerId: unknown) => localBrokers.start(id(brokerId)));
  handle('local:stop', (_e, brokerId: unknown) => localBrokers.stop(id(brokerId)));
  handle('local:restart', (_e, brokerId: unknown) => localBrokers.restart(id(brokerId)));
  handle('local:update', async (_e, brokerId: unknown, patch: Partial<LocalBrokerSettings>) => {
    const update = await updateLocalBroker(id(brokerId), patch);
    if (update.restartError) throw update.restartError;
    return update.saved;
  });
  handle('local:empty', (_e, brokerId: unknown) => emptyLocalBroker(id(brokerId)));
  handle('local:recopy', (_e, brokerId: unknown) => recopyLocalBroker(id(brokerId)));
  handle('local:export', (_e, brokerId: unknown) => exportLocalBroker(id(brokerId)));
  handle('local:addKey', async (_e, brokerId: unknown, name: unknown, rights: unknown) => {
    const target = id(brokerId);
    const saved = await connectionsStore.addLocalKey(target, {
      name: String(name ?? '').trim(),
      key: randomBytes(32).toString('base64'),
      rights: Array.isArray(rights) ? (rights.filter((r) => typeof r === 'string') as LocalBrokerRight[]) : [],
    });
    await restartIfRunning(target);
    return saved;
  });
  handle('local:removeKey', async (_e, brokerId: unknown, name: unknown) => {
    const target = id(brokerId);
    const saved = await connectionsStore.removeLocalKey(target, String(name ?? ''));
    await restartIfRunning(target);
    return saved;
  });
  handle('local:copyConnectionString', async (_e, brokerId: unknown, keyName: unknown) => {
    const broker = connectionsStore.localBroker(id(brokerId));
    if (!broker) return;
    if (keyName === undefined || keyName === LOCAL_ROOT_KEY_NAME) {
      await clipboard.writeText(localConnectionString(broker.port));
      return;
    }
    const key = (await connectionsStore.localKeys(broker.id)).find((k) => k.name === keyName);
    if (!key) throw new Error('This key no longer exists.');
    await clipboard.writeText(localConnectionString(broker.port, key.name, key.key));
  });
  handle('local:log', (_e, brokerId: unknown) => localBrokers.log(id(brokerId)));
  handle('local:recordCounts', (_e, brokerId: unknown, counts: unknown) => {
    connectionsStore.recordLocalCounts(id(brokerId), counts);
  });
  // Asked by an overview that can outlive its broker by a moment (just deleted): 0 then.
  handle('local:dataSize', (_e, brokerId: unknown) => {
    const broker = typeof brokerId === 'string' ? connectionsStore.localBroker(brokerId) : undefined;
    return broker ? folderSize(broker.dataDir) : 0;
  });
  handle('local:openFolder', async (_e, brokerId: unknown) => {
    const broker = connectionsStore.localBroker(id(brokerId));
    if (!broker) return;
    mkdirSync(broker.dataDir, { recursive: true });
    await shell.openPath(broker.dataDir);
  });
}

/** Deleting a local broker's connection: its setup stops, its emulator and folder go. */
export async function removeLocalBroker(brokerId: string): Promise<void> {
  if (!connectionsStore.localBroker(brokerId)) return;
  cancelSetup(brokerId);
  await localBrokers.remove(brokerId);
}
