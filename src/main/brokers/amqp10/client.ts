// AMQP 1.0 over rhea, as ActiveMQ Classic and Artemis speak it: one
// connection per provider, opened again when it was lost, and one link per
// read or send. Every event a link doesn't handle ends on the connection or
// the container, never as an uncaught error in main.
import { randomUUID } from 'node:crypto';
import rhea, {
  type Connection,
  type ConnectionOptions,
  type Delivery,
  type EventContext,
  type Message,
  type Receiver,
  type Sender,
} from 'rhea';
import { errorMessage } from '../engine/util';

export interface AmqpEndpoint {
  /** amqp://host:port or amqps://host:port. */
  url: string;
  username: string;
  password: string;
}

/** A message as received, with the delivery that settles it. */
export interface Received {
  message: Message;
  delivery: Delivery;
}

const OPEN_TIMEOUT_MS = 15_000;
/** A read stops waiting after this long without a message (a broker that doesn't answer a drain). */
const READ_IDLE_MS = 5_000;
/** A send stops waiting for the broker's outcomes after this long. */
const SEND_TIMEOUT_MS = 30_000;

/** An AMQP error ({condition, description}) as text. */
export function amqpErrorText(error: unknown): string {
  if (!error) return 'unknown error';
  const e = error as { condition?: unknown; description?: unknown; message?: unknown };
  if (e.condition === 'amqp:unauthorized-access') return 'the user name or password was refused';
  if (error instanceof Error) return error.message;
  const description = typeof e.description === 'string' ? e.description : '';
  const condition = typeof e.condition === 'string' ? e.condition : '';
  return description || condition || String(error);
}

/** An AMQP error as an Error, the original kept as its cause so its condition can be classified. */
function amqpFailure(error: unknown, prefix?: string): Error {
  const text = amqpErrorText(error);
  return new Error(prefix ? `${prefix}: ${text}` : text, error ? { cause: error } : undefined);
}

function once<T>(fn: (resolve: (v: T) => void, reject: (e: Error) => void) => () => void, timeoutMs: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    let cleanup: () => void = () => undefined;
    const timer = setTimeout(() => finish(() => reject(new Error(`${what}: no answer within ${Math.round(timeoutMs / 1000)} s.`))), timeoutMs);
    const finish = (act: () => void): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      cleanup();
      act();
    };
    cleanup = fn(
      (v) => finish(() => resolve(v)),
      (e) => finish(() => reject(e)),
    );
  });
}

/**
 * Reads a receiver with explicit credit: each read asks for up to `max`
 * messages and drains, so a short read means the source has no more.
 */
export class LinkReader {
  private buffer: Received[] = [];
  private wake: (() => void) | null = null;
  private drained = false;
  private failure: Error | null = null;
  private closed = false;

  constructor(readonly receiver: Receiver) {
    receiver.on('message', (ctx: EventContext) => {
      if (ctx.message && ctx.delivery) this.buffer.push({ message: ctx.message, delivery: ctx.delivery });
      this.notify();
    });
    receiver.on('receiver_drained', () => {
      this.drained = true;
      this.notify();
    });
    receiver.on('receiver_error', (ctx: EventContext) => {
      this.failure = amqpFailure(ctx.receiver?.error);
      this.notify();
    });
    receiver.on('receiver_close', () => {
      this.closed = true;
      this.notify();
    });
  }

  private notify(): void {
    const w = this.wake;
    this.wake = null;
    w?.();
  }

  /** Waits for news (a message, the drain, an error) for at most `ms`; false on timeout. */
  private waitForNews(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.wake = null;
        resolve(false);
      }, ms);
      this.wake = () => {
        clearTimeout(timer);
        resolve(true);
      };
    });
  }

  /** Whether the link can still read (not closed, no error). */
  get usable(): boolean {
    return !this.closed && !this.failure && this.receiver.is_open();
  }

  /**
   * Up to `max` messages. `end` is true when the source has no more (the
   * broker drained the credit, or nothing came for a while).
   */
  async read(max: number, idleMs = READ_IDLE_MS): Promise<{ items: Received[]; end: boolean }> {
    if (this.failure) throw this.failure;
    this.drained = false;
    const want = max - this.buffer.length;
    if (want > 0 && !this.closed) {
      this.receiver.add_credit(want);
      this.receiver.drain_credit();
    }
    // Each message restarts the wait; silence means the broker has no more
    // (or doesn't answer the drain).
    let quiet = false;
    while (this.buffer.length < max && !this.drained && !this.failure && !this.closed && !quiet) {
      quiet = !(await this.waitForNews(idleMs));
    }
    const items = this.buffer.splice(0, max);
    if (this.failure && items.length === 0) throw this.failure;
    return { items, end: items.length < max };
  }

  /** Hands back what was received and not settled (released: it keeps its place). */
  releaseBuffered(): void {
    for (const r of this.buffer.splice(0)) r.delivery.release({ delivery_failed: false });
  }

  close(): void {
    this.releaseBuffered();
    if (this.receiver.is_open()) this.receiver.close();
  }
}

