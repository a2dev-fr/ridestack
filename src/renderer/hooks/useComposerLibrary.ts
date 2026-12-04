import { useMemo } from 'react';
import type { ComposerLibraryApi } from '../../shared/types';
import { electronAPI } from '../electronApi';

/** The Composer's library (recent messages, templates) of a connection tab, its session id filled in. */
export function useComposerLibrary(sessionId: string): ComposerLibraryApi {
  return useMemo(
    () => ({
      composerLibrary: () => electronAPI.composerLibrary(sessionId),
      composerRecordSent: (entry) => electronAPI.composerRecordSent(sessionId, entry),
      composerSaveTemplate: (entry) => electronAPI.composerSaveTemplate(sessionId, entry),
      composerDeleteTemplate: (id) => electronAPI.composerDeleteTemplate(sessionId, id),
    }),
    [sessionId],
  );
}
