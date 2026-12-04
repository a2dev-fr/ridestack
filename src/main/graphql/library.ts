// What the GraphQL module keeps on this computer (lot ②), each in the data folder, encrypted with
// the OS keystore where it can be, never sent anywhere:
// - the library of each connection (decision 14A): saved operations (like the Composer's
//   templates), the history of 30 days (without the answers unless the connection keeps them),
//   {{vName}}'s values (never a secret), the variables last sent per operation (they follow it to
//   a twin, 19A); and the twins declared (19A);
// - the journal of changes (10A): every mutation and change by exception, 30 days, numbered per
//   connection, with its reason, its rule and what the API answered.
// A connection used once is keyed by its address, so its tab keeps its history while it is open.
// Lot ④: the coverage ticket of each connection (4A: the root fields tried by kind, the types read)
// and whether its tour is hidden; the readings of its schema (ten per connection, an SDL each,
// kept only when it differs from the last), compared when the schema changes under you.
import { randomUUID } from 'node:crypto';
import type { GraphqlConnectionSettings, GraphqlHistoryEntry, GraphqlJournalEntry, GraphqlLibrary, GraphqlSavedOperation } from '../../shared/types';
import { traceTemplateProblem } from '../../shared/gqlTrace';
import { isValueName } from '../../shared/gqlTwins';
import { checkCoverage, punch, type CoverageData } from '../../shared/gqlTour';
import { sdlHash } from '../../shared/gqlSchemaDiff';
import { sealedStore, type SealedStore } from '../sql/sealedStore';

const DAY = 86_400_000;
/** History and journal lines are kept this long. */
export const KEEP_DAYS = 30;
const MAX_HISTORY = 500;
const MAX_SAVED = 500;
const MAX_JOURNAL = 2000;
/** An answer the history keeps, at most. */
const ANSWER_MAX = 256 * 1024;
/** Operations and variables, at most. */
const TEXT_MAX = 1024 * 1024;

interface LibraryData {
  saved: GraphqlSavedOperation[];
  history: GraphqlHistoryEntry[];
  keepAnswers: boolean;
  values: Record<string, string>;
  variablesByOperation: Record<string, string>;
  /** Lot ③: subscriptions, the trace, persisted queries and trusted documents. */
  settings?: GraphqlConnectionSettings;
  /** Lot ④: what was tried (the coverage ticket), and the tour hidden for this API. */
  coverage?: CoverageData;
  tourHidden?: boolean;
}

interface LibraryFile {
  connections: Record<string, LibraryData>;
  /** A saved connection's twin group (19A): connections with the same group are the same API. */
  twins: Record<string, string>;
}

interface JournalFile {
  connections: Record<string, GraphqlJournalEntry[]>;
}

/** A reading of a connection's schema, as SDL. */
export interface SchemaReading {
  at: number;
  source: string;
  hash: string;
  sdl: string;
}

interface SchemasFile {
  connections: Record<string, SchemaReading[]>;
}

/** Readings kept per connection. */
export const MAX_READINGS = 10;
/** A schema's SDL kept, at most. */
const SDL_MAX = 8 * 1024 * 1024;

let libraryStore: SealedStore<LibraryFile> | null = null;
let schemasStore: SealedStore<SchemasFile> | null = null;
const schemas = (): SealedStore<SchemasFile> => (schemasStore ??= sealedStore<SchemasFile>('gql-schemas', () => ({ connections: {} })));
let journalStore: SealedStore<JournalFile> | null = null;
const library = (): SealedStore<LibraryFile> => (libraryStore ??= sealedStore<LibraryFile>('gql-library', () => ({ connections: {}, twins: {} })));
const journal = (): SealedStore<JournalFile> => (journalStore ??= sealedStore<JournalFile>('gql-journal', () => ({ connections: {} })));

const empty = (): LibraryData => ({ saved: [], history: [], keepAnswers: false, values: {}, variablesByOperation: {} });

function fresh(d: LibraryData | undefined): LibraryData {
  const now = Date.now();
  const base = { ...empty(), ...(d ?? {}) };
  return { ...base, history: base.history.filter((h) => now - h.at < KEEP_DAYS * DAY) };
}

