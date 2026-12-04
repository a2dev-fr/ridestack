// An environment's own theme (Settings › Environments): its tabs, once
// connected, look the way it says (a PROD tab dark with a red accent), while
// the title bar and the start page keep the app's theme. Pure: the store
// checks what the window sends with it, the window resolves it against the
// app's look. No Node or Electron imports: the renderer bundles it too.
import type { EnvironmentColor, EnvironmentTheme, EnvironmentThemeMode } from './types';

export const ENVIRONMENT_THEME_MODES: readonly EnvironmentThemeMode[] = ['app', 'light', 'dark', 'system'];

/** Following the app in everything: what an environment without a theme does. */
export const APP_THEME: EnvironmentTheme = { mode: 'app', accent: 'app' };

/** The accent of each environment colour: the Fluent palette's primary shade. */
export const ENVIRONMENT_ACCENTS: Record<EnvironmentColor, string> = {
  red: '#d13438',
  darkOrange: '#da3b01',
  marigold: '#eaa300',
  green: '#107c10',
  teal: '#038387',
  blue: '#0078d4',
  purple: '#5c2e91',
  pink: '#e43ba6',
  brown: '#8e562e',
  platinum: '#859599',
};

const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

/**
 * A stored or sent theme, anything unknown back to the app's; undefined
 * when it follows the app in everything (nothing to keep).
 */
export function checkEnvironmentTheme(value: unknown): EnvironmentTheme | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const src = value as { mode?: unknown; accent?: unknown };
  const mode = ENVIRONMENT_THEME_MODES.includes(src.mode as EnvironmentThemeMode) ? (src.mode as EnvironmentThemeMode) : 'app';
  const accent = src.accent === 'environment' ? 'environment' : isHex(src.accent) ? src.accent.toLowerCase() : 'app';
  return mode === 'app' && accent === 'app' ? undefined : { mode, accent };
}

/** What the app shows: its mode (Windows' own resolved), Windows' mode, its accent. */
export interface AppThemeState {
  dark: boolean;
  systemDark: boolean;
  accent: string;
}

/** What an environment's tab shows, when it differs from the app. */
export interface ResolvedEnvironmentTheme {
  dark: boolean;
  accent: string;
}

/**
 * The mode and accent of an environment's tabs; null when they look like the
 * app (no theme, or one that comes to the same).
 */
export function resolveEnvironmentTheme(
  theme: EnvironmentTheme | undefined,
  color: EnvironmentColor,
  app: AppThemeState,
): ResolvedEnvironmentTheme | null {
  const checked = checkEnvironmentTheme(theme);
  if (!checked) return null;
  const dark = checked.mode === 'app' ? app.dark : checked.mode === 'system' ? app.systemDark : checked.mode === 'dark';
  const accent =
    checked.accent === 'app' ? app.accent : checked.accent === 'environment' ? (ENVIRONMENT_ACCENTS[color] ?? app.accent) : checked.accent;
  return dark === app.dark && accent.toLowerCase() === app.accent.toLowerCase() ? null : { dark, accent };
}

const MODE_WORDS: Record<EnvironmentThemeMode, string> = {
  app: '',
  light: 'Light',
  dark: 'Dark',
  system: 'Same as Windows',
};

/** A closed card's chip: "Dark · its colour"; null when it follows the app. */
export function environmentThemeSummary(theme: EnvironmentTheme | undefined): string | null {
  const checked = checkEnvironmentTheme(theme);
  if (!checked) return null;
  const accent = checked.accent === 'app' ? '' : checked.accent === 'environment' ? 'its colour' : 'own accent';
  const mode = MODE_WORDS[checked.mode];
  if (mode && accent) return `${mode} · ${accent}`;
  return mode ? `${mode} theme` : `App theme · ${accent}`;
}
