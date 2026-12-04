// The live view's subscriptions (feature graphql, design canvas « Ridestack — Module GraphQL »,
// decision 12A, lot ③), each its own connection, at most 8 per tab. graphql-transport-ws first,
// Apollo's older subscriptions-transport-ws recognized (Auto asks for both, the server picks),
// graphql-sse (distinct connections, over net.fetch: the system's proxy) as the fallback when no
// WebSocket opens. The credential goes in connection_init by the connection's template, never to
// the window; the token is renewed 5 minutes before it ends (Entra ID, OAuth: a reconnection,
// whose gap is said), a pasted one is said to end. Close codes are explained; a dropped
// connection is tried again (1 s, 2 s, 4 s…, five times), saying how long it was without one.
// Events go to the window in batches of 100 ms.
import { net } from 'electron';
import { randomUUID } from 'node:crypto';
import type { GraphqlConnectionSettings, GraphqlExchange, GraphqlLiveMark, GraphqlLivePlan, GraphqlLiveProtocol, GraphqlLiveState, GraphqlLiveUpdate, GraphqlPass } from '../../shared/types';
import {
  LIVE_MAX,
  PROTOCOL_LABEL,
  SseParser,
  closeCodeText,
  gapNote,
  initPayload,
  initPreview,
  pickedProtocol,
  readSseEvent,
  readWsMessage,
  renewAt,
  subscriptionUrlOf,
  wsComplete,
  wsInit,
  wsPong,
  wsSubprotocols,
  wsSubscribe,
  wsTerminate,
  type LiveMessage,
  type SubscribePayload,
} from '../../shared/gqlLive';
import { BrokerError } from '../brokers/engine/errors';

/** What a subscription needs of its tab's service. */
export interface LiveHost {
  readonly url: string;
  /** The credential's headers now (a token renewed when its source can), and its pass. */
  credential(): Promise<{ headers: Record<string, string>; secretNames: Set<string>; pass?: GraphqlPass; renewable: boolean }>;
  remember(e: GraphqlExchange): void;
  timeoutS: number;
}

const ACK_TIMEOUT_MS = 10_000;
const PING_EVERY_MS = 15_000;
const FLUSH_MS = 100;
const RETRIES = 5;

type Push = (update: GraphqlLiveUpdate) => void;

interface Socket {
  close(): void;
}

class Live {
  private socket: Socket | null = null;
  private protocol: GraphqlLiveProtocol | null = null;
  private state: GraphqlLiveState = 'connecting';
  private queue: NonNullable<GraphqlLiveUpdate['events']> = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private renewTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private retries = 0;
  private lostAt: number | null = null;
  private ended = false;
  private warnedPasted = false;
  /** A generation per connection: a late message of a closed socket is ignored. */
  private generation = 0;

  constructor(
    readonly id: string,
    private readonly host: LiveHost,
    private readonly payload: SubscribePayload,
    private readonly settings: GraphqlConnectionSettings,
    private readonly push: Push,
    private readonly onEnd: (events: number) => void,
    private events = 0,
  ) {}

  private mark(label: string, tone: GraphqlLiveMark['tone'] = 'info'): void {
    this.push({ liveId: this.id, mark: { at: Date.now(), label, tone } });
  }

  private setState(state: GraphqlLiveState, extra: Omit<GraphqlLiveUpdate, 'liveId' | 'state'> = {}): void {
    this.state = state;
    this.flush();
    this.push({ liveId: this.id, state, ...(this.protocol ? { protocol: this.protocol } : {}), ...extra });
  }

  private event(payload: unknown, text: string): void {
    const errors = Array.isArray((payload as { errors?: unknown } | null)?.errors) ? (payload as { errors: unknown[] }).errors.length : 0;
    this.events++;
    this.queue.push({ at: Date.now(), text, bytes: Buffer.byteLength(text), errors });
    this.flushTimer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }

