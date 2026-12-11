// Versions of views and routines (lot 2, Object › Versions): the definition before each Apply
// and those kept by hand, per connection, on this computer. 50 per object at most.
import { randomUUID } from 'node:crypto';
import type { SqlObjectVersion } from '../../shared/types';
import { sealedStore } from './sealedStore';

const MAX_PER_OBJECT = 50;
const MAX_DEFINITION = 2_000_000;

const store = sealedStore<Record<string, SqlObjectVersion[]>>('sql-versions', () => ({}));

const keyOf = (scope: string, database: string, schema: string, name: string): string => [scope, database, schema, name].join('\u0000');

export async function listVersions(scope: string, database: string, schema: string, name: string): Promise<SqlObjectVersion[]> {
  const all = await store.read();
  return [...(all[keyOf(scope, database, schema, name)] ?? [])];
}

/** Keeps a definition, unless it is the newest one kept already (then that one is given back). */
export function keepVersion(scope: string, database: string, schema: string, name: string, definition: string, note: string): Promise<SqlObjectVersion> {
  if (definition.length > MAX_DEFINITION) throw new Error('This definition is too long to keep.');
  return store.change((all) => {
    const key = keyOf(scope, database, schema, name);
    const list = all[key] ?? [];
    if (list[0] && list[0].definition === definition) return list[0];
    const v: SqlObjectVersion = { id: randomUUID(), at: Date.now(), definition, note };
    all[key] = [v, ...list].slice(0, MAX_PER_OBJECT);
    return v;
  });
}
