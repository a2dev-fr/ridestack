import { useState } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  MessageBar,
  MessageBarBody,
  Radio,
  RadioGroup,
  Field,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Checkmark16Regular, Clock16Regular, Dismiss16Regular, LockOpen20Regular } from '@fluentui/react-icons';
import type { ConnectionEnvironment, SavedConnection } from '../../../shared/types';
import { useMcpState } from '../../hooks/useMcp';
import { EnvironmentBar } from '../NameConfirmation';

const useStyles = makeStyles({
  content: { display: 'flex', flexDirection: 'column', gap: '14px' },
  asked: { margin: 0, color: tokens.colorNeutralForeground2 },
  subhead: { margin: 0, fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2 },
  list: { margin: 0, padding: 0, listStyleType: 'none', display: 'flex', flexDirection: 'column', gap: '6px' },
  item: { display: 'flex', alignItems: 'flex-start', gap: '8px', '& svg': { flexShrink: 0, marginTop: '2px' } },
  yes: { color: tokens.colorPaletteGreenForeground1 },
  no: { color: tokens.colorPaletteRedForeground1 },
  hint: { margin: 0, display: 'flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  sub: { marginLeft: '28px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
});

type Duration = '15' | '60' | 'close';

const MINUTES: Record<Duration, number | null> = { '15': 15, '60': 60, close: null };

/**
 * Opens a locked connection (PROD, or one that looks like production) to AI
 * assistants for a while, read-only: from an assistant's request, the AI
 * menu or Settings. Changes stay impossible there.
 */
export function AiUnlockDialog({
  connections,
  environments,
}: {
  connections: SavedConnection[];
  environments: ConnectionEnvironment[];
}) {
  const styles = useStyles();
  const { unlocking, closeUnlock, unlock, error, status } = useMcpState();
  // What the dialog offers first (Settings › AI assistants › Production).
  const preferred = status?.options.unlockDefault;
  const firstDuration: Duration = preferred === 15 ? '15' : preferred === null ? 'close' : '60';
  const [duration, setDuration] = useState<Duration>('60');
  const [content, setContent] = useState(false);
  const [busy, setBusy] = useState(false);
  // Each opening starts with the safe choices.
  const [shownFor, setShownFor] = useState<string | null>(null);
  const openFor = unlocking?.connectionId ?? null;
  if (openFor !== shownFor) {
    setShownFor(openFor);
    if (openFor) {
      setDuration(firstDuration);
      setContent(false);
    }
  }
  const connection = connections.find((c) => c.id === unlocking?.connectionId);
  const environment = environments.find((e) => e.id === connection?.environment);
  const request = unlocking?.request;

  const submit = async (): Promise<void> => {
    if (!connection) return;
    setBusy(true);
    try {
      await unlock(connection.id, MINUTES[duration], content);
      closeUnlock();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!unlocking && !!connection} onOpenChange={(_, d) => !d.open && closeUnlock()}>
      <DialogSurface style={{ maxWidth: '600px' }}>
        <DialogBody>
          <DialogTitle>Unlock {connection?.label} for AI assistants?</DialogTitle>
          <DialogContent className={styles.content}>
            {environment ? (
              <EnvironmentBar environment={environment} connectionLabel={connection?.endpoint ?? connection?.label} title={`${environment.name} · ${connection?.label}`} />
            ) : (
              <p className={styles.asked}>{connection?.endpoint}</p>
            )}
            {request && (
              <p className={styles.asked}>
                Asked by <strong>{request.client}</strong>: {request.what}.
              </p>
            )}
            <div>
              <p className={styles.subhead}>Assistants will be able to</p>
              <ul className={styles.list}>
                {[
                  'List its entities, with their counts',
                  'Read entity settings and subscription rules',
                  'Peek messages: never received, delivery counts don’t change',
                ].map((t) => (
                  <li key={t} className={styles.item}>
                    <Checkmark16Regular className={styles.yes} />
                    {t}
                  </li>
                ))}
                <li className={styles.item}>
                  <Dismiss16Regular className={styles.no} />
                  <span>
                    Send, resubmit, move, delete or purge: <strong>it stays read-only</strong>
                  </span>
                </li>
              </ul>
            </div>
            <Field label="Unlock for">
              <RadioGroup layout="horizontal" value={duration} onChange={(_, d) => setDuration(d.value as Duration)}>
                <Radio value="15" label="15 minutes" />
                <Radio value="60" label="1 hour" />
                <Radio value="close" label="Until Ridestack closes" />
              </RadioGroup>
            </Field>
            <div>
              <Checkbox
                checked={content}
                onChange={(_, d) => setContent(d.checked === true)}
                label="Include message bodies and application properties"
              />
              <div className={styles.sub}>Off: ids, subjects, content types, dates, sizes, delivery counts and dead-letter reasons only.</div>
            </div>
            {content && (
              <MessageBar intent="warning">
                <MessageBarBody>
                  Message content will be sent to the assistant’s AI provider. Production messages often hold personal data.
                </MessageBarBody>
              </MessageBar>
            )}
            <p className={styles.hint}>
              <Clock16Regular />
              {duration === 'close'
                ? 'Locks again when Windows locks and when Ridestack closes.'
                : `Locks again by itself after ${duration === '60' ? '1 hour' : '15 minutes'}, or sooner if Windows locks or Ridestack closes.`}
            </p>
            {error && <p className={styles.asked} role="alert">{error}</p>}
          </DialogContent>
          <DialogActions>
            <Button onClick={closeUnlock}>Cancel</Button>
            <Button appearance="primary" icon={<LockOpen20Regular />} disabled={busy} onClick={() => void submit()}>
              {duration === 'close' ? 'Unlock until closed' : `Unlock for ${duration === '60' ? '1 hour' : '15 min'}`}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
