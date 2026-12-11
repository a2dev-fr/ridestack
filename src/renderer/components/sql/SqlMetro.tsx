// The schema's metro map (lot 6, decision 8A): the database read as the Model reads it (lot 4,
// sql:model), laid out by shared/sqlMetro.ts: tables are white stations, foreign keys numbered
// coloured lines, straight or at 45°, an interchange ringed, a key without an index "under works"
// (dashed) with Suggest an index (its DDL from the Model's script: ONLINE / CONCURRENTLY on a
// large table, opened in the console or put in the Model's ticket). The trip finder: two tables,
// a marker along the fewest joins (still where the system asks for less motion), Change here where
// the line changes, the departures board of its legs, and the ticket: the JOIN to open in the console.
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Option,
  Skeleton,
  SkeletonItem,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  ArrowRight16Regular,
  CheckmarkCircle16Regular,
  Dismiss16Regular,
  DiagramRegular,
  Table16Regular,
  WindowConsole20Regular,
  Wrench16Regular,
} from '@fluentui/react-icons';
import type { SqlDatabase, SqlEngine, SqlModel, SqlModelChange } from '../../../shared/types';
import type { AppError } from '../../../shared/errors';
import { buildMetro, findTrip, indexSuggestion, tripLegs, tripSql, tripSummary, type MetroMap, type MetroTrip } from '../../../shared/sqlMetro';
import { planMigration } from '../../../shared/sqlModel';
import { asAppError, useErrors } from '../../hooks/useErrors';
import { LoadError } from '../LoadError';
import { isSqlCancelled, shortCount, useSqlTab, type SqlSelection } from './useSql';
import { CanvasZoomBar, useCanvasViewport } from './CanvasZoomBar';
import { viewTransform, type ViewportState } from './canvasViewport';
import { SqlDatabaseCombobox } from './SqlDatabaseCombobox';

/** The lines' colours: Fluent's palette, distinct in light and dark; past eight they come round again. */
const LINE_COLORS = [
  tokens.colorPaletteBlueBorderActive,
  tokens.colorPaletteGreenBorderActive,
  tokens.colorPaletteMarigoldBorderActive,
  tokens.colorPaletteBerryBorderActive,
  tokens.colorPaletteTealBorderActive,
  tokens.colorPalettePumpkinBorderActive,
  tokens.colorPaletteLavenderBorderActive,
  tokens.colorPaletteCranberryBorderActive,
];
const lineColor = (n: number): string => LINE_COLORS[(n - 1) % LINE_COLORS.length];
/** Lines whose colour is light: their roundel's number is written dark. */
const DARK_TEXT = new Set([3, 5]);