function view(d: LibraryData): GraphqlLibrary {
  return { saved: d.saved, history: d.history, keepAnswers: d.keepAnswers, values: d.values, variablesByOperation: d.variablesByOperation };
}

const text = (v: unknown, max = TEXT_MAX): string => (typeof v === 'string' ? v.slice(0, max) : '');

export async function libraryOf(key: string): Promise<GraphqlLibrary> {
  const all = await library().read();
  return view(fresh(all.connections?.[key]));
}

async function changeLibrary(key: string, work: (d: LibraryData) => void): Promise<GraphqlLibrary> {
  return library().change((all) => {
    all.connections ??= {};
    const d = fresh(all.connections[key]);
    work(d);
    all.connections[key] = d;
    return view(d);
  });
}

export function saveOperation(key: string, op: { id?: unknown; name?: unknown; query?: unknown; variables?: unknown }): Promise<GraphqlLibrary> {
  const name = text(op?.name, 200).trim();
  const query = text(op?.query);
  if (!name) throw new Error('A saved operation has a name.');
  if (!query.trim()) throw new Error('There is no operation to save.');
  const variables = text(op?.variables);
  return changeLibrary(key, (d) => {
    const now = Date.now();
    const at = typeof op.id === 'string' ? d.saved.findIndex((s) => s.id === op.id) : d.saved.findIndex((s) => s.name === name);
    if (at >= 0) d.saved[at] = { ...d.saved[at], name, query, ...(variables.trim() ? { variables } : { variables: undefined }), updatedAt: now };
    else d.saved = [{ id: randomUUID(), name, query, ...(variables.trim() ? { variables } : {}), at: now, updatedAt: now }, ...d.saved].slice(0, MAX_SAVED);
  });
}

export function deleteOperation(key: string, id: unknown): Promise<GraphqlLibrary> {
  return changeLibrary(key, (d) => {
    d.saved = d.saved.filter((s) => s.id !== id);
  });
}

export function clearHistory(key: string): Promise<GraphqlLibrary> {
  return changeLibrary(key, (d) => {
    d.history = [];
  });
}

export function keepAnswers(key: string, on: unknown): Promise<GraphqlLibrary> {
  return changeLibrary(key, (d) => {
    d.keepAnswers = on === true;
    if (!d.keepAnswers) {
      d.history = d.history.map((h) => {
        const copy = { ...h };
        delete copy.answer;
        return copy;
      });
    }
  });
}

export function setValues(key: string, values: unknown): Promise<GraphqlLibrary> {
  const o = (values && typeof values === 'object' ? values : {}) as Record<string, unknown>;
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(o).slice(0, 100)) {
    if (!isValueName(k)) throw new Error(`${k} isn’t a value’s name: v then a capital (vTenant, vRegion).`);
    if (typeof v !== 'string') continue;
    next[k] = v.slice(0, 2000);
  }
  return changeLibrary(key, (d) => {
    d.values = next;
  });
}

/** A run, into the history; its variables remembered for the operation's name. */
export function remember(key: string, entry: Omit<GraphqlHistoryEntry, 'id' | 'at' | 'answer'>, answer: string | undefined): Promise<GraphqlLibrary> {
  return changeLibrary(key, (d) => {
    const line: GraphqlHistoryEntry = {
      id: randomUUID(),
      at: Date.now(),
      ...entry,
      query: entry.query.slice(0, TEXT_MAX),
      ...(entry.variables ? { variables: entry.variables.slice(0, TEXT_MAX) } : {}),
      ...(d.keepAnswers && answer !== undefined ? { answer: answer.length > ANSWER_MAX ? `${answer.slice(0, ANSWER_MAX)}\n… cut at 256 KB` : answer } : {}),
    };
    d.history = [line, ...d.history].slice(0, MAX_HISTORY);
    if (entry.operationName && entry.variables !== undefined) d.variablesByOperation = { ...d.variablesByOperation, [entry.operationName]: entry.variables.slice(0, TEXT_MAX) };
  });
}

