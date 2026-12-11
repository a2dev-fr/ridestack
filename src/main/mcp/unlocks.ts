// Locked connections (PROD, or ones that look like production) the user
// opened to assistants for a while, read-only. Kept in memory only: they all
// lock again when Ridestack closes, when Windows locks, when AI access stops,
// and each one at its time.
import { powerMonitor } from 'electron';
import type { McpUnlock } from '../../shared/types';
import { connectionsStore } from '../services/ConnectionsStore';
import { addActivity } from './activity';
import { notifyMcp } from './events';
import { mcpOptions } from './settings';

/** The durations the window offers (minutes); null: until Ridestack closes. */
const DURATIONS = [15, 60];

const unlocks = new Map<string, McpUnlock & { timer: NodeJS.Timeout | null }>();

/** Logs a lock or unlock as the user's own entry of the activity. */
function log(connectionId: string, summary: string): void {
  const saved = connectionsStore.list().find((c) => c.id === connectionId);
  const environment = connectionsStore.environments().find((e) => e.id === saved?.environment)?.name;
  addActivity({
    client: 'You',
    byUser: true,
    tool: 'unlock',
    summary,
    connection: saved ? { id: saved.id, label: saved.label, environment } : undefined,
    result: 'done',
  });
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** An unlock as it is told, without its timer. */
function told(u: McpUnlock): McpUnlock {
  return { connectionId: u.connectionId, until: u.until, content: u.content, at: u.at };
}

export function listUnlocks(): McpUnlock[] {
  return [...unlocks.values()].map(told);
}

/** The unlock of a connection, while it lasts. */
export function unlockOf(connectionId: string): McpUnlock | undefined {
  const u = unlocks.get(connectionId);
  if (!u) return undefined;
  if (u.until !== null && u.until <= Date.now()) {
    lock(connectionId, 'time');
    return undefined;
  }
  return told(u);
}

/** Opens a locked connection, read-only; `minutes` null: until Ridestack closes. */
export function unlock(connectionId: string, minutes: number | null, content: boolean): void {
  if (minutes !== null && !DURATIONS.includes(minutes)) throw new Error('Unknown duration.');
  const previous = unlocks.get(connectionId);
  if (previous?.timer) clearTimeout(previous.timer);
  const at = Date.now();
  const until = minutes === null ? null : at + minutes * 60_000;
  const timer = until === null ? null : setTimeout(() => lock(connectionId, 'time'), until - at);
  unlocks.set(connectionId, { connectionId, until, content, at, timer });
  log(
    connectionId,
    `Unlocked for AI, read-only, ${minutes === null ? 'until Ridestack closes' : minutes === 60 ? 'for 1 hour' : `for ${minutes} min`} · ${content ? 'with message content' : 'metadata only'}`,
  );
  notifyMcp();
}

/** Why a connection locked again, for the activity. */
type LockCause = 'user' | 'time' | 'screen' | 'stop';

const CAUSE: Record<LockCause, string> = {
  user: 'Locked again',
  time: 'Locked again: its time ended',
  screen: 'Locked again: Windows was locked',
  stop: 'Locked again: AI access stopped',
};

export function lock(connectionId: string, cause: LockCause = 'user'): void {
  const u = unlocks.get(connectionId);
  if (!u) return;
  if (u.timer) clearTimeout(u.timer);
  unlocks.delete(connectionId);
  log(connectionId, `${CAUSE[cause]}${cause === 'user' ? ` at ${clock(Date.now())}` : ''}`);
  notifyMcp();
}

export function lockAll(cause: LockCause): void {
  for (const id of [...unlocks.keys()]) lock(id, cause);
}

let watching = false;

/** Windows locks: every unlock ends, unless the user turned that off (once the app is ready). */
export function watchScreenLock(): void {
  if (watching) return;
  watching = true;
  powerMonitor.on('lock-screen', () => {
    if (mcpOptions().relockOnScreenLock) lockAll('screen');
  });
}
