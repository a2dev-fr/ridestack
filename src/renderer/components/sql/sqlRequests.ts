// What another part of the window asks of a saved SQL connection's tab (lot 4): a workspace's
// "Run on <conn> ▾" (a query, a migration file), the Model's DEV ↔ PROD ("Open in its
// console"). Kept here until the tab on that connection takes it; App opens the connection
// (`setConnectionOpener`), and the tab takes what waits for it once its server is read.
import type { ConsoleRequest } from './SqlConsole';

export type SqlTabRequest =
  | { kind: 'console'; request: Omit<ConsoleRequest, 'at' | 'database'> & { database?: string } }
  | { kind: 'model'; database?: string }
  /** A workspace's .graphql file, for a GraphQL connection's counter (GraphQL lot ②). */
  | { kind: 'graphql'; query: string; variables?: string }
  /** GraphQL lot ⑤ (15A): a type's table in the database behind the API, opened in its SQL tab. */
  | { kind: 'table'; database?: string; schema: string; name: string }
  /** GraphQL lot ⑤ (15A): a subscription's event as a message, opened in a broker tab's Composer. */
  | { kind: 'compose'; text: string; subject?: string };

const waiting = new Map<string, SqlTabRequest[]>();
const listeners = new Set<(savedId: string) => void>();
let opener: ((savedId: string) => void) | null = null;

/** App's way of opening a saved connection (a tab of its own, or the one already on it). */
export function setConnectionOpener(open: ((savedId: string) => void) | null): void {
  opener = open;
}

/** Asks the saved connection's tab for this, opening the connection. */
export function runOnConnection(savedId: string, req: SqlTabRequest): void {
  waiting.set(savedId, [...(waiting.get(savedId) ?? []), req]);
  for (const l of listeners) l(savedId);
  opener?.(savedId);
}

/** What waits for this connection, taken once. */
export function takeRequests(savedId: string): SqlTabRequest[] {
  const list = waiting.get(savedId) ?? [];
  waiting.delete(savedId);
  return list;
}

export function onRequests(listener: (savedId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
