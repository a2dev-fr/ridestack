import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type {
  BindingInfo,
  BrokerInfo,
  ConfigExport,
  EntityId,
  EntityKind,
  EntityNode,
  EntityRef,
  EntitySection,
  MessageDto,
  MessagePage,
  PeekOptions,
  SendMessageRequest,
  SendMessagesResult,
  PurgeProgress,
  PurgeResult,
  DateRange,
  MessageStreamOptions,
  MessageStreamPhase,
  MessageAction,
  MessageActionRequest,
  MessageActionResult,
  EntityConfig,
  EntityProperty,
  EntityRates,
  RuleInfo,
  ImportReport,
} from '../../shared/types';
import { describeDateRange, hasDateRange } from '../../shared/dateRange';
import { useMessageTimeZone } from './useSettings';
import { useOptionalLogger } from './useLogger';
import { useErrors } from './useErrors';
import { useNotify, type ReceiptHandle } from './useNotify';
import type { ReceiptAction, ReceiptCount } from '../components/ReceiptToast';
import {
  actionCounts,
  actionTitle,
  actionWhere,
  messages,
  purgeCounts,
  sendCounts,
  sendTitle,
  STOPPED_TITLES,
  SUBQUEUE_NAMES,
  subqueueField,
  type PlannedCount,
  type ReceiptTab,
} from '../receipts';
import { BROKER_NAMES } from '../../shared/connections';
import type { AppError, AppErrorDto } from '../../shared/errors';
import { track } from '../telemetry';
import type { TelemetryProps } from '../../shared/telemetry';
import { sessionApi } from './sessionApi';

/** The long-running operation shown in the status bar (purge or bulk action). */
export interface PurgeState {
  active: boolean;
  deleted: number;
  label: string;
  /** "Purging", "Deleting", "Resubmitting"… */
  verb?: string;
  /** Date-filtered purge progress; see PurgeProgress. */
  phase?: PurgeProgress['phase'];
  scanned?: number;
  matched?: number;
}

export const IDLE_PURGE: PurgeState = { active: false, deleted: 0, label: '' };

const ACTION_VERBS: Record<MessageAction, { running: string; past: string }> = {
  delete: { running: 'Deleting', past: 'Deleted' },
  deadLetter: { running: 'Moving to dead-letter', past: 'Moved to dead-letter' },
  resubmit: { running: 'Resubmitting', past: 'Resubmitted' },
  cancelScheduled: { running: 'Cancelling', past: 'Cancelled' },
  move: { running: 'Moving', past: 'Moved' },
};

/** The queue read, for statistics: 'active', 'dlq' or 'tdlq' (the transfer dead-letter queue). */
const subqueueOf = (deadLetter?: boolean, transfer?: boolean): string =>
  deadLetter ? (transfer ? 'tdlq' : 'dlq') : 'active';

/** The tag a log line gives a dead-letter or transfer dead-letter queue; nothing for the entity itself. */
const queueTag = (deadLetter: boolean | undefined, transfer: boolean | undefined, dlq: string, tdlq: string): string =>
  deadLetter ? (transfer ? tdlq : dlq) : '';

/** "orders", or "events/audit" for an entity under another one. */
export function entityLabel(ref: Pick<EntityRef, 'name' | 'parent'>): string {
  return ref.parent ? `${ref.parent.name}/${ref.name}` : ref.name;
}

/** An entity as selected or remembered: a listed node without its counts. */
export function toEntityRef(node: EntityRef & { counts?: unknown }): EntityRef {
  const ref = { ...node };
  delete ref.counts;
  return ref;
}

/** Same entity (by id), ignoring counts and other details. */
export function sameEntity(a: Pick<EntityRef, 'id'> | null | undefined, b: Pick<EntityRef, 'id'> | null | undefined): boolean {
  return !!a && !!b && a.id === b.id;
}

/** Top-level entities messages can be sent to, one group per sidebar section. */
export interface DestinationGroup {
  kind: EntityKind;
  label: string;
  entities: EntityNode[];
}

/**
 * Destination groups for a send dialog. A section with no entity listed yet
 * stays (a name can be typed); one whose entities can't receive sends goes.
 */
export function sendableGroups(state: Pick<BrokerState, 'sections' | 'roots'>): DestinationGroup[] {
  return state.sections
    .map((s) => {
      const listed = state.roots[s.kind] ?? [];
      return { kind: s.kind, label: s.label, listed, entities: listed.filter((n) => n.sendable) };
    })
    .filter((g) => g.listed.length === 0 || g.entities.length > 0)
    .map(({ kind, label, entities }) => ({ kind, label, entities }));
}

export interface MessageStreamHandlers {
  onBatch: (batch: { items: MessageDto[]; phase: MessageStreamPhase; next?: string }) => void;
  /** `error` is the text to show; `failure` the same error, classified. */
  onEnd: (end: { error?: string; failure?: AppErrorDto; cancelled?: boolean; drained?: boolean }) => void;
}

/**
 * The first page of the message lists read last, by list (MessageSection's
 * key: entity, list, purge version, refresh), so an entity opened again
 * shows its messages at once while they are read again.
 */
export interface PageCache {
  get(key: string): MessagePage | undefined;
  set(key: string, page: MessagePage): void;
}

/** A list's key starts with its entity's id (DetailPanel: `${id}|active|…`). */
const pageKeyOf = (key: string, entity: EntityId): boolean => key.startsWith(`${entity}|`);

/**
 * A count read again for a receipt that isn't the one expected is read again after each of
 * these waits (counts can lag: RabbitMQ's management API refreshes its own every 5 s).
 */
const RECOUNT_MS = [3000, 4000];

/** The counts a receipt shows (null: the broker gave none before). */
function shownCounts(planned: PlannedCount[]): ReceiptCount[] | null {
  return planned.length > 0 ? planned.map((p) => ({ label: p.label, before: p.before, expected: p.expected })) : null;
}

/** Messages sent from a dialog that closed once they were (Resend…, the message editor). */
export interface SentReceiptInput {
  /** Where they were read: the entity, and its dead letters or not. */
  source: EntityId;
  deadLetter: boolean;
  transfer?: boolean;
  /** Where they went on this connection; null: another connection, named by `elsewhere`. */
  destination: EntityId | null;
  /** "staging › orders": another connection and the entity there. */
  elsewhere?: string;
  sent: number;
  /** Taken out of the source once sent (a resubmit or a move from the editor). */
  removed: boolean;
}

/** How a bulk action is reported, besides its log line. */
export interface MessageActionOptions {
  /** The messages' ids, shown on the receipt for one to three of them. */
  ids?: string[];
  /** False: the caller says how it went itself (the Composer, the message editor): no receipt. */
  receipt?: boolean;
  /** With `receipt: false`, false: the caller reads the counts again itself (the editor's own receipt). */
  refresh?: boolean;
}

