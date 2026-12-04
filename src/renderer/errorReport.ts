// The error report: one text, the same everywhere (what the Error details dialog
// shows, what Copy report puts on the clipboard, what Save… writes, what the email
// asks to paste). Masked by default (src/shared/redact.ts); in English, like the app.
import { SUPPORT_EMAIL, errorFingerprint, errorWhere, type AppError } from '../shared/errors';
import { createMasker, removeSecrets, type KnownName } from '../shared/redact';
import type { AppInfo } from '../shared/types';
import type { LogEntry } from './hooks/useLogger';
import { ERROR_KINDS, causeLine } from './errorText';

export interface ReportContext {
  /** What failed: "Couldn’t read the messages". */
  title: string;
  app?: AppInfo | null;
  /** The connection's label, and its environment's name. */
  connection?: string;
  environment?: string;
  /** The activity log, for the lines before the error. */
  log: readonly LogEntry[];
  /** What to mask when masking (src/renderer/knownNames.ts). */
  names: readonly KnownName[];
}

export interface ErrorReport {
  /** The dialog's tabs. */
  sections: { error: string; stack: string; context: string; activity: string };
  /** The whole report. */
  text: string;
  /** For the email: the report itself goes by the clipboard. */
  subject: string;
  body: string;
  /** The error's signature (what the error statistics count). */
  fingerprint: string;
}

const ACTIVITY_LINES = 20;

const field = (label: string, value: string): string => `${label.padEnd(11)}${value}`;
const utc = (ms: number): string => new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
const clock = (ms: number): string => new Date(ms).toTimeString().slice(0, 8);

export function buildReport(error: AppError, ctx: ReportContext, masked: boolean): ErrorReport {
  // One masker for the whole report: a name keeps its number in every section.
  const masker = masked ? createMasker(ctx.names) : null;
  const clean = (s: string, hosts = true): string => (masker ? masker.mask(s, { hosts }) : removeSecrets(s));
  const fingerprint = errorFingerprint(error);
  const where = errorWhere(error);
  const app = ctx.app;
  const kind = ERROR_KINDS[error.code];

  const title = clean(ctx.title);
  const header = clean([`Ridestack error report · ${error.id}`, `${ctx.title} — ${kind} (${error.code})`, causeLine(error)].join('\n'));

  const errorText = clean(
    [
      field('code', `${error.code} (${error.code === 'bug' ? 'unexpected' : 'expected'})`),
      field('operation', error.op),
      field('message', error.message),
      ...error.causes.map((c, i) =>
        field(`cause ${i + 1}`, [c.name, c.code && `code ${c.code}`, c.message !== error.message && c.message].filter(Boolean).join(' · ')),
      ),
      ...(where ? [field('where', where)] : []),
      ...(error.retryAfterMs ? [field('retry', `after ${Math.round(error.retryAfterMs / 1000)} s`)] : []),
    ].join('\n'),
  );

  const contextText = clean(
    [
      field('Error ID', error.id),
      field('Signature', fingerprint),
      field('Time', utc(error.at)),
      ...(app ? [field('Ridestack', `${app.version} · ${app.flavor}`), field('System', `${app.os} · ${app.arch} · ${navigator.language}`)] : []),
      ...(error.broker ? [field('Broker', error.broker)] : []),
      ...(ctx.connection ? [field('Connection', [ctx.connection, ctx.environment].filter(Boolean).join(' · '))] : []),
      field('Operation', error.op),
    ].join('\n'),
  );

  // Stacks are code: their dotted words aren't hosts.
  const stackText = error.stack
    ? clean(`${error.origin === 'main' ? 'Main process' : 'Window'}\n${error.stack}`, false)
    : 'No stack: the error came with none.';

  const before = ctx.log.filter((e) => e.ts <= error.at + 1_000).slice(-ACTIVITY_LINES);
  const activityText = before.length
    ? clean(before.map((e) => `${clock(e.ts)}  ${e.level.padEnd(7)}  ${e.message}${e.level === 'error' || e.level === 'warn' ? (e.detail ? ` — ${e.detail}` : '') : ''}`).join('\n'))
    : 'Nothing in the activity log.';

  const footer = masked
    ? 'Names and addresses hidden. Keys, passwords and tokens removed.'
    : 'Names and addresses shown. Keys, passwords and tokens removed.';

  const text = [
    header,
    '',
    contextText,
    '',
    'Error',
    indent(errorText),
    '',
    'Stack',
    indent(stackText),
    '',
    'Recent activity',
    indent(activityText),
    '',
    footer,
    '',
  ].join('\n');

  const subject = `[Ridestack] ${error.id} · ${title} (${error.code})`;
  const body = [
    'Hello,',
    '',
    'Ridestack showed an error:',
    `${title} — ${kind}`,
    `Error ${error.id}${app ? ` · Ridestack ${app.version} (${app.flavor}) · ${app.os}` : ''}`,
    '',
    'What I was doing (optional):',
    '',
    '',
    `The full report is on the clipboard: paste it below (Ctrl+V). If it isn’t, save it from Ridestack and attach it to this email to ${SUPPORT_EMAIL}.`,
    '',
  ].join('\n');

  return {
    sections: { error: errorText, stack: stackText, context: contextText, activity: activityText },
    text,
    subject,
    body,
    fingerprint,
  };
}

function indent(text: string): string {
  return text
    .split('\n')
    .map((l) => `  ${l}`)
    .join('\n');
}
