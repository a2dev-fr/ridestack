// The workspaces the window knows (lot 4, decision 15A): the folders open (several at once), the
// recent ones (pinned or not), and the one shown in place of the tabs, like Settings. Main keeps
// them (sql/workspaces.ts); this only follows and asks.
import { useCallback, useEffect, useState } from 'react';
import type { SqlWorkspacesState } from '../../../../shared/types';
import { FEATURE_SQL } from '../../../../shared/features';
import { electronAPI } from '../../../electronApi';
import { useErrors } from '../../../hooks/useErrors';

export interface WorkspacesControl {
  state: SqlWorkspacesState;
  /** The workspace shown in place of the tabs. */
  shown: string | null;
  show: (id: string) => void;
  hide: () => void;
  openFolder: () => void;
  open: (path: string) => void;
  close: (id: string) => void;
  pin: (path: string, pinned: boolean) => void;
  forget: (path: string) => void;
  refresh: () => void;
}

/** `onShow`: a workspace is shown (the settings close). */
export function useWorkspaces(onShow?: () => void): WorkspacesControl {
  const { report } = useErrors();
  const [state, setState] = useState<SqlWorkspacesState>({ open: [], recents: [] });
  const [shown, setShownState] = useState<string | null>(null);
  const setShown = useCallback(
    (next: string | null | ((s: string | null) => string | null)) => {
      setShownState(next);
      if (typeof next === 'string') onShow?.();
    },
    [onShow],
  );
  const failed = useCallback((message: string) => (err: unknown) => void report(err, { source: 'sql', message, toast: { title: message } }), [report]);
  const refresh = useCallback(() => {
    if (!FEATURE_SQL) return;
    electronAPI.wsState().then(setState, failed('Couldn’t read the workspaces'));
  }, [failed]);
  useEffect(refresh, [refresh]);
  const openFolder = useCallback(() => {
    electronAPI.wsOpenFolder().then((v) => {
      if (!v) return;
      refresh();
      setShown(v.id);
    }, failed('Couldn’t open the folder'));
  }, [refresh, failed, setShown]);
  const open = useCallback(
    (path: string) => {
      electronAPI.wsOpen(path).then((v) => {
        refresh();
        setShown(v.id);
      }, failed('Couldn’t open the workspace'));
    },
    [refresh, failed, setShown],
  );
  const close = useCallback(
    (id: string) => {
      setShown((s) => (s === id ? null : s));
      electronAPI.wsClose(id).then(setState, failed('Couldn’t close the workspace'));
    },
    [failed, setShown],
  );
  const pin = useCallback((path: string, pinned: boolean) => void electronAPI.wsPin(path, pinned).then(setState, failed('Couldn’t pin it')), [failed]);
  const forget = useCallback(
    (path: string) => {
      setShown((s) => (state.open.find((w) => w.path === path)?.id === s ? null : s));
      electronAPI.wsForget(path).then(setState, failed('Couldn’t remove it'));
    },
    [failed, state.open, setShown],
  );
  const show = useCallback((id: string) => setShown(id), [setShown]);
  const hide = useCallback(() => setShownState(null), []);
  return { state, shown, show, hide, openFolder, open, close, pin, forget, refresh };
}