export interface BrokerState {
  /** Sidebar sections of the connected broker, in order. */
  sections: EntitySection[];
  /** Top-level entities, by section kind. */
  roots: Record<string, EntityNode[]>;
  loadingRoots: Record<string, boolean>;
  /** Child entities by parent id, once listed (a topic's subscriptions). */
  children: Record<EntityId, EntityNode[]>;
  loadingChildren: Record<EntityId, boolean>;
  /** Parents whose children couldn't be listed (cleared by a later success or "Refresh all"). */
  childErrors: Record<EntityId, AppError>;
  /** Sections that couldn't be listed, by section kind (cleared when the entities are listed again). */
  sectionErrors: Record<string, AppError>;
  /** When every section was last listed in full (their counts with them). */
  countsUpdatedAt: number | null;
  /** Invalidates cached Properties after an edit or a refresh of all entities. */
  propertiesVersion: number;
  loadChildren: (parent: EntityId) => Promise<void>;
  /**
   * Every parent's children are listed in the background (a topic's
   * subscriptions); with this on (a filter needs them), without waiting for
   * the listing to end.
   */
  listChildrenEarly: (on: boolean) => void;
  /** Fresh counts for one entity, updated where the sidebar lists it; `quiet`: no log line. */
  refreshEntity: (id: EntityId, opts?: { quiet?: boolean }) => Promise<EntityNode | undefined>;
  /** One page of messages, and the cursor where the next one starts. */
  peekMessages: (target: EntityId, count: number, opts?: PeekOptions) => Promise<MessagePage>;
  /** The pointer rests on an entity: its first read gets ready (once per connection). */
  warmEntity: (id: EntityId) => void;
  /** First pages kept for entities opened again (emptied on every connection). */
  pageCache: PageCache;
  streamMessages: (
    target: EntityId,
    opts: MessageStreamOptions,
    handlers: MessageStreamHandlers,
  ) => () => void;
  /** `stats`: how it was sent, for the usage statistics (`message_sent`). */
  sendMessage: (req: SendMessageRequest, stats?: TelemetryProps) => Promise<void>;
  /** Enqueued by the broker at `at` (capabilities.schedule); resolves with its sequence number. */
  scheduleMessage: (req: SendMessageRequest, at: string, stats?: TelemetryProps) => Promise<string>;
  /** With a date range, only messages enqueued within it are deleted; `transfer`: the transfer dead-letter queue. */
  purge: (target: EntityId, deadLetter: boolean, range?: DateRange, transfer?: boolean) => Promise<PurgeResult>;
  cancelPurge: () => void;
  purgeState: PurgeState;
  /** Bumped by every purge or bulk action on an entity (by id): its message lists reload. */
  purgeVersions: Record<EntityId, number>;
  /** The entities whose counts a receipt just read again: their sidebar rows glow (`seq` replays it). */
  glow: { ids: EntityId[]; seq: number } | null;
  refresh: () => Promise<void>;
  /** Resolves even when the send stops partway: `sent` tells how many went out. */
  sendMessages: (
    destination: EntityId,
    messages: Omit<SendMessageRequest, 'destination'>[],
    stats?: TelemetryProps,
  ) => Promise<SendMessagesResult>;
  /** Reloads one entity's counts and its message lists ("Refresh this entity"). */
  refreshCounts: (target: EntityId) => void;
  /** Reloads one entity's message lists, quietly (a message was sent there). */
  reloadMessages: (target: EntityId) => void;
  /** Bulk delete / dead-letter / resubmit / cancel; reloads the entity's lists after, and shows its receipt. */
  messageAction: (req: MessageActionRequest, opts?: MessageActionOptions) => Promise<MessageActionResult>;
  /** The receipt of messages sent from Resend… or the message editor; reloads the lists and counts they changed. */
  sentReceipt: (input: SentReceiptInput) => void;
  /** Id of an entity known by kind and name only (a destination typed by hand). */
  resolveEntity: (kind: EntityKind, name: string) => Promise<EntityId>;
  getEntityConfig: (id: EntityId) => Promise<EntityConfig>;
  /** Settings and runtime figures of an entity, for the Properties tab. */
  getEntityProperties: (id: EntityId) => Promise<EntityProperty[]>;
  /** Create (no `existing`) or update; refreshes the sidebar entries affected. */
  /** Creates (no `existing`) or updates an entity; a creation resolves to the new entity as listed. */
  saveEntity: (config: EntityConfig, existing?: EntityRef) => Promise<EntityNode | null>;
  deleteEntity: (ref: EntityRef) => Promise<void>;
  /** Pins or unpins a queue where queues are named (capabilities.pinQueues); kept in the saved connection. */
  changePinnedQueues: (change: { add?: string; remove?: EntityId }, savedId?: string) => Promise<void>;
  listRules: (subscription: EntityId) => Promise<RuleInfo[]>;
  /** A topic's subscriptions with their rules: where a message sent to it goes. */
  topicRoutes: (topic: EntityId) => Promise<{ id: EntityId; name: string; rules: RuleInfo[] }[]>;
  createRule: (subscription: EntityId, rule: RuleInfo) => Promise<void>;
  updateRule: (subscription: EntityId, rule: RuleInfo) => Promise<void>;
  deleteRule: (subscription: EntityId, ruleName: string) => Promise<void>;
  listBindings: (entity: EntityId) => Promise<BindingInfo[]>;
  /** A queue's recent traffic, by the broker's counts (capabilities.rates). */
  getRates: (entity: EntityId, periodSeconds: number) => Promise<EntityRates>;
  createBinding: (binding: Omit<BindingInfo, 'key'>) => Promise<void>;
  deleteBinding: (binding: BindingInfo) => Promise<void>;
  exportNamespace: () => Promise<ConfigExport>;
  importNamespace: (data: ConfigExport) => Promise<ImportReport>;
}

/** `items` not already in `list` (by id): an entity created during a listing arrives twice. */
function appendNew(list: EntityNode[], items: EntityNode[]): EntityNode[] {
  const ids = new Set(list.map((x) => x.id));
  const fresh = items.filter((x) => !ids.has(x.id));
  // Listed again: the provider has learnt more about it (a dead-letter queue's role).
  const again = new Map(items.filter((x) => ids.has(x.id)).map((x) => [x.id, x]));
  const updated = again.size > 0 ? list.map((x) => again.get(x.id) ?? x) : list;
  return fresh.length > 0 ? updated.concat(fresh) : updated;
}

function byName(a: EntityNode, b: EntityNode): number {
  return a.name.localeCompare(b.name);
}

const NO_SECTIONS: EntitySection[] = [];
/** Child lists read at once in the background, for a broker that doesn't say (BrokerCapabilities.childListing). */
const DEFAULT_CHILD_LISTS = 4;
/** First pages kept (PageCache), the oldest dropped first. */
const PAGE_CACHE_LISTS = 20;
/** A first page heavier than this (characters or bytes of bodies) isn't kept. */
const PAGE_CACHE_MAX_BODY = 2_000_000;

