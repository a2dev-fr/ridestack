// Charts of the SQL explorer (decision 11A, lot 3): Ridestack draws them itself from a read and a
// spec in its own small grammar, the same for the window, for the hand that edits it and for an
// AI assistant (MCP `chart`), and the Statistics of a result (MCP `profile`, at the end). Pure
// (tests/sqlChart.test.mjs).
//
// A spec is JSON:
//   { "mark": "bar" | "line" | "area" | "point" | "histogram",
//     "x": "Day",                       the column along the axis
//     "y": "sum(Revenue)",              count(*), count(col), sum, avg, min, max (a bare column: sum;
//                                       for a point, the bare column, never aggregated)
//     "color": "Status",                one series per value (4 at most, the rest folded into Other)
//     "filter": "Status = 'Shipped' AND Total > 10",
//     "stack": true, "bins": 20, "top": 12, "title": "Orders per day" }
//
// The filter's grammar: conditions joined by AND, each `column op value`, op one of = != <> < <=
// > >= LIKE, or `column IN (v, …)`, `column NOT IN (…)`, `column IS [NOT] NULL`; a value is a
// 'quoted text' ('' for a quote) or a number; a column is a bare word, "quoted" or [bracketed].
//
// What goes to an assistant is built here too (minGroup): on a locked environment only groups of
// at least MIN_GROUP rows leave, the smaller ones merged into Other (decision 2A of lot 3), never a
// point of a scatter, histogram classes merged with their neighbours until they are big enough.
import type { SqlResultColumn, SqlValue } from './types';

export type ChartMark = 'bar' | 'line' | 'area' | 'point' | 'histogram';
export type ChartAggregate = 'count' | 'sum' | 'avg' | 'min' | 'max';
export const CHART_MARKS: readonly ChartMark[] = ['bar', 'line', 'area', 'point', 'histogram'];
export const CHART_AGGREGATES: readonly ChartAggregate[] = ['count', 'sum', 'avg', 'min', 'max'];

export interface SqlChartSpec {
  mark: ChartMark;
  x: string;
  y?: string;
  color?: string;
  filter?: string;
  stack?: boolean;
  bins?: number;
  top?: number;
  title?: string;
}

/** Rows a group needs before its numbers go to an assistant on a locked environment. */
export const MIN_GROUP = 5;
/** Series drawn: the categorical palette's first four slots; beyond, three and Other. */
export const MAX_SERIES = 4;
/** A scatter's series: the palette's first three slots pass every pair. */
export const MAX_POINT_SERIES = 3;
/** Categories of a bar chart on text before the rest folds into Other (unless `top` says). */
export const DEFAULT_TOP = 30;
const MAX_CATEGORIES = 500;
const MAX_POINTS = 5000;
export const OTHER = 'Other';

// ─── The grammar ────────────────────────────────────────────────────────────────────────────

export interface ChartMeasure {
  /** null: the column as it is (a scatter's y). */
  aggregate: ChartAggregate | null;
  /** null: count(*). */
  column: string | null;
}

export type FilterOp = '=' | '!=' | '<' | '<=' | '>' | '>=' | 'like' | 'in' | 'not in' | 'is null' | 'is not null';

export interface ChartCondition {
  column: string;
  op: FilterOp;
  values: (string | number)[];
}

/** A column named in the grammar: a bare word, "quoted" or [bracketed]. */
function unquoteName(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === '[' && t.endsWith(']')))) return t.slice(1, -1);
  return t;
}

/** "sum(Revenue)", "count(*)", "Revenue". */
export function parseMeasure(y: string | undefined, mark: ChartMark): ChartMeasure {
  if (mark === 'histogram') return { aggregate: 'count', column: null };
  const t = (y ?? '').trim();
  if (!t) {
    if (mark === 'point') throw new Error('A scatter needs a y column.');
    return { aggregate: 'count', column: null };
  }
  const m = /^([a-z]+)\s*\(\s*(.*?)\s*\)$/i.exec(t);
  if (!m) return mark === 'point' ? { aggregate: null, column: unquoteName(t) } : { aggregate: 'sum', column: unquoteName(t) };
  const fn = m[1].toLowerCase();
  if (!(CHART_AGGREGATES as readonly string[]).includes(fn)) throw new Error(`“${m[1]}” isn’t an aggregate: use count, sum, avg, min or max.`);
  if (mark === 'point') throw new Error('A scatter shows each row: its y is a column, not an aggregate.');
  const inner = m[2];
  if (inner === '*' || inner === '') {
    if (fn !== 'count') throw new Error(`${fn}(*) means nothing: name a column.`);
    return { aggregate: 'count', column: null };
  }
  return { aggregate: fn as ChartAggregate, column: unquoteName(inner) };
}

/** How a measure is written back. */
export function measureText(m: ChartMeasure): string {
  if (m.aggregate === null) return m.column ?? '';
  return `${m.aggregate}(${m.column ?? '*'})`;
}

type Token = { kind: 'name' | 'text' | 'number' | 'op' | 'punct' | 'word'; value: string };

const WORDS = new Set(['AND', 'IN', 'NOT', 'IS', 'NULL', 'LIKE']);

