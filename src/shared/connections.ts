// Connection secrets per broker: checking them, what may be shown of them,
// and recognizing a pasted one. Shared by the renderer (forms, the start
// page) and main (before saving or connecting). Keep this file free of
// Node/Electron imports.
import type {
  ActiveMqSecret,
  BrokerKind,
  ConnectionCheckStep,
  ConnectionSecret,
  QueueStorageEntraSecret,
  QueueStorageSecret,
  RabbitMqSecret,
  ServiceBusEntraSecret,
  StorageEntraSecret,
  StorageSecret,
} from './types';
import { looksLikeConnectionString, parseConnectionString, shortHostName } from './connectionString';
import {
  FEATURE_ENTRA,
  FEATURE_GRAPHQL,
  FEATURE_LOCAL_BROKERS,
  FEATURE_OTHER_BROKERS,
  FEATURE_QUEUE_STORAGE,
  FEATURE_SQL,
  FEATURE_STORAGE_EXPLORER,
} from './features';
import { cleanTenant, parseNamespaceAddress } from './entra';
import { isNamespaceResourceId, isStorageAccountResourceId } from './azure';
import { parseStorageConnection } from './queueStorageConnection';
import { azureStorageAccountOf, parseBlobStorageConnection } from './storageConnection';
import { checkPostgresSecret, checkSqlServerSecret, summarizeSql } from './sqlConnection';
import { checkGraphqlSecret, summarizeGraphql } from './gqlPaste';

/** Product names, for pickers and labels. */
export const BROKER_NAMES: Record<BrokerKind, string> = {
  servicebus: 'Azure Service Bus',
  rabbitmq: 'RabbitMQ',
  activemq: 'ActiveMQ Classic',
  artemis: 'Apache Artemis',
  queuestorage: 'Azure Queue Storage',
  storage: 'Azure Storage',
  sqlserver: 'SQL Server',
  postgres: 'PostgreSQL',
  graphql: 'GraphQL API',
};

/** Brokers a connection can be added for, in the order the picker lists them. */
export const BROKER_KINDS: readonly BrokerKind[] = ['servicebus', 'queuestorage', 'storage', 'rabbitmq', 'activemq', 'artemis', 'sqlserver', 'postgres', 'graphql'];

/**
 * Whether this build connects to a broker: Service Bus, plus Azure Queue Storage with its own
 * feature (`queueStorage`), Azure Storage Explorer (`storageExplorer`), and RabbitMQ, ActiveMQ and Artemis with `otherBrokers`.
 */
export function brokerAvailable(kind: BrokerKind): boolean {
  if (kind === 'servicebus') return true;
  if (kind === 'queuestorage') return FEATURE_QUEUE_STORAGE;
  if (kind === 'storage') return FEATURE_STORAGE_EXPLORER;
  if (kind === 'sqlserver' || kind === 'postgres') return FEATURE_SQL;
  if (kind === 'graphql') return FEATURE_GRAPHQL;
  return FEATURE_OTHER_BROKERS;
}

/** Refuses a broker this build doesn't connect to, in words meant for the user. */
export function requireBrokerAvailable(kind: BrokerKind): void {
  if (!brokerAvailable(kind)) throw new Error(`${BROKER_NAMES[kind]} connections come in a later version of Ridestack.`);
}

/** Said when a saved local broker is opened by a build without local brokers. */
export const LOCAL_BROKERS_LATER = 'Local brokers come in a later version of Ridestack.';

/** Said when a connection that signs in with Entra ID is used by a build without it. */
export const ENTRA_LATER = 'Signing in with Microsoft Entra ID comes in a later version of Ridestack.';

/**
 * Why this build can't open a saved connection, or null when it can: one saved by
 * a build that had local brokers, the other brokers or Entra ID (a pre-release).
 * Shown as Soon, never connected.
 */
