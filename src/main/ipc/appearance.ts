import { BrowserWindow, systemPreferences } from 'electron';
import { handle, listen } from './handle';

/** Windows' accent colour as "#rrggbb", or null where the system has none. */
function accentColor(): string | null {
  try {
    const value = systemPreferences.getAccentColor(); // "rrggbbaa"
    return /^[0-9a-f]{6}/i.test(value) ? `#${value.slice(0, 6).toLowerCase()}` : null;
  } catch {
    return null;
  }
}

/** The Windows accent colour, for "Follow the Windows accent color" (Settings › Theme & colors). */
export function registerAppearanceIpc(): void {
  handle('app:accentColor', () => accentColor());
  // The minimize / maximize / close buttons are drawn by Windows over the
  // title bar: their symbols take the theme's text colour.
  listen('app:titleBarSymbolColor', (e, color: unknown) => {
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return;
    const win = BrowserWindow.fromWebContents(e.sender);
    try {
      win?.setTitleBarOverlay({ color: '#00000000', symbolColor: color, height: 32 });
    } catch {
      // No overlay on this platform.
    }
  });
  // Windows changed its accent: tell the windows, which follow it if asked.
  systemPreferences.on('accent-color-changed', () => {
    const color = accentColor();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('app:accentColorChanged', color);
    }
  });
}
