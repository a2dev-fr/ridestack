// Connections AI assistants use, apart from the tabs' (which they never touch:
// a tab keeps its selection, streams and purges). One provider per saved
// connection, whatever its broker, opened on first use and closed after a few
// idle minutes.
import { createHash } from 'node:crypto';
import { connectionsStore } from '../services/ConnectionsStore';
import { createProvider } from '../brokers/registry';
import { messagingSecretOf } from '../storage/accountQueues';
import type { BrokerProvider } from '../brokers/provider';
import { localBrokers } from '../brokers/local/LocalBrokers';
import { isSqlEngine } from '../../shared/types';
import { AccessRefused } from './access';

const IDLE_MS = 5 * 60_000;

interface Entry {
  ready: Promise<BrokerProvider>;
  /** A digest of the secret it was opened with: an edited connection gets a new one. */
  secret: string;
  users: number;
  timer: NodeJS.Timeout | null;
}

const pool = new Map<string, Entry>();

function close(id: string, entry: Entry): void {
  if (pool.get(id) !== entry) return;
  pool.delete(id);
  if (entry.timer) clearTimeout(entry.timer);
  void entry.ready.then((p) => p.dispose()).catch(() => undefined);
}

/**
 * Runs `work` with the connection's provider; the secret is read here, in
 * main, and never goes further.
 */
export async function withProvider<T>(connectionId: string, work: (provider: BrokerProvider) => Promise<T>): Promise<T> {
  // A SQL connection has its own tools (sqlTools.ts), not a broker's.
  const saved = connectionsStore.list().find((c) => c.id === connectionId);
  if (saved && isSqlEngine(saved.broker)) {
    throw new AccessRefused(`"${saved.label}" is a ${saved.broker === 'postgres' ? 'PostgreSQL' : 'SQL Server'} database: use list_tables, chart and profile.`);
  }
  if (saved?.broker === 'graphql') throw new AccessRefused(`"${saved.label}" is a GraphQL API: use graphql_schema, graphql_query and propose_operation.`);
  // A local broker answers only while its emulator runs: say so rather than fail to connect.
  const local = connectionsStore.localBroker(connectionId);
  if (local && !localBrokers.isRunning(connectionId)) {
    throw new Error(`"${local.label}" is a local broker that isn't running. start_local_broker starts it.`);
  }
  // Read before the pool is looked at: what follows runs in one go, so two calls share one provider.
  const secret = await connectionsStore.secretFor(connectionId);
  const digest = createHash('sha256').update(JSON.stringify(secret)).digest('hex');
  let entry = pool.get(connectionId);
  if (entry && entry.secret !== digest && entry.users === 0) {
    close(connectionId, entry);
    entry = undefined;
  }
  if (!entry) {
    // A storage account's assistants read its queues (decision 2A); its blobs and tables aren't theirs.
    const target = messagingSecretOf(secret);
    const provider = createProvider(target.broker);
    const ready = (async () => {
      try {
        await provider.connect(target);
      } catch (err) {
        await provider.dispose().catch(() => undefined);
        throw err;
      }
      return provider;
    })();
    entry = { ready, secret: digest, users: 0, timer: null };
    pool.set(connectionId, entry);
    const created = entry;
    ready.catch(() => close(connectionId, created));
  }
  const current = entry;
  current.users += 1;
  if (current.timer) {
    clearTimeout(current.timer);
    current.timer = null;
  }
  try {
    return await work(await current.ready);
  } finally {
    current.users -= 1;
    if (current.users === 0 && pool.get(connectionId) === current) {
      current.timer = setTimeout(() => close(connectionId, current), IDLE_MS);
    }
  }
}

/** Closes every assistant connection (AI access turned off, app quitting). */
export async function closePool(): Promise<void> {
  const all = [...pool.entries()];
  for (const [id, entry] of all) close(id, entry);
  await Promise.all(all.map(([, e]) => e.ready.then((p) => p.dispose()).catch(() => undefined)));
}