export function comingLater(c: { broker: BrokerKind; local?: unknown; account?: unknown }): string | null {
  if (c.local && !FEATURE_LOCAL_BROKERS) return LOCAL_BROKERS_LATER;
  if (c.account && !FEATURE_ENTRA) return ENTRA_LATER;
  if (!brokerAvailable(c.broker)) return `${BROKER_NAMES[c.broker]} connections come in a later version of Ridestack.`;
  return null;
}

/**
 * The checks the connection form runs for each broker, in order; the last
 * one (inventory) waits for the one before it.
 */
export const CHECK_STEPS: Record<BrokerKind, ConnectionCheckStep[]> = {
  servicebus: ['login', 'inventory'],
  rabbitmq: ['login', 'messages', 'inventory'],
  activemq: ['messages', 'console', 'inventory'],
  artemis: ['messages', 'console', 'inventory'],
  queuestorage: ['login', 'inventory'],
  storage: ['login', 'inventory'],
  // The SQL connection dialog runs its own checks (sqlCheck).
  sqlserver: [],
  postgres: [],
  // The GraphQL gate runs its own probe (gqlProbe).
  graphql: [],
};

/** What a secret says that may be shown: where it connects and a name for it. */
export interface ConnectionSummary {
  /** Host (and port when not the default), never a key or password. */
  endpoint: string;
  /** Suggested label: the namespace, the host… */
  name: string;
}

/** "host:port" of a URL, without the port when it is the scheme's default. */
function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.host || null;
  } catch {
    return null;
  }
}

export function summarizeSecret(secret: ConnectionSecret): ConnectionSummary | null {
  switch (secret.broker) {
    case 'servicebus': {
      if (secret.auth === 'entra') return { endpoint: secret.namespace, name: secret.namespace.split('.')[0] };
      const parsed = parseConnectionString(secret.connectionString);
      return parsed ? { endpoint: parsed.endpoint, name: parsed.namespace } : null;
    }
    case 'rabbitmq': {
      const host = hostOf(secret.amqpUrl) ?? hostOf(secret.managementUrl);
      if (!host) return null;
      const vhost = secret.vhost && secret.vhost !== '/' ? `/${secret.vhost}` : '';
      return { endpoint: `${host}${vhost}`, name: shortHostName(host) };
    }
    case 'activemq':
    case 'artemis': {
      const host = hostOf(secret.amqpUrl) ?? hostOf(secret.jolokiaUrl);
      return host ? { endpoint: host, name: shortHostName(host) } : null;
    }
    case 'queuestorage': {
      if (secret.auth === 'entra') return { endpoint: hostOf(secret.queueEndpoint) ?? secret.queueEndpoint, name: secret.account };
      const parsed = parseStorageConnection(secret.connectionString);
      if (!parsed || parsed.kind === 'noQueue' || parsed.kind === 'host') return null;
      return { endpoint: hostOf(parsed.queueEndpoint) ?? parsed.queueEndpoint, name: parsed.accountName };
    }
    case 'storage': {
      if (secret.auth === 'entra') return { endpoint: hostOf(secret.blobEndpoint) ?? secret.blobEndpoint, name: secret.account };
      const parsed = parseBlobStorageConnection(secret.connectionString);
      if (!parsed || parsed.kind === 'noBlob' || parsed.kind === 'host') return null;
      return { endpoint: hostOf(parsed.blobEndpoint) ?? parsed.blobEndpoint, name: parsed.accountName };
    }
    case 'sqlserver':
    case 'postgres':
      return summarizeSql(secret);
    case 'graphql':
      return summarizeGraphql(secret);
    default:
      return null;
  }
}

