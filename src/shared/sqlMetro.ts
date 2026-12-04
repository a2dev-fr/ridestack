// The schema's metro map (lot 6, decision 8A): tables are stations, each foreign key a track,
// the tracks grouped into numbered lines; a table on several lines is an interchange, a track
// whose key columns no index leads with is "under works". The layout is computed here, on a grid:
// each line laid along a row where it can, the tracks drawn straight or at 45° (never another
// angle), the stations then moved one cell at a time while that crosses fewer tracks; components
// packed on shelves. Then the trip finder: the shortest chain of foreign keys between two tables
// (fewest joins, then fewest changes of line), its departures board and the JOIN it writes.
// Pure: no imports but types (tests/sqlMetro.test.mjs reads it directly). Holds up to the
// Model's 300 tables.
import type { SqlEngine, SqlModel, SqlModelChange, SqlModelTable } from './types';

/** The grid's cell, in pixels: a column is wider than a row, so a diagonal crosses one row. */
export const COL_W = 150;
export const ROW_H = 100;
/** Room around the drawing (the labels sit above or below their station). */
export const MARGIN_X = 90;
export const MARGIN_Y = 70;
/** Shelves of components are at most this many columns wide. */
const SHELF_COLS = 10;

export interface MetroStation {
  /** "schema.name". */
  id: string;
  schema: string;
  name: string;
  rows?: number;
  col: number;
  row: number;
  x: number;
  y: number;
  /** The lines through it, by number. */
  lines: number[];
  interchange: boolean;
  /** Its alias in the JOIN ("c", "ol"). */
  alias: string;
  /** Nothing stands right above it: the label goes there, else below. */
  labelAbove: boolean;
}

export interface MetroTrack {
  /** Its index in `tracks`. */
  id: number;
  /** The table holding the key, and the table it references. */
  child: string;
  parent: string;
  name: string;
  columns: string[];
  refColumns: string[];
  line: number;
  /** An index (or the primary key) leads with the key's columns. */
  indexed: boolean;
  index?: string;
  /** From the child's station to the parent's: horizontal, vertical or 45° segments. */
  points: [number, number][];
}

export interface MetroLine {
  n: number;
  name: string;
  /** Its stations in order along it. */
  stations: string[];
  tracks: number[];
}

export interface MetroMap {
  engine: SqlEngine;
  stations: MetroStation[];
  tracks: MetroTrack[];
  lines: MetroLine[];
  /** Tables with no foreign key either way: off the network. */
  loose: string[];
  /** Keys of a table to itself ("schema.table.key"): not drawn. */
  selfKeys: string[];
  width: number;
  height: number;
  /** Tracks crossing each other (and running through a station), as laid out. */
  crossings: number;
}

// ─── Building the network ────────────────────────────────────────────────────────────────

const idOf = (schema: string, name: string): string => `${schema}.${name}`;

