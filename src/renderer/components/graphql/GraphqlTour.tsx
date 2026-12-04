// « Start here » and the coverage ticket (design canvas « Ridestack — Module GraphQL », decision 4A,
// lot ④): at the first opening of an API, six stops traced from its schema (shared/gqlTour.ts),
// each a real request run here (Run this stop, Listen for 10 s), the id one returns feeding the
// next; the sixth prepares the gentlest mutation, opened in the counter, never run by the tour and
// skipped on PROD. Beside it the connection's coverage ticket, punched by every operation tried
// (main keeps it, gql:coverage): the root fields by kind, a mutation only off PROD, the types seen.
import { useCallback, useMemo, useRef, useState } from 'react';
import { Badge, Button, Skeleton, SkeletonItem, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { Beaker16Regular, Checkmark16Regular, CheckmarkCircle16Regular, EyeOff16Regular, Live16Regular, Play16Regular, Receipt16Regular, Save16Regular, TicketDiagonal16Regular } from '@fluentui/react-icons';
import type { GraphQLSchema } from 'graphql';
import type { GraphqlCoverage } from '../../../shared/types';
import { LIVE_SECONDS, coverageOf, idFrom, stopReady, stopVariables, summaryOf, tourOf, type TourStop, type TourStopId } from '../../../shared/gqlTour';
import { FlapCount } from '../FlapCount';
import { useErrors } from '../../hooks/useErrors';
import type { GraphqlApi } from './useGraphql';
import { useGqlEvents } from './useLive';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '14px 20px 24px', display: 'flex', flexDirection: 'column', gap: '10px' },
  head: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
  title: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, margin: 0 },
  lead: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase300, maxWidth: '860px', margin: 0 },
  wrap: { display: 'flex', gap: '20px', alignItems: 'flex-start', flexWrap: 'wrap' },
  stops: { flex: '1 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column' },
  stop: { display: 'flex', gap: '12px' },
  rail: { display: 'flex', flexDirection: 'column', alignItems: 'center', width: '26px', flexShrink: 0 },
  dot: { width: '24px', height: '24px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', fontWeight: tokens.fontWeightSemibold, border: `2px solid ${tokens.colorNeutralStroke1}`, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground2 },
  dotCur: { ...shorthands.borderColor(tokens.colorCompoundBrandStroke), color: tokens.colorBrandForeground1 },
  dotDone: { ...shorthands.borderColor(tokens.colorPaletteGreenBorderActive), backgroundColor: tokens.colorPaletteGreenBackground2, color: tokens.colorPaletteGreenForeground1 },
  line: { flex: 1, width: '2px', minHeight: '14px', backgroundColor: tokens.colorNeutralStroke2 },
  body: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '6px', paddingBottom: '16px' },
  stopTitle: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: tokens.fontWeightSemibold, flexWrap: 'wrap' },
  why: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  op: { margin: 0, padding: '8px 10px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3, fontFamily: tokens.fontFamilyMonospace, fontSize: '12px', lineHeight: '18px', whiteSpace: 'pre-wrap', overflowX: 'auto' },
  result: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground2, fontSize: tokens.fontSizeBase200 },
  ok: { color: tokens.colorPaletteGreenForeground1, flexShrink: 0 },
  bad: { color: tokens.colorPaletteRedForeground1 },
  row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  side: { flex: '0 1 340px', minWidth: '260px', position: 'sticky', top: '0', display: 'flex', flexDirection: 'column', gap: '12px', padding: '14px', borderRadius: tokens.borderRadiusLarge, border: `1px dashed ${tokens.colorNeutralStroke1}`, backgroundColor: tokens.colorNeutralBackground2 },
  passTop: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.06em', color: tokens.colorNeutralForeground3 },
  meter: { height: '6px', borderRadius: '3px', backgroundColor: tokens.colorNeutralBackground5, overflow: 'hidden' },
  meterFill: { height: '100%', backgroundColor: tokens.colorBrandBackground },
  holes: { display: 'flex', flexWrap: 'wrap', gap: '3px' },
  hole: { width: '7px', height: '7px', borderRadius: '50%', border: `1px solid ${tokens.colorNeutralStroke1}` },
  holeOn: { backgroundColor: tokens.colorNeutralForeground1, ...shorthands.borderColor(tokens.colorNeutralForeground1) },
  small: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
});

