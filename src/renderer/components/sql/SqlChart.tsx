// A chart of the SQL explorer, drawn by Ridestack itself (decision 11A, lot 3) from what
// shared/sqlChart.ts built: bars (grouped or stacked), lines, areas, a scatter, a histogram.
// The dataviz rules: the categorical palette's first four slots in a fixed order (validated on
// the window's surfaces, #ffffff and #292929, light and dark each its own steps), Other in a
// neutral grey; thin marks (2 px lines, 4 px rounded ends at the data, a 2 px gap between
// fills, 8 px markers ringed with the surface); a legend from two series; one y axis, its grid
// recessive; a tooltip on hover and focus; and the same numbers as a table (Table view).
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { niceTicks, OTHER, type ChartData, type ChartPoint } from '../../../shared/sqlChart';

/** The categorical palette's first four slots (dataviz reference), light and dark. */
export const SERIES_COLORS = {
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100'],
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500'],
} as const;
const OTHER_COLOR = '#898781';

export function seriesColor(data: Pick<ChartData, 'series'>, i: number, dark: boolean): string {
  if (data.series[i] === OTHER && i === data.series.length - 1 && data.series.length > 1) return OTHER_COLOR;
  return SERIES_COLORS[dark ? 'dark' : 'light'][i % 4];
}

