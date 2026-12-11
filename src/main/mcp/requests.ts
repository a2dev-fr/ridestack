// Assistants refused a locked connection: Ridestack shows their request until
// the user unlocks the connection or dismisses it. At most one request per
// connection every 5 minutes, so an assistant can't keep asking.
import { randomUUID } from 'node:crypto';
import type { McpAccessRequest } from '../../shared/types';
import { notifyMcp } from './events';

/** A new request for the same connection is shown at most this often. */
const REQUEST_EVERY_MS = 5 * 60_000;
/** A request nobody answered goes away by itself. */
const REQUEST_LIFE_MS = 15 * 60_000;

const requests = new Map<string, McpAccessRequest>();
/** Connection id → when its last request was shown (dismissed ones included). */
const lastShown = new Map<string, number>();

function prune(): void {
  const since = Date.now() - REQUEST_LIFE_MS;
  for (const [id, r] of requests) if (r.at < since) requests.delete(id);
}

export function listRequests(): McpAccessRequest[] {
  prune();
  return [...requests.values()].sort((a, b) => a.at - b.at);
}

/**
 * Shows a request, unless one was shown for this connection less than 5
 * minutes ago. Says whether the user was asked (now or recently).
 */
export function fileRequest(request: Omit<McpAccessRequest, 'id' | 'at'>): 'asked' | 'recently' {
  prune();
  const now = Date.now();
  const last = lastShown.get(request.connectionId);
  if (last !== undefined && now - last < REQUEST_EVERY_MS) return 'recently';
  lastShown.set(request.connectionId, now);
  const full: McpAccessRequest = { ...request, id: randomUUID(), at: now };
  requests.set(full.id, full);
  notifyMcp();
  return 'asked';
}

/** The user answered (dismissed it): the 5 minutes still run. */
export function dismissRequest(id: string): void {
  if (requests.delete(id)) notifyMcp();
}

/** The connection was unlocked, or AI access stopped: its requests are answered. */
export function clearRequests(connectionId?: string): void {
  let changed = false;
  for (const [id, r] of requests) {
    if (connectionId === undefined || r.connectionId === connectionId) {
      requests.delete(id);
      changed = true;
    }
  }
  if (connectionId === undefined) lastShown.clear();
  if (changed) notifyMcp();
}
