// What stopped Ridestack, or part of it: an exception main didn't catch, the
// window's process that died, a page that couldn't render at all. Told to the
// window at once when it can hear; otherwise kept (crashes.json, the last few)
// and offered at the next start, in a toast whose Details open the report.
import { app, type WebContents } from 'electron';
import Store from 'electron-store';
import { handle } from './ipc/handle';
import { toMainError } from './brokers/engine/errors';
import { isAppErrorDto, newErrorId, type AppErrorDto } from '../shared/errors';
import { removeSecretsDeep } from '../shared/redact';
import type { CrashRecord } from '../shared/types';

const MAX_KEPT = 5;
/** A window that keeps dying isn't reloaded forever: at most this many times a minute. */
const MAX_RELOADS = 3;

const store = new Store<{ pending: CrashRecord[] }>({ name: 'crashes', defaults: { pending: [] } });

let windowContents: WebContents | null = null;
const reloads: number[] = [];

function keep(record: CrashRecord): void {
  try {
    // Written to disk: no password, key or token in it (an error's text can quote one).
    store.set('pending', [...store.get('pending'), removeSecretsDeep(record)].slice(-MAX_KEPT));
  } catch {
    // Nowhere to keep it: the terminal of a development build still has it.
  }
}

/** The window, when it is there to hear. */
function listening(): WebContents | null {
  const wc = windowContents;
  return wc && !wc.isDestroyed() && !wc.isCrashed() && !wc.isLoading() ? wc : null;
}

/** An exception nothing in main caught: a bug, whatever it says. */
function inMain(err: unknown, op: string, quiet: boolean): void {
  try {
    console.error(`[${op}]`, err);
    const error: AppErrorDto = { ...toMainError(err, op).toDto(), code: 'bug' };
    const record: CrashRecord = { kind: 'main', error, quiet };
    const wc = listening();
    if (wc) wc.send('app:crash', record);
    else keep(record);
  } catch {
    // A failure here must not loop back into this handler.
  }
}

/** Main's crash handlers; call before anything else runs. */
export function watchCrashes(): void {
  // Uncaught, the process goes on (Electron would show its own error box): the user is told.
  process.on('uncaughtException', (err) => inMain(err, 'uncaughtException', false));
  // A promise nobody awaited: logged and counted, no toast (a missing catch, rarely fatal).
  process.on('unhandledRejection', (reason) => inMain(reason, 'unhandledRejection', true));
  app.on('render-process-gone', (_e, wc, details) => {
    if (details.reason === 'clean-exit') return;
    console.error('[render-process-gone]', details.reason, details.exitCode);
    const message = `The window’s process stopped (${details.reason}, exit code ${details.exitCode}).`;
    keep({
      kind: 'render',
      error: {
        id: newErrorId(),
        code: 'bug',
        op: 'window',
        message,
        causes: [{ name: 'RenderProcessGone', code: details.reason, message }],
        origin: 'main',
        at: Date.now(),
      },
    });
    // Reloaded, the window offers the report; a window that keeps dying stays as it is.
    const now = Date.now();
    while (reloads.length > 0 && now - reloads[0] > 60_000) reloads.shift();
    if (reloads.length < MAX_RELOADS && !wc.isDestroyed()) {
      reloads.push(now);
      // Not from inside the event: reloading a process that is still going away can take main down with it.
      setTimeout(() => {
        if (!wc.isDestroyed()) wc.reload();
      }, 500);
    }
  });
}

/** The window crash reports go to, and the IPC it asks them with. */
export function setCrashWindow(wc: WebContents): void {
  windowContents = wc;
}

export function registerCrashIpc(): void {
  // Kept reports, given once: the window shows them, then they're gone from here.
  handle('app:crashes:take', () => {
    const pending = store.get('pending');
    store.set('pending', []);
    return pending;
  });
  // The page couldn't render at all (the window's last error boundary): kept for the next load.
  handle('app:crashes:record', (_e, error: unknown) => {
    if (isAppErrorDto(error)) keep({ kind: 'window', error: { ...error, code: 'bug' } });
  });
}