/** "OrderLines" → "Order line", "order_lines" → "Order line": a line's name from its main station. */
export function lineName(table: string): string {
  const words = table
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\s]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (words.length === 0) return 'Line';
  const last = words[words.length - 1];
  // A plural's last word made singular, simply: lines → line, categories → category, addresses → address.
  words[words.length - 1] = /ies$/i.test(last) ? last.replace(/ies$/i, 'y') : /(ss|us)$/i.test(last) ? last : /(sses|xes|ches|shes)$/i.test(last) ? last.slice(0, -2) : /s$/i.test(last) && last.length > 3 ? last.slice(0, -1) : last;
  const text = words.join(' ').toLowerCase();
  const named = `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  return /(^| )line$/.test(text) ? named : `${named} line`;
}

const RESERVED_ALIASES = new Set(['as', 'at', 'by', 'do', 'go', 'if', 'in', 'is', 'of', 'on', 'or', 'to', 'all', 'and', 'any', 'asc', 'end', 'for', 'key', 'not', 'set', 'top', 'use', 'add', 'row']);

/** Short aliases, one per table, distinct: the initials of its name's words. */
export function aliasesOf(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((n) => {
    const words = n
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean);
    let base = words.map((w) => w[0]).join('').toLowerCase() || 't';
    if (!/^[a-z]/.test(base)) base = `t${base}`;
    if (RESERVED_ALIASES.has(base)) base = `${base}1`;
    let a = base;
    for (let i = 2; used.has(a); i++) a = `${base}${i}`;
    used.add(a);
    return a;
  });
}

/** The index (or primary key) that leads with these columns, if any. */
export function indexFor(engine: SqlEngine, table: SqlModelTable, columns: string[]): string | null {
  const eq = (a: string, b: string): boolean => (engine === 'sqlserver' ? a.toLowerCase() === b.toLowerCase() : a === b);
  const leads = (list: string[]): boolean => columns.length > 0 && columns.every((c, i) => list[i] !== undefined && eq(list[i], c));
  if (table.primaryKey && leads(table.primaryKey.columns)) return table.primaryKey.name || 'the primary key';
  return table.indexes.find((ix) => leads(ix.columns))?.name ?? null;
}

interface Edge {
  child: number;
  parent: number;
  table: SqlModelTable;
  key: SqlModelTable['foreignKeys'][number];
}

/** Lines: the tracks cut into paths, each track on one line, the longest first. */
function cutLines(count: number, edges: Edge[]): { stations: number[]; edges: number[] }[] {
  const incident: number[][] = Array.from({ length: count }, () => []);
  edges.forEach((e, i) => {
    incident[e.child].push(i);
    incident[e.parent].push(i);
  });
  const degree = incident.map((l) => l.length);
  const used = new Array<boolean>(edges.length).fill(false);
  const left = (s: number): number => incident[s].filter((i) => !used[i]).length;
  const other = (i: number, s: number): number => (edges[i].child === s ? edges[i].parent : edges[i].child);
  // A line never passes a station twice: a station with more tracks is an interchange.
  const walk = (from: number, seen: Set<number>): { stations: number[]; edges: number[] } => {
    const stations = [from];
    const path: number[] = [];
    let at = from;
    seen.add(from);
    for (;;) {
      const next = incident[at].filter((i) => !used[i] && !seen.has(other(i, at))).sort((a, b) => left(other(b, at)) - left(other(a, at)) || degree[other(b, at)] - degree[other(a, at)] || other(a, at) - other(b, at))[0];
      if (next === undefined) break;
      used[next] = true;
      path.push(next);
      at = other(next, at);
      seen.add(at);
      stations.push(at);
    }
    return { stations, edges: path };
  };
  const lines: { stations: number[]; edges: number[] }[] = [];
  for (;;) {
    const open = [...degree.keys()].filter((s) => left(s) > 0);
    if (open.length === 0) break;
    const odd = open.filter((s) => left(s) % 2 === 1);
    const pool = odd.length > 0 ? odd : open;
    const start = pool.sort((a, b) => degree[b] - degree[a] || a - b)[0];
    const seen = new Set<number>();
    const fwd = walk(start, seen);
    // Then backwards from where it started, if tracks are left there.
    const back = walk(start, seen);
    lines.push({ stations: [...back.stations.reverse(), ...fwd.stations.slice(1)], edges: [...back.edges.reverse(), ...fwd.edges] });
  }
  return lines.sort((a, b) => b.edges.length - a.edges.length);
}

// ─── Geometry ────────────────────────────────────────────────────────────────────────────

type Pt = [number, number];

/** From a to b with straight and 45° segments: the diagonal first (variant 0) or last (variant 1). */
export function octilinear(a: Pt, b: Pt, variant: 0 | 1): Pt[] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy)) return [a, b];
  const d = Math.min(Math.abs(dx), Math.abs(dy));
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const bend: Pt = variant === 0 ? [a[0] + sx * d, a[1] + sy * d] : [b[0] - sx * d, b[1] - sy * d];
  return [a, bend, b];
}

const orient = (a: Pt, b: Pt, c: Pt): number => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const onSegment = (a: Pt, b: Pt, p: Pt): boolean =>
  Math.min(a[0], b[0]) - 0.5 <= p[0] && p[0] <= Math.max(a[0], b[0]) + 0.5 && Math.min(a[1], b[1]) - 0.5 <= p[1] && p[1] <= Math.max(a[1], b[1]) + 0.5;
const samePt = (a: Pt, b: Pt): boolean => Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5;

/** Two segments cross (or run over each other), touching ends aside. */
export function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const shared = samePt(a, c) || samePt(a, d) || samePt(b, c) || samePt(b, d);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 === 0 && o2 === 0) {
    // Collinear: an overlap longer than a point.
    const len = (p: Pt, q: Pt): number => Math.hypot(q[0] - p[0], q[1] - p[1]);
    const t = (p: Pt): number => ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (len(a, b) || 1);
    const lo = Math.max(0, Math.min(t(c), t(d)));
    const hi = Math.min(len(a, b), Math.max(t(c), t(d)));
    return hi - lo > 1;
  }
  if (shared) return false;
  if (o1 !== o2 && o3 !== o4) return true;
  return false;
}

/** A point lies on a segment (not at its ends). */
function passesThrough(a: Pt, b: Pt, p: Pt): boolean {
  if (samePt(a, p) || samePt(b, p)) return false;
  return orient(a, b, p) === 0 && onSegment(a, b, p);
}

const segmentsOf = (points: Pt[]): [Pt, Pt][] => points.slice(1).map((p, i) => [points[i], p]);

/** Every segment is horizontal, vertical or at 45°. */
export function octilinearPath(points: [number, number][]): boolean {
  return segmentsOf(points).every(([a, b]) => {
    const dx = Math.abs(b[0] - a[0]);
    const dy = Math.abs(b[1] - a[1]);
    return dx < 0.01 || dy < 0.01 || Math.abs(dx - dy) < 0.01;
  });
}

/** How many pairs of tracks cross (and tracks run through a station not theirs). */
export function countCrossings(map: Pick<MetroMap, 'tracks' | 'stations'>): number {
  let n = 0;
  const segs = map.tracks.map((t) => segmentsOf(t.points));
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      if (segs[i].some(([a, b]) => segs[j].some(([c, d]) => segmentsCross(a, b, c, d)))) n++;
    }
  }
  for (const [i, t] of map.tracks.entries()) {
    for (const s of map.stations) {
      if (s.id === t.child || s.id === t.parent) continue;
      if (segs[i].some(([a, b]) => passesThrough(a, b, [s.x, s.y]))) n++;
    }
  }
  return n;
}

// ─── Layout ──────────────────────────────────────────────────────────────────────────────

interface Cell {
  col: number;
  row: number;
}

const cellKey = (c: number, r: number): string => `${c},${r}`;

/** Lays out one connected component on its own grid (columns and rows from 0). */
function layoutComponent(members: number[], lines: { stations: number[]; edges: number[] }[], edges: Edge[]): Map<number, Cell> {
  const at = new Map<number, Cell>();
  const taken = new Set<string>();
  const put = (s: number, col: number, row: number): void => {
    at.set(s, { col, row });
    taken.add(cellKey(col, row));
  };
  const free = (col: number, row: number): boolean => !taken.has(cellKey(col, row));
  let bottom = 0;
  const pending = [...lines];
  while (pending.length > 0) {
    // The line sharing the most stations already placed goes next (the first: the longest).
    pending.sort((a, b) => b.stations.filter((s) => at.has(s)).length - a.stations.filter((s) => at.has(s)).length || b.edges.length - a.edges.length);
    const line = pending.shift()!;
    const s = line.stations;
    if (!s.some((x) => at.has(x))) {
      const row = at.size === 0 ? 0 : bottom + 1;
      let col = 0;
      for (const x of s) {
        if (at.has(x)) continue;
        while (!free(col, row)) col++;
        put(x, col, row);
        col++;
      }
      bottom = Math.max(bottom, row);
      continue;
    }
    // Runs of stations not placed yet, between those placed (or at an end).
    let i = 0;
    while (i < s.length) {
      if (at.has(s[i])) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < s.length && !at.has(s[j + 1])) j++;
      const run = s.slice(i, j + 1).filter((x, k, all) => all.indexOf(x) === k && !at.has(x));
      const left = i > 0 ? at.get(s[i - 1]) : undefined;
      const right = j + 1 < s.length ? at.get(s[j + 1]) : undefined;
      const placed = placeRun(run.length, left, right, free);
      run.forEach((x, k) => {
        const c = placed[k];
        put(x, c.col, c.row);
        bottom = Math.max(bottom, c.row);
      });
      i = j + 1;
    }
  }
  // A station on no line can't happen; members not reached (none) land below.
  for (const m of members) if (!at.has(m)) put(m, 0, ++bottom);
  void edges;
  return at;
}

/** Cells for a run of `n` stations next to an anchor (or between two), on the nearest free row. */
function placeRun(n: number, left: Cell | undefined, right: Cell | undefined, free: (c: number, r: number) => boolean): Cell[] {
  const anchor = left ?? right!;
  const rows = [0, 1, -1, 2, -2, 3, -3, 4, 5, 6, 7, 8].map((d) => anchor.row + d);
  const tryCells = (cells: Cell[]): boolean => cells.every((c) => free(c.col, c.row)) && new Set(cells.map((c) => cellKey(c.col, c.row))).size === cells.length;
  if (left && right) {
    const span = right.col - left.col;
    const dir = span >= 0 ? 1 : -1;
    for (const row of [left.row, right.row, ...rows]) {
      // Spread between the two when there is room, else in a row from the left one.
      const cells: Cell[] =
        Math.abs(span) > n
          ? Array.from({ length: n }, (_, k) => ({ col: left.col + Math.round(((k + 1) * span) / (n + 1)), row }))
          : Array.from({ length: n }, (_, k) => ({ col: left.col + dir * (k + 1), row }));
      if (tryCells(cells)) return cells;
    }
  } else {
    const away = left ? 1 : -1;
    for (const row of rows) {
      for (const dir of [away, -away]) {
        // Placed away from the anchor; from the right anchor they come before it, in order.
        const cells = Array.from({ length: n }, (_, k) => ({ col: anchor.col + dir * (left ? k + 1 : n - k), row }));
        if (tryCells(cells)) return cells;
      }
    }
  }
  // Nothing near: a fresh row far below.
  let row = anchor.row + 9;
  for (;;) {
    const cells = Array.from({ length: n }, (_, k) => ({ col: anchor.col + k, row }));
    if (tryCells(cells)) return cells;
    row++;
  }
}

/** Builds the map of a schema: the network, its lines and its layout. */
export function buildMetro(model: SqlModel, opts: { improve?: boolean } = {}): MetroMap {
  const engine = model.engine;
  const tables = [...model.tables].sort((a, b) => idOf(a.schema, a.name).localeCompare(idOf(b.schema, b.name)));
  const exact = new Map<string, number>();
  const folded = new Map<string, number>();
  tables.forEach((t, i) => {
    exact.set(idOf(t.schema, t.name), i);
    folded.set(idOf(t.schema, t.name).toLowerCase(), i);
  });
  const find = (schema: string, name: string): number | undefined => exact.get(idOf(schema, name)) ?? folded.get(idOf(schema, name).toLowerCase());
  const edges: Edge[] = [];
  const selfKeys: string[] = [];
  for (const [i, t] of tables.entries()) {
    for (const key of t.foreignKeys) {
      const p = find(key.refSchema, key.refTable);
      if (p === undefined) continue;
      if (p === i) selfKeys.push(`${idOf(t.schema, t.name)}.${key.name}`);
      else edges.push({ child: i, parent: p, table: t, key });
    }
  }
  const linked = new Set(edges.flatMap((e) => [e.child, e.parent]));
  const loose = tables.filter((_, i) => !linked.has(i)).map((t) => idOf(t.schema, t.name));

  // Components (stations linked by tracks), the largest first.
  const parentOf = tables.map((_, i) => i);
  const root = (i: number): number => (parentOf[i] === i ? i : (parentOf[i] = root(parentOf[i])));
  for (const e of edges) parentOf[root(e.child)] = root(e.parent);
  const groups = new Map<number, number[]>();
  for (const i of linked) {
    const r = root(i);
    groups.set(r, [...(groups.get(r) ?? []), i]);
  }
  const components = [...groups.values()].map((m) => m.sort((a, b) => a - b)).sort((a, b) => b.length - a.length || a[0] - b[0]);

  const lineParts = cutLines(tables.length, edges);
  const lineOfEdge = new Array<number>(edges.length).fill(0);
  lineParts.forEach((l, n) => l.edges.forEach((e) => (lineOfEdge[e] = n + 1)));

  // Each component on its own grid, then packed on shelves.
  const cells = new Map<number, Cell>();
  let shelfRow = 0;
  let shelfCol = 0;
  let shelfHeight = 0;
  for (const members of components) {
    const set = new Set(members);
    const own = lineParts.filter((l) => set.has(l.stations[0]));
    const local = layoutComponent(members, own, edges);
    const cols = [...local.values()].map((c) => c.col);
    const rows = [...local.values()].map((c) => c.row);
    const minC = Math.min(...cols);
    const minR = Math.min(...rows);
    const w = Math.max(...cols) - minC + 1;
    const h = Math.max(...rows) - minR + 1;
    if (shelfCol > 0 && shelfCol + w > SHELF_COLS) {
      shelfRow += shelfHeight + 1;
      shelfCol = 0;
      shelfHeight = 0;
    }
    for (const [s, c] of local) cells.set(s, { col: c.col - minC + shelfCol, row: c.row - minR + shelfRow });
    shelfCol += w + 1;
    shelfHeight = Math.max(shelfHeight, h);
  }

  const px = (c: Cell): Pt => [MARGIN_X + c.col * COL_W, MARGIN_Y + c.row * ROW_H];
  const variants = new Array<0 | 1>(edges.length).fill(0);
  // Tracks between the same two stations side by side.
  const pairIndex = edges.map((e, i) => {
    const same = edges.map((x, j) => ({ x, j })).filter(({ x }) => (x.child === e.child && x.parent === e.parent) || (x.child === e.parent && x.parent === e.child));
    return { k: same.findIndex((s) => s.j === i), n: same.length };
  });
  const route = (i: number): Pt[] => {
    const e = edges[i];
    const a = px(cells.get(e.child)!);
    const b = px(cells.get(e.parent)!);
    const pts = octilinear(a, b, variants[i]);
    const { k, n } = pairIndex[i];
    if (n <= 1) return pts;
    const off = (k - (n - 1) / 2) * 8;
    const horizontal = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
    return pts.map(([x, y]): Pt => (horizontal ? [x, y + off] : [x + off, y]));
  };
  let routes = edges.map((_, i) => route(i));

  // Moves that cross fewer tracks (two passes, then each track's other bend).
  const byStation: number[][] = tables.map(() => []);
  edges.forEach((e, i) => {
    byStation[e.child].push(i);
    byStation[e.parent].push(i);
  });
  const segsOf = routes.map((r) => segmentsOf(r));
  // Each track's box: only tracks whose boxes meet can cross (most are far apart).
  const boxOfRoute = (r: Pt[]): [number, number, number, number] => [Math.min(...r.map((q) => q[0])) - 1, Math.min(...r.map((q) => q[1])) - 1, Math.max(...r.map((q) => q[0])) + 1, Math.max(...r.map((q) => q[1])) + 1];
  const boxes = routes.map(boxOfRoute);
  const meet = (a: number[], b: number[]): boolean => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
  const inside = (b: number[], q: Pt): boolean => b[0] <= q[0] && q[0] <= b[2] && b[1] <= q[1] && q[1] <= b[3];
  const costOf = (list: number[]): number => {
    let cost = 0;
    const mine = new Set(list);
    for (const i of list) {
      const si = segsOf[i];
      for (let j = 0; j < edges.length; j++) {
        if ((mine.has(j) && j <= i) || !meet(boxes[i], boxes[j])) continue;
        if (si.some(([a, b]) => segsOf[j].some(([c, d]) => segmentsCross(a, b, c, d)))) cost += 10;
      }
      for (const [s, c] of cells) {
        if (s === edges[i].child || s === edges[i].parent) continue;
        const p = px(c);
        if (inside(boxes[i], p) && si.some(([a, b]) => passesThrough(a, b, p))) cost += 30;
      }
      cost += si.length - 1;
      cost += Math.hypot(routes[i][routes[i].length - 1][0] - routes[i][0][0], routes[i][routes[i].length - 1][1] - routes[i][0][1]) / COL_W;
    }
    return cost;
  };
  const reroute = (list: number[]): void => {
    for (const i of list) {
      routes[i] = route(i);
      segsOf[i] = segmentsOf(routes[i]);
      boxes[i] = boxOfRoute(routes[i]);
    }
  };
  // Other tracks running through a station's point.
  const hitsAt = (s: number): number => {
    const p = px(cells.get(s)!);
    let cost = 0;
    for (let j = 0; j < edges.length; j++) {
      if (edges[j].child === s || edges[j].parent === s) continue;
      if (inside(boxes[j], p) && segsOf[j].some(([a, b]) => passesThrough(a, b, p))) cost += 30;
    }
    return cost;
  };
  const edgesAt = (list: number[]): number[] => [...new Set(list.flatMap((s) => byStation[s]))];
  // Each track's bend where it crosses less.
  const fit = (list: number[]): void => {
    for (const i of list) {
      variants[i] = 0;
      reroute([i]);
      const zero = costOf([i]);
      variants[i] = 1;
      reroute([i]);
      if (costOf([i]) >= zero) {
        variants[i] = 0;
        reroute([i]);
      }
    }
  };
  const localCost = (moved: number[]): number => costOf(edgesAt(moved)) + moved.reduce((n, s) => n + hitsAt(s), 0);
  const improve = opts.improve !== false && edges.length <= 800;
  if (improve) {
    fit(edges.map((_, i) => i));
    const byCell = new Map([...cells].map(([s, c]) => [cellKey(c.col, c.row), s]));
    const radius = cells.size <= 80 ? 2 : 1;
    const steps: [number, number][] = [];
    for (let dc = -radius; dc <= radius; dc++) for (let dr = -radius; dr <= radius; dr++) if (dc || dr) steps.push([dc, dr]);
    // A large map gets one pass: it stays within a second, drawn in the window.
    const passes = cells.size <= 80 ? 4 : cells.size <= 150 ? 2 : 1;
    for (let pass = 0; pass < passes; pass++) {
      let moved = false;
      for (const s of [...cells.keys()].sort((a, b) => a - b)) {
        if (byStation[s].length === 0) continue;
        const from = cells.get(s)!;
        let best = localCost([s]);
        let bestStep: { to: Cell; other?: number } | null = null;
        for (const [dc, dr] of steps) {
          const to = { col: from.col + dc, row: from.row + dr };
          if (to.col < 0 || to.row < 0) continue;
          // A free cell, or a swap with the station there.
          const other = byCell.get(cellKey(to.col, to.row));
          const group = other === undefined ? [s] : [s, other];
          const before = other === undefined ? best : localCost(group);
          cells.set(s, to);
          if (other !== undefined) cells.set(other, from);
          fit(edgesAt(group));
          const after = localCost(group);
          if (after < before - 0.5 && (other !== undefined || after < best - 0.5)) {
            best = other === undefined ? after : best - (before - after);
            bestStep = { to, ...(other !== undefined ? { other } : {}) };
          }
          cells.set(s, from);
          if (other !== undefined) cells.set(other, to);
          fit(edgesAt(group));
        }
        if (bestStep) {
          const { to, other } = bestStep;
          cells.set(s, to);
          byCell.delete(cellKey(from.col, from.row));
          byCell.set(cellKey(to.col, to.row), s);
          if (other !== undefined) {
            cells.set(other, from);
            byCell.set(cellKey(from.col, from.row), other);
          }
          fit(edgesAt(other !== undefined ? [s, other] : [s]));
          moved = true;
        }
      }
      if (!moved) break;
    }
  }
  routes = edges.map((_, i) => route(i));

  // The lines through each station, its alias, its label's side.
  const linesAt = tables.map(() => new Set<number>());
  edges.forEach((e, i) => {
    linesAt[e.child].add(lineOfEdge[i]);
    linesAt[e.parent].add(lineOfEdge[i]);
  });
  const placedIds = [...cells.keys()].sort((a, b) => a - b);
  const aliases = aliasesOf(placedIds.map((i) => tables[i].name));
  const occupied = new Set([...cells.values()].map((c) => cellKey(c.col, c.row)));
  const stations: MetroStation[] = placedIds.map((i, k) => {
    const t = tables[i];
    const c = cells.get(i)!;
    const [x, y] = px(c);
    const lines = [...linesAt[i]].sort((a, b) => a - b);
    return {
      id: idOf(t.schema, t.name),
      schema: t.schema,
      name: t.name,
      ...(t.rows !== undefined ? { rows: t.rows } : {}),
      col: c.col,
      row: c.row,
      x,
      y,
      lines,
      interchange: lines.length > 1,
      alias: aliases[k],
      labelAbove: !occupied.has(cellKey(c.col, c.row - 1)),
    };
  });
  const tracks: MetroTrack[] = edges.map((e, i) => {
    const index = indexFor(engine, e.table, e.key.columns);
    return {
      id: i,
      child: idOf(tables[e.child].schema, tables[e.child].name),
      parent: idOf(tables[e.parent].schema, tables[e.parent].name),
      name: e.key.name,
      columns: e.key.columns,
      refColumns: e.key.refColumns,
      line: lineOfEdge[i],
      indexed: index !== null,
      ...(index ? { index } : {}),
      points: routes[i],
    };
  });
  // A line is named after its busiest station not naming another line already.
  const names = new Set<string>();
  const lines: MetroLine[] = lineParts.map((l, n) => {
    const ranked = [...new Set(l.stations)].sort((a, b) => byStation[b].length - byStation[a].length || a - b);
    let name = '';
    for (const s of ranked) {
      const candidate = lineName(tables[s].name);
      if (!names.has(candidate)) {
        name = candidate;
        break;
      }
    }
    if (!name) name = `Line ${n + 1}`;
    names.add(name);
    return { n: n + 1, name, stations: l.stations.map((s) => idOf(tables[s].schema, tables[s].name)), tracks: l.edges };
  });
  const maxCol = Math.max(0, ...stations.map((s) => s.col));
  const maxRow = Math.max(0, ...stations.map((s) => s.row));
  const map: MetroMap = {
    engine,
    stations,
    tracks,
    lines,
    loose,
    selfKeys,
    width: MARGIN_X * 2 + maxCol * COL_W,
    height: MARGIN_Y * 2 + maxRow * ROW_H,
    crossings: 0,
  };
  map.crossings = countCrossings(map);
  return map;
}

// ─── Trips ───────────────────────────────────────────────────────────────────────────────

export interface MetroTrip {
  /** The stations, from where it leaves to where it arrives. */
  stations: string[];
  /** The tracks taken, one per join. */
  tracks: number[];
  /** Where the line changes: the index in `stations` of each interchange (Change here). */
  changes: number[];
}

/**
 * The shortest trip between two stations: the fewest tracks (joins), then the fewest changes of
 * line, then the first tracks in order. Null when no chain of foreign keys links them.
 */
export function findTrip(map: Pick<MetroMap, 'tracks'>, from: string, to: string): MetroTrip | null {
  if (!from || !to || from === to) return null;
  const nodes = [...new Set(map.tracks.flatMap((t) => [t.child, t.parent]))];
  if (!nodes.includes(from) || !nodes.includes(to)) return null;
  // Dijkstra on (station, line arrived on): a join costs 1000, a change 1.
  type State = { station: string; line: number };
  const key = (s: State): string => `${s.station}\u0000${s.line}`;
  const dist = new Map<string, number>();
  const prev = new Map<string, { state: State; track: number } | null>();
  const start: State = { station: from, line: 0 };
  dist.set(key(start), 0);
  prev.set(key(start), null);
  const open: State[] = [start];
  let goal: State | null = null;
  while (open.length > 0) {
    open.sort((a, b) => dist.get(key(a))! - dist.get(key(b))! || a.station.localeCompare(b.station) || a.line - b.line);
    const cur = open.shift()!;
    const d = dist.get(key(cur))!;
    if (cur.station === to) {
      goal = cur;
      break;
    }
    for (const t of map.tracks) {
      if (t.child !== cur.station && t.parent !== cur.station) continue;
      const next: State = { station: t.child === cur.station ? t.parent : t.child, line: t.line };
      const cost = d + 1000 + (cur.line !== 0 && cur.line !== t.line ? 1 : 0);
      const k = key(next);
      if (dist.has(k) && dist.get(k)! <= cost) continue;
      dist.set(k, cost);
      prev.set(k, { state: cur, track: t.id });
      if (!open.some((o) => key(o) === k)) open.push(next);
    }
  }
  if (!goal) return null;
  const stations: string[] = [goal.station];
  const tracks: number[] = [];
  let at = prev.get(key(goal));
  while (at) {
    tracks.unshift(at.track);
    stations.unshift(at.state.station);
    at = prev.get(key(at.state));
  }
  const lineOf = (i: number): number => map.tracks.find((t) => t.id === i)!.line;
  const changes = tracks.flatMap((t, k) => (k > 0 && lineOf(tracks[k - 1]) !== lineOf(t) ? [k] : []));
  return { stations, tracks, changes };
}

/** A name in SQL: [brackets] on SQL Server, "quotes" on PostgreSQL where it isn't plain lower case. */
function quote(engine: SqlEngine, name: string): string {
  if (engine === 'sqlserver') return `[${name.replace(/]/g, ']]')}]`;
  return /^[a-z_][a-z0-9_$]*$/.test(name) && !PG_RESERVED.has(name) ? name : `"${name.replace(/"/g, '""')}"`;
}
const PG_RESERVED = new Set(['user', 'order', 'group', 'table', 'select', 'from', 'where', 'default', 'check', 'primary', 'references', 'column', 'constraint', 'index', 'limit', 'offset', 'end', 'desc', 'asc']);