type StopRun = { state: 'running' } | { state: 'done'; summary: string; ok: boolean } | { state: 'skipped' };

interface Props {
  api: GraphqlApi;
  sessionId: string;
  schema: GraphQLSchema | null;
  name: string;
  /** The tab's environment is PROD: the mutation's stop is skipped, mutations never punch. */
  prod: boolean;
  coverage: GraphqlCoverage | null;
  onCoverage: (c: GraphqlCoverage) => void;
  /** A run ended (the history and the coverage are read again). */
  onRan: () => void;
  onOpenInCounter: (op: { query: string; variables?: string; operationName?: string }) => void;
  onSaveAll: (ops: { name: string; query: string; variables?: string }[]) => Promise<void>;
}

const KIND_LETTER = { query: 'Q', mutation: 'M', subscription: 'S' } as const;
const KIND_NAME = { query: 'Queries', mutation: 'Mutations', subscription: 'Subscriptions' } as const;

export function GraphqlTour({ api, sessionId, schema, name, prod, coverage, onCoverage, onRan, onOpenInCounter, onSaveAll }: Props) {
  const styles = useStyles();
  const { report } = useErrors();
  const stops = useMemo(() => (schema ? tourOf(schema) : []), [schema]);
  const [runs, setRuns] = useState<Partial<Record<TourStopId, StopRun>>>({});
  const [ids, setIds] = useState<Partial<Record<TourStopId, string>>>({});
  const [saved, setSaved] = useState(false);
  const live = useRef<{ liveId: string; events: number; stop: TourStopId } | null>(null);

  useGqlEvents(sessionId, (e) => {
    const l = live.current;
    if (e.kind !== 'live' || !l || e.update.liveId !== l.liveId) return;
    l.events += e.update.events?.length ?? 0;
  });

  const skippedOnProd = (s: TourStop): boolean => prod && s.kind === 'mutation';
  const isOver = (s: TourStop): boolean => !!s.skipped || skippedOnProd(s) || runs[s.id]?.state === 'done' || runs[s.id]?.state === 'skipped';
  const current = stops.find((s) => !isOver(s) && s.kind !== 'mutation') ?? stops.find((s) => !isOver(s));

  const runStop = useCallback(
    async (s: TourStop) => {
      if (!s.query) return;
      setRuns((r) => ({ ...r, [s.id]: { state: 'running' } }));
      const variables = stopVariables(s, ids, schema ?? undefined);
      try {
        if (s.kind === 'subscription') {
          const liveId = crypto.randomUUID();
          live.current = { liveId, events: 0, stop: s.id };
          await api.gqlLiveStart({ liveId, query: s.query, ...(Object.keys(variables).length ? { variables: JSON.stringify(variables) } : {}), ...(s.operationName ? { operationName: s.operationName } : {}) });
          await new Promise((res) => setTimeout(res, LIVE_SECONDS * 1000));
          await api.gqlLiveStop(liveId).catch(() => undefined);
          const n = live.current?.events ?? 0;
          live.current = null;
          setRuns((r) => ({ ...r, [s.id]: { state: 'done', ok: true, summary: `${n} ${n === 1 ? 'event' : 'events'} in ${LIVE_SECONDS} s` } }));
        } else {
          const res = await api.gqlRun({ runId: crypto.randomUUID(), query: s.query, ...(Object.keys(variables).length ? { variables: JSON.stringify(variables) } : {}), ...(s.operationName ? { operationName: s.operationName } : {}) });
          type Answer = { data?: unknown; errors?: { message?: string }[] };
          let body: Answer | null = null;
          try {
            body = JSON.parse(res.text) as Answer;
          } catch {
            body = null;
          }
          const error = body?.errors?.[0]?.message;
          const data = body?.data ?? null;
          const id = s.idPath ? idFrom(data, s.idPath) : null;
          if (id) setIds((x) => ({ ...x, [s.id]: id }));
          setRuns((r) => ({ ...r, [s.id]: { state: 'done', ok: !error && res.status < 400, summary: error ? `${res.status >= 400 ? `HTTP ${res.status} · ` : ''}${error}` : data ? summaryOf(data) : `HTTP ${res.status}` } }));
        }
      } catch (err) {
        live.current = null;
        const e = report(err, { source: 'graphql', message: `The tour’s stop “${s.title}” failed` });
        setRuns((r) => ({ ...r, [s.id]: { state: 'done', ok: false, summary: e.message } }));
      }
      onRan();
      api.gqlCoverage().then(onCoverage, () => undefined);
    },
    [api, ids, schema, report, onRan, onCoverage],
  );

  const view = useMemo(() => (schema && coverage ? coverageOf(schema, coverage.coverage) : null), [schema, coverage]);
  const found = useMemo(() => {
    if (!schema) return '';
    const ok = stops.filter((s) => !s.skipped).length;
    const skipped = stops.filter((s) => s.skipped).map((s) => s.title.toLowerCase());
    return ok === stops.length
      ? `Ridestack read the schema and traced six stops. Each is a real request; an id one returns feeds the next.`
      : `${name} is unusual: Ridestack traced ${ok} of the six stops and skipped ${skipped.join(', ')}, which the schema has nothing for.`;
  }, [schema, stops, name]);

  if (!schema) {
    return (
      <div className={styles.root}>
        <Skeleton aria-label="Reading the schema">
          <SkeletonItem size={24} style={{ width: '40%' }} />
          <SkeletonItem size={16} style={{ width: '70%', marginTop: 8 }} />
        </Skeleton>
      </div>
    );
  }

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <h2 className={styles.title}>Start here</h2>
        <Badge appearance="tint" color="brand">
          first time on this API
        </Badge>
        <span style={{ flex: 1 }} />
        <Button size="small" appearance="subtle" icon={<EyeOff16Regular />} onClick={() => api.gqlHideTour(true).then(onCoverage, (err: unknown) => report(err, { source: 'graphql', message: 'Couldn’t hide the tour', toast: { title: 'Couldn’t hide the tour' } }))}>
          Hide the tour for this API
        </Button>
      </div>
      <p className={styles.lead}>{found}</p>
      <div className={styles.wrap}>
        <section className={styles.stops} aria-label="The tour">
          {stops.map((s, i) => {
            const run = runs[s.id];
            const done = run?.state === 'done';
            const skipped = !!s.skipped || skippedOnProd(s) || run?.state === 'skipped';
            const isCur = current?.id === s.id;
            const ready = stopReady(s, ids);
            const tag = skipped ? (skippedOnProd(s) ? 'skipped on PROD' : 'skipped') : s.needs && (isCur || done) ? `id from stop ${stops.find((x) => x.id === s.needs)?.n}` : s.kind === 'mutation' ? 'DEV only' : '';
            return (
              <div key={s.id} className={styles.stop}>
                <div className={styles.rail}>
                  <span className={mergeClasses(styles.dot, isCur && styles.dotCur, done && run.ok && styles.dotDone)}>{done && run.ok ? <Checkmark16Regular /> : s.n}</span>
                  {i < stops.length - 1 && <span className={styles.line} />}
                </div>
                <div className={styles.body}>
                  <div className={styles.stopTitle}>
                    <span>{s.title}</span>
                    {tag && (
                      <Badge appearance="tint" size="small" color={skipped ? 'subtle' : s.kind === 'mutation' ? 'warning' : 'brand'}>
                        {tag}
                      </Badge>
                    )}
                  </div>
                  <span className={styles.why}>{skippedOnProd(s) ? 'On PROD the tour stops before any mutation. Open the DEV twin to try one.' : s.why}</span>
                  {s.query && !skipped && <pre className={styles.op}>{s.query.trim()}</pre>}
                  {run?.state === 'running' && (
                    <Skeleton aria-label="Running the stop">
                      <SkeletonItem size={16} style={{ width: '60%' }} />
                    </Skeleton>
                  )}
                  {done && (
                    <div className={styles.result}>
                      <CheckmarkCircle16Regular className={run.ok ? styles.ok : styles.bad} />
                      <span>{run.summary}</span>
                    </div>
                  )}
                  {!skipped && s.kind !== 'mutation' && run?.state !== 'running' && (isCur || done) && (
                    <div className={styles.row}>
                      <Button size="small" appearance={done ? 'secondary' : 'primary'} disabled={!ready} icon={s.kind === 'subscription' ? <Live16Regular /> : <Play16Regular />} onClick={() => void runStop(s)}>
                        {s.kind === 'subscription' ? `Listen for ${LIVE_SECONDS} s` : done ? 'Run it again' : 'Run this stop'}
                      </Button>
                      {!done && (
                        <Button size="small" appearance="subtle" onClick={() => setRuns((r) => ({ ...r, [s.id]: { state: 'skipped' } }))}>
                          Skip
                        </Button>
                      )}
                      {!ready && <span className={styles.small}>It waits for the id of stop {stops.find((x) => x.id === s.needs)?.n}.</span>}
                      {s.query && (
                        <Button size="small" appearance="transparent" onClick={() => onOpenInCounter({ query: s.query!, ...(Object.keys(stopVariables(s, ids)).length ? { variables: JSON.stringify(stopVariables(s, ids, schema), null, 2) } : {}), ...(s.operationName ? { operationName: s.operationName } : {}) })}>
                          Open it in the counter
                        </Button>
                      )}
                    </div>
                  )}
                  {!skipped && s.kind === 'mutation' && s.query && (
                    <div className={styles.row}>
                      <Button size="small" icon={<TicketDiagonal16Regular />} onClick={() => onOpenInCounter({ query: s.query!, variables: JSON.stringify(stopVariables(s, ids, schema), null, 2), ...(s.operationName ? { operationName: s.operationName } : {}) })}>
                        Open it in the counter
                      </Button>
                      <span className={styles.small}>
                        <Beaker16Regular /> The tour never runs a mutation.
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </section>
        <aside className={styles.side} aria-label="Coverage">
          <div className={styles.row} style={{ justifyContent: 'space-between' }}>
            <span className={styles.passTop}>
              <Receipt16Regular /> Coverage ticket
            </span>
            <span className={styles.small}>
              {name}
              {prod ? ' · PROD' : ''}
            </span>
          </div>
          {view?.lines.map((l) => (
            <div key={l.kind} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div className={styles.row} style={{ justifyContent: 'space-between' }}>
                <span className={styles.row}>
                  <Badge size="small" appearance="filled" color={l.kind === 'mutation' ? 'danger' : l.kind === 'subscription' ? 'success' : 'brand'}>
                    {KIND_LETTER[l.kind]}
                  </Badge>
                  <b>{KIND_NAME[l.kind]}</b>
                </span>
                <span className={styles.mono}>{l.total ? `${l.done} / ${l.total}` : 'none'}</span>
              </div>
              <div className={styles.meter} role="meter" aria-valuemin={0} aria-valuemax={l.total} aria-valuenow={l.done} aria-label={`${KIND_NAME[l.kind]} tried`}>
                <div className={styles.meterFill} style={{ width: `${l.total ? Math.round((l.done / l.total) * 100) : 0}%` }} />
              </div>
              {l.total > 0 && (
                <div className={styles.holes} aria-hidden="true" title={l.tried.length ? `Tried: ${l.tried.join(', ')}` : undefined}>
                  {Array.from({ length: Math.min(l.total, 60) }, (_, k) => (
                    <span key={k} className={mergeClasses(styles.hole, k < l.done && styles.holeOn)} />
                  ))}
                </div>
              )}
              <span className={styles.small}>{l.kind === 'mutation' ? (prod ? 'Never punched on PROD.' : 'Punched when you run one off PROD.') : l.total ? (l.done ? 'Punched by the tour; your own runs punch too.' : 'Nothing tried yet.') : 'This schema has none.'}</span>
            </div>
          ))}
          {view && (
            <div className={styles.row}>
              <span className={styles.passTop}>Types seen</span>
              <FlapCount from={0} to={view.types.seen} expected={view.types.seen} done />
              <span className={styles.small}>of {view.types.total}</span>
            </div>
          )}
          <span className={styles.small}>Kept per connection, on this computer. A tool for testing an API, not a score: a mutation only punches off PROD.</span>
          <div className={styles.row}>
            <Button
              size="small"
              icon={<Save16Regular />}
              disabled={saved}
              onClick={() =>
                void onSaveAll(stops.filter((s) => s.query && !s.skipped && !skippedOnProd(s)).map((s) => ({ name: `Tour · ${s.title}`, query: s.query!, ...(s.variables && Object.keys(s.variables).length ? { variables: JSON.stringify(s.variables, null, 2) } : {}) }))).then(() => setSaved(true))
              }
            >
              {saved ? 'Saved: the tour’s operations are in Saved' : 'Keep the tour’s operations in Saved'}
            </Button>
            <Button size="small" appearance="subtle" onClick={() => api.gqlResetCoverage().then(onCoverage, () => undefined)}>
              Punch a new ticket
            </Button>
          </div>
        </aside>
      </div>
    </div>
  );
}