function bodySize(page: MessagePage): number {
  let size = 0;
  for (const m of page.items) {
    if (typeof m.body === 'string') size += m.body.length;
    else if (m.body instanceof Uint8Array) size += m.body.byteLength;
  }
  return size;
}

/**
 * Broker state and calls of one connection tab (`sessionId`); each tab has
 * its own connection, so purges and bulk actions run one at a time per tab.
 * `tab`: what a receipt says of the tab (its name, environment, Show).
 */
export function useBroker(
  sessionId: string,
  connected: boolean,
  epoch: number,
  info: BrokerInfo | null,
  tab: RefObject<ReceiptTab | null>,
): BrokerState {
  const zone = useMessageTimeZone();
  const api = useMemo(() => sessionApi(sessionId), [sessionId]);
  const sections = info?.sections ?? NO_SECTIONS;
  // "Read again from Service Bus", on a receipt.
  const brokerName = info ? BROKER_NAMES[info.broker] : 'the broker';
  const [roots, setRoots] = useState<Record<string, EntityNode[]>>({});
  const [loadingRoots, setLoadingRoots] = useState<Record<string, boolean>>({});
  const [children, setChildren] = useState<Record<EntityId, EntityNode[]>>({});
  const [loadingChildren, setLoadingChildren] = useState<Record<EntityId, boolean>>({});
  // Parents whose children couldn't be listed: not retried automatically
  // (only on expand or "Refresh all"), or a filter would retry them forever.
  const [childErrors, setChildErrors] = useState<Record<EntityId, AppError>>({});
  const [sectionErrors, setSectionErrors] = useState<Record<string, AppError>>({});
  const [countsUpdatedAt, setCountsUpdatedAt] = useState<number | null>(null);
  const [propertiesVersion, setPropertiesVersion] = useState(0);
  const [purgeVersions, setPurgeVersions] = useState<Record<EntityId, number>>({});
  const [purgeState, setPurgeState] = useState<PurgeState>(IDLE_PURGE);
  const [glow, setGlow] = useState<{ ids: EntityId[]; seq: number } | null>(null);
  const { log } = useOptionalLogger();
  const { report } = useErrors();
  const notify = useNotify();

  // Every listed entity by id, for log labels.
  const index = useMemo(() => {
    const map = new Map<EntityId, EntityNode>();
    for (const list of Object.values(roots)) for (const n of list) map.set(n.id, n);
    for (const list of Object.values(children)) for (const n of list) map.set(n.id, n);
    return map;
  }, [roots, children]);
  const indexRef = useRef(index);
  useEffect(() => {
    indexRef.current = index;
  }, [index]);
  const labelOf = useCallback((id: EntityId): string => {
    const node = indexRef.current.get(id);
    // An entity the lists no longer hold: its name, without the id's kind ("q:orders").
    return node ? entityLabel(node) : id.replace(/^[a-z]+:/, '');
  }, []);

  // Purges and bulk actions run one at a time: they share the bottom bar's
  // progress and Cancel (and main's cancel switch, which refuses a second one).
  const operationRef = useRef(false);
  const claimOperation = useCallback(
    (what: string): void => {
      if (operationRef.current) {
        const message = `${what} not started: a purge or bulk action is already running`;
        log({ level: 'warn', source: 'broker', message, detail: 'Wait for it to end, or cancel it from the status bar.' });
        throw new Error(`${message}.`);
      }
      operationRef.current = true;
    },
    [log],
  );

  // Listen for purge progress events from main process.
  useEffect(() => {
    const unsub = api.onPurgeProgress((progress: PurgeProgress) => {
      if (progress.done) {
        setPurgeState(IDLE_PURGE);
      } else {
        setPurgeState((prev) => ({
          ...prev,
          deleted: progress.deleted,
          phase: progress.phase,
          scanned: progress.scanned,
          matched: progress.matched,
        }));
      }
    });
    return unsub;
  }, [api]);

  // Which connection a result belongs to: bumped on every (re)connection, so
  // a late answer about the previous connection is dropped instead of landing
  // in this one's sidebar (main may still be listing with an old client).
  const connGenRef = useRef(0);
  // The entity listing in progress; a newer one or a reconnection stops it.
  const entityLoadRef = useRef<{ stops: (() => void)[] } | null>(null);
  const stopEntityLoad = useCallback((): void => {
    const load = entityLoadRef.current;
    entityLoadRef.current = null;
    // Stopping detaches the listeners and ends each stream (finish is idempotent).
    load?.stops.forEach((stop) => stop());
  }, []);

  /**
   * Reloads every section; resolves with the ids of the listed entities, or
   * null if a section failed or the listing was superseded.
   */
  const loadEntities = useCallback(async (): Promise<Set<EntityId> | null> => {
    stopEntityLoad();
    const load = { stops: [] as (() => void)[] };
    entityLoadRef.current = load;
    const current = (): boolean => entityLoadRef.current === load;

    setSectionErrors({});
    setRoots({});
    setLoadingRoots(Object.fromEntries(sections.map((s) => [s.kind, true])));
    log({ level: 'info', source: 'broker', message: 'Refreshing entities…' });

    const reqId = `r-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const ids = new Set<EntityId>();
    let failed = false;

    await Promise.all(
      sections.map(
        (section) =>
          new Promise<void>((resolve) => {
            let count = 0;
            load.stops.push(
              api.streamEntities(
                `${reqId}-${section.kind}`,
                section.kind,
                (items) => {
                  if (!current()) return;
                  count += items.length;
                  for (const n of items) ids.add(n.id);
                  setRoots((prev) => ({ ...prev, [section.kind]: appendNew(prev[section.kind] ?? [], items) }));
                },
                (err, failure) => {
                  if (current()) {
                    if (err) {
                      failed = true;
                      const error = report(failure ?? err, { source: 'broker', message: `Failed to list ${section.label.toLowerCase()}` });
                      setSectionErrors((prev) => ({ ...prev, [section.kind]: error }));
                    } else {
                      log({ level: 'success', source: 'broker', message: `Loaded ${count} ${section.kind}(s)` });
                    }
                    setLoadingRoots((prev) => ({ ...prev, [section.kind]: false }));
                  }
                  resolve();
                },
              ),
            );
          }),
      ),
    );
    if (!current()) return null;
    entityLoadRef.current = null;
    setCountsUpdatedAt(Date.now());
    return failed ? null : ids;
  }, [api, log, report, stopEntityLoad, sections]);

  const pageCacheRef = useRef(new Map<string, MessagePage>());
  const pageCache = useMemo<PageCache>(
    () => ({
      get: (key) => {
        const pages = pageCacheRef.current;
        const page = pages.get(key);
        if (page) {
          // Most recently used last: the oldest goes first.
          pages.delete(key);
          pages.set(key, page);
        }
        return page;
      },
      set: (key, page) => {
        const pages = pageCacheRef.current;
        pages.delete(key);
        if (bodySize(page) > PAGE_CACHE_MAX_BODY) return;
        pages.set(key, page);
        for (const oldest of pages.keys()) {
          if (pages.size <= PAGE_CACHE_LISTS) break;
          pages.delete(oldest);
        }
      },
    }),
    [],
  );
  /**
   * Drops an entity's kept pages when a purge or a bulk action starts on it:
   * its lists only get a new key once it ends, and meanwhile the page kept
   * would show messages being taken out.
   */
  const forgetPages = useCallback((entity: EntityId): void => {
    const pages = pageCacheRef.current;
    for (const key of [...pages.keys()]) if (pageKeyOf(key, entity)) pages.delete(key);
  }, []);

  useEffect(() => {
    connGenRef.current += 1;
    pageCacheRef.current.clear();
    setChildren({});
    setLoadingChildren({});
    setChildErrors({});
    setPurgeVersions({});
    if (connected) {
      void loadEntities();
    } else {
      setRoots({});
      setLoadingRoots({});
      setSectionErrors({});
      setCountsUpdatedAt(null);
    }
    // A reconnection, disconnection or unmount stops the listing in progress.
    return stopEntityLoad;
  }, [connected, epoch, loadEntities, stopEntityLoad]);

  // Which parents' children are loaded, for "Refresh all".
  const childrenRef = useRef(children);
  useEffect(() => {
    childrenRef.current = children;
  }, [children]);

  /** Puts fresh details of an entity where the sidebar lists it. */
  const updateNode = useCallback((node: EntityNode) => {
    if (node.parent) {
      const parentId = node.parent.id;
      setChildren((prev) => {
        const list = prev[parentId];
        // Not listed yet: the sidebar lists them fresh on expand.
        if (!list) return prev;
        return { ...prev, [parentId]: list.map((n) => (n.id === node.id ? node : n)) };
      });
    } else {
      setRoots((prev) => {
        // Listed in its kind's section, or in another (an Artemis queue among the addresses).
        const key = Object.keys(prev).find((k) => prev[k].some((n) => n.id === node.id));
        if (!key) return prev;
        return { ...prev, [key]: prev[key].map((n) => (n.id === node.id ? node : n)) };
      });
    }
  }, []);

  const refreshEntity = useCallback(
    async (id: EntityId, opts?: { quiet?: boolean }): Promise<EntityNode | undefined> => {
      const gen = connGenRef.current;
      try {
        const node = await api.getEntity(id);
        if (gen !== connGenRef.current || !node) return undefined;
        updateNode(node);
        // Read again: the toast of an earlier failure would still say it couldn't be.
        notify.resolved(`Couldn’t refresh ${labelOf(id)}`);
        if (opts?.quiet) return node;
        const counts = node.counts;
        log({
          level: 'success',
          source: 'broker',
          message: `Refreshed ${node.kind} "${entityLabel(node)}"${
            counts ? ` — active ${counts.active ?? 0}, dead-letter ${counts.deadLetter ?? 0}` : ''
          }`,
        });
        return node;
      } catch (e) {
        if (gen !== connGenRef.current) return undefined;
        // A quiet read is the caller's: it says nothing of a failure.
        if (opts?.quiet) throw e;
        report(e, {
          source: 'broker',
          message: `Failed to refresh "${labelOf(id)}"`,
          toast: { title: `Couldn’t refresh ${labelOf(id)}`, retry: () => void refreshRef.current(id) },
        });
        return undefined;
      }
    },
    [api, log, report, notify, updateNode, labelOf],
  );
  const refreshRef = useRef(refreshEntity);
  refreshRef.current = refreshEntity;

  const loadChildren = useCallback(
    async (parent: EntityId) => {
      const gen = connGenRef.current;
      setLoadingChildren((p) => ({ ...p, [parent]: true }));
      try {
        const list = await api.listChildren(parent);
        if (gen !== connGenRef.current) return;
        setChildren((prev) => ({ ...prev, [parent]: list }));
        setChildErrors((prev) => {
          if (!(parent in prev)) return prev;
          const next = { ...prev };
          delete next[parent];
          return next;
        });
        const kind = indexRef.current.get(parent)?.childKind ?? 'entity';
        log({ level: 'success', source: 'broker', message: `Loaded ${list.length} ${kind}(s) for "${labelOf(parent)}"` });
      } catch (e) {
        if (gen !== connGenRef.current) return;
        const error = report(e, { source: 'broker', message: `Failed to list the entities of "${labelOf(parent)}"` });
        setChildErrors((prev) => ({ ...prev, [parent]: error }));
      } finally {
        // A reconnection has already reset the loading flags.
        if (gen === connGenRef.current) setLoadingChildren((p) => ({ ...p, [parent]: false }));
      }
    },
    [api, log, report, labelOf],
  );

  // Every parent's children, listed in the background: the totals, the health
  // tiles, a collapsed topic's counts and a filter need them. One scheduler
  // per tab, so no list is read twice. A few at a time (hundreds at once get
  // throttled), and a parent that failed isn't tried again here (it would be
  // at once, forever): expanding it or "Refresh all" does.
  const [childrenEarly, setChildrenEarly] = useState(false);
  const childListing = info?.capabilities.childListing;
  useEffect(() => {
    if (!connected) return;
    const listing = Object.values(loadingRoots).some(Boolean);
    let slots = (childListing?.concurrent ?? DEFAULT_CHILD_LISTS) - Object.values(loadingChildren).filter(Boolean).length;
    for (const [kind, list] of Object.entries(roots)) {
      // By default every section is listed first: some brokers cope badly with both.
      const waiting = childListing?.waitFor === 'section' ? loadingRoots[kind] : listing;
      if (waiting && !childrenEarly) continue;
      for (const p of list) {
        if (slots <= 0) return;
        if (p.childKind && children[p.id] === undefined && !loadingChildren[p.id] && !childErrors[p.id]) {
          slots -= 1;
          void loadChildren(p.id);
        }
      }
    }
  }, [connected, roots, loadingRoots, children, loadingChildren, childErrors, childrenEarly, childListing, loadChildren]);

  /**
   * "Refresh all": every section, plus the child lists already loaded
   * (expanded or searched parents), which would otherwise keep their first
   * counts and miss added or deleted entities.
   */
  const refresh = useCallback(async () => {
    const loaded = Object.keys(childrenRef.current);
    // Parents that failed before get another automatic try.
    setChildErrors({});
    const ids = await loadEntities();
    if (!ids) return;
    setPropertiesVersion((v) => v + 1);
    // Parents that are gone take their children with them.
    setChildren((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => ids.has(id))));
    const again = loaded.filter((id) => ids.has(id));
    // A few at a time: a namespace can have hundreds of topics.
    for (let i = 0; i < again.length; i += 4) {
      await Promise.all(again.slice(i, i + 4).map((id) => loadChildren(id)));
    }
  }, [loadEntities, loadChildren]);

  const peekMessages = useCallback(
    async (target: EntityId, count: number, opts?: PeekOptions) => {
      const label = labelOf(target) + queueTag(opts?.deadLetter, opts?.transfer, ' [DLQ]', ' [TDLQ]');
      try {
        const page = await api.peekMessages(target, count, opts);
        // Past what the broker shows, the messages were received and given back, not peeked.
        const how = opts?.rest ? 'Received and gave back' : 'Peeked';
        log({ level: 'success', source: 'broker', message: `${how} ${page.items.length} message(s) from ${label}` });
        return page;
      } catch (e) {
        throw report(e, { source: 'broker', message: `Peek failed on ${label}` });
      }
    },
    [api, log, report, labelOf],
  );

  // Entities already got ready on this connection (warmEntity): their link stays open.
  const warmedRef = useRef<{ gen: number; ids: Set<EntityId> }>({ gen: 0, ids: new Set() });
  const warmEntity = useCallback(
    (id: EntityId): void => {
      if (warmedRef.current.gen !== connGenRef.current) warmedRef.current = { gen: connGenRef.current, ids: new Set() };
      const { ids } = warmedRef.current;
      if (ids.has(id)) return;
      ids.add(id);
      api.warmEntity(id).catch(() => ids.delete(id));
    },
    [api],
  );

  const streamMessages = useCallback(
    (target: EntityId, opts: MessageStreamOptions, handlers: MessageStreamHandlers): (() => void) => {
      const label = labelOf(target) + queueTag(opts.deadLetter, opts.transfer, ' [DLQ]', ' [TDLQ]');
      const verb = opts.follow ? 'Live tail' : opts.metadataOnly ? 'Activity scan' : 'Load all';
      track('messages_streamed', {
        mode: opts.follow ? 'live' : opts.metadataOnly ? 'timeline' : 'load_all',
        subqueue: subqueueOf(opts.deadLetter, opts.transfer),
      });
      const requestId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      log({ level: 'info', source: 'broker', message: `${verb} started on ${label}` });
      return api.streamMessages(requestId, target, opts, {
        onBatch: handlers.onBatch,
        // Counts ride along with the stream and update the sidebar directly;
        // components never handle them.
        onCounts: updateNode,
        onEnd: (end) => {
          if (end.error) {
            report(end.failure ?? end.error, { source: 'broker', message: `${verb} failed on ${label}` });
          } else {
            log({ level: 'info', source: 'broker', message: `${verb} ${end.drained ? 'drained' : 'stopped'} on ${label}` });
          }
          handlers.onEnd(end);
        },
      });
    },
    [api, log, report, updateNode, labelOf],
  );

  /** Fresh counts after messages changed, and a reload of the entity's message lists. */
  const refreshCounts = useCallback(
    (target: EntityId): void => {
      void refreshEntity(target);
      setPurgeVersions((p) => ({ ...p, [target]: (p[target] ?? 0) + 1 }));
    },
    [refreshEntity],
  );

  const reloadMessages = useCallback((target: EntityId): void => {
    setPurgeVersions((p) => ({ ...p, [target]: (p[target] ?? 0) + 1 }));
  }, []);

  /** Where a receipt says it happened, and Show when the entity isn't on screen. */
  const receiptPlace = useCallback(
    (
      target: EntityId,
      deadLetter?: boolean,
    ): { environment?: ReceiptTab['environment']; connection?: string; actions: ReceiptAction[]; node?: EntityNode } => {
      const t = tab.current;
      const node = indexRef.current.get(target);
      const actions: ReceiptAction[] = [];
      if (t && node && !(t.shown && t.openId === target)) {
        actions.push({ label: 'Show', onClick: () => t.show(toEntityRef(node), deadLetter) });
      }
      return { environment: t?.environment, connection: t && !t.shown ? t.name : undefined, actions, node };
    },
    [tab],
  );

  /**
   * After a purge or a bulk action: the entities' lists reload and their counts are read
   * again; a receipt gets the counts it planned (read again after the waits of RECOUNT_MS when one
   * isn't what was expected), and the sidebar rows glow.
   */
  const settleCounts = useCallback(
    (targets: (EntityId | undefined)[], planned: PlannedCount[], handle: ReceiptHandle): void => {
      const ids = [...new Set([...targets, ...planned.map((p) => p.entity)].filter((t): t is EntityId => !!t))];
      for (const id of ids) setPurgeVersions((p) => ({ ...p, [id]: (p[id] ?? 0) + 1 }));
      const read = async (): Promise<(number | null)[]> => {
        const nodes = new Map(
          await Promise.all(ids.map(async (id) => [id, await refreshEntity(id, { quiet: true }).catch(() => undefined)] as const)),
        );
        return planned.map((p) => {
          const counts = nodes.get(p.entity)?.counts;
          return counts ? (counts[p.field] ?? 0) : null;
        });
      };
      void (async () => {
        let after = await read();
        for (const wait of RECOUNT_MS) {
          if (!after.some((v, i) => v !== null && v !== planned[i].expected)) break;
          await new Promise((resolve) => setTimeout(resolve, wait));
          const again = await read();
          after = again.map((v, i) => v ?? after[i]);
        }
        if (planned.length === 0) return;
        const known = after.some((v) => v !== null);
        handle.settle(known ? after : null, Date.now());
        if (known) setGlow((g) => ({ ids, seq: (g?.seq ?? 0) + 1 }));
      })();
    },
    [refreshEntity],
  );

  const purge = useCallback(
    async (target: EntityId, deadLetter: boolean, range?: DateRange, transfer?: boolean) => {
      const label = labelOf(target);
      const what = deadLetter ? (transfer ? 'transfer dead-letter' : 'dead-letter') : 'active';
      const filtered = hasDateRange(range);
      const rangeText = filtered ? ` ${describeDateRange(range, zone)}` : '';
      const displayLabel = `${label}${queueTag(deadLetter, transfer, ' (DLQ)', ' (TDLQ)')}${filtered ? ' · date range' : ''}`;
      claimOperation(`Purge of ${label}`);
      forgetPages(target);
      log({ level: 'info', source: 'broker', message: `Purging ${what} messages${rangeText} from ${label}…` });
      setPurgeState({ active: true, deleted: 0, label: displayLabel, verb: 'Purging' });
      track('purge', { subqueue: subqueueOf(deadLetter, transfer), filtered: filtered ? 1 : 0 });
      // The counts before, for the receipt: read again during the purge, the listed ones change.
      const startCounts = indexRef.current.get(target)?.counts;
      const field = subqueueField(deadLetter, transfer);
      const where = `${label} · ${SUBQUEUE_NAMES[field]}`;
      try {
        const result = await api.purge(target, deadLetter, range, deadLetter && transfer ? true : undefined);
        const n = result.deleted;
        const partialText = result.incomplete
          ? 'The locks on the messages before the range ran out. Run the purge again to continue.'
          : 'Sessions held by another receiver, a connection problem, or messages sent meanwhile. Run the purge again to continue.';
        if (result.incomplete) {
          log({
            level: 'warn',
            source: 'broker',
            message: `Purged ${n} ${what} message(s)${rangeText} from ${label}, but stopped before the end of the range`,
            detail:
              'Messages before the range are locked while the purge skips past them, and those locks ran out. Run the purge again to continue.',
          });
        } else if (result.leftover) {
          log({
            level: 'warn',
            source: 'broker',
            message: `Purged ${n} ${what} message(s) from ${label}, but some are still there`,
            detail:
              'The purge ended while messages could still be received: sessions held by another receiver, a connection problem, or new messages sent meanwhile. Run the purge again to continue.',
          });
        } else {
          log({
            level: 'success',
            source: 'broker',
            message: `Purged ${n} ${what} message(s)${rangeText} from ${label}${result.cancelled ? ' (cancelled)' : ''}`,
          });
        }
        // Its receipt (its dialog closed when it started), the count read again as witness.
        const partial = !!(result.incomplete || result.leftover);
        const place = receiptPlace(target, deadLetter);
        // Cancel pressed once everything was deleted: it ended all the same.
        const was = startCounts?.[field];
        const stopped = !partial && result.cancelled && !(was !== undefined && n >= was);
        const planned = purgeCounts(target, field, startCounts, n, !filtered && !stopped);
        const node = place.node;
        if ((stopped || partial) && node) {
          place.actions.unshift({ label: 'Purge again…', onClick: () => tab.current?.purge(toEntityRef(node), deadLetter, transfer) });
        }
        const handle = notify.receipt({
          key: `purge:${target}:${field}`,
          tone: partial ? 'partial' : stopped ? 'stopped' : 'done',
          done: n,
          title: partial
            ? (total) => `Purged ${messages(total)}, ${result.incomplete ? 'not the whole range' : 'some are still there'}`
            : stopped
              ? () => 'Purge stopped'
              : (total) => `Purged ${messages(total)}`,
          environment: place.environment,
          connection: place.connection,
          where,
          counts: shownCounts(planned),
          broker: tab.current?.brokerName ?? brokerName,
          note: partial
            ? partialText
            : stopped
              ? `${n.toLocaleString()} deleted before you stopped it.`
              : filtered
                ? `Only messages ${describeDateRange(range, zone)}.`
                : undefined,
          actions: place.actions,
        });
        settleCounts([target], planned, handle);
        return result;
      } catch (e) {
        const error = report(e, { source: 'broker', message: `Purge failed on ${label}`, surface: 'toast' });
        // Some may be gone already: the count read again says what is left.
        const place = receiptPlace(target, deadLetter);
        const node = place.node;
        if (node) {
          place.actions.unshift({ label: 'Purge again…', onClick: () => tab.current?.purge(toEntityRef(node), deadLetter, transfer) });
        }
        const planned = purgeCounts(target, field, startCounts, 0, false);
        const handle = notify.receipt({
          key: `purge:${target}:${field}`,
          tone: 'error',
          done: 0,
          title: () => `Couldn’t purge ${label}`,
          error,
          environment: place.environment,
          connection: place.connection,
          where,
          counts: shownCounts(planned),
          broker: tab.current?.brokerName ?? brokerName,
          actions: place.actions,
        });
        settleCounts([target], planned, handle);
        throw error;
      } finally {
        operationRef.current = false;
        setPurgeState(IDLE_PURGE);
      }
    },
    [api, log, report, notify, claimOperation, forgetPages, labelOf, receiptPlace, settleCounts, brokerName, tab, zone],
  );

  const cancelPurge = useCallback(() => {
    api.cancelPurge();
  }, [api]);

  const sendMessage = useCallback(
    async (req: SendMessageRequest, stats?: TelemetryProps) => {
      const label = labelOf(req.destination);
      try {
        await api.sendMessage(req);
        track('message_sent', stats);
        log({ level: 'success', source: 'broker', message: `Sent message to "${label}"` });
      } catch (e) {
        throw report(e, { source: 'broker', message: `Failed to send to "${label}"` });
      }
    },
    [api, log, report, labelOf],
  );

  /**
   * Runs `fn` with a success/failure log line; rethrows so dialogs can show the
   * error. `toast`: the action has no dialog, a toast says it failed.
   */
  const logged = useCallback(
    async <T,>(fn: () => Promise<T>, ok: (r: T) => string, fail: string, toast?: string): Promise<T> => {
      try {
        const r = await fn();
        log({ level: 'success', source: 'broker', message: ok(r) });
        return r;
      } catch (e) {
        throw report(e, { source: 'broker', message: fail, toast: toast ? { title: toast } : undefined });
      }
    },
    [log, report],
  );

  const scheduleMessage = useCallback(
    async (req: SendMessageRequest, at: string, stats?: TelemetryProps) => {
      const label = labelOf(req.destination);
      try {
        const sequenceNumber = await api.scheduleMessage(req, at);
        track('message_sent', { ...stats, scheduled: 1 });
        log({ level: 'success', source: 'broker', message: `Scheduled a message on "${label}" for ${at} (#${sequenceNumber})` });
        return sequenceNumber;
      } catch (e) {
        throw report(e, { source: 'broker', message: `Failed to schedule a message on "${label}"` });
      }
    },
    [api, log, report, labelOf],
  );

  /** Resolves even when the send stops partway: `sent` tells how many went out. */
  const sendMessages = useCallback(
    async (
      destination: EntityId,
      messages: Omit<SendMessageRequest, 'destination'>[],
      stats?: TelemetryProps,
    ): Promise<SendMessagesResult> => {
      const label = labelOf(destination);
      try {
        const result = await api.sendMessages(destination, messages);
        if (result.sent > 0) track('messages_sent', { ...stats, count: result.sent });
        if (result.error) {
          log({
            level: 'error',
            source: 'broker',
            message: `Sent ${result.sent} of ${messages.length} message(s) to "${label}", then failed`,
            detail: result.error,
          });
        } else {
          log({ level: 'success', source: 'broker', message: `Sent ${result.sent} message(s) to "${label}"` });
        }
        return result;
      } catch (e) {
        throw report(e, { source: 'broker', message: `Failed to send messages to "${label}"` });
      }
    },
    [api, log, report, labelOf],
  );

  const messageAction = useCallback(
    async (req: MessageActionRequest, opts?: MessageActionOptions): Promise<MessageActionResult> => {
      const entity = labelOf(req.target);
      const label = `${req.items.length} message(s) on ${entity}${queueTag(req.deadLetter, req.transfer, ' (DLQ)', ' (TDLQ)')}`;
      const verbs = ACTION_VERBS[req.action];
      claimOperation(`${verbs.running} ${label}`);
      forgetPages(req.target);
      setPurgeState({ active: true, deleted: 0, label, verb: verbs.running });
      track('message_action', {
        action: req.action,
        subqueue: subqueueOf(req.deadLetter, req.transfer),
        count: req.items.length,
      });
      // The counts before, for the receipt: read again during the action, the listed ones change.
      const startCounts = indexRef.current.get(req.target)?.counts;
      const destCounts = req.destination ? indexRef.current.get(req.destination)?.counts : undefined;
      const action = req.action;
      const field = subqueueField(req.deadLetter, req.transfer);
      const destLabel = req.destination ? labelOf(req.destination) : undefined;
      const role = req.deadLetter ? undefined : indexRef.current.get(req.target)?.role;
      const plan = (done: number): PlannedCount[] =>
        actionCounts({
          action,
          target: req.target,
          field,
          before: startCounts,
          destination: req.destination ? { id: req.destination, label: destLabel ?? '', before: destCounts } : undefined,
          done,
          role,
        });
      const key = `${action}:${req.target}:${field}:${req.destination ?? ''}`;
      try {
        const result = await api.messageAction(req);
        log({
          level: result.incomplete || result.done < result.requested ? 'warn' : 'success',
          source: 'broker',
          message: `${verbs.past} ${result.done} of ${result.requested} message(s) on ${entity}${result.cancelled ? ' (cancelled)' : ''}`,
          detail: result.incomplete
            ? 'Stopped before reaching every message: the locks on the messages ahead ran out. Run it again to continue.'
            : result.done < result.requested
              ? 'Some messages were no longer there (already received by another consumer, expired, or moved).'
              : undefined,
        });
        // The caller says how it went (the Composer, the message editor).
        if (opts?.receipt === false) {
          if (opts.refresh !== false) refreshCounts(req.target);
          return result;
        }
        // Its receipt (its dialog closed when it started), the counts read again as witness.
        const partial = !result.cancelled && (!!result.incomplete || result.done < result.requested);
        const stopped = !partial && result.cancelled && result.done < result.requested;
        const place = receiptPlace(req.target, req.deadLetter && action !== 'resubmit');
        const planned = plan(result.done);
        const handle = notify.receipt({
          key,
          tone: partial ? 'partial' : stopped ? 'stopped' : 'done',
          done: result.done,
          title: partial
            ? () => actionTitle(action, result.done, destLabel, result.requested)
            : stopped
              ? () => STOPPED_TITLES[action]
              : (total) => actionTitle(action, total, destLabel),
          environment: place.environment,
          connection: place.connection,
          where: actionWhere(entity, field, action, destLabel, role),
          counts: shownCounts(planned),
          broker: tab.current?.brokerName ?? brokerName,
          note: partial
            ? result.incomplete
              ? 'The locks on the messages ahead ran out before every message was reached. Run it again to continue.'
              : 'Some messages were no longer there: already received by another consumer, expired, or moved.'
            : stopped
              ? `${result.done.toLocaleString()} of ${result.requested.toLocaleString()} done before you stopped it.`
              : undefined,
          ids: opts?.ids && opts.ids.length > 0 && opts.ids.length <= 3 && req.items.length <= 3 ? opts.ids : undefined,
          actions: place.actions,
        });
        settleCounts([req.target, req.destination], planned, handle);
        return result;
      } catch (e) {
        const title = `${verbs.running} failed on ${entity}`;
        if (opts?.receipt === false) throw report(e, { source: 'broker', message: title, toast: { title } });
        const error = report(e, { source: 'broker', message: title, surface: 'toast' });
        // Some may be done already: the counts read again say where things stand.
        const place = receiptPlace(req.target, req.deadLetter && action !== 'resubmit');
        const planned = plan(0);
        const handle = notify.receipt({
          key,
          tone: 'error',
          done: 0,
          title: () => title,
          error,
          environment: place.environment,
          connection: place.connection,
          where: actionWhere(entity, field, action, destLabel, role),
          counts: shownCounts(planned),
          broker: tab.current?.brokerName ?? brokerName,
          actions: place.actions,
        });
        settleCounts([req.target, req.destination], planned, handle);
        throw error;
      } finally {
        operationRef.current = false;
        setPurgeState(IDLE_PURGE);
      }
    },
    [api, log, report, notify, claimOperation, forgetPages, refreshCounts, labelOf, receiptPlace, settleCounts, brokerName, tab],
  );

  const sentReceipt = useCallback(
    (input: SentReceiptInput): void => {
      const { source, destination, sent, removed } = input;
      const field = subqueueField(input.deadLetter, input.transfer);
      const destLabel = destination ? labelOf(destination) : (input.elsewhere ?? 'another connection');
      const planned = sendCounts({
        source,
        field,
        sourceBefore: indexRef.current.get(source)?.counts,
        destination: destination ? { id: destination, label: destLabel, before: indexRef.current.get(destination)?.counts } : undefined,
        sent,
        removed,
      });
      // Show goes where the messages went.
      const place = destination ? receiptPlace(destination) : receiptPlace(source, input.deadLetter);
      const handle = notify.receipt({
        key: `sent:${source}:${field}:${destination ?? input.elsewhere ?? ''}:${removed ? 'moved' : 'copied'}`,
        tone: 'done',
        done: sent,
        title: (total) => sendTitle(total, field, removed, destLabel),
        environment: place.environment,
        connection: place.connection,
        // Back to the same entity: only the part, if it changed ("orders · Dead-letter → Active").
        where:
          destination === source
            ? `${labelOf(source)} · ${SUBQUEUE_NAMES[field]}${field === 'active' ? '' : ` → ${SUBQUEUE_NAMES.active}`}`
            : `${labelOf(source)} · ${SUBQUEUE_NAMES[field]} → ${destLabel}`,
        counts: shownCounts(planned),
        broker: tab.current?.brokerName ?? brokerName,
        note: removed ? undefined : 'The originals stay where they were.',
        actions: place.actions,
      });
      settleCounts([source, destination ?? undefined], planned, handle);
    },
    [labelOf, receiptPlace, notify, brokerName, settleCounts, tab],
  );

  const resolveEntity = useCallback(
    (kind: EntityKind, name: string) => api.resolveEntity(kind, name),
    [api],
  );

  const getEntityConfig = useCallback((id: EntityId) => api.getEntityConfig(id), [api]);

  const getEntityProperties = useCallback((id: EntityId) => api.getEntityProperties(id), [api]);

  const saveEntity = useCallback(
    async (config: EntityConfig, existing?: EntityRef): Promise<EntityNode | null> => {
      const isNew = !existing;
      const label = config.kind === 'subscription' ? `${config.topicName ?? ''}/${config.name}` : config.name;
      const gen = connGenRef.current;
      const created = await logged(
        async () => {
          const node = isNew
            ? await api.createEntity(config)
            : (await api.updateEntity(config), null);
          track('entity_saved', { kind: config.kind, mode: isNew ? 'create' : 'update' });
          return node;
        },
        () => `${isNew ? 'Created' : 'Updated'} ${config.kind} "${label}"`,
        `Failed to ${isNew ? 'create' : 'update'} ${config.kind} "${label}"`,
      );
      if (gen !== connGenRef.current) return null;
      if (existing) {
        setPropertiesVersion((v) => v + 1);
        if (existing.parent) void loadChildren(existing.parent.id);
        else void refreshEntity(existing.id);
      } else if (created) {
        if (created.parent) {
          void loadChildren(created.parent.id);
        } else if (!sections.some((s) => s.kind === created.kind)) {
          // Listed under another kind (an Artemis queue goes under its address): list again.
          void loadEntities();
        } else {
          // A listing still streaming in may deliver the new entity too: add it once.
          setRoots((prev) => ({
            ...prev,
            [created.kind]: [...(prev[created.kind] ?? []).filter((n) => n.id !== created.id), created].sort(byName),
          }));
        }
      }
      return created;
    },
    [api, logged, loadChildren, refreshEntity, sections, loadEntities],
  );

  const changePinnedQueues = useCallback(
    async (change: { add?: string; remove?: EntityId }, savedId?: string): Promise<void> => {
      const gen = connGenRef.current;
      const nodes = await api.changePinnedQueues(change, savedId);
      if (gen !== connGenRef.current) return;
      setRoots((prev) => ({ ...prev, queue: nodes }));
    },
    [api],
  );

  const deleteEntity = useCallback(
    async (ref: EntityRef): Promise<void> => {
      await logged(
        () => api.deleteEntity(ref.id).then(() => track('entity_deleted', { kind: ref.kind })),
        () => `Deleted ${ref.kind} "${entityLabel(ref)}"`,
        `Failed to delete ${ref.kind} "${entityLabel(ref)}"`,
      );
      if (ref.parent) {
        const parentId = ref.parent.id;
        setChildren((prev) =>
          prev[parentId] ? { ...prev, [parentId]: prev[parentId].filter((n) => n.id !== ref.id) } : prev,
        );
      } else {
        setRoots((prev) => {
          const next: typeof prev = {};
          for (const [k, list] of Object.entries(prev)) next[k] = list.filter((n) => n.id !== ref.id);
          return next;
        });
      }
      if (ref.childKind) {
        setChildren((prev) => {
          if (!(ref.id in prev)) return prev;
          const next = { ...prev };
          delete next[ref.id];
          return next;
        });
      }
    },
    [api, logged],
  );

  const listRules = useCallback((subscription: EntityId) => api.listRules(subscription), [api]);
  const topicRoutes = useCallback(
    async (topic: EntityId) => {
      const subscriptions = await api.listChildren(topic);
      return Promise.all(subscriptions.map(async (s) => ({ id: s.id, name: s.name, rules: await api.listRules(s.id) })));
    },
    [api],
  );

  const createRule = useCallback(
    (subscription: EntityId, rule: RuleInfo) =>
      logged(
        () =>
          api
            .createRule(subscription, rule)
            .then(() => track('rule_created', { filter: rule.filter.type, action: rule.action ? 1 : 0 })),
        () => `Created rule "${rule.name}" on ${labelOf(subscription)}`,
        `Failed to create rule "${rule.name}" on ${labelOf(subscription)}`,
      ),
    [api, logged, labelOf],
  );

  const updateRule = useCallback(
    (subscription: EntityId, rule: RuleInfo) =>
      logged(
        () =>
          api
            .updateRule(subscription, rule)
            .then(() => track('rule_updated', { filter: rule.filter.type, action: rule.action ? 1 : 0 })),
        () => `Updated rule "${rule.name}" on ${labelOf(subscription)}`,
        `Failed to update rule "${rule.name}" on ${labelOf(subscription)}`,
      ),
    [api, logged, labelOf],
  );

  const deleteRule = useCallback(
    (subscription: EntityId, ruleName: string) =>
      logged(
        () => api.deleteRule(subscription, ruleName).then(() => track('rule_deleted')),
        () => `Deleted rule "${ruleName}" from ${labelOf(subscription)}`,
        `Failed to delete rule "${ruleName}" from ${labelOf(subscription)}`,
      ),
    [api, logged, labelOf],
  );

  const listBindings = useCallback((entity: EntityId) => api.listBindings(entity), [api]);
  const getRates = useCallback((entity: EntityId, periodSeconds: number) => api.getRates(entity, periodSeconds), [api]);

  const bindingLabel = (b: Omit<BindingInfo, 'key'>): string =>
    `${b.source} → ${b.destination}${b.routingKey ? ` (${b.routingKey})` : ''}`;

  const createBinding = useCallback(
    (binding: Omit<BindingInfo, 'key'>) =>
      logged(
        () => api.createBinding(binding).then(() => track('binding_created')),
        () => `Created binding ${bindingLabel(binding)}`,
        `Failed to create binding ${bindingLabel(binding)}`,
      ),
    [api, logged],
  );

  const deleteBinding = useCallback(
    (binding: BindingInfo) =>
      logged(
        () => api.deleteBinding(binding).then(() => track('binding_deleted')),
        () => `Deleted binding ${bindingLabel(binding)}`,
        `Failed to delete binding ${bindingLabel(binding)}`,
      ),
    [api, logged],
  );

  const exportNamespace = useCallback(
    () =>
      logged(
        async () => {
          const data = await api.exportNamespace();
          track('namespace_exported', 'topics' in data ? { queues: data.queues.length, topics: data.topics.length } : { queues: data.queues.length });
          return data;
        },
        (d) =>
          'topics' in d
            ? `Exported ${d.queues.length} queue(s) and ${d.topics.length} topic(s)`
            : `Exported ${d.queues.length} queue(s), ${d.exchanges.length} exchange(s) and ${d.bindings.length} binding(s)`,
        'Namespace export failed',
        'Couldn’t export the namespace configuration',
      ),
    [api, logged],
  );

  const importNamespace = useCallback(
    async (data: ConfigExport): Promise<ImportReport> => {
      const report = await logged(
        async () => {
          const report = await api.importNamespace(data);
          track('namespace_imported', {
            created: report.created.length,
            failed: report.failed.length,
          });
          return report;
        },
        (r) => `Import: ${r.created.length} created, ${r.skipped.length} already present, ${r.failed.length} failed`,
        'Namespace import failed',
      );
      for (const f of report.failed) {
        log({ level: 'error', source: 'broker', message: `Import failed for ${f.name}`, detail: f.error });
      }
      if (report.created.length > 0) void refresh();
      return report;
    },
    [api, logged, log, refresh],
  );

  return {
    sections,
    roots,
    loadingRoots,
    children,
    loadingChildren,
    childErrors,
    sectionErrors,
    countsUpdatedAt,
    propertiesVersion,
    loadChildren,
    listChildrenEarly: setChildrenEarly,
    refreshEntity,
    peekMessages,
    warmEntity,
    pageCache,
    streamMessages,
    sendMessage,
    scheduleMessage,
    purge,
    cancelPurge,
    purgeState,
    purgeVersions,
    glow,
    sentReceipt,
    refresh,
    sendMessages,
    refreshCounts,
    reloadMessages,
    messageAction,
    resolveEntity,
    getEntityConfig,
    getEntityProperties,
    saveEntity,
    deleteEntity,
    changePinnedQueues,
    listRules,
    topicRoutes,
    createRule,
    updateRule,
    deleteRule,
    listBindings,
    getRates,
    createBinding,
    deleteBinding,
    exportNamespace,
    importNamespace,
  };
}
