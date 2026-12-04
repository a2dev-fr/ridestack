// The connections the window works with: one per connection tab, keyed by
// the session id the renderer generates for the tab. Each holds at most one
// provider, plus the message streams and the long-running operation started
// through it, so tabs connect, list, stream and purge independently.
import type { BrokerInfo, BrokerKind } from '../../shared/types';
import { summarizeSecret } from '../../shared/connections';
import { FEATURE_GRAPHQL, FEATURE_QUEUE_STORAGE, FEATURE_SQL, FEATURE_STORAGE_EXPLORER } from '../../shared/features';
import type { BrokerProvider, ConnectionSecret } from './provider';
import { createProvider } from './registry';
import { StorageService } from '../storage/StorageService';
import { queueSecretOf } from '../storage/accountQueues';
import { SqlService } from '../sql/SqlService';
import { SqlQueuesProvider, type QueueGate } from '../sql/SqlQueuesProvider';
import type { ChangeGate } from '../sql/SqlService';
import { GraphqlService } from '../graphql/GraphqlService';

/** The gate of a change on a SQL tab's message tables (ipc/sql.ts sets it: the rules for database changes). */
let queueGates: ((sessionId: string, database: string, text: string, name: string) => ChangeGate | null) | null = null;
export function setQueueGates(f: typeof queueGates): void {
  queueGates = f;
}
import { MessageStreams } from './engine/messageStream';
import { OperationSlot } from './engine/operations';

export interface ConnectedTarget {
  readonly kind: BrokerKind;
  displayName(): string | null;
  info(): BrokerInfo;
  dispose(): Promise<void>;
}

export class BrokerSession {
  readonly streams = new MessageStreams();
  readonly operation = new OperationSlot();
  private provider: BrokerProvider | null = null;
  private storage: StorageService | null = null;
  private sql: SqlService | null = null;
  private graphql: GraphqlService | null = null;
  /** The saved connection this tab is on; none for a connection used once. Its environment's rules apply. */
  savedId: string | undefined;
  /** Whose Composer library this tab uses: the saved connection, or the endpoint of one used once. */
  libraryKey: string | undefined;

  constructor(readonly id = '') {}

  /** Replaces this tab's connection; on failure, nothing stays connected. */
  async connect(secret: ConnectionSecret, savedId?: string): Promise<ConnectedTarget> {
    await this.disconnect();
    this.savedId = savedId;
    const endpoint = summarizeSecret(secret)?.endpoint;
    this.libraryKey = savedId ? `saved:${savedId}` : endpoint ? `endpoint:${secret.broker}:${endpoint.toLowerCase()}` : undefined;
    if (secret.broker === 'sqlserver' || secret.broker === 'postgres') {
      if (!FEATURE_SQL) throw new Error('SQL Server and PostgreSQL connections come in a later version of Ridestack.');
      const sql = new SqlService(secret);
      try {
        await sql.connect();
      } catch (err) {
        await sql.dispose().catch(() => undefined);
        throw err;
      }
      this.sql = sql;
      // Its message tables, as the tab's queues (lot 6): the broker:* calls reach them.
      const gate: QueueGate = (database, text, name) => queueGates?.(this.id, database, text, name) ?? null;
      this.provider = new SqlQueuesProvider(sql, gate);
      return sql;
    }
    if (secret.broker === 'graphql') {
      if (!FEATURE_GRAPHQL) throw new Error('GraphQL APIs come in a later version of Ridestack.');
      const api = new GraphqlService(secret);
      try {
        await api.connect();
      } catch (err) {
        await api.dispose().catch(() => undefined);
        throw err;
      }
      this.graphql = api;
      return api;
    }
    if (secret.broker === 'storage') {
      if (!FEATURE_STORAGE_EXPLORER) throw new Error('Azure Storage Explorer comes in a later version of Ridestack.');
      const storage = new StorageService();
      try {
        await storage.connect(secret);
      } catch (err) {
        await storage.dispose().catch(() => undefined);
        throw err;
      }
      this.storage = storage;
      // Its queues come in the same tab (decision 2A): the same credentials, through the Queue
      // Storage provider, which the tab's broker:* calls reach. Blobs and tables don't wait on them.
      // An Entra ID connection opened with the account's key opens its queues with it too.
      const queues = FEATURE_QUEUE_STORAGE ? queueSecretOf(secret, storage.accountKey()) : null;
      if (queues) {
        const provider = createProvider('queuestorage');
        try {
          await provider.connect(queues);
          this.provider = provider;
          storage.queues = 'open';
        } catch (err) {
          await provider.dispose().catch(() => undefined);
          // No queues in the tab: the account's blobs and tables still open (its tree says so).
          // Only the error's name: an SDK's message can hold an address with its SAS.
          storage.queues = 'failed';
          console.warn('Storage account queues could not be opened:', err instanceof Error ? err.name : 'error');
        }
      }
      return this.provider ? withQueues(storage, this.provider) : storage;
    }
    const provider = createProvider(secret.broker);
    try {
      await provider.connect(secret);
    } catch (err) {
      await provider.dispose().catch(() => undefined);
      throw err;
    }
    this.provider = provider;
    return provider;
  }

  /** The connected broker's kind, or null (a storage account's, with its queues, is `storage`). */
  currentKind(): BrokerKind | null {
    return this.sql?.kind ?? this.graphql?.kind ?? this.storage?.kind ?? this.provider?.kind ?? null;
  }

  /** A SQL tab's message tables (lot 6). */
  requireSqlQueues(): SqlQueuesProvider {
    if (!(this.provider instanceof SqlQueuesProvider)) throw new Error('Not connected to a database server');
    return this.provider;
  }

  require(): BrokerProvider {
    if (!this.provider) throw new Error('Not connected');
    return this.provider;
  }