/** A short name for an endpoint, as the top bar shows it ("contoso"). */
export function endpointName(broker: BrokerKind, endpoint: string): string {
  if (broker === 'servicebus') return endpoint.replace(/\.servicebus\.windows\.net$/i, '');
  if (broker === 'queuestorage') return endpoint.replace(/\.queue\.core\.[a-z.]+$/i, '');
  if (broker === 'storage') return endpoint.replace(/\.blob\.core\.[a-z.]+$/i, '');
  return endpoint;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** A URL with one of the given schemes, without credentials, path, query or hash (except "/"). */
function cleanUrl(value: unknown, schemes: string[], what: string): string {
  const raw = text(value);
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`The ${what} is not a valid URL.`);
  }
  if (!schemes.includes(u.protocol.replace(/:$/, ''))) {
    throw new Error(`The ${what} must start with ${schemes.map((s) => `${s}://`).join(' or ')}.`);
  }
  if (u.username || u.password) throw new Error(`Put the user name and password in their own fields, not in the ${what}.`);
  return `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '')}`;
}

/** "scheme://host:port" of a clean URL. */
function hostUrl(url: string): string {
  const u = new URL(url);
  return `${u.protocol}//${u.host}`;
}

function checkRabbitMq(v: Record<string, unknown>): RabbitMqSecret {
  const username = text(v.username);
  if (!username) throw new Error('A user name is required.');
  const password = typeof v.password === 'string' ? v.password : '';
  const vhost = text(v.vhost) || '/';
  return {
    broker: 'rabbitmq',
    managementUrl: cleanUrl(v.managementUrl, ['http', 'https'], 'management URL'),
    // The virtual host has its own field: an AMQP URL's path is dropped.
    amqpUrl: hostUrl(cleanUrl(v.amqpUrl, ['amqp', 'amqps'], 'AMQP URL')),
    vhost,
    username,
    password,
  };
}

/** Queue names typed for an AMQP-only connection: one per line or comma separated, without duplicates. */
export function queueNames(list: string | undefined): string[] {
  return [...new Set((list ?? '').split(/[\n,]/).map((n) => n.trim()).filter(Boolean))];
}

/** Where a URL sends what goes with it: its scheme, host and port (the raw text when it doesn't parse). */
export function endpointOf(url: string | undefined): string {
  const value = (url ?? '').trim();
  if (!value) return '';
  try {
    const u = new URL(value);
    return `${u.protocol}//${u.hostname.toLowerCase()}:${u.port}`;
  } catch {
    return `?${value}`;
  }
}

function sameEndpoint(a: string | undefined, b: string | undefined): boolean {
  return endpointOf(a) === endpointOf(b);
}

/** The parts of a RabbitMQ, ActiveMQ or Artemis connection a saved password goes with. */
type PasswordScope =
  | Pick<RabbitMqSecret, 'broker' | 'username' | 'managementUrl' | 'amqpUrl'>
  | Pick<ActiveMqSecret, 'broker' | 'username' | 'amqpUrl' | 'jolokiaUrl' | 'jolokiaUsername'>;

/**
 * Whether an edited connection keeps its saved password when the field is left empty: the same
 * broker and user, and every address the password is sent to unchanged. Pointing a connection
 * elsewhere asks for the password again, so a saved password never goes to another host.
 * Main applies it before saving or checking (ConnectionsStore); the forms say so.
 */
export function keepsSavedPassword(next: PasswordScope, old: PasswordScope): boolean {
  if (next.broker === 'rabbitmq' && old.broker === 'rabbitmq') {
    return (
      next.username === old.username &&
      sameEndpoint(next.managementUrl, old.managementUrl) &&
      sameEndpoint(next.amqpUrl, old.amqpUrl)
    );
  }
  if ((next.broker === 'activemq' || next.broker === 'artemis') && old.broker === next.broker) {
    // Without a console user of its own, Jolokia is called with the AMQP user and password.
    const consoleUsesAmqpUser = !next.jolokiaUsername && !!next.jolokiaUrl.trim();
    return (
      next.username === old.username &&
      sameEndpoint(next.amqpUrl, old.amqpUrl) &&
      (!consoleUsesAmqpUser || (!old.jolokiaUsername && sameEndpoint(next.jolokiaUrl, old.jolokiaUrl)))
    );
  }
  return false;
}

