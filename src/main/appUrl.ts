// The app's own page: the only one the window may show (index.ts), the only one whose IPC
// messages main takes (ipc/handle.ts) and the only one granted a permission.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WebFrameMain } from 'electron';

declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const MAIN_WINDOW_VITE_NAME: string;

export const devServerUrl: string | undefined = MAIN_WINDOW_VITE_DEV_SERVER_URL;
export const indexHtml = path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`);

const devOrigin = devServerUrl ? new URL(devServerUrl).origin : null;

/** A file path as compared: normalized, and in one case where the file system ignores it. */
const comparable = (file: string): string => {
  const p = path.normalize(file);
  return process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p;
};
const appFile = comparable(indexHtml);

/** Whether a URL is the app's page: its index.html when packaged, the Vite dev server's origin in dev. */
export function isAppUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (devOrigin) return u.origin === devOrigin;
    // Chromium and Node don't escape a path's characters alike: the paths are compared, decoded.
    return u.protocol === 'file:' && comparable(fileURLToPath(u)) === appFile;
  } catch {
    return false;
  }
}

/** Whether an IPC message comes from the app's page itself: its main frame, still on the app. */
export function isAppFrame(frame: WebFrameMain | null | undefined): boolean {
  return !!frame && frame.parent === null && isAppUrl(frame.url);
}