  private flush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (!this.queue.length) return;
    const events = this.queue;
    this.queue = [];
    this.push({ liveId: this.id, events });
  }

  start(): void {
    void this.connect();
  }

  private wantedProtocol(): 'auto' | GraphqlLiveProtocol {
    return this.settings.liveProtocol;
  }

  private async connect(): Promise<void> {
    if (this.ended) return;
    const gen = ++this.generation;
    let cred: Awaited<ReturnType<LiveHost['credential']>>;
    try {
      cred = await this.host.credential();
    } catch (err) {
      this.fail((err as Error).message);
      return;
    }
    if (this.ended || gen !== this.generation) return;
    this.scheduleRenew(cred.pass, cred.renewable);
    const wanted = this.wantedProtocol();
    if (wanted === 'sse' || typeof WebSocket === 'undefined') {
      if (wanted !== 'sse') this.mark('No WebSocket in this build: graphql-sse', 'warn');
      void this.openSse(gen, cred);
      return;
    }
    this.openWs(gen, cred, wanted);
  }

  private openWs(gen: number, cred: Awaited<ReturnType<LiveHost['credential']>>, wanted: 'auto' | Exclude<GraphqlLiveProtocol, 'sse'>): void {
    const url = subscriptionUrlOf(this.host.url, 'graphql-transport-ws', this.settings.subscriptionUrl);
    const protocols = wsSubprotocols(wanted);
    let opened = false;
    let acked = false;
    let ping: NodeJS.Timeout | null = null;
    let ackTimer: NodeJS.Timeout | null = null;
    let ws: WebSocket;
    try {
      // Node's WebSocket (undici) takes the headers too; a browser-like server reads connection_init.
      ws = new WebSocket(url, { protocols, headers: cred.headers } as unknown as string[]);
    } catch (err) {
      this.fail(`Couldn’t open ${url}: ${(err as Error).message}`);
      return;
    }
    const t0 = Date.now();
    this.socket = {
      close: () => {
        if (ping) clearInterval(ping);
        if (ackTimer) clearTimeout(ackTimer);
        try {
          if (ws.readyState === ws.OPEN && this.protocol) {
            ws.send(wsComplete(this.protocol as Exclude<GraphqlLiveProtocol, 'sse'>, '1'));
            if (this.protocol === 'graphql-ws') ws.send(wsTerminate());
          }
          ws.close(1000, 'Stopped in Ridestack');
        } catch {
          // Closing anyway.
        }
      },
    };
    const current = (): boolean => gen === this.generation && !this.ended;
    ws.onopen = () => {
      if (!current()) return ws.close();
      opened = true;
      const protocol = pickedProtocol(ws.protocol, wanted);
      this.protocol = protocol;
      this.mark(`${PROTOCOL_LABEL[protocol]} · connected in ${Date.now() - t0} ms`, 'ok');
      ws.send(wsInit(initPayload(this.settings.initTemplate, cred.headers)));
      ackTimer = setTimeout(() => {
        if (!acked && current()) {
          this.mark('No connection_ack within 10 s', 'fail');
          ws.close(4408, 'Connection initialisation timeout');
        }
      }, ACK_TIMEOUT_MS);
      this.host.remember({
        id: randomUUID(),
        at: Date.now(),
        purpose: 'live',
        method: 'WS',
        url,
        status: 101,
        ms: Date.now() - t0,
        requestHeaders: [['sec-websocket-protocol', protocols.join(', ')]],
        requestBody: `${initPreview(this.settings.initTemplate, cred.headers)}\n${wsSubscribe(protocol, '1', this.payload)}`,
        responseHeaders: [['sec-websocket-protocol', ws.protocol || '(none)']],
        responseBody: '',
      });
    };
    ws.onmessage = (ev: MessageEvent) => {
      if (!current() || !this.protocol || this.protocol === 'sse') return;
      const text = typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data as ArrayBuffer).toString('utf8');
      const m = readWsMessage(this.protocol, text);
      if (m.type === 'ack') {
        acked = true;
        if (ackTimer) clearTimeout(ackTimer);
        this.mark('connection_ack', 'ok');
        ws.send(wsSubscribe(this.protocol, '1', this.payload));
        if (this.protocol === 'graphql-transport-ws') {
          ping = setInterval(() => {
            if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'ping' }));
          }, PING_EVERY_MS);
        }
        this.reconnected();
        this.setState('live', { mark: { at: Date.now(), label: this.protocol === 'graphql-transport-ws' ? 'live · ping every 15 s' : 'live · the server keeps it alive', tone: 'ok' } });
        return;
      }
      this.onMessage(m, text, (reply) => ws.send(reply));
    };
    ws.onerror = () => {
      // The close that follows says what happened.
    };
    ws.onclose = (ev: CloseEvent) => {
      if (ping) clearInterval(ping);
      if (ackTimer) clearTimeout(ackTimer);
      if (!current()) return;
      if (!opened && wanted === 'auto') {
        // No WebSocket at all (a proxy that cuts them, a server without): graphql-sse.
        this.mark(`No WebSocket at ${new URL(url).host} (${ev.code}): trying graphql-sse`, 'warn');
        this.settings.liveProtocol = 'sse';
        void this.openSse(gen, cred);
        return;
      }
      if (opened && !acked && wanted === 'auto' && (ev.code === 4400 || ev.code === 4406)) {
        this.mark(`Closed ${ev.code} before connection_ack: trying graphql-sse`, 'warn');
        this.settings.liveProtocol = 'sse';
        void this.openSse(gen, cred);
        return;
      }
      this.closed(ev.code, ev.reason);
    };
  }

  /** A message of either protocol, once acknowledged (SSE's too). */
  private onMessage(m: LiveMessage, raw: string, reply: (text: string) => void): void {
    switch (m.type) {
      case 'ping':
        reply(wsPong(m.payload));
        return;
      case 'pong':
      case 'keepAlive':
        return;
      case 'next': {
        const text = JSON.stringify(m.payload);
        this.event(m.payload, text);
        return;
      }
      case 'error': {
        const first = m.errors[0] as { message?: unknown } | undefined;
        const message = typeof first?.message === 'string' ? first.message : JSON.stringify(m.errors).slice(0, 300);
        this.mark(`The server refused the subscription: ${message}`, 'fail');
        this.end('failed', message);
        return;
      }
      case 'complete':
        this.mark('The server completed the subscription', 'info');
        this.end('completed');
        return;
      case 'connectionError':
        this.mark(`connection_error: ${JSON.stringify(m.payload).slice(0, 300)}`, 'fail');
        this.end('failed', 'The server refused connection_init.');
        return;
      default:
        this.mark(`A message Ridestack doesn’t know: ${raw.slice(0, 120)}`, 'warn');
    }
  }

  private async openSse(gen: number, cred: Awaited<ReturnType<LiveHost['credential']>>): Promise<void> {
    this.protocol = 'sse';
    const url = subscriptionUrlOf(this.host.url, 'sse', this.settings.subscriptionUrl);
    const controller = new AbortController();
    this.socket = { close: () => controller.abort() };
    const current = (): boolean => gen === this.generation && !this.ended;
    const t0 = Date.now();
    let res: Response;
    try {
      res = await net.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...cred.headers },
        body: JSON.stringify(this.payload),
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (err) {
      if (!current()) return;
      this.mark(`graphql-sse: couldn’t reach ${new URL(url).host}`, 'fail');
      this.lost(`Couldn’t reach ${new URL(url).host}: ${(err as Error).message}`);
      return;
    }
    if (!current()) return void res.body?.cancel().catch(() => undefined);
    this.host.remember({
      id: randomUUID(),
      at: Date.now(),
      purpose: 'live',
      method: 'POST',
      url,
      status: res.status,
      ms: Date.now() - t0,
      requestHeaders: [['accept', 'text/event-stream']],
      requestBody: JSON.stringify(this.payload),
      responseHeaders: [['content-type', res.headers.get('content-type') ?? '']],
      responseBody: '',
    });
    if (res.status >= 300 || !/text\/event-stream/i.test(res.headers.get('content-type') ?? '')) {
      const body = await res.text().catch(() => '');
      const message = res.status === 401 || res.status === 403 ? `The API refused the credentials (HTTP ${res.status}).` : res.status >= 300 && res.status < 400 ? `A redirect (HTTP ${res.status}): Ridestack sends the token to the API’s own address only.` : `HTTP ${res.status}: not an event stream. ${body.slice(0, 200)}`;
      this.mark(`graphql-sse · ${message}`, 'fail');
      this.end('failed', message);
      return;
    }
    this.mark(`graphql-sse · connected in ${Date.now() - t0} ms`, 'ok');
    this.reconnected();
    this.setState('live', { mark: { at: Date.now(), label: 'live · server-sent events', tone: 'ok' } });
    const parser = new SseParser();
    const decoder = new TextDecoder('utf-8');
    const reader = res.body!.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || !current()) break;
        for (const e of parser.push(decoder.decode(value, { stream: true }))) {
          const m = readSseEvent(e);
          this.onMessage(m, e.data, () => undefined);
          if (!current()) break;
        }
      }
    } catch (err) {
      if (!current()) return;
      this.lost(`The event stream broke: ${(err as Error).message}`);
      return;
    }
    if (current()) this.lost('The server ended the event stream.');
  }

  private scheduleRenew(pass: GraphqlPass | undefined, renewable: boolean): void {
    if (this.renewTimer) clearTimeout(this.renewTimer);
    this.renewTimer = null;
    const at = renewAt(pass?.expiresAt, Date.now());
    if (at === null) return;
    if (!renewable) {
      if (!this.warnedPasted) {
        this.warnedPasted = true;
        this.mark(`The pasted token ends at ${new Date(pass!.expiresAt!).toLocaleTimeString('en-GB')}: Ridestack can’t renew a pasted token`, 'warn');
      }
      return;
    }
    this.push({ liveId: this.id, renewsAt: at });
    this.renewTimer = setTimeout(() => this.renew(), Math.min(at - Date.now(), 2 ** 31 - 1));
  }

  /** The token is renewed by a reconnection: the gap is said. */
  private renew(): void {
    if (this.ended) return;
    this.lostAt = Date.now();
    this.mark('Renewing the token: reconnecting', 'info');
    this.socket?.close();
    this.socket = null;
    this.setState('reconnecting');
    void this.connect();
  }

  private reconnected(): void {
    this.retries = 0;
    if (this.lostAt === null) return;
    const gapMs = Date.now() - this.lostAt;
    this.lostAt = null;
    this.push({ liveId: this.id, gapMs, mark: { at: Date.now(), label: `reconnected · ${gapNote(gapMs)}`, tone: 'warn' } });
  }

  /** The connection went: tried again unless it is over. */
  private lost(message: string): void {
    if (this.ended) return;
    if (this.retries >= RETRIES) {
      this.end('failed', `${message} Tried ${RETRIES} times.`);
      return;
    }
    this.lostAt ??= Date.now();
    const wait = 1000 * 2 ** this.retries++;
    this.setState('reconnecting', { mark: { at: Date.now(), label: `${message} Trying again in ${wait / 1000} s`, tone: 'warn' } });
    this.retryTimer = setTimeout(() => void this.connect(), wait);
  }

  private closed(code: number, reason: string): void {
    const text = closeCodeText(code, reason);
    if (text.retry) {
      this.lost(text.title + '.');
      return;
    }
    this.mark(text.title, code === 1000 ? 'info' : 'fail');
    this.end(code === 1000 ? 'completed' : 'closed', undefined, { code, reason, ...text });
  }

  private fail(message: string): void {
    this.mark(message, 'fail');
    this.end('failed', message);
  }

  private end(state: GraphqlLiveState, error?: string, close?: GraphqlLiveUpdate['close']): void {
    if (this.ended) return;
    this.ended = true;
    this.clearTimers();
    this.socket?.close();
    this.socket = null;
    this.setState(state, { ...(error ? { error } : {}), ...(close ? { close } : {}) });
    this.onEnd(this.events);
  }

  private clearTimers(): void {
    for (const t of [this.renewTimer, this.retryTimer]) if (t) clearTimeout(t);
    this.renewTimer = this.retryTimer = null;
  }

  stop(): void {
    if (this.ended) return;
    this.mark('Stopped in Ridestack', 'info');
    this.end('stopped');
  }

  get running(): boolean {
    return !this.ended && this.state !== 'completed';
  }
}

