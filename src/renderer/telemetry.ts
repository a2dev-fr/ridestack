// Statistics (Aptabase, through main), only once the user said yes to the statistics
// question (StatisticsQuestion), of two kinds, each with its own switch in Settings › Privacy: usage (which features are used) and errors (which
// errors happen, by their signature). Properties describe *what kind* of thing
// happened — never entity, namespace or message names, never content, never an
// error's text (it can embed names).
// The events and property names are listed in src/shared/telemetry.ts: main forwards no other.
import { errorFingerprint, errorWhere, type AppErrorDto } from '../shared/errors';
import type { ErrorEvent, ExactTelemetryProps, TelemetryProps, UsageEvent } from '../shared/telemetry';
import { electronAPI } from './electronApi';

export type TelemetryEvent = UsageEvent;

type Props = TelemetryProps;

// Off until App applies the saved preferences, so nothing leaks before the
// user's choice is known. Main holds the same switches and checks them too.
let usageEnabled = false;
let errorsEnabled = false;

export function setTelemetryEnabled(usage: boolean, errors: boolean): void {
  usageEnabled = usage;
  errorsEnabled = errors;
  try {
    electronAPI.setTelemetryEnabled(usage, errors);
  } catch {
    // Statistics must never break the app.
  }
}

function send(event: UsageEvent | ErrorEvent, props?: Props): void {
  try {
    electronAPI.trackEvent(event, props as Record<string, string | number> | undefined);
  } catch {
    // Statistics must never break the app.
  }
}

/** A usage event (Settings › Privacy › Usage statistics). */
export function track<P extends Props>(event: TelemetryEvent, props?: ExactTelemetryProps<P>): void {
  if (usageEnabled) send(event, props);
}

/** Where the user met the error. */
export type ErrorSurface = 'widget' | 'toast' | 'log' | 'crash';

// Once per signature and per session: a Live that fails every 2 s counts once.
const shownSignatures = new Set<string>();

/**
 * error_shown (Settings › Privacy › Error statistics): its code, its
 * operation, where it showed, its signature, and for a bug its position in the
 * built code. Never its text.
 */
export function trackErrorShown(error: AppErrorDto, surface: ErrorSurface): void {
  if (!errorsEnabled) return;
  const fp = errorFingerprint(error);
  if (shownSignatures.has(fp)) return;
  shownSignatures.add(fp);
  const props: Props = { code: error.code, op: error.op, surface, fp };
  if (error.broker) props.broker = error.broker;
  if (error.code === 'bug') {
    const where = errorWhere(error);
    if (where) props.where = where;
  }
  send('error_shown', props);
}

/** error_reported: how a report left (copied, saved, emailed), with its signature. */
export function trackErrorReported(via: 'copy' | 'save' | 'email', error: AppErrorDto, fp: string): void {
  if (errorsEnabled) send('error_reported', { via, code: error.code, fp });
}
