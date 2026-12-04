// The SQL explorer's calls, bound to its connection tab (session id filled in), and what the
// tab's parts share: the server, the databases' objects read once, the tables' details, and the
// active operations shown in the status bar with Stop.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SqlEdit, SqlObject, SqlObjectKind, SqlServerInfo, SqlSessionApi, SqlTableDetails } from '../../../shared/types';
import { electronAPI } from '../../electronApi';
import type { StatusOperation } from '../StatusBar';
import { orderTablesByRelations } from './sqlTreeOrder';

export function bindSqlApi(sessionId: string): SqlSessionApi {
  const api = electronAPI as unknown as Record<string, unknown>;
  return new Proxy({} as SqlSessionApi, {
    get: (_t, key) => {
      const fn = typeof key === 'string' ? api[key] : undefined;
      if (typeof fn !== 'function') return undefined;
      return (...args: unknown[]) => (fn as (...a: unknown[]) => unknown)(sessionId, ...args);
    },
  });
}

/** True when a SQL call was cancelled by the user via Stop. */
export function isSqlCancelled(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; causes?: { name?: unknown }[] };
  return e.name === 'SqlCancelledError' || !!e.causes?.some((c) => c.name === 'SqlCancelledError');
}

export class SqlClientCancelledError extends Error {
  constructor() {
    super('Stopped.');
    this.name = 'SqlCancelledError';
  }
}

export interface SqlOpMeta {
  id?: string;
  verb: string;
  label: string;
  detail?: string;
  /** Resolve/reject immediately on Stop for operations without server-side cancellation. */
  abortImmediately?: boolean;
  /** Optional caller AbortSignal to cancel the operation (e.g. search superseded). */
  signal?: AbortSignal;
  onCancel?: () => void;
}

export interface SqlOpHandle {
  id: string;
  update: (patch: Partial<{ verb: string; label: string; detail?: string }>) => void;
  done: () => void;
}

interface ActiveOp {
  id: string;
  verb: string;
  label: string;
  detail?: string;
  cancelling: boolean;
  cancel: () => void;
}

