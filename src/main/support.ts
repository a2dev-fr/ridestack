// "Email support" in the Error details dialog: opens the user's email app on a
// message to Ridestack's support address. The address is fixed here; the window
// gives only the subject and a short body (the full report goes by the clipboard:
// mailto carries no attachment, and some email apps cut long links).
import { clipboard, shell } from 'electron';
import { handle } from './ipc/handle';
import { SUPPORT_EMAIL } from '../shared/errors';

const MAX_SUBJECT = 200;
const MAX_BODY = 1_500;
/** A report is a few kilobytes; this is far above, and still bounded. */
const MAX_COPY = 500_000;

export function registerSupportIpc(): void {
  handle('app:emailSupport', async (_e, subject: unknown, body: unknown) => {
    if (typeof subject !== 'string' || typeof body !== 'string') throw new Error('Nothing to send.');
    const s = subject.replace(/[\r\n]+/g, ' ').slice(0, MAX_SUBJECT);
    const b = body.slice(0, MAX_BODY);
    await shell.openExternal(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(s)}&body=${encodeURIComponent(b)}`);
  });
  // The report to the clipboard from main: the window's clipboard needs the window
  // focused, which an email app opening at the same moment can take away.
  handle('app:copyText', async (_e, text: unknown) => {
    if (typeof text !== 'string') throw new Error('Nothing to copy.');
    await clipboard.writeText(text.slice(0, MAX_COPY));
  });
}
