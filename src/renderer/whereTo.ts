// The search box ("Search or paste") of the command bar (design canvas « Ridestack — Barre de commande et onglets
// par environnement », 4A): what it finds, by sections, from the names the tabs have already listed.
// Pure, tested (tests/whereTo.test.mjs): no import but types.
//
// It finds entities, tabs and saved connections (lot 1), the commands of the tab shown and of the
// window, and the settings (lot 4); "> " at the start keeps the commands only, as in VS Code. What
// is pasted in it is read by the start page's own detection; `pasteChoices` says what it offers.

/** What an entry is: an entity a tab listed, an open tab, a saved connection, a command, a setting. */
export type WhereKind = 'entity' | 'tab' | 'connection' | 'command' | 'setting';

/** The filter chips: everything, or one kind. */
export type WhereFilter = 'all' | 'entities' | 'tabs' | 'connections' | 'commands' | 'settings';

/** The sections, in the order the box shows them. */
export type WhereSectionId = 'recent' | 'here' | 'others' | 'tabs' | 'saved' | 'commands' | 'settings';

export const SECTION_ORDER: readonly WhereSectionId[] = ['recent', 'here', 'others', 'tabs', 'saved', 'commands', 'settings'];

/** Lines a section shows at most. */
export const SECTION_LIMIT = 6;

/** Lines the commands show: a few under the rest, more once asked for (typed, the chip, "> "). */
export const COMMANDS_LIMIT = 8;
export const COMMANDS_LIMIT_IDLE = 3;
/** The tab's own entities while nothing is typed: the first few, as the sidebar lists them. */
export const HERE_LIMIT_IDLE = 4;

export interface WhereEntry {
  /** Unique among the entries. */
  key: string;
  kind: WhereKind;
  /** The name searched and shown. */
  title: string;
  /** More words that find it, never highlighted (a subscription's topic, a table's schema…). */
  words?: string;
  /** The tab it acts in: an entity's tab, the tab itself. */
  tabId?: string;
  /** Its environment's id (null or absent: none). */
  environmentId?: string | null;
}

/** What the box searches for: the text, and the filter "> " asks for. */
export function parseWhereText(raw: string, filter: WhereFilter): { text: string; filter: WhereFilter; commandsOnly: boolean } {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith('>')) return { text: trimmed.slice(1).trim(), filter: 'commands', commandsOnly: true };
  return { text: raw.trim(), filter, commandsOnly: false };
}

export interface WhereHit<E extends WhereEntry = WhereEntry> {
  entry: E;
  /** Where the query matches in the title: [start, end) pairs, in order, not overlapping. */
  ranges: [number, number][];
  score: number;
}

export interface WhereSection<E extends WhereEntry = WhereEntry> {
  id: WhereSectionId;
  hits: WhereHit<E>[];
  /** Hits left out by the limit. */
  more: number;
}

export interface WhereQuery<E extends WhereEntry = WhereEntry> {
  text: string;
  filter: WhereFilter;
  /** Only entries of this environment ('none': without one); null: every environment. */
  environment: string | null;
  /** The tab shown: its entities are "In this tab". */
  activeTabId: string;
  entries: readonly E[];
  /** Picked lately (lot 1: none). Shown only while nothing is typed. */
  recent?: readonly E[];
  limit?: number;
}

/** Lower case, accents taken off: "Café" finds "cafe". Keeps the length of the text (one char per char). */
export function fold(text: string): string {
  let out = '';
  for (const ch of text) {
    const plain = ch.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    // One char per char (UTF-16 units), so the ranges found fit the title as written.
    out += plain.length === ch.length ? plain : ch;
  }
  return out;
}

const WORD_START = /[\s._\-/:\\>]/;

/**
 * Whether every word of the query is in the title or the words, and how well: the title equal,
 * then starting with the query, then a word of it starting with it, then anywhere. Null: no match.
 */
export function matchEntry(query: string, title: string, words = ''): { score: number; ranges: [number, number][] } | null {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return { score: 0, ranges: [] };
  const t = fold(title);
  const w = fold(words);
  const ranges: [number, number][] = [];
  let score = 0;
  for (const term of terms) {
    const at = bestIndex(t, term);
    if (at >= 0) {
      ranges.push([at, at + term.length]);
      score += at === 0 ? (t.length === term.length ? 100 : 60) : WORD_START.test(t[at - 1]) ? 40 : 20;
    } else if (w.includes(term)) {
      score += 5;
    } else {
      return null;
    }
  }
  return { score, ranges: mergeRanges(ranges) };
}

