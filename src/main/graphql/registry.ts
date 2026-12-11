// A GraphQL connection's schema registry (design canvas « Ridestack — Module GraphQL », decision
// 22A, lot ⑤): Nitro first, then Apollo GraphOS and GraphQL Hive, read and never published. The
// link (which registry, its address, the API and the stage) and its key are kept per saved
// connection in a sealed store, encrypted with the OS keystore like the connections' own secrets;
// a computer that can't encrypt keeps no key. The key goes to the registry's own address only
// (redirects refused, Electron's net.fetch), never to the window, an assistant or a report.
import { net } from 'electron';
import type { GraphqlRegistryInput, GraphqlRegistryView } from '../../shared/types';
import type { TrustedManifest } from '../../shared/gqlPersisted';
import {
  checkRegistryLink,
  clientsAsTrusted,
  endpointOf,
  maskedKey,
  readRegistryClients,
  readRegistrySchema,
  readRegistryUsage,
  readRegistryVersions,
  registryError,
  registryRequest,
  REGISTRY_NAMES,
  type RegistryClient,
  type RegistryLink,
  type RegistryVersion,
  type RegistryWhat,
} from '../../shared/gqlRegistry';
import { BrokerError } from '../brokers/engine/errors';
import { canEncrypt } from '../services/secretBox';
import { sealedStore, type SealedStore } from '../sql/sealedStore';

interface Held {
  link: RegistryLink;
  key: string;
}

let store: SealedStore<Record<string, Held>> | null = null;
const registries = (): SealedStore<Record<string, Held>> => (store ??= sealedStore<Record<string, Held>>('gql-registry', () => ({})));

/** A registry answer this big is refused (a schema with its versions stays well under). */
const MAX_ANSWER = 40 * 1024 * 1024;
const TIMEOUT_S = 30;
/** What was read, kept a while (a type page asks for usage as it opens). */
const CACHE_MS = 2 * 60_000;

const viewOf = (h: Held): GraphqlRegistryView => ({ kind: h.link.kind, ...(h.link.endpoint ? { endpoint: h.link.endpoint } : {}), api: h.link.api, stage: h.link.stage, key: maskedKey(h.key) });

export async function registryOf(savedId: string): Promise<GraphqlRegistryView | null> {
  const h = (await registries().read())[savedId];
  return h ? viewOf(h) : null;
}

export async function hasRegistry(savedId: string | undefined): Promise<boolean> {
  return !!savedId && !!(await registries().read())[savedId];
}

/** Links a saved connection to its registry. The key is kept when the window leaves it empty (editing). */
export async function setRegistry(savedId: string, input: GraphqlRegistryInput): Promise<GraphqlRegistryView> {
  const link = checkRegistryLink(input);
  if ('error' in link) throw new BrokerError(link.error, 'refused');
  const key = typeof input?.key === 'string' ? input.key.trim() : '';
  if (key.length > 4096 || /\s/.test(key)) throw new BrokerError('The key is one word, without spaces.', 'refused');
  if (!canEncrypt()) throw new BrokerError('This computer can’t encrypt secrets (no keystore): Ridestack keeps no registry key in clear.', 'refused');
  cache.delete(savedId);
  return registries().change((all) => {
    const before = all[savedId];
    const kept = key || before?.key;
    if (!kept) throw new BrokerError(`Give the registry’s key: ${REGISTRY_NAMES[link.kind]} reads nothing without one.`, 'refused');
    all[savedId] = { link, key: kept };
    return viewOf(all[savedId]);
  });
}

export async function dropRegistry(savedId: string): Promise<null> {
  cache.delete(savedId);
  await registries().change((all) => {
    delete all[savedId];
  });
  return null;
}

/** A saved connection went: its registry key goes with it. */
export function forgetRegistry(savedId: string): void {
  void dropRegistry(savedId).catch(() => undefined);
}

async function held(savedId: string | undefined): Promise<Held> {
  const h = savedId ? (await registries().read())[savedId] : undefined;
  if (!h) throw new BrokerError(savedId ? 'This connection has no registry: link one in its settings (Registry).' : 'A connection used once has no registry: save it first.', 'refused');
  return h;
}

const cache = new Map<string, Map<string, { at: number; value: unknown }>>();

