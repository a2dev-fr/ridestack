// The connection's board (lot 3, decision 11A): the charts pinned from the console, each its read
// and its spec (never data, kept encrypted in main). They are read again when the board shows,
// as reads; on PROD only after a click, so opening the overview never queries production.
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Spinner, Text, makeStyles, tokens } from '@fluentui/react-components';
import { Delete16Regular, Open16Regular, Play16Regular, Sparkle16Regular } from '@fluentui/react-icons';
import { PROD_ENVIRONMENT_ID, type ConnectionEnvironment, type SqlPinnedChart, type SqlRunResult } from '../../../shared/types';
import { buildChart } from '../../../shared/sqlChart';
import { useErrors } from '../../hooks/useErrors';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { ChartView } from './SqlChart';
import type { ConsoleRequest } from './SqlConsole';
import { useSqlTab } from './useSql';

const useStyles = makeStyles({
  head: { display: 'flex', alignItems: 'baseline', gap: '10px' },
  section: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, letterSpacing: '0.02em', textTransform: 'uppercase', color: tokens.colorNeutralForeground3 },
  sub: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '12px' },
  card: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 14px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge, backgroundColor: tokens.colorNeutralBackground1, minWidth: 0 },
  cardHead: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
  title: { fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 },
  by: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: tokens.fontSizeBase200, color: tokens.colorBrandForeground1, whiteSpace: 'nowrap' },
  body: { minHeight: '200px', display: 'flex', alignItems: 'center', justifyContent: 'center' },
  wait: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, textAlign: 'center' },
  empty: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, maxWidth: '640px' },
});

interface Props {
  environment?: ConnectionEnvironment;
  /** A saved connection: it has a board. */
  saved: boolean;
  onOpenChart: (request: ConsoleRequest) => void;
}

export function SqlBoard({ environment, saved, onOpenChart }: Props) {
  const styles = useStyles();
  const { api } = useSqlTab();
  const { report } = useErrors();
  const [charts, setCharts] = useState<SqlPinnedChart[] | null>(null);

  useEffect(() => {
    if (!saved) return;
    let live = true;
    api.sqlBoard().then(
      (c) => live && setCharts(c),
      (err: unknown) => live && report(err, { source: 'sql', message: 'Couldn’t read the board' }),
    );
    return () => {
      live = false;
    };
  }, [api, saved, report]);

  const unpin = useCallback(
    (id: string) => {
      api.sqlUnpin(id).then(setCharts, (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t unpin the chart', toast: { title: 'Couldn’t unpin it' } }));
    },
    [api, report],
  );

  if (!saved) return null;
  const prod = environment?.id === PROD_ENVIRONMENT_ID;
  return (
    <>
      <div className={styles.head}>
        <Text className={styles.section}>Board</Text>
        <span className={styles.sub}>{prod ? 'On PROD, each chart is read only when you ask.' : 'Read again each time the board shows.'}</span>
      </div>
      {charts === null ? null : charts.length === 0 ? (
        <span className={styles.empty}>No chart pinned yet. In the console, a result’s Chart tab has Pin to the board: the query and the chart are kept, never the rows.</span>
      ) : (
        <div className={styles.grid}>
          {charts.map((c) => (
            <BoardCard key={c.id} chart={c} prod={prod} onUnpin={unpin} onOpen={onOpenChart} />
          ))}
        </div>
      )}
    </>
  );
}

const BoardCard = memo(function BoardCard({ chart, prod, onUnpin, onOpen }: { chart: SqlPinnedChart; prod: boolean; onUnpin: (id: string) => void; onOpen: (r: ConsoleRequest) => void }) {
  const styles = useStyles();
  const { api, trackOp } = useSqlTab();
  const dark = useResolvedTheme() === 'dark';
  const [read, setRead] = useState<{ result: SqlRunResult | null; failed: string | null } | null>(null);
  const [asked, setAsked] = useState(!prod);
  const result = read?.result ?? null;
  const failed = read?.failed ?? null;
  const running = asked && read === null;

  useEffect(() => {
    if (!asked) return;
    let live = true;
    const runId = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const op = trackOp({
      id: runId,
      verb: 'Running chart',
      label: chart.title || chart.database,
      cancel: () => void api.sqlCancel(runId).catch(() => undefined),
    });
    api.sqlRun({ database: chart.database, text: chart.sql, runId, maxRows: 10_000 }).then(
      (r) => {
        op.done();
        if (!live) return;
        const error = r.cancelled ? 'Stopped.' : r.refused ?? r.messages.find((m) => m.kind === 'error')?.text;
        setRead(error ? { result: null, failed: error } : { result: r, failed: null });
      },
      (err: unknown) => {
        op.done();
        if (live) setRead({ result: null, failed: (err as Error).message });
      },
    );
    return () => {
      live = false;
      op.done();
      void api.sqlCancel(runId).catch(() => undefined);
    };
  }, [api, trackOp, chart.database, chart.sql, chart.title, asked]);

  const built = useMemo(() => {
    const set = result?.results.find((s) => s.columns.length > 0);
    if (!set) return null;
    try {
      return { data: buildChart(chart.spec, set.columns, set.rows), error: null };
    } catch (err) {
      return { data: null, error: (err as Error).message };
    }
  }, [result, chart.spec]);

  const open = (): void =>
    onOpen({
      database: chart.database,
      text: chart.sql,
      at: Date.now(),
      run: true,
      chart: { spec: chart.spec, by: chart.by ? 'assistant' : 'you', ...(chart.by ? { client: chart.by } : {}), ...(chart.request ? { request: chart.request } : {}) },
    });

  return (
    <div className={styles.card}>
      <div className={styles.cardHead}>
        <span className={styles.title} title={chart.title}>
          {chart.title}
        </span>
        {chart.by && (
          <span className={styles.by}>
            <Sparkle16Regular />
            by {chart.by}
          </span>
        )}
        <Button size="small" appearance="subtle" icon={<Open16Regular />} onClick={open} title="Open in the console" aria-label={`Open ${chart.title} in the console`} />
        <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => onUnpin(chart.id)} title="Unpin" aria-label={`Unpin ${chart.title}`} />
      </div>
      <div className={styles.body}>
        {!asked ? (
          <div className={styles.wait}>
            Not read: this connection is PROD.
            <Button size="small" icon={<Play16Regular />} onClick={() => setAsked(true)}>
              Read it now
            </Button>
          </div>
        ) : running ? (
          <Spinner size="small" label="Reading…" />
        ) : failed || built?.error ? (
          <div className={styles.wait}>{failed ?? built?.error}</div>
        ) : built?.data ? (
          <div style={{ width: '100%' }}>
            <ChartView data={built.data} dark={dark} height={200} compact title={chart.title} />
          </div>
        ) : (
          <div className={styles.wait}>No rows came back.</div>
        )}
      </div>
      <span className={styles.sub}>{chart.database}</span>
    </div>
  );
});
