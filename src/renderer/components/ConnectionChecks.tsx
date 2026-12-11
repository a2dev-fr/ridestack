import { useEffect, useRef, useState } from 'react';
import { Button, Spinner, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  CheckmarkCircle16Filled,
  Copy16Regular,
  DismissCircle16Filled,
  Info16Regular,
  Subtract16Regular,
} from '@fluentui/react-icons';
import type { BrokerKind, ConnectionCheck, ConnectionCheckStep, ConnectionSecret } from '../../shared/types';
import { CHECK_STEPS } from '../../shared/connections';
import { electronAPI } from '../electronApi';

/** Typing pauses this long before the checks run again. */
const DEBOUNCE_MS = 700;

const useStyles = makeStyles({
  panel: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '14px 16px',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground3,
    minWidth: 0,
  },
  head: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' },
  title: { margin: 0, fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold },
  note: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  list: { display: 'flex', flexDirection: 'column', margin: 0, padding: 0, listStyle: 'none' },
  item: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    padding: '8px 2px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    ':last-child': { borderBottom: 'none' },
  },
  mark: { flexShrink: 0, display: 'grid', placeItems: 'center', width: '20px', height: '20px' },
  ok: { color: tokens.colorPaletteGreenForeground1 },
  fail: { color: tokens.colorPaletteRedForeground1 },
  warn: { color: tokens.colorPaletteDarkOrangeForeground1 },
  idle: { color: tokens.colorNeutralForeground4 },
  text: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '1px' },
  waiting: { color: tokens.colorNeutralForeground3 },
  detail: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, overflowWrap: 'anywhere' },
  actions: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' },
});

/** What each step is about, before it has an answer. */
const WAITING: Record<ConnectionCheckStep, (broker: BrokerKind) => string> = {
  login: (b) => (b === 'servicebus' ? 'The namespace' : b === 'queuestorage' || b === 'storage' ? 'The storage account' : 'The management API'),
  messages: () => 'The AMQP connection',
  console: () => 'The console (Jolokia)',
  inventory: (b) =>
    b === 'rabbitmq'
      ? 'Queues and exchanges'
      : b === 'artemis'
        ? 'Queues and addresses'
        : b === 'queuestorage'
          ? 'Queues'
          : b === 'storage'
            ? 'Containers and tables'
            : 'Queues and topics',
};

/** The step the inventory needs: the API it lists through. */
const NEEDS: Record<BrokerKind, ConnectionCheckStep> = {
  servicebus: 'login',
  rabbitmq: 'login',
  activemq: 'console',
  artemis: 'console',
  queuestorage: 'login',
  storage: 'login',
  sqlserver: 'login',
  postgres: 'login',
  graphql: 'login',
};

/** Why the inventory hasn't run. */
const WAITS_FOR: Record<BrokerKind, string> = {
  servicebus: 'Listed once the namespace answers.',
  rabbitmq: 'Listed once the management API lets the user in.',
  activemq: 'Listed once the console answers.',
  artemis: 'Listed once the console answers.',
  queuestorage: 'Listed once the storage account answers.',
  storage: 'Listed once the storage account answers.',
  sqlserver: 'Listed once the server answers.',
  postgres: 'Listed once the server answers.',
  graphql: 'Read once the API answers.',
};

type Row = { state: 'waiting' } | { state: 'running' } | ConnectionCheck;

interface Props {
  broker: BrokerKind;
  /** What the fields make up; null: incomplete (or, when editing, the saved one). */
  secret: ConnectionSecret | null;
  /** The connection being edited: its saved passwords fill the empty ones. */
  savedId?: string;
  /** Applies a fix to a field ("Try amqps://host:5671"). */
  onFix: (field: NonNullable<ConnectionCheck['fix']>['field'], value: string) => void;
  /** How many checks failed, once all have answered (null: not all yet). */
  onResult?: (failed: number | null) => void;
}

