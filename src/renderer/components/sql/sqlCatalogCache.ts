// The catalog (tables, columns, routines) behind the console's IntelliSense, read once per database
// and shared by every query panel of the tab: twelve panels used to read twelve copies of it. It is
// read again after CATALOG_TTL_MS, when the tab's server is read again (its `epoch`: Refresh), and
// after a change the console applied. Kept by the tab's api, so closing the tab frees it. Pure
// (tests/sqlCatalogCache.test.mjs).
import type { SqlCatalog } from '../../../shared/types';

/** How long a catalog read is handed to a panel that asks later: a schema changed elsewhere shows after it. */
export const CATALOG_TTL_MS = 60_000;

interface CatalogApi {
  sqlCatalog(database: string): Promise<SqlCatalog>;
}

interface Entry {
  promise: Promise<SqlCatalog>;
  /** When it was read; until then it is shared as it is. */
  readAt: number | null;
}

const tabs = new WeakMap<object, { epoch: unknown; byDatabase: Map<string, Entry> }>();

/** The database's catalog: the one being read or read lately, else read now. A failed read isn't kept. */
export function readCatalog(api: CatalogApi, database: string, epoch: unknown = null, now: () => number = Date.now): Promise<SqlCatalog> {
  let tab = tabs.get(api);
  if (!tab || tab.epoch !== epoch) {
    tab = { epoch, byDatabase: new Map() };
    tabs.set(api, tab);
  }
  const { byDatabase } = tab;
  const known = byDatabase.get(database);
  if (known && (known.readAt === null || now() - known.readAt < CATALOG_TTL_MS)) return known.promise;
  const entry = { readAt: null } as Entry;
  entry.promise = api.sqlCatalog(database).then(
    (catalog) => {
      entry.readAt = now();
      return catalog;
    },
    (error: unknown) => {
      if (byDatabase.get(database) === entry) byDatabase.delete(database);
      throw error;
    },
  );
  byDatabase.set(database, entry);
  return entry.promise;
}

const listeners = new WeakMap<object, Set<() => void>>();

/** Told when a change the console applied may have changed a schema (what the map of the tables reads again for). */
export function onCatalogsForgotten(api: object, listener: () => void): () => void {
  let set = listeners.get(api);
  if (!set) listeners.set(api, (set = new Set()));
  set.add(listener);
  return () => void set.delete(listener);
}

/** What the catalog says is out of date (a change was applied): the next read goes to the server. */
export function forgetCatalogs(api: object, database?: string): void {
  const tab = tabs.get(api);
  if (tab) {
    if (database === undefined) tab.byDatabase.clear();
    else tab.byDatabase.delete(database);
  }
  for (const listener of listeners.get(api) ?? []) listener();
}