function tokens(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) {
      i++;
    } else if (c === "'") {
      let v = '';
      i++;
      for (;;) {
        if (i >= text.length) throw new Error('A text in the filter isn’t closed: end it with \'.');
        if (text[i] === "'") {
          if (text[i + 1] === "'") {
            v += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        v += text[i++];
      }
      out.push({ kind: 'text', value: v });
    } else if (c === '"' || c === '[') {
      const end = text.indexOf(c === '"' ? '"' : ']', i + 1);
      if (end < 0) throw new Error(`A column name in the filter isn’t closed: end it with ${c === '"' ? '"' : ']'}.`);
      out.push({ kind: 'name', value: text.slice(i + 1, end) });
      i = end + 1;
    } else if (/[-\d.]/.test(c) && /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.test(text.slice(i))) {
      const m = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(text.slice(i))!;
      out.push({ kind: 'number', value: m[0] });
      i += m[0].length;
    } else if ('<>=!'.includes(c)) {
      const two = text.slice(i, i + 2);
      const op = ['<=', '>=', '<>', '!='].includes(two) ? two : c;
      if (op === '!') throw new Error('“!” alone isn’t an operator: write != or <>.');
      out.push({ kind: 'op', value: op });
      i += op.length;
    } else if (c === '(' || c === ')' || c === ',') {
      out.push({ kind: 'punct', value: c });
      i++;
    } else if (/[\p{L}_#@$]/u.test(c)) {
      const m = /^[\p{L}\p{N}_#@$.]+/u.exec(text.slice(i))!;
      const up = m[0].toUpperCase();
      out.push(WORDS.has(up) ? { kind: 'word', value: up } : { kind: 'name', value: m[0] });
      i += m[0].length;
    } else {
      throw new Error(`The filter can’t read “${c}”.`);
    }
  }
  return out;
}

/** The filter's conditions (empty text: none). */
export function parseFilter(text: string | undefined): ChartCondition[] {
  if (!text || !text.trim()) return [];
  if (text.length > 2000) throw new Error('The filter is too long.');
  const t = tokens(text);
  let i = 0;
  const peek = (): Token | undefined => t[i];
  const take = (): Token => {
    const x = t[i++];
    if (!x) throw new Error('The filter ends too early.');
    return x;
  };
  const value = (): string | number => {
    const v = take();
    if (v.kind === 'text') return v.value;
    if (v.kind === 'number') return Number(v.value);
    throw new Error(`“${v.value}” isn’t a value: write a 'text' or a number.`);
  };
  const out: ChartCondition[] = [];
  for (;;) {
    const col = take();
    if (col.kind !== 'name') throw new Error(`A condition starts with a column, not “${col.value}”.`);
    const op = take();
    if (op.kind === 'op') {
      const o = op.value === '<>' ? '!=' : op.value;
      out.push({ column: col.value, op: o as FilterOp, values: [value()] });
    } else if (op.kind === 'word' && op.value === 'LIKE') {
      const v = value();
      if (typeof v !== 'string') throw new Error('LIKE takes a text.');
      out.push({ column: col.value, op: 'like', values: [v] });
    } else if (op.kind === 'word' && op.value === 'IS') {
      const n = take();
      if (n.kind === 'word' && n.value === 'NULL') out.push({ column: col.value, op: 'is null', values: [] });
      else if (n.kind === 'word' && n.value === 'NOT' && take().value === 'NULL') out.push({ column: col.value, op: 'is not null', values: [] });
      else throw new Error('Write IS NULL or IS NOT NULL.');
    } else if (op.kind === 'word' && (op.value === 'IN' || op.value === 'NOT')) {
      const not = op.value === 'NOT';
      if (not && take().value !== 'IN') throw new Error('NOT goes with IN: column NOT IN (…).');
      if (take().value !== '(') throw new Error('IN takes a list in parentheses.');
      const values: (string | number)[] = [value()];
      while (peek()?.value === ',') {
        take();
        values.push(value());
      }
      if (take().value !== ')') throw new Error('Close the list of IN with ).');
      out.push({ column: col.value, op: not ? 'not in' : 'in', values });
    } else {
      throw new Error(`After ${col.value}, the filter expects an operator (=, <, IN, IS NULL…), not “${op.value}”.`);
    }
    const next = peek();
    if (!next) break;
    if (next.kind === 'word' && next.value === 'AND') {
      take();
      continue;
    }
    throw new Error(next.value.toUpperCase() === 'OR' ? 'The filter joins conditions with AND only: write OR in the query.' : `The filter expects AND, not “${next.value}”.`);
  }
  return out;
}

const num = (v: unknown, name: string, min: number, max: number): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new Error(`${name} is a whole number from ${min} to ${max}.`);
  return v;
};

const str = (v: unknown, name: string, max: number): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw new Error(`${name} is a text.`);
  if (v.length > max) throw new Error(`${name} is too long.`);
  if ([...v].some((ch) => ch < ' ' || ch === '\u007f')) throw new Error(`${name} can’t hold control characters.`);
  return v.trim();
};

/** A spec checked: every field known, every expression readable. Throws a sentence for the user or the assistant. */
export function checkSpec(input: unknown): SqlChartSpec {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('A chart spec is an object: { "mark": "bar", "x": "…", "y": "count(*)" }.');
  const v = input as Record<string, unknown>;
  const known = ['mark', 'x', 'y', 'color', 'filter', 'stack', 'bins', 'top', 'title'];
  const unknown = Object.keys(v).filter((k) => !known.includes(k));
  if (unknown.length) throw new Error(`The spec has no “${unknown[0]}”: it takes ${known.join(', ')}.`);
  if (typeof v.mark !== 'string' || !(CHART_MARKS as readonly string[]).includes(v.mark)) throw new Error(`mark is one of ${CHART_MARKS.join(', ')}.`);
  const mark = v.mark as ChartMark;
  const x = str(v.x, 'x', 256);
  if (!x) throw new Error('x names the column along the axis.');
  if (v.stack !== undefined && typeof v.stack !== 'boolean') throw new Error('stack is true or false.');
  const spec: SqlChartSpec = {
    mark,
    x: unquoteName(x),
    ...(str(v.y, 'y', 300) ? { y: str(v.y, 'y', 300) } : {}),
    ...(str(v.color, 'color', 256) ? { color: unquoteName(str(v.color, 'color', 256)!) } : {}),
    ...(str(v.filter, 'filter', 2000) ? { filter: str(v.filter, 'filter', 2000) } : {}),
    ...(v.stack !== undefined ? { stack: v.stack as boolean } : {}),
    ...(num(v.bins, 'bins', 2, 100) ? { bins: num(v.bins, 'bins', 2, 100) } : {}),
    ...(num(v.top, 'top', 1, 200) ? { top: num(v.top, 'top', 1, 200) } : {}),
    ...(str(v.title, 'title', 200) ? { title: str(v.title, 'title', 200) } : {}),
  };
  parseMeasure(spec.y, mark);
  parseFilter(spec.filter);
  return spec;
}