/** The first place `term` starts a word of `text`, else its first place, else -1. */
function bestIndex(text: string, term: string): number {
  let first = -1;
  let from = 0;
  for (;;) {
    const at = text.indexOf(term, from);
    if (at < 0) return first;
    if (at === 0 || WORD_START.test(text[at - 1])) return at;
    if (first < 0) first = at;
    from = at + 1;
  }
}

function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** The title cut at its matches, for <mark>. */
export function highlight(title: string, ranges: readonly [number, number][]): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) out.push({ text: title.slice(at, start), hit: false });
    out.push({ text: title.slice(start, end), hit: true });
    at = end;
  }
  if (at < title.length) out.push({ text: title.slice(at), hit: false });
  return out;
}

/** The section an entry goes to (recent picks aside). */
export function sectionOf(entry: WhereEntry, activeTabId: string): WhereSectionId {
  if (entry.kind === 'tab') return 'tabs';
  if (entry.kind === 'connection') return 'saved';
  if (entry.kind === 'command') return 'commands';
  if (entry.kind === 'setting') return 'settings';
  return entry.tabId === activeTabId ? 'here' : 'others';
}

const KIND_OF_FILTER: Record<Exclude<WhereFilter, 'all'>, WhereKind> = {
  entities: 'entity',
  tabs: 'tab',
  connections: 'connection',
  commands: 'command',
  settings: 'setting',
};

/**
 * Whether a section shows while nothing is typed (4A: empty, the box shows the recent picks, the
 * tab's first entities, the open tabs and a few commands); a chip shows its own kind whole.
 */
function shownIdle(id: WhereSectionId, filter: WhereFilter): boolean {
  if (filter !== 'all') return true;
  return id === 'recent' || id === 'here' || id === 'tabs' || id === 'commands';
}

/** Lines a section shows at most. */
function limitOf(id: WhereSectionId, typed: boolean, filter: WhereFilter, limit: number): number {
  if (id === 'commands') return typed || filter === 'commands' ? COMMANDS_LIMIT : COMMANDS_LIMIT_IDLE;
  if (id === 'here' && !typed && filter === 'all') return Math.min(limit, HERE_LIMIT_IDLE);
  return limit;
}

function kept(entry: WhereEntry, filter: WhereFilter, environment: string | null): boolean {
  if (filter !== 'all' && entry.kind !== KIND_OF_FILTER[filter]) return false;
  if (environment === null) return true;
  return (entry.environmentId ?? 'none') === environment;
}

/**
 * The box's sections for what is typed: each in SECTION_ORDER, its best hits first (the order
 * given among equals), at most `limit` lines (the commands 8, or 3 under the rest while nothing is
 * typed); empty sections left out. Nothing typed: the recent picks, the tab's first entities, the
 * open tabs and a few commands, in the order given; a filter shows its kind whole. The text is
 * taken as is: `parseWhereText` reads "> " first.
 */
export function searchWhereTo<E extends WhereEntry>(q: WhereQuery<E>): WhereSection<E>[] {
  const limit = q.limit ?? SECTION_LIMIT;
  const typed = q.text.trim().length > 0;
  const buckets = new Map<WhereSectionId, WhereHit<E>[]>();
  const add = (id: WhereSectionId, hit: WhereHit<E>): void => {
    const list = buckets.get(id);
    if (list) list.push(hit);
    else buckets.set(id, [hit]);
  };
  if (!typed) for (const entry of q.recent ?? []) if (kept(entry, q.filter, q.environment)) add('recent', { entry, ranges: [], score: 0 });
  for (const entry of q.entries) {
    if (!kept(entry, q.filter, q.environment)) continue;
    const m = matchEntry(q.text, entry.title, entry.words);
    if (m) add(sectionOf(entry, q.activeTabId), { entry, ranges: m.ranges, score: m.score });
  }
  const out: WhereSection<E>[] = [];
  for (const id of SECTION_ORDER) {
    const hits = buckets.get(id);
    if (!hits || hits.length === 0) continue;
    if (!typed && !shownIdle(id, q.filter)) continue;
    // One open tab, the one shown: nothing to switch to.
    if (!typed && id === 'tabs' && q.filter === 'all' && hits.length < 2) continue;
    // Stable: equals keep the order given (the sidebar's, the title bar's).
    const ranked = typed ? hits.map((h, i) => ({ h, i })).sort((a, b) => b.h.score - a.h.score || a.i - b.i).map((x) => x.h) : hits;
    const max = limitOf(id, typed, q.filter, limit);
    out.push({ id, hits: ranked.slice(0, max), more: Math.max(0, ranked.length - max) });
  }
  return out;
}

