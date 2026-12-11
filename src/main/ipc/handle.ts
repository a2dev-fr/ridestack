import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { isAppFrame } from '../appUrl';
import { ipcFailure } from '../brokers/engine/errors';
import { sessionKind } from '../brokers/session';

/** The operation an IPC channel stands for: "broker:peekMessages" → "peekMessages"; others keep their prefix. */
export function opOfChannel(channel: string): string {
  return channel.startsWith('broker:') ? channel.slice('broker:'.length) : channel;
}

/**
 * ipcMain.handle with its failures classified: the window gets an AppError
 * (src/shared/errors.ts) instead of Electron's "Error invoking remote method"
 * text. Every invoke channel of main registers through this.
 *
 * Only the app's own page is answered (its main frame, still on index.html):
 * a frame or page that got into the window some other way gets nothing.
 */
export function handle<A extends unknown[]>(
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: A) => unknown,
): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]) => {
    try {
      if (!isAppFrame(event.senderFrame)) throw new Error('Not allowed from this page.');
      return await listener(event, ...(args as A));
    } catch (err) {
      // A broker or storage call's first argument is its tab's session id.
      const broker = channel.startsWith('broker:') || channel.startsWith('storage:') ? sessionKind(args[0]) : undefined;
      throw ipcFailure(err, opOfChannel(channel), broker);
    }
  });
}

/** ipcMain.on for the messages the window sends without an answer, from the app's own page only. */
export function listen<A extends unknown[]>(
  channel: string,
  listener: (event: IpcMainEvent, ...args: A) => void,
): void {
  ipcMain.on(channel, (event, ...args: unknown[]) => {
    if (isAppFrame(event.senderFrame)) listener(event, ...(args as A));
  });
}
