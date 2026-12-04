// Pure helpers for server-wide SQL search and sidebar filtering across multiple databases.
// Kept free of runtime imports so `node --test` can import it directly.
import type { SqlDatabase, SqlObject, SqlSearchHit } from '../../../shared/types';

/** Splits a filter or search string into lowercase non-empty tokens. */
export function parseFilterTokens(text: string): string[] {
  return text.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** True when `dbName` matches every token (or when there are no tokens). */
export function matchesDatabaseName(dbName: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  const lower = dbName.toLowerCase();
  return tokens.every((t) => lower.includes(t));
}

/** `matchesSqlObject` on a database name and a `schema.name`, both already lowercase. */
function matchesLowerName(dbLower: string, full: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  if (tokens.length === 1) return full.includes(tokens[0]);
  let matchedObject = false;
  for (const t of tokens) {
    if (full.includes(t)) {
      matchedObject = true;
    } else if (!dbLower.includes(t)) {
      return false;
    }
  }
  return matchedObject;
}

/**
 * True when an object matches `tokens`: for one token, `schema.name` must match; for multiple
 * tokens, every token must match either `schema.name` or `dbName`, with at least one matching
 * `schema.name` (so filtering by a database name doesn't match every table inside it).
 */
export function matchesSqlObject(
  dbName: string,
  obj: Pick<SqlObject, 'schema' | 'name'>,
  tokens: readonly string[],
): boolean {
  if (tokens.length === 0) return true;
  return matchesLowerName(dbName.toLowerCase(), `${obj.schema}.${obj.name}`.toLowerCase(), tokens);
}

type Named = Pick<SqlObject, 'schema' | 'name'>;

// A database's list is read once and kept as it is until Refresh: what is worked out from it
// (lowercase names, matches) is kept beside it, and goes when the list does.
const lowerCache = new WeakMap<readonly Named[], string[]>();

/** `schema.name`, lowercased, of each object of a list: built once per list, not at every keystroke. */
export function lowerNames(objects: readonly Named[]): readonly string[] {
  let names = lowerCache.get(objects);
  if (!names) {
    names = objects.map((o) => `${o.schema}.${o.name}`.toLowerCase());
    lowerCache.set(objects, names);
  }
  return names;
}

/** What matched `tokens` in one database's list, worked out once and read by every part of the tree. */
export interface ObjectMatches<T> {
  /** The matching objects, in the list's order. */
  all: readonly T[];
  has: (o: T) => boolean;
  /** The matching objects of a kind. */
  of: (kind: string) => readonly T[];
}

const matchCache = new WeakMap<readonly object[], { db: string; tokens: string; result: unknown }>();

/** The objects of a database's list that `matchesSqlObject` accepts, as one pass over the list (cached for the same tokens). */
export function matchObjects<T extends Named & Pick<SqlObject, 'kind'>>(
  dbName: string,
  objects: readonly T[],
  tokens: readonly string[],
): ObjectMatches<T> {
  const key = tokens.join(' ');
  const hit = matchCache.get(objects);
  if (hit && hit.db === dbName && hit.tokens === key) return hit.result as ObjectMatches<T>;
  const names = lowerNames(objects);
  const dbLower = dbName.toLowerCase();
  const all: T[] = [];
  const byKind = new Map<string, T[]>();
  objects.forEach((o, i) => {
    if (!matchesLowerName(dbLower, names[i], tokens)) return;
    all.push(o);
    const list = byKind.get(o.kind);
    if (list) list.push(o);
    else byKind.set(o.kind, [o]);
  });
  const set = new Set<T>(all);
  const result: ObjectMatches<T> = { all, has: (o) => set.has(o), of: (kind) => byKind.get(kind) ?? [] };
  matchCache.set(objects, { db: dbName, tokens: key, result });
  return result;
}

/**
 * Orders online searchable databases so the current database, open tree databases, and
 * name-matching databases are scanned before the rest.
 */
export function rankDatabasesForScan(
  databases: readonly SqlDatabase[],
  openIds: ReadonlySet<string>,
  tokens: readonly string[],
): SqlDatabase[] {
  const searchable = databases.filter((d) => (!d.system || d.current) && !d.state);
  const score = (d: SqlDatabase): number => {
    if (d.current) return 0;
    if (openIds.has(`db:${d.name}`)) return 1;
    if (tokens.length > 0 && matchesDatabaseName(d.name, tokens)) return 2;
    return 3;
  };
  return [...searchable].sort((a, b) => score(a) - score(b));
}

/** Filters databases for a `db:` token: exact match if any matches exactly, else substring match. */
export function filterDatabasesByToken(
  databases: readonly SqlDatabase[],
  dbToken: string | undefined,
): SqlDatabase[] {
  const searchable = databases.filter((d) => (!d.system || d.current) && !d.state);
  if (!dbToken) return searchable;
  const needle = dbToken.toLowerCase();
  const exact = searchable.filter((d) => d.name.toLowerCase() === needle);
  if (exact.length > 0) return exact;
  return searchable.filter((d) => d.name.toLowerCase().includes(needle));
}

/** Stable deduplication key for a search hit. */
export function searchHitKey(
  hit: Pick<SqlSearchHit, 'database' | 'kind' | 'schema' | 'name' | 'column'>,
): string {
  return `${hit.database}\u0000${hit.kind}\u0000${hit.schema}\u0000${hit.name}\u0000${hit.column ?? ''}`;
}

/** Picks the best term to send to `sqlSearch(database, term)` for `terms`. */
export function pickSearchTermForDatabase(dbName: string, terms: readonly string[]): string {
  if (terms.length === 0) return '';
  if (terms.length === 1) return terms[0];
  const db = dbName.toLowerCase();
  const specific = terms.filter((t) => !db.includes(t));
  const pool = specific.length > 0 ? specific : terms;
  let best = pool[0];
  for (let i = 1; i < pool.length; i++) {
    if (pool[i].length > best.length) best = pool[i];
  }
  return best;
}

/** Checks whether a search hit satisfies all query tokens and filters. */
export function matchesSearchHit(
  hit: Pick<SqlSearchHit, 'database' | 'kind' | 'schema' | 'name' | 'column'>,
  query: {
    terms: readonly string[];
    kinds: ReadonlySet<string>;
    schema?: string;
    database?: string;
  },
  exactDbMatch?: boolean,
): boolean {
  if (query.kinds.size > 0 && !query.kinds.has(hit.kind)) return false;
  if (query.schema && hit.schema.toLowerCase() !== query.schema.toLowerCase()) return false;
  if (query.database) {
    const db = hit.database.toLowerCase();
    const qdb = query.database.toLowerCase();
    if (exactDbMatch ? db !== qdb : !db.includes(qdb)) return false;
  }
  if (query.terms.length === 0) return true;
  const hay = `${hit.database} ${hit.schema}.${hit.name}${hit.column ? `.${hit.column}` : ''}`.toLowerCase();
  return query.terms.every((t) => hay.includes(t));
}

// What `localeCompare` does with no locale or options, without building a collator at each comparison.
const collator = new Intl.Collator();

/** Ranks search hits: exact name, prefix, current database, shorter name, then alphabetically. */
export function rankSearchHits(
  hits: readonly SqlSearchHit[],
  terms: readonly string[],
  currentDb?: string,
): SqlSearchHit[] {
  const primary = terms[0] ?? '';
  // The sort keys are worked out once per hit, not inside the comparator.
  const keyed = hits.map((hit) => {
    const target = (hit.column ?? hit.name).toLowerCase();
    return {
      hit,
      matchRank: primary && target === primary ? 0 : primary && target.startsWith(primary) ? 1 : 2,
      dbRank: currentDb && hit.database === currentDb ? 0 : 1,
      length: target.length,
      column: hit.column ?? '',
    };
  });
  keyed.sort(
    (a, b) =>
      a.matchRank - b.matchRank ||
      a.dbRank - b.dbRank ||
      a.length - b.length ||
      collator.compare(a.hit.database, b.hit.database) ||
      collator.compare(a.hit.schema, b.hit.schema) ||
      collator.compare(a.hit.name, b.hit.name) ||
      collator.compare(a.column, b.column),
  );
  return keyed.map((k) => k.hit);
}

type HitQuery = { terms: readonly string[]; kinds: ReadonlySet<string>; schema?: string; database?: string };

const hitsCache = new WeakMap<readonly object[], { db: string; signature: string; hits: SqlSearchHit[] }>();

/**
 * A database's loaded objects that satisfy a search query, as hits: what `matchesSearchHit` keeps of
 * them, without lowercasing every name at every keystroke (cached for the same list and query).
 */
export function objectSearchHits(
  dbName: string,
  objects: readonly SqlObject[],
  query: HitQuery,
  exactDbMatch?: boolean,
): SqlSearchHit[] {
  const signature = JSON.stringify([query.terms, [...query.kinds], query.schema ?? null, query.database ?? null, !!exactDbMatch]);
  const cached = hitsCache.get(objects);
  if (cached && cached.db === dbName && cached.signature === signature) return cached.hits;
  const dbLower = dbName.toLowerCase();
  let hits: SqlSearchHit[] = [];
  const databaseOk = !query.database || (exactDbMatch ? dbLower === query.database.toLowerCase() : dbLower.includes(query.database.toLowerCase()));
  if (databaseOk && query.terms.length > 0) {
    const names = lowerNames(objects);
    const schema = query.schema?.toLowerCase();
    // A term has no whitespace, so it can't straddle the space between the database and the name.
    const termsOk = (full: string): boolean => query.terms.every((t) => dbLower.includes(t) || full.includes(t));
    hits = [];
    objects.forEach((o, i) => {
      if (query.kinds.size > 0 && !query.kinds.has(o.kind)) return;
      if (schema && o.schema.toLowerCase() !== schema) return;
      if (!termsOk(names[i])) return;
      hits.push({ database: dbName, kind: o.kind, schema: o.schema, name: o.name });
    });
  }
  hitsCache.set(objects, { db: dbName, signature, hits });
  return hits;
}

/** The key `objectKindIndex` finds a kind by. */
export const objectKindKey = (schema: string, name: string): string => `${schema}\u0000${name}`;

const kindIndexCache = new WeakMap<readonly SqlObject[], Map<string, SqlObject['kind']>>();

/** The kind of each object of a list by `schema.name` (what a column hit says its table is). */
export function objectKindIndex(objects: readonly SqlObject[]): ReadonlyMap<string, SqlObject['kind']> {
  let index = kindIndexCache.get(objects);
  if (!index) {
    index = new Map();
    // Of two objects with one name (a table and a function can in PostgreSQL) the first is the one found, as `find` did.
    for (const o of objects) {
      const key = objectKindKey(o.schema, o.name);
      if (!index.has(key)) index.set(key, o.kind);
    }
    kindIndexCache.set(objects, index);
  }
  return index;
}