// ─── Paste (6A) ─────────────────────────────────────────────────────────────

/** What a pasted text is, as the start page's detection read it (`detectConnection`). */
export type PastedKind =
  /** A connection string with its key, usable as is: once, or saved. */
  | 'secret'
  /** A Service Bus namespace's address or portal page, without a key: Entra ID. */
  | 'namespace'
  /** A SQL Server or PostgreSQL connection string, URI or portal page: its dialog. */
  | 'sql'
  /** Another broker's address, a storage account without its key, a wrong port: the start page says. */
  | 'address';

export interface PastedFacts {
  kind: PastedKind;
  /** The namespace's, the account's, the host's short name. */
  name: string;
  /** Its name says production (prod, prd, production), or the environment it would get is PROD. */
  production: boolean;
  /** A saved connection to the same place. */
  saved?: { id: string; label: string };
  /** A tab open on that saved connection. */
  openTab?: { id: string; label: string };
  /** The Entra ID account whose discovery found it (6A: Open with Entra ID instead). */
  azure?: { account: string };
}

export type PasteAction = 'switch' | 'openSaved' | 'once' | 'save' | 'entra' | 'startPage';

export interface PasteChoice {
  action: PasteAction;
  title: string;
  detail: string;
  /** Asks a second Enter before it acts (connecting to something that looks like production). */
  confirm?: boolean;
}

/**
 * What the box offers for a paste, best first: the tab already open on it, or the saved
 * connection, then (a key) Connect without saving and Save…, then the Entra ID account where its
 * discovery found it; what needs a form (a namespace, SQL, another broker) goes on to the start
 * page. Nothing that looks like production connects on one key: it asks Enter again.
 */
export function pasteChoices(f: PastedFacts): PasteChoice[] {
  const out: PasteChoice[] = [];
  if (f.openTab) out.push({ action: 'switch', title: `Go to ${f.openTab.label}`, detail: 'Already open in a tab' });
  else if (f.saved) out.push({ action: 'openSaved', title: `Open ${f.saved.label}`, detail: 'Saved already: no key needed' });
  if (f.kind === 'secret') {
    out.push({
      action: 'once',
      title: 'Connect without saving',
      detail: f.production ? `${f.name} looks like production: Enter again to connect` : 'Used once: nothing is written to disk',
      ...(f.production ? { confirm: true } : {}),
    });
    out.push({ action: 'save', title: 'Save…', detail: 'Label, environment and pin, on the start page' });
  } else if (f.kind === 'namespace') {
    out.push({ action: 'startPage', title: `Find ${f.name} with your Azure account…`, detail: 'The Entra ID picker, on the start page' });
  } else if (f.kind === 'sql') {
    out.push({ action: 'startPage', title: 'Connect…', detail: 'The database’s dialog, on the start page' });
  } else {
    out.push({ action: 'startPage', title: 'Continue on the start page…', detail: 'It says what it found and asks the rest' });
  }
  if (f.azure && f.kind === 'secret') {
    out.push({ action: 'entra', title: 'Open with Entra ID instead', detail: `${f.azure.account} sees it: no key stored, its roles apply` });
  }
  return out;
}

/** The environments the entries are in, in order of first appearance ('none' for those without). */
export function environmentsOf(entries: readonly WhereEntry[]): string[] {
  const seen = new Set<string>();
  for (const e of entries) seen.add(e.environmentId ?? 'none');
  return [...seen];
}

/** The lines of the sections, in order: what the arrows move through. */
export function flatHits<E extends WhereEntry>(sections: readonly WhereSection<E>[]): WhereHit<E>[] {
  return sections.flatMap((s) => s.hits);
}

/** The next line the arrows go to, around the ends. */
export function moveIndex(index: number, count: number, step: number): number {
  if (count <= 0) return -1;
  if (index < 0) return step > 0 ? 0 : count - 1;
  return (((index + step) % count) + count) % count;
}