/** The same for the console password of ActiveMQ or Artemis: the same console user, at the same address. */
export function keepsSavedConsolePassword(
  next: Pick<ActiveMqSecret, 'jolokiaUrl' | 'jolokiaUsername'>,
  old: Pick<ActiveMqSecret, 'jolokiaUrl' | 'jolokiaUsername'>,
): boolean {
  return !!next.jolokiaUsername && next.jolokiaUsername === old.jolokiaUsername && sameEndpoint(next.jolokiaUrl, old.jolokiaUrl);
}

function checkActiveMq(v: Record<string, unknown>, broker: ActiveMqSecret['broker']): ActiveMqSecret {
  const username = text(v.username);
  const password = typeof v.password === 'string' ? v.password : '';
  const jolokiaUrl = text(v.jolokiaUrl) ? cleanUrl(v.jolokiaUrl, ['http', 'https'], 'Jolokia URL') : '';
  const queues = queueNames(text(v.queues)).join('\n');
  if (!jolokiaUrl && !queues) {
    throw new Error('Without Jolokia, Ridestack can’t list the queues: give the Jolokia URL, or the names of the queues to show.');
  }
  const secret: ActiveMqSecret = {
    broker,
    // An AMQP URL's path means nothing to ActiveMQ: dropped.
    amqpUrl: hostUrl(cleanUrl(v.amqpUrl, ['amqp', 'amqps'], 'AMQP URL')),
    username,
    password,
    jolokiaUrl,
  };
  const jolokiaUsername = text(v.jolokiaUsername);
  if (jolokiaUrl && jolokiaUsername) {
    secret.jolokiaUsername = jolokiaUsername;
    secret.jolokiaPassword = typeof v.jolokiaPassword === 'string' ? v.jolokiaPassword : '';
  }
  if (queues) secret.queues = queues;
  return secret;
}

/** A Service Bus connection that signs in with Entra ID: a namespace of the public cloud, a directory, an account. */
function checkEntra(v: Record<string, unknown>): ServiceBusEntraSecret {
  if (!FEATURE_ENTRA) throw new Error(ENTRA_LATER);
  const address = parseNamespaceAddress(text(v.namespace), { bareName: true });
  if (!address) throw new Error('This is not the name of a Service Bus namespace (contoso, or contoso.servicebus.windows.net).');
  const tenantId = cleanTenant(text(v.tenantId));
  if (!tenantId) throw new Error('The directory is its ID or one of its domains (contoso.onmicrosoft.com).');
  const accountId = text(v.accountId);
  const username = text(v.username);
  if (!accountId || accountId.length > 200 || !username || username.length > 320) {
    throw new Error('Sign in with a Microsoft Entra ID account first.');
  }
  const secret: ServiceBusEntraSecret = { broker: 'servicebus', auth: 'entra', namespace: address.fqdn, tenantId, accountId, username };
  // The namespace's resource ID, kept only when it names this namespace.
  const resourceId = text(v.resourceId);
  if (resourceId && isNamespaceResourceId(resourceId) && resourceId.toLowerCase().endsWith(`/namespaces/${address.name}`)) {
    secret.resourceId = resourceId;
  }
  return secret;
}

