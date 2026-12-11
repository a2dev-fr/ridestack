// The live view of a GraphQL API (feature graphql, design canvas « Ridestack — Module GraphQL »,
// decision 12A, lot ③): its protocols, pure. graphql-transport-ws first (graphql-ws's protocol),
// the older subscriptions-transport-ws (Apollo's "graphql-ws" subprotocol) recognized, graphql-sse
// (distinct connections mode) as the fallback that passes proxies. The token goes in
// connection_init by a template (servers differ: Authorization, headers.Authorization, authToken),
// shown masked; WebSocket close codes are explained; events become rows of a board (filter on this
// computer, Stop after N, JSON Lines). Main runs the sockets (graphql/live.ts) with these.
import type { GraphqlInitTemplate, GraphqlLiveProtocol } from './types';

/** The address a subscription goes to: the one given, else the API's own, ws(s):// for a WebSocket. */
export function subscriptionUrlOf(apiUrl: string, protocol: GraphqlLiveProtocol, override?: string): string {
  const base = override?.trim() || apiUrl;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return base;
  }
  if (protocol === 'sse') {
    if (url.protocol === 'ws:') url.protocol = 'http:';
    else if (url.protocol === 'wss:') url.protocol = 'https:';
  } else if (url.protocol === 'http:') url.protocol = 'ws:';
  else if (url.protocol === 'https:') url.protocol = 'wss:';
  return url.toString();
}

/** The WebSocket subprotocols asked for: both, the server picks (Auto), or the one chosen. */
export function wsSubprotocols(protocol: GraphqlLiveProtocol | 'auto'): string[] {
  if (protocol === 'graphql-transport-ws') return ['graphql-transport-ws'];
  if (protocol === 'graphql-ws') return ['graphql-ws'];
  return ['graphql-transport-ws', 'graphql-ws'];
}

/** The protocol the server picked from its answer's subprotocol ('' : it named none, the legacy one is assumed). */
export function pickedProtocol(serverProtocol: string, asked: GraphqlLiveProtocol | 'auto'): Exclude<GraphqlLiveProtocol, 'sse'> {
  if (serverProtocol === 'graphql-transport-ws' || serverProtocol === 'graphql-ws') return serverProtocol;
  return asked === 'graphql-transport-ws' ? 'graphql-transport-ws' : 'graphql-ws';
}

export const PROTOCOL_LABEL: Record<GraphqlLiveProtocol, string> = {
  'graphql-transport-ws': 'graphql-transport-ws',
  'graphql-ws': 'subscriptions-transport-ws (Apollo, older)',
  sse: 'graphql-sse',
};

/**
 * connection_init's payload by template: the request's credential headers (Authorization and the
 * secret ones) placed as the server reads them. Values are as given: the window sees them only
 * through `initPreview`.
 */
export function initPayload(template: GraphqlInitTemplate, headers: Record<string, string>): Record<string, unknown> {
  const entries = Object.entries(headers);
  if (template === 'none' || !entries.length) return {};
  const authorization = entries.find(([n]) => n.toLowerCase() === 'authorization')?.[1];
  if (template === 'authToken') {
    const token = authorization?.replace(/^bearer\s+/i, '');
    const others = Object.fromEntries(entries.filter(([n]) => n.toLowerCase() !== 'authorization'));
    return { ...(token ? { authToken: token } : {}), ...(Object.keys(others).length ? { headers: others } : {}) };
  }
  // Authorization is written with a capital, as servers that read the payload compare it.
  const named = Object.fromEntries(entries.map(([n, v]) => [n.toLowerCase() === 'authorization' ? 'Authorization' : n, v]));
  return template === 'headers' ? { headers: named } : named;
}

