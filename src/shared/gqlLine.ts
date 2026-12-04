// The Map view's line plan (design canvas « Ridestack — Module GraphQL », decision 3A revised, lot
// ④): the query drawn as a line diagram. The root, then one stop per object
// field in the order of the answer; at each stop the objects it brings at worst and, for a list,
// what it multiplies ("3 per order"); under it, the scalars read there. The object fields a stop
// doesn't read are grey dotted stubs at their own place: a click adds the field and lights the
// stop where it already stands. Left to right (each branch along its row, a branch's first child
// on its parent's row), or top to bottom in a narrow place or on a phone. A Relay connection is
// one stop, its node's type, its edges and node stepped over. Pure over graphql-js and the
// ticket's rows (tests import it directly).
import { getNamedType, isInterfaceType, isListType, isNonNullType, isObjectType, type GraphQLField, type GraphQLNamedType, type GraphQLSchema } from 'graphql';
import type { Ticket, TicketArg, TicketRow } from './gqlDocument';
import type { CostEstimate, CostNode } from './gqlCost';

/** Stubs past this many at one stop fold into « + N more ». */
export const MAX_STUBS = 6;

export interface LineField {
  name: string;
  type: string;
  selected: boolean;
  /** The ticket's path of the field (to check or uncheck it). */
  path: string[];
  deprecated?: string;
}

export interface LineStop {
  /** The ticket key of the field ("" for the root). */
  id: string;
  /** The field's ticket path (to remove it, to reveal it). */
  path: string[];
  /** Where this stop's own fields are in the ticket (a connection: its edges › node). */
  base: string[];
  /** Adding a stub writes this path (a connection: down to its node). */
  addPath: string[];
  /** The response key: the alias, else the field ("Query" for the root). */
  field: string;
  typeName: string;
  parent: string | null;
  depth: number;
  /** In the query (a stop), or not yet (a stub). */
  on: boolean;
  list: boolean;
  connection: boolean;
  /** Objects here at worst (the cost's count). */
  count?: number;
  /** For a list: what it multiplies ("3 per order"). */
  per?: string;
  /** A list without first or last: counted as 1. */
  unbounded?: boolean;
  /** The scalars read here. */
  reads: string[];
  /** Every scalar this stop could read (the station's sheet, as boxes). */
  fields: LineField[];
  args: TicketArg[];
  start?: number;
  end?: number;
  line?: number;
  deprecated?: string;
  description?: string;
  /** Read through a fragment: shown, edited in Text. */
  readOnly?: boolean;
  /** The top-level branch it belongs to (its line's colour); -1 for the root. */
  branch: number;
  /** Stubs folded: « + N more ». */
  more?: string[];
  /** Its place in the grid: column (depth) and row. */
  col: number;
  row: number;
}

export interface LinePlan {
  kind: string;
  rootType: string;
  stops: LineStop[];
  /** Rows the plan takes left to right. */
  rows: number;
  /** Columns (the deepest stop + 1). */
  cols: number;
}

function fieldsOf(type: GraphQLNamedType | null | undefined): Record<string, GraphQLField<unknown, unknown>> {
  return type && (isObjectType(type) || isInterfaceType(type)) ? type.getFields() : {};
}

/** A Relay connection's node type and where it is (edges { node } first, else nodes); null otherwise. */
export function connectionOf(schema: GraphQLSchema, typeName: string): { node: string; via: 'edges' | 'nodes' } | null {
  const f = fieldsOf(schema.getType(typeName));
  if (f.edges) {
    const edgeNode = fieldsOf(getNamedType(f.edges.type)).node;
    if (edgeNode) return { node: getNamedType(edgeNode.type).name, via: 'edges' };
  }
  if (f.nodes) {
    let t = f.nodes.type;
    if (isNonNullType(t)) t = t.ofType;
    if (isListType(t)) return { node: getNamedType(t).name, via: 'nodes' };
  }
  return null;
}

const WRAPPERS = new Set(['edges', 'node', 'nodes', 'pageInfo', 'cursor']);

/** The cost's nodes by their key (a connection's children are keyed past its edges and node). */
function costIndex(cost: CostEstimate | null): Map<string, CostNode> {
  const out = new Map<string, CostNode>();
  const visit = (n: CostNode): void => {
    out.set(n.key, n);
    n.children.forEach(visit);
  };
  cost?.roots.forEach(visit);
  return out;
}

function scalarsOf(rows: readonly TicketRow[] | undefined): LineField[] {
  return (rows ?? []).filter((r) => !r.composite && !r.fragment && r.name !== '__typename').map((r) => ({ name: r.alias ?? r.name, type: r.type, selected: r.selected, path: r.path, ...(r.deprecated ? { deprecated: r.deprecated } : {}) }));
}

/** "3 per order", "≤ 5 per shipment", "no limit: counted as 1". */
function perLabel(c: CostNode | undefined, parentType: string, atRoot: boolean): string | undefined {
  if (!c || !c.list) return undefined;
  if (!c.bounded) return 'no first: counted as 1';
  return atRoot ? `${c.perParent} per page` : `${c.perParent} per ${parentType.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()}`;
}

