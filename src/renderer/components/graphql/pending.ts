// The operation a pasted cURL or fetch carried, from the gate to the tab that opens with it:
// kept here (memory, the window only) until that tab's counter takes it.
import type { GraphqlDraftView } from '../../../shared/types';

export type PendingOperation = NonNullable<GraphqlDraftView['operation']>;

const pending = new Map<string, PendingOperation>();

/** `key`: the saved connection's id, or "once" for a connection opened without saving. */
export function setPendingOperation(key: string, op: PendingOperation | undefined): void {
  if (op) pending.set(key, op);
  else pending.delete(key);
}

export function takePendingOperation(key: string): PendingOperation | undefined {
  const op = pending.get(key);
  pending.delete(key);
  return op;
}

const lastDocuments = new Map<string, PendingOperation>();

/** What a saved connection's counter held when its tab closed or reconnected (memory only: never on disk). */
export function rememberDocument(key: string, doc: PendingOperation): void {
  if (doc.query.trim() || doc.variables?.trim()) lastDocuments.set(key, doc);
  else lastDocuments.delete(key);
}

export function lastDocument(key: string): PendingOperation | undefined {
  return lastDocuments.get(key);
}
