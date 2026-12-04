// Toasts for an action that failed with no dialog to show it (a purge, a bulk
// action, an export, a local broker command…), and for one that did only part of
// its work. They stay until closed; the same error again counts in the same toast
// (×3). App renders the one Toaster (APP_TOASTER); hooks dispatch through useNotify.
import { Button, Link, Toast, ToastBody, ToastFooter, ToastTitle, makeStyles, tokens } from '@fluentui/react-components';
import { Dismiss16Regular } from '@fluentui/react-icons';
import type { AppError } from '../../shared/errors';
import { causeLine } from '../errorText';
import { useErrorDetails } from '../hooks/useErrorDetails';

/** The window's toaster: bottom right, above the status bar. */
export const APP_TOASTER = 'ridestack-toasts';

const useStyles = makeStyles({
  count: {
    display: 'inline-flex',
    alignItems: 'center',
    whiteSpace: 'nowrap',
    height: '18px',
    marginLeft: '6px',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    verticalAlign: '1px',
  },
  body: { overflowWrap: 'anywhere' },
  footer: { gap: '16px' },
});

function CloseButton({ onClose }: { onClose: () => void }) {
  return <Button appearance="transparent" size="small" icon={<Dismiss16Regular />} aria-label="Close" onClick={onClose} />;
}

export interface ErrorToastProps {
  error: AppError;
  /** What failed: "Couldn’t purge orders". */
  title: string;
  /** How many times in a row it failed the same way while shown. */
  count: number;
  /** Tries again (only where doing it again is safe). */
  onRetry?: () => void;
  onClose: () => void;
}

export function ErrorToast({ error, title, count, onRetry, onClose }: ErrorToastProps) {
  const styles = useStyles();
  const details = useErrorDetails();
  return (
    <Toast>
      <ToastTitle action={<CloseButton onClose={onClose} />}>
        {/* One run of text: the count follows the title instead of taking a column of its own. */}
        <span>
          {title}
          {count > 1 && <span className={styles.count}>×{count}</span>}
        </span>
      </ToastTitle>
      <ToastBody className={styles.body}>{causeLine(error)}</ToastBody>
      <ToastFooter className={styles.footer}>
        {details && <Link onClick={() => details.show(error, { title })}>Details</Link>}
        {onRetry && <Link onClick={onRetry}>Retry</Link>}
      </ToastFooter>
    </Toast>
  );
}

export interface PartialToastProps {
  /** What was done: "Resubmitted 197 of 200 message(s)". */
  title: string;
  /** Why the rest wasn’t, and what to do. */
  text?: string;
  onClose: () => void;
}

/** Something done that the window doesn't show by itself (a topic created), with what to do next. */
export interface DoneToastProps {
  title: string;
  text?: string;
  actions?: { label: string; onClick: () => void }[];
  onClose: () => void;
}

export function DoneToast({ title, text, actions, onClose }: DoneToastProps) {
  const styles = useStyles();
  return (
    <Toast>
      <ToastTitle action={<CloseButton onClose={onClose} />}>{title}</ToastTitle>
      {text && <ToastBody className={styles.body}>{text}</ToastBody>}
      {actions && actions.length > 0 && (
        <ToastFooter className={styles.footer}>
          {actions.map((a) => (
            <Link
              key={a.label}
              onClick={() => {
                onClose();
                a.onClick();
              }}
            >
              {a.label}
            </Link>
          ))}
        </ToastFooter>
      )}
    </Toast>
  );
}

/** An action that did part of its work: what it did, why not the rest. */
export function PartialToast({ title, text, onClose }: PartialToastProps) {
  const styles = useStyles();
  return (
    <Toast>
      <ToastTitle action={<CloseButton onClose={onClose} />}>{title}</ToastTitle>
      {text && <ToastBody className={styles.body}>{text}</ToastBody>}
    </Toast>
  );
}
