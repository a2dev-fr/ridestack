// The tables, views and routines open beside the console's queries, in the same row of tabs (as in
// Azure Data Studio): a click opens a preview tab that the next click replaces, a double-click keeps
// it. Pure, so the rules are tested (tests/sqlObjectTabs.test.mjs).
import type { SqlObjectKind } from '../../../shared/types';

export interface ObjectTab {
  id: string;
  database: string;
  schema: string;
  name: string;
  objectKind: SqlObjectKind;
  /** Kept: a click on another object leaves it be. At most one tab is not (the preview). */
  pinned: boolean;
}

export type ObjectTarget = Pick<ObjectTab, 'database' | 'schema' | 'name' | 'objectKind'>;

/** What names a tab: safe in an attribute and a selector, where the object's own names may hold anything. */
export function objectTabId(t: Pick<ObjectTab, 'database' | 'schema' | 'name'>): string {
  return [t.database, t.schema, t.name].map(encodeURIComponent).join('/');
}

/**
 * The tabs once `target` is opened. An object already open is left where it is. A new one takes the
 * preview tab's place, unless `hasWork` says that tab holds changes waiting (a ticket): it is then kept,
 * and the new one opens after it.
 */
export function openObjectTab(tabs: readonly ObjectTab[], target: ObjectTarget, hasWork: (tab: ObjectTab) => boolean): ObjectTab[] {
  const id = objectTabId(target);
  if (tabs.some((t) => t.id === id)) return tabs as ObjectTab[];
  const fresh: ObjectTab = { id, database: target.database, schema: target.schema, name: target.name, objectKind: target.objectKind, pinned: false };
  const preview = tabs.findIndex((t) => !t.pinned);
  if (preview < 0) return [...tabs, fresh];
  if (hasWork(tabs[preview])) return [...tabs.map((t, i) => (i === preview ? { ...t, pinned: true } : t)), fresh];
  return tabs.map((t, i) => (i === preview ? fresh : t));
}

export function pinObjectTab(tabs: readonly ObjectTab[], id: string): ObjectTab[] {
  const tab = tabs.find((t) => t.id === id);
  if (!tab || tab.pinned) return tabs as ObjectTab[];
  return tabs.map((t) => (t.id === id ? { ...t, pinned: true } : t));
}

/** The tabs without `id`, and the one that takes its place on screen: its right neighbour, else its left. */
export function closeObjectTab(tabs: readonly ObjectTab[], id: string): { tabs: ObjectTab[]; next: ObjectTab | null } {
  const at = tabs.findIndex((t) => t.id === id);
  if (at < 0) return { tabs: tabs as ObjectTab[], next: null };
  const rest = tabs.filter((t) => t.id !== id);
  return { tabs: rest, next: rest[at] ?? rest[at - 1] ?? null };
}

export function moveObjectTab(tabs: readonly ObjectTab[], id: string, to: number): ObjectTab[] {
  const from = tabs.findIndex((t) => t.id === id);
  if (from < 0) return tabs as ObjectTab[];
  const clamped = Math.max(0, Math.min(tabs.length - 1, to));
  if (clamped === from) return tabs as ObjectTab[];
  const copy = [...tabs];
  const [item] = copy.splice(from, 1);
  copy.splice(clamped, 0, item);
  return copy;
}

/** A tab's label: the object's name, in full when another open tab has the same one. */
export function objectTabLabel(tab: ObjectTab, tabs: readonly ObjectTab[]): string {
  return tabs.some((t) => t.id !== tab.id && t.name === tab.name) ? `${tab.database}.${tab.schema}.${tab.name}` : tab.name;
}
