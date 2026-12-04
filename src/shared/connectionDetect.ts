// What a text typed or pasted on the start page is: a Service Bus connection
// string, an AMQP address (any of the brokers), a RabbitMQ management or an
// ActiveMQ console address, an OpenWire address (the wrong port), or a search.
// Shared by the renderer; keep it free of Node/Electron imports.
import type {
  ConnectionDetails,
  QueueStorageEntraSecret,
  QueueStorageKeySecret,
  ServiceBusEntraSecret,
  ServiceBusKeySecret,
  StorageEntraSecret,
  StorageKeySecret,
} from './types';
import { looksLikeConnectionString, parseConnectionString } from './connectionString';
import { parseNamespaceAddress, type NamespaceAddress } from './entra';
import { FEATURE_ENTRA, FEATURE_GRAPHQL, FEATURE_QUEUE_STORAGE, FEATURE_SQL, FEATURE_STORAGE_EXPLORER } from './features';
import { looksLikeGraphqlAddress, looksLikeRequest } from './gqlPaste';
import { detectSqlConnection, type SqlDetection } from './sqlConnection';
import { holdsStorageSecret, parseStorageConnection } from './queueStorageConnection';
import { isBlobSpecificInput, parseBlobStorageConnection } from './storageConnection';

/** Something read from the text: shown as is, or marked as guessed. */
export interface DetectedFact {
  label: string;
  value: string;
  guessed?: boolean;
}

export type Detection =
  /** Saved or used once as is. */
  | { kind: 'servicebus'; secret: ServiceBusKeySecret }
  /** A Service Bus namespace without a key (its host, its portal page): signed in with Entra ID. */
  | { kind: 'namespace'; address: NamespaceAddress }
  /** An Azure Storage account's connection string or SAS URL (feature queueStorage): saved or used once as is. */
  | { kind: 'queuestorage'; secret: QueueStorageKeySecret }
  /** An Azure Storage Explorer connection string or blob SAS URL (feature storageExplorer). */
  | { kind: 'storage'; secret: StorageKeySecret }
  /** A storage account named without a key, or without queues: what to paste instead. */
  | { kind: 'storageNoKey'; accountName: string; noQueue: boolean }
  /** A broker recognized from a console or management address: the form opens prefilled. */
  | {
      kind: 'found';
      details: Exclude<NonNullable<ConnectionDetails>, ServiceBusEntraSecret | QueueStorageEntraSecret | StorageEntraSecret>;
      facts: DetectedFact[];
    }
  /** RabbitMQ, ActiveMQ and Artemis all speak AMQP: the server is asked. */
  | {
      kind: 'amqp';
      /** Without credentials, for the form. */
      url: string;
      /** As typed, credentials included: the server may only say who it is after a login. */
      probeUrl: string;
      host: string;
      port: number;
      tls: boolean;
      username: string;
      vhost: string;
    }
  /** An ActiveMQ OpenWire (or other) address: Ridestack reads over AMQP. */
  | { kind: 'wrongPort'; protocol: string; suggestion: string }
  /** A SQL Server or PostgreSQL connection string, URI, address or portal page (feature sql): its dialog opens with it. */
  | { kind: 'sql'; sql: SqlDetection }
  /** A GraphQL API's address, or a request copied from DevTools (feature graphql): its gate opens with it. */
  | { kind: 'graphql'; text: string; request: boolean }
  /** An address Ridestack doesn't recognize. */
  | { kind: 'unknown' };

