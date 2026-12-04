import { app } from 'electron';
import type { SqlQueryDrafts } from '../../shared/types';
import { initSecretBox } from '../services/secretBox';
import { sealedStore } from './sealedStore';

const store = sealedStore<Record<string, SqlQueryDrafts>>('sql-query-drafts', () => ({}));
let pending: Promise<void> | null = null;

export async function queryDrafts(id: string): Promise<SqlQueryDrafts | null> {
  return (await store.read())[`saved:${id}`] ?? null;
}

export async function saveQueryDrafts(id: string, drafts: SqlQueryDrafts): Promise<void> {
  const { activeId, queries } = drafts;
  if (!Array.isArray(queries) || queries.length < 1 || queries.length > 12 || !queries.every((query) =>
    query && Number.isSafeInteger(query.id) && query.id > 0 && typeof query.title === 'string' &&
    typeof query.database === 'string' && typeof query.text === 'string',
  ) || new Set(queries.map((query) => query.id)).size !== queries.length || !queries.some((query) => query.id === activeId)) {
    throw new Error('Invalid query drafts.');
  }
  const write = store.change(async (entries) => {
    await initSecretBox();
    entries[`saved:${id}`] = {
      activeId,
      queries: queries.map(({ id, title, database, text, dirty }) => ({ id, title, database, text, dirty: dirty === true })),
    };
  });
  pending = write;
  try {
    await write;
  } finally {
    if (pending === write) pending = null;
  }
}

export async function forgetQueryDrafts(id: string): Promise<void> {
  if (!(await queryDrafts(id))) return;
  await store.change((entries) => {
    delete entries[`saved:${id}`];
  });
}

export function flushQueryDraftsOnQuit(): void {
  let quitting = false;
  app.on('before-quit', (event) => {
    if (!pending || quitting) return;
    event.preventDefault();
    quitting = true;
    void (async () => {
      while (pending) await pending.catch(() => undefined);
      app.quit();
    })();
  });
}
