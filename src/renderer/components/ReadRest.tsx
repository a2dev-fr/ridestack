// Past the first messages a broker shows without taking them (Azure Queue Storage: the first
// 32 visible, BrokerCapabilities.peekLimit): the bar under the list that says why it stops,
// and the question asked before reading the rest (capabilities.readRest), which receives the
// messages and gives them back. Asked like a RabbitMQ snapshot: the same settings, always on PROD.
import { useState } from 'react';
import { TOAST_RESERVE, useErrorToastOpen } from '../hooks/useNotify';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Tooltip,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { ArrowClockwise16Regular, Checkmark16Regular, Info16Regular, LockClosed16Regular, Warning16Regular } from '@fluentui/react-icons';
import type { LockReason } from '../hooks/useTabEnvironment';

const useStyles = makeStyles({
  bar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '6px 12px',
    padding: '8px 16px',
    borderTop: `1px dashed ${tokens.colorNeutralStroke1}`,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground2,
  },
  icon: { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  ok: { flexShrink: 0, color: tokens.colorPaletteGreenForeground1 },
  text: { flex: '1 1 320px', minWidth: 0 },
  strong: { color: tokens.colorNeutralForeground1, fontWeight: tokens.fontWeightSemibold },
  steps: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', margin: '4px 0 12px' },
  step: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    padding: '10px 12px',
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  stepTitle: { fontWeight: tokens.fontWeightSemibold },
  stepText: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  costs: { display: 'flex', flexDirection: 'column', gap: '8px', margin: 0, padding: 0, listStyle: 'none' },
  cost: { display: 'grid', gridTemplateColumns: '16px minmax(0, 1fr)', gap: '8px', alignItems: 'start' },
  warn: { color: tokens.colorPaletteDarkOrangeForeground3, marginTop: '2px' },
  info: { color: tokens.colorNeutralForeground3, marginTop: '2px' },
  good: { color: tokens.colorPaletteGreenForeground1, marginTop: '2px' },
  small: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});

const n = (v: number): string => v.toLocaleString('en-US');

interface BarProps {
  /** What the broker shows without taking messages (32). */
  limit: number;
  /** Messages shown now. */
  shown: number;
  /** The queue's count, when known. */
  total?: number;
  /** When the rest was read, if it was. */
  restAt: number | null;
  /** At most this many are read. */
  max: number;
  /** The read messages were given back at once, or come back by themselves. */
  givenBack: boolean;
  loading: boolean;
  /** Why reading the rest is locked (an Azure role), if it is. */
  locked?: LockReason;
  onReadRest: () => void;
  onReadAgain: () => void;
}