/** The spec as the Spec view shows it, and as it is kept. */
export function specText(spec: SqlChartSpec): string {
  return JSON.stringify(spec, null, 2);
}

// ─── Values ─────────────────────────────────────────────────────────────────────────────────

export type ValueKind = 'number' | 'time' | 'text' | 'bool';

// tedious names nullable types with an N (IntN, DecimalN, DateTimeN…).
const NUMERIC_TYPE = /^(tinyint|smallint|int|integer|bigint|int2|int4|int8|decimal|numeric|money|smallmoney|float|float4|float8|real|double( precision)?|serial|bigserial)n?\b/i;
const TIME_TYPE = /^(date|datetime|datetime2|smalldatetime|datetimeoffset|timestamp|timestamptz|timestamp (with|without) time zone)n?\b/i;
const TEXT_TYPE = /^(n?char|n?varchar|n?text|bpchar|character( varying)?|citext|name|uuid|uniqueidentifier|xml|json|jsonb|sysname)\b/i;
const NUMBER_TEXT = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const TIME_TEXT = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?( ?([+-]\d{2}(:?\d{2})?|Z))?$/;

/** A value as a number, or null. */
export function toNumber(v: SqlValue): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string' && NUMBER_TEXT.test(v.trim())) return Number(v);
  return null;
}

/** A date's text as milliseconds (UTC, as the drivers write them), or null. */
export function toTime(v: SqlValue): number | null {
  if (typeof v !== 'string' || !TIME_TEXT.test(v.trim())) return null;
  let t = v.trim().replace(' ', 'T');
  // An offset after a time: +02:00, +0200, or PostgreSQL's +00 (a date alone ends with its day, not an offset).
  if (t.includes('T')) t = t.replace(/ ?([+-]\d{2}):?(\d{2})$/, '$1:$2').replace(/(T[\d:.]+[+-]\d{2})$/, '$1:00');
  // Milliseconds at most: PostgreSQL writes microseconds.
  t = t.replace(/(\.\d{3})\d+/, '$1');
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(t)) t += t.length === 10 ? 'T00:00:00Z' : 'Z';
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * What a column holds, from `count` values read by `at`: by its type when the engine says it,
 * else by its values, in one pass that stops as soon as no kind but text is left.
 */
function kindOf(column: SqlResultColumn | undefined, count: number, at: (i: number) => SqlValue): ValueKind {
  const type = column?.type?.trim() ?? '';
  if (/^(bitn?|bool|boolean)$/i.test(type)) return 'bool';
  if (NUMERIC_TYPE.test(type)) return 'number';
  if (TIME_TYPE.test(type)) return 'time';
  // A type Ridestack doesn't know (another engine's, a domain) goes by its values.
  const byValues = !TEXT_TYPE.test(type);
  let present = 0;
  let bool = true;
  let number = byValues;
  let time = byValues;
  for (let i = 0; i < count && (bool || number || time); i++) {
    const v = at(i);
    if (v === null) continue;
    present++;
    if (bool && typeof v !== 'boolean') bool = false;
    if (number && (typeof v === 'boolean' || toNumber(v) === null)) number = false;
    if (time && toTime(v) === null) time = false;
  }
  if (present === 0) return 'text';
  if (bool) return 'bool';
  if (number) return 'number';
  if (time) return 'time';
  return 'text';
}

/** What a column holds: by its type when the engine says it, else by its values. */
export function columnKind(column: SqlResultColumn | undefined, values: SqlValue[]): ValueKind {
  return kindOf(column, values.length, (i) => values[i]);
}

/** A value's text as the chart labels it. */
export function labelOf(v: SqlValue): string {
  if (v === null) return '(null)';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return String(v);
}

// ─── The filter, applied ────────────────────────────────────────────────────────────────────

