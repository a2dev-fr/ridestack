import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppError } from '../../shared/errors';
import { useErrors } from './useErrors';

export interface LoadState<T> {
  /** What was read; null until the first answer (and after a first read that failed). */
  data: T | null;
  /** The last read failed: shown with LoadError until a read succeeds. */
  error: AppError | null;
  /** A read is running for the first time (no data, no error yet). */
  loading: boolean;
  /** A read again is running while an error is shown: only the Retry button changes. */
  retrying: boolean;
  /** Failures in a row, back to 0 once a read succeeds or what is read changes. */
  failures: number;
  /** Reads again; what is shown stays until the answer. */
  reload: () => void;
}

export interface LoadFailure {
  /** The activity log's line when a read fails: "Couldn’t read the rules of core-bi". */
  message: string;
  source?: string;
}

/**
 * One read the window shows (a tab's properties, rules, bindings…), with its
 * failure as an AppError for LoadError. `load` is the read: a new function
 * (another entity) starts afresh. Failures go to the activity log.
 */
export function useLoad<T>(load: () => Promise<T>, failure: LoadFailure): LoadState<T> {
  const { report } = useErrors();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [running, setRunning] = useState(true);
  const [failures, setFailures] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const failureRef = useRef(failure);
  failureRef.current = failure;
  // A function in state: set through an updater, or React would call it.
  const [shownLoad, setShownLoad] = useState(() => load);

  // Another read (another entity): nothing of the previous one stays.
  if (shownLoad !== load) {
    setShownLoad(() => load);
    setData(null);
    setError(null);
    setFailures(0);
    setRunning(true);
  }

  useEffect(() => {
    let alive = true;
    setRunning(true);
    load().then(
      (value) => {
        if (!alive) return;
        setData(value);
        setError(null);
        setFailures(0);
        setRunning(false);
      },
      (e: unknown) => {
        if (!alive) return;
        const { message, source = 'broker' } = failureRef.current;
        setError(report(e, { source, message, surface: 'widget' }));
        setFailures((n) => n + 1);
        setRunning(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [load, attempt, report]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  return {
    data,
    error,
    loading: running && !error && data === null,
    retrying: running && !!error,
    failures,
    reload,
  };
}
