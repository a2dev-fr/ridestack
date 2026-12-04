// What a user pastes for an Azure Storage account's queues: a connection string (with its
// account key or a SAS), a SAS URL (the account's or a queue's), or the queue service's
// address alone. Shared by main and the renderer, and tested on its own
// (tests/queueStorageConnection.test.mjs): keep it free of imports.

/** Azurite's account, and where it serves its queues (the "UseDevelopmentStorage=true" string). */
export const DEV_STORAGE_ACCOUNT = 'devstoreaccount1';
export const DEV_STORAGE_QUEUE_ENDPOINT = 'http://127.0.0.1:10001/devstoreaccount1';

/** Azurite's queue port: an address on it may leave the account out. */
const DEV_QUEUE_PORT = '10001';

/** The public cloud's suffix, when a connection string gives none. */
const DEFAULT_SUFFIX = 'core.windows.net';

/** A storage account's name: 3 to 24 lowercase letters and digits. */
const ACCOUNT_NAME = /^[a-z0-9]{3,24}$/;

/**
 * A storage service's host: "<account>.queue.core.windows.net", also "-secondary" (the
 * read-only copy), Azure DNS zone endpoints ("<account>.z12.queue.storage.azure.net") and
 * private links. The suffix is kept as it is (sovereign clouds: "core.chinacloudapi.cn").
 */
