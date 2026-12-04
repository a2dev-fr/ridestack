// What the command bar knows of each tab (design canvas « Barre de commande et onglets par
// environnement », 2A and 4A), kept outside React state so a tab never renders the window:
//  - where the tab is (its entity and view), which the tab's crumbs follow (`usePlace`,
//    TabCrumbs);
//  - the names its views have already listed (sidebar entities, SQL objects, storage containers),
//    read only when the search box opens (`targetsOf`): nothing is read again for the box, and
//    never a message's content;
//  - its own whole-server search (SQL, Storage Explorer), the box's last line.
//  - the commands of its command bar, and the window's (lot 4), with their locks;
//  - what was picked lately, and what a start page is handed from a paste.
import { createContext, useContext, useEffect, useSyncExternalStore, type ReactElement } from 'react';
import type { EntityKind, EntityRef, SqlObjectKind } from '../shared/types';
import type { LockReason } from './hooks/useTabEnvironment';
import type { SettingsPlace } from './components/settings/settingsIndex';

/** What a tab shows: an entity (its kind as said, its name) and its view (Messages, Data…). */
export interface PlaceEntity {
  /** "Queue", "Table"; empty for a page with no kind ("Search"). */
  kind: string;
  name: string;
}

export interface Place {
  entity: PlaceEntity | null;
  view: string | null;
}

const NO_PLACE: Place = { entity: null, view: null };

/** The icon of a box line. */
export type WhereIcon = EntityKind | SqlObjectKind | 'container' | 'storage-table' | 'storage-queue' | 'graphql-type' | 'graphql-operation';

const KIND_WORDS: Record<EntityKind, string> = {
  queue: 'Queue',
  topic: 'Topic',
  subscription: 'Subscription',
  exchange: 'Exchange',
  address: 'Address',
};

/** An entity's kind as the crumbs and the box say it. */
export function entityKindLabel(kind: EntityKind): string {
  return KIND_WORDS[kind] ?? kind;
}

/** Something a tab can open from the box. */
export interface WhereTarget {
  /** Unique within the tab. */
  key: string;
  title: string;
  /** Its kind as said ("Queue", "Subscription of orders"). */
  detail: string;
  icon: WhereIcon;
  /** More words that find it (a table's schema, a subscription's topic). */
  words?: string;
  open: () => void;
}

interface Source {
  entity: PlaceEntity | null;
  view: string | null;
  at: number;
}

interface TabRecord {
  places: Map<string, Source>;
  /** The views reported apart (DetailPanel's tab), by source: kept while the entity changes. */
  views: Map<string, string | null>;
  targets: Set<() => WhereTarget[]>;
  serverSearch: { label: string; run: (text: string) => void } | null;
  /** The place shown, one object while it doesn't change (useSyncExternalStore). */
  resolved: Place;
}

const tabs = new Map<string, TabRecord>();
const listeners = new Set<() => void>();
let clock = 0;

function recordOf(tabId: string): TabRecord {
  let r = tabs.get(tabId);
  if (!r) {
    r = { places: new Map(), views: new Map(), targets: new Set(), serverSearch: null, resolved: NO_PLACE };
    tabs.set(tabId, r);
  }
  return r;
}

function resolve(r: TabRecord): void {
  let best: [string, Source] | null = null;
  for (const entry of r.places) if (entry[1].entity && (!best || entry[1].at > best[1].at)) best = entry;
  const next: Place = best ? { entity: best[1].entity, view: r.views.get(best[0]) ?? best[1].view } : NO_PLACE;
  const same =
    next.view === r.resolved.view &&
    next.entity?.kind === r.resolved.entity?.kind &&
    next.entity?.name === r.resolved.entity?.name;
  if (same) return;
  r.resolved = next;
  for (const l of [...listeners]) l();
}

/**
 * What one part of a tab shows (`source`: 'broker', 'sql', 'storage'): the crumbs show the
 * part that said so last. Null: that part shows nothing now.
 */
export function reportPlace(tabId: string, source: string, entity: PlaceEntity | null, view: string | null = null): void {
  if (!entity && !tabs.has(tabId)) return;
  const r = recordOf(tabId);
  const prev = r.places.get(source);
  if (!entity) r.places.delete(source);
  else if (!prev || prev.entity?.kind !== entity.kind || prev.entity?.name !== entity.name) r.places.set(source, { entity, view, at: ++clock });
  else prev.view = view;
  resolve(r);
}

