// The value mappings of integer columns (shared/sqlValueMap.ts), kept on this computer, encrypted like
// the other SQL stores. Keyed by database · schema · table · column, not by connection: the twins of a
// database (DEV and PROD of one name) share them (6A). Only labels and where they are read, never data.
// Proposals sent by assistants (propose_value_mapping) wait in memory until a tab shows them; nothing
// is kept before the user accepts.
import type { WebContents } from 'electron';
import { checkMap, checkTarget, mapKey, type SqlValueMap, type SqlValueMapEntry, type SqlValueMapTarget } from '../../shared/sqlValueMap';
import { sealedStore } from './sealedStore';

/** Mappings kept at most. */
const MAX_MAPS = 5000;

type Maps = Record<string, SqlValueMapEntry>;

const store = sealedStore<Maps>('sql-value-maps', () => ({}));
let window: WebContents | null = null;

export function setValueMapsWindow(contents: WebContents): void {
  window = contents;
}

function changed(database: string): void {
  if (window && !window.isDestroyed()) window.send('sql:valueMaps', { database });
}

/** The mappings of a database (all of them without one). */
export async function valueMapsOf(database?: string): Promise<SqlValueMapEntry[]> {
  const all = await store.read();
  return Object.values(all).filter((e) => !database || e.target.database === database);
}

/** A column's mapping, if it has one. */
export async function valueMapOf(target: SqlValueMapTarget): Promise<SqlValueMapEntry | undefined> {
  return (await store.read())[mapKey(target)];
}

/** Keeps a column's mapping (checked), replacing the one it had. */
export async function saveValueMap(targetIn: unknown, mapIn: unknown, by = 'You'): Promise<SqlValueMapEntry> {
  const target = checkTarget(targetIn);
  const map: SqlValueMap = checkMap(mapIn, by);
  const entry = { target, map };
  await store.change((all) => {
    all[mapKey(target)] = entry;
    const keys = Object.keys(all);
    if (keys.length > MAX_MAPS) for (const k of keys.sort((a, b) => all[a].map.at - all[b].map.at).slice(0, keys.length - MAX_MAPS)) delete all[k];
  });
  changed(target.database);
  return entry;
}

export async function deleteValueMap(targetIn: unknown): Promise<void> {
  const target = checkTarget(targetIn);
  await store.change((all) => {
    delete all[mapKey(target)];
  });
  changed(target.database);
}