  requireStorage(): StorageService {
    if (!this.storage) throw new Error('Not connected to Azure Storage');
    return this.storage;
  }

  requireGraphql(): GraphqlService {
    if (!this.graphql) throw new Error('Not connected to a GraphQL API');
    return this.graphql;
  }

  requireSql(): SqlService {
    if (!this.sql) throw new Error('Not connected to a database server');
    return this.sql;
  }

  /** Returns the connected target's info (a storage account, with its queues, or a broker provider). */
  requireTarget(): ConnectedTarget {
    if (this.sql) return this.sql;
    if (this.graphql) return this.graphql;
    if (this.storage) return this.provider ? withQueues(this.storage, this.provider) : this.storage;
    if (this.provider) return this.provider;
    throw new Error('Not connected');
  }

  /** Stops the running operation and streams, then closes the connection. */
  async disconnect(): Promise<void> {
    this.operation.reset();
    // Abort streams before closing links so their in-flight reads resolve
    // as cancellations instead of racing into closed-link errors.
    this.streams.cancelAll();
    const provider = this.provider;
    const storage = this.storage;
    const sql = this.sql;
    const graphql = this.graphql;
    this.graphql = null;
    this.provider = null;
    this.storage = null;
    this.sql = null;
    this.savedId = undefined;
    this.libraryKey = undefined;
    await Promise.all([
      provider?.dispose().catch(() => undefined),
      storage?.dispose().catch(() => undefined),
      sql?.dispose().catch(() => undefined),
      graphql?.dispose().catch(() => undefined),
    ]);
  }
}

/**
 * A storage account with its queues: its info is the queues' (sections, capabilities: what the
 * message views read), under the storage account's name and endpoints.
 */
function withQueues(storage: StorageService, queues: BrokerProvider): ConnectedTarget {
  return {
    kind: 'storage',
    displayName: () => storage.displayName(),
    info: () => {
      const q = queues.info();
      const s = storage.info();
      return {
        ...q,
        broker: 'storage',
        about: {
          ...q.about,
          endpoints: [...(s.about?.endpoints ?? []), ...(q.about?.endpoints ?? [])],
          console: s.about?.console ?? q.about?.console,
        },
      };
    },
    dispose: async () => {
      await Promise.all([storage.dispose(), queues.dispose()]);
    },
  };
}

const sessions = new Map<string, BrokerSession>();

/** Tab ids come from the renderer (a UUID); anything else is refused. */
function checkSessionId(sessionId: unknown): string {
  if (typeof sessionId !== 'string' || !/^[\w-]{1,64}$/.test(sessionId)) {
    throw new Error('Unknown connection tab');
  }
  return sessionId;
}

/** The broker kind of a tab's connection, if it has one; never throws. */
export function sessionKind(sessionId: unknown): BrokerKind | undefined {
  if (typeof sessionId !== 'string') return undefined;
  return sessions.get(sessionId)?.currentKind() ?? undefined;
}

/** A tab is connected to this saved SQL connection (an assistant's chart goes to it). */
export function sqlTabOpenOn(savedId: string): boolean {
  return [...sessions.values()].some((s) => s.savedId === savedId && (s.currentKind() === 'sqlserver' || s.currentKind() === 'postgres'));
}

/** A tab is open on this saved GraphQL connection (an assistant's proposal goes to it at once). */
export function graphqlTabOpenOn(savedId: string): boolean {
  return [...sessions.values()].some((s) => s.savedId === savedId && s.currentKind() === 'graphql');
}

/** The session of a connected tab. */
export function sessionOf(sessionId: unknown): BrokerSession {
  const session = sessions.get(checkSessionId(sessionId));
  if (!session) throw new Error('Not connected');
  return session;
}

/**
 * Connects a tab, replacing that tab's previous connection only. `savedId`
 * is the saved connection's id (none for a connection used once).
 */
export async function connectSession(
  sessionId: unknown,
  secret: ConnectionSecret,
  savedId?: string,
): Promise<ConnectedTarget> {
  const id = checkSessionId(sessionId);
  let session = sessions.get(id);
  if (!session) {
    session = new BrokerSession(id);
    sessions.set(id, session);
  }
  try {
    return await session.connect(secret, savedId);
  } catch (err) {
    await closeSession(id);
    throw err;
  }
}

/** Disconnects a tab: its operation and streams stop, its connection closes. */
export async function closeSession(sessionId: unknown): Promise<void> {
  if (typeof sessionId !== 'string') return;
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  await session.disconnect();
}

/**
 * Stops everything the renderer started, in every tab: running purges and
 * bulk actions, live tails, and the connections. Called when the window
 * (re)loads, since the new page starts disconnected and could neither see
 * nor cancel them, and when the app quits.
 */
export async function closeAllSessions(): Promise<void> {
  const all = [...sessions.values()];
  sessions.clear();
  await Promise.all(all.map((s) => s.disconnect()));
}

/** Stops one message stream of a tab; nothing to do once the tab is gone. */
export function cancelSessionStream(sessionId: unknown, requestId: string): void {
  if (typeof sessionId !== 'string') return;
  sessions.get(sessionId)?.streams.cancel(requestId);
}

/** Cancels a tab's purge or bulk action, if one runs. */
export function cancelSessionOperation(sessionId: unknown): void {
  if (typeof sessionId !== 'string') return;
  sessions.get(sessionId)?.operation.cancel();
}

/** The kinds of broker connected in the open tabs. */
export function connectedKinds(): Set<BrokerKind> {
  const kinds = new Set<BrokerKind>();
  for (const s of sessions.values()) {
    const kind = s.currentKind();
    if (kind) kinds.add(kind);
  }
  return kinds;
}