/** The view of the part `source` shows (DetailPanel's tab), without making it the newest. */
export function reportView(tabId: string, source: string, view: string | null): void {
  if (view === null && !tabs.has(tabId)) return;
  const r = recordOf(tabId);
  if (view === null) r.views.delete(source);
  else r.views.set(source, view);
  resolve(r);
}

/** Adds what a tab can open from the box; returns the way to remove it. */
export function registerTargets(tabId: string, get: () => WhereTarget[]): () => void {
  const r = recordOf(tabId);
  r.targets.add(get);
  return () => r.targets.delete(get);
}

/** The tab's own search of the whole server (SQL, Storage Explorer), offered as the box's last line. */
export function registerServerSearch(tabId: string, label: string, run: (text: string) => void): () => void {
  const r = recordOf(tabId);
  const entry = { label, run };
  r.serverSearch = entry;
  return () => {
    if (r.serverSearch === entry) r.serverSearch = null;
  };
}

/** Everything a tab can open now, as its views listed it. */
export function targetsOf(tabId: string): WhereTarget[] {
  const r = tabs.get(tabId);
  if (!r) return [];
  const out: WhereTarget[] = [];
  for (const get of r.targets) {
    try {
      out.push(...get());
    } catch {
      // A view gone meanwhile: the others still count.
    }
  }
  return out;
}

export function serverSearchOf(tabId: string): { label: string; run: (text: string) => void } | null {
  return tabs.get(tabId)?.serverSearch ?? null;
}