export interface ReceiverSpec {
  address: string;
  /** Browse: messages stay on the broker (distribution mode copy). */
  browse: boolean;
  /** A JMS selector. */
  selector?: string;
}

export class AmqpClient {
  private readonly container = rhea.create_container({ id: `ridestack-${randomUUID()}` });
  private conn: Connection | null = null;
  private connecting: Promise<Connection> | null = null;
  private disposed = false;
  /** What the broker said of itself when the connection opened (product, version). */
  serverProperties: Record<string, unknown> = {};

  constructor(
    private readonly endpoint: AmqpEndpoint,
    private readonly product: string,
  ) {
    // Unhandled events reach the container last; an unhandled 'error' would throw.
    this.container.on('error', () => undefined);
  }

  /** The connection, opened again if it was lost. */
  async connection(): Promise<Connection> {
    if (this.conn && this.conn.is_open()) return this.conn;
    if (this.disposed) throw new Error(`Not connected to ${this.product}.`);
    if (!this.connecting) {
      this.connecting = this.open().finally(() => {
        this.connecting = null;
      });
    }
    return this.connecting;
  }

  private open(): Promise<Connection> {
    const { url, username, password } = this.endpoint;
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return Promise.reject(new Error(`The AMQP URL "${url}" is not valid.`));
    }
    const tls = u.protocol === 'amqps:';
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const port = Number(u.port) || (tls ? 5671 : 5672);
    const options = {
      host,
      port,
      transport: tls ? 'tls' : 'tcp',
      servername: tls ? host : undefined,
      username: username || undefined,
      password: username ? password : undefined,
      reconnect: false,
      idle_time_out: 60_000,
      properties: { product: 'Ridestack' },
    } as ConnectionOptions;
    return once<Connection>(
      (resolve, reject) => {
        const conn = this.container.connect(options);
        let opened = false;
        const fail = (reason: unknown): void => {
          reject(amqpFailure(reason, `${this.product} refused the AMQP connection at ${url}`));
        };
        // Errors of links nobody listens to end here, not as uncaught errors.
        for (const ev of ['error', 'protocol_error', 'session_error', 'receiver_error', 'sender_error']) conn.on(ev, () => undefined);
        const forget = (): void => {
          if (this.conn === conn) this.conn = null;
        };
        conn.on('connection_close', forget);
        conn.on('disconnected', forget);
        const onOpen = (ctx: EventContext): void => {
          this.serverProperties = (ctx.connection.remote.open?.properties as Record<string, unknown> | undefined) ?? {};
          if (this.disposed) {
            reject(new Error(`Not connected to ${this.product}.`));
            return;
          }
          opened = true;
          this.conn = conn;
          resolve(conn);
        };
        // A refused login (SASL) comes as ctx.error; a refused open as the connection's error.
        const onError = (ctx: EventContext): void => fail(ctx.error ?? ctx.connection.error);
        const onDisconnected = (ctx: EventContext): void => fail(ctx.error ?? ctx.connection.error ?? 'the connection closed');
        conn.once('connection_open', onOpen);
        conn.on('connection_error', onError);
        conn.on('disconnected', onDisconnected);
        return () => {
          conn.removeListener('connection_open', onOpen);
          conn.removeListener('connection_error', onError);
          conn.removeListener('disconnected', onDisconnected);
          // Refused, timed out or disposed meanwhile: not kept half-open.
          if (!opened) conn.close();
        };
      },
      OPEN_TIMEOUT_MS,
      `${this.product} at ${url}`,
    );
  }

  /** A receiver, once the broker attached it; messages are settled by the caller. */
  async openReceiver(spec: ReceiverSpec): Promise<LinkReader> {
    const conn = await this.connection();
    const source: Record<string, unknown> = { address: spec.address };
    if (spec.browse) source.distribution_mode = 'copy';
    if (spec.selector) source.filter = rhea.filter.selector(spec.selector);
    const receiver = conn.open_receiver({
      source: source as { address: string },
      credit_window: 0,
      autoaccept: false,
      autosettle: true,
    });
    const reader = new LinkReader(receiver);
    await once<void>(
      (resolve, reject) => {
        const onOpen = (): void => {
          // rhea's typings leave out what the broker attached.
          const attached = (receiver as unknown as { remote: { attach?: { source?: { distribution_mode?: string } | null } } }).remote;
          const remote = attached.attach?.source;
          if (!remote) {
            // A null source: the broker refused the address (a detach with an error follows).
            reject(new Error(`${this.product} has no queue at "${spec.address}".`));
            return;
          }
          if (spec.browse && remote.distribution_mode !== 'copy') {
            // Reading on would take the messages away.
            receiver.close();
            reject(new Error(`${this.product} can’t browse "${spec.address}" without taking its messages.`));
            return;
          }
          resolve();
        };
        const onError = (ctx: EventContext): void => reject(amqpFailure(ctx.receiver?.error));
        const onClose = (ctx: EventContext): void => reject(amqpFailure(ctx.receiver?.error ?? 'the link was closed'));
        receiver.once('receiver_open', onOpen);
        receiver.once('receiver_error', onError);
        receiver.once('receiver_close', onClose);
        return () => {
          receiver.removeListener('receiver_open', onOpen);
          receiver.removeListener('receiver_error', onError);
          receiver.removeListener('receiver_close', onClose);
        };
      },
      OPEN_TIMEOUT_MS,
      `Reading "${spec.address}"`,
    ).catch((err: unknown) => {
      if (receiver.is_open()) receiver.close();
      throw err;
    });
    return reader;
  }

  private async openSender(address: string, capabilities?: string[]): Promise<Sender> {
    const conn = await this.connection();
    const target: Record<string, unknown> = { address };
    if (capabilities) target.capabilities = capabilities;
    const sender = conn.open_sender({ target: target as { address: string }, autosettle: true });
    await once<void>(
      (resolve, reject) => {
        const onSendable = (): void => resolve();
        const onError = (ctx: EventContext): void => reject(amqpFailure(ctx.sender?.error));
        const onClose = (ctx: EventContext): void => reject(amqpFailure(ctx.sender?.error ?? 'the link was closed'));
        sender.once('sendable', onSendable);
        sender.once('sender_error', onError);
        sender.once('sender_close', onClose);
        return () => {
          sender.removeListener('sendable', onSendable);
          sender.removeListener('sender_error', onError);
          sender.removeListener('sender_close', onClose);
        };
      },
      OPEN_TIMEOUT_MS,
      `Sending to "${address}"`,
    ).catch((err: unknown) => {
      if (sender.is_open()) sender.close();
      throw err;
    });
    return sender;
  }

  /**
   * Sends in order and waits for the broker to accept each message. Stops at
   * the first refusal; `sent` counts the messages accepted before it.
   */
  async send(
    address: string,
    messages: Message[],
    opts: { capabilities?: string[]; signal?: AbortSignal } = {},
  ): Promise<{ sent: number; error?: string }> {
    let sender: Sender;
    try {
      sender = await this.openSender(address, opts.capabilities);
    } catch (err) {
      return { sent: 0, error: errorMessage(err) };
    }
    try {
      return await new Promise<{ sent: number; error?: string }>((resolve) => {
        let next = 0;
        let accepted = 0;
        let finished = false;
        let timer = setTimeout(() => finish(`no answer from ${this.product} within ${SEND_TIMEOUT_MS / 1000} s`), SEND_TIMEOUT_MS);
        const finish = (error?: string): void => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          resolve(error ? { sent: accepted, error } : { sent: accepted });
        };
        const pump = (): void => {
          while (!finished && next < messages.length && sender.sendable()) {
            if (opts.signal?.aborted) {
              finish('cancelled');
              return;
            }
            sender.send(messages[next]);
            next += 1;
          }
        };
        sender.on('accepted', () => {
          accepted += 1;
          clearTimeout(timer);
          timer = setTimeout(() => finish(`no answer from ${this.product} within ${SEND_TIMEOUT_MS / 1000} s`), SEND_TIMEOUT_MS);
          if (accepted === messages.length) finish();
        });
        const refused = (what: string) => (ctx: EventContext) => {
          const state = ctx.delivery?.remote_state as { error?: unknown } | undefined;
          finish(`${this.product} ${what} message ${accepted + 1}${state?.error ? `: ${amqpErrorText(state.error)}` : ''}`);
        };
        sender.on('rejected', refused('rejected'));
        sender.on('released', refused('did not take'));
        sender.on('modified', refused('did not take'));
        sender.on('sender_error', (ctx: EventContext) => finish(amqpErrorText(ctx.sender?.error)));
        sender.on('sender_close', () => finish('the link was closed'));
        sender.on('sendable', pump);
        if (messages.length === 0) finish();
        else pump();
      });
    } finally {
      if (sender.is_open()) sender.close();
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const conn = this.conn ?? (await this.connecting?.catch(() => null)) ?? null;
    this.conn = null;
    if (conn && conn.is_open()) conn.close();
  }
}