function parseUrl(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** Null when the text is a search rather than a connection. */
export function detectConnection(raw: string): Detection | null {
  const text = raw.trim();
  if (!text) return null;
  if (looksLikeConnectionString(text)) {
    return parseConnectionString(text) ? { kind: 'servicebus', secret: { broker: 'servicebus', connectionString: text } } : { kind: 'unknown' };
  }
  if (FEATURE_GRAPHQL && (looksLikeRequest(text) || looksLikeGraphqlAddress(text))) {
    return { kind: 'graphql', text, request: looksLikeRequest(text) };
  }
  if (FEATURE_SQL) {
    const sql = detectSqlConnection(text);
    if (sql) return { kind: 'sql', sql };
  }
  if (FEATURE_STORAGE_EXPLORER && isBlobSpecificInput(text)) {
    return { kind: 'storage', secret: { broker: 'storage', connectionString: text } };
  }
  if (FEATURE_QUEUE_STORAGE) {
    const storage = parseStorageConnection(text);
    if (storage?.kind === 'connectionString' || storage?.kind === 'sasUrl') {
      // One storage account, one connection (decision 2A): with Storage Explorer, its queues come
      // beside its blobs and tables in a storage connection.
      const blob = FEATURE_STORAGE_EXPLORER ? parseBlobStorageConnection(text) : null;
      if (blob && (blob.kind === 'connectionString' || blob.kind === 'sasUrl')) {
        return { kind: 'storage', secret: { broker: 'storage', connectionString: text } };
      }
      return { kind: 'queuestorage', secret: { broker: 'queuestorage', connectionString: text } };
    }
    if (storage?.kind === 'noQueue') {
      const blob = FEATURE_STORAGE_EXPLORER ? parseBlobStorageConnection(text) : null;
      if (blob && (blob.kind === 'connectionString' || blob.kind === 'sasUrl')) {
        return { kind: 'storage', secret: { broker: 'storage', connectionString: text } };
      }
      return { kind: 'storageNoKey', accountName: storage.accountName, noQueue: true };
    }
    if (storage?.kind === 'host' && !storage.emulator) return { kind: 'storageNoKey', accountName: storage.accountName, noQueue: false };
  } else if (FEATURE_STORAGE_EXPLORER) {
    const blob = parseBlobStorageConnection(text);
    if (blob && (blob.kind === 'connectionString' || blob.kind === 'sasUrl')) {
      return { kind: 'storage', secret: { broker: 'storage', connectionString: text } };
    }
    if (blob?.kind === 'host' && !blob.emulator) return { kind: 'storageNoKey', accountName: blob.accountName, noQueue: false };
  }
  if (FEATURE_ENTRA) {
    const address = parseNamespaceAddress(text);
    if (address) return { kind: 'namespace', address };
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^[\w.-]+:\d{2,5}$/.test(text)) return null;

  // host:port alone: an address without its scheme.
  const u = parseUrl(/^[\w.-]+:\d{2,5}$/.test(text) ? `tcp://${text}` : text);
  if (!u) return { kind: 'unknown' };
  const scheme = u.protocol.replace(/:$/, '').toLowerCase();
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const port = Number(u.port);
  const user = decodeURIComponent(u.username);

  if (/^(tcp|nio|ssl|nio\+ssl|openwire|auto|failover)$/.test(scheme) || port === 61616) {
    if (port === 5672 || port === 5671) {
      const url = `${port === 5671 ? 'amqps' : 'amqp'}://${host}:${port}`;
      return { kind: 'amqp', url, probeUrl: url, host, port, tls: port === 5671, username: user, vhost: '/' };
    }
    return { kind: 'wrongPort', protocol: port === 61616 || scheme !== 'tcp' ? 'OpenWire' : 'TCP', suggestion: `amqp://${host}:5672` };
  }
  if (scheme === 'stomp' || scheme === 'mqtt' || port === 61613 || port === 1883) {
    return { kind: 'wrongPort', protocol: scheme === 'mqtt' || port === 1883 ? 'MQTT' : 'STOMP', suggestion: `amqp://${host}:5672` };
  }
  if (scheme === 'amqp' || scheme === 'amqps') {
    const tls = scheme === 'amqps';
    const p = port || (tls ? 5671 : 5672);
    const vhost = decodeURIComponent(u.pathname.replace(/^\//, '')) || '/';
    return { kind: 'amqp', url: `${scheme}://${u.host || host}`, probeUrl: text, host, port: p, tls, username: user, vhost };
  }
  if (scheme === 'http' || scheme === 'https') {
    const origin = `${scheme}://${u.host}`;
    const tls = scheme === 'https';
    const amqpGuess = `${tls ? 'amqps' : 'amqp'}://${host}:${tls ? 5671 : 5672}`;
    const path = u.pathname.toLowerCase();
    // RabbitMQ's management listens on 15672 (15671 with TLS); Docker setups often shift it a little.
    if ((port >= 15600 && port < 15800) || /rabbit/i.test(host) || path.startsWith('/#/')) {
      // Shifted the same way as the management port (15682 → 5682).
      const amqpPort = port >= 15600 && port < 15800 && port !== 15671 && port !== 15672 ? port - 10000 : tls ? 5671 : 5672;
      const amqpGuess = `${tls ? 'amqps' : 'amqp'}://${host}:${amqpPort}`;
      return {
        kind: 'found',
        details: { broker: 'rabbitmq', managementUrl: origin, amqpUrl: amqpGuess, vhost: '/', username: user },
        facts: [
          { label: 'Management API', value: origin },
          { label: 'Messages over AMQP', value: amqpGuess, guessed: true },
          { label: 'Virtual host', value: '/', guessed: true },
        ],
      };
    }
    if (path.startsWith('/console') || /artemis/i.test(host)) {
      const jolokiaUrl = `${origin}/console/jolokia`;
      return {
        kind: 'found',
        details: { broker: 'artemis', amqpUrl: amqpGuess, jolokiaUrl, username: user },
        facts: [
          { label: 'Console (Jolokia)', value: jolokiaUrl },
          { label: 'Messages over AMQP', value: amqpGuess, guessed: true },
        ],
      };
    }
    // The ActiveMQ console listens on 8161; the path tells Artemis (/console) from Classic (/admin).
    if ((port >= 8161 && port < 8200) || path.startsWith('/admin') || path.startsWith('/api/jolokia') || /activemq/i.test(host)) {
      const jolokiaUrl = `${origin}/api/jolokia`;
      return {
        kind: 'found',
        details: { broker: 'activemq', amqpUrl: amqpGuess, jolokiaUrl, username: user },
        facts: [
          { label: 'Console (Jolokia)', value: jolokiaUrl },
          { label: 'Messages over AMQP', value: amqpGuess, guessed: true },
        ],
      };
    }
  }
  return { kind: 'unknown' };
}

/** Whether a text holds a secret (a key, a password) and must be masked while shown. */
export function holdsSecret(raw: string): boolean {
  const text = raw.trim();
  if (looksLikeConnectionString(text)) return true;
  // A storage account's key or SAS signature, whether or not Queue Storage is in this build.
  if (holdsStorageSecret(text)) return true;
  const u = parseUrl(text);
  return !!u && u.password !== '';
}
