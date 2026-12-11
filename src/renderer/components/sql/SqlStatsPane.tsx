// The console's Statistics tab (decision 11A, lot 3): for each column of the result, computed in
// the window from what came back (shared/sqlChart.ts profileColumns): the median, the mean, the
// distribution of numbers and dates, the values seen most, empty and distinct values. An AI
// assistant's reading (MCP profile, then show_reading) shows beside, marked as its own.
import { useSyncExternalStore } from 'react';
import { makeStyles, tokens } from '@fluentui/react-components';
import { Sparkle16Regular } from '@fluentui/react-icons';
import type { SqlResultSet } from '../../../shared/types';
import { profileColumn, profileNumber, type ColumnProfile } from '../../../shared/sqlChart';
import { SlicedList } from '../../../shared/timeSliced';
import { SERIES_COLORS } from './SqlChart';

const useStyles = makeStyles({
  root: { padding: '10px 12px 16px', display: 'flex', flexDirection: 'column', gap: '12px' },
  reading: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '10px 12px', borderRadius: tokens.borderRadiusMedium, border: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2, fontSize: tokens.fontSizeBase300, whiteSpace: 'pre-wrap' },
  readingHead: { display: 'flex', alignItems: 'center', gap: '8px' },
  by: { display: 'inline-flex', alignItems: 'center', gap: '4px', height: '20px', padding: '0 8px', borderRadius: tokens.borderRadiusCircular, fontSize: tokens.fontSizeBase200, color: tokens.colorBrandForeground1, backgroundColor: tokens.colorBrandBackground2 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '10px' },
  card: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 12px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge, backgroundColor: tokens.colorNeutralBackground1, minWidth: 0 },
  name: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
  col: { fontFamily: tokens.fontFamilyMonospace, fontSize: '13px', fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  type: { fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground3, border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusSmall, padding: '0 4px', whiteSpace: 'nowrap' },
  tiles: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' },
  tile: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  tileL: { fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground3, textTransform: 'uppercase', letterSpacing: '0.03em' },
  tileV: { fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: 'tabular-nums', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  hist: { display: 'flex', alignItems: 'flex-end', gap: '2px', height: '44px' },
  histBar: { flex: 1, borderRadius: '2px 2px 0 0', minHeight: '1px' },
  range: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  top: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto 64px', alignItems: 'center', gap: '3px 8px', fontSize: tokens.fontSizeBase200 },
  topName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  topN: { color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums', textAlign: 'right' },
  track: { height: '6px', borderRadius: '3px', backgroundColor: tokens.colorNeutralBackground4, overflow: 'hidden' },
  meta: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, margin: 0 },
  empty: { padding: '24px 12px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

interface Props {
  set: SqlResultSet | null;
  dark: boolean;
  /** An assistant's reading, and its name. */
  reading?: { text: string; client: string; aggregatesOnly?: boolean } | null;
}

/** A result's profiles, made once, a column at a time, the first time its Statistics show: kept while the result lives. */
const profileLists = new WeakMap<SqlResultSet, SlicedList<ColumnProfile>>();
const NO_PROFILES = new SlicedList<ColumnProfile>(0, () => {
  throw new Error('No column to read.');
});

function profilesOf(set: SqlResultSet): SlicedList<ColumnProfile> {
  let list = profileLists.get(set);
  if (!list) {
    list = new SlicedList(set.columns.length, (i) => profileColumn(set.columns[i], i, set.rows));
    list.prime();
    profileLists.set(set, list);
  }
  return list;
}

export function SqlStatsPane({ set, dark, reading }: Props) {
  const styles = useStyles();
  const list = set && set.columns.length > 0 ? profilesOf(set) : NO_PROFILES;
  const { items: profiles, done, error } = useSyncExternalStore(list.subscribe, list.getSnapshot);
  if (error) throw error;
  if (!set || set.columns.length === 0) return <div className={styles.empty}>Run a read: its Statistics show here, column by column.</div>;
  const color = SERIES_COLORS[dark ? 'dark' : 'light'][0];
  return (
    <div className={styles.root}>
      {reading && (
        <div className={styles.reading}>
          <span className={styles.readingHead}>
            <b>What {reading.client} reads in it</b>
            <span className={styles.by}>
              <Sparkle16Regular />
              by {reading.client}
            </span>
          </span>
          <span>{reading.text}</span>
          <span className={styles.meta}>Written from the statistics Ridestack sent{reading.aggregatesOnly ? ' (aggregates only: this connection is locked for it)' : ''}, not by Ridestack. An assistant can be wrong: the numbers are below.</span>
        </div>
      )}
      <div className={styles.grid}>
        {profiles.map((p, i) => (
          <StatCard key={i} p={p} color={color} />
        ))}
      </div>
      <p className={styles.meta}>
        {done
          ? `Computed in the window from the ${set.rows.length.toLocaleString('en-US')} row${set.rows.length === 1 ? '' : 's'} that came back${set.truncated ? ` (of ${set.rowCount.toLocaleString('en-US')}: aggregate in the query for the whole table)` : ''}.`
          : `Reading the columns: ${profiles.length} of ${set.columns.length}…`}
      </p>
    </div>
  );
}

function StatCard({ p, color }: { p: ColumnProfile; color: string }) {
  const styles = useStyles();
  const f = (v: number | undefined): string => profileNumber(p, v);
  const tiles =
    p.kind === 'number'
      ? [
          ['Median', f(p.median)],
          ['Mean', f(p.mean)],
          ['Distinct', p.distinct.toLocaleString('en-US')],
        ]
      : p.kind === 'time'
        ? [
            ['Median', f(p.median)],
            ['Distinct', p.distinct.toLocaleString('en-US')],
            ['Empty', p.nulls.toLocaleString('en-US')],
          ]
        : [
            ['Rows', p.rows.toLocaleString('en-US')],
            ['Distinct', p.distinct.toLocaleString('en-US')],
            ['Empty', p.nulls.toLocaleString('en-US')],
          ];
  const peak = Math.max(1, ...(p.bins ?? []).map((b) => b.n));
  const present = p.rows - p.nulls;
  return (
    <div className={styles.card}>
      <div className={styles.name}>
        <span className={styles.col} title={p.name}>
          {p.name || '(no name)'}
        </span>
        {p.type && <span className={styles.type}>{p.type}</span>}
      </div>
      <div className={styles.tiles}>
        {tiles.map(([l, v]) => (
          <span key={l} className={styles.tile}>
            <span className={styles.tileL}>{l}</span>
            <span className={styles.tileV} title={v}>
              {v}
            </span>
          </span>
        ))}
      </div>
      {p.bins && p.bins.length > 0 && (
        <>
          <div className={styles.hist} role="img" aria-label={`Distribution of ${p.name}, from ${f(p.min)} to ${f(p.max)}: ${p.bins.map((b) => `${f(b.from)} to ${f(b.to)}, ${b.n}`).join('; ')}`}>
            {p.bins.map((b, i) => (
              <span key={i} className={styles.histBar} title={`${f(b.from)} – ${f(b.to)}: ${b.n.toLocaleString('en-US')}`} style={{ height: `${Math.max(2, (b.n / peak) * 100)}%`, backgroundColor: color, opacity: b.n ? 1 : 0.15 }} />
            ))}
          </div>
          <span className={styles.range}>
            from {f(p.min)} to {f(p.max)} · quartiles {f(p.p25)} and {f(p.p75)}
            {p.nulls ? ` · ${p.nulls.toLocaleString('en-US')} empty` : ''}
          </span>
        </>
      )}
      {p.top && p.top.length > 0 && (
        <div className={styles.top}>
          {p.top.map((t, i) => (
            <span key={i} style={{ display: 'contents' }}>
              <span className={styles.topName} title={t.value}>
                {t.value}
              </span>
              <span className={styles.topN}>
                {t.n.toLocaleString('en-US')} · {present ? Math.round((t.n / present) * 100) : 0}%
              </span>
              <span className={styles.track}>
                <span style={{ display: 'block', height: '100%', width: `${present ? (t.n / present) * 100 : 0}%`, backgroundColor: color }} />
              </span>
            </span>
          ))}
        </div>
      )}
      {p.length && <span className={styles.range}>{p.length.min === p.length.max ? `${p.length.min} characters` : `${p.length.min} to ${p.length.max} characters`}</span>}
    </div>
  );
}