/** The connection's checks, run again whenever the fields change (design D4, D21). */
export function ConnectionChecks({ broker, secret, savedId, onFix, onResult }: Props) {
  const styles = useStyles();
  const steps = CHECK_STEPS[broker];
  const [rows, setRows] = useState<Partial<Record<ConnectionCheckStep, Row>>>({});
  const [runs, setRuns] = useState(0);
  const runId = useRef(0);
  // Something to check: a complete secret, or the saved one while editing.
  const ready = secret !== null || savedId !== undefined;
  const key = JSON.stringify(secret);

  useEffect(() => {
    const id = ++runId.current;
    const current = (): boolean => id === runId.current;
    onResult?.(null);
    if (!ready) {
      setRows({});
      return;
    }
    const timer = window.setTimeout(() => {
      setRows(Object.fromEntries(steps.map((s) => [s, { state: 'running' }])));
      const run = (step: ConnectionCheckStep): Promise<ConnectionCheck> =>
        electronAPI.checkConnection(step, secret, savedId).then(
          (r) => r,
          (err: unknown) => ({ step, state: 'fail' as const, title: 'The check failed', detail: (err as Error)?.message ?? String(err) }),
        );
      const show = (r: ConnectionCheck): ConnectionCheck => {
        if (current()) setRows((prev) => ({ ...prev, [r.step]: r }));
        return r;
      };
      // Every step but the last runs at once; the last (inventory) needs the API it lists through.
      const first = steps.slice(0, -1);
      const last = steps[steps.length - 1];
      void Promise.all(first.map((s) => run(s).then(show))).then(async (done) => {
        if (!current()) return;
        const needed = done.find((r) => r.step === NEEDS[broker]);
        let all = done;
        if (needed?.state === 'fail') {
          setRows((prev) => ({ ...prev, [last]: { state: 'waiting' } }));
        } else {
          all = [...done, show(await run(last))];
        }
        if (current()) onResult?.(all.filter((r) => r.state === 'fail').length);
      });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reruns when the secret's content changes (key), or on "Test again" (runs); secret is read as it is then
  }, [key, savedId, broker, ready, runs]);

  const failed = steps.filter((s) => {
    const r = rows[s];
    return r && 'title' in r && r.state === 'fail';
  }).length;

  const mark = (row: Row | undefined) => {
    if (!row || row.state === 'waiting') return <Subtract16Regular className={mergeClasses(styles.mark, styles.idle)} aria-label="Not run" />;
    if (row.state === 'running') return <span className={styles.mark}><Spinner size="extra-tiny" aria-label="Checking" /></span>;
    if (row.state === 'ok') return <CheckmarkCircle16Filled className={mergeClasses(styles.mark, styles.ok)} aria-label="Done" />;
    if (row.state === 'warn') return <Info16Regular className={mergeClasses(styles.mark, styles.warn)} aria-label="Good to know" />;
    return <DismissCircle16Filled className={mergeClasses(styles.mark, styles.fail)} aria-label="Failed" />;
  };

  return (
    <section className={styles.panel} aria-labelledby="checks-title" aria-live="polite">
      <div className={styles.head}>
        <h3 id="checks-title" className={styles.title}>
          Checks
        </h3>
        <span className={styles.note}>
          {!ready ? 'once the fields are filled in' : failed > 0 ? `${failed} problem${failed === 1 ? '' : 's'}` : 'updated as you type'}
        </span>
      </div>
      <ul className={styles.list}>
        {steps.map((step) => {
          const row = rows[step];
          const result = row && 'title' in row ? row : null;
          return (
            <li key={step} className={styles.item}>
              {mark(row)}
              <span className={styles.text}>
                <span className={result ? undefined : styles.waiting}>
                  {result ? result.title : `${WAITING[step](broker)}${row?.state === 'running' ? '…' : ''}`}
                </span>
                {result?.detail && <span className={styles.detail}>{result.detail}</span>}
                {!result && row?.state === 'waiting' && ready && (
                  <span className={styles.detail}>{WAITS_FOR[broker]}</span>
                )}
                {(result?.fix || result?.command) && (
                  <span className={styles.actions}>
                    {result.fix && (
                      <Button size="small" onClick={() => result.fix && onFix(result.fix.field, result.fix.value)}>
                        {result.fix.label}
                      </Button>
                    )}
                    {result.command && (
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={<Copy16Regular />}
                        title={result.command}
                        onClick={() => void navigator.clipboard.writeText(result.command ?? '')}
                      >
                        Copy the command
                      </Button>
                    )}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {broker === 'rabbitmq' && (
        <p className={mergeClasses(styles.detail)} style={{ margin: 0, display: 'flex', gap: '6px' }}>
          <Info16Regular style={{ flexShrink: 0 }} />
          RabbitMQ has no peek: reading a queue takes its messages and hands them back. Ridestack asks before the
          first read; streams are read in place.
        </p>
      )}
      {ready && (
        <div>
          <Button size="small" appearance="subtle" icon={<ArrowClockwise16Regular />} onClick={() => setRuns((n) => n + 1)}>
            Test again
          </Button>
        </div>
      )}
    </section>
  );
}
