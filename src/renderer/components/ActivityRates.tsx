// The Activity tab where messages carry no arrival time (RabbitMQ classic and
// quorum queues): the broker's own counts of what was published and consumed
// (design D17), and the last snapshot by routing key.
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { Spinner, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Info16Regular, Warning16Regular } from '@fluentui/react-icons';
import { Segmented } from './Segmented';
import { appTokens } from '../theme/appTokens';
import { useBrokerUi } from '../hooks/useBrokerInfo';
import { asAppError, useErrors } from '../hooks/useErrors';
import { LoadError } from './LoadError';
import type { AppError } from '../../shared/errors';
import type { EntityId, EntityRates } from '../../shared/types';
import type { MessageListController } from '../commands';

const BAR_AREA = 96;
const REFRESH_MS = 10_000;

type Period = '10m' | '1h';
const PERIODS: { value: Period; seconds: number; label: string; text: string }[] = [
  { value: '10m', seconds: 600, label: 'Last 10 minutes', text: 'the last 10 minutes' },
  { value: '1h', seconds: 3600, label: 'Last hour', text: 'the last hour' },
];

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '20px' },
  page: { maxWidth: '980px', display: 'flex', flexDirection: 'column', gap: '16px' },
  head: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px' },
  title: { flex: '1 1 auto', margin: 0, fontSize: tokens.fontSizeBase400, lineHeight: tokens.lineHeightBase400, fontWeight: tokens.fontWeightSemibold },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  card: { backgroundColor: tokens.colorNeutralBackground1, borderRadius: tokens.borderRadiusMedium, boxShadow: tokens.shadow4 },
  stats: { display: 'flex', flexWrap: 'wrap', gap: '12px' },
  stat: { flex: '1 1 200px', padding: '14px 18px' },
  statLabel: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  statValue: { margin: '2px 0 0', fontSize: tokens.fontSizeBase500, lineHeight: tokens.lineHeightBase500, fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: 'tabular-nums' },
  statAttn: { color: appTokens.attnForeground },
  statSub: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  charts: { display: 'flex', flexWrap: 'wrap', gap: '20px 32px', padding: '16px 20px' },
  figure: { flex: '1 1 320px', minWidth: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '8px' },
  caption: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 10px' },
  captionTitle: { fontWeight: tokens.fontWeightSemibold },
  plot: { display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: '8px' },
  yAxis: {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    height: `${BAR_AREA}px`,
    fontSize: tokens.fontSizeBase100,
    lineHeight: '12px',
    color: tokens.colorNeutralForeground3,
    textAlign: 'right',
  },
  bars: {
    height: `${BAR_AREA}px`,
    display: 'flex',
    alignItems: 'flex-end',
    gap: '2px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    borderTop: `1px dashed ${tokens.colorNeutralStroke3}`,
  },
  bar: {
    flex: '1 1 0',
    minWidth: '3px',
    borderRadius: '4px 4px 0 0',
    backgroundColor: tokens.colorCompoundBrandBackground,
    ':hover': { backgroundColor: tokens.colorCompoundBrandBackgroundHover },
  },
  barZero: { backgroundColor: tokens.colorNeutralStroke2, ':hover': { backgroundColor: tokens.colorNeutralStroke1 } },
  xAxis: {
    gridColumn: '2',
    display: 'flex',
    justifyContent: 'space-between',
    paddingTop: '4px',
    fontSize: tokens.fontSizeBase100,
    lineHeight: '14px',
    color: tokens.colorNeutralForeground3,
  },
  warn: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '6px',
    margin: 0,
    fontSize: tokens.fontSizeBase200,
    color: appTokens.attnForeground,
    '& > svg': { flexShrink: 0, marginTop: '1px' },
  },
  keys: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '16px 20px' },
  keyRow: { display: 'grid', gridTemplateColumns: 'minmax(80px, 200px) minmax(0, 1fr) 48px', alignItems: 'center', gap: '12px', padding: '4px 0' },
  key: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  track: { height: '8px', borderRadius: tokens.borderRadiusCircular, backgroundColor: tokens.colorNeutralStroke3 },
  fill: { height: '8px', borderRadius: tokens.borderRadiusCircular, backgroundColor: tokens.colorCompoundBrandBackground },
  num: { textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontSize: tokens.fontSizeBase200 },
  note: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '6px',
    margin: 0,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    '& > svg': { flexShrink: 0, marginTop: '1px' },
  },
});

const timeOf = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** "0.4 /s", or per minute below one every ten seconds. */
function rateText(perSecond: number): string {
  if (perSecond <= 0) return '0 /s';
  if (perSecond >= 0.1) return `${perSecond >= 10 ? Math.round(perSecond) : perSecond.toFixed(1)} /s`;
  return `${(perSecond * 60).toFixed(1)} /min`;
}