function nextOpId(): string {
  return `op${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function bindOpApi(api: SqlSessionApi, opId: string): SqlSessionApi {
  return new Proxy(api, {
    get: (target, key) => {
      if (typeof key === 'string' && key.startsWith('sql') && key !== 'sqlCancel' && key !== 'sqlOp') {
        return (...args: unknown[]) => target.sqlOp(opId, key, args);
      }
      return Reflect.get(target, key);
    },
  });
}

/** What the status bar says of the running operations: the last one started, and how many more. */
function topOperation(ops: readonly ActiveOp[]): StatusOperation | null {
  if (ops.length === 0) return null;
  const top = ops[ops.length - 1];
  const extra = ops.length > 1 ? `+${ops.length - 1}` : undefined;
  const detail = top.detail && extra ? `${top.detail} (${extra})` : top.detail ?? extra;
  return {
    verb: top.verb,
    label: top.label,
    ...(detail ? { detail } : {}),
    cancelling: top.cancelling,
    cancel: top.cancel,
  };
}

/** An operation shorter than this never shows in the status bar: a flash of text that costs the window two renders. */
export const OPERATION_SHOW_DELAY_MS = 150;

/**
 * Tracks running SQL operations in the tab so the bottom-right status bar can show and stop them.
 * The list lives outside React state: an operation starting or ending hands the status to
 * `onOperation` and renders nothing in the tab itself (its tree, console, Model…).
 */
export function useSqlOperations(api: SqlSessionApi, onOperation?: (operation: StatusOperation | null) => void) {
  const ops = useRef<ActiveOp[]>([]);
  const report = useRef(onOperation);
  const shown = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => {
    report.current = onOperation;
  }, [onOperation]);

  const publish = useCallback(() => {
    if (!alive.current) return;
    const top = topOperation(ops.current);
    if (!top) {
      window.clearTimeout(timer.current);
      timer.current = undefined;
      if (shown.current) {
        shown.current = false;
        report.current?.(null);
      }
      return;
    }
    if (shown.current) {
      report.current?.(top);
      return;
    }
    if (timer.current !== undefined) return;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      const now = topOperation(ops.current);
      if (!now || !alive.current) return;
      shown.current = true;
      report.current?.(now);
    }, OPERATION_SHOW_DELAY_MS);
  }, []);

  // The tab going away (or React's development double effects) leaves nothing shown.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
      timer.current = undefined;
      ops.current = [];
      if (shown.current) {
        shown.current = false;
        report.current?.(null);
      }
    };
  }, []);

  const removeOp = useCallback(
    (id: string) => {
      if (!ops.current.some((x) => x.id === id)) return;
      ops.current = ops.current.filter((x) => x.id !== id);
      publish();
    },
    [publish],
  );

  const updateOp = useCallback(
    (id: string, patch: Partial<Pick<ActiveOp, 'verb' | 'label' | 'detail' | 'cancelling'>>) => {
      ops.current = ops.current.map((x) => (x.id === id ? { ...x, ...patch } : x));
      publish();
    },
    [publish],
  );

  const trackOp = useCallback(
    (meta: { id?: string; verb: string; label: string; detail?: string; cancel: () => void }): SqlOpHandle => {
      const id = meta.id ?? nextOpId();
      const entry: ActiveOp = {
        id,
        verb: meta.verb,
        label: meta.label,
        ...(meta.detail ? { detail: meta.detail } : {}),
        cancelling: false,
        cancel: () => {
          updateOp(id, { cancelling: true });
          meta.cancel();
        },
      };
      ops.current = [...ops.current.filter((x) => x.id !== id), entry];
      publish();
      return {
        id,
        update: (patch) => updateOp(id, patch),
        done: () => removeOp(id),
      };
    },
    [publish, removeOp, updateOp],
  );

  const runOp = useCallback(
    async <T,>(meta: SqlOpMeta, fn: (opApi: SqlSessionApi, signal: AbortSignal) => Promise<T>): Promise<T> => {
      const id = meta.id ?? nextOpId();
      const controller = new AbortController();
      const opApi = bindOpApi(api, id);
      const cancelOp = () => {
        if (controller.signal.aborted) return;
        controller.abort();
        meta.onCancel?.();
        void api.sqlCancel(id).catch(() => undefined);
      };
      if (meta.signal) {
        if (meta.signal.aborted) cancelOp();
        else meta.signal.addEventListener('abort', cancelOp, { once: true });
      }
      const handle = trackOp({
        id,
        verb: meta.verb,
        label: meta.label,
        detail: meta.detail,
        cancel: cancelOp,
      });
      try {
        if (meta.abortImmediately) {
          return await new Promise<T>((resolve, reject) => {
            const onAbort = () => reject(new SqlClientCancelledError());
            if (controller.signal.aborted) {
              onAbort();
              return;
            }
            controller.signal.addEventListener('abort', onAbort, { once: true });
            fn(opApi, controller.signal).then(
              (v) => {
                controller.signal.removeEventListener('abort', onAbort);
                resolve(v);
              },
              (err) => {
                controller.signal.removeEventListener('abort', onAbort);
                reject(err);
              },
            );
          });
        }
        return await fn(opApi, controller.signal);
      } finally {
        meta.signal?.removeEventListener('abort', cancelOp);
        handle.done();
      }
    },
    [api, trackOp],
  );

  return { runOp, trackOp };
}

/** What the tab shows in its main area. */
export interface SqlActivityFocus {
  database: string;
  id?: number;
}

export type SqlSelection =
  | { kind: 'overview' }
  | { kind: 'object'; database: string; schema: string; name: string; objectKind: SqlObjectKind }
  | { kind: 'console' }
  | { kind: 'search' }
  /** The journal of an environment with rules for database changes (17A). */
  | { kind: 'journal' }
  /** The Model: the schema on a plan, its migration ticket (lot 4, 12A). */
  | { kind: 'model' }
  /** The server's activity and its health check (lot 5, 7A). */
  | { kind: 'activity'; focus?: SqlActivityFocus }
  | { kind: 'health' }
  /** The schema's metro map and its trip finder (lot 6, 8A). */
  | { kind: 'map' };

export const sameObject = (a: SqlSelection, b: { database: string; schema: string; name: string }): boolean =>
  a.kind === 'object' && a.database === b.database && a.schema === b.schema && a.name === b.name;

/** A database's objects, as the tree lists them: read when the database opens. */
export type ObjectsState =
  | { state: 'reading' }
  | { state: 'read'; objects: SqlObject[]; orderedTables: SqlObject[] }
  | { state: 'failed'; error: unknown };

/** Every database's objects as read so far; a new record at each change. */
export type ObjectLists = Readonly<Record<string, ObjectsState>>;

/** The lists live in a store of their own: only what draws them (the tree, the search) follows their changes. */
export interface ObjectsStore {
  get: () => ObjectLists;
  subscribe: (listener: () => void) => () => void;
}

function createObjectsStore(): ObjectsStore & { update: (fn: (lists: ObjectLists) => ObjectLists) => void } {
  let lists: ObjectLists = {};
  const listeners = new Set<() => void>();
  return {
    get: () => lists,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    update: (fn) => {
      const next = fn(lists);
      if (next === lists) return;
      lists = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

export interface SqlTab {
  api: SqlSessionApi;
  server: SqlServerInfo | null;
  openActivity: (focus: SqlActivityFocus) => void;
  /** The tables' details, read once per tab (Refresh reads them again). */
  table: (database: string, schema: string, name: string) => Promise<SqlTableDetails>;
  /** A database's objects as they are now. A stable function that doesn't follow changes: `useSqlObjects` does. */
  objects: (database: string) => ObjectsState | undefined;
  objectsStore: ObjectsStore;
  ensureObjects: (database: string, again?: boolean) => Promise<void>;
  /** The tickets waiting, by table (database, schema, name): kept while another object is open. */
  tickets: Map<string, SqlEdit[]>;
  /** Runs an async SQL operation shown in the bottom-right status bar with Stop. */
  runOp: <T>(meta: SqlOpMeta, fn: (opApi: SqlSessionApi, signal: AbortSignal) => Promise<T>) => Promise<T>;
  /** Registers an operation whose cancellation is managed externally (e.g. SqlConsole's sqlRun). */
  trackOp: (meta: { id?: string; verb: string; label: string; detail?: string; cancel: () => void }) => SqlOpHandle;
}

export const SqlTabContext = createContext<SqlTab | null>(null);

export function useSqlTab(): SqlTab {
  const tab = useContext(SqlTabContext);
  if (!tab) throw new Error('Not in a SQL tab');
  return tab;
}

/** The databases' objects, following their changes: for what draws them (the tree, the search). */
export function useSqlObjects(): ObjectLists {
  const { objectsStore } = useSqlTab();
  return useSyncExternalStore(objectsStore.subscribe, objectsStore.get);
}

/** The tab's caches of objects and table details. */
export function useSqlCaches(runOp: SqlTab['runOp']): Pick<SqlTab, 'table' | 'objects' | 'objectsStore' | 'ensureObjects' | 'tickets'> & { reset: () => void } {
  // One Map for the tab's life, changed in place (never a reason to render).
  const [tickets] = useState(() => new Map<string, SqlEdit[]>());
  // The objects are a store of their own: reading a database's list renders its readers, not the tab.
  const [store] = useState(createObjectsStore);
  const setObjects = store.update;
  const reading = useRef(new Map<string, Promise<void>>());
  const tables = useRef(new Map<string, Promise<SqlTableDetails>>());

  const ensureObjects = useCallback(
    (database: string, again = false): Promise<void> => {
      const inflight = reading.current.get(database);
      if (inflight) return inflight;
      const current = store.get()[database];
      if (current && !again && current.state !== 'failed') return Promise.resolve();
      setObjects((p) => ({ ...p, [database]: { state: 'reading' } }));
      const promise = runOp({ verb: 'Listing objects', label: database }, (opApi) => opApi.sqlObjects(database))
        .then(
          (list) => {
            const orderedTables = orderTablesByRelations(list.filter((o) => o.kind === 'table'));
            setObjects((p) => ({ ...p, [database]: { state: 'read', objects: list, orderedTables } }));
          },
          (error: unknown) => setObjects((p) => ({ ...p, [database]: { state: 'failed', error } })),
        )
        .finally(() => reading.current.delete(database));
      reading.current.set(database, promise);
      return promise;
    },
    [runOp, setObjects, store],
  );

  const table = useCallback(
    (database: string, schema: string, name: string) => {
      const key = [database, schema, name].join('\u0000');
      let p = tables.current.get(key);
      if (!p) {
        p = runOp({ verb: 'Reading table', label: `${schema}.${name}` }, (opApi) => opApi.sqlTable(database, schema, name));
        tables.current.set(key, p);
        p.catch(() => tables.current.delete(key));
      }
      return p;
    },
    [runOp],
  );

  const reset = useCallback(() => {
    tables.current.clear();
    setObjects((p) => (Object.keys(p).length === 0 ? p : {}));
  }, [setObjects]);

  // Stable for the tab's life: the tab's context (SqlWorkspace) doesn't change as the lists are read.
  const objects = useCallback((db: string) => store.get()[db], [store]);
  return useMemo(
    () => ({ objects, objectsStore: store, ensureObjects, table, reset, tickets }),
    [objects, store, ensureObjects, table, reset, tickets],
  );
}

/** "1.2 M", "12,345": a count for the tree and the table's head. */
export function shortCount(n: number | undefined): string {
  if (n === undefined) return '';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)} M`;
  if (n >= 100_000) return `${Math.round(n / 1000)} k`;
  return n.toLocaleString('en-US');
}

/** "1.9 GB", "640 KB". */
export function shortSize(kb: number | undefined): string {
  if (kb === undefined) return '';
  if (kb >= 1024 * 1024) return `${(kb / 1024 / 1024).toFixed(1)} GB`;
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`;
  return `${kb} KB`;
}
