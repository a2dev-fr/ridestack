// Dialog to save a SQL query tab either into an open workspace folder or anywhere on disk.
import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Select,
  Text,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import type { SqlWorkspacesState, SqlWorkspaceView } from '../../../shared/types';
import { electronAPI } from '../../electronApi';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { useOptionalLogger } from '../../hooks/useLogger';
import { defaultQueryFolder, ensureSqlExtension, fileBaseName, workspaceQueryPath } from './querySave';

const useStyles = makeStyles({
  content: { display: 'flex', flexDirection: 'column', gap: '10px' },
  path: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, fontFamily: tokens.fontFamilyMonospace },
  warn: { fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteMarigoldForeground1 },
  error: { fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteRedForeground1 },
});

export interface SavedQueryTarget {
  fileName: string;
  workspace?: { workspaceId: string; path: string };
}

interface Props {
  text: string;
  defaultName: string;
  workspaces: SqlWorkspacesState;
  onClose: () => void;
  onSaved: (target: SavedQueryTarget) => void;
}

export function SaveQueryDialog({ text, defaultName, workspaces, onClose, onSaved }: Props) {
  const styles = useStyles();
  const { report } = useErrors();
  const notify = useNotify();
  const { log } = useOptionalLogger();
  const [where, setWhere] = useState<string>(workspaces.open[0]?.id ?? 'file');
  const [fileName, setFileName] = useState(defaultName);
  const [folder, setFolder] = useState('queries');
  const [folderTouched, setFolderTouched] = useState(false);
  const [wsView, setWsView] = useState<SqlWorkspaceView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (where === 'file') return;
    let live = true;
    electronAPI.wsView(where).then(
      (v) => {
        if (!live) return;
        setWsView(v);
        if (!folderTouched) setFolder(defaultQueryFolder(v.files));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [where, folderTouched]);

  const activeWsView = where === 'file' || wsView?.id !== where ? null : wsView;
  const relPath = workspaceQueryPath(folder, fileName);
  const existingInWs = where !== 'file' && !!activeWsView?.files.some((f) => f.path.toLowerCase() === relPath.toLowerCase());

  const save = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (where === 'file') {
        const cleanName = ensureSqlExtension(fileName);
        const result = await electronAPI.showSaveDialog(cleanName, text);
        if (result.canceled || !result.filePath) {
          setBusy(false);
          return;
        }
        const savedName = fileBaseName(result.filePath);
        log({ level: 'success', source: 'app', message: `Saved query to ${savedName}`, detail: result.filePath });
        notify.done(`Saved ${savedName}`);
        onSaved({ fileName: savedName });
        onClose();
        return;
      }

      if (existingInWs) {
        await electronAPI.wsSaveFile(where, relPath, text);
      } else {
        await electronAPI.wsCreateFiles({ workspaceId: where, files: [{ path: relPath, text }] });
      }
      const wsName = workspaces.open.find((w) => w.id === where)?.name ?? 'the workspace';
      const savedName = fileBaseName(relPath);
      log({ level: 'success', source: 'sql', message: `Saved ${relPath} in ${wsName}` });
      notify.done(`Saved ${relPath}`, `In workspace ${wsName}.`);
      onSaved({ fileName: savedName, workspace: { workspaceId: where, path: relPath } });
      onClose();
    } catch (e) {
      const msg = (e as Error)?.message ?? String(e);
      setError(msg);
      report(e, { source: 'sql', message: 'Couldn’t save the query' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(_, d) => !d.open && !busy && onClose()}>
      <DialogSurface style={{ maxWidth: '520px' }}>
        <DialogBody>
          <DialogTitle>Save query</DialogTitle>
          <DialogContent className={styles.content}>
            <Field label="File name">
              <Input
                autoFocus
                value={fileName}
                spellCheck={false}
                onChange={(_, d) => setFileName(d.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void save();
                }}
              />
            </Field>
            <Field label="Where">
              <Select value={where} onChange={(_, d) => setWhere(d.value)}>
                {workspaces.open.map((w) => (
                  <option key={w.id} value={w.id}>
                    Workspace {w.name} ({w.path})
                  </option>
                ))}
                <option value="file">Choose a folder on this computer…</option>
              </Select>
            </Field>
            {where !== 'file' && (
              <>
                <Field label="Folder in workspace" hint="Empty saves at the workspace root.">
                  <Input
                    value={folder}
                    spellCheck={false}
                    onChange={(_, d) => {
                      setFolder(d.value);
                      setFolderTouched(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void save();
                    }}
                  />
                </Field>
                <Text className={styles.path}>{relPath}</Text>
                {existingInWs && <Text className={styles.warn}>This file already exists in the workspace: saving will replace it.</Text>}
              </>
            )}
            {error && <Text className={styles.error}>{error}</Text>}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" disabled={busy || !fileName.trim()} onClick={() => void save()}>
              {where === 'file' ? 'Choose location…' : existingInWs ? 'Replace' : 'Save'}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
