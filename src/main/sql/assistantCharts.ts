// What AI assistants send to the SQL explorer (lot 3, decision 11A): charts and Statistics
// asked through MCP (`chart`, `profile`) and what the assistant reads in them (`show_reading`).
// Each is kept here, in memory, until a tab on its saved connection takes it: at once when one
// is open, else once the user opens the connection from the toast (decision 1A of lot 3). Only
// the read and the spec are kept, never rows: the console runs the read again.
//
// The board (pinned charts) is kept on this computer, per saved connection, encrypted like the
// other SQL stores (sealedStore): the read and the spec, never data.
import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import type { SqlAssistantEvent, SqlAssistantItem, SqlPinnedChart } from '../../shared/types';
import { checkSpec } from '../../shared/sqlChart';
import { sealedStore } from './sealedStore';

/** Items kept per connection, and for how long (a reading can come later). */
const MAX_PER_CONNECTION = 20;
const KEEP_MS = 2 * 60 * 60_000;

interface Kept {
  item: SqlAssistantItem;
  /** The assistant's MCP session: only it can add a reading. */
  session: string;
  taken: boolean;
}

const kept = new Map<string, Kept>();
let window: WebContents | null = null;

export function setSqlWindow(contents: WebContents): void {
  window = contents;
}

function tell(event: SqlAssistantEvent): void {
  if (window && !window.isDestroyed()) window.send('sql:assistant', event);
}

function sweep(): void {
  const now = Date.now();
  for (const [id, k] of kept) if (now - k.item.at > KEEP_MS) kept.delete(id);
}

/** Keeps an assistant's chart or statistics and tells the window. */
export function sendToWindow(item: Omit<SqlAssistantItem, 'id' | 'at'>, session: string, label: string, open: boolean): SqlAssistantItem {
  sweep();
  const full: SqlAssistantItem = { ...item, id: randomUUID(), at: Date.now() };
  kept.set(full.id, { item: full, session, taken: false });
  const mine = [...kept.values()].filter((k) => k.item.connectionId === item.connectionId).sort((a, b) => b.item.at - a.item.at);
  for (const old of mine.slice(MAX_PER_CONNECTION)) kept.delete(old.item.id);
  tell({ connectionId: item.connectionId, label, kind: item.kind, client: item.client, open });
  return full;
}

/** The assistant's reading of its chart or statistics; false when the id isn't its own (or is gone). */
export function addReading(id: string, session: string, reading: string, label: (connectionId: string) => string, open: (connectionId: string) => boolean): SqlAssistantItem | null {
  sweep();
  const k = kept.get(id);
  if (!k || k.session !== session) return null;
  k.item = { ...k.item, reading };
  k.taken = false;
  tell({ connectionId: k.item.connectionId, label: label(k.item.connectionId), kind: 'reading', client: k.item.client, open: open(k.item.connectionId) });
  return k.item;
}

/** The items a tab on this connection hasn't taken yet, oldest first. */
export function takeItems(connectionId: string): SqlAssistantItem[] {
  sweep();
  const out = [...kept.values()].filter((k) => k.item.connectionId === connectionId && !k.taken).sort((a, b) => a.item.at - b.item.at);
  for (const k of out) k.taken = true;
  return out.map((k) => k.item);
}

/** The MCP session that made an item (Ask Claude asks it first). */
export function sessionOfItem(id: string | undefined): string | undefined {
  return id ? kept.get(id)?.session : undefined;
}

// ─── The board ──────────────────────────────────────────────────────────────────────────────

const MAX_PINNED = 50;
const board = sealedStore<Record<string, SqlPinnedChart[]>>('sql-board', () => ({}));

const text = (v: unknown, name: string, max: number, required = true): string | undefined => {
  if (v === undefined || v === null || v === '') {
    if (required) throw new Error(`${name} is missing.`);
    return undefined;
  }
  if (typeof v !== 'string' || v.length > max) throw new Error(`${name} is too long.`);
  return v;
};

export async function boardOf(connectionId: string): Promise<SqlPinnedChart[]> {
  return [...((await board.read())[connectionId] ?? [])];
}

export function pin(connectionId: string, input: unknown): Promise<SqlPinnedChart[]> {
  const v = (input ?? {}) as Record<string, unknown>;
  const chart: SqlPinnedChart = {
    id: randomUUID(),
    title: text(v.title, 'The title', 200)!.trim() || 'Chart',
    database: text(v.database, 'The database', 256)!,
    sql: text(v.sql, 'The query', 100_000)!,
    spec: checkSpec(v.spec),
    ...(text(v.by, 'Who made it', 60, false) ? { by: text(v.by, 'Who made it', 60, false) } : {}),
    ...(text(v.request, 'The request', 1000, false) ? { request: text(v.request, 'The request', 1000, false) } : {}),
    at: Date.now(),
  };
  return board.change((all) => {
    const list = [chart, ...(all[connectionId] ?? [])];
    if (list.length > MAX_PINNED) throw new Error(`A board holds ${MAX_PINNED} charts: unpin one first.`);
    all[connectionId] = list;
    return [...list];
  });
}

export function unpin(connectionId: string, id: unknown): Promise<SqlPinnedChart[]> {
  return board.change((all) => {
    all[connectionId] = (all[connectionId] ?? []).filter((c) => c.id !== id);
    return [...all[connectionId]];
  });
}