/** The payload as the window shows it: every value masked to its length (a Bearer keeps its scheme). */
export function initPreview(template: GraphqlInitTemplate, headers: Record<string, string>): string {
  const masked = (v: string): string => {
    const m = /^(bearer|basic)\s+(.*)$/i.exec(v);
    return m ? `${m[1]} •••• (${m[2].length} characters)` : `•••• (${v.length} characters)`;
  };
  const payload = initPayload(template, headers);
  const walk = (o: unknown): unknown =>
    o && typeof o === 'object' ? Object.fromEntries(Object.entries(o as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'string' ? masked(v) : walk(v)])) : o;
  return JSON.stringify({ type: 'connection_init', payload: walk(payload) }, null, 2);
}

// ─── WebSocket messages ─────────────────────────────────────────────────────────────────────

export interface SubscribePayload {
  query: string;
  variables?: Record<string, unknown>;
  operationName?: string;
  extensions?: Record<string, unknown>;
}

export const wsInit = (payload: Record<string, unknown>): string => JSON.stringify({ type: 'connection_init', payload });

export function wsSubscribe(protocol: Exclude<GraphqlLiveProtocol, 'sse'>, id: string, payload: SubscribePayload): string {
  return JSON.stringify({ id, type: protocol === 'graphql-transport-ws' ? 'subscribe' : 'start', payload });
}

export function wsComplete(protocol: Exclude<GraphqlLiveProtocol, 'sse'>, id: string): string {
  return JSON.stringify({ id, type: protocol === 'graphql-transport-ws' ? 'complete' : 'stop' });
}

export const wsPong = (payload?: unknown): string => JSON.stringify(payload === undefined ? { type: 'pong' } : { type: 'pong', payload });
/** The legacy protocol's goodbye before closing. */
export const wsTerminate = (): string => JSON.stringify({ type: 'connection_terminate' });

export type LiveMessage =
  | { type: 'ack' }
  | { type: 'ping'; payload?: unknown }
  | { type: 'pong' }
  | { type: 'keepAlive' }
  | { type: 'next'; id: string; payload: unknown }
  | { type: 'error'; id?: string; errors: unknown[] }
  | { type: 'complete'; id: string }
  | { type: 'connectionError'; payload: unknown }
  | { type: 'unknown'; raw: string };

/** A message from the server, whichever protocol: normalized. */
export function readWsMessage(protocol: Exclude<GraphqlLiveProtocol, 'sse'>, text: string): LiveMessage {
  let m: Record<string, unknown>;
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { type: 'unknown', raw: text.slice(0, 500) };
    m = v as Record<string, unknown>;
  } catch {
    return { type: 'unknown', raw: text.slice(0, 500) };
  }
  const id = typeof m.id === 'string' || typeof m.id === 'number' ? String(m.id) : undefined;
  const errorsOf = (p: unknown): unknown[] => (Array.isArray(p) ? p : p && typeof p === 'object' && Array.isArray((p as { errors?: unknown }).errors) ? (p as { errors: unknown[] }).errors : [p]);
  switch (m.type) {
    case 'connection_ack':
      return { type: 'ack' };
    case 'ping':
      return { type: 'ping', ...(m.payload !== undefined ? { payload: m.payload } : {}) };
    case 'pong':
      return { type: 'pong' };
    case 'ka':
      return protocol === 'graphql-ws' ? { type: 'keepAlive' } : { type: 'unknown', raw: text.slice(0, 500) };
    case 'next':
    case 'data':
      return id !== undefined ? { type: 'next', id, payload: m.payload } : { type: 'unknown', raw: text.slice(0, 500) };
    case 'error':
      return { type: 'error', ...(id !== undefined ? { id } : {}), errors: errorsOf(m.payload) };
    case 'complete':
      return id !== undefined ? { type: 'complete', id } : { type: 'unknown', raw: text.slice(0, 500) };
    case 'connection_error':
      return { type: 'connectionError', payload: m.payload };
    default:
      return { type: 'unknown', raw: text.slice(0, 500) };
  }
}

// ─── Close codes ────────────────────────────────────────────────────────────────────────────

export interface CloseText {
  title: string;
  detail: string;
  /** A new token may help: Ridestack offers Get a new token and reconnect. */
  renew?: boolean;
  /** Trying again later may help. */
  retry?: boolean;
}

