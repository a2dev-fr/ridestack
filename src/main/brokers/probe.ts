// Asks a server which broker it is, for an AMQP address pasted on the start
// page: RabbitMQ, ActiveMQ Classic and Artemis all speak AMQP on port 5672.
//
// 1. Send the AMQP 0-9-1 protocol header. RabbitMQ answers with
//    Connection.Start, whose server properties name the product and version.
//    AMQP 1.0 brokers answer with the header of the protocol they speak.
// 2. For an AMQP 1.0 broker, open a connection (with the credentials of the
//    URL, if any): its open frame names the product. Without credentials an
//    Artemis or ActiveMQ that refuses anonymous logins stays "AMQP 1.0".
// 3. Look for the management API or the web console on their usual ports.
// Nothing is read or sent besides the protocol handshakes.
import net from 'node:net';
import tls from 'node:tls';
import type { BrokerKind, ProbeResult } from '../../shared/types';
import { AmqpClient } from './amqp10/client';
import { errorMessage } from './engine/util';

const TIMEOUT_MS = 5000;
const HTTP_TIMEOUT_MS = 2500;
const AMQP_091_HEADER = Buffer.from([0x41, 0x4d, 0x51, 0x50, 0, 0, 9, 1]);

type Handshake =
  | { kind: 'amqp091'; product?: string; version?: string }
  | { kind: 'amqp10' }
  | { kind: 'unknown' };

/** Reads one field-table value at `at`; returns the value (strings only) and the next offset. */
function readValue(buf: Buffer, at: number): { value?: string; next: number } {
  const type = String.fromCharCode(buf[at]);
  const p = at + 1;
  switch (type) {
    case 'S':
    case 'x': {
      const len = buf.readUInt32BE(p);
      return { value: type === 'S' ? buf.toString('utf8', p + 4, p + 4 + len) : undefined, next: p + 4 + len };
    }
    case 'F':
    case 'A':
      return { next: p + 4 + buf.readUInt32BE(p) };
    case 't':
    case 'b':
    case 'B':
      return { next: p + 1 };
    case 's':
    case 'u':
      return { next: p + 2 };
    case 'I':
    case 'i':
    case 'f':
      return { next: p + 4 };
    case 'D':
      return { next: p + 5 };
    case 'l':
    case 'L':
    case 'd':
    case 'T':
      return { next: p + 8 };
    case 'V':
      return { next: p };
    default:
      throw new Error(`unknown field type ${type}`);
  }
}

/** Product and version from a Connection.Start frame (best effort). */
function startProperties(frame: Buffer): { product?: string; version?: string } {
  try {
    // type(1) channel(2) size(4) class(2) method(2) major(1) minor(1) table(4 + n)
    const tableSize = frame.readUInt32BE(13);
    const end = 17 + tableSize;
    const out: Record<string, string> = {};
    let at = 17;
    while (at < end && at < frame.length) {
      const keyLen = frame[at];
      const key = frame.toString('utf8', at + 1, at + 1 + keyLen);
      const { value, next } = readValue(frame, at + 1 + keyLen);
      if (value !== undefined) out[key] = value;
      at = next;
    }
    return { product: out.product, version: out.version };
  } catch {
    return {};
  }
}

function handshake(host: string, port: number, useTls: boolean): Promise<Handshake> {
  return new Promise((resolve, reject) => {
    const socket = useTls
      ? tls.connect({ host, port, servername: host, rejectUnauthorized: false })
      : net.connect({ host, port });
    let data = Buffer.alloc(0);
    const done = (fn: () => void): void => {
      clearTimeout(timer);
      socket.destroy();
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new Error(`no answer from ${host}:${port}`))), TIMEOUT_MS);
    socket.once(useTls ? 'secureConnect' : 'connect', () => socket.write(AMQP_091_HEADER));
    socket.on('data', (chunk: Buffer) => {
      data = Buffer.concat([data, chunk]);
      if (data.length >= 8 && data.toString('ascii', 0, 4) === 'AMQP') {
        // Our header refused: the broker gave the one it speaks (1.0, 1.0 SASL or TLS).
        done(() => resolve(data[5] === 1 || data[4] !== 0 ? { kind: 'amqp10' } : { kind: 'unknown' }));
        return;
      }
      if (data.length >= 7 && data[0] === 1) {
        const size = data.readUInt32BE(3);
        if (data.length >= 8 + size) done(() => resolve({ kind: 'amqp091', ...startProperties(data) }));
      }
    });
    socket.on('error', (err) => done(() => reject(err)));
    socket.on('close', () => done(() => resolve({ kind: 'unknown' })));
  });
}

function brokerOf(product: string | undefined): BrokerKind | undefined {
  if (!product) return undefined;
  if (/rabbit/i.test(product)) return 'rabbitmq';
  if (/artemis/i.test(product)) return 'artemis';
  if (/activemq/i.test(product)) return 'activemq';
  return undefined;
}

/** The first URL that answers like the expected HTTP API (any status but a network error or 404). */
async function firstAnswering(urls: string[]): Promise<string | undefined> {
  for (const url of urls) {
    try {
      const res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
      if (res.status !== 404) return url;
    } catch {
      // Nothing there.
    }
  }
  return undefined;
}

const unique = (xs: number[]): number[] => [...new Set(xs)];

export async function probeAmqp(urlText: string): Promise<ProbeResult> {
  let u: URL;
  try {
    u = new URL(urlText.trim());
  } catch {
    return { error: 'This is not a valid AMQP address.' };
  }
  const useTls = u.protocol === 'amqps:';
  if (!useTls && u.protocol !== 'amqp:') return { error: 'An AMQP address starts with amqp:// or amqps://.' };
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const port = Number(u.port) || (useTls ? 5671 : 5672);
  const http = useTls ? 'https' : 'http';

  let hs: Handshake;
  try {
    hs = await handshake(host, port, useTls);
  } catch (err) {
    return { error: `Nothing answers on ${host}:${port} (${errorMessage(err)}).` };
  }

  if (hs.kind === 'amqp091') {
    const broker = brokerOf(hs.product) ?? 'rabbitmq';
    // The management API: next to the AMQP port the way Docker setups often map it, or its default.
    const managementUrl = await firstAnswering(
      unique([port + 10000, useTls ? 15671 : 15672]).map((p) => `${http}://${host}:${p}/api/overview`),
    );
    return {
      broker,
      product: hs.product ?? 'RabbitMQ',
      version: hs.version,
      protocol: 'AMQP 0-9-1',
      managementUrl: managementUrl?.replace(/\/api\/overview$/, ''),
    };
  }
  if (hs.kind === 'unknown') return { error: `${host}:${port} answered, but not in AMQP.` };

  // AMQP 1.0: the open frame names the broker, once logged in.
  let product: string | undefined;
  let version: string | undefined;
  const client = new AmqpClient(
    {
      url: `${u.protocol}//${u.host}`,
      username: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
    },
    'the broker',
  );
  try {
    await client.connection();
    const p = client.serverProperties;
    product = typeof p.product === 'string' ? p.product : undefined;
    version = typeof p.version === 'string' ? p.version : undefined;
  } catch {
    // Credentials needed: the protocol is all that is known.
  } finally {
    await client.dispose().catch(() => undefined);
  }
  const broker = brokerOf(product);
  const consolePath = broker === 'artemis' ? '/console/jolokia' : '/api/jolokia';
  const consoleUrl =
    broker === undefined
      ? undefined
      : await firstAnswering([`${http}://${host}:8161${consolePath}`]);
  return { broker, product, version, protocol: 'AMQP 1.0', consoleUrl };
}
