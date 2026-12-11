// The journal of database changes on environments with rules (17A), and the copies before (decided
// 2026-11-16: a file per change on this computer, kept 30 days). The journal is encrypted JSON per
// environment (sealedStore); each copy is its own encrypted file in `<data folder>/sql-copies`, so
// a large copy never weighs on the journal, and goes after 30 days (its journal line stays).
import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { SqlJournalEntry } from '../../shared/types';
import { canEncrypt, decryptText, encryptText } from '../services/secretBox';
import { sealedStore } from './sealedStore';

/** Copies before are kept this long. */
export const COPY_DAYS = 30;
const COPY_MS = COPY_DAYS * 86_400_000;
/** Journal lines kept per environment. */
const MAX_LINES = 5000;

const store = sealedStore<Record<string, SqlJournalEntry[]>>('sql-journal', () => ({}));

export async function journalOf(environment: string): Promise<SqlJournalEntry[]> {
  const all = await store.read();
  const now = Date.now();
  return (all[environment] ?? []).map((e) => (e.copyId && now - e.at > COPY_MS ? { ...e, copyGone: true } : e));
}

export function addToJournal(environment: string, entry: Omit<SqlJournalEntry, 'id' | 'at'>): Promise<SqlJournalEntry> {
  return store.change((all) => {
    const line: SqlJournalEntry = { id: randomUUID(), at: Date.now(), ...entry };
    all[environment] = [line, ...(all[environment] ?? [])].slice(0, MAX_LINES);
    return line;
  });
}

/** The rows of a table as they were, every column as exact text (CONVERT … 126, ::text). */
export interface CopyBefore {
  database: string;
  schema: string;
  table: string;
  columns: string[];
  /** What changed each: an update puts values back, a delete puts the row back. */
  rows: { kind: 'update' | 'delete'; values: (string | null)[] }[];
}

const folder = (): string => path.join(app.getPath('userData'), 'sql-copies');
const fileOf = (id: string): string => path.join(folder(), `${id.replace(/[^\w-]/g, '')}.copy`);

export async function saveCopy(copy: CopyBefore): Promise<string> {
  const id = randomUUID();
  await mkdir(folder(), { recursive: true });
  const text = JSON.stringify(copy);
  await writeFile(fileOf(id), canEncrypt() ? `enc:${await encryptText(text)}` : `raw:${text}`, 'utf-8');
  return id;
}

export async function readCopy(id: string): Promise<CopyBefore | null> {
  try {
    const f = fileOf(id);
    if (Date.now() - (await stat(f)).mtimeMs > COPY_MS) return null;
    const data = await readFile(f, 'utf-8');
    const text = data.startsWith('enc:') ? (await decryptText(data.slice(4))).text : data.slice(4);
    return JSON.parse(text) as CopyBefore;
  } catch {
    return null;
  }
}

/** Deletes the copies older than 30 days (at start). */
export async function purgeOldCopies(): Promise<void> {
  try {
    const now = Date.now();
    for (const name of await readdir(folder())) {
      const f = path.join(folder(), name);
      if (now - (await stat(f)).mtimeMs > COPY_MS) await rm(f, { force: true });
    }
  } catch {
    // No folder yet.
  }
}