/** The marker's speed, and its stop at each station. */
const MARKER_PX_PER_S = 260;
const MARKER_STOP_MS = 450;

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  head: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '12px 18px 6px' },
  crumbs: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  title: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold },
  meta: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  intro: { padding: '0 18px 8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2, maxWidth: '820px' },
  spacer: { flex: 1 },
  db: { width: '250px' },
  trip: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
    margin: '0 18px 8px',
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  tripLabel: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  pick: { minWidth: '200px' },
  body: { flex: 1, minHeight: 0, display: 'flex' },
  mapCol: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0, overflowY: 'auto' },
  canvas: {
    position: 'relative',
    margin: '0 18px',
    overflow: 'hidden',
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    height: '56vh',
    minHeight: '300px',
    maxHeight: '62vh',
    flexShrink: 0,
    cursor: 'grab',
    touchAction: 'none',
  },
  canvasPanning: { cursor: 'grabbing', userSelect: 'none' },
  stage: { position: 'absolute', left: 0, top: 0, transformOrigin: '0 0' },
  svg: { display: 'block' },
  legend: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px', padding: '8px 18px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  legendItem: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
  roundel: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '20px',
    height: '20px',
    borderRadius: '50%',
    fontSize: '11px',
    fontWeight: tokens.fontWeightBold,
    color: '#fff',
    flexShrink: 0,
  },
  roundelDark: { color: '#1b1b1b' },
  works: { width: '26px', height: '0', borderTop: `4px dashed ${tokens.colorNeutralForeground3}` },
  loose: { padding: '0 18px 8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  station: { cursor: 'pointer', outlineStyle: 'none', ':focus-visible .metro-ring': { strokeWidth: '4px' } },
  label: { fontSize: '12px', fontWeight: tokens.fontWeightSemibold, fill: tokens.colorNeutralForeground1, paintOrder: 'stroke', stroke: tokens.colorNeutralBackground1, strokeWidth: '4px', strokeLinejoin: 'round' },
  rows: { fontSize: '10.5px', fill: tokens.colorNeutralForeground3, paintOrder: 'stroke', stroke: tokens.colorNeutralBackground1, strokeWidth: '4px' },
  dim: { opacity: 0.22 },
  callout: {
    position: 'absolute',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '3px 8px',
    borderRadius: tokens.borderRadiusCircular,
    fontSize: '11px',
    fontWeight: tokens.fontWeightSemibold,
    backgroundColor: tokens.colorNeutralForeground1,
    color: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow4,
    pointerEvents: 'none',
    whiteSpace: 'nowrap',
  },
  smallRoundel: { width: '16px', height: '16px', fontSize: '10px' },
  sheet: {
    width: '300px',
    flexShrink: 0,
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    padding: '14px 16px',
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  sheetTitle: { fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold, wordBreak: 'break-word' },
  lines: { display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' },
  cols: { display: 'flex', flexDirection: 'column', gap: '2px', fontSize: tokens.fontSizeBase200 },
  col: { display: 'flex', gap: '8px', fontFamily: tokens.fontFamilyMonospace, fontSize: '12px' },
  colType: { color: tokens.colorNeutralForeground3 },
  colNote: { color: tokens.colorNeutralForeground3, fontFamily: tokens.fontFamilyBase },
  sheetActions: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  board: { margin: '12px 18px 0', borderRadius: tokens.borderRadiusLarge, overflow: 'hidden', border: `1px solid ${tokens.colorNeutralStroke2}`, flexShrink: 0 },
  boardHead: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '8px 12px',
    backgroundColor: '#1b1b1b',
    color: '#ffd23f',
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '12px',
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
  },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: tokens.fontSizeBase200 },
  th: { textAlign: 'left', fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground3, padding: '6px 10px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  td: { padding: '6px 10px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, verticalAlign: 'middle' },
  rowOpen: { backgroundColor: tokens.colorBrandBackground2 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: '12px' },
  trackOk: { display: 'inline-flex', alignItems: 'center', gap: '4px', color: tokens.colorPaletteGreenForeground1 },
  trackWorks: { display: 'inline-flex', alignItems: 'center', gap: '4px', color: tokens.colorPaletteMarigoldForeground1 },
  boardFoot: { padding: '6px 12px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  ticket: {
    margin: '12px 18px 18px',
    padding: '12px 14px',
    borderRadius: tokens.borderRadiusLarge,
    ...shorthands.border('1px', 'dashed', tokens.colorNeutralStroke1),
    backgroundColor: tokens.colorNeutralBackground2,
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    flexShrink: 0,
  },
  ticketHead: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  ticketTitle: { fontWeight: tokens.fontWeightSemibold, wordBreak: 'break-word' },
  sql: { margin: 0, fontFamily: tokens.fontFamilyMonospace, fontSize: '12px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
  empty: { margin: '12px 18px 18px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, maxWidth: '720px' },
  shimmer: { margin: '0 18px', display: 'flex', flexDirection: 'column', gap: '10px' },
  script: { margin: 0, padding: '10px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3, fontFamily: tokens.fontFamilyMonospace, fontSize: '12px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
  why: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
});

function Roundel({ n, small }: { n: number; small?: boolean }) {
  const styles = useStyles();
  return (
    <span className={mergeClasses(styles.roundel, small && styles.smallRoundel, DARK_TEXT.has(((n - 1) % LINE_COLORS.length) + 1) && styles.roundelDark)} style={{ backgroundColor: lineColor(n) }} aria-label={`Line ${n}`}>
      {n}
    </span>
  );
}

/** The lines of the map: drawn again for another map only, not at each zoom step or ride. */
const MetroLegend = memo(function MetroLegend({ map }: { map: MetroMap }) {
  const styles = useStyles();
  const anyUnindexed = useMemo(() => map.tracks.some((t) => !t.indexed), [map]);
  return (
    <div className={styles.legend} aria-label="The lines">
      {map.lines.map((l) => (
        <span key={l.n} className={styles.legendItem}>
          <Roundel n={l.n} />
          {l.name}
        </span>
      ))}
      {anyUnindexed && (
        <span className={styles.legendItem}>
          <span className={styles.works} />
          no index: under works
        </span>
      )}
    </div>
  );
});

const markerTransform = (x: number, y: number): string => `translate(${x} ${y})`;


/** The marker, at its place when last drawn: the ride moves its element between legs. */
const TripMarker = memo(function TripMarker({ x, y, arrived, to, elRef }: { x: number; y: number; arrived: boolean; to: string; elRef: Ref<SVGGElement> }) {
  return (
    <g ref={elRef} transform={markerTransform(x, y)} aria-label={arrived ? `Arrived at ${to}` : 'On the way'}>
      <circle r={8} fill={tokens.colorBrandBackground} stroke="#ffffff" strokeWidth={2} />
      <circle r={3} fill="#ffffff" />
    </g>
  );
});

interface LayerProps {
  map: MetroMap;
  /** A trip is shown: what isn't on it is dimmed. */
  trip: boolean;
  tracksOnTrip: Set<number>;
  onTrip: Set<string>;
  sel: string | null;
  onSelect: (id: string) => void;
  onKey: (e: KeyboardEvent, id: string) => void;
}

/** The map's tracks and stations: drawn again when the trip or the station picked changes, never as the marker moves. */
const MetroLayer = memo(function MetroLayer({ map, trip, tracksOnTrip, onTrip, sel, onSelect, onKey }: LayerProps) {
  const styles = useStyles();
  return (
    <>
      {map.tracks.map((t) => {
        const dim = trip && !tracksOnTrip.has(t.id);
        const points = t.points.map((p) => p.join(',')).join(' ');
        return (
          <g key={t.id} className={dim ? styles.dim : undefined}>
            {tracksOnTrip.has(t.id) && <polyline points={points} fill="none" stroke={lineColor(t.line)} strokeOpacity={0.3} strokeWidth={16} strokeLinejoin="round" strokeLinecap="round" />}
            <polyline points={points} fill="none" stroke={lineColor(t.line)} strokeWidth={6} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={t.indexed ? undefined : '7 6'}>
              <title>{`Line ${t.line}: ${t.child}.${t.columns.join(', ')} → ${t.parent}${t.indexed ? ` (${t.index})` : ', no index: under works'}`}</title>
            </polyline>
          </g>
        );
      })}
      {map.stations.map((s) => {
        const dim = trip && !onTrip.has(s.id);
        const r = s.interchange ? 10 : 7;
        const labelY = s.labelAbove ? s.y - r - 18 : s.y + r + 16;
        return (
          <g
            key={s.id}
            className={mergeClasses(styles.station, dim && styles.dim)}
            role="button"
            tabIndex={0}
            aria-pressed={sel === s.id}
            aria-label={`${s.id}${s.rows !== undefined ? `, ${shortCount(s.rows)} rows` : ''}, ${s.lines.map((n) => `line ${n}`).join(' and ')}`}
            onClick={() => onSelect(s.id)}
            onKeyDown={(e) => onKey(e, s.id)}
          >
            {sel === s.id && <circle cx={s.x} cy={s.y} r={r + 6} fill="none" stroke={tokens.colorCompoundBrandStroke} strokeWidth={3} />}
            <circle className="metro-ring" cx={s.x} cy={s.y} r={r} fill="#ffffff" stroke={tokens.colorNeutralForeground1} strokeWidth={s.interchange ? 3.5 : 3} />
            <text className={styles.label} x={s.x} y={labelY} textAnchor="middle">
              {s.name}
            </text>
            {s.rows !== undefined && (
              <text className={styles.rows} x={s.x} y={labelY + 13} textAnchor="middle">
                {shortCount(s.rows)}
              </text>
            )}
          </g>
        );
      })}
    </>
  );
});

/** The marker's way: every bend of every track of the trip, in the trip's direction, and where each leg ends. */
function tripWay(map: MetroMap, trip: MetroTrip): { pts: [number, number][]; legEnds: number[] } {
  const pts: [number, number][] = [];
  const legEnds: number[] = [];
  trip.tracks.forEach((id, k) => {
    const t = map.tracks[id];
    const forward = t.child === trip.stations[k];
    const way = forward ? t.points : [...t.points].reverse();
    pts.push(...(pts.length === 0 ? way : way.slice(1)));
    legEnds.push(pts.length - 1);
  });
  return { pts, legEnds };
}

const reducedMotion = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

interface Props {
  engine: SqlEngine;
  databases: SqlDatabase[];
  defaultDatabase: string;
  shown: boolean;
  /** Changes when the tab's schema may have (Refresh, a migration applied): the map reads it again. */
  schemaVersion: number;
  onOpen: (s: SqlSelection) => void;
  onQuery: (database: string, text: string) => void;
  onEditModel: () => void;
  /** Puts a change in the Model's ticket (Suggest an index). */
  onPropose: (database: string, change: SqlModelChange, title: string) => void;
}

function SqlMetroView({ engine, databases, defaultDatabase, shown, schemaVersion, onOpen, onQuery, onEditModel, onPropose }: Props) {
  const styles = useStyles();
  const { runOp } = useSqlTab();
  const { report } = useErrors();
  const [database, setDatabase] = useState(defaultDatabase);
  const [reads, setReads] = useState(0);
  // What was read, for which database and Refresh: shown only while it is the one asked.
  const asked = `${database}\u0000${reads}\u0000${schemaVersion}`;
  const [loaded, setLoaded] = useState<{ key: string; model?: SqlModel; map?: MetroMap; error?: AppError } | null>(null);
  const current = loaded?.key === asked ? loaded : null;
  const model = current?.model ?? null;
  const map = current?.map ?? null;
  const error = current?.error ?? null;
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [fix, setFix] = useState<{ change: SqlModelChange; script: string; why: string; title: string } | null>(null);

  // The database's schema as the Model reads it, then laid out after the shimmer shows. Read when the map
  // first shows, then for another database, on Refresh or after a migration (`asked`): coming back to the
  // map shows what it has at once, with its trip, instead of reading and laying out again.
  const opened = useRef(false);
  useEffect(() => {
    if (!shown && !opened.current) return;
    opened.current = true;
    let live = true;
    runOp({ verb: 'Reading schema', label: database }, (opApi) => opApi.sqlModel(database)).then(
      (m) => {
        if (!live) return;
        setLoaded({ key: asked, model: m });
        // The layout takes up to a second on 300 tables: after the frame that shows the shimmer.
        window.setTimeout(() => live && setLoaded({ key: asked, model: m, map: buildMetro(m) }), 30);
      },
      (err: unknown) => {
        if (!live) return;
        const appErr = isSqlCancelled(err) ? asAppError(err, 'sqlModel') : report(err, { source: 'sql', message: `Couldn’t read ${database}’s schema` });
        setLoaded({ key: asked, error: appErr });
      },
    );
    return () => {
      live = false;
    };
    // `shown` only starts the first reading; `report` only words the failure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runOp, asked]);

  const trip = useMemo(() => (map ? findTrip(map, from, to) : null), [map, from, to]);
  const legs = useMemo(() => (map && trip ? tripLegs(map, trip) : []), [map, trip]);
  const sql = useMemo(() => (map && trip ? tripSql(map, trip) : ''), [map, trip]);
  const onTrip = useMemo(() => new Set(trip?.stations ?? []), [trip]);
  const tracksOnTrip = useMemo(() => new Set(trip?.tracks ?? []), [trip]);

  // The marker: along the trip at its speed, stopping at each station; at once where motion is
  // reduced. Its place is kept with the trip it rides (a new trip shows no old marker). The state
  // changes only with the leg (the departures board, its place when it changes); in between, each
  // frame moves the marker's own element, so the map isn't drawn again.
  const [ride, setRide] = useState(0);
  const tripKey = trip ? `${asked}\u0000${trip.tracks.join(',')}\u0000${ride}` : '';
  const [markerAt, setMarkerAt] = useState<{ key: string; x: number; y: number; leg: number; arrived: boolean } | null>(null);
  const marker = markerAt && markerAt.key === tripKey ? markerAt : null;
  const markerEl = useRef<SVGGElement | null>(null);
  useEffect(() => {
    if (!map || !trip) return;
    const key = tripKey;
    const { pts, legEnds } = tripWay(map, trip);
    const end = pts[pts.length - 1];
    const arrive = (): void => setMarkerAt({ key, x: end[0], y: end[1], leg: trip.tracks.length - 1, arrived: true });
    let frame: number | null = null;
    if (reducedMotion() || pts.length < 2) {
      frame = requestAnimationFrame(arrive);
      return () => {
        if (frame !== null) cancelAnimationFrame(frame);
      };
    }
    // Each segment's time, then a stop at each leg's end.
    const plan: { a: [number, number]; b: [number, number]; ms: number; leg: number; stop: boolean }[] = [];
    let leg = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      plan.push({ a, b, ms: (Math.hypot(b[0] - a[0], b[1] - a[1]) / MARKER_PX_PER_S) * 1000, leg, stop: legEnds.includes(i) });
      if (legEnds.includes(i)) leg++;
    }
    const start = performance.now();
    let shownLeg = -1;
    // The marker at (x, y) on a leg: a render when the leg changes, else its element moved.
    const place = (x: number, y: number, leg: number): void => {
      if (leg !== shownLeg) {
        shownLeg = leg;
        setMarkerAt({ key, x, y, leg, arrived: false });
      } else markerEl.current?.setAttribute('transform', markerTransform(x, y));
    };
    const tick = (now: number): void => {
      let t = now - start;
      for (const step of plan) {
        if (t < step.ms) {
          const f = step.ms ? t / step.ms : 1;
          place(step.a[0] + (step.b[0] - step.a[0]) * f, step.a[1] + (step.b[1] - step.a[1]) * f, step.leg);
          frame = requestAnimationFrame(tick);
          return;
        }
        t -= step.ms;
        if (step.stop) {
          if (t < MARKER_STOP_MS) {
            place(step.b[0], step.b[1], step.leg);
            frame = requestAnimationFrame(tick);
            return;
          }
          t -= MARKER_STOP_MS;
        }
      }
      arrive();
      frame = null;
    };
    frame = requestAnimationFrame(tick);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
    };
    // A ride per trip (its key holds the trip and Ride again).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripKey]);

  const station = (id: string | null) => (id && map ? map.stations.find((s) => s.id === id) : undefined);
  const tableOf = (id: string) => model?.tables.find((t) => `${t.schema}.${t.name}` === id);
  const chosen = station(sel);
  const chosenTable = sel ? tableOf(sel) : undefined;

  const pickTrip = (a: string, b: string): void => {
    setFrom(a);
    setTo(b);
  };

  const suggest = async (trackId: number): Promise<void> => {
    if (!map) return;
    const change = indexSuggestion(map, trackId);
    if (!change || change.kind !== 'addIndex') return;
    try {
      const facts = await runOp({ verb: 'Checking index', label: database }, (opApi) => opApi.sqlMigrationFacts(database, [change]));
      const plan = planMigration(engine, [change], facts);
      const t = map.tracks[trackId];
      setFix({ change, script: plan.script, why: plan.steps[0]?.text ?? '', title: `An index for ${t.child}.${t.columns.join(', ')}` });
    } catch (err) {
      if (!isSqlCancelled(err)) report(err, { source: 'sql', message: 'Couldn’t write the index', toast: { title: 'Couldn’t write the index' } });
    }
  };

  const onStationKey = useCallback((e: KeyboardEvent, id: string): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSel(id);
    }
  }, []);

  const getFitBounds = useCallback(
    () => (map ? { x: 0, y: 0, width: map.width, height: map.height } : null),
    [map],
  );
  // A pan moves the stage on the DOM; the map renders once, when the drag ends.
  const stageRef = useRef<HTMLDivElement | null>(null);
  const drawPan = useCallback((v: ViewportState): void => {
    if (stageRef.current) stageRef.current.style.transform = viewTransform(v);
  }, []);
  const {
    viewportRef: canvasRef,
    view: viewState,
    panning,
    onPointerDown: onCanvasPointerDown,
    onKeyDown: onCanvasKeyDown,
    zoomIn,
    zoomOut,
    resetZoom,
    fitToView,
    consumeSuppressClick,
  } = useCanvasViewport({
    resetKey: asked,
    wheelZoom: 'ctrl',
    getFitBounds,
    onPanFrame: drawPan,
  });

  // What only changes with the map: not worked out again at each zoom step or pan.
  const counts = useMemo(
    () => (map ? `${map.stations.length} station${map.stations.length === 1 ? '' : 's'} · ${map.lines.length} line${map.lines.length === 1 ? '' : 's'} · ${map.tracks.length} foreign key${map.tracks.length === 1 ? '' : 's'}` : ''),
    [map],
  );
  const interchanges = useMemo(() => (map ? map.stations.filter((s) => s.interchange).length : 0), [map]);
  // The two pickers list every station: their options are one array of elements, drawn again only for another map.
  const options = useMemo(
    () =>
      (map?.stations ?? [])
        .map((s) => s.id)
        .sort((a, b) => a.localeCompare(b))
        .map((id) => (
          <Option key={id} value={id}>
            {id}
          </Option>
        )),
    [map],
  );
  const markerLeg = marker && !marker.arrived ? marker.leg : -1;

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <div>
          <div className={styles.crumbs}>{database} › Relations</div>
          <div className={styles.title}>The network</div>
        </div>
        {map && <span className={styles.meta}>{counts}{interchanges ? ` · ${interchanges} interchange${interchanges === 1 ? '' : 's'}` : ''}</span>}
        <span className={styles.spacer} />
        <SqlDatabaseCombobox
          className={styles.db}
          databases={databases}
          database={database}
          onSelect={(name) => {
            setDatabase(name);
            pickTrip('', '');
            setSel(null);
          }}
        />
        <Button size="small" appearance="subtle" icon={<DiagramRegular />} onClick={onEditModel}>
          Edit the model
        </Button>
        <Button size="small" appearance="subtle" icon={<ArrowClockwise16Regular />} onClick={() => setReads((r) => r + 1)}>
          Refresh
        </Button>
      </div>
      <p className={styles.intro} style={{ margin: 0 }}>
        Tables are stations, foreign keys are tracks, a table on several lines is an interchange. Pick two stations: Ridestack finds the joins.
      </p>
      {error ? (
        <LoadError size="page" title={`Couldn’t read ${database}’s schema`} error={error} onRetry={() => setReads((r) => r + 1)} />
      ) : !map ? (
        <div className={styles.shimmer} aria-busy="true">
          <Skeleton aria-label="Drawing the map">
            <SkeletonItem shape="rectangle" style={{ height: '48px', marginTop: '10px' }} />
            <SkeletonItem shape="rectangle" style={{ height: '320px', marginTop: '10px' }} />
          </Skeleton>
        </div>
      ) : (
        <>
          <div className={styles.trip} role="group" aria-label="Find a trip">
            <span className={styles.tripLabel}>From</span>
            <Dropdown className={styles.pick} size="small" aria-label="From" placeholder="A table" value={from} selectedOptions={from ? [from] : []} onOptionSelect={(_, d) => setFrom(d.optionValue ?? '')}>
              {options}
            </Dropdown>
            <ArrowRight16Regular />
            <span className={styles.tripLabel}>to</span>
            <Dropdown className={styles.pick} size="small" aria-label="To" placeholder="A table" value={to} selectedOptions={to ? [to] : []} onOptionSelect={(_, d) => setTo(d.optionValue ?? '')}>
              {options}
            </Dropdown>
            {(from || to) && (
              <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} onClick={() => pickTrip('', '')}>
                Clear
              </Button>
            )}
            {trip && (
              <>
                <span className={styles.tripLabel}>{tripSummary(map, trip)}</span>
                <Button size="small" appearance="subtle" onClick={() => setRide((r) => r + 1)}>
                  Ride again
                </Button>
              </>
            )}
          </div>
          <div className={styles.body}>
            <div className={styles.mapCol}>
              {map.stations.length === 0 ? (
                <p className={styles.empty}>No foreign key links the tables of {database}: the map has no line. Off the network: {map.loose.length.toLocaleString('en-US')} table{map.loose.length === 1 ? '' : 's'}.</p>
              ) : (
                <div
                  ref={canvasRef}
                  tabIndex={0}
                  aria-label="Schema metro map — arrow keys pan, + / - zoom, 0 fits"
                  className={mergeClasses(styles.canvas, panning && styles.canvasPanning)}
                  onPointerDown={onCanvasPointerDown}
                  onKeyDown={onCanvasKeyDown}
                  onClickCapture={(e) => {
                    if (consumeSuppressClick()) e.stopPropagation();
                  }}
                >
                  <div
                    ref={stageRef}
                    className={styles.stage}
                    style={{
                      width: map.width,
                      height: map.height,
                      transform: viewTransform(viewState),
                    }}
                  >
                    <svg className={styles.svg} width={map.width} height={map.height} viewBox={`0 0 ${map.width} ${map.height}`} role="img" aria-label={`${database}’s metro map: ${counts}`}>
                      <MetroLayer map={map} trip={!!trip} tracksOnTrip={tracksOnTrip} onTrip={onTrip} sel={sel} onSelect={setSel} onKey={onStationKey} />
                      {marker && <TripMarker x={marker.x} y={marker.y} arrived={marker.arrived} to={to} elRef={markerEl} />}
                    </svg>
                    {trip?.changes.map((k) => {
                      const s = station(trip.stations[k]);
                      if (!s) return null;
                      const a = map.tracks[trip.tracks[k - 1]].line;
                      const b = map.tracks[trip.tracks[k]].line;
                      return (
                        <span key={k} className={styles.callout} style={{ left: s.x + 14, top: s.y + 12 }}>
                          <Roundel n={a} small />
                          <ArrowRight16Regular style={{ fontSize: '12px' }} />
                          <Roundel n={b} small />
                          Change here
                        </span>
                      );
                    })}
                  </div>
                  <CanvasZoomBar zoom={viewState.zoom} onZoomOut={zoomOut} onZoomIn={zoomIn} onReset={resetZoom} onFit={fitToView} />
                </div>
              )}
              <MetroLegend map={map} />
              {map.loose.length > 0 && (
                <div className={styles.loose}>
                  Off the network: {map.loose.slice(0, 30).join(', ')}
                  {map.loose.length > 30 ? ` and ${map.loose.length - 30} more` : ''}.
                </div>
              )}
              {model?.more ? <div className={styles.loose}>The map shows the first {model.tables.length} tables; {model.more.toLocaleString('en-US')} more aren’t read.</div> : null}
              {trip ? (
                <>
                  <div className={styles.board} aria-label="Departures">
                    <div className={styles.boardHead}>Departures · {trip.stations.join(' → ')}</div>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th className={styles.th}>Line</th>
                          <th className={styles.th}>From</th>
                          <th className={styles.th}>To</th>
                          <th className={styles.th}>Joined on</th>
                          <th className={styles.th}>Track</th>
                        </tr>
                      </thead>
                      <tbody>
                        {legs.map((l, k) => (
                          <tr key={k} className={markerLeg === k ? styles.rowOpen : undefined}>
                            <td className={styles.td}>
                              <Roundel n={l.line} />
                            </td>
                            <td className={styles.td}>{l.from}</td>
                            <td className={styles.td}>{l.to}</td>
                            <td className={mergeClasses(styles.td, styles.mono)}>{l.on}</td>
                            <td className={styles.td}>
                              {l.track.indexed ? (
                                <span className={styles.trackOk}>
                                  <CheckmarkCircle16Regular />
                                  {l.track.index}
                                </span>
                              ) : (
                                <span className={styles.trackWorks}>
                                  <Wrench16Regular />
                                  no index on {l.track.columns.join(', ')}: each join scans {l.track.child}
                                  <Button size="small" appearance="subtle" onClick={() => void suggest(l.track.id)}>
                                    Suggest an index
                                  </Button>
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className={styles.boardFoot}>
                      {marker?.arrived
                        ? 'Arrived. The joins follow the foreign keys; the tracks without an index are the slow ones, and the parent’s deletes scan them too.'
                        : 'On the way: the row of the leg being travelled is lit.'}
                    </div>
                  </div>
                  <div className={styles.ticket} aria-label="The ticket">
                    <div className={styles.ticketHead}>
                      <span className={styles.ticketTitle}>{trip.stations.join(' → ')}</span>
                      <span className={styles.meta}>
                        {trip.tracks.length} join{trip.tracks.length === 1 ? '' : 's'}
                      </span>
                      <span className={styles.spacer} />
                      <Button size="small" appearance="primary" icon={<WindowConsole20Regular />} onClick={() => onQuery(database, sql)}>
                        Open in the console
                      </Button>
                    </div>
                    <pre className={styles.sql}>{sql}</pre>
                  </div>
                </>
              ) : (
                <p className={styles.empty}>
                  {from && to && from !== to
                    ? 'No line joins these two stations: no chain of foreign keys between them.'
                    : 'Pick where the trip leaves from and where it arrives (or click a station, then Leave from here): Ridestack finds the shortest chain of foreign keys and writes the joins.'}
                </p>
              )}
            </div>
            {chosen && (
              <aside className={styles.sheet} aria-label={`${chosen.id}, the station`}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                  <span className={styles.sheetTitle}>{chosen.id}</span>
                  <span className={styles.spacer} />
                  <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Close" onClick={() => setSel(null)} />
                </div>
                <span className={styles.meta}>{chosen.rows !== undefined ? `${chosen.rows.toLocaleString('en-US')} rows` : 'Rows not counted'}</span>
                <div className={styles.lines}>
                  {chosen.lines.map((n) => (
                    <span key={n} className={styles.legendItem}>
                      <Roundel n={n} />
                      {map.lines[n - 1]?.name}
                    </span>
                  ))}
                  {chosen.interchange && <span className={styles.meta}>interchange</span>}
                </div>
                <div className={styles.cols}>
                  {chosenTable?.columns.map((c) => {
                    const key = chosenTable.primaryKey?.columns.includes(c.name);
                    const fk = chosenTable.foreignKeys.find((k) => k.columns.includes(c.name));
                    const track = fk ? map.tracks.find((t) => t.child === chosen.id && t.name === fk.name) : undefined;
                    return (
                      <div key={c.name} className={styles.col}>
                        <span>{c.name}</span>
                        <span className={styles.colType}>{c.type}</span>
                        <span className={styles.colNote}>{key ? 'key' : fk ? `→ ${fk.refTable}${track && !track.indexed ? ', no index' : ''}` : ''}</span>
                      </div>
                    );
                  })}
                </div>
                <div className={styles.sheetActions}>
                  <Button size="small" onClick={() => pickTrip(chosen.id, to === chosen.id ? '' : to)}>
                    Leave from here
                  </Button>
                  <Button size="small" onClick={() => pickTrip(from === chosen.id ? '' : from, chosen.id)}>
                    Arrive here
                  </Button>
                  <Button size="small" appearance="subtle" icon={<Table16Regular />} onClick={() => onOpen({ kind: 'object', database, schema: chosen.schema, name: chosen.name, objectKind: 'table' })}>
                    Open the table
                  </Button>
                </div>
              </aside>
            )}
          </div>
        </>
      )}
      <Dialog open={!!fix} onOpenChange={(_, d) => !d.open && setFix(null)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{fix?.title}</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span className={styles.why}>{fix?.why}</span>
              <pre className={styles.script}>{fix?.script}</pre>
              <span className={styles.why}>Nothing runs from here: the console runs it under its seat belt and the environment’s rules, the Model’s ticket keeps it with the other changes.</span>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setFix(null)}>
                Cancel
              </Button>
              <Button
                appearance="secondary"
                onClick={() => {
                  if (fix) onPropose(database, fix.change, fix.title);
                  setFix(null);
                }}
              >
                Put in the Model’s ticket
              </Button>
              <Button
                appearance="primary"
                onClick={() => {
                  if (fix) onQuery(database, fix.script);
                  setFix(null);
                }}
              >
                Open in the console
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}

export const SqlMetro = memo(SqlMetroView);
