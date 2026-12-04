// A thin typed client for the RabbitMQ management HTTP API (plugin
// rabbitmq_management): listing, counts and administration of one virtual
// host. Messages go through AMQP, never through this API.

/** A queue as /api/queues lists it (with disable_stats, fewer fields). */
export interface MgmtQueue {
  name: string;
  type?: string;
  durable?: boolean;
  auto_delete?: boolean;
  exclusive?: boolean | null;
  arguments?: Record<string, unknown>;
  policy?: string | null;
  effective_policy_definition?: Record<string, unknown>;
  messages?: number;
  messages_ready?: number;
  messages_unacknowledged?: number;
  consumers?: number;
  state?: string;
  delivery_limit?: number;
  first_timestamp?: number;
  [field: string]: unknown;
}

/** One of a queue's message_stats details ("publish_details"): the rate now, and cumulative counts sampled over time. */
export interface MgmtRate {
  rate?: number;
  samples?: { sample: number; timestamp: number }[];
}

export interface MgmtExchange {
  name: string;
  type: string;
  durable?: boolean;
  auto_delete?: boolean;
  internal?: boolean;
  arguments?: Record<string, unknown>;
}

export interface MgmtBinding {
  source: string;
  destination: string;
  destination_type: 'queue' | 'exchange';
  routing_key: string;
  arguments?: Record<string, unknown>;
  properties_key: string;
}

interface Page<T> {
  items: T[];
  page: number;
  page_count: number;
}

/** An error the management API answered with, its status kept for callers. */
export class ManagementError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** 'tags': the login is right, but the user may not use the management API. */
    readonly cause401?: 'login' | 'tags',
  ) {
    super(message);
  }
}

const PAGE_SIZE = 500;
const TIMEOUT_MS = 30_000;

export class ManagementApi {
  private readonly vh: string;
  private readonly auth: string;

  constructor(
    private readonly baseUrl: string,
    username: string,
    password: string,
    vhost: string,
  ) {
    this.vh = encodeURIComponent(vhost);
    this.auth = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
  }