/** A tab's subscriptions. */
export class LiveHub {
  private readonly lives = new Map<string, Live>();

  constructor(private readonly host: LiveHost) {}

  async plan(settings: GraphqlConnectionSettings): Promise<GraphqlLivePlan> {
    let headers: Record<string, string> = {};
    try {
      headers = (await this.host.credential()).headers;
    } catch {
      // Shown without the credential: the sign-in is asked when it starts.
    }
    const protocol = settings.liveProtocol;
    return {
      url: subscriptionUrlOf(this.host.url, protocol === 'sse' ? 'sse' : 'graphql-transport-ws', settings.subscriptionUrl),
      protocol,
      initPreview: initPreview(settings.initTemplate, headers),
    };
  }

  start(id: string, payload: SubscribePayload, settings: GraphqlConnectionSettings, push: Push, onEnd: (events: number) => void): void {
    for (const [k, l] of this.lives) if (!l.running) this.lives.delete(k);
    if (this.lives.has(id)) throw new BrokerError('This subscription runs already.', 'bug');
    if (this.lives.size >= LIVE_MAX) throw new BrokerError(`At most ${LIVE_MAX} subscriptions at once in a tab, each its own connection: stop one first.`, 'refused');
    // Each subscription keeps its own settings: Auto falling back to SSE is for this one.
    const live = new Live(id, this.host, payload, { ...settings }, push, (n) => {
      this.lives.delete(id);
      onEnd(n);
    });
    this.lives.set(id, live);
    live.start();
  }

  stop(id: unknown): void {
    if (typeof id === 'string') this.lives.get(id)?.stop();
  }

  dispose(): void {
    for (const l of this.lives.values()) l.stop();
    this.lives.clear();
  }
}
