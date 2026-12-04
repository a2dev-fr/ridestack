// The Composer's library (recent messages and templates) of a connection tab:
// the tab's session says whose (its saved connection, or the endpoint of one
// used once). See services/ComposerStore.ts.
import { handle } from './handle';
import { sessionOf } from '../brokers/session';
import { composerStore } from '../services/ComposerStore';
import type { ComposerLibrary } from '../../shared/types';

function keyOf(sessionId: string): string | undefined {
  return sessionOf(sessionId).libraryKey;
}

export function registerComposerIpc(): void {
  handle('composer:library', async (_e, sessionId: string): Promise<ComposerLibrary> => {
    const key = keyOf(sessionId);
    return key ? composerStore.library(key) : { recent: [], templates: [] };
  });
  handle('composer:recordSent', async (_e, sessionId: string, entry: unknown): Promise<void> => {
    const key = keyOf(sessionId);
    if (key) await composerStore.recordSent(key, entry);
  });
  handle('composer:saveTemplate', async (_e, sessionId: string, entry: unknown): Promise<ComposerLibrary> => {
    const key = keyOf(sessionId);
    if (!key) throw new Error('Templates are kept per connection: this one has no address to keep them under.');
    return composerStore.saveTemplate(key, entry);
  });
  handle('composer:deleteTemplate', async (_e, sessionId: string, id: unknown): Promise<ComposerLibrary> => {
    const key = keyOf(sessionId);
    if (!key) return { recent: [], templates: [] };
    return composerStore.deleteTemplate(key, id);
  });
  handle('composer:clear', () => composerStore.clear());
}
