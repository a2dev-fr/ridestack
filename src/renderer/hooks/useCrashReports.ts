import { useEffect } from 'react';
import { AppError } from '../../shared/errors';
import type { CrashRecord } from '../../shared/types';
import { electronAPI } from '../electronApi';
import { useErrors } from './useErrors';

/** What the toast says, by what stopped and whether it was last time. */
export function crashTitle(record: CrashRecord, lastTime: boolean): string {
  const when = lastTime ? ' last time' : '';
  if (record.kind === 'render') return `Ridestack’s window stopped unexpectedly${when}`;
  if (record.kind === 'window') return `Ridestack’s window couldn’t be shown${when}`;
  return `Ridestack ran into an unexpected error${when}`;
}

// Taken once per page: React runs a development effect twice, and the second
// run must still show what the first one took.
let taken: Promise<CrashRecord[]> | null = null;
const shownIds = new Set<string>();

/**
 * Crash reports (src/main/crashes.ts): the ones kept while no window could hear,
 * at start; the ones main tells while the window is there, as they come. Each
 * goes to the activity log and the error statistics, in a toast whose Details
 * open the report.
 */
export function useCrashReports(): void {
  const { report } = useErrors();
  useEffect(() => {
    let alive = true;
    const show = (record: CrashRecord, lastTime: boolean): void => {
      if (shownIds.has(record.error.id)) return;
      shownIds.add(record.error.id);
      const title = crashTitle(record, lastTime);
      report(new AppError(record.error), {
        source: 'app',
        message: title,
        surface: 'crash',
        toast: record.quiet ? undefined : { title },
      });
    };
    taken ??= electronAPI.takeCrashes().catch(() => []);
    void taken.then((list) => {
      if (alive) for (const record of list) show(record, true);
    });
    const off = electronAPI.onCrash((record) => show(record, false));
    return () => {
      alive = false;
      off();
    };
  }, [report]);
}