/** A Queue Storage connection that signs in with Entra ID: a storage account, a directory, an account. */
function checkStorageEntra(v: Record<string, unknown>): QueueStorageEntraSecret {
  if (!FEATURE_ENTRA) throw new Error(ENTRA_LATER);
  const parsed = parseStorageConnection(text(v.queueEndpoint) || text(v.account));
  const address = parsed && (parsed.kind === 'host' || parsed.kind === 'connectionString') ? parsed : null;
  // An Entra ID token goes only to an Azure storage host (azureStorageAccountOf).
  if (!address || azureStorageAccountOf(address.queueEndpoint, 'queue') !== address.accountName.toLowerCase()) {
    throw new Error('This is not the address of a storage account’s queues in Azure (contosofn.queue.core.windows.net).');
  }
  const tenantId = cleanTenant(text(v.tenantId));
  if (!tenantId) throw new Error('The directory is its ID or one of its domains (contoso.onmicrosoft.com).');
  const accountId = text(v.accountId);
  const username = text(v.username);
  if (!accountId || accountId.length > 200 || !username || username.length > 320) {
    throw new Error('Sign in with a Microsoft Entra ID account first.');
  }
  const secret: QueueStorageEntraSecret = {
    broker: 'queuestorage',
    auth: 'entra',
    account: address.accountName,
    queueEndpoint: address.queueEndpoint,
    tenantId,
    accountId,
    username,
  };
  // The storage account's resource ID, kept only when it names this account.
  const resourceId = text(v.resourceId);
  if (
    resourceId &&
    isStorageAccountResourceId(resourceId) &&
    resourceId.toLowerCase().endsWith(`/storageaccounts/${address.accountName}`)
  ) {
    secret.resourceId = resourceId;
  }
  return secret;
}

/** A Queue Storage connection string, SAS URL or UseDevelopmentStorage=true, checked. */
function checkQueueStorage(v: Record<string, unknown>): QueueStorageSecret {
  if (v.auth === 'entra') return checkStorageEntra(v);
  const cs = text(v.connectionString);
  const parsed = parseStorageConnection(cs);
  if (!parsed) throw new Error('This is not a storage account’s connection string, nor a SAS URL of its queues.');
  if (parsed.kind === 'noQueue') {
    throw new Error(`This connection string of ${parsed.accountName} has no queue endpoint: the account may hold blobs only.`);
  }
  if (parsed.kind === 'host') {
    throw new Error('This names a storage account without its key: paste its connection string (Access keys), or a SAS URL.');
  }
  return { broker: 'queuestorage', connectionString: cs };
}

function checkBlobStorageEntra(v: Record<string, unknown>): StorageEntraSecret {
  if (!FEATURE_ENTRA) throw new Error(ENTRA_LATER);
  const parsed = parseBlobStorageConnection(text(v.blobEndpoint) || text(v.account));
  const address = parsed && (parsed.kind === 'host' || parsed.kind === 'connectionString') ? parsed : null;
  // An Entra ID token goes only to an Azure storage host of this account (azureStorageAccountOf).
  if (!address || azureStorageAccountOf(address.blobEndpoint, 'blob') !== address.accountName.toLowerCase()) {
    throw new Error('This is not the address of a storage account’s blobs in Azure (contoso.blob.core.windows.net).');
  }
  const tenantId = cleanTenant(text(v.tenantId));
  if (!tenantId) throw new Error('The directory is its ID or one of its domains (contoso.onmicrosoft.com).');
  const accountId = text(v.accountId);
  const username = text(v.username);
  if (!accountId || accountId.length > 200 || !username || username.length > 320) {
    throw new Error('Sign in with a Microsoft Entra ID account first.');
  }
  const tableEndpoint = text(v.tableEndpoint) || address.blobEndpoint.replace(/\.blob\./i, '.table.');
  if (azureStorageAccountOf(tableEndpoint, 'table') !== address.accountName.toLowerCase()) {
    throw new Error('The tables’ address isn’t this storage account’s, in Azure.');
  }
  const secret: StorageEntraSecret = {
    broker: 'storage',
    auth: 'entra',
    account: address.accountName,
    blobEndpoint: address.blobEndpoint,
    tableEndpoint,
    tenantId,
    accountId,
    username,
  };
  const resourceId = text(v.resourceId);
  if (
    resourceId &&
    isStorageAccountResourceId(resourceId) &&
    resourceId.toLowerCase().endsWith(`/storageaccounts/${address.accountName}`)
  ) {
    secret.resourceId = resourceId;
  }
  return secret;
}