/** A tab closed: what it said goes with it. */
export function forgetTab(tabId: string): void {
  if (!tabs.delete(tabId)) return;
  for (const l of [...listeners]) l();
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Where a tab is, followed (its crumbs). */
export function usePlace(tabId: string): Place {
  return useSyncExternalStore(subscribe, () => tabs.get(tabId)?.resolved ?? NO_PLACE);
}

/** The tab a view belongs to, for what it reports (ConnectionWorkspace provides it). */
export const WhereTabContext = createContext<string | null>(null);

/**
 * Reports what a part of the tab shows while it is mounted (nothing once unmounted). The tab is
 * the context's, or `ownTab` for the component that provides it.
 */
export function useReportPlace(source: string, entity: PlaceEntity | null, view: string | null = null, ownTab?: string): void {
  const contextTab = useContext(WhereTabContext);
  const tabId = ownTab ?? contextTab;
  const kind = entity?.kind;
  const name = entity?.name;
  useEffect(() => {
    if (!tabId) return;
    reportPlace(tabId, source, name === undefined ? null : { kind: kind ?? '', name }, view);
  }, [tabId, source, kind, name, view]);
  useEffect(() => {
    if (!tabId) return;
    return () => reportPlace(tabId, source, null);
  }, [tabId, source]);
}

/** Reports the view of the part `source` shows (DetailPanel's tab). */
export function useReportView(source: string, view: string | null): void {
  const tabId = useContext(WhereTabContext);
  useEffect(() => {
    if (tabId) reportView(tabId, source, view);
  }, [tabId, source, view]);
  useEffect(() => {
    if (!tabId) return;
    return () => reportView(tabId, source, null);
  }, [tabId, source]);
}

/** Registers what the tab's part can open, read when the box opens. */
export function useRegisterTargets(get: () => WhereTarget[]): void {
  const tabId = useContext(WhereTabContext);
  useEffect(() => (tabId ? registerTargets(tabId, get) : undefined), [tabId, get]);
}

// A closed tab reopened (Ctrl Shift T) on the entity it showed: the tab that connects to that
// saved connection next takes it.
const requested = new Map<string, EntityRef>();

export function requestEntity(savedId: string, entity: EntityRef): void {
  requested.set(savedId, entity);
}

export function takeRequestedEntity(savedId: string | null): EntityRef | null {
  if (!savedId) return null;
  const e = requested.get(savedId) ?? null;
  requested.delete(savedId);
  return e;
}

// ─── Commands (4A, lot 4) ───────────────────────────────────────────────────
// The tab's CommandBar gives the box the very commands it shows (one list for both), with their
// locks; App gives the window's (tabs, theme, settings). Read when the box opens, never rendered.

/** Where the window's own commands are kept, beside the tabs'. */
export const WINDOW_COMMANDS = '*window*';

/** A command the box finds and runs: what the bar shows, with the same lock and the same action. */
export interface WhereCommand {
  key: string;
  label: string;
  icon?: ReactElement;
  /** What it acts on, as said ("Queue orders", "Namespace", "The window"). */
  detail?: string;
  /** More words that find it. */
  words?: string;
  shortcut?: string;
  danger?: boolean;
  /** Locked by the tab's environment or the account's roles: shown greyed with this reason, never run. */
  locked?: LockReason;
  /** Not on this broker or entity: shown greyed with this sentence. */
  why?: string;
  /** Not now (a purge running, nothing loaded): shown greyed. */
  disabled?: boolean;
  run: () => void;
}

const commandSources = new Map<string, Set<() => WhereCommand[]>>();

/** Adds commands for the tab (or WINDOW_COMMANDS); returns the way to remove them. */
export function registerCommands(tabId: string, get: () => WhereCommand[]): () => void {
  let set = commandSources.get(tabId);
  if (!set) {
    set = new Set();
    commandSources.set(tabId, set);
  }
  set.add(get);
  return () => set.delete(get);
}

/** The commands a tab (or the window) offers now. */
export function commandsOf(tabId: string): WhereCommand[] {
  const out: WhereCommand[] = [];
  for (const get of commandSources.get(tabId) ?? []) {
    try {
      out.push(...get());
    } catch {
      // A view gone meanwhile.
    }
  }
  return out;
}

/** Registers a tab part's commands (the context's tab), read when the box opens. */
export function useRegisterCommands(get: () => WhereCommand[], ownTab?: string): void {
  const contextTab = useContext(WhereTabContext);
  const tabId = ownTab ?? contextTab;
  useEffect(() => (tabId ? registerCommands(tabId, get) : undefined), [tabId, get]);
}

// ─── Settings ───────────────────────────────────────────────────────────────
// App opens a setting found in the box where it is (its section, the part of the page, its card).

let settingsOpener: ((place: SettingsPlace) => void) | null = null;

export function setSettingsOpener(open: ((place: SettingsPlace) => void) | null): void {
  settingsOpener = open;
}

export function openSettingsPlace(place: SettingsPlace): void {
  settingsOpener?.(place);
}

// ─── Recent picks ───────────────────────────────────────────────────────────
// What was picked in the box lately, by its line's key, for this session only (memory): shown while
// nothing is typed. A paste is never kept.

const RECENT_MAX = 5;
let recent: string[] = [];

export function rememberPick(key: string): void {
  recent = [key, ...recent.filter((k) => k !== key)].slice(0, RECENT_MAX);
}

export function recentPicks(): readonly string[] {
  return recent;
}

// ─── Paste ──────────────────────────────────────────────────────────────────
// What the box can't finish itself (Save…, a namespace's Entra ID picker, a SQL dialog, another
// broker's form) goes to a start page, which reads it with its own detection: the text, in memory
// only. A new tab's start page takes one asked for before it opened.

/** What a start page is given: a pasted text, or a namespace to open with an Entra ID account. */
export type StartPagePaste = { text: string } | { entra: { accountId: string; host: string } };

const startPages = new Map<string, (paste: StartPagePaste) => void>();
let pendingPaste: StartPagePaste | null = null;

/** A tab's start page, while it shows: takes what is handed to it. */
export function registerStartPage(tabId: string, take: (paste: StartPagePaste) => void): () => void {
  startPages.set(tabId, take);
  if (pendingPaste !== null) {
    take(pendingPaste);
    pendingPaste = null;
  }
  return () => {
    if (startPages.get(tabId) === take) startPages.delete(tabId);
  };
}

/** Gives a paste to the tab's start page; false when it shows none (then `pasteOnNextStartPage`). */
export function pasteOnStartPage(tabId: string, paste: StartPagePaste): boolean {
  const take = startPages.get(tabId);
  if (!take) return false;
  take(paste);
  return true;
}

/** The next start page to show takes the paste (a tab about to open). */
export function pasteOnNextStartPage(paste: StartPagePaste): void {
  pendingPaste = paste;
}

// ─── The search box ─────────────────────────────────────────────────────────
// App opens the command bar's box; a tab's crumbs ask for it (Find another…) through here.

let boxOpener: ((filter: 'all' | 'entities' | 'tabs') => void) | null = null;

export function setBoxOpener(open: ((filter: 'all' | 'entities' | 'tabs') => void) | null): void {
  boxOpener = open;
}

export function openSearchBox(filter: 'all' | 'entities' | 'tabs' = 'all'): void {
  boxOpener?.(filter);
}