/** A WebSocket's close code in words: graphql-ws's 44xx, the RFC's, and what Ridestack does. */
export function closeCodeText(code: number, reason = ''): CloseText {
  const said = reason.trim() ? ` The server says: “${reason.trim().slice(0, 200)}”.` : '';
  switch (code) {
    case 1000:
      return { title: 'Closed normally', detail: `The server ended the connection.${said}` };
    case 1001:
      return { title: 'The server went away', detail: `It is restarting or shutting down.${said}`, retry: true };
    case 1006:
      return { title: 'The connection dropped', detail: `No close frame: the network, a proxy or the server cut it.${said} Behind a company proxy that cuts WebSockets, pick graphql-sse.`, retry: true };
    case 1008:
      return { title: 'Refused by policy', detail: `The server refused something this connection sent.${said}` };
    case 1011:
      return { title: 'The server failed', detail: `An error on the server’s side.${said}`, retry: true };
    case 4400:
      return { title: 'Closed 4400 Bad request', detail: `The server didn’t understand a message: often a protocol it doesn’t speak.${said} Try the other protocol in Live settings.` };
    case 4401:
      return {
        title: 'Closed 4401 Unauthorized',
        detail: `The server says the token isn’t valid any more.${said} Ridestack renews tokens 5 minutes before they end: this one was revoked, the server’s clock is ahead, or it reads the token from another place of connection_init (Live settings).`,
        renew: true,
      };
    case 4403:
      return { title: 'Closed 4403 Forbidden', detail: `The token is valid, but it may not subscribe to this.${said}` };
    case 4406:
      return { title: 'Closed 4406 Subprotocol not acceptable', detail: `The server doesn’t speak the protocol asked.${said} Pick Auto or the other protocol in Live settings.` };
    case 4408:
      return { title: 'Closed 4408 Connection initialisation timeout', detail: `The server waited for connection_init too long.${said}`, retry: true };
    case 4409:
      return { title: 'Closed 4409 Subscriber already exists', detail: `Two subscriptions with the same id on one connection.${said}` };
    case 4429:
      return { title: 'Closed 4429 Too many initialisation requests', detail: `connection_init was sent more than once.${said}` };
    case 4500:
      return { title: 'Closed 4500 Internal error', detail: `The server failed.${said}`, retry: true };
    case 4504:
      return { title: 'Closed 4504 Timeout', detail: `The server gave up waiting.${said}`, retry: true };
    default:
      return { title: `Closed ${code}`, detail: `The server closed the connection.${said}`, retry: code >= 1001 && code < 4000 };
  }
}

/** The note a board shows when it reconnected: the time without a connection. */
export function gapNote(ms: number): string {
  const s = ms < 10_000 ? (Math.round(ms / 100) / 10).toLocaleString('en-US') : Math.round(ms / 1000).toLocaleString('en-US');
  return `${s} s without a connection: events may have passed`;
}

// ─── Server-sent events (graphql-sse, distinct connections) ─────────────────────────────────

export interface SseEvent {
  event: string;
  data: string;
  id?: string;
}

/** text/event-stream, read as it arrives: complete events out, the rest kept for the next chunk. */
export class SseParser {
  private buffer = '';
  private event = '';
  private data: string[] = [];
  private id: string | undefined;

  push(chunk: string): SseEvent[] {
    this.buffer += chunk;
    const out: SseEvent[] = [];
    for (;;) {
      const nl = this.buffer.search(/\r\n|\r|\n/);
      if (nl < 0) break;
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + (this.buffer.startsWith('\r\n', nl) ? 2 : 1));
      if (line === '') {
        if (this.data.length || this.event) out.push({ event: this.event || 'message', data: this.data.join('\n'), ...(this.id !== undefined ? { id: this.id } : {}) });
        this.event = '';
        this.data = [];
        continue;
      }
      if (line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') this.event = value;
      else if (field === 'data') this.data.push(value);
      else if (field === 'id') this.id = value;
    }
    return out;
  }
}

