import { useState, type ReactElement, type ReactNode } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { NamespaceNote } from './NamespaceNote';
import { useNameConfirmation } from './NameConfirmation';

const useStyles = makeStyles({
  error: {
    marginTop: '12px',
    color: tokens.colorPaletteRedForeground1,
    fontSize: tokens.fontSizeBase200,
  },
  // Destructive confirmation: red, as the action it starts.
  danger: {
    backgroundColor: tokens.colorPaletteRedBackground3,
    color: tokens.colorNeutralForegroundOnBrand,
    ':hover': { backgroundColor: tokens.colorPaletteRedForeground1, color: tokens.colorNeutralForegroundOnBrand },
    ':hover:active': { backgroundColor: tokens.colorPaletteRedForeground1, color: tokens.colorNeutralForegroundOnBrand },
  },
});

interface Props {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  confirmIcon?: ReactElement;
  onCancel: () => void;
  /** Rejecting keeps the dialog open and shows the error. */
  onConfirm: () => Promise<void> | void;
  /**
   * The entity's name, typed to confirm when the tab's environment asks for
   * it (Settings › Environments; on for PROD).
   */
  confirmName?: string;
  /** Another way out, at the start of the buttons ("Export configuration…" before a delete). */
  secondaryAction?: ReactNode;
}

/** Confirmation with a busy state; closes itself only when onConfirm succeeds. */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  confirmIcon,
  onCancel,
  onConfirm,
  confirmName,
  secondaryAction,
}: Props) {
  const styles = useStyles();
  const typing = useNameConfirmation(confirmName, open);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Each opening starts without the previous one's error, however that one
  // was closed (Cancel, Escape, or the parent).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setError(null);
  }

  const confirm = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(_, d) => {
        if (!d.open && !busy) {
          setError(null);
          onCancel();
        }
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>
            {typing.bar}
            {children}
            {/* Every use is destructive: say which namespace it hits. */}
            <NamespaceNote />
            {typing.field}
            {error && <div className={styles.error}>{error}</div>}
          </DialogContent>
          {secondaryAction && <DialogActions position="start">{secondaryAction}</DialogActions>}
          <DialogActions>
            <Button
              appearance="secondary"
              disabled={busy}
              onClick={() => {
                setError(null);
                onCancel();
              }}
            >
              Cancel
            </Button>
            <Button
              appearance="primary"
              // Red only while it can be pressed: disabled keeps the neutral look.
              className={busy || !typing.satisfied ? undefined : styles.danger}
              disabled={busy || !typing.satisfied}
              icon={busy ? <Spinner size="tiny" /> : confirmIcon}
              onClick={() => void confirm()}
            >
              {confirmLabel}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
