// Operations AI assistants propose for a GraphQL connection (propose_operation, decision 17A, lot
// ⑤): each waits here, in memory, until a tab on its saved connection takes it into its counter,
// marked "Proposed by <assistant>" with why; at once when a tab is open, else once the user opens
// the connection from the toast. Nothing here runs anything: the user does, under the tab's rules.
import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import type { GraphqlAssistantEvent, GraphqlAssistantItem } from '../../shared/types';

const MAX_PER_CONNECTION = 20;
const KEEP_MS = 2 * 60 * 60_000;

const kept = new Map<string, { item: GraphqlAssistantItem; taken: boolean }>();
let window: WebContents | null = null;

export function setGraphqlWindow(contents: WebContents): void {
  window = contents;
}

function sweep(): void {
  const now = Date.now();
  for (const [id, k] of kept) if (now - k.item.at > KEEP_MS) kept.delete(id);
}

export function proposeToWindow(item: Omit<GraphqlAssistantItem, 'id' | 'at'>, label: string, open: boolean): GraphqlAssistantItem {
  sweep();
  const full: GraphqlAssistantItem = { ...item, id: randomUUID(), at: Date.now() };
  kept.set(full.id, { item: full, taken: false });
  const mine = [...kept.values()].filter((k) => k.item.connectionId === item.connectionId).sort((a, b) => b.item.at - a.item.at);
  for (const old of mine.slice(MAX_PER_CONNECTION)) kept.delete(old.item.id);
  const event: GraphqlAssistantEvent = { connectionId: item.connectionId, label, client: item.client, ...(item.name ? { name: item.name } : {}), open };
  if (window && !window.isDestroyed()) window.send('gql:assistant', event);
  return full;
}

/** The proposals a tab on this connection hasn't taken yet, oldest first. */
export function takeProposals(connectionId: string): GraphqlAssistantItem[] {
  sweep();
  const out = [...kept.values()].filter((k) => k.item.connectionId === connectionId && !k.taken).sort((a, b) => a.item.at - b.item.at);
  for (const k of out) k.taken = true;
  return out.map((k) => k.item);
}
