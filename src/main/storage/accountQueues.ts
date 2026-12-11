// One storage account, one connection (decision 2A): the queues of an account connected for its
// blobs and tables, opened with the same credentials through Azure Queue Storage's provider.
import type { ConnectionSecret, QueueStorageSecret, StorageSecret } from '../../shared/types';
import { parseStorageConnection } from '../../shared/queueStorageConnection';

/**
 * The queue connection of a storage connection, or null when it gives no queues (a SAS for
 * blobs only, a blob address): the same connection string, or the same Entra ID account on the
 * account's queue endpoint. `accountKey`: the key an Entra ID connection was opened with
 * (`StorageAccountInfo.viaKey`), which its queues then open with too; the connection string
 * built with it stays in memory.
 */
export function queueSecretOf(secret: StorageSecret, accountKey?: string | null): QueueStorageSecret | null {
  if (secret.auth === 'entra') {
    let url: URL;
    try {
      url = new URL(secret.blobEndpoint);
    } catch {
      return null;
    }
    const host = url.hostname.toLowerCase();
    const at = host.indexOf('.blob.');
    if (url.protocol !== 'https:' || at <= 0) return null;
    const queueEndpoint = `https://${host.slice(0, at)}.queue.${host.slice(at + '.blob.'.length)}`;
    if (accountKey) {
      return {
        broker: 'queuestorage',
        connectionString: `DefaultEndpointsProtocol=https;AccountName=${secret.account.toLowerCase()};AccountKey=${accountKey};QueueEndpoint=${queueEndpoint}`,
      };
    }
    return {
      broker: 'queuestorage',
      auth: 'entra',
      account: secret.account,
      queueEndpoint,
      tenantId: secret.tenantId,
      accountId: secret.accountId,
      username: secret.username,
      resourceId: secret.resourceId,
    };
  }
  const parsed = parseStorageConnection(secret.connectionString);
  if (!parsed || parsed.kind === 'noQueue' || parsed.kind === 'host') return null;
  return { broker: 'queuestorage', connectionString: secret.connectionString };
}

/**
 * The secret a message provider opens a saved connection with, outside a tab (assistants,
 * Resend to another connection): a storage account's is its queues', and one without queues
 * has nothing for them.
 */
export function messagingSecretOf(secret: ConnectionSecret): Exclude<ConnectionSecret, StorageSecret> {
  if (secret.broker !== 'storage') return secret;
  const queues = queueSecretOf(secret);
  if (!queues) throw new Error('This storage account’s connection gives no queues.');
  return queues;
}
