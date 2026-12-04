import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Segmented } from './Segmented';
import type { BrokerState } from '../hooks/useBroker';
import { useCapabilities } from '../hooks/useBrokerInfo';
import { asAppError } from '../hooks/useErrors';
import { LoadError } from './LoadError';
import type { AppError } from '../../shared/errors';
import type { EntityId, MessageDto } from '../../shared/types';
import { friendlyUtc } from '../../shared/dateRange';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const BAR_AREA = 170;

type Period = '24h' | '7d' | '30d';

const PERIODS: { value: Period; label: string; title: string; subtitle: string }[] = [
  { value: '24h', label: '24 h', title: 'Messages enqueued per hour', subtitle: 'Last 24 hours' },
  { value: '7d', label: '7 days', title: 'Messages enqueued per day', subtitle: 'Last 7 days' },
  { value: '30d', label: '30 days', title: 'Messages enqueued per day', subtitle: 'Last 30 days' },
];

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '20px' },
  card: {
    backgroundColor: tokens.colorNeutralBackground1,
    borderRadius: tokens.borderRadiusMedium,
    boxShadow: tokens.shadow4,
  },
  chartCard: { padding: '16px 20px' },
  head: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px' },
  title: {
    margin: 0,
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    fontWeight: tokens.fontWeightSemibold,
  },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  spacer: { flex: '1 1 0' },
  bars: {
    display: 'flex',
    alignItems: 'flex-end',
    gap: '4px',
    height: '180px',
    marginTop: '20px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  bar: {
    flex: '1 1 0',
    minWidth: '4px',
    borderRadius: '3px 3px 0 0',
    backgroundColor: tokens.colorCompoundBrandBackground,
    opacity: 0.85,
  },
  barDim: { backgroundColor: tokens.colorNeutralStroke1, opacity: 1 },
  axis: {
    display: 'flex',
    justifyContent: 'space-between',
    marginTop: '6px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  loadError: { marginTop: '12px' },
  stats: { display: 'flex', flexWrap: 'wrap', gap: '12px', marginTop: '12px' },
  stat: { flex: '1 1 180px', padding: '12px 16px' },
  statLabel: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  statValue: { margin: '2px 0 0', fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: 'tabular-nums' },
});