const useStyles = makeStyles({
  root: { position: 'relative', display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 },
  legend: { display: 'flex', flexWrap: 'wrap', gap: '4px 14px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2, margin: 0, padding: 0, listStyle: 'none' },
  key: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
  swatch: { width: '10px', height: '10px', borderRadius: '2px', flexShrink: 0 },
  swatchLine: { width: '14px', height: '2px', borderRadius: '1px' },
  plot: { position: 'relative', width: '100%' },
  svg: { display: 'block', overflow: 'visible', ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '2px' } },
  axis: { fill: tokens.colorNeutralForeground3, fontSize: '11px', fontFamily: tokens.fontFamilyBase },
  grid: { stroke: tokens.colorNeutralStroke3, strokeWidth: 1, shapeRendering: 'crispEdges' },
  base: { stroke: tokens.colorNeutralStroke1, strokeWidth: 1, shapeRendering: 'crispEdges' },
  cross: { stroke: tokens.colorNeutralStroke1, strokeWidth: 1, strokeDasharray: '3 3' },
  tip: {
    position: 'absolute',
    zIndex: 2,
    pointerEvents: 'none',
    minWidth: '140px',
    maxWidth: '280px',
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow16,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
  },
  tipTitle: { fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  tipRow: { display: 'flex', alignItems: 'center', gap: '6px', color: tokens.colorNeutralForeground2 },
  tipValue: { marginLeft: 'auto', paddingLeft: '12px', fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1, fontVariantNumeric: 'tabular-nums' },
  table: { borderCollapse: 'collapse', fontSize: '12.5px', width: 'max-content', maxWidth: '100%' },
  tableBox: { overflow: 'auto', maxHeight: '360px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  th: { position: 'sticky', top: 0, textAlign: 'left', padding: '4px 10px', backgroundColor: tokens.colorNeutralBackground2, borderBottom: `1px solid ${tokens.colorNeutralStroke1}`, fontWeight: tokens.fontWeightSemibold, whiteSpace: 'nowrap' },
  td: { padding: '3px 10px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, whiteSpace: 'nowrap', maxWidth: '320px', overflow: 'hidden', textOverflow: 'ellipsis' },
  num: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
});

/** A number on an axis: 1.2K, 3.4M. */
export function compactNumber(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `${+(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${+(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${+(v / 1e3).toFixed(1)}K`;
  return v.toLocaleString('en-US', { maximumFractionDigits: a >= 100 ? 0 : a >= 1 ? 2 : 4 });
}

/** A number in a tooltip or the table. */
export function fullNumber(v: number | null): string {
  if (v === null) return '—';
  return v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 100 ? 2 : 4 });
}

function timeText(ms: number, withTime: boolean): string {
  const iso = new Date(ms).toISOString();
  return withTime ? iso.slice(0, 16).replace('T', ' ') : iso.slice(0, 10);
}

/** Ticks spanning min..max (not from zero): a scatter's axes, a histogram's x. */
function rangeTicks(min: number, max: number, count: number): number[] {
  if (min === max) return [min];
  const raw = (max - min) / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step / 1e6; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** A path for a bar with its data end rounded (the top for a positive value, the bottom below zero). */
function barPath(x: number, y0: number, y1: number, w: number, rounded: boolean): string {
  const top = Math.min(y0, y1);
  const h = Math.abs(y1 - y0);
  const r = rounded ? Math.min(4, w / 2, h) : 0;
  if (r <= 0) return `M${x},${top}h${w}v${h}h${-w}Z`;
  if (y1 <= y0) return `M${x},${top + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${top + h}Z`;
  return `M${x},${top}H${x + w}V${top + h - r}Q${x + w},${top + h} ${x + w - r},${top + h}H${x + r}Q${x},${top + h} ${x},${top + h - r}Z`;
}

interface Tip {
  left: number;
  top: number;
  title: string;
  rows: { name: string; value: string; color?: string; line?: boolean }[];
}

interface Props {
  data: ChartData;
  dark: boolean;
  height?: number;
  /** A board card: no table, a shorter plot. */
  compact?: boolean;
  /** Show the numbers as a table instead. */
  table?: boolean;
  title: string;
}

const M = { top: 10, right: 14, bottom: 26, left: 52 };

/** A group of marks (a category's bars, a class of a histogram), dimmed while another one is hovered. */
const Dim = memo(function Dim({ dimmed, children }: { dimmed: boolean; children: ReactNode }) {
  return <g opacity={dimmed ? 0.55 : undefined}>{children}</g>;
});

interface LineSeriesProps {
  shapes: ReactNode;
  pts: readonly (readonly [number, number])[];
  color: string;
  surface: string;
  focus: number | null;
}

/** A line or area series: its shapes as drawn once, and the dots that depend on the hovered category. */
const LineSeries = memo(function LineSeries({ shapes, pts, color, surface, focus }: LineSeriesProps) {
  const n = pts.length;
  const dots: ReactNode[] = [];
  // A lone point between gaps still shows.
  if (n <= 60 || focus !== null)
    pts.forEach(([x, y], k) => {
      if (Number.isNaN(y)) return;
      const lone = (k === 0 || Number.isNaN(pts[k - 1][1])) && (k === n - 1 || Number.isNaN(pts[k + 1][1]));
      if (lone || focus === k) dots.push(<circle key={k} cx={x} cy={y} r={4} fill={color} stroke={surface} strokeWidth={2} />);
    });
  return (
    <>
      {shapes}
      {dots}
    </>
  );
});

/** Points drawn per memoized chunk: hovering one point redraws its chunk, not all the points. */
const POINT_CHUNK = 250;

interface PointChunkProps {
  points: readonly ChartPoint[];
  first: number;
  /** The hovered point when it is in this chunk, else -1. */
  focus: number;
  x0: number;
  x1: number;
  w: number;
  yOf: (v: number) => number;
  colors: string[];
  surface: string;
}

const PointChunk = memo(function PointChunk({ points, first, focus, x0, x1, w, yOf, colors, surface }: PointChunkProps) {
  const xOf = (v: number): number => M.left + ((v - x0) / (x1 - x0 || 1)) * w;
  return (
    <>
      {points.map((p, j) => (
        <circle key={first + j} cx={xOf(p.x)} cy={yOf(p.y)} r={focus === first + j ? 6 : 4} fill={colors[p.s]} fillOpacity={0.85} stroke={surface} strokeWidth={2} />
      ))}
    </>
  );
});

/** What a chart draws that doesn't depend on what is hovered: built once per data and size. */
interface Drawn {
  /** Bars and histogram classes, a group each. */
  groups?: ReactNode[][];
  /** Lines and areas, a series each. */
  series?: { shapes: ReactNode[]; pts: [number, number][] }[];
  chunks?: { first: number; points: ChartPoint[] }[];
  xLabels: { x: number; text: string }[];
}

export function ChartView({ data, dark, height = 300, compact, table, title }: Props) {
  const styles = useStyles();
  const box = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(600);
  const [tip, setTip] = useState<Tip | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  // What is hovered, for the pointer's moves, which come faster than the window draws.
  const focusRef = useRef<number | null>(null);
  const pointer = useRef<{ svg: SVGSVGElement; x: number; y: number } | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(200, el.clientWidth)));
    ro.observe(el);
    setWidth(Math.max(200, el.clientWidth));
    return () => ro.disconnect();
  }, [table]);

  const colors = useMemo(() => data.series.map((_, i) => seriesColor(data, i, dark)), [data, dark]);
  const surface = dark ? '#292929' : '#ffffff';
  const w = width - M.left - M.right;
  const h = height - M.top - M.bottom;
  const isLine = data.mark === 'line' || data.mark === 'area';
  const withTime = useMemo(() => data.xKind === 'time' && data.categories.some((c) => !/(^\d{4}-\d{2}-\d{2}$)|( 00:00:00(\.0+)?( \+00:00)?$)/.test(c)), [data]);
  const catLabel = useCallback((c: string): string => (data.xKind === 'time' && !withTime ? c.slice(0, 10) : c), [data, withTime]);

  // ─── Scales ───────────────────────────────────────────────────────────────────────────
  const geo = useMemo(() => {
    if (data.mark === 'histogram') {
      const bins = data.bins ?? [];
      const lo = bins[0]?.from ?? 0;
      const hi = bins[bins.length - 1]?.to ?? 1;
      const yt = niceTicks(0, Math.max(1, ...bins.map((b) => b.n)), 5);
      return { kind: 'hist' as const, lo, hi, yt, xt: rangeTicks(lo, hi, Math.max(2, Math.floor(w / 90))) };
    }
    if (data.mark === 'point') {
      const pts = data.points ?? [];
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const pad = (a: number, b: number): [number, number] => (a === b ? [a - 1, b + 1] : [a - (b - a) * 0.04, b + (b - a) * 0.04]);
      const [x0, x1] = pts.length ? pad(Math.min(...xs), Math.max(...xs)) : [0, 1];
      const [y0, y1] = pts.length ? pad(Math.min(...ys), Math.max(...ys)) : [0, 1];
      return { kind: 'point' as const, x0, x1, y0, y1, xt: rangeTicks(x0, x1, Math.max(2, Math.floor(w / 90))), yt: rangeTicks(y0, y1, 5) };
    }
    // Categories: the extent of the values, stacked or not.
    let min = 0;
    let max = 0;
    data.categories.forEach((_, k) => {
      if (data.stacked) {
        let pos = 0;
        let neg = 0;
        data.values.forEach((v) => {
          const x = v[k] ?? 0;
          if (x >= 0) pos += x;
          else neg += x;
        });
        max = Math.max(max, pos);
        min = Math.min(min, neg);
      } else {
        data.values.forEach((v) => {
          const x = v[k];
          if (x !== null) {
            max = Math.max(max, x);
            min = Math.min(min, x);
          }
        });
      }
    });
    return { kind: 'cat' as const, yt: niceTicks(min, max, 5) };
  }, [data, w]);

  const yt = geo.yt;
  const yMin = geo.kind === 'point' ? geo.y0 : yt[0];
  const yMax = geo.kind === 'point' ? geo.y1 : yt[yt.length - 1];
  const yOf = useCallback((v: number) => M.top + h - ((v - yMin) / (yMax - yMin || 1)) * h, [h, yMin, yMax]);
  const n = data.categories.length;
  const band = n > 0 ? w / n : w;
  const cx = (k: number): number => M.left + band * (k + 0.5);

  const xKind = data.xKind;
  const xText = useCallback((v: number): string => (xKind === 'time' ? timeText(v, false) : compactNumber(v)), [xKind]);
  const valueRows = (k: number): Tip['rows'] =>
    data.series.map((s, i) => ({ name: s, value: fullNumber(data.values[i][k]), color: colors[i], line: isLine }));

  const hover = (k: number | null): void => {
    focusRef.current = k;
    setFocus(k);
  };

  const showCat = (k: number | null): void => {
    hover(k);
    if (k === null || k < 0 || k >= n) {
      setTip(null);
      return;
    }
    const total = data.stacked ? data.values.reduce((a, v) => a + (v[k] ?? 0), 0) : null;
    const rows = valueRows(k);
    setTip({
      left: cx(k),
      top: M.top + 4,
      title: `${catLabel(data.categories[k])}${total !== null && data.series.length > 1 ? ` · ${fullNumber(total)} in all` : ''}`,
      rows: data.series.length === 1 ? [{ name: data.yLabel, value: rows[0].value, color: colors[0], line: isLine }] : rows,
    });
  };

  const pointAt = (svg: SVGSVGElement, clientX: number, clientY: number): void => {
    const rect = svg.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (geo.kind === 'cat') {
      const k = x < M.left || x > M.left + w ? null : Math.floor((x - M.left) / band);
      // Still on the category shown: its tooltip is already the one to show.
      if (k !== null && k === focusRef.current) return;
      showCat(k);
    } else if (geo.kind === 'hist') {
      const bins = data.bins ?? [];
      const v = geo.lo + ((x - M.left) / w) * (geo.hi - geo.lo);
      const k = bins.findIndex((b) => v >= b.from && v < b.to);
      hover(k >= 0 ? k : null);
      setTip(k >= 0 ? { left: x, top: M.top + 4, title: `${xText(bins[k].from)} – ${xText(bins[k].to)}`, rows: [{ name: 'Rows', value: bins[k].n.toLocaleString('en-US'), color: colors[0] }] } : null);
    } else {
      const pts = data.points ?? [];
      let best = -1;
      let d = 18 * 18;
      pts.forEach((p, i) => {
        const px = M.left + ((p.x - geo.x0) / (geo.x1 - geo.x0)) * w;
        const py = yOf(p.y);
        const dd = (px - x) ** 2 + (py - y) ** 2;
        if (dd < d) {
          d = dd;
          best = i;
        }
      });
      if (best >= 0 && best === focusRef.current) return;
      hover(best >= 0 ? best : null);
      if (best < 0) setTip(null);
      else {
        const p = pts[best];
        setTip({
          left: M.left + ((p.x - geo.x0) / (geo.x1 - geo.x0)) * w,
          top: Math.max(M.top, yOf(p.y) - 60),
          title: data.series.length > 1 ? data.series[p.s] : data.yLabel,
          rows: [
            { name: data.xLabel, value: data.xKind === 'time' ? timeText(p.x, true) : fullNumber(p.x) },
            { name: data.yLabel, value: fullNumber(p.y), color: colors[p.s] },
          ],
        });
      }
    }
  };
  const pointAtRef = useRef(pointAt);
  useEffect(() => {
    pointAtRef.current = pointAt;
  });

  // The pointer is read once per frame, whatever the mouse sends.
  const onMove = (e: React.PointerEvent<SVGSVGElement>): void => {
    pointer.current = { svg: e.currentTarget, x: e.clientX, y: e.clientY };
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const p = pointer.current;
      if (p) pointAtRef.current(p.svg, p.x, p.y);
    });
  };

  const leave = (): void => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    pointer.current = null;
    setTip(null);
    hover(null);
  };

  const onKey = (e: ReactKeyboardEvent<SVGSVGElement>): void => {
    if (geo.kind !== 'cat' || n === 0) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = focus === null ? 0 : Math.min(n - 1, Math.max(0, focus + (e.key === 'ArrowRight' ? 1 : -1)));
      showCat(next);
    } else if (e.key === 'Escape') showCat(null);
  };

  const aria = `${title}. ${data.mark === 'histogram' ? 'Histogram' : data.mark === 'point' ? 'Scatter' : data.stacked ? 'Stacked bars' : data.mark === 'bar' ? 'Bars' : data.mark === 'area' ? 'Areas' : 'Lines'} of ${data.yLabel} by ${data.xLabel}${data.series.length > 1 ? `, ${data.series.length} series` : ''}. Arrow keys go through the values; Table view lists them all.`;

  // ─── Marks ────────────────────────────────────────────────────────────────────────────
  // Drawn once per data and size: hovering moves the tooltip and dims or lights a few marks, it
  // never builds them again (a scatter has up to 5,000).
  const drawn = useMemo((): Drawn | null => {
    if (table) return null;
    const slot = n > 0 ? w / n : w;
    const mid = (k: number): number => M.left + slot * (k + 0.5);
    if (geo.kind === 'cat') {
      const groups: ReactNode[][] = [];
      const series: NonNullable<Drawn['series']> = [];
      const zero = yOf(Math.max(yMin, Math.min(0, yMax)));
      if (data.mark === 'bar') {
        const inner = Math.max(1, slot - Math.min(slot * 0.3, 16));
        const grouped = !data.stacked && data.series.length > 1;
        const bw = grouped ? Math.max(1, (inner - 2 * (data.series.length - 1)) / data.series.length) : inner;
        data.categories.forEach((_, k) => {
          const x0 = M.left + slot * k + (slot - inner) / 2;
          let pos = 0;
          let neg = 0;
          // The last segment drawn on each side gets the rounded end.
          const lastPos = data.values.map((v, i) => ((v[k] ?? 0) > 0 ? i : -1)).filter((i) => i >= 0).pop();
          const lastNeg = data.values.map((v, i) => ((v[k] ?? 0) < 0 ? i : -1)).filter((i) => i >= 0).pop();
          const bars: ReactNode[] = [];
          data.values.forEach((vals, i) => {
            const v = vals[k];
            if (v === null || v === 0) return;
            let y0: number;
            let y1: number;
            let x = x0;
            let rounded = true;
            if (data.stacked) {
              const from = v > 0 ? pos : neg;
              const to = from + v;
              if (v > 0) pos = to;
              else neg = to;
              y0 = yOf(from);
              y1 = yOf(to);
              rounded = i === (v > 0 ? lastPos : lastNeg);
              // A 2 px gap of the surface between stacked segments.
              if (from !== 0) y0 += v > 0 ? -1 : 1;
              if (!rounded) y1 += v > 0 ? 1 : -1;
            } else {
              x = grouped ? x0 + i * (bw + 2) : x0;
              y0 = zero;
              y1 = yOf(v);
            }
            bars.push(<path key={`b${i}`} d={barPath(x, y0, y1, bw, rounded)} fill={colors[i]} />);
          });
          groups.push(bars);
        });
      } else {
        // Lines and areas: a point per category, at its middle.
        const cum = data.categories.map(() => 0);
        const tops: number[][] = data.values.map((vals) =>
          vals.map((v, k) => {
            if (!data.stacked) return v ?? NaN;
            cum[k] += v ?? 0;
            return cum[k];
          }),
        );
        data.values.forEach((_, i) => {
          const pts = tops[i].map((v, k) => [mid(k), Number.isNaN(v) ? NaN : yOf(v)] as [number, number]);
          const segs: string[] = [];
          let cur: string[] = [];
          pts.forEach(([x, y]) => {
            if (Number.isNaN(y)) {
              if (cur.length) segs.push(cur.join(' '));
              cur = [];
            } else cur.push(`${x.toFixed(1)},${y.toFixed(1)}`);
          });
          if (cur.length) segs.push(cur.join(' '));
          const shapes: ReactNode[] = [];
          if (data.mark === 'area') {
            const below = data.stacked && i > 0 ? tops[i - 1] : null;
            const valid = pts.map((p, k) => ({ p, k })).filter(({ p }) => !Number.isNaN(p[1]));
            if (valid.length > 1) {
              const top = valid.map(({ p }) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
              const bottom = valid
                .map(({ p, k }) => `${p[0].toFixed(1)},${(below ? yOf(below[k]) : zero).toFixed(1)}`)
                .reverse()
                .join(' ');
              shapes.push(<polygon key={`a${i}`} points={`${top} ${bottom}`} fill={colors[i]} fillOpacity={data.stacked ? 0.55 : 0.16} />);
            }
          }
          segs.forEach((s, j) => shapes.push(<polyline key={`l${i}-${j}`} points={s} fill="none" stroke={colors[i]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />));
          series.push({ shapes, pts });
        });
      }
      // x labels: as many as fit.
      const est = Math.min(110, Math.max(28, ...data.categories.slice(0, 50).map((c) => Math.min(catLabel(c).length, 16) * 6.4 + 10)));
      const every = Math.max(1, Math.ceil(est / slot));
      const xLabels = data.categories.map((c, k) => ({ x: mid(k), text: k % every === 0 ? catLabel(c) : '' })).filter((l) => l.text);
      return data.mark === 'bar' ? { groups, xLabels } : { series, xLabels };
    }
    if (geo.kind === 'hist') {
      const bins = data.bins ?? [];
      const xOf = (v: number): number => M.left + ((v - geo.lo) / (geo.hi - geo.lo || 1)) * w;
      const groups: ReactNode[][] = bins.map((b, k) => {
        if (b.n === 0) return [];
        const x0 = xOf(b.from) + 1;
        const x1 = xOf(b.to) - 1;
        return [<path key={`h${k}`} d={barPath(x0, yOf(0), yOf(b.n), Math.max(1, x1 - x0), true)} fill={colors[0]} />];
      });
      return { groups, xLabels: geo.xt.map((v) => ({ x: xOf(v), text: xText(v) })) };
    }
    const xOf = (v: number): number => M.left + ((v - geo.x0) / (geo.x1 - geo.x0 || 1)) * w;
    const points = data.points ?? [];
    const chunks: NonNullable<Drawn['chunks']> = [];
    for (let first = 0; first < points.length; first += POINT_CHUNK) chunks.push({ first, points: points.slice(first, first + POINT_CHUNK) });
    return { chunks, xLabels: geo.xt.map((v) => ({ x: xOf(v), text: xText(v) })) };
  }, [table, data, geo, w, n, yOf, yMin, yMax, colors, catLabel, xText]);

  if (table) return <ChartTable data={data} />;

  const yLabelText = (v: number): string => compactNumber(v);
  // The tooltip beside the pointer, on the side that has room.
  const tipLeft = tip ? (tip.left + 12 + 250 <= width ? tip.left + 12 : Math.max(0, tip.left - 12 - 250)) : 0;
  const xLabels = drawn?.xLabels ?? [];

  return (
    <div className={styles.root}>
      {data.series.length > 1 && (
        <ul className={styles.legend} aria-label="Legend">
          {data.series.map((s, i) => (
            <li key={i} className={styles.key}>
              <span className={mergeClasses(styles.swatch, isLine && styles.swatchLine)} style={{ backgroundColor: colors[i] }} />
              {s}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.plot} ref={box}>
        <svg
          className={styles.svg}
          width={width}
          height={height}
          role="img"
          aria-label={aria}
          tabIndex={compact ? -1 : 0}
          onPointerMove={onMove}
          onPointerLeave={leave}
          onKeyDown={onKey}
          onBlur={leave}
        >
          {yt.map((v) => (
            <g key={`y${v}`}>
              <line className={v === 0 && geo.kind !== 'point' ? styles.base : styles.grid} x1={M.left} x2={M.left + w} y1={yOf(v)} y2={yOf(v)} />
              <text className={styles.axis} x={M.left - 8} y={yOf(v) + 4} textAnchor="end">
                {yLabelText(v)}
              </text>
            </g>
          ))}
          {geo.kind === 'cat' && isLine && focus !== null && focus >= 0 && focus < n && <line className={styles.cross} x1={cx(focus)} x2={cx(focus)} y1={M.top} y2={M.top + h} />}
          {drawn?.groups?.map((group, k) => (
            <Dim key={k} dimmed={focus !== null && focus !== k}>
              {group}
            </Dim>
          ))}
          {drawn?.series?.map((s, i) => (
            <LineSeries key={i} shapes={s.shapes} pts={s.pts} color={colors[i]} surface={surface} focus={focus} />
          ))}
          {geo.kind === 'point' &&
            drawn?.chunks?.map((c) => (
              <PointChunk
                key={c.first}
                points={c.points}
                first={c.first}
                focus={focus !== null && focus >= c.first && focus < c.first + c.points.length ? focus : -1}
                x0={geo.x0}
                x1={geo.x1}
                w={w}
                yOf={yOf}
                colors={colors}
                surface={surface}
              />
            ))}
          {xLabels.map((l, i) => (
            <text key={`x${i}`} className={styles.axis} x={l.x} y={M.top + h + 17} textAnchor="middle">
              {l.text.length > 16 ? `${l.text.slice(0, 15)}…` : l.text}
            </text>
          ))}
        </svg>
        {tip && (
          <div className={styles.tip} role="status" style={{ left: `${tipLeft}px`, top: `${tip.top}px` }}>
            <span className={styles.tipTitle}>{tip.title}</span>
            {tip.rows.map((r, i) => (
              <span key={i} className={styles.tipRow}>
                {r.color && <span className={mergeClasses(styles.swatch, r.line && styles.swatchLine)} style={{ backgroundColor: r.color }} />}
                {r.name}
                <span className={styles.tipValue}>{r.value}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** The chart's numbers as a table (the Table view, and its relief for colours under 3:1). */
export function ChartTable({ data }: { data: ChartData }) {
  const styles = useStyles();
  const num = mergeClasses(styles.td, styles.num);
  if (data.bins) {
    return (
      <div className={styles.tableBox}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.th}>From</th>
              <th className={styles.th}>To</th>
              <th className={styles.th}>Rows</th>
            </tr>
          </thead>
          <tbody>
            {data.bins.map((b, i) => (
              <tr key={i}>
                <td className={num}>{data.xKind === 'time' ? timeText(b.from, true) : fullNumber(b.from)}</td>
                <td className={num}>{data.xKind === 'time' ? timeText(b.to, true) : fullNumber(b.to)}</td>
                <td className={num}>{b.n.toLocaleString('en-US')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (data.points) {
    return (
      <div className={styles.tableBox}>
        <table className={styles.table}>
          <thead>
            <tr>
              {data.series.length > 1 && <th className={styles.th}>Series</th>}
              <th className={styles.th}>{data.xLabel}</th>
              <th className={styles.th}>{data.yLabel}</th>
            </tr>
          </thead>
          <tbody>
            {data.points.slice(0, 1000).map((p, i) => (
              <tr key={i}>
                {data.series.length > 1 && <td className={styles.td}>{data.series[p.s]}</td>}
                <td className={num}>{data.xKind === 'time' ? timeText(p.x, true) : fullNumber(p.x)}</td>
                <td className={num}>{fullNumber(p.y)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div className={styles.tableBox}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th className={styles.th}>{data.xLabel}</th>
            {data.series.map((s, i) => (
              <th key={i} className={mergeClasses(styles.th, styles.num)}>
                {data.series.length > 1 ? s : data.yLabel}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.categories.map((c, k) => (
            <tr key={k}>
              <td className={styles.td} title={c}>
                {c}
              </td>
              {data.series.map((_, i) => (
                <td key={i} className={num}>
                  {fullNumber(data.values[i][k])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
