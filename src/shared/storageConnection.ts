// What a user pastes for Azure Storage (Blobs & Tables): a connection string (account key or
// SAS, or UseDevelopmentStorage=true for Azurite), a blob/account SAS URL, or a blob/storage
// address alone. Shared by main and the renderer; keep it free of Node/Electron imports.

export const DEV_STORAGE_ACCOUNT = 'devstoreaccount1';
export const DEV_STORAGE_BLOB_ENDPOINT = 'http://127.0.0.1:10000/devstoreaccount1';
export const DEV_STORAGE_TABLE_ENDPOINT = 'http://127.0.0.1:10002/devstoreaccount1';

const DEV_BLOB_PORT = '10000';
const DEV_TABLE_PORT = '10002';
const DEFAULT_SUFFIX = 'core.windows.net';
const ACCOUNT_NAME = /^[a-z0-9]{3,24}$/;

const SERVICE_HOST =
  /^([a-z0-9]+)(?:-secondary)?(?:\.z\d+)?(?:\.privatelink)?\.(blob|table|queue|file|dfs)\.([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/;

export type StorageAuthKind = 'key' | 'sas';

export interface BlobStorageConnectionString {
  kind: 'connectionString';
  accountName: string;
  blobEndpoint: string;
  tableEndpoint?: string;
  accountKey?: string;
  sasToken?: string;
  auth: StorageAuthKind;
  emulator: boolean;
}

export interface BlobStorageSasUrl {
  kind: 'sasUrl';
  accountName: string;
  blobEndpoint: string;
  containerName?: string;
  sasToken: string;
  permissions: string;
  expiresOn?: string;
  auth: 'sas';
  emulator?: boolean;
}

export interface BlobStorageHost {
  kind: 'host';
  accountName: string;
  blobEndpoint: string;
  containerName?: string;
  emulator?: boolean;
}

export interface StorageWithoutBlobs {
  kind: 'noBlob';
  accountName: string;
}

export type BlobStorageConnection =
  | BlobStorageConnectionString
  | BlobStorageSasUrl
  | BlobStorageHost
  | StorageWithoutBlobs;

interface ParsedAddress {
  endpoint: string;
  accountName: string;
  service: string;
  rest: string[];
  query: URLSearchParams;
  rawSearch: string;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function isPathStyleHost(host: string): boolean {
  return host === 'localhost' || host.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || !host.includes('.');
}

function readAddress(raw: string, pasted: boolean): ParsedAddress | null {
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
    if (!account && (url.port === DEV_BLOB_PORT || url.port === DEV_TABLE_PORT)) account = DEV_STORAGE_ACCOUNT;
    if (!account) return null;
    if (pasted && url.port !== DEV_BLOB_PORT && url.port !== DEV_TABLE_PORT && account !== DEV_STORAGE_ACCOUNT) return null;
    return {
      endpoint: `${origin}/${account}`,
      accountName: account,
      service: 'path',
      rest: segments.slice(1),
      query: url.searchParams,
      rawSearch: url.search,
    };
  }
  const m = SERVICE_HOST.exec(host);
  if (m) {
    if (!ACCOUNT_NAME.test(m[1])) return null;
    return {
      endpoint: origin,
      accountName: m[1],
      service: m[2],
      rest: segments,
      query: url.searchParams,
      rawSearch: url.search,
    };
  }
  if (pasted) return null;
  const path = url.pathname.replace(/\/+$/, '');
  return {
    endpoint: `${origin}${path}`,
    accountName: host.split('.')[0],
    service: '',
    rest: [],
    query: url.searchParams,
    rawSearch: url.search,
  };
}

function sasWithoutBlobs(query: URLSearchParams): boolean {
  const services = query.get('ss');
  return services !== null && !services.toLowerCase().includes('b');
}

function fromAddress(text: string): BlobStorageConnection | null {
  if (/\s/.test(text)) return null;
  let raw = text;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    const bare = raw.split('/')[0].split('?')[0].toLowerCase();
    if (!SERVICE_HOST.test(bare)) return null;
    raw = `https://${raw}`;
  }
  const addr = readAddress(raw, true);
  if (!addr) return null;
  if (addr.service === 'queue' || addr.service === 'file' || addr.service === 'table') {
    return { kind: 'noBlob', accountName: addr.accountName };
  }
  const hasSas = addr.query.has('sig') && (addr.query.has('sv') || addr.query.has('sp') || addr.query.has('se'));
  const containerName = addr.rest.length === 1 ? addr.rest[0] : undefined;
  const emulator = addr.service === 'path';
  if (hasSas) {
    if (sasWithoutBlobs(addr.query)) return { kind: 'noBlob', accountName: addr.accountName };
    if (addr.rest.length > 1) return null;
    return {
      kind: 'sasUrl',
      accountName: addr.accountName,
      blobEndpoint: addr.endpoint,
      ...(containerName ? { containerName } : {}),
      sasToken: addr.rawSearch.replace(/^\?/, ''),
      permissions: (addr.query.get('sp') ?? '').toLowerCase(),
      expiresOn: addr.query.get('se') || undefined,
      auth: 'sas',
      ...(emulator ? { emulator: true } : {}),
    };
  }
  if (addr.rest.length > 1) return null;
  return {
    kind: 'host',
    accountName: addr.accountName,
    blobEndpoint: addr.endpoint,
    ...(containerName ? { containerName } : {}),
    ...(emulator ? { emulator: true } : {}),
  };
}

function readPairs(text: string): Map<string, string> | null {
  const map = new Map<string, string>();
  for (const part of text.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) return null;
    map.set(trimmed.slice(0, eq).trim().toLowerCase(), trimmed.slice(eq + 1).trim());
  }
  return map;
}