interface Bucket {
  start: number;
  count: number;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const hourOf = (ms: number): string => `${pad(new Date(ms).getUTCHours())}:00`;
const dayOf = (ms: number): string =>
  new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const plural = (n: number, word: string): string => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

/** Buckets ending with the current hour (24 h) or the current UTC day (7 / 30 days). */
function buildBuckets(times: number[], period: Period, now: number): Bucket[] {
  const step = period === '24h' ? HOUR : DAY;
  const n = period === '24h' ? 24 : period === '7d' ? 7 : 30;
  const last = Math.floor(now / step) * step;
  const first = last - (n - 1) * step;
  const buckets: Bucket[] = Array.from({ length: n }, (_, i) => ({ start: first + i * step, count: 0 }));
  for (const t of times) {
    if (t < first || t >= last + step) continue;
    buckets[Math.floor((t - first) / step)].count += 1;
  }
  return buckets;
}

/** Axis texts under the bars: "10:00 yesterday … Now" or "Oct 20 … Today". */
function axisLabels(buckets: Bucket[], period: Period, now: number): string[] {
  const n = buckets.length;
  if (period === '24h') {
    const today = Math.floor(now / DAY);
    return [0, 6, 12, 18].map((i) => {
      const t = buckets[i].start;
      return Math.floor(t / DAY) < today ? `${hourOf(t)} yesterday` : hourOf(t);
    }).concat('Now');
  }
  const picks = period === '7d' ? [0, 1, 2, 3, 4, 5] : [0, 7, 15, 22];
  return picks.map((i) => dayOf(buckets[Math.min(i, n - 1)].start)).concat('Today');
}

function toTimes(items: MessageDto[], into: number[]): void {
  for (const m of items) {
    if (!m.enqueuedTimeUtc) continue;
    const t = Date.parse(m.enqueuedTimeUtc);
    if (!Number.isNaN(t)) into.push(t);
  }
}

interface Props {
  target: EntityId | null;
  brokerRef: React.MutableRefObject<BrokerState>;
  /** Messages waiting now (the entity's active count). */
  waiting: number | undefined;
}

/** The Activity tab: when the waiting messages were enqueued. */
export function ActivitySection({ target, brokerRef, waiting }: Props) {
  const styles = useStyles();
  const [period, setPeriod] = useState<Period>('24h');

  // --- Scan: enqueued times of the waiting messages (metadata only) --------
  const [times, setTimes] = useState<number[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState(0);
  // The scan's failure, shown until a scan ends well (it stays while one runs again).
  const [error, setError] = useState<AppError | null>(null);
  const [failures, setFailures] = useState(0);
  const stopRef = useRef<(() => void) | null>(null);
  const publishTimerRef = useRef<number | null>(null);

  const startScan = useCallback((): void => {
    if (!target) return;
    stopRef.current?.();
    const buffer: number[] = [];
    setScanning(true);
    setScanned(0);
    const publish = (): void => {
      publishTimerRef.current = null;
      setTimes(buffer.slice());
    };
    stopRef.current = brokerRef.current.streamMessages(
      target,
      { deadLetter: false, follow: false, batchSize: 250, metadataOnly: true },
      {
        onBatch: ({ items }) => {
          toTimes(items, buffer);
          setScanned(buffer.length);
          if (publishTimerRef.current === null) publishTimerRef.current = window.setTimeout(publish, 300);
        },
        onEnd: (end) => {
          stopRef.current = null;
          if (end.error) {
            setError(asAppError(end.failure ?? end.error, 'streamMessages'));
            setFailures((n) => n + 1);
          } else if (!end.cancelled) {
            setError(null);
            setFailures(0);
          }
          if (publishTimerRef.current !== null) window.clearTimeout(publishTimerRef.current);
          publish();
          setScanning(false);
        },
      },
    );
  }, [target, brokerRef]);

  useEffect(() => {
    startScan();
    return () => {
      stopRef.current?.();
      if (publishTimerRef.current !== null) window.clearTimeout(publishTimerRef.current);
    };
    // Scan once per mount; the parent remounts on entity change, refresh or purge.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keeps "Now" and the last bar current while the tab stays open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const found = PERIODS.find((p) => p.value === period) ?? PERIODS[0];
  // Brokers that keep no arrival time show when the sender sent each message.
  const sentBySender = useCapabilities().enqueuedTime === 'sender';
  const def = sentBySender ? { ...found, title: found.title.replace('enqueued', 'sent') } : found;
  const buckets = useMemo(() => buildBuckets(times ?? [], period, now), [times, period, now]);
  const labels = useMemo(() => axisLabels(buckets, period, now), [buckets, period, now]);
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const peak = buckets.reduce<Bucket | null>((best, b) => (b.count > 0 && (!best || b.count > best.count) ? b : best), null);
  // A loop, not Math.min(...times): a long queue would overflow the arguments.
  const oldest = useMemo(() => {
    if (!times || times.length === 0) return null;
    let min = times[0];
    for (const t of times) if (t < min) min = t;
    return min;
  }, [times]);
  const when = (b: Bucket): string => (period === '24h' ? `${hourOf(b.start)} UTC` : dayOf(b.start));

  const pending = scanning && times === null;
  const subtitle = scanning
    ? `${def.subtitle} · reading ${scanned.toLocaleString('en-US')} messages…`
    : def.subtitle;

  return (
    <div className={styles.root}>
      <div className={mergeClasses(styles.card, styles.chartCard)}>
        <div className={styles.head}>
          <h2 className={styles.title}>{def.title}</h2>
          <span className={styles.muted}>{subtitle}</span>
          <div className={styles.spacer} />
          <Segmented
            label="Period"
            value={period}
            onChange={setPeriod}
            options={PERIODS.map((p) => ({ value: p.value, label: p.label }))}
          />
        </div>
        <div className={styles.bars} role="img" aria-label={`${def.title}, ${def.subtitle.toLowerCase()} (UTC)`}>
          {buckets.map((b) => (
            <span
              key={b.start}
              className={mergeClasses(styles.bar, b.count === 0 && styles.barDim)}
              title={`${when(b)} · ${plural(b.count, 'message')}`}
              style={{ height: `${Math.max(2, Math.round((b.count / max) * BAR_AREA))}px` }}
            />
          ))}
        </div>
        <div className={styles.axis}>
          {labels.map((l, i) => (
            <span key={i}>{l}</span>
          ))}
        </div>
        {error && (
          <LoadError
            className={styles.loadError}
            error={error}
            title="Couldn’t read the activity"
            onRetry={startScan}
            retrying={scanning}
            failures={failures}
          />
        )}
      </div>
      <div className={styles.stats}>
        <div className={mergeClasses(styles.card, styles.stat)}>
          <p className={styles.statLabel}>Oldest message</p>
          <p className={styles.statValue}>{pending ? '…' : oldest !== null ? `${friendlyUtc(oldest, false)} UTC` : 'None'}</p>
        </div>
        <div className={mergeClasses(styles.card, styles.stat)}>
          <p className={styles.statLabel}>{period === '24h' ? 'Busiest hour' : 'Busiest day'}</p>
          <p className={styles.statValue}>
            {pending ? '…' : peak ? `${period === '24h' ? hourOf(peak.start) : dayOf(peak.start)} · ${plural(peak.count, 'message')}` : 'None'}
          </p>
        </div>
        <div className={mergeClasses(styles.card, styles.stat)}>
          <p className={styles.statLabel}>Waiting now</p>
          <p className={styles.statValue}>{waiting !== undefined ? waiting.toLocaleString('en-US') : '…'}</p>
        </div>
      </div>
    </div>
  );
}