/** One leg of a trip, as the departures board lists it. */
export interface MetroLeg {
  line: number;
  from: string;
  to: string;
  /** "o.CustomerId = c.CustomerId". */
  on: string;
  track: MetroTrack;
}

/** The trip's aliases, by station: the initials of each table, distinct within the trip. */
export function tripAliases(map: Pick<MetroMap, 'stations'>, trip: MetroTrip): Map<string, string> {
  const names = trip.stations.map((id) => map.stations.find((s) => s.id === id)?.name ?? id);
  const list = aliasesOf(names);
  return new Map(trip.stations.map((id, k) => [id, list[k]]));
}

export function tripLegs(map: Pick<MetroMap, 'tracks' | 'stations'>, trip: MetroTrip): MetroLeg[] {
  const aliases = tripAliases(map, trip);
  const alias = (id: string): string => aliases.get(id) ?? 't';
  return trip.tracks.map((id, k) => {
    const t = map.tracks.find((x) => x.id === id)!;
    const on = t.columns.map((c, i) => `${alias(t.child)}.${c} = ${alias(t.parent)}.${t.refColumns[i] ?? c}`).join(' AND ');
    return { line: t.line, from: trip.stations[k], to: trip.stations[k + 1], on, track: t };
  });
}

/** The trip's query: each table joined on its foreign key, the first rows only (TOP / LIMIT 100). */
export function tripSql(map: Pick<MetroMap, 'tracks' | 'stations' | 'engine'>, trip: MetroTrip, limit = 100): string {
  const engine = map.engine;
  const aliases = tripAliases(map, trip);
  const st = (id: string): MetroStation => ({ ...map.stations.find((s) => s.id === id)!, alias: aliases.get(id) ?? 't' });
  const name = (s: MetroStation): string => `${quote(engine, s.schema)}.${quote(engine, s.name)}`;
  const first = st(trip.stations[0]);
  const cols = trip.stations.map((id) => `${st(id).alias}.*`).join(', ');
  const lines = [engine === 'sqlserver' ? `SELECT TOP (${limit}) ${cols}` : `SELECT ${cols}`, `FROM ${name(first)} AS ${first.alias}`];
  trip.tracks.forEach((id, k) => {
    const t = map.tracks.find((x) => x.id === id)!;
    const next = st(trip.stations[k + 1]);
    const on = t.columns.map((c, i) => `${st(t.child).alias}.${quote(engine, c)} = ${st(t.parent).alias}.${quote(engine, t.refColumns[i] ?? c)}`).join(' AND ');
    lines.push(`JOIN ${name(next)} AS ${next.alias} ON ${on}`);
  });
  if (engine === 'postgres') lines.push(`LIMIT ${limit}`);
  return `${lines.join('\n')};`;
}

