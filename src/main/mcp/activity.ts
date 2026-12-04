// The AI assistants' requests, kept 30 days on this computer (mcp-activity.json
// in the data folder). Entries say what was asked and how it went: tool,
// connection, entity, counts. Never message content.
import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { McpActivityEntry } from '../../shared/types';

const MAX_ENTRIES = 1000;
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const SAVE_DELAY_MS = 1000;

let entries: McpActivityEntry[] | null = null;
let saveTimer: NodeJS.Timeout | null = null;
const listeners = new Set<(entry: McpActivityEntry) => void>();

function file(): string {
  return path.join(app.getPath('userData'), 'mcp-activity.json');
}

function isEntry(value: unknown): value is McpActivityEntry {
  const v = value as McpActivityEntry;
  return (
    !!v &&
    typeof v === 'object' &&
    typeof v.id === 'string' &&
    typeof v.at === 'number' &&
    typeof v.tool === 'string' &&
    typeof v.summary === 'string' &&
    typeof v.client === 'string' &&
    // Every result: an entry of a denied, unanswered or withdrawn change is kept across restarts too.
    (v.result === 'done' ||
      v.result === 'locked' ||
      v.result === 'error' ||
      v.result === 'denied' ||
      v.result === 'expired' ||
      v.result === 'withdrawn')
  );
}

/** Oldest first, as kept on disk. */
function load(): McpActivityEntry[] {
  if (entries) return entries;
  entries = [];
  try {
    const parsed: unknown = JSON.parse(readFileSync(file(), 'utf8'));
    if (Array.isArray(parsed)) entries = parsed.filter(isEntry);
  } catch {
    // None yet, or unreadable: start a new log.
  }
  prune();
  return entries;
}

function prune(): void {
  if (!entries) return;
  const since = Date.now() - MAX_AGE_MS;
  entries = entries.filter((e) => e.at >= since).slice(-MAX_ENTRIES);
}

function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void save();
  }, SAVE_DELAY_MS);
}

async function save(): Promise<void> {
  if (!entries) return;
  const target = file();
  const next = `${target}.tmp`;
  try {
    await writeFile(next, JSON.stringify(entries), 'utf8');
    await rename(next, target);
  } catch {
    // The log is a convenience: a failed write must not fail the request.
  }
}

/** Newest first. */
export function listActivity(): McpActivityEntry[] {
  prune();
  return [...load()].reverse();
}

export function addActivity(entry: Omit<McpActivityEntry, 'id' | 'at'> & { at?: number }): McpActivityEntry {
  const full: McpActivityEntry = { ...entry, id: randomUUID(), at: entry.at ?? Date.now() };
  load().push(full);
  prune();
  scheduleSave();
  for (const listener of listeners) listener(full);
  return full;
}

export async function clearActivity(): Promise<void> {
  entries = [];
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  await save();
}

/** Writes what is pending (the app quits). */
export async function flushActivity(): Promise<void> {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  await save();
}

export function onActivity(listener: (entry: McpActivityEntry) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