// ─── Lot ③: live, trace, persisted queries ─────────────────────────────────────────────────

export const DEFAULT_SETTINGS: GraphqlConnectionSettings = { liveProtocol: 'auto', initTemplate: 'authorization', traceparent: true, persisted: 'auto' };

export async function settingsOf(key: string): Promise<GraphqlConnectionSettings> {
  const all = await library().read();
  return { ...DEFAULT_SETTINGS, ...(all.connections?.[key]?.settings ?? {}) };
}

/** The settings checked: an address for subscriptions, a trace template that is an http(s) address with {traceId}. */
export function checkSettings(v: unknown, before: GraphqlConnectionSettings): GraphqlConnectionSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out: GraphqlConnectionSettings = { ...DEFAULT_SETTINGS };
  if (['auto', 'graphql-transport-ws', 'graphql-ws', 'sse'].includes(o.liveProtocol as string)) out.liveProtocol = o.liveProtocol as GraphqlConnectionSettings['liveProtocol'];
  if (['authorization', 'headers', 'authToken', 'none'].includes(o.initTemplate as string)) out.initTemplate = o.initTemplate as GraphqlConnectionSettings['initTemplate'];
  out.traceparent = o.traceparent !== false;
  out.persisted = o.persisted === 'off' ? 'off' : 'auto';
  if (o.gatewayPlan === true) out.gatewayPlan = true;
  const sub = typeof o.subscriptionUrl === 'string' ? o.subscriptionUrl.trim() : '';
  if (sub) {
    let u: URL;
    try {
      u = new URL(sub);
    } catch {
      throw new Error('The subscriptions’ address isn’t an address (wss://…/graphql).');
    }
    if (!['ws:', 'wss:', 'http:', 'https:'].includes(u.protocol)) throw new Error('The subscriptions’ address is ws(s):// or http(s)://.');
    out.subscriptionUrl = sub;
  }
  const trace = typeof o.traceUrl === 'string' ? o.traceUrl.trim() : '';
  if (trace) {
    const problem = traceTemplateProblem(trace);
    if (problem) throw new Error(`The trace’s address: ${problem}`);
    out.traceUrl = trace.slice(0, 2000);
  }
  // The manifest is chosen in main's dialog only: the window may change how it goes, not where it is.
  if (before.trusted) out.trusted = before.trusted;
  // Lot ⑤ (15A): the database behind, a saved SQL connection's id (main checks it is one when it's used).
  const link = o.sqlLink as { connectionId?: unknown; database?: unknown } | undefined;
  if (link && typeof link.connectionId === 'string' && /^[\w-]{1,64}$/.test(link.connectionId)) {
    const database = typeof link.database === 'string' ? link.database.trim().slice(0, 256) : '';
    out.sqlLink = { connectionId: link.connectionId, ...(database ? { database } : {}) };
  }
  return out;
}

export function saveSettings(key: string, settings: GraphqlConnectionSettings): Promise<GraphqlConnectionSettings> {
  return library().change((all) => {
    all.connections ??= {};
    const d = fresh(all.connections[key]);
    d.settings = settings;
    all.connections[key] = d;
    return { ...DEFAULT_SETTINGS, ...settings };
  });
}

// ─── Twins (19A) ────────────────────────────────────────────────────────────────────────────

/** The saved connections declared twins of this one (itself left out). */
export async function twinsOf(savedId: string): Promise<string[]> {
  const all = await library().read();
  const group = all.twins?.[savedId];
  if (!group) return [];
  return Object.entries(all.twins).flatMap(([id, g]) => (g === group && id !== savedId ? [id] : []));
}

/** Declares this connection and these the same API (none: it leaves its group). */
export function setTwins(savedId: string, others: readonly string[]): Promise<void> {
  return library().change((all) => {
    all.twins ??= {};
    const previous = all.twins[savedId];
    // It leaves its old group; the others join a new one together.
    delete all.twins[savedId];
    if (previous) {
      const left = Object.entries(all.twins).filter(([, g]) => g === previous);
      if (left.length === 1) delete all.twins[left[0][0]];
    }
    if (!others.length) return;
    const group = randomUUID();
    all.twins[savedId] = group;
    for (const id of others) {
      const old = all.twins[id];
      all.twins[id] = group;
      if (old) {
        const rest = Object.entries(all.twins).filter(([, g]) => g === old);
        if (rest.length === 1) delete all.twins[rest[0][0]];
      }
    }
  });
}

