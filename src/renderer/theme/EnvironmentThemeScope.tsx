import { createContext, createElement, useCallback, useContext, useMemo, type ReactElement, type ReactNode } from 'react';
import { FluentProvider, type Theme } from '@fluentui/react-components';
import type { ConnectionEnvironment } from '../../shared/types';
import { resolveEnvironmentTheme } from '../../shared/environmentTheme';
import { SettingsContext } from '../hooks/useSettings';
import { AppearanceContext, ResolvedThemeContext, useAppearance, useResolvedTheme, useSystemDark } from '../hooks/useResolvedTheme';
import { buildLook, themeWithVars } from './look';
import { CopyMenuOutlet } from '../components/copy/CopyMenu';

// An environment's own theme (Settings › Environments, shared/environmentTheme.ts): a
// nested FluentProvider around a connection tab, and around the status bar while that
// tab is shown. Fluent's portals (dialogs, menus, popovers, tooltips) take the class
// of the provider they open from, so they follow; toasts go to App's one Toaster, so
// useNotify wraps their content in the tab's theme (EnvironmentToastContext).

/** Wraps a toast's content in the theme of the tab it comes from; null: the app's. */
export const EnvironmentToastContext = createContext<((content: ReactElement) => ReactElement) | null>(null);

/** Identity outside an environment's themed tab. */
export function useToastWrap(): (content: ReactElement) => ReactElement {
  const wrap = useContext(EnvironmentToastContext);
  return useCallback((content: ReactElement) => (wrap ? wrap(content) : content), [wrap]);
}

/** The theme an environment gives its tabs: null when they look like the app. */
export function useEnvironmentTheme(environment: ConnectionEnvironment | undefined, applied: boolean): { theme: Theme; dark: boolean; accent: string; built: ReturnType<typeof buildLook> } | null {
  const app = useAppearance();
  const appDark = useResolvedTheme() === 'dark';
  const systemDark = useSystemDark();
  const { look } = useContext(SettingsContext);
  const resolved =
    applied && environment
      ? resolveEnvironmentTheme(environment.theme, environment.color, { dark: appDark, systemDark, accent: app.accent })
      : null;
  const dark = resolved?.dark;
  const accent = resolved?.accent;
  return useMemo(() => {
    if (dark === undefined || accent === undefined) return null;
    const built = accent.toLowerCase() === app.accent.toLowerCase() ? app.built : buildLook(look, accent);
    return { theme: themeWithVars(built, dark), dark, accent, built };
  }, [dark, accent, app, look]);
}

const CONTENTS = { display: 'contents' } as const;

/**
 * The tab's view in its environment's theme (`applied`: once it connects, so the start page
 * keeps the app's). Always a provider, so the view never remounts when the theme comes or goes;
 * `display: contents`, so it changes no layout (the view paints its own background).
 */
export function EnvironmentThemeScope({
  environment,
  applied,
  children,
}: {
  environment: ConnectionEnvironment | undefined;
  applied: boolean;
  children: ReactNode;
}) {
  const app = useAppearance();
  const appDark = useResolvedTheme() === 'dark';
  const own = useEnvironmentTheme(environment, applied);
  const dark = own ? own.dark : appDark;
  const theme = own ? own.theme : app.built[appDark ? 'dark' : 'light'];
  const appearance = useMemo(() => (own ? { built: own.built, accent: own.accent } : app), [own, app]);
  const wrap = useMemo(
    () =>
      own
        ? (content: ReactElement) =>
            createElement(FluentProvider, { theme: own.theme, style: { backgroundColor: 'transparent', colorScheme: own.dark ? 'dark' : 'light' } }, content)
        : null,
    [own],
  );
  return (
    <FluentProvider theme={theme} style={{ ...CONTENTS, colorScheme: dark ? 'dark' : 'light' }}>
      <AppearanceContext.Provider value={appearance}>
        <ResolvedThemeContext.Provider value={dark ? 'dark' : 'light'}>
          <EnvironmentToastContext.Provider value={wrap}>
            {children}
            {/* The right-click menu of a click in this tab, in its theme. */}
            <CopyMenuOutlet />
          </EnvironmentToastContext.Provider>
        </ResolvedThemeContext.Provider>
      </AppearanceContext.Provider>
    </FluentProvider>
  );
}