/** "2 joins · 1 change · 1 track without an index". */
export function tripSummary(map: Pick<MetroMap, 'tracks'>, trip: MetroTrip): string {
  const joins = trip.tracks.length;
  const works = trip.tracks.filter((id) => !map.tracks.find((t) => t.id === id)?.indexed).length;
  const changes = trip.changes.length;
  return [
    `${joins} join${joins === 1 ? '' : 's'}`,
    changes ? `${changes} change${changes === 1 ? '' : 's'}` : 'no change',
    works ? `${works} track${works === 1 ? '' : 's'} without an index` : 'every track has its index',
  ].join(' · ');
}

// ─── Works: an index for a key ──────────────────────────────────────────────────────────

/** The index a track under works lacks, as a change of the Model's ticket (its DDL by planMigration). */
export function indexSuggestion(map: Pick<MetroMap, 'engine' | 'tracks'>, trackId: number): SqlModelChange | null {
  const t = map.tracks.find((x) => x.id === trackId);
  if (!t || t.indexed) return null;
  const [schema, ...rest] = t.child.split('.');
  const table = rest.join('.');
  const base = map.engine === 'sqlserver' ? `IX_${table}_${t.columns.join('_')}` : `${table}_${t.columns.join('_')}_idx`;
  const name = (map.engine === 'postgres' ? base.toLowerCase() : base).replace(/[^A-Za-z0-9_]/g, '_').slice(0, map.engine === 'postgres' ? 63 : 128);
  return { kind: 'addIndex', schema, table, index: { name, columns: [...t.columns], unique: false } };
}