/** A saved connection deleted: it leaves its group, its readings go. */
export async function forgetConnection(savedId: string): Promise<void> {
  await library().change((all) => {
    delete all.connections?.[savedId];
    if (all.twins) delete all.twins[savedId];
  });
  await schemas().change((all) => {
    delete all.connections?.[savedId];
  });
}

// ─── Lot ④: the coverage, the tour, the readings of the schema ─────────────────────────────

export async function coverageFor(key: string): Promise<{ coverage: CoverageData; tourHidden: boolean }> {
  const all = await library().read();
  const d = all.connections?.[key];
  return { coverage: checkCoverage(d?.coverage), tourHidden: d?.tourHidden === true };
}

/** An operation tried: its root fields and the types it read, punched. */
export function punchCoverage(key: string, p: { kind: 'query' | 'mutation' | 'subscription'; fields: string[]; types: string[] }): Promise<void> {
  return library().change((all) => {
    all.connections ??= {};
    const d = fresh(all.connections[key]);
    d.coverage = punch(checkCoverage(d.coverage), p);
    all.connections[key] = d;
  });
}

export function resetCoverage(key: string): Promise<{ coverage: CoverageData; tourHidden: boolean }> {
  return library().change((all) => {
    all.connections ??= {};
    const d = fresh(all.connections[key]);
    delete d.coverage;
    all.connections[key] = d;
    return { coverage: checkCoverage(undefined), tourHidden: d.tourHidden === true };
  });
}

export function hideTour(key: string, hidden: unknown): Promise<{ coverage: CoverageData; tourHidden: boolean }> {
  return library().change((all) => {
    all.connections ??= {};
    const d = fresh(all.connections[key]);
    d.tourHidden = hidden === true;
    all.connections[key] = d;
    return { coverage: checkCoverage(d.coverage), tourHidden: d.tourHidden };
  });
}

/** A reading of the schema kept, when it differs from the last: the readings, newest first. */
export function recordReading(key: string, sdl: string, source: string): Promise<SchemaReading[]> {
  return schemas().change((all) => {
    all.connections ??= {};
    const list = all.connections[key] ?? [];
    const hash = sdlHash(sdl);
    if (sdl.length > SDL_MAX) return list;
    if (list[0]?.hash === hash) list[0] = { ...list[0], at: Date.now() };
    else all.connections[key] = [{ at: Date.now(), source, hash, sdl }, ...list].slice(0, MAX_READINGS);
    return all.connections[key] ?? list;
  });
}

export async function readingsOf(key: string): Promise<SchemaReading[]> {
  const all = await schemas().read();
  return all.connections?.[key] ?? [];
}

// ─── The journal (10A) ──────────────────────────────────────────────────────────────────────

export async function journalOf(key: string): Promise<GraphqlJournalEntry[]> {
  const all = await journal().read();
  const now = Date.now();
  return (all.connections?.[key] ?? []).filter((e) => now - e.at < KEEP_DAYS * DAY);
}

export function addToJournal(key: string, entry: Omit<GraphqlJournalEntry, 'id' | 'at' | 'number'>): Promise<GraphqlJournalEntry> {
  return journal().change((all) => {
    all.connections ??= {};
    const now = Date.now();
    const list = (all.connections[key] ?? []).filter((e) => now - e.at < KEEP_DAYS * DAY);
    const number = Math.max(0, ...(all.connections[key] ?? []).map((e) => e.number)) + 1;
    const line: GraphqlJournalEntry = { id: randomUUID(), at: now, number, ...entry, query: entry.query.slice(0, TEXT_MAX), ...(entry.variables ? { variables: entry.variables.slice(0, TEXT_MAX) } : {}) };
    all.connections[key] = [line, ...list].slice(0, MAX_JOURNAL);
    return line;
  });
}