function Chart({
  title,
  verb,
  values,
  times,
  max,
  step,
  note,
}: {
  title: string;
  verb: string;
  values: number[];
  times: number[];
  max: number;
  step: number;
  note?: string;
}) {
  const styles = useStyles();
  const per = step >= 60 ? `${step / 60} minute${step === 60 ? '' : 's'}` : `${step} seconds`;
  return (
    <figure className={styles.figure}>
      <figcaption className={styles.caption}>
        <span className={styles.captionTitle}>{title}</span>
        <span className={styles.muted}>messages per {per}</span>
      </figcaption>
      <div className={styles.plot}>
        <div className={styles.yAxis} aria-hidden="true">
          <span>{max.toLocaleString('en-US')}</span>
          <span>0</span>
        </div>
        <div className={styles.bars} role="img" aria-label={`${title} per ${per}: ${values.reduce((a, b) => a + b, 0).toLocaleString('en-US')} in all`}>
          {values.map((v, i) => (
            <span
              key={times[i]}
              className={mergeClasses(styles.bar, v === 0 && styles.barZero)}
              style={{ height: `${Math.max(2, Math.round((v / max) * BAR_AREA))}px` }}
              title={`${timeOf(times[i])} · ${v.toLocaleString('en-US')} ${verb}`}
            />
          ))}
        </div>
        {times.length > 0 && (
          <div className={styles.xAxis} aria-hidden="true">
            <span>{timeOf(times[0] - step * 1000)}</span>
            <span>{timeOf(times[Math.floor(times.length / 2)])}</span>
            <span>{timeOf(times[times.length - 1])}</span>
          </div>
        )}
      </div>
      {note && (
        <p className={styles.warn}>
          <Warning16Regular />
          <span>{note}</span>
        </p>
      )}
    </figure>
  );
}

interface Props {
  target: EntityId | null;
  name: string;
  getRates: (id: EntityId, periodSeconds: number) => Promise<EntityRates>;
  /** The Messages tab's list: its last snapshot by routing key. */
  messages: MessageListController | null;
}

