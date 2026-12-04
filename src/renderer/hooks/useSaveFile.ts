import { useCallback } from 'react';
import { useOptionalLogger } from './useLogger';
import { electronAPI } from '../electronApi';

export interface SaveFileResult {
  saved: boolean;
  /** Set when writing failed (not when the user cancelled). */
  error?: string;
}

/** Replaces what Windows forbids in a file name (control characters, path separators, <>:"|?*). */
function safeFileName(name: string): string {
  return Array.from(name, (ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '_' : ch)).join('');
}

/**
 * Save-as dialog for a JSON file, with the outcome in the log: a failed write
 * (access denied, locked file…) used to look exactly like a cancel. The
 * default name is made safe: a message subject such as "orders/created"
 * would otherwise be read as a folder.
 */
export function useSaveFile(): (defaultName: string, content: string, what: string) => Promise<SaveFileResult> {
  const { log } = useOptionalLogger();
  return useCallback(
    async (defaultName, content, what) => {
      const safeName = safeFileName(defaultName);
      try {
        const result = await electronAPI.showSaveDialog(safeName, content);
        if (result.canceled) return { saved: false };
        const file = result.filePath?.split(/[\\/]/).pop() ?? safeName;
        log({ level: 'success', source: 'app', message: `Saved ${what} to ${file}`, detail: result.filePath });
        return { saved: true };
      } catch (e) {
        const error = (e as Error)?.message ?? String(e);
        log({ level: 'error', source: 'app', message: `Could not save ${what}`, detail: error });
        return { saved: false, error };
      }
    },
    [log],
  );
}
