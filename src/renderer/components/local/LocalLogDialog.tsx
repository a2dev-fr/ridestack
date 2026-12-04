import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { ArrowClockwise16Regular, FolderOpen16Regular } from '@fluentui/react-icons';
import { electronAPI } from '../../electronApi';

const useStyles = makeStyles({
  surface: { width: 'min(860px, calc(100vw - 32px))', maxWidth: '860px' },
  log: {
    margin: 0,
    height: '420px',
    overflow: 'auto',
    padding: '10px 12px',
    border: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '12px',
    lineHeight: '18px',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  empty: { color: tokens.colorNeutralForeground3 },
});

interface Props {
  /** The local broker whose log shows; null: closed. */
  id: string | null;
  label: string;
  onClose: () => void;
}

/** The emulator's log since its last start (the one before is kept next to it). */
export function LocalLogDialog({ id, label, onClose }: Props) {
  const styles = useStyles();
  const [lines, setLines] = useState<string[]>([]);
  const load = useCallback(() => {
    if (!id) return;
    electronAPI.getLocalLog(id).then(setLines, () => setLines([]));
  }, [id]);
  useEffect(() => {
    setLines([]);
    load();
  }, [load]);

  return (
    <Dialog open={id !== null} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>Emulator log · {label}</DialogTitle>
          <DialogContent>
            <pre className={styles.log}>
              {lines.length > 0 ? lines.join('\n') : <span className={styles.empty}>Nothing logged since the last start.</span>}
            </pre>
          </DialogContent>
          <DialogActions>
            <Button icon={<FolderOpen16Regular />} onClick={() => id && void electronAPI.openLocalFolder(id)}>
              Open the folder
            </Button>
            <Button icon={<ArrowClockwise16Regular />} onClick={load}>
              Refresh
            </Button>
            <Button appearance="primary" onClick={onClose}>
              Close
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
