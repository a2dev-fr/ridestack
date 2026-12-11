import type { EntityId, EntityNode, EntitySection } from '../../../shared/types';

/** What a local broker holds, from the tab's lists: shown on its card and overview. */
export interface LocalTotals {
  queues: number;
  topics: number;
  /** Waiting, dead-lettered and scheduled, over queues and subscriptions. */
  messages: number;
  /** Every list (subscriptions included) is read: the numbers are whole. */
  complete: boolean;
}

interface Lists {
  sections: EntitySection[];
  roots: Record<string, EntityNode[]>;
  children: Record<EntityId, EntityNode[]>;
  loadingRoots: Record<string, boolean>;
  loadingChildren: Record<EntityId, boolean>;
}

export function localTotals(broker: Lists): LocalTotals {
  const kinds = new Set(broker.sections.map((s) => s.kind));
  const count = (n: EntityNode): number =>
    n.browsable ? (n.counts?.active ?? 0) + (n.counts?.deadLetter ?? 0) + (n.counts?.scheduled ?? 0) : 0;
  let messages = 0;
  let complete = !Object.values(broker.loadingRoots).some(Boolean) && // A section with nothing in it has no list, but was read.
    broker.sections.every((s) => broker.roots[s.kind] !== undefined || broker.loadingRoots[s.kind] === false);
  for (const list of Object.values(broker.roots)) {
    for (const n of list) {
      messages += count(n);
      if (n.browsable && !n.counts) complete = false;
      if (n.childKind && !kinds.has(n.childKind)) {
        const children = broker.children[n.id];
        if (children === undefined || broker.loadingChildren[n.id]) complete = false;
        for (const child of children ?? []) messages += count(child);
      }
    }
  }
  return {
    queues: broker.roots.queue?.length ?? 0,
    topics: broker.roots.topic?.length ?? 0,
    messages,
    complete,
  };
}

/** "18 MB" */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** "09:12", "yesterday 18:40", "12 Oct 18:40". */
export function runningSince(since: number): string {
  const at = new Date(since);
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (at.toDateString() === today.toDateString()) return time;
  if (at.toDateString() === yesterday.toDateString()) return `yesterday ${time}`;
  return `${at.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
}
