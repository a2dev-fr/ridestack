// Servers opened apart from the tabs, one per saved SQL connection, closed after 5 minutes unused:
// AI assistants' reads (mcp/sqlTools.ts, a pool of their own) and the workspaces' and the Model's
// reads of other connections (lot 4: migration histories, DEV ↔ PROD), in another pool.
import type { SqlSecret } from '../../shared/types';
import { connectionsStore } from '../services/ConnectionsStore';
import { BrokerError } from '../brokers/engine/errors';
import { SqlService } from './SqlService';

const IDLE_MS = 5 * 60_000;

interface Entry {
  ready: Promise<SqlService>;
  users: number;
  timer: NodeJS.Timeout | null;
}

export interface SqlPool {
  /** `work` on the saved connection's server, opened if it isn't. */
  with<T>(connectionId: string, work: (service: SqlService) => Promise<T>): Promise<T>;
  closeAll(): Promise<void>;
}

/** A pool; `notSql` words the refusal of a connection that isn't a database. */
export function createSqlPool(notSql: (message: string) => Error = (m) => new BrokerError(m, 'refused')): SqlPool {
  const pool = new Map<string, Entry>();

  const close = (id: string, entry: Entry): void => {
    if (pool.get(id) !== entry) return;
    pool.delete(id);
    if (entry.timer) clearTimeout(entry.timer);
    void entry.ready.then((s) => s.dispose()).catch(() => undefined);
  };

  return {
    async with<T>(connectionId: string, work: (service: SqlService) => Promise<T>): Promise<T> {
      let entry = pool.get(connectionId);
      if (!entry) {
        const ready = (async () => {
          const secret = await connectionsStore.secretFor(connectionId);
          if (secret.broker !== 'sqlserver' && secret.broker !== 'postgres') throw notSql('This connection isn’t a SQL Server or PostgreSQL database.');
          const service = new SqlService(secret as SqlSecret);
          try {
            await service.connect();
          } catch (err) {
            await service.dispose().catch(() => undefined);
            throw err;
          }
          return service;
        })();
        entry = { ready, users: 0, timer: null };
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
        if (current.users === 0 && pool.get(connectionId) === current) current.timer = setTimeout(() => close(connectionId, current), IDLE_MS);
      }
    },
    async closeAll(): Promise<void> {
      const all = [...pool.entries()];
      for (const [id, e] of all) close(id, e);
      await Promise.all(all.map(([, e]) => e.ready.then((s) => s.dispose()).catch(() => undefined)));
    },
  };
}