function fromConnectionString(text: string): BlobStorageConnection | null {
  const pairs = readPairs(text);
  if (!pairs) return null;

  if (pairs.get('usedevelopmentstorage')?.toLowerCase() === 'true') {
    if (pairs.get('developmentstorageproxyuri')) return null;
    return {
      kind: 'connectionString',
      accountName: DEV_STORAGE_ACCOUNT,
      blobEndpoint: DEV_STORAGE_BLOB_ENDPOINT,
      tableEndpoint: DEV_STORAGE_TABLE_ENDPOINT,
      auth: 'key',
      emulator: true,
    };
  }

  const accountName = pairs.get('accountname')?.toLowerCase() ?? '';
  const accountKey = pairs.get('accountkey') ?? '';
  const sas = pairs.get('sharedaccesssignature') ?? '';
  const blobUrl = pairs.get('blobendpoint') ?? '';
  const tableUrl = pairs.get('tableendpoint') ?? '';
  const queueUrl = pairs.get('queueendpoint') ?? '';
  const fileUrl = pairs.get('fileendpoint') ?? '';

  if (!accountKey && !sas) return null;
  if (sas && sasWithoutBlobs(new URLSearchParams(sas.replace(/^\?/, '')))) {
    return { kind: 'noBlob', accountName: accountName || 'this storage account' };
  }

  const hasExplicitEndpoints = Boolean(blobUrl || tableUrl || queueUrl || fileUrl);
  if (hasExplicitEndpoints && !blobUrl) {
    return { kind: 'noBlob', accountName: accountName || 'this storage account' };
  }

  let blobEndpoint: string;
  let tableEndpoint: string | undefined;
  let resolvedAccount = accountName;
  let emulator = false;

  if (blobUrl) {
    const addr = readAddress(blobUrl, false);
    if (!addr) return null;
    blobEndpoint = addr.endpoint;
    resolvedAccount = resolvedAccount || addr.accountName;
    emulator = addr.service === 'path';
    if (tableUrl) {
      const tAddr = readAddress(tableUrl, false);
      if (tAddr) tableEndpoint = tAddr.endpoint;
    } else if (emulator && addr.accountName === DEV_STORAGE_ACCOUNT) {
      tableEndpoint = DEV_STORAGE_TABLE_ENDPOINT;
    }
  } else {
    if (!ACCOUNT_NAME.test(resolvedAccount)) return null;
    const protocol = (pairs.get('defaultendpointsprotocol') ?? 'https').toLowerCase();
    if (protocol !== 'https' && protocol !== 'http') return null;
    const suffix = (pairs.get('endpointsuffix') ?? DEFAULT_SUFFIX).toLowerCase();
    if (!/^[a-z0-9.-]+$/.test(suffix)) return null;
    blobEndpoint = `${protocol}://${resolvedAccount}.blob.${suffix}`;
    tableEndpoint = `${protocol}://${resolvedAccount}.table.${suffix}`;
  }

  return {
    kind: 'connectionString',
    accountName: resolvedAccount,
    blobEndpoint,
    ...(tableEndpoint ? { tableEndpoint } : {}),
    ...(accountKey ? { accountKey } : {}),
    ...(sas ? { sasToken: sas.replace(/^\?/, '') } : {}),
    auth: accountKey ? 'key' : 'sas',
    emulator,
  };
}

/** Parses a pasted/configured Azure Storage connection string, SAS URL, or endpoint. */
export function parseBlobStorageConnection(raw: string): BlobStorageConnection | null {
  const text = raw.trim();
  if (!text) return null;
  if (text.includes(';') || text.includes('=')) {
    const cs = fromConnectionString(text);
    if (cs) return cs;
  }
  return fromAddress(text);
}

/** Whether a string looks like a storage SAS URL or host specifically for blobs (so it prefers Storage Explorer). */
export function isBlobSpecificInput(raw: string): boolean {
  const parsed = parseBlobStorageConnection(raw);
  if (!parsed) return false;
  if (parsed.kind === 'sasUrl') return true;
  if (parsed.kind === 'connectionString') {
    const pairs = readPairs(raw.trim());
    if (!pairs) return false;
    // If it explicitly has BlobEndpoint and NO QueueEndpoint, or explicitly only blob SAS.
    if (pairs.has('blobendpoint') && !pairs.has('queueendpoint')) return true;
  }
  return false;
}

/** Rights implied by a SAS token's "sp" query parameter for blobs. */
export function blobSasRights(permissions: string): {
  read: boolean;
  list: boolean;
  write: boolean;
  delete: boolean;
} {
  const p = permissions.toLowerCase();
  return {
    read: p.includes('r'),
    list: p.includes('l') || p.includes('r'),
    write: p.includes('w') || p.includes('c') || p.includes('a'),
    delete: p.includes('d'),
  };
}

/** The Azure clouds whose storage hosts an Entra ID token may be sent to. */
const AZURE_STORAGE_SUFFIXES = ['core.windows.net', 'core.chinacloudapi.cn', 'core.usgovcloudapi.net'];

/**
 * The account of an https address of a storage service in an Azure cloud ("contosofn" for
 * https://contosofn.blob.core.windows.net), or null: an Entra ID token for Azure Storage is sent
 * only there, never to an address that merely looks like one (contosofn.blob.example.com).
 */
export function azureStorageAccountOf(endpoint: string, service: 'blob' | 'table' | 'queue'): string | null {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  for (const suffix of AZURE_STORAGE_SUFFIXES) {
    const tail = `.${service}.${suffix}`;
    if (!host.endsWith(tail)) continue;
    const account = host.slice(0, -tail.length);
    if (/^[a-z0-9]{3,24}$/.test(account)) return account;
  }
  return null;
}
