// A GraphQL tab's subscriptions (decision 12A, lot ③), kept while the tab is open: each one's
// state, timeline and events (every one until the tab closes, up to 10,000; the oldest go), Pause
// (they wait, counted), Stop after N. Main pushes the news (gql:event); this store keeps them out
// of React state, read with useSyncExternalStore, so 10,000 events don't copy at each batch.
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { GraphqlEvent, GraphqlLivePlan, GraphqlLiveMark, GraphqlLiveProtocol, GraphqlLiveState, GraphqlLiveUpdate } from '../../../shared/types';
import { LIVE_KEEP, type LiveEventRow } from '../../../shared/gqlLive';
import { electronAPI } from '../../electronApi';
import type { GraphqlApi } from './useGraphql';

export interface LiveSub {
  liveId: string;
  /** The operation's name, else its root field. */
  name: string;
  query: string;
  variables: string;
  operationName?: string;
  startedAt: number;
  endedAt?: number;
  state: GraphqlLiveState;
  protocol?: GraphqlLiveProtocol;
  plan?: GraphqlLivePlan;
  marks: GraphqlLiveMark[];
  /** Oldest first. */
  events: LiveEventRow[];
  /** Received while paused: shown on Resume. */
  waiting: LiveEventRow[];
  /** Every event received, kept or not. */
  count: number;
  /** Gaps of a reconnection: after which event, and how long. */
  gaps: { afterSeq: number; at: number; ms: number }[];
  paused: boolean;
  stopAfter: number | null;
  close?: GraphqlLiveUpdate['close'];
  error?: string;
  renewsAt?: number;
  /** Bumped at each change: what memoized rows compare. */
  version: number;
}

const ENDED: readonly GraphqlLiveState[] = ['completed', 'closed', 'stopped', 'failed'];
export const isEnded = (s: LiveSub): boolean => ENDED.includes(s.state);

export class LiveStore {
  private subs: LiveSub[] = [];
  private version = 0;
  private readonly listeners = new Set<() => void>();
  private seq = 0;

  constructor(private readonly api: GraphqlApi) {}

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getVersion = (): number => this.version;

  list(): readonly LiveSub[] {
    return this.subs;
  }

  get(id: string): LiveSub | undefined {
    return this.subs.find((s) => s.liveId === id);
  }

  private changed(sub?: LiveSub): void {
    if (sub) sub.version++;
    this.version++;
    for (const l of this.listeners) l();
  }

  async start(req: { query: string; variables: string; operationName?: string; name: string }): Promise<string> {
    const liveId = crypto.randomUUID();
    const sub: LiveSub = { liveId, name: req.name, query: req.query, variables: req.variables, ...(req.operationName ? { operationName: req.operationName } : {}), startedAt: Date.now(), state: 'connecting', marks: [], events: [], waiting: [], count: 0, gaps: [], paused: false, stopAfter: 500, version: 0 };
    this.subs = [sub, ...this.subs];
    this.changed(sub);
    try {
      const plan = await this.api.gqlLiveStart({ liveId, query: req.query, ...(req.variables.trim() ? { variables: req.variables } : {}), ...(req.operationName ? { operationName: req.operationName } : {}) });
      sub.plan = plan;
      this.changed(sub);
    } catch (err) {
      sub.state = 'failed';
      sub.error = (err as Error).message;
      sub.endedAt = Date.now();
      this.changed(sub);
      throw err;
    }
    return liveId;
  }

  /** The same subscription again (a new token, Start again): a new one, the old kept in Ended. */
  restart(id: string): Promise<string> | null {
    const s = this.get(id);
    if (!s) return null;
    return this.start({ query: s.query, variables: s.variables, ...(s.operationName ? { operationName: s.operationName } : {}), name: s.name });
  }

  stop(id: string): void {
    void this.api.gqlLiveStop(id).catch(() => undefined);
  }

  remove(id: string): void {
    const s = this.get(id);
    if (s && !isEnded(s)) this.stop(id);
    this.subs = this.subs.filter((x) => x.liveId !== id);
    this.changed();
  }

  clearEnded(): void {
    this.subs = this.subs.filter((s) => !isEnded(s));
    this.changed();
  }

  setPaused(id: string, paused: boolean): void {
    const s = this.get(id);
    if (!s) return;
    s.paused = paused;
    if (!paused && s.waiting.length) {
      s.events = [...s.events, ...s.waiting].slice(-LIVE_KEEP);
      s.waiting = [];
    }
    this.changed(s);
  }

  setStopAfter(id: string, n: number | null): void {
    const s = this.get(id);
    if (!s) return;
    s.stopAfter = n && n > 0 ? Math.min(n, 1_000_000) : null;
    this.changed(s);
    if (s.stopAfter && s.count >= s.stopAfter && !isEnded(s)) this.stop(id);
  }

  apply(u: GraphqlLiveUpdate): void {
    const s = this.get(u.liveId);
    if (!s) return;
    if (u.events?.length) {
      const rows = u.events.map((e) => ({ seq: ++this.seq, at: e.at, text: e.text, bytes: e.bytes, errors: e.errors }));
      s.count += rows.length;
      if (s.paused) s.waiting = [...s.waiting, ...rows].slice(-LIVE_KEEP);
      else s.events = s.events.length + rows.length > LIVE_KEEP ? [...s.events, ...rows].slice(-LIVE_KEEP) : [...s.events, ...rows];
      if (s.stopAfter && s.count >= s.stopAfter && !isEnded(s)) {
        s.marks = [...s.marks, { at: Date.now(), label: `Stopped after ${s.stopAfter.toLocaleString()} events`, tone: 'info' }];
        this.stop(s.liveId);
      }
    }
    if (u.mark) s.marks = [...s.marks, u.mark].slice(-200);
    if (u.protocol) s.protocol = u.protocol;
    if (u.renewsAt) s.renewsAt = u.renewsAt;
    if (u.gapMs !== undefined) s.gaps = [...s.gaps, { afterSeq: this.seq, at: Date.now(), ms: u.gapMs }];
    if (u.close) s.close = u.close;
    if (u.error) s.error = u.error;
    if (u.state) {
      s.state = u.state;
      if (ENDED.includes(u.state)) s.endedAt ??= Date.now();
    }
    this.changed(s);
  }

  dispose(): void {
    for (const s of this.subs) if (!isEnded(s)) this.stop(s.liveId);
  }
}

/** Main's news for this tab: a handler kept current, one listener. */
export function useGqlEvents(sessionId: string, handler: (e: GraphqlEvent) => void): void {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => electronAPI.onGqlEvent((e) => e.sessionId === sessionId && ref.current(e)), [sessionId]);
}

/** The tab's subscriptions: the store, and a version that changes with them. */
export function useLive(api: GraphqlApi, sessionId: string): { store: LiveStore; version: number } {
  const store = useMemo(() => new LiveStore(api), [api]);
  useGqlEvents(sessionId, (e) => {
    if (e.kind === 'live') store.apply(e.update);
  });
  useEffect(() => () => store.dispose(), [store]);
  const version = useSyncExternalStore(store.subscribe, store.getVersion);
  return { store, version };
}
