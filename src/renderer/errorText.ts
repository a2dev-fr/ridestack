// The words for an error, by its code: what LoadError, the Error details dialog and
// the report all say. The broker's own words come after Ridestack's.
import type { AppError, ErrorCode } from '../shared/errors';

/** The bold lead of the cause, by code; `refused` has none: the broker's words say it. */
export const ERROR_LEADS: Record<ErrorCode, string> = {
  auth: 'Access refused.',
  network: 'Can’t reach the broker.',
  notFound: 'Not found.',
  busy: 'The broker is busy.',
  timeout: 'No answer in time.',
  refused: '',
  bug: 'Unexpected error.',
};

/** The code in a few words, for the report and the dialog's title line. */
export const ERROR_KINDS: Record<ErrorCode, string> = {
  auth: 'access refused',
  network: 'broker unreachable',
  notFound: 'not found',
  busy: 'broker busy',
  timeout: 'no answer in time',
  refused: 'refused',
  bug: 'unexpected error',
};

const MAX_CAUSE = 280;

/** The cause to show: the broker's words, without what only support reads (Service Bus tracking ids). */
export function causeText(error: AppError): string {
  if (error.code === 'bug') return 'This isn’t supposed to happen. Try again; if it happens again, send us the report.';
  const text = error.message.replace(/[\s,.;]*TrackingId:[\s\S]*$/, '').trim();
  return text.length > MAX_CAUSE ? `${text.slice(0, MAX_CAUSE - 1)}…` : text;
}

/** The cause in one line: the lead, then the broker's words. */
export function causeLine(error: AppError): string {
  return [ERROR_LEADS[error.code], causeText(error)].filter(Boolean).join(' ');
}

/** What the user can do about it, by code. */
export const ERROR_ADVICE: Record<ErrorCode, string[]> = {
  auth: [
    'Check that the connection’s key or user has the rights this needs (reading messages needs Listen on Service Bus, Manage to see counts and settings).',
    'Edit the connection to change the key or the password: the tab connects again by itself.',
  ],
  network: [
    'Check the network, a VPN or a proxy: the broker must be reachable from this computer.',
    'Ridestack tries again by itself a few times; Retry tries now.',
  ],
  notFound: ['Refresh the list: what was deleted or renamed elsewhere disappears from it.'],
  busy: [
    'Wait a little: the broker asked Ridestack to slow down, and Ridestack tries again by itself.',
    'A purge or a Load all on a large queue can cause it; they slow down by themselves.',
  ],
  timeout: ['Retry. If it keeps happening, the broker may be overloaded: try again later.'],
  refused: ['The broker’s answer above says what it refused: change what was asked, then try again.'],
  bug: [
    'Retry: it may not happen again.',
    'If it does, send us the report: it says where Ridestack broke. Names and addresses stay hidden unless you show them.',
  ],
};

/** Access refused on Azure Storage: data roles and SAS rights, not Service Bus's Listen and Manage. */
const STORAGE_AUTH_ADVICE = [
  'With an Azure account, reading blobs, queues or tables needs a Storage … Data role (Reader to read, Contributor to change): Owner, Contributor and Reader on the account don’t open the data.',
  'With a SAS, check its services, resource types, permissions, IP range and expiry; with a key, that it wasn’t rotated.',
  'Edit the connection to change the key or the SAS: the tab connects again by itself.',
];

/** What the user can do about it: by code, and for access refused by broker. */
export function adviceFor(error: AppError): string[] {
  if (error.code === 'auth' && (error.broker === 'storage' || error.broker === 'queuestorage')) return STORAGE_AUTH_ADVICE;
  return ERROR_ADVICE[error.code];
}