/**
 * The line plan of the ticket's operation: its stops, in the answer's order, and their stubs.
 * Only stops (not the root) get stubs: the root's unread fields are the sidebar's and Route to's.
 */
export function linePlan(schema: GraphQLSchema, ticket: Ticket, cost: CostEstimate | null): LinePlan {
  const costs = costIndex(cost);
  const stops: LineStop[] = [];
  const root: LineStop = {
    id: '',
    path: [],
    base: [],
    addPath: [],
    field: ticket.rootType,
    typeName: ticket.rootType,
    parent: null,
    depth: 0,
    on: true,
    list: false,
    connection: false,
    reads: [],
    fields: scalarsOf(ticket.rows),
    args: [],
    branch: -1,
    col: 0,
    row: 0,
  };
  root.reads = root.fields.filter((f) => f.selected).map((f) => f.name);
  stops.push(root);
  let branches = 0;

  const visit = (rows: readonly TicketRow[], parent: LineStop, costBase: string[], depth: number, branch: number, readOnly: boolean): void => {
    const stubs: LineStop[] = [];
    for (const row of rows) {
      if (row.fragment) {
        // A fragment's fields are read where it is spread: shown, edited in Text.
        if (row.children) {
          for (const c of row.children) if (!c.composite && c.selected && c.name !== '__typename' && !parent.reads.includes(c.alias ?? c.name)) parent.reads.push(c.alias ?? c.name);
          visit(row.children.filter((c) => c.composite), parent, costBase, depth, branch, true);
        }
        continue;
      }
      if (!row.composite) continue;
      const conn = connectionOf(schema, row.typeName);
      const key = row.alias ?? row.name;
      if (!row.selected) {
        if (parent.depth === 0) continue;
        if (WRAPPERS.has(row.name) && parent.connection) continue;
        stubs.push({
          id: row.key,
          path: row.path,
          base: row.path,
          addPath: conn ? [...row.path, conn.via, ...(conn.via === 'edges' ? ['node'] : [])] : row.path,
          field: key,
          typeName: conn?.node ?? row.typeName,
          parent: parent.id,
          depth,
          on: false,
          list: row.list || !!conn,
          connection: !!conn,
          reads: [],
          fields: [],
          args: row.args,
          ...(row.deprecated ? { deprecated: row.deprecated } : {}),
          ...(row.description ? { description: row.description } : {}),
          branch: parent.depth === 0 ? branches : branch,
          col: depth,
          row: 0,
        });
        continue;
      }
      // A stop: a connection is its node's type, its fields under edges › node (or nodes).
      let children = row.children ?? [];
      let base = row.path;
      const extra: string[] = [];
      if (conn) {
        const wrap = children.find((c) => c.name === conn.via && c.selected) ?? children.find((c) => (c.name === 'edges' || c.name === 'nodes') && c.selected);
        if (wrap?.name === 'edges') {
          const nodeRow = wrap.children?.find((c) => c.name === 'node' && c.selected);
          children = nodeRow?.children ?? [];
          base = nodeRow ? nodeRow.path : [...wrap.path, 'node'];
        } else if (wrap) {
          children = wrap.children ?? [];
          base = wrap.path;
        } else {
          base = [...row.path, conn.via, ...(conn.via === 'edges' ? ['node'] : [])];
          children = [];
        }
        for (const c of row.children ?? []) if (c.selected && c.name !== 'edges' && c.name !== 'nodes' && c.name !== '__typename') extra.push(c.alias ?? c.name);
      }
      const costKey = [...costBase, key];
      const c = costs.get(costKey.join('.'));
      const b = parent.depth === 0 ? branches++ : branch;
      const fields = scalarsOf(children);
      const stop: LineStop = {
        id: row.key,
        path: row.path,
        base,
        addPath: row.path,
        field: key,
        typeName: conn?.node ?? row.typeName,
        parent: parent.id,
        depth,
        on: true,
        list: row.list || !!conn,
        connection: !!conn,
        ...(c ? { count: c.count } : {}),
        ...(perLabel(c, parent.typeName, parent.depth === 0) ? { per: perLabel(c, parent.typeName, parent.depth === 0) } : {}),
        ...(c && c.list && !c.bounded ? { unbounded: true } : {}),
        reads: [...fields.filter((f) => f.selected).map((f) => f.name), ...extra],
        fields,
        args: row.args,
        ...(row.start !== undefined ? { start: row.start } : {}),
        ...(row.end !== undefined ? { end: row.end } : {}),
        ...(row.line !== undefined ? { line: row.line } : {}),
        ...(row.deprecated ? { deprecated: row.deprecated } : {}),
        ...(row.description ? { description: row.description } : {}),
        ...(readOnly || row.readOnly ? { readOnly: true } : {}),
        branch: b,
        col: depth,
        row: 0,
      };
      stops.push(stop);
      visit(children, stop, costKey, depth + 1, b, readOnly || !!row.readOnly);
    }
    // The stubs, after the stops of the same parent, in the schema's order.
    if (stubs.length > MAX_STUBS) {
      parent.more = stubs.slice(MAX_STUBS).map((s) => s.field);
      stubs.length = MAX_STUBS;
    }
    stops.push(...stubs);
  };
  visit(ticket.rows, root, [], 1, 0, false);

  // Rows, left to right: a stop's first child on its row, the next ones below.
  const kids = new Map<string, LineStop[]>();
  for (const s of stops) if (s.parent !== null) kids.set(s.parent, [...(kids.get(s.parent) ?? []), s]);
  const place = (s: LineStop, row: number): number => {
    s.row = row;
    const ks = kids.get(s.id) ?? [];
    let used = 0;
    for (const k of ks) used += place(k, row + used);
    return Math.max(1, used);
  };
  const rows = place(root, 0);
  // The stops in the answer's order: each stop, then its children (stops first, then stubs).
  const ordered: LineStop[] = [];
  const walk = (s: LineStop): void => {
    ordered.push(s);
    (kids.get(s.id) ?? []).forEach(walk);
  };
  walk(root);
  return { kind: ticket.operation.kind, rootType: ticket.rootType, stops: ordered, rows, cols: Math.max(...ordered.map((s) => s.depth)) + 1 };
}

