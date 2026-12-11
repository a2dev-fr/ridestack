// Where local brokers keep their files and where the emulator is.
import { app } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const EXE = process.platform === 'win32' ? 'busrider-emulator.exe' : 'busrider-emulator';

/** Folder of all local brokers, in the data folder. */
export function localRoot(): string {
  return path.join(app.getPath('userData'), 'local');
}

/** A local broker's folder: its messages (emulator-state.bin), log and certificate. */
export function localDataDir(folder: string): string {
  return path.join(localRoot(), folder);
}

/** resources/emulator, as packaged (forge.config.ts) or as `npm run emulator` leaves it. */
function emulatorDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'emulator')
    : path.join(app.getAppPath(), 'resources', 'emulator');
}

export function emulatorPath(): string {
  return path.join(emulatorDir(), EXE);
}

export function emulatorAvailable(): boolean {
  return existsSync(emulatorPath());
}

let version: string | undefined;

/** "0.4.0", written next to the emulator when it was built. */
export function emulatorVersion(): string | undefined {
  if (version === undefined) {
    try {
      version = readFileSync(path.join(emulatorDir(), 'version.txt'), 'utf8').trim();
    } catch {
      version = '';
    }
  }
  return version || undefined;
}