function checkBlobStorage(v: Record<string, unknown>): StorageSecret {
  if (v.auth === 'entra') return checkBlobStorageEntra(v);
  const cs = text(v.connectionString);
  const parsed = parseBlobStorageConnection(cs);
  if (!parsed) throw new Error('This is not a storage account’s connection string, nor a blob SAS URL.');
  if (parsed.kind === 'noBlob') {
    throw new Error(`This connection string of ${parsed.accountName} has no blob endpoint.`);
  }
  if (parsed.kind === 'host') {
    throw new Error('This names a storage account without its key: paste its connection string (Access keys), or a SAS URL.');
  }
  return { broker: 'storage', connectionString: cs };
}

/**
 * A secret from the renderer, checked field by field: what main saves or
 * connects with. Throws an error meant for the user.
 */
export function checkSecret(value: unknown): ConnectionSecret {
  const v = (value ?? {}) as Record<string, unknown>;
  switch (v.broker) {
    case 'servicebus': {
      if (v.auth === 'entra') return checkEntra(v);
      const cs = text(v.connectionString);
      if (!parseConnectionString(cs)) {
        throw new Error('This is not a Service Bus connection string (Endpoint=sb://…).');
      }
      return { broker: 'servicebus', connectionString: cs };
    }
    case 'rabbitmq':
      return checkRabbitMq(v);
    case 'activemq':
    case 'artemis':
      return checkActiveMq(v, v.broker);
    case 'queuestorage':
      return checkQueueStorage(v);
    case 'storage':
      return checkBlobStorage(v);
    case 'sqlserver':
    case 'postgres': {
      if (!FEATURE_SQL) throw new Error(`${BROKER_NAMES[v.broker]} connections come in a later version of Ridestack.`);
      if (v.auth === 'entra' && !FEATURE_ENTRA) throw new Error(ENTRA_LATER);
      return v.broker === 'sqlserver' ? checkSqlServerSecret(v) : checkPostgresSecret(v);
    }
    case 'graphql':
      if (!FEATURE_GRAPHQL) throw new Error('GraphQL APIs come in a later version of Ridestack.');
      if (v.auth === 'entra' && !FEATURE_ENTRA) throw new Error(ENTRA_LATER);
      return checkGraphqlSecret(v);
    default:
      throw new Error('Unknown kind of connection.');
  }
}

/** A pasted or typed text as a connection, when it is one (else a search). */
export function detectPastedConnection(text: string): ConnectionSecret | null {
  if (looksLikeConnectionString(text)) return { broker: 'servicebus', connectionString: text.trim() };
  if (FEATURE_QUEUE_STORAGE) {
    const parsed = parseStorageConnection(text);
    if (parsed && (parsed.kind === 'connectionString' || parsed.kind === 'sasUrl')) {
      return { broker: 'queuestorage', connectionString: text.trim() };
    }
  }
  return null;
}

/**
 * An AMQP URI ("amqp://user:pass@host:5672/vhost") as RabbitMQ connection
 * fields, the management URL guessed from it (port 15672, or 15671 with TLS).
 * Null when the text isn't one.
 */
export function parseAmqpUri(textValue: string): Omit<RabbitMqSecret, 'broker'> | null {
  let u: URL;
  try {
    u = new URL(textValue.trim());
  } catch {
    return null;
  }
  const tls = u.protocol === 'amqps:';
  if (!tls && u.protocol !== 'amqp:') return null;
  const vhostPath = decodeURIComponent(u.pathname.replace(/^\//, ''));
  return {
    amqpUrl: `${u.protocol}//${u.host}`,
    managementUrl: `${tls ? 'https' : 'http'}://${u.hostname}:${tls ? 15671 : 15672}`,
    vhost: vhostPath || '/',
    username: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
  };
}