// ─── Drawing it ──────────────────────────────────────────────────────────────────────────────

export type LineOrientation = 'h' | 'v';

/** Below this width, the plan runs top to bottom. */
export const NARROW_PLAN = 470;

export function orientationFor(width: number, phone = false): LineOrientation {
  return phone || width < NARROW_PLAN ? 'v' : 'h';
}

export const LINE_H = { col: 168, row: 74, x0: 36, y0: 40 };
export const LINE_V = { indent: 26, row: 46, x0: 22, y0: 24 };

export interface PlacedStop extends LineStop {
  x: number;
  y: number;
}

export interface LineSegment {
  from: string;
  to: string;
  /** An SVG path. */
  d: string;
  on: boolean;
  branch: number;
}

export interface LineDrawing {
  orientation: LineOrientation;
  stops: PlacedStop[];
  segments: LineSegment[];
  width: number;
  height: number;
}

/** Where each stop goes and the track between them: left to right, or top to bottom. */
export function drawLine(plan: LinePlan, orientation: LineOrientation): LineDrawing {
  const byId = new Map(plan.stops.map((s) => [s.id, s]));
  const placed: PlacedStop[] = plan.stops.map((s, i) =>
    orientation === 'h' ? { ...s, x: LINE_H.x0 + s.col * LINE_H.col, y: LINE_H.y0 + s.row * LINE_H.row } : { ...s, x: LINE_V.x0 + s.depth * LINE_V.indent, y: LINE_V.y0 + i * LINE_V.row },
  );
  const at = new Map(placed.map((p) => [p.id, p]));
  const segments: LineSegment[] = [];
  for (const p of placed) {
    if (p.parent === null) continue;
    const q = at.get(p.parent);
    if (!q || !byId.has(p.parent)) continue;
    let d: string;
    if (orientation === 'h') {
      // The trunk: right of the parent, then down to the child's row, then to it.
      const trunk = q.x + LINE_H.col * 0.42;
      d = p.y === q.y ? `M${q.x} ${q.y} H${p.x}` : `M${trunk} ${q.y} V${p.y} H${p.x}`;
    } else {
      d = `M${q.x} ${q.y} V${p.y} H${p.x}`;
    }
    segments.push({ from: q.id, to: p.id, d, on: p.on, branch: p.branch });
  }
  const width = orientation === 'h' ? LINE_H.x0 * 2 + (plan.cols - 1) * LINE_H.col + 120 : 340;
  const height = orientation === 'h' ? LINE_H.y0 + plan.rows * LINE_H.row : LINE_V.y0 + placed.length * LINE_V.row;
  return { orientation, stops: placed, segments, width, height };
}

/** The deepest stop the caret is in (the map's focus follows the text's). */
export function stopAt(plan: LinePlan, offset: number): LineStop {
  let best = plan.stops[0];
  for (const s of plan.stops) {
    if (!s.on || s.start === undefined || s.end === undefined) continue;
    if (offset >= s.start && offset <= s.end && s.depth >= best.depth) best = s;
  }
  return best;
}

/** "Query → Order ×10 · Customer ×10" in words, for a screen reader and the station's sheet. */
export function stopPath(plan: LinePlan, stop: LineStop): string {
  const byId = new Map(plan.stops.map((s) => [s.id, s]));
  const parts: string[] = [];
  for (let s: LineStop | undefined = stop; s && s.parent !== null; s = byId.get(s.parent)) parts.unshift(s.field);
  return [plan.rootType, ...parts].join(' › ');
}

/** What the Map's tab says: "4 stops". */
export function lineBadge(plan: LinePlan | null): string {
  if (!plan) return '';
  const n = plan.stops.filter((s) => s.on && s.depth > 0).length;
  return `${n} ${n === 1 ? 'stop' : 'stops'}`;
}
