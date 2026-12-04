import { useRef, useState } from 'react';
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
  ProgressBar,
  Radio,
  RadioGroup,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { variableToken, type VariableName } from '../../../shared/messageVariables';

const useStyles = makeStyles({
  body: { display: 'flex', flexDirection: 'column', gap: '12px' },
  note: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  variable: {
    fontFamily: tokens.fontFamilyMonospace,
    color: tokens.colorPaletteBerryForeground2,
    backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteBerryForeground2} 16%, transparent)`,
    borderRadius: tokens.borderRadiusSmall,
    padding: '0 3px',
  },
  error: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteRedForeground1 },
  actions: { gridColumn: '1 / -1', '& > button': { whiteSpace: 'nowrap' } },
});

/** Copies at most in one go. */
export const MAX_SEVERAL = 1000;

/**
 * Send several… (the send button's menu): N copies of the message, each with
 * its own message ID and variables, in batches; the progress in the button,
 * Cancel between two batches.
 */
export function SendSeveralDialog({
  open,
  name,
  variables,
  onClose,
  run,
}: {
  open: boolean;
  name: string;
  variables: VariableName[];
  onClose: () => void;
  /** Sends `count` copies; reports how many went; stops when `cancelled()` says so. */
  run: (count: number, onProgress: (done: number) => void, cancelled: () => boolean) => Promise<void>;
}) {
  const styles = useStyles();
  const [count, setCount] = useState('10');
  const [done, setDone] = useState<number | null>(null);
  const cancelRef = useRef(false);
  const n = Number(count);
  const valid = Number.isInteger(n) && n >= 1 && n <= MAX_SEVERAL;
  const running = done !== null;

  const start = async (): Promise<void> => {
    if (!valid || running) return;
    cancelRef.current = false;
    setDone(0);
    try {
      await run(n, setDone, () => cancelRef.current);
    } finally {
      setDone(null);
      onClose();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !running && onClose()}>
      <DialogSurface style={{ maxWidth: '480px' }}>
        <DialogBody>
          <DialogTitle>Send several to {name}</DialogTitle>
          <DialogContent className={styles.body}>
            <Field label="How many" hint={`Up to ${MAX_SEVERAL.toLocaleString('en-US')}.`} validationState={valid ? 'none' : 'error'} validationMessage={valid ? undefined : `A whole number from 1 to ${MAX_SEVERAL.toLocaleString('en-US')}.`}>
              <Input type="number" min={1} max={MAX_SEVERAL} value={count} disabled={running} onChange={(_, d) => setCount(d.value)} style={{ width: '120px' }} />
            </Field>
            <p className={styles.note}>
              Each copy gets its own message ID
              {variables.length > 0 ? (
                <>
                  {' '}and its own{' '}
                  {variables.map((v, i) => (
                    <span key={v}>
                      {i > 0 ? (i === variables.length - 1 ? ' and ' : ', ') : ''}
                      <span className={styles.variable}>{variableToken(v)}</span>
                    </span>
                  ))}
                </>
              ) : (
                '. Add a variable to the body to tell them apart'
              )}
              . Sent in batches, in order.
            </p>
            {running && <ProgressBar value={n > 0 ? (done ?? 0) / n : 0} />}
          </DialogContent>
          <DialogActions className={styles.actions}>
            <Button appearance="secondary" onClick={() => (running ? (cancelRef.current = true) : onClose())}>
              {running ? 'Stop' : 'Cancel'}
            </Button>
            <Button appearance="primary" disabled={!valid || running} onClick={() => void start()}>
              {running ? `${(done ?? 0).toLocaleString('en-US')} of ${n.toLocaleString('en-US')}…` : `Send ${valid ? n.toLocaleString('en-US') : ''}`}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

type When = 'in5' | 'in60' | 'tomorrow' | 'at';

/** "2026-10-30T18:00", local, for a datetime-local field. */
function localInput(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function timeOf(when: When, at: string, now: Date): Date | null {
  switch (when) {
    case 'in5':
      return new Date(now.getTime() + 5 * 60_000);
    case 'in60':
      return new Date(now.getTime() + 60 * 60_000);
    case 'tomorrow': {
      const t = new Date(now);
      t.setDate(t.getDate() + 1);
      t.setHours(9, 0, 0, 0);
      return t;
    }
    default: {
      const t = new Date(at);
      return Number.isNaN(t.getTime()) ? null : t;
    }
  }
}

/** "18:00 (16:00 UTC)", "tomorrow 09:00 (07:00 UTC)". */
export function scheduleText(at: Date, now = new Date()): string {
  const local = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const utc = at.toISOString().slice(11, 16);
  const day =
    at.toDateString() === now.toDateString()
      ? ''
      : at.toDateString() === new Date(now.getTime() + 86_400_000).toDateString()
        ? 'tomorrow '
        : `${at.toLocaleDateString()} `;
  return `${day}${local} (${utc} UTC)`;
}

/** Schedule… (the send button's menu, where the broker can): enqueued at the time picked. */
export function ScheduleDialog({
  open,
  name,
  onClose,
  schedule,
  note,
}: {
  open: boolean;
  name: string;
  onClose: () => void;
  schedule: (at: Date) => Promise<boolean>;
  /** What becomes of it, in the broker's words (`when`: "tomorrow 09:00 (08:00 UTC)"). */
  note: (when: string) => string;
}) {
  const styles = useStyles();
  const [when, setWhen] = useState<When>('in5');
  const [at, setAt] = useState(() => localInput(new Date(Date.now() + 10 * 60_000)));
  const [busy, setBusy] = useState(false);
  const now = new Date();
  const time = timeOf(when, at, now);
  const future = !!time && time.getTime() > now.getTime();

  const go = async (): Promise<void> => {
    if (!time || !future || busy) return;
    setBusy(true);
    const ok = await schedule(time).finally(() => setBusy(false));
    if (ok) onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !busy && onClose()}>
      <DialogSurface style={{ maxWidth: '480px' }}>
        <DialogBody>
          <DialogTitle>Schedule for {name}</DialogTitle>
          <DialogContent className={styles.body}>
            <RadioGroup value={when} onChange={(_, d) => setWhen(d.value as When)}>
              <Radio value="in5" label="In 5 minutes" />
              <Radio value="in60" label="In an hour" />
              <Radio value="tomorrow" label="Tomorrow at 09:00" />
              <Radio value="at" label="At…" />
            </RadioGroup>
            {when === 'at' && (
              <Field label="Date and time (local)" validationState={future ? 'none' : 'error'} validationMessage={future ? undefined : 'A time to come.'}>
                <Input type="datetime-local" value={at} onChange={(_, d) => setAt(d.value)} />
              </Field>
            )}
            <p className={styles.note}>
              {time && future
                ? note(scheduleText(time, now))
                : 'Pick a time to come.'}
            </p>
          </DialogContent>
          <DialogActions className={styles.actions}>
            <Button appearance="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" disabled={!future || busy} onClick={() => void go()}>
              {busy ? 'Scheduling…' : 'Schedule'}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** Save as a template… (the send button's menu): the message under a name, for this connection. */
export function SaveTemplateDialog({
  open,
  initialName,
  existing,
  onClose,
  save,
}: {
  open: boolean;
  initialName: string;
  /** The names already taken: saving under one replaces it. */
  existing: string[];
  onClose: () => void;
  save: (name: string) => Promise<string | null>;
}) {
  const styles = useStyles();
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();
  const replaces = existing.includes(trimmed);

  const go = async (): Promise<void> => {
    if (!trimmed || busy) return;
    setBusy(true);
    const problem = await save(trimmed).finally(() => setBusy(false));
    if (problem) setError(problem);
    else onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !busy && onClose()}>
      <DialogSurface style={{ maxWidth: '480px' }}>
        <DialogBody>
          <DialogTitle>Save as a template</DialogTitle>
          <DialogContent className={styles.body}>
            <Field label="Name" hint={replaces ? 'A template has this name: it is replaced.' : undefined}>
              <Input
                value={name}
                autoFocus
                maxLength={120}
                onChange={(_, d) => {
                  setName(d.value);
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void go();
                }}
              />
            </Field>
            <p className={styles.note}>
              Keeps the body (variables as written), the properties, the headers and the destination. For this connection only; Start from opens it.
            </p>
            {error && <p className={styles.error}>{error}</p>}
          </DialogContent>
          <DialogActions className={styles.actions}>
            <Button appearance="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" disabled={!trimmed || busy} onClick={() => void go()}>
              Save
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