/** One request to the registry, its answer as JSON; refusals in the registry's words. */
async function ask(h: Held, what: RegistryWhat, extra: { type?: string; fields?: readonly string[] } = {}): Promise<unknown> {
  const req = registryRequest(h.link, what, extra);
  const url = endpointOf(h.link);
  const host = new URL(url).host;
  let res: Response;
  try {
    res = await net.fetch(url, {
      method: 'POST',
      headers: { ...req.headers, [req.keyHeader]: `${req.keyPrefix}${h.key}` },
      body: JSON.stringify(req.body),
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_S * 1000),
    });
  } catch (err) {
    if ((err as Error)?.name === 'TimeoutError') throw new BrokerError(`${host} didn’t answer within ${TIMEOUT_S} s.`, 'timeout', { cause: err });
    throw new BrokerError(`Couldn’t reach the registry at ${host}: ${(err as Error)?.message ?? String(err)}`, 'network', { cause: err });
  }
  if (res.status >= 300 && res.status < 400) throw new BrokerError(`The registry at ${host} redirects elsewhere (HTTP ${res.status}): Ridestack doesn’t follow, the key stays here.`, 'refused');
  const length = Number(res.headers.get('content-length') ?? 0);
  if (length > MAX_ANSWER) throw new BrokerError('The registry’s answer is over 40 MB.', 'refused');
  const text = await res.text();
  if (text.length > MAX_ANSWER) throw new BrokerError('The registry’s answer is over 40 MB.', 'refused');
  const problem = registryError(res.status, text);
  if (problem) throw new BrokerError(problem, res.status === 401 || res.status === 403 ? 'auth' : res.status === 429 ? 'busy' : res.status === 404 ? 'notFound' : 'refused');
  return JSON.parse(text) as unknown;
}

async function cached<T>(savedId: string, key: string, work: () => Promise<T>, again = false): Promise<T> {
  const mine = cache.get(savedId) ?? new Map<string, { at: number; value: unknown }>();
  cache.set(savedId, mine);
  const hit = mine.get(key);
  if (!again && hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
  const value = await work();
  mine.set(key, { at: Date.now(), value });
  return value;
}

const orThrow = <T>(v: T | { error: string }): T => {
  if (v && typeof v === 'object' && 'error' in (v as object) && typeof (v as { error: unknown }).error === 'string') throw new BrokerError((v as { error: string }).error, 'notFound');
  return v as T;
};

/** The stage's schema. */
export async function registrySchema(savedId: string | undefined): Promise<{ version: RegistryVersion; link: RegistryLink }> {
  const h = await held(savedId);
  const version = await cached(savedId!, 'schema', async () => orThrow(readRegistrySchema(h.link.kind, await ask(h, 'schema'))), true);
  return { version, link: h.link };
}

/** The stage's last versions, newest first. */
export async function registryVersions(savedId: string | undefined): Promise<{ versions: RegistryVersion[]; link: RegistryLink }> {
  const h = await held(savedId);
  const versions = await cached(savedId!, 'versions', async () => orThrow(readRegistryVersions(h.link.kind, await ask(h, 'versions'))));
  return { versions, link: h.link };
}

/** The published clients. */
export async function registryClients(savedId: string | undefined): Promise<{ clients: RegistryClient[]; link: RegistryLink }> {
  const h = await held(savedId);
  const clients = await cached(savedId!, 'clients', async () => orThrow(readRegistryClients(h.link.kind, await ask(h, 'clients'))), true);
  return { clients, link: h.link };
}

/** A type's fields' requests in production. */
export async function registryUsage(savedId: string | undefined, type: unknown, fields: unknown): Promise<Record<string, number>> {
  if (typeof type !== 'string' || !/^[_A-Za-z][_0-9A-Za-z]*$/.test(type)) throw new BrokerError('Not a type name.', 'bug');
  const names = (Array.isArray(fields) ? fields : []).filter((f): f is string => typeof f === 'string' && /^[_A-Za-z][_0-9A-Za-z]*$/.test(f)).slice(0, 60);
  const h = await held(savedId);
  return cached(savedId!, `usage:${type}`, async () => orThrow(readRegistryUsage(h.link.kind, await ask(h, 'usage', { type, fields: names }), type, names)));
}

/** The published clients as a trusted manifest: GraphOS's list goes like Apollo's, Nitro's and Hive's by id. */
export function registryManifestLoader(savedId: string): () => Promise<TrustedManifest> {
  return async () => {
    const { clients, link } = await registryClients(savedId);
    return { format: link.kind === 'graphos' ? 'apollo' : 'relay', operations: clientsAsTrusted(clients) };
  };
}
