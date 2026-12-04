import { useState } from 'react';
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
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import type { StreamStart } from '../../shared/types';

const useStyles = makeStyles({
  surface: { maxWidth: '420px', width: '100%' },
  content: { display: 'flex', flexDirection: 'column', gap: '12px' },
  chips: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  note: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});

/** A date as a datetime-local input's value ("2026-10-26T10:00"), in local time. */
function localInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function startOfDay(daysAgo: number): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d.getTime();
}

interface Props {
  /** What is asked: a time or an offset; null when closed. */
  ask: 'time' | 'offset' | null;
  entity: string;
  /** The offsets loaded, as a hint. */
  offsets?: { first: number; last: number };
  onRead: (start: StreamStart) => void;
  onClose: () => void;
}

/** Where to start reading a stream: a time or an offset (design D14). */
export function ReadFromDialog({ ask, entity, offsets, onRead, onClose }: Props) {
  const styles = useStyles();
  const [time, setTime] = useState('');
  const [offset, setOffset] = useState('');
  // Each opening starts from the last hour, or the first offset loaded.
  const [openedFor, setOpenedFor] = useState<typeof ask>(null);
  if (ask !== openedFor) {
    setOpenedFor(ask);
    if (ask === 'time') setTime(localInput(Date.now() - 3_600_000));
    if (ask === 'offset') setOffset(offsets ? String(offsets.first) : '0');
  }

  const at = time ? new Date(time).getTime() : Number.NaN;
  const n = /^\d+$/.test(offset.trim()) ? Number(offset.trim()) : Number.NaN;
  const valid = ask === 'time' ? Number.isFinite(at) : Number.isFinite(n);
  const read = (): void => {
    if (!valid) return;
    onRead(ask === 'time' ? { from: 'time', at } : { from: 'offset', offset: n });
    onClose();
  };

  return (
    <Dialog open={ask !== null} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>Read {entity} from {ask === 'time' ? 'a time' : 'an offset'}</DialogTitle>
          <DialogContent className={styles.content}>
            {ask === 'time' ? (
              <>
                <Field label="From" hint="The first message stored at or after this time, then the ones after it.">
                  <Input type="datetime-local" value={time} onChange={(_, d) => setTime(d.value)} />
                </Field>
                <div className={styles.chips} role="group" aria-label="Quick times">
                  <Button size="small" shape="circular" onClick={() => setTime(localInput(Date.now() - 3_600_000))}>
                    Last hour
                  </Button>
                  <Button size="small" shape="circular" onClick={() => setTime(localInput(startOfDay(0)))}>
                    Today
                  </Button>
                  <Button size="small" shape="circular" onClick={() => setTime(localInput(startOfDay(1)))}>
                    Yesterday
                  </Button>
                </div>
              </>
            ) : (
              <Field
                label="Offset"
                hint={offsets ? `Loaded now: ${offsets.first.toLocaleString('en-US')} to ${offsets.last.toLocaleString('en-US')}.` : 'Every message of a stream has its offset, from 0.'}
                validationMessage={offset.trim() && !Number.isFinite(n) ? 'A whole number' : undefined}
              >
                <Input value={offset} inputMode="numeric" onChange={(_, d) => setOffset(d.value)} />
              </Field>
            )}
            <p className={styles.note}>Nothing is taken: a stream is read in place. Live goes on from there.</p>
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" disabled={!valid} onClick={read}>
              Read
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
