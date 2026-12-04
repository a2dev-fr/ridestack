import { useCallback, useMemo } from 'react';
import { AppError, isAppErrorDto, toAppError, type ErrorCode } from '../../shared/errors';
import { useOptionalLogger } from './useLogger';
import { trackErrorShown, type ErrorSurface } from '../telemetry';
import { useNotify } from './useNotify';

export interface ReportOptions {
  /** The activity log's line: what failed, in the user's words ("Peek failed on orders"). */
  message: string;
  /** The log's source: 'broker', 'local', 'app'… */
  source: string;
  /** The operation, for an error of the window itself (an IPC failure carries its own). */
  op?: string;
  /** Known already, for an error of the window itself: a render error is always a `bug`. */
  code?: ErrorCode;
  /** Where the user meets it, for the error statistics: a widget, the log only, a part that failed. */
  surface?: ErrorSurface;
  /**
   * An action with no dialog to show its failure (a purge, a bulk action, an
   * export…): a toast says it, with Retry where doing it again is safe.
   */
  toast?: { title: string; retry?: () => void };
}

/** Anything caught, as an AppError: what main sent, a stream's failure, or an error of the window. */
export function asAppError(err: unknown, op = 'window', code?: ErrorCode): AppError {
  if (err instanceof AppError) return err;
  if (isAppErrorDto(err)) return new AppError(err);
  return toAppError(err, { op, code, origin: 'window' });
}

export interface ErrorsApi {
  /**
   * The one way an error reaches the user's records: the activity log, and the
   * error statistics when they are on (its signature, once per session).
   * Returns the error, classified, for the caller to show.
   */
  report: (err: unknown, options: ReportOptions) => AppError;
}

export function useErrors(): ErrorsApi {
  const { log } = useOptionalLogger();
  const notify = useNotify();
  const report = useCallback(
    (err: unknown, options: ReportOptions): AppError => {
      const error = asAppError(err, options.op, options.code);
      log({
        level: 'error',
        source: options.source,
        message: options.message,
        detail: error.message,
        error: error.toDto(),
      });
      trackErrorShown(error, options.surface ?? (options.toast ? 'toast' : 'log'));
      if (options.toast) notify.error(error, options.toast.title, options.toast.retry);
      return error;
    },
    [log, notify],
  );
  return useMemo(() => ({ report }), [report]);
}
