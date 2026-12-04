// The window of a test run that an agent drives (RIDESTACK_WINDOW=offscreen, flavor.ts). It is
// shown, so Chromium draws it and the page is visible as for a user, but outside every screen,
// never activated and without a taskbar button: the user's desktop doesn't change.
import { screen, type BrowserWindow, type Rectangle } from 'electron';

const GAP = 200;

const overlaps = (a: Rectangle, b: Rectangle): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Outside every screen, nearest to the main one: Windows fits a window to the work area of the
 * screen nearest to it, and draws it at that screen's scale.
 */
function position(width: number, height: number): { x: number; y: number } {
  const screens = screen.getAllDisplays().map((d) => d.bounds);
  const main = screen.getPrimaryDisplay();
  const p = main.bounds;
  const left = Math.min(...screens.map((b) => b.x));
  const top = Math.min(...screens.map((b) => b.y));
  const right = Math.max(...screens.map((b) => b.x + b.width));
  const bottom = Math.max(...screens.map((b) => b.y + b.height));
  const places = [
    { x: p.x, y: top - height - GAP },
    { x: p.x, y: bottom + GAP },
    { x: left - width - GAP, y: p.y },
    { x: right + GAP, y: p.y },
  ];
  return places.find((at) => screen.getDisplayMatching({ ...at, width, height }).id === main.id) ?? places[0];
}

/** The window's options: placed off screen, hidden until `showOffscreen`, no taskbar button. */
export function offscreenOptions(width: number, height: number): { x: number; y: number; show: false; skipTaskbar: true } {
  return { ...position(width, height), show: false, skipTaskbar: true };
}

/** Shows the window without taking the focus, and puts it back off screen when screens change. */
export function showOffscreen(win: BrowserWindow): void {
  const keepAway = (): void => {
    if (win.isDestroyed()) return;
    const bounds = win.getBounds();
    if (!screen.getAllDisplays().some((d) => overlaps(bounds, d.bounds))) return;
    const { x, y } = position(bounds.width, bounds.height);
    win.setPosition(x, y);
  };
  screen.on('display-added', keepAway);
  screen.on('display-removed', keepAway);
  screen.on('display-metrics-changed', keepAway);
  win.on('moved', keepAway);
  win.once('closed', () => {
    screen.off('display-added', keepAway);
    screen.off('display-removed', keepAway);
    screen.off('display-metrics-changed', keepAway);
  });
  win.showInactive();
}
