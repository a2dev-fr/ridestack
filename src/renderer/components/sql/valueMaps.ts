// The window's side of value mappings (shared/sqlValueMap.ts): the mappings of each database, read once
// and again when main says they changed (one store for the window: the twins share them), the labels of
// join mappings read by key for the values a grid shows (kept per tab and mapping), and the proposals
// assistants sent, waiting for the table's Data tab to show them.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SqlSessionApi, SqlValue } from '../../../shared/types';
import { intText, JOIN_BATCH, labelOf, mapKey, type CellLabel, type SqlJoinLabels, type SqlValueMap, type SqlValueMapEntry, type SqlValueMapTarget } from '../../../shared/sqlValueMap';
import { electronAPI } from '../../electronApi';

type Listener = () => void;
const byDatabase = new Map<string, SqlValueMapEntry[]>();
const loading = new Map<string, Promise<void>>();
const listeners = new Set<Listener>();
let version = 0;
let subscribed = false;
const EMPTY: SqlValueMapEntry[] = [];

function emit(): void {
  version++;
  for (const l of listeners) l();
}

function ensureSubscribed(): void {
  if (subscribed) return;
  subscribed = true;
  electronAPI.onSqlValueMaps(({ database }) => {
    byDatabase.delete(database);
    loading.delete(database);
    emit();
  });
}

function load(api: SqlSessionApi, database: string): void {
  if (byDatabase.has(database) || loading.has(database)) return;
  const p = api.sqlValueMaps(database).then(
    (entries) => {
      byDatabase.set(database, entries);
      loading.delete(database);
      emit();
    },
    () => {
      byDatabase.set(database, []);
      loading.delete(database);
      emit();
    },
  );
  loading.set(database, p);
}

const subscribe = (l: Listener): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** A database's mappings, following their changes. */
export function useValueMaps(api: SqlSessionApi, database: string | undefined): SqlValueMapEntry[] {
  ensureSubscribed();
  useSyncExternalStore(subscribe, () => version);
  useEffect(() => {
    if (database) load(api, database);
  });
  return (database && byDatabase.get(database)) || EMPTY;
}

/** The mappings of one table, by column name. */
export function mapsOfTable(entries: readonly SqlValueMapEntry[], schema: string, table: string): Map<string, SqlValueMapEntry> {
  const out = new Map<string, SqlValueMapEntry>();
  for (const e of entries) if (e.target.schema === schema && e.target.table === table) out.set(e.target.column, e);
  return out;
}

// ─── Join labels ─────────────────────────────────────────────────────────────────────────────

const joinKey = (database: string, map: SqlValueMap): string => JSON.stringify([database, map.join, map.at]);

/**
 * The labels of the join mappings among `columns` for the values they show (`valuesOf(i)`): read by key, a batch
 * at a time, the values already read kept for the tab's life (a refreshed mapping reads again).
 */
export function useJoinLabels(api: SqlSessionApi, database: string, columns: readonly (SqlValueMapEntry | null)[], valuesOf: (i: number) => Iterable<SqlValue>, generation: unknown): Map<string, SqlJoinLabels> {
  // The labels read, by mapping: a new Map each time a batch comes (what draws reads it, never a ref).
  const [cache, setCache] = useState(() => new Map<string, SqlJoinLabels>());
  const known = useRef(cache);
  useEffect(() => {
    known.current = cache;
  }, [cache]);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (let i = 0; i < columns.length; i++) {
      const e = columns[i];
      if (!e || e.map.kind !== 'join' || !e.map.join) continue;
      const key = joinKey(database, e.map);
      const have = known.current.get(key) ?? {};
      const missing: string[] = [];
      for (const v of valuesOf(i)) {
        const t = intText(v as string | number);
        if (t === null || t in have || asked.current.has(`${key}\u0000${t}`)) continue;
        asked.current.add(`${key}\u0000${t}`);
        missing.push(t);
        if (missing.length >= JOIN_BATCH * 5) break;
      }
      for (let k = 0; k < missing.length; k += JOIN_BATCH) {
        const chunk = missing.slice(k, k + JOIN_BATCH);
        api.sqlJoinLabels(database, e.map.join, chunk).then(
          (found) => {
            // Kept even when the effect ran again meanwhile: the values asked aren't asked twice.
            setCache((c) => new Map(c).set(key, { ...(c.get(key) ?? {}), ...found }));
          },
          () => {
            for (const v of chunk) asked.current.delete(`${key}\u0000${v}`);
          },
        );
      }
    }
    // `valuesOf` reads the rows of `generation`: asked again when they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, database, columns, generation]);
  return useMemo(() => {
    const out = new Map<string, SqlJoinLabels>();
    for (const e of columns) if (e?.map.kind === 'join') out.set(mapKey(e.target), cache.get(joinKey(database, e.map)) ?? {});
    return out;
  }, [columns, database, cache]);
}

/** What a grid needs of a column's mapping to draw its cells. */
export interface ColumnLabels {
  entry: SqlValueMapEntry;
  label: (v: SqlValue) => CellLabel | null;
  only: boolean;
}

/** Each column's labels (by its index), from its mapping and the join labels read. */
export function columnLabels(entries: readonly (SqlValueMapEntry | null)[], joined: Map<string, SqlJoinLabels>): (ColumnLabels | null)[] {
  return entries.map((e) => {
    if (!e) return null;
    const j = e.map.kind === 'join' ? joined.get(mapKey(e.target)) : undefined;
    return { entry: e, label: (v: SqlValue) => labelOf(e.map, v, j), only: !!e.map.labelOnly };
  });
}

// ─── Proposals from assistants ───────────────────────────────────────────────────────────────

export interface MapProposal {
  target: SqlValueMapTarget;
  map: SqlValueMap;
  client: string;
  why?: string;
  id: string;
}

const proposals = new Map<string, MapProposal>();
const proposalListeners = new Set<Listener>();
let proposalVersion = 0;

export function addProposal(p: MapProposal): void {
  proposals.set(mapKey(p.target), p);
  proposalVersion++;
  for (const l of proposalListeners) l();
}

export function dropProposal(target: SqlValueMapTarget): void {
  if (proposals.delete(mapKey(target))) {
    proposalVersion++;
    for (const l of proposalListeners) l();
  }
}

/** The proposals waiting for one table, by column. */
export function useProposals(database: string, schema: string, table: string): Map<string, MapProposal> {
  const v = useSyncExternalStore(subscribeProposals, () => proposalVersion);
  return useMemo(() => {
    const out = new Map<string, MapProposal>();
    for (const p of proposals.values()) if (p.target.database === database && p.target.schema === schema && p.target.table === table) out.set(p.target.column, p);
    return out;
    // `v` says the proposals changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, database, schema, table]);
}

function subscribeProposals(l: Listener): () => void {
  proposalListeners.add(l);
  return () => proposalListeners.delete(l);
}