function likeRegex(pattern: string): RegExp {
  const body = [...pattern].map((ch) => (ch === '%' ? '.*' : ch === '_' ? '.' : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('');
  return new RegExp(`^${body}$`, 'is');
}

function compare(a: SqlValue, b: string | number): number | null {
  const an = toNumber(a);
  if (typeof b === 'number') return an === null ? null : an - b;
  const at = toTime(a);
  const bt = toTime(b);
  if (at !== null && bt !== null) return at - bt;
  if (an !== null && NUMBER_TEXT.test(b)) return an - Number(b);
  if (a === null) return null;
  const s = labelOf(a);
  return s < b ? -1 : s > b ? 1 : 0;
}

function matches(v: SqlValue, c: ChartCondition): boolean {
  switch (c.op) {
    case 'is null':
      return v === null;
    case 'is not null':
      return v !== null;
    case 'like':
      return v !== null && likeRegex(String(c.values[0])).test(labelOf(v));
    case 'in':
      return v !== null && c.values.some((x) => compare(v, x) === 0);
    case 'not in':
      return v !== null && c.values.every((x) => compare(v, x) !== 0);
    default: {
      const d = compare(v, c.values[0]);
      if (d === null) return false;
      return c.op === '=' ? d === 0 : c.op === '!=' ? d !== 0 : c.op === '<' ? d < 0 : c.op === '<=' ? d <= 0 : c.op === '>' ? d > 0 : d >= 0;
    }
  }
}

/** A column's index by name: exact, then any case. */
export function columnIndex(columns: SqlResultColumn[], name: string): number {
  const exact = columns.findIndex((c) => c.name === name);
  if (exact >= 0) return exact;
  const lower = name.toLowerCase();
  return columns.findIndex((c) => c.name.toLowerCase() === lower);
}

function needColumn(columns: SqlResultColumn[], name: string, role: string): number {
  const i = columnIndex(columns, name);
  if (i < 0) {
    const names = columns.map((c) => c.name).filter(Boolean);
    throw new Error(`The result has no column “${name}” for ${role}${names.length ? `: it has ${names.slice(0, 12).join(', ')}${names.length > 12 ? '…' : ''}` : ''}.`);
  }
  return i;
}

/** The rows the filter keeps. */
export function filterRows(columns: SqlResultColumn[], rows: SqlValue[][], conditions: ChartCondition[]): SqlValue[][] {
  if (conditions.length === 0) return rows;
  const idx = conditions.map((c) => needColumn(columns, c.column, 'the filter'));
  return rows.filter((r) => conditions.every((c, k) => matches(r[idx[k]] ?? null, c)));
}

// ─── Numbers on axes ────────────────────────────────────────────────────────────────────────

/** Round ticks from 0 (or below) to past the top: 1, 2, 2.5 or 5 times a power of ten. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  let lo = Math.min(min, 0);
  let hi = Math.max(max, 0);
  if (lo === hi) hi = lo + 1;
  const raw = (hi - lo) / Math.max(1, count);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 1e6; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** Edges of a histogram: round bins spanning the values. */
export function binEdges(min: number, max: number, wanted: number): number[] {
  if (min === max) return [min, min + 1];
  const raw = (max - min) / wanted;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const lo = Math.floor(min / step) * step;
  const out: number[] = [];
  for (let v = lo; ; v += step) {
    out.push(Number(v.toPrecision(12)));
    if (v >= max) break;
    if (out.length > 200) break;
  }
  return out;
}

export interface ChartBin {
  from: number;
  to: number;
  n: number;
}

/** Bins counted from values; on a locked environment, bins smaller than minGroup merge with the next (the last with the previous). */
export function countBins(values: number[], wanted: number, minGroup = 0): ChartBin[] {
  if (values.length === 0) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const edges = binEdges(min, max, wanted);
  const bins: ChartBin[] = edges.slice(0, -1).map((from, i) => ({ from, to: edges[i + 1], n: 0 }));
  const width = edges[1] - edges[0];
  for (const v of values) {
    const k = Math.min(bins.length - 1, Math.max(0, Math.floor((v - edges[0]) / width)));
    bins[k].n += 1;
  }
  return minGroup > 0 ? mergeSmallBins(bins, minGroup) : bins;
}

export function mergeSmallBins(bins: ChartBin[], minGroup: number): ChartBin[] {
  const out: ChartBin[] = [];
  let open: ChartBin | null = null;
  for (const b of bins) {
    open = open ? { from: open.from, to: b.to, n: open.n + b.n } : { ...b };
    if (open.n >= minGroup || open.n === 0) {
      out.push(open);
      open = null;
    }
  }
  if (open) {
    // The last rows join the last class that has some (the empty ones between them too).
    while (out.length > 0 && out[out.length - 1].n === 0) out.pop();
    const last = out.pop();
    out.push(last ? { from: last.from, to: open.to, n: last.n + open.n } : open);
  }
  // Empty bins are kept between full ones (no rows, nothing told); a bin still too small is withheld.
  return out.map((b) => (b.n > 0 && b.n < minGroup ? { ...b, n: 0 } : b));
}

// ─── The chart ──────────────────────────────────────────────────────────────────────────────

interface Cell {
  /** Rows of the result. */
  n: number;
  /** The tables' rows behind them (the result's rows when the query doesn't aggregate). */
  base: number;
  count: number;
  sum: number;
  min: number;
  max: number;
}

const emptyCell = (): Cell => ({ n: 0, base: 0, count: 0, sum: 0, min: Infinity, max: -Infinity });

function addTo(cell: Cell, y: number | null, weight: number): void {
  cell.n += 1;
  cell.base += weight;
  if (y === null) return;
  cell.count += 1;
  cell.sum += y;
  if (y < cell.min) cell.min = y;
  if (y > cell.max) cell.max = y;
}

function merge(into: Cell, c: Cell): void {
  into.n += c.n;
  into.base += c.base;
  into.count += c.count;
  into.sum += c.sum;
  into.min = Math.min(into.min, c.min);
  into.max = Math.max(into.max, c.max);
}

function valueOf(cell: Cell | undefined, m: ChartMeasure): number | null {
  if (!cell || cell.n === 0) return null;
  if (m.aggregate === 'count') return m.column === null ? cell.n : cell.count;
  if (cell.count === 0) return null;
  if (m.aggregate === 'sum') return cell.sum;
  if (m.aggregate === 'avg') return cell.sum / cell.count;
  if (m.aggregate === 'min') return cell.min;
  return cell.max;
}

export interface ChartPoint {
  x: number;
  y: number;
  /** Its series' index. */
  s: number;
}

export interface ChartData {
  mark: ChartMark;
  /** What the x axis holds: categories in order, or numbers and times for points and histograms. */
  xKind: ValueKind;
  xLabel: string;
  yLabel: string;
  /** Series names (one with the y label when there is no color), Other last when folded. */
  series: string[];
  /** The x values of bars, lines and areas, as labels, in order. */
  categories: string[];
  /** values[series][category]: the aggregate, or null where there is no row. */
  values: (number | null)[][];
  /** The tables' rows behind each value. */
  counts: number[][];
  points?: ChartPoint[];
  bins?: ChartBin[];
  stacked: boolean;
  /** Rows of the result, and those the filter kept. */
  sourceRows: number;
  rows: number;
  notes: string[];
  /** Groups held back on a locked environment, and their rows. */
  withheld?: { groups: number; rows: number };
}

export interface BuildOptions {
  /** On a locked environment: groups under this many rows aren't sent (merged into Other, or withheld). */
  minGroup?: number;
  /**
   * The tables' rows behind each row of the result (its COUNT(*) when the query aggregates,
   * shared/sqlClassify.ts rowsBehind); absent, each row counts one. minGroup counts these.
   */
  weights?: number[];
}

/** Each row's weight, kept with the row itself (the filter keeps some rows, not their places). */
function weigher(allRows: SqlValue[][], weights: number[] | undefined): (r: SqlValue[]) => number {
  if (!weights) return () => 1;
  const map = new Map<SqlValue[], number>();
  allRows.forEach((r, i) => map.set(r, Math.max(0, weights[i] ?? 0)));
  return (r) => map.get(r) ?? 0;
}

/** The chart a spec makes of a result. Throws a sentence when the spec doesn't fit it. */
export function buildChart(specIn: SqlChartSpec, columns: SqlResultColumn[], allRows: SqlValue[][], opts: BuildOptions = {}): ChartData {
  const spec = checkSpec(specIn);
  const minGroup = opts.minGroup ?? 0;
  const weightOf = weigher(allRows, opts.weights);
  const measure = parseMeasure(spec.y, spec.mark);
  const rows = filterRows(columns, allRows, parseFilter(spec.filter));
  const xi = needColumn(columns, spec.x, 'x');
  const yi = measure.column === null ? -1 : needColumn(columns, measure.column, 'y');
  const ci = spec.color ? needColumn(columns, spec.color, 'color') : -1;
  const xKind = columnKind(columns[xi], rows.map((r) => r[xi]));
  const notes: string[] = [];
  const base = {
    mark: spec.mark,
    xKind,
    xLabel: columns[xi].name || spec.x,
    sourceRows: allRows.length,
    rows: rows.length,
    stacked: false,
    notes,
  };
  if (spec.filter && rows.length < allRows.length) notes.push(`The filter keeps ${rows.length.toLocaleString('en-US')} of ${allRows.length.toLocaleString('en-US')} rows.`);
  if (yi >= 0 && measure.aggregate !== 'count' && measure.aggregate !== null) {
    const yKind = columnKind(columns[yi], rows.map((r) => r[yi]));
    if (yKind !== 'number' && yKind !== 'bool') throw new Error(`${measure.aggregate}(${columns[yi].name}) needs numbers, and ${columns[yi].name} holds ${yKind === 'time' ? 'dates' : 'text'}: count it, or pick a number.`);
  }

  if (spec.mark === 'histogram') {
    if (xKind !== 'number' && xKind !== 'time') throw new Error(`A histogram needs numbers or dates along x, and ${base.xLabel} holds text: use bars with count(*).`);
    // Locked, over an aggregating query: a group's value tells about its rows only if they are enough.
    const kept = minGroup > 0 && opts.weights ? rows.filter((r) => weightOf(r) >= minGroup) : rows;
    if (kept.length < rows.length) notes.push(`${(rows.length - kept.length).toLocaleString('en-US')} groups of fewer than ${minGroup} rows are left out.`);
    const values = kept.map((r) => (xKind === 'time' ? toTime(r[xi]) : toNumber(r[xi]))).filter((v): v is number => v !== null);
    if (ci >= 0) notes.push('A histogram has one series: color is left out.');
    const bins = countBins(values, spec.bins ?? Math.min(30, Math.max(6, Math.ceil(Math.log2(Math.max(values.length, 1)) + 1))), minGroup);
    if (minGroup > 0) notes.push(`Classes under ${minGroup} rows are merged with their neighbours.`);
    return { ...base, yLabel: 'Rows', series: ['Rows'], categories: [], values: [], counts: [], bins };
  }

  // Series: by the color column's values, largest first past the palette's slots.
  const seriesOf = (r: SqlValue[]): string => (ci >= 0 ? labelOf(r[ci]) : '');
  const seriesTotals = new Map<string, number>();
  const seriesBase = new Map<string, number>();
  // Past the palette's slots, the series kept are the largest: by their values' size (a sum, a
  // count of rows already counted by the query), else by their rows.
  const seriesWeight = new Map<string, number>();
  for (const r of rows) {
    const s = seriesOf(r);
    seriesTotals.set(s, (seriesTotals.get(s) ?? 0) + 1);
    seriesBase.set(s, (seriesBase.get(s) ?? 0) + weightOf(r));
    const y = yi >= 0 ? toNumber(r[yi]) : 1;
    seriesWeight.set(s, (seriesWeight.get(s) ?? 0) + Math.abs(y ?? 0));
  }
  let seriesNames = [...seriesTotals.keys()];
  if (minGroup > 0) {
    const small = seriesNames.filter((s) => (seriesBase.get(s) ?? 0) < minGroup);
    if (small.length && ci >= 0) seriesNames = [...seriesNames.filter((s) => !small.includes(s)), OTHER];
  }
  const cap = spec.mark === 'point' ? MAX_POINT_SERIES : MAX_SERIES;
  const folded = new Set<string>();
  if (seriesNames.length > cap) {
    const byTotal = [...seriesNames].filter((s) => s !== OTHER).sort((a, b) => (seriesWeight.get(b) ?? 0) - (seriesWeight.get(a) ?? 0));
    const kept = new Set(byTotal.slice(0, cap - 1));
    for (const s of seriesNames) if (!kept.has(s)) folded.add(s);
    seriesNames = [...seriesNames.filter((s) => kept.has(s)), OTHER];
    notes.push(`${folded.size} of ${spec.color ?? 'the'} values are folded into Other: a chart tells ${cap} colours apart at most.`);
  }
  const seriesIndex = (r: SqlValue[]): number => {
    const s = seriesOf(r);
    const i = seriesNames.indexOf(s);
    return i >= 0 ? i : seriesNames.indexOf(OTHER);
  };
  const yLabel = measure.aggregate === null ? columns[yi].name : measureText({ aggregate: measure.aggregate, column: measure.column === null ? null : columns[yi].name });
  const series = ci >= 0 ? seriesNames : [yLabel];

  if (spec.mark === 'point') {
    if (minGroup > 0) throw new Error('A scatter shows every row, and this connection is locked for AI assistants: only aggregates may leave Ridestack. Use bars, lines or a histogram.');
    const yKind = columnKind(columns[yi], rows.map((r) => r[yi]));
    if (xKind !== 'number' && xKind !== 'time') throw new Error(`A scatter needs numbers or dates along x, and ${base.xLabel} holds text: use bars.`);
    if (yKind !== 'number') throw new Error(`A scatter needs numbers along y, and ${columns[yi].name} doesn’t hold them.`);
    const points: ChartPoint[] = [];
    for (const r of rows) {
      const x = xKind === 'time' ? toTime(r[xi]) : toNumber(r[xi]);
      const y = toNumber(r[yi]);
      if (x === null || y === null) continue;
      points.push({ x, y, s: ci >= 0 ? seriesIndex(r) : 0 });
      if (points.length >= MAX_POINTS) {
        notes.push(`The first ${MAX_POINTS.toLocaleString('en-US')} points are drawn.`);
        break;
      }
    }
    return { ...base, yLabel, series, categories: [], values: [], counts: [], points };
  }

  // Bars, lines, areas: one cell per (series, x).
  const cells = new Map<string, Cell[]>();
  const order: string[] = [];
  const sortKey = new Map<string, number>();
  for (const r of rows) {
    const label = labelOf(r[xi]);
    let row = cells.get(label);
    if (!row) {
      row = series.map(emptyCell);
      cells.set(label, row);
      order.push(label);
      const k = xKind === 'time' ? toTime(r[xi]) : xKind === 'number' ? toNumber(r[xi]) : null;
      if (k !== null) sortKey.set(label, k);
    }
    addTo(row[ci >= 0 ? seriesIndex(r) : 0], yi >= 0 ? toNumber(r[yi]) : null, weightOf(r));
  }
  let categories = order;
  if (xKind === 'time' || xKind === 'number') {
    categories = [...order].sort((a, b) => (sortKey.get(a) ?? Infinity) - (sortKey.get(b) ?? Infinity));
  }
  const total = (label: string): number => cells.get(label)!.reduce((n, c) => n + c.n, 0);
  // Text categories past `top` fold into Other, the largest kept.
  const top = spec.top ?? (xKind === 'text' || xKind === 'bool' ? DEFAULT_TOP : MAX_CATEGORIES);
  if (categories.length > top) {
    const keep = new Set([...categories].sort((a, b) => total(b) - total(a)).slice(0, top));
    const rest = categories.filter((c) => !keep.has(c));
    const other = series.map(emptyCell);
    for (const c of rest) cells.get(c)!.forEach((cell, s) => merge(other[s], cell));
    categories = categories.filter((c) => keep.has(c));
    if (xKind === 'text' || xKind === 'bool') categories.sort((a, b) => total(b) - total(a));
    cells.set(OTHER, other);
    categories.push(OTHER);
    notes.push(`${rest.length.toLocaleString('en-US')} ${base.xLabel} values past the first ${top} are folded into Other.`);
  }

  // Locked: groups too small for an assistant merge into Other; what stays too small is withheld.
  let withheld: ChartData['withheld'];
  if (minGroup > 0) {
    const other = cells.get(OTHER) ?? series.map(emptyCell);
    let moved = 0;
    for (const c of categories) {
      if (c === OTHER) continue;
      const row = cells.get(c)!;
      row.forEach((cell, s) => {
        if (cell.n > 0 && cell.base < minGroup) {
          merge(other[s], cell);
          row[s] = emptyCell();
          moved += 1;
        }
      });
    }
    categories = categories.filter((c) => c === OTHER || cells.get(c)!.some((cell) => cell.n > 0));
    let groups = 0;
    let lost = 0;
    other.forEach((cell, s) => {
      if (cell.n > 0 && cell.base < minGroup) {
        groups += 1;
        lost += cell.base;
        other[s] = emptyCell();
      }
    });
    if (other.some((cell) => cell.n > 0)) {
      cells.set(OTHER, other);
      if (!categories.includes(OTHER)) categories.push(OTHER);
    } else {
      categories = categories.filter((c) => c !== OTHER);
    }
    if (moved > 0) notes.push(`Groups under ${minGroup} rows are merged into Other: this connection is locked, only aggregates leave Ridestack.`);
    if (groups > 0) withheld = { groups, rows: lost };
  }
  if (categories.length > MAX_CATEGORIES) {
    notes.push(`The first ${MAX_CATEGORIES} ${base.xLabel} values are drawn.`);
    categories = categories.slice(0, MAX_CATEGORIES);
  }
  const values = series.map((_, s) => categories.map((c) => valueOf(cells.get(c)?.[s], measure)));
  const counts = series.map((_, s) => categories.map((c) => cells.get(c)?.[s].base ?? 0));
  const stackable = measure.aggregate === 'count' || measure.aggregate === 'sum';
  const stacked = series.length > 1 && (spec.mark === 'bar' || spec.mark === 'area') && (spec.stack ?? stackable) && stackable;
  if (spec.stack && !stackable) notes.push(`${measure.aggregate} values don’t add up: drawn side by side.`);
  return { ...base, yLabel, series, categories, values, counts, stacked, notes, ...(withheld ? { withheld } : {}) };
}

/**
 * Whether a spec still fits a result: every check buildChart makes before it builds (the spec,
 * the columns it names, the kinds its marks and aggregates need), without building the chart.
 */
export function chartFits(specIn: SqlChartSpec, columns: SqlResultColumn[], allRows: SqlValue[][]): boolean {
  try {
    const spec = checkSpec(specIn);
    const measure = parseMeasure(spec.y, spec.mark);
    const rows = filterRows(columns, allRows, parseFilter(spec.filter));
    const xi = needColumn(columns, spec.x, 'x');
    const yi = measure.column === null ? -1 : needColumn(columns, measure.column, 'y');
    if (spec.color) needColumn(columns, spec.color, 'color');
    const kindAt = (i: number): ValueKind => kindOf(columns[i], rows.length, (k) => rows[k][i]);
    if (yi >= 0 && measure.aggregate !== 'count' && measure.aggregate !== null) {
      const yKind = kindAt(yi);
      if (yKind !== 'number' && yKind !== 'bool') return false;
    }
    if (spec.mark === 'histogram' || spec.mark === 'point') {
      const xKind = kindAt(xi);
      if (xKind !== 'number' && xKind !== 'time') return false;
      if (spec.mark === 'point' && kindAt(yi) !== 'number') return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** A first chart from a result's shape: a text or date column and a number (or a count). */
export function suggestSpec(columns: SqlResultColumn[], rows: SqlValue[][]): SqlChartSpec | null {
  if (rows.length === 0 || columns.length === 0) return null;
  const head = rows.slice(0, 500);
  const kinds = columns.map((c, i) => kindOf(c, head.length, (k) => head[k][i]));
  const t = kinds.indexOf('time');
  const text = kinds.findIndex((k, i) => k === 'text' && new Set(head.map((r) => r[i])).size <= 60);
  const n = kinds.findIndex((k, i) => k === 'number' && i !== t && !/(^|_)id$|Id$/.test(columns[i].name));
  // Times nearly all different (timestamps, not days): their distribution says more than a line.
  if (t >= 0 && new Set(head.map((r) => r[t])).size > 60) return { mark: 'histogram', x: columns[t].name };
  const x = t >= 0 ? t : text >= 0 ? text : -1;
  if (x >= 0) {
    const y = n >= 0 && n !== x ? `sum(${columns[n].name})` : 'count(*)';
    return { mark: t >= 0 ? 'line' : 'bar', x: columns[x].name, y };
  }
  if (n >= 0) return { mark: 'histogram', x: columns[n].name };
  return null;
}

/** What an assistant gets of a chart: its aggregates, never a row (points only where it may read rows). */
export function chartForAssistant(d: ChartData): Record<string, unknown> {
  const round = (v: number | null): number | null => (v === null ? null : Number(v.toPrecision(10)));
  return {
    mark: d.mark,
    x: d.xLabel,
    y: d.yLabel,
    series: d.series,
    rows: d.rows,
    ...(d.bins ? { bins: d.bins } : {}),
    ...(d.points ? { points: d.points.slice(0, 1000).map((p) => ({ x: p.x, y: p.y, ...(d.series.length > 1 ? { series: d.series[p.s] } : {}) })), ...(d.points.length > 1000 ? { pointsShown: 1000 } : {}) } : {}),
    ...(d.categories.length
      ? {
          groups: d.categories.map((c, k) => ({
            x: c,
            ...(d.series.length === 1 ? { value: round(d.values[0][k]), rows: d.counts[0][k] } : { values: Object.fromEntries(d.series.map((s, i) => [s, round(d.values[i][k])])) }),
          })),
        }
      : {}),
    ...(d.withheld ? { withheld: d.withheld } : {}),
    ...(d.notes.length ? { notes: d.notes } : {}),
  };
}

// ─── Statistics (the console's Statistics tab, MCP profile) ──────────────────────────────────
//
// The Statistics of a result (decision 11A, lot 3): for each column, how many rows, empty values
// and distinct ones; for numbers the median, the mean, the quartiles and the distribution; for
// dates the first and the last and the distribution; for text the values seen most. The same
// for the console's Statistics tab and for an AI assistant (MCP `profile`), which on a locked
// environment never gets a value seen fewer than MIN_GROUP times (decision 2A of lot 3).
// Pure (tests/sqlChart.test.mjs).

export interface ColumnProfile {
  name: string;
  type?: string;
  kind: ValueKind;
  rows: number;
  nulls: number;
  distinct: number;
  /** Numbers: min, max, mean, median, quartiles. Dates: min and max (ms), median. */
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  p25?: number;
  p75?: number;
  /** The distribution of numbers and dates. */
  bins?: ChartBin[];
  /** The values seen most, with how often (text, and numbers with few values). */
  top?: { value: string; n: number }[];
  /** Values held back on a locked environment: seen fewer than MIN_GROUP times. */
  topWithheld?: number;
  /** Text: shortest and longest, in characters. */
  length?: { min: number; max: number };
  /** Locked: min and max are the fifth lowest and highest values, not the ends. */
  bounded?: boolean;
  /** Locked: too few values to say anything of them. */
  held?: boolean;
}

export interface ProfileOptions {
  /** On a locked environment: values seen fewer times aren't named. */
  minGroup?: number;
  /** Values seen most, listed (5 by default). */
  top?: number;
  /** Classes of a distribution (12 by default). */
  bins?: number;
  /** The tables' rows behind each row of the result (an aggregating query's COUNT(*)); absent, one each. */
  weights?: number[];
}

/** The value at a fraction of sorted numbers, between neighbours. */
export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** A text's length in characters (code points), as `[...text].length` counts, without spreading it. */
export function codePointCount(text: string): number {
  let n = text.length;
  for (let i = 0; i < text.length - 1; i++) {
    const high = text.charCodeAt(i);
    if (high < 0xd800 || high > 0xdbff) continue;
    const low = text.charCodeAt(i + 1);
    if (low >= 0xdc00 && low <= 0xdfff) {
      n--;
      i++;
    }
  }
  return n;
}

/** The order the values seen most are listed in: most often first, then by their text. */
const rankOrder = (a: [string, number], b: [string, number]): number => b[1] - a[1] || (a[0] < b[0] ? -1 : 1);

/** The `limit` values seen most, in rank order, without ranking all of them. */
function mostSeen(counts: Map<string, number>, limit: number): [string, number][] {
  const best: [string, number][] = [];
  counts.forEach((n, key) => {
    const entry: [string, number] = [key, n];
    if (best.length === limit && rankOrder(entry, best[limit - 1]) >= 0) return;
    let at = best.length;
    while (at > 0 && rankOrder(entry, best[at - 1]) < 0) at--;
    best.splice(at, 0, entry);
    if (best.length > limit) best.pop();
  });
  return best;
}

/** The Statistics of one column of a result (`ci` is its place in the rows). */
export function profileColumn(column: SqlResultColumn, ci: number, rows: SqlValue[][], opts: ProfileOptions = {}): ColumnProfile {
  const minGroup = opts.minGroup ?? 0;
  const topN = opts.top ?? 5;
  const binCount = opts.bins ?? 12;
  const weights = opts.weights;
  const weightOf = (i: number): number => (weights ? Math.max(0, weights[i] ?? 0) : 1);
  const kind = kindOf(column, rows.length, (i) => rows[i][ci] ?? null);
  const ranged = kind === 'number' || kind === 'time';
  // Locked, over an aggregating query: a group's value counts only when enough rows stand behind it.
  const needsRows = minGroup > 0 && !!weights;
  // How often each value is seen, in the tables' rows behind the result's.
  const counts = new Map<string, number>();
  const nums: number[] = [];
  let nulls = 0;
  let shortest = Infinity;
  let longest = 0;
  for (let i = 0; i < rows.length; i++) {
    const v = rows[i][ci] ?? null;
    if (v === null) {
      nulls++;
      continue;
    }
    const key = labelOf(v);
    const weight = weightOf(i);
    counts.set(key, (counts.get(key) ?? 0) + weight);
    if (ranged) {
      if (needsRows && weight < minGroup) continue;
      const n = kind === 'time' ? toTime(v) : toNumber(v);
      if (n !== null) nums.push(n);
    } else if (kind === 'text') {
      const n = codePointCount(key);
      if (n < shortest) shortest = n;
      if (n > longest) longest = n;
    }
  }
  const p: ColumnProfile = {
    name: column.name,
    ...(column.type ? { type: column.type } : {}),
    kind,
    rows: rows.length,
    nulls,
    distinct: counts.size,
  };
  const listTop = (): void => {
    const floor = Math.max(minGroup, 1);
    if (Number.isInteger(topN) && topN > 0 && topN <= 100) {
      const top = mostSeen(counts, topN);
      const shown = top.filter(([, n]) => n >= floor);
      p.top = shown.map(([value, n]) => ({ value, n }));
      const withheld = top.length - shown.length;
      if (minGroup > 0 && withheld > 0) p.topWithheld = withheld;
      return;
    }
    const ranked = [...counts.entries()].sort(rankOrder);
    const shown = ranked.filter(([, n]) => n >= floor);
    p.top = shown.slice(0, topN).map(([value, n]) => ({ value, n }));
    const withheld = Math.min(ranked.length, topN) - Math.min(shown.length, topN);
    if (minGroup > 0 && withheld > 0) p.topWithheld = withheld;
  };
  if (ranged) {
    nums.sort((a, b) => a - b);
    if (minGroup > 0 && nums.length < minGroup) {
      // Locked, and too few values: any number of them would tell about a row.
      p.held = true;
    } else if (nums.length > 0) {
      // Locked: the ends are each one row's value; the fifth from each end stands for them.
      // With fewer than twice as many values, the fifth from each end would cross: neither is told.
      if (minGroup === 0 || nums.length >= 2 * minGroup) {
        p.min = nums[minGroup > 0 ? minGroup - 1 : 0];
        p.max = nums[minGroup > 0 ? nums.length - minGroup : nums.length - 1];
      }
      if (minGroup > 0) p.bounded = true;
      p.median = quantile(nums, 0.5);
      p.p25 = quantile(nums, 0.25);
      p.p75 = quantile(nums, 0.75);
      if (kind === 'number') p.mean = nums.reduce((a, b) => a + b, 0) / nums.length;
      p.bins = countBins(nums, binCount, minGroup);
    }
    // A number column with few values (a status code, a rating) also says which are seen most.
    if (kind === 'number' && counts.size <= 20) listTop();
  } else {
    listTop();
    if (kind === 'text' && rows.length - nulls > 0) p.length = { min: shortest, max: longest };
  }
  return p;
}

export function profileColumns(columns: SqlResultColumn[], rows: SqlValue[][], opts: ProfileOptions = {}): ColumnProfile[] {
  return columns.map((column, ci) => profileColumn(column, ci, rows, opts));
}

/** How a profile's number reads: dates as dates, numbers rounded. */
export function profileNumber(p: Pick<ColumnProfile, 'kind'>, v: number | undefined): string {
  if (v === undefined || Number.isNaN(v)) return '—';
  if (p.kind === 'time') {
    const iso = new Date(v).toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' ');
  }
  const abs = Math.abs(v);
  return v.toLocaleString('en-US', { maximumFractionDigits: abs >= 1000 ? 0 : abs >= 1 ? 2 : 4 });
}

/** What an assistant gets of a profile: the same, dates as text. */
export function profileForAssistant(list: ColumnProfile[]): Record<string, unknown>[] {
  return list.map((p) => {
    const t = (v: number | undefined): number | string | undefined => (v === undefined ? undefined : p.kind === 'time' ? profileNumber(p, v) : Number(v.toPrecision(10)));
    return {
      column: p.name,
      ...(p.type ? { type: p.type } : {}),
      kind: p.kind,
      rows: p.rows,
      nulls: p.nulls,
      distinct: p.distinct,
      ...(p.min !== undefined ? (p.bounded ? { fifthLowest: t(p.min), fifthHighest: t(p.max) } : { min: t(p.min), max: t(p.max) }) : {}),
      ...(p.median !== undefined ? { median: t(p.median), p25: t(p.p25), p75: t(p.p75) } : {}),
      ...(p.held ? { withheld: `fewer than ${MIN_GROUP} values: none is told` } : {}),
      ...(p.mean !== undefined ? { mean: t(p.mean) } : {}),
      ...(p.bins ? { distribution: p.bins.map((b) => ({ from: t(b.from), to: t(b.to), rows: b.n })) } : {}),
      ...(p.top ? { mostSeen: p.top } : {}),
      ...(p.topWithheld ? { mostSeenWithheld: p.topWithheld } : {}),
      ...(p.length ? { length: p.length } : {}),
    };
  });
}