/** Under the list: why it stops at the first messages, or what reading the rest did. */
export function ReadRestBar({ limit, shown, total, restAt, max, givenBack, loading, locked, onReadRest, onReadAgain }: BarProps) {
  const styles = useStyles();
  // An open error toast lies over the bottom right: the bar's button keeps clear of it.
  const clear = useErrorToastOpen() ? { paddingRight: TOAST_RESERVE } : undefined;
  if (restAt !== null) {
    const notRead = total !== undefined && total > shown ? total - shown : 0;
    return (
      <div className={styles.bar} style={clear} role="status">
        <Checkmark16Regular className={styles.ok} />
        <span className={styles.text}>
          <span className={styles.strong}>
            {n(shown)} read at {new Date(restAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            {givenBack ? ', then given back' : ''}.
          </span>{' '}
          {givenBack ? '' : 'They come back to their consumers within 30 seconds. '}
          Their reads went up by one.
          {notRead > 0 ? ` ${n(notRead)} not read${shown >= max ? `: Ridestack reads ${n(max)} at most` : ': hidden right now'}.` : ''}
        </span>
        <Button size="small" appearance="subtle" icon={<ArrowClockwise16Regular />} disabled={loading} onClick={onReadAgain}>
          Back to the first {limit}
        </Button>
      </div>
    );
  }
  // Fewer than the limit, and nothing more counted: the whole queue is shown.
  if (shown < limit && (total === undefined || total <= shown)) return null;
  const button = (
    <Button size="small" disabled={loading || !!locked} icon={locked ? <LockClosed16Regular /> : undefined} onClick={onReadRest}>
      Read the rest…
    </Button>
  );
  return (
    <div className={styles.bar} style={clear}>
      <Info16Regular className={styles.icon} />
      <span className={styles.text}>
        <span className={styles.strong}>
          {shown >= limit ? `That’s the first ${limit} visible messages` : `${n(shown)} visible`}
          {total !== undefined && total > shown ? ` of ${n(total)} in the queue` : ''}.
        </span>{' '}
        {shown >= limit
          ? 'Azure shows no more without taking them: reading further hides each one for a moment and counts one more read.'
          : 'The others are hidden right now: being processed, or sent with a delay.'}
      </span>
      {locked ? (
        <Tooltip content={`${locked.title}. ${locked.detail}`} relationship="description">
          {button}
        </Tooltip>
      ) : (
        button
      )}
    </div>
  );
}

interface DialogProps {
  open: boolean;
  entity: string;
  limit: number;
  max: number;
  /** Shown messages that already count this many reads or more (4: Azure Functions' last try). */
  nearLimit: number;
  givesBack: boolean;
  prod: boolean;
  canRemember: boolean;
  connectionLabel?: string;
  onRead: (remember: boolean) => void;
  onCancel: () => void;
}

/** Before reading past the first messages: what it does, and what it costs. */
export function ReadRestDialog({ open, entity, limit, max, nearLimit, givesBack, prod, canRemember, connectionLabel, onRead, onCancel }: DialogProps) {
  const styles = useStyles();
  const [remember, setRemember] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onCancel()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Azure shows {limit} messages: Ridestack reads the rest by taking them</DialogTitle>
          <DialogContent>
            <div className={styles.steps}>
              <div className={styles.step}>
                <span className={styles.stepTitle}>1 · Receive</span>
                <span className={styles.stepText}>Up to {n(max)} messages of {entity}, 32 at a time</span>
              </div>
              <div className={styles.step}>
                <span className={styles.stepTitle}>2 · Show</span>
                <span className={styles.stepText}>You read them here, as they were at that moment</span>
              </div>
              <div className={styles.step}>
                <span className={styles.stepTitle}>3 · Give back</span>
                <span className={styles.stepText}>
                  {givesBack ? 'Visible again to its consumers within a few seconds' : 'Visible again by themselves within 30 seconds'}
                </span>
              </div>
            </div>
            <ul className={styles.costs}>
              <li className={styles.cost}>
                <Warning16Regular className={styles.warn} />
                <span>
                  <span className={styles.strong}>Each one counts one more read.</span> Azure Functions gives up on a message after 5, by
                  default.
                  {nearLimit > 0
                    ? ` Of the ${limit} shown, ${n(nearLimit)} already ${nearLimit === 1 ? 'has' : 'have'} 4 or more: one more read can send ${nearLimit === 1 ? 'it' : 'them'} to the dead letters at the next failed try.`
                    : ''}
                </span>
              </li>
              <li className={styles.cost}>
                <Info16Regular className={styles.info} />
                <span>
                  <span className={styles.strong}>Hidden from its consumers meanwhile</span>
                  {givesBack ? ', and given back as soon as the reading ends, or stops.' : ': your identity can’t give them back early (it takes Storage Queue Data Contributor, or a SAS with update).'}
                </span>
              </li>
              <li className={styles.cost}>
                <Checkmark16Regular className={styles.good} />
                <span>
                  <span className={styles.strong}>Nothing is deleted or changed.</span> Body, ID and expiry stay as they are.
                </span>
              </li>
            </ul>
            {prod ? (
              <p className={styles.small}>On a PROD connection, Ridestack always asks.</p>
            ) : (
              canRemember && (
                <Checkbox
                  checked={remember}
                  onChange={(_, d) => setRemember(!!d.checked)}
                  label={`Don’t ask again for ${connectionLabel ?? 'this connection'}`}
                />
              )
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onCancel}>
              Cancel
            </Button>
            <Button appearance="primary" onClick={() => onRead(remember)}>
              Read up to {n(max)} messages
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
