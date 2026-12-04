// Jolokia: JMX over HTTP, as the ActiveMQ Classic and Artemis web consoles
// expose it. Only POST requests, with the Origin header recent versions
// require. Used for listing, counts and administration; message contents
// are always read over AMQP (Jolokia truncates them).
import { errorMessage } from '../engine/util';

const TIMEOUT_MS = 20_000;

export class JolokiaError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The Java exception type, when Jolokia gives it. */
    readonly errorType?: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

interface JolokiaResponse<T> {
  status: number;
  value?: T;
  error?: string;
  error_type?: string;
}

export class Jolokia {
  private readonly origin: string;
  private readonly auth: string;

  constructor(
    readonly url: string,
    username: string,
    password: string,
    /** Product name in messages ("ActiveMQ"). */
    private readonly product: string,
  ) {
    this.origin = new URL(url).origin;
    this.auth = 'Basic ' + Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
  }

  /** What a refusal means, and how to open the access. */
  private accessError(status: number): JolokiaError {
    if (status === 401) {
      return new JolokiaError(`The ${this.product} console refused the user name or password (HTTP 401).`, status);
    }
    return new JolokiaError(
      `The ${this.product} console refused this Jolokia request (HTTP ${status}). Check the console user and password; the user also needs the console's admin role, and jolokia-access.xml must allow this origin (${this.origin}) and operation.`,
      status,
    );
  }

  private async post<T>(body: unknown): Promise<JolokiaResponse<T>> {
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: { authorization: this.auth, 'content-type': 'application/json', origin: this.origin },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const cause = (err as { cause?: unknown }).cause;
      throw new JolokiaError(`Can’t reach the ${this.product} console at ${this.url}: ${errorMessage(cause ?? err)}`, 0, undefined, { cause: err });
    }
    if (res.status === 401 || res.status === 403) throw this.accessError(res.status);
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new JolokiaError(
        res.ok
          ? `${this.url} doesn't answer like Jolokia: check the URL (ActiveMQ Classic: /api/jolokia, Artemis: /console/jolokia).`
          : `The ${this.product} console answered HTTP ${res.status} at ${this.url}.`,
        res.status,
      );
    }
    return json as JolokiaResponse<T>;
  }

  private check<T>(r: JolokiaResponse<T>, what: string): T {
    if (r.status === 200) return r.value as T;
    if (r.status === 401 || r.status === 403) throw this.accessError(r.status);
    throw new JolokiaError(`${what}: ${cleanJavaError(r.error) || `status ${r.status}`}`, r.status, r.error_type);
  }

  /** Attributes of an MBean, or of every MBean a pattern matches (keyed by MBean name). */
  async read<T>(mbean: string, attributes?: string[]): Promise<T> {
    return this.check(await this.post<T>({ type: 'read', mbean, attribute: attributes }), `Reading ${mbean}`);
  }

  /**
   * Attributes of every MBean a pattern matches, keyed by MBean name; empty
   * when none does.
   */
  async readAll<T>(pattern: string, attributes: string[]): Promise<Record<string, T>> {
    const r = await this.post<Record<string, T> | T>({ type: 'read', mbean: pattern, attribute: attributes });
    if (r.status === 404) return {};
    return this.check(r, 'Listing') as Record<string, T>;
  }

  async exec<T>(mbean: string, operation: string, args: unknown[] = []): Promise<T> {
    return this.check(await this.post<T>({ type: 'exec', mbean, operation, arguments: args }), operation.replace(/\(.*$/, ''));
  }

  async search(pattern: string): Promise<string[]> {
    return this.check(await this.post<string[]>({ type: 'search', mbean: pattern }), 'Searching');
  }

  /** Several requests in one round trip; each answer is a value or an error. */
  async bulk<T>(requests: object[]): Promise<({ value: T } | { error: JolokiaError })[]> {
    if (requests.length === 0) return [];
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: { authorization: this.auth, 'content-type': 'application/json', origin: this.origin },
        body: JSON.stringify(requests),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const cause = (err as { cause?: unknown }).cause;
      throw new JolokiaError(`Can’t reach the ${this.product} console at ${this.url}: ${errorMessage(cause ?? err)}`, 0, undefined, { cause: err });
    }
    if (res.status === 401 || res.status === 403) throw this.accessError(res.status);
    const list = (await res.json()) as JolokiaResponse<T>[];
    return list.map((r) => {
      try {
        return { value: this.check(r, 'Request') };
      } catch (err) {
        return { error: err as JolokiaError };
      }
    });
  }
}

/** "java.lang.Exception : AMQ229017: Queue x does not exist" → "Queue x does not exist". */
export function cleanJavaError(error: string | undefined): string {
  if (!error) return '';
  return error
    .replace(/^[\w.$]+(Exception|Error)\s*:\s*/g, '')
    .replace(/^[\w.$]+(Exception|Error)\s*:\s*/g, '')
    .replace(/^AMQ\d+:\s*/, '')
    .trim();
}

/** The value of `key` in an MBean name ("…,destinationName=orders,…" → "orders"), unquoted. */
export function mbeanKey(name: string, key: string): string | undefined {
  const domainEnd = name.indexOf(':');
  const props = name.slice(domainEnd + 1);
  // Values may be quoted (Artemis), and quoted values may hold commas.
  const re = /([^=,]+)=("(?:[^"\\]|\\.)*"|[^,]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(props))) {
    if (m[1] === key) {
      const v = m[2];
      return v.startsWith('"') ? v.slice(1, -1).replace(/\\(.)/g, '$1') : v;
    }
  }
  return undefined;
}

/** A value for an MBean name pattern: quoted (Artemis style) with its specials escaped. */
export function quoteMbeanValue(value: string): string {
  return `"${value.replace(/[\\"*?]/g, (c) => `\\${c}`)}"`;
}