export function ActivityRates({ target, name, getRates, messages }: Props) {
  const styles = useStyles();
  const brokerUi = useBrokerUi();
  const [period, setPeriod] = useState<Period>('10m');
  const [rates, setRates] = useState<{ period: Period; at: number; rates: EntityRates } | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [failures, setFailures] = useState(0);
  // Read every few seconds: only the first failure of a series goes to the activity log.
  const failingRef = useRef(false);
  const { report } = useErrors();
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(
    async (p: Period, alive: () => boolean): Promise<void> => {
      if (!target) return;
      try {
        const r = await getRates(target, PERIODS.find((x) => x.value === p)?.seconds ?? 600);
        if (!alive()) return;
        setRates({ period: p, at: Date.now(), rates: r });
        setError(null);
        setFailures(0);
        failingRef.current = false;
      } catch (e) {
        if (!alive()) return;
        setError(failingRef.current ? asAppError(e) : report(e, { source: 'broker', message: "Couldn’t read the broker’s counts" }));
        setFailures((n) => n + 1);
        failingRef.current = true;
      }
    },
    [target, getRates, report],
  );

  // Read now, then every few seconds while the tab is open.
  useEffect(() => {
    let alive = true;
    const isAlive = (): boolean => alive;
    void load(period, isAlive);
    const id = window.setInterval(() => void load(period, isAlive), REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [load, period]);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, []);

  const shown = rates && rates.period === period ? rates.rates : null;
  const def = PERIODS.find((p) => p.value === period) ?? PERIODS[0];
  const text = def.text;
  const seconds = def.seconds;
  const subjects = messages?.subjects;

  let body: JSX.Element;
  if (!shown) {
    body = error ? (
      <LoadError
        error={error}
        title="Couldn’t read the broker’s counts"
        onRetry={() => void load(period, () => true)}
        failures={failures}
        autoRetry={false}
      />
    ) : (
      <Spinner size="tiny" labelPosition="after" label="Reading the broker’s counts…" />
    );
  } else {
    const times = shown.samples.map((s) => s.at);
    const published = shown.samples.map((s) => s.published);
    const consumed = shown.samples.map((s) => s.consumed);
    const totalPub = published.reduce((a, b) => a + b, 0);
    const totalCon = consumed.reduce((a, b) => a + b, 0);
    const max = Math.max(1, ...published, ...consumed);
    const waiting = shown.waiting;
    // When consuming stopped while messages wait.
    let lastConsumed = -1;
    consumed.forEach((v, i) => {
      if (v > 0) lastConsumed = i;
    });
    const stalled = (waiting ?? 0) > 0 && lastConsumed < consumed.length - 1;
    const stalledNote = !stalled
      ? undefined
      : lastConsumed >= 0
        ? `Nothing consumed since ${timeOf(times[lastConsumed])}, with ${waiting?.toLocaleString('en-US')} messages waiting.`
        : `Nothing consumed in ${text}, with ${waiting?.toLocaleString('en-US')} messages waiting.`;
    body = (
      <>
        <div className={styles.stats}>
          <div className={mergeClasses(styles.card, styles.stat)}>
            <p className={styles.statLabel}>Published</p>
            <p className={styles.statValue}>{rateText(totalPub / seconds)}</p>
            <p className={styles.statSub}>
              average over {text} · {totalPub.toLocaleString('en-US')} in all
            </p>
          </div>
          <div className={mergeClasses(styles.card, styles.stat)}>
            <p className={styles.statLabel}>Consumed</p>
            <p className={mergeClasses(styles.statValue, stalled && styles.statAttn)}>{rateText(totalCon / seconds)}</p>
            <p className={styles.statSub}>
              {stalled && lastConsumed >= 0 ? `since ${timeOf(times[lastConsumed])}` : `average over ${text} · ${totalCon.toLocaleString('en-US')} in all`}
            </p>
          </div>
          <div className={mergeClasses(styles.card, styles.stat)}>
            <p className={styles.statLabel}>Waiting</p>
            <p className={styles.statValue}>{waiting !== undefined ? waiting.toLocaleString('en-US') : '…'}</p>
            <p className={styles.statSub}>
              {shown.consumers === undefined
                ? ''
                : shown.consumers === 0
                  ? `no consumer on ${name}`
                  : `${shown.consumers} consumer${shown.consumers === 1 ? '' : 's'}`}
            </p>
          </div>
        </div>
        {shown.counted ? (
          <section className={mergeClasses(styles.card, styles.charts)} aria-label="Rates">
            <Chart title="Published" verb="published" values={published} times={times} max={max} step={shown.step} />
            <Chart title="Consumed" verb="consumed" values={consumed} times={times} max={max} step={shown.step} note={stalledNote} />
          </section>
        ) : (
          <p className={styles.note}>
            <Info16Regular />
            <span>
              RabbitMQ gives no counts for {name} over {text}: nothing moved through it, or message statistics are turned off on the server.
            </span>
          </p>
        )}
      </>
    );
  }

  return (
    <div className={styles.root}>
      <div className={styles.page}>
        <div className={styles.head}>
          <h2 className={styles.title}>Traffic on {name}</h2>
          <Segmented label="Period" value={period} onChange={setPeriod} options={PERIODS.map((p) => ({ value: p.value, label: p.label }))} />
          {rates && (
            <span className={styles.muted}>
              From the RabbitMQ management API · updated {Math.max(0, Math.round((now - rates.at) / 1000))} s ago
            </span>
          )}
        </div>
        {body}
        <section className={mergeClasses(styles.card, styles.keys)} aria-labelledby="keys-title">
          <div className={styles.caption}>
            <h3 id="keys-title" className={styles.captionTitle} style={{ margin: 0, fontSize: tokens.fontSizeBase300 }}>
              By {brokerUi.subjectColumn.toLowerCase()}
            </h3>
            {subjects && (
              <span className={styles.muted}>
                the {subjects.total.toLocaleString('en-US')} messages of the snapshot of {timeOf(subjects.at)}
              </span>
            )}
          </div>
          {!subjects ? (
            <p className={styles.note}>Read {name} on its Messages tab: its messages are then counted here by {brokerUi.subjectColumn.toLowerCase()}.</p>
          ) : subjects.counts.length === 0 ? (
            <p className={styles.note}>The snapshot had no message.</p>
          ) : (
            subjects.counts.slice(0, 12).map((s) => (
              <div key={s.subject} className={styles.keyRow}>
                <span className={styles.key} title={s.subject}>
                  {s.subject || '(empty)'}
                </span>
                <div className={styles.track} title={`${s.subject || '(empty)'} · ${s.count} messages`}>
                  <div className={styles.fill} style={{ width: `${Math.round((s.count / subjects.total) * 100)}%` }} />
                </div>
                <span className={styles.num}>{s.count.toLocaleString('en-US')}</span>
              </div>
            ))
          )}
        </section>
        <p className={styles.note}>
          <Info16Regular />
          <span>
            No arrival histogram here: RabbitMQ doesn’t record when a message arrived in {name}, so Ridestack shows the broker’s own counts.
            Ridestack’s snapshot reads hand the messages back: they aren’t counted as consumed. Streams keep the time each message was sent:
            their Activity shows the usual histogram.
          </span>
        </p>
      </div>
    </div>
  );
}