const SERVICE_HOST = /^([a-z0-9]+)(?:-secondary)?(?:\.z\d+)?(?:\.privatelink)?\.(queue|blob|table|file|dfs)\.([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/;

/** A connection string's account key. */
export type StorageAuth = 'key' | 'sas';

/** A connection string: "DefaultEndpointsProtocol=https;AccountName=…;AccountKey=…", "UseDevelopmentStorage=true"… */
export interface StorageConnectionString {
  kind: 'connectionString';
  accountName: string;
  /** "https://contoso.queue.core.windows.net", without a final slash. */
  queueEndpoint: string;
  /** An account key, or a shared access signature. */
  auth: StorageAuth;
  /** Azurite: "UseDevelopmentStorage=true", or queues served at a path-style address (127.0.0.1:10001/devstoreaccount1). */
  emulator: boolean;
}

/** A SAS URL: the account's ("https://contoso.queue.core.windows.net/?sv=…&sig=…") or one queue's (".../orders?…"). */
export interface StorageSasUrl {
  kind: 'sasUrl';
  accountName: string;
  queueEndpoint: string;
  /** The queue a queue's SAS names. */
  queueName?: string;
  /** Its "sp" letters, as given: "rwdlacup", "rap"… (sasRights reads them). */
  permissions: string;
  /** Its "se", as given: "2026-12-31T00:00:00Z". */
  expiresOn?: string;
  auth: 'sas';
  emulator?: boolean;
}

/** The queue service's address alone ("contoso.queue.core.windows.net"): an account named without a key. */
export interface StorageHost {
  kind: 'host';
  accountName: string;
  queueEndpoint: string;
  /** The queue a queue's address names ("https://contoso.queue.core.windows.net/orders"). */
  queueName?: string;
  /** Azurite's address: "http://127.0.0.1:10001/devstoreaccount1". */
  emulator?: boolean;
}

/** A storage account that doesn't give its queues: a connection string or SAS for its blobs only, a blob address… */
export interface StorageWithoutQueues {
  kind: 'noQueue';
  accountName: string;
}

export type StorageConnection = StorageConnectionString | StorageSasUrl | StorageHost | StorageWithoutQueues;

/** An address of a storage account, read. */
interface StorageAddress {
  /** Where its service is: "https://contoso.queue.core.windows.net", "http://127.0.0.1:10001/devstoreaccount1". */
  endpoint: string;
  accountName: string;
  /** The service its host names ('queue', 'blob'…), 'path' for Azurite's path-style address, '' for any other host. */
  service: string;
  /** The path after the endpoint, decoded. */
  rest: string[];
  query: URLSearchParams;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Hosts Azurite is reached at, which name the account in the path: an IP address, localhost, a container's name. */
function isPathStyleHost(host: string): boolean {
  return host === 'localhost' || host.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || !host.includes('.');
}

/**
 * An address of a storage account. A pasted one (`pasted`) must be one Azure or Azurite
 * serves: a service's host, or a path-style address on Azurite's queue port or naming
 * its account. One a connection string lists can be any host (a custom domain, a proxy):
 * its account is then the host's first label, as the Azure SDK reads it.
 */
function readAddress(raw: string, pasted: boolean): StorageAddress | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  const origin = `${url.protocol}//${url.host.toLowerCase()}`;
  const segments = url.pathname.split('/').filter(Boolean).map(decodeSegment);
  if (isPathStyleHost(host)) {
    let account = segments[0]?.toLowerCase();
    if (!account && url.port === DEV_QUEUE_PORT) account = DEV_STORAGE_ACCOUNT;
    if (!account) return null;
    if (pasted && url.port !== DEV_QUEUE_PORT && account !== DEV_STORAGE_ACCOUNT) return null;
    return { endpoint: `${origin}/${account}`, accountName: account, service: 'path', rest: segments.slice(1), query: url.searchParams };
  }
  const m = SERVICE_HOST.exec(host);
  if (m) {
    if (!ACCOUNT_NAME.test(m[1])) return null;
    return { endpoint: origin, accountName: m[1], service: m[2], rest: segments, query: url.searchParams };
  }
  if (pasted) return null;
  const path = url.pathname.replace(/\/+$/, '');
  return { endpoint: `${origin}${path}`, accountName: host.split('.')[0], service: '', rest: [], query: url.searchParams };
}

/** The queue a path names: none, "orders" or "orders/messages"; false for any other path. */
function queueIn(rest: string[]): string | undefined | false {
  if (rest.length === 0) return undefined;
  if (rest.length === 1 || (rest.length === 2 && rest[1].toLowerCase() === 'messages')) return rest[0];
  return false;
}

/** Whether a SAS (its query) leaves the queue service out: an account SAS whose "ss" has no "q". */
function sasWithoutQueues(query: URLSearchParams): boolean {
  const services = query.get('ss');
  return services !== null && !services.toLowerCase().includes('q');
}

function fromAddress(text: string): StorageConnection | null {
  if (/\s/.test(text)) return null;
  let raw = text;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    // A host without its scheme: Azure serves https, Azurite http.
    const host = raw.split(/[/?#]/)[0].replace(/:\d+$/, '').toLowerCase();
    raw = `${isPathStyleHost(host) ? 'http' : 'https'}://${raw}`;
  }
  const address = readAddress(raw, true);
  if (!address) return null;
  const { accountName, query } = address;
  if (address.service !== 'queue' && address.service !== 'path') return { kind: 'noQueue', accountName };
  const queueName = queueIn(address.rest);
  if (queueName === false) return null;
  const emulator = address.service === 'path';
  const queue = queueName ? { queueName } : {};
  const azurite = emulator ? { emulator: true } : {};
  if (query.get('sig')) {
    if (sasWithoutQueues(query)) return { kind: 'noQueue', accountName };
    const expiresOn = query.get('se');
    return {
      kind: 'sasUrl',
      accountName,
      queueEndpoint: address.endpoint,
      ...queue,
      permissions: query.get('sp') ?? '',
      ...(expiresOn ? { expiresOn } : {}),
      auth: 'sas',
      ...azurite,
    };
  }
  // A query without a signature isn't an address to connect to (a SAS cut short, an API call).
  if ([...query.keys()].length > 0) return null;
  return { kind: 'host', accountName, queueEndpoint: address.endpoint, ...queue, ...azurite };
}

/** A connection string's settings, by lowercase key; null when a part isn't "key=value". */
function readPairs(text: string): Map<string, string> | null {
  const pairs = new Map<string, string>();
  for (const part of text.split(';')) {
    const p = part.trim();
    if (!p) continue;
    const eq = p.indexOf('=');
    if (eq <= 0) return null;
    pairs.set(p.slice(0, eq).trim().toLowerCase(), p.slice(eq + 1).trim());
  }
  return pairs;
}

/** Keys only a storage account's connection string has (a SAS alone is also Service Bus'). */
const STORAGE_KEYS = [
  'accountname',
  'accountkey',
  'usedevelopmentstorage',
  'defaultendpointsprotocol',
  'endpointsuffix',
  'queueendpoint',
  'blobendpoint',
  'tableendpoint',
  'fileendpoint',
];

/** Keys of Service Bus, Event Hubs and other services' connection strings. */
const OTHER_SERVICE_KEYS = ['endpoint', 'sharedaccesskeyname', 'sharedaccesskey', 'entitypath'];

const ENDPOINT_KEYS = ['queueendpoint', 'blobendpoint', 'tableendpoint', 'fileendpoint'];

function fromConnectionString(text: string): StorageConnection | null {
  const pairs = readPairs(text);
  if (!pairs) return null;
  if (OTHER_SERVICE_KEYS.some((k) => pairs.has(k)) || !STORAGE_KEYS.some((k) => pairs.has(k))) return null;

  if (pairs.get('usedevelopmentstorage')?.toLowerCase() === 'true') {
    // As .NET reads it: the proxy's scheme and host, Azurite's queue port and account.
    const proxy = pairs.get('developmentstorageproxyuri');
    let queueEndpoint = DEV_STORAGE_QUEUE_ENDPOINT;
    if (proxy) {
      let url: URL;
      try {
        url = new URL(proxy);
      } catch {
        return null;
      }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
      queueEndpoint = `${url.protocol}//${url.hostname.toLowerCase()}:${DEV_QUEUE_PORT}/${DEV_STORAGE_ACCOUNT}`;
    }
    return { kind: 'connectionString', accountName: DEV_STORAGE_ACCOUNT, queueEndpoint, auth: 'key', emulator: true };
  }

  const protocol = (pairs.get('defaultendpointsprotocol') || 'https').toLowerCase();
  if (protocol !== 'https' && protocol !== 'http') return null;
  const suffix = (pairs.get('endpointsuffix') || DEFAULT_SUFFIX).toLowerCase().replace(/^\.+|\.+$/g, '');
  const sas = pairs.get('sharedaccesssignature');
  const auth: StorageAuth | undefined = pairs.get('accountkey') ? 'key' : sas ? 'sas' : undefined;
  let accountName = (pairs.get('accountname') ?? '').toLowerCase();

  let queueEndpoint: string | undefined;
  let emulator = false;
  const explicit = pairs.get('queueendpoint');
  if (explicit) {
    const address = readAddress(explicit, false);
    if (!address) return null;
    queueEndpoint = address.endpoint;
    emulator = address.service === 'path';
    accountName ||= address.accountName;
  } else if (accountName && (!ENDPOINT_KEYS.some((k) => pairs.get(k)) || pairs.has('defaultendpointsprotocol'))) {
    // No endpoint listed, or a protocol for those not listed: the queues' address is built.
    queueEndpoint = `${protocol}://${accountName}.queue.${suffix}`;
  }

  if (!queueEndpoint || (sas && sasWithoutQueues(new URLSearchParams(sas.replace(/^\?/, ''))))) {
    // An account whose endpoints are listed without the queues', or whose SAS leaves them out.
    for (const key of ENDPOINT_KEYS) {
      if (accountName) break;
      const value = pairs.get(key);
      if (value) accountName = readAddress(value, false)?.accountName ?? '';
    }
    return accountName ? { kind: 'noQueue', accountName } : null;
  }
  if (!accountName) return null;
  if (!auth) {
    // An account named without a key.
    if (!ACCOUNT_NAME.test(accountName)) return null;
    return { kind: 'host', accountName, queueEndpoint, ...(emulator ? { emulator: true } : {}) };
  }
  return { kind: 'connectionString', accountName, queueEndpoint, auth, emulator };
}

/**
 * What a pasted text gives of a storage account's queues: a connection string, a SAS URL,
 * the queue service's address alone, or an account that doesn't give its queues (noQueue).
 * Keys are read whatever their case, values trimmed. Null when the text isn't a storage
 * account's (a Service Bus connection string, an amqp:// address, any other text).
 */
export function parseStorageConnection(text: string): StorageConnection | null {
  const t = text.trim();
  if (!t) return null;
  // An address: a scheme, a host alone, or a host and a query ("contoso.queue…/?sv=…&sig=…").
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || !t.includes('=') || /^[^=;\s]+\?/.test(t)) return fromAddress(t);
  return fromConnectionString(t);
}

/** Whether a text holds a storage secret (an account key, a SAS, a URL's signature): the start page masks it. */
export function holdsStorageSecret(text: string): boolean {
  return /AccountKey\s*=/i.test(text) || /SharedAccessSignature\s*=/i.test(text) || /(?:^|[?&;\s])sig=/i.test(text);
}

/** What a SAS's "sp" letters allow. */
export interface SasRights {
  read: boolean;
  add: boolean;
  update: boolean;
  process: boolean;
  delete: boolean;
  list: boolean;
  create: boolean;
  write: boolean;
}

/**
 * The rights of a SAS's "sp" letters: r read (peek), a add, u update, p process (get and
 * delete), d delete, l list, c create, w write. Other letters (blobs' and files') are left out.
 */
export function sasRights(permissions: string): SasRights {
  const p = permissions.toLowerCase();
  return {
    read: p.includes('r'),
    add: p.includes('a'),
    update: p.includes('u'),
    process: p.includes('p'),
    delete: p.includes('d'),
    list: p.includes('l'),
    create: p.includes('c'),
    write: p.includes('w'),
  };
}

/** The text with its account keys, SAS and signatures replaced by "…", for logs and summaries. */
export function redactStorageSecret(text: string): string {
  return text
    .replace(/(AccountKey\s*=\s*)[^;\s"']+/gi, '$1…')
    .replace(/(SharedAccessSignature\s*=\s*)[^;\s"']+/gi, '$1…')
    .replace(/((?:^|[?&;\s])sig=)[^&;\s"'#]+/gi, '$1…');
}
