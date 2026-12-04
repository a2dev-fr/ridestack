import { useCallback, useEffect, useState } from 'react';
import type { UpdateStatus } from '../../shared/types';
import { track } from '../telemetry';
// Strips the IPC wrapper from main's messages; nothing specific to feedback.
import { feedbackErrorMessage } from './useFeedback';
import { electronAPI } from '../electronApi';

export interface UpdateState {
  /** Null until main answered. */
  status: UpdateStatus | null;
  /** "Check again" is reading the rules. */
  checking: boolean;
  check: () => Promise<void>;
  /** Opens Ridestack's page in the Microsoft Store; `from` only feeds statistics. */
  openStore: (from: 'banner' | 'gate') => void;
  /** The last failure of openStore. */
  error: string | null;
}

/**
 * Whether this version is still allowed (src/main/updates.ts): the status main
 * keeps, followed as it changes. Mounted once by App.
 */
export function useUpdate(): UpdateState {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const off = electronAPI.onUpdateStatus((next) => {
      if (alive) setStatus(next);
    });
    electronAPI.getUpdateStatus().then(
      (next) => alive && setStatus(next),
      () => undefined,
    );
    return () => {
      alive = false;
      off();
    };
  }, []);

  const check = useCallback(async () => {
    setChecking(true);
    try {
      setStatus(await electronAPI.checkForUpdate());
    } catch {
      // The status stays as it was: the last rule received still applies.
    } finally {
      setChecking(false);
    }
  }, []);

  const openStore = useCallback((from: 'banner' | 'gate') => {
    setError(null);
    track('update_store_opened', { from });
    electronAPI.openStoreUpdate().catch((e: unknown) => setError(feedbackErrorMessage(e)));
  }, []);

  return { status, checking, check, openStore, error };
}