  private async request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/api${path}`, {
        method,
        headers: { authorization: this.auth, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ?? AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const cause = (err as { cause?: { code?: string } }).cause?.code;
      throw new Error(
        `The RabbitMQ management API at ${this.baseUrl} can't be reached${cause ? ` (${cause})` : ''}. Is the management plugin enabled, and the URL right?`,
        { cause: err },
      );
    }
    if (!res.ok) {
      let reason = res.statusText;
      try {
        const json = (await res.json()) as { reason?: string; error?: string };
        reason = json.reason ?? json.error ?? reason;
      } catch {
        // Not JSON: keep the status text.
      }
      if (res.status === 401) {
        // A right login without the management or monitoring tag is refused the same way.
        if (/not.management.user/i.test(reason)) {
          throw new ManagementError(
            'This user can’t use the RabbitMQ management API: give it the management or monitoring tag, or use another user.',
            401,
            'tags',
          );
        }
        throw new ManagementError('RabbitMQ refused the user name or password.', 401, 'login');
      }
      throw new ManagementError(`RabbitMQ management API: ${reason} (${res.status}).`, res.status);
    }
    if (res.status === 204) return undefined as T;
    const textBody = await res.text();
    return (textBody ? JSON.parse(textBody) : undefined) as T;
  }

  /** Version and cluster name; also checks the credentials. */
  overview(): Promise<{ rabbitmq_version?: string; cluster_name?: string; product_name?: string }> {
    return this.request('GET', '/overview');
  }

  /** The user signed in, and its tags (administrator, management…). */
  whoami(): Promise<{ name?: string; tags?: string[] | string }> {
    return this.request('GET', '/whoami');
  }

  /** Every queue of the virtual host, page by page. */
  async *queues(): AsyncGenerator<MgmtQueue[]> {
    for (let page = 1; ; page++) {
      const res = await this.request<Page<MgmtQueue>>(
        'GET',
        `/queues/${this.vh}?page=${page}&page_size=${PAGE_SIZE}&disable_stats=true&enable_queue_totals=true`,
      );
      yield res.items;
      if (page >= res.page_count) return;
    }
  }

  queue(name: string): Promise<MgmtQueue> {
    return this.request('GET', `/queues/${this.vh}/${encodeURIComponent(name)}`);
  }

  /** A queue with its message rates: cumulative counts sampled every `incr` seconds over the last `age` seconds. */
  queueRates(name: string, age: number, incr: number): Promise<MgmtQueue & { message_stats?: Record<string, MgmtRate | number> }> {
    return this.request('GET', `/queues/${this.vh}/${encodeURIComponent(name)}?msg_rates_age=${age}&msg_rates_incr=${incr}`);
  }

  async *exchanges(): AsyncGenerator<MgmtExchange[]> {
    for (let page = 1; ; page++) {
      const res = await this.request<Page<MgmtExchange>>(
        'GET',
        `/exchanges/${this.vh}?page=${page}&page_size=${PAGE_SIZE}&disable_stats=true`,
      );
      yield res.items;
      if (page >= res.page_count) return;
    }
  }

  exchange(name: string): Promise<MgmtExchange> {
    return this.request('GET', `/exchanges/${this.vh}/${encodeURIComponent(exchangePath(name))}`);
  }

  /** Bindings whose source is this exchange. */
  bindingsFrom(exchange: string): Promise<MgmtBinding[]> {
    return this.request('GET', `/exchanges/${this.vh}/${encodeURIComponent(exchangePath(exchange))}/bindings/source`);
  }

  /** Bindings whose destination is this queue (the default exchange's included). */
  queueBindings(queue: string): Promise<MgmtBinding[]> {
    return this.request('GET', `/queues/${this.vh}/${encodeURIComponent(queue)}/bindings`);
  }

  putQueue(name: string, body: { durable: boolean; auto_delete?: boolean; arguments?: Record<string, unknown> }): Promise<void> {
    return this.request('PUT', `/queues/${this.vh}/${encodeURIComponent(name)}`, body);
  }

  deleteQueue(name: string): Promise<void> {
    return this.request('DELETE', `/queues/${this.vh}/${encodeURIComponent(name)}`);
  }

  /** Deletes the queue's ready messages (not those held by consumers). */
  purgeQueue(name: string): Promise<void> {
    return this.request('DELETE', `/queues/${this.vh}/${encodeURIComponent(name)}/contents`);
  }

  putExchange(
    name: string,
    body: { type: string; durable: boolean; auto_delete?: boolean; internal?: boolean; arguments?: Record<string, unknown> },
  ): Promise<void> {
    return this.request('PUT', `/exchanges/${this.vh}/${encodeURIComponent(name)}`, body);
  }

  deleteExchange(name: string): Promise<void> {
    return this.request('DELETE', `/exchanges/${this.vh}/${encodeURIComponent(name)}`);
  }

  bind(source: string, destination: string, destinationType: 'queue' | 'exchange', routingKey: string, args?: Record<string, unknown>): Promise<void> {
    const d = destinationType === 'queue' ? 'q' : 'e';
    return this.request('POST', `/bindings/${this.vh}/e/${encodeURIComponent(source)}/${d}/${encodeURIComponent(destination)}`, {
      routing_key: routingKey,
      arguments: args ?? {},
    });
  }

  /** `propertiesKey` as the API lists it (already URL-encoded). */
  unbind(source: string, destination: string, destinationType: 'queue' | 'exchange', propertiesKey: string): Promise<void> {
    const d = destinationType === 'queue' ? 'q' : 'e';
    return this.request(
      'DELETE',
      `/bindings/${this.vh}/e/${encodeURIComponent(source)}/${d}/${encodeURIComponent(destination)}/${propertiesKey}`,
    );
  }

  /** The virtual host's definitions (queues, exchanges, bindings, policies), as RabbitMQ exports them. */
  definitions(): Promise<Record<string, unknown>> {
    return this.request('GET', `/definitions/${this.vh}`);
  }

  importDefinitions(definitions: unknown): Promise<void> {
    return this.request('POST', `/definitions/${this.vh}`, definitions);
  }

  /** Creates or replaces a policy of the virtual host. */
  putPolicy(name: string, body: { pattern: string; definition: Record<string, unknown>; priority?: number; 'apply-to'?: string }): Promise<void> {
    return this.request('PUT', `/policies/${this.vh}/${encodeURIComponent(name)}`, body);
  }
}

/** The default exchange ("") is addressed as amq.default in API paths. */
function exchangePath(name: string): string {
  return name === '' ? 'amq.default' : name;
}
