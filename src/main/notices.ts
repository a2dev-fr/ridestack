// Settings › About: the third-party notices of this build, which scripts/notices.mjs writes
// when Ridestack is packaged (forge.config.ts), and Chromium's, which Electron ships next to
// Ridestack.exe.
import { app, shell } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { handle } from './ipc/handle';

const NOTICES = 'THIRD-PARTY-NOTICES.txt';

/** In the packaged app's resources; a development build reads the one `npm run notices` writes in out/. */
function noticesPath(): string {
  return app.isPackaged ? path.join(process.resourcesPath, NOTICES) : path.join(app.getAppPath(), 'out', NOTICES);
}

export function registerNoticesIpc(): void {
  handle('app:notices', async () => {
    try {
      return await readFile(noticesPath(), 'utf8');
    } catch (err) {
      // A development build before `npm run notices`: nothing to show, not a failure.
      if (!app.isPackaged && (err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  });
  handle('app:openChromiumNotices', async () => {
    const failed = await shell.openPath(path.join(path.dirname(process.execPath), 'LICENSES.chromium.html'));
    if (failed) throw new Error(failed);
  });
}