/** A graphql-sse event: next carries an execution result, complete ends it. */
export function readSseEvent(e: SseEvent): LiveMessage {
  if (e.event === 'complete') return { type: 'complete', id: '1' };
  if (e.event === 'next' || e.event === 'message') {
    if (!e.data.trim()) return { type: 'keepAlive' };
    try {
      return { type: 'next', id: '1', payload: JSON.parse(e.data) as unknown };
    } catch {
      return { type: 'unknown', raw: e.data.slice(0, 500) };
    }
  }
  return { type: 'unknown', raw: `${e.event}: ${e.data.slice(0, 480)}` };
}

// ─── The board ──────────────────────────────────────────────────────────────────────────────

/** An event of a subscription as the window keeps it. */
export interface LiveEventRow {
  seq: number;
  at: number;
  /** The payload's text, as received. */
  text: string;
  bytes: number;
  errors: number;
}

export interface LiveColumn {
  /** The path under the root field, as shown ("status", "order.number"). */
  name: string;
  path: string[];
}

function valueAt(o: unknown, path: readonly string[]): unknown {
  let v = o;
  for (const p of path) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    v = (v as Record<string, unknown>)[p];
  }
  return v;
}

/** The root field's object of an event ({ data: { orderShipped: {…} } } → {…}). */
export function eventObject(payload: unknown): unknown {
  const data = (payload as { data?: unknown } | null)?.data;
  if (!data || typeof data !== 'object') return undefined;
  const values = Object.values(data as Record<string, unknown>);
  return values.length === 1 ? values[0] : data;
}

/** The board's columns, from the first events: the scalars of the root field's object, two levels deep, at most six. */
export function liveColumns(payloads: readonly unknown[], max = 6): LiveColumn[] {
  const seen = new Map<string, string[]>();
  const walk = (o: unknown, path: string[], depth: number): void => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (seen.size >= max) return;
      const p = [...path, k];
      if (v === null || typeof v !== 'object') {
        if (k !== '__typename') seen.set(p.join('.'), p);
      } else if (!Array.isArray(v) && depth < 1) walk(v, p, depth + 1);
    }
  };
  for (const p of payloads.slice(0, 20)) {
    const o = eventObject(p);
    if (o !== null && typeof o !== 'object') seen.set('value', []);
    else walk(o, [], 0);
    if (seen.size >= max) break;
  }
  return [...seen].map(([name, path]) => ({ name, path }));
}

/** A cell of the board: the value as text ('' when absent). */
export function liveCell(payload: unknown, column: LiveColumn): string {
  const o = eventObject(payload);
  const v = column.path.length ? valueAt(o, column.path) : o;
  if (v === undefined) return '';
  if (v === null) return 'null';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** The filter is on this computer: the subscription still receives everything. A text, matched in the payload, case aside. */
export function matchesLive(text: string, filter: string): boolean {
  const f = filter.trim().toLowerCase();
  return !f || text.toLowerCase().includes(f);
}

/** Events as JSON Lines: one payload per line, with its arrival. */
export function jsonLines(events: readonly LiveEventRow[]): string {
  return events.map((e) => `{"arrived":${JSON.stringify(new Date(e.at).toISOString())},"seq":${e.seq},"payload":${e.text.replace(/\r?\n/g, ' ')}}`).join('\n') + (events.length ? '\n' : '');
}

/** What the board keeps: every event until the tab closes, up to this many (the oldest go). */
export const LIVE_KEEP = 10_000;
/** Subscriptions at once per tab, each its own connection. */
export const LIVE_MAX = 8;
/** Ridestack renews a token this long before it ends. */
export const RENEW_BEFORE_MS = 5 * 60_000;

/** When to renew a token that ends at `expiresAt`: 5 minutes before, never sooner than 10 s from now. */
export function renewAt(expiresAt: number | undefined, now: number): number | null {
  if (!expiresAt || !Number.isFinite(expiresAt)) return null;
  return Math.max(now + 10_000, expiresAt - RENEW_BEFORE_MS);
}
