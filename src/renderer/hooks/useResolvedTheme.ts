import { createContext, useContext, useEffect, useState } from 'react';
import type { BuiltLook } from '../theme/look';
import { electronAPI } from '../electronApi';

const QUERY = '(prefers-color-scheme: dark)';

/** Whether Windows is in dark mode, following its changes. */
export function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia?.(QUERY).matches ?? true);
  useEffect(() => {
    const media = window.matchMedia?.(QUERY);
    if (!media) return;
    const onChange = (): void => setDark(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return dark;
}

/** The Windows accent colour while `follow` is on (null until known, or where there is none). */
export function useWindowsAccent(follow: boolean): string | null {
  const [color, setColor] = useState<string | null>(null);
  useEffect(() => {
    if (!follow) return;
    let alive = true;
    void electronAPI.getAccentColor().then(
      (c) => {
        if (alive) setColor(c);
      },
      () => undefined,
    );
    const off = electronAPI.onAccentColorChanged((c) => setColor(c));
    return () => {
      alive = false;
      off();
    };
  }, [follow]);
  return follow ? color : null;
}

/**
 * The mode actually shown: the setting, or Windows' own for "Same as Windows". Provided by App,
 * and again by an environment's theme inside its tabs (its own mode).
 */
export const ResolvedThemeContext = createContext<'dark' | 'light'>('dark');

export function useResolvedTheme(): 'dark' | 'light' {
  return useContext(ResolvedThemeContext);
}

/**
 * The look as built for both modes, and the accent it was built from. Provided by App, and
 * again by an environment's theme (theme/EnvironmentThemeScope.tsx) inside its tabs.
 */
export const AppearanceContext = createContext<{ built: BuiltLook; accent: string } | null>(null);

export function useAppearance(): { built: BuiltLook; accent: string } {
  const value = useContext(AppearanceContext);
  if (!value) throw new Error('useAppearance needs App’s AppearanceContext');
  return value;
}
