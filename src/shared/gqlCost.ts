// What an operation costs (design canvas « Ridestack — Module GraphQL », decision 11A, lot ②):
// before it goes, its depth and the worst number of objects it asks for (first and last
// multiplied along the lists; a list without one counts as 1, and the gauge says so), branch by
// branch for the stalactites behind the gauge (3A: the width of each branch is what it brings back)
// and the trip in one line the ticket keeps without the map (2A); after it, the cost the server
// announced (extensions.cost, Hot Chocolate's operationCost, GitHub's rateLimit, X-RateLimit and
// RateLimit headers). Pure over graphql-js (main checks the ceiling with it; tests import it).
import {
  Kind,
  getNamedType,
  isCompositeType,
  isInterfaceType,
  isListType,
  isNonNullType,
  isObjectType,
  valueFromAST,
  type DocumentNode,
  type FieldNode,
  type FragmentDefinitionNode,
  type GraphQLField,
  type GraphQLNamedType,
  type GraphQLOutputType,
  type GraphQLSchema,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type GraphQLArgument,
  type GraphQLInputField,
} from 'graphql';

/**
 * An argument's or input field's default as a value, undefined when it has none: graphql-js 17
 * keeps it as `default`, a value or a literal (from SDL or introspection), and no longer fills
 * `defaultValue`.
 */
function defaultOf(a: GraphQLArgument | GraphQLInputField): unknown {
  const d = a.default;
  if (d === undefined) return undefined;
  return d.literal !== undefined ? valueFromAST(d.literal, a.type) : d.value;
}

/** One object-valued field of the operation, as the gauge counts it. */
export interface CostNode {
  /** The response keys from the root, joined with ".". */
  key: string;
  /** The response key (the alias, else the field). */
  name: string;
  field: string;
  typeName: string;
  /** Objects per parent object: first or last for a list, 1 otherwise. */
  perParent: number;
  /** A list (or a connection) with first or last. */
  bounded: boolean;
  list: boolean;
  /** A Relay connection, counted on its nodes. */
  connection: boolean;
  /** Objects here at worst: the parent's count times perParent. */
  count: number;
  /** count and everything below it. */
  total: number;
  /** Where the field is in the text. */
  start?: number;
  children: CostNode[];
}

export type CostLevel = 'light' | 'medium' | 'heavy';

export interface CostEstimate {
  /** Objects at worst. */
  nodes: number;
  /** The deepest field, from 1 at the root. */
  depth: number;
  /** Lists without first or last ("orders.lines"): each counted as 1. */
  unbounded: string[];
  roots: CostNode[];
  level: CostLevel;
}

/** Light below 1,000 objects, heavy from PROD's ceiling. */
export function costLevel(nodes: number): CostLevel {
  return nodes < 1000 ? 'light' : nodes < 10_000 ? 'medium' : 'heavy';
}

function rootTypeOf(schema: GraphQLSchema, op: OperationDefinitionNode): GraphQLNamedType | null | undefined {
  return op.operation === 'query' ? schema.getQueryType() : op.operation === 'mutation' ? schema.getMutationType() : schema.getSubscriptionType();
}

function fieldsOf(type: GraphQLNamedType | null | undefined): Record<string, GraphQLField<unknown, unknown>> {
  return type && (isObjectType(type) || isInterfaceType(type)) ? type.getFields() : {};
}

function isListOutput(t: GraphQLOutputType): boolean {
  let x: GraphQLOutputType = t;
  if (isNonNullType(x)) x = x.ofType;
  return isListType(x);
}

/** A type whose `edges { node }` or `nodes` hold the objects: a Relay connection. */
function connectionParts(type: GraphQLNamedType): { edges?: string; nodes?: string } | null {
  const f = fieldsOf(type);
  if (!f.edges && !f.nodes) return null;
  const edgeType = f.edges ? getNamedType(f.edges.type) : null;
  const edgeNode = edgeType ? fieldsOf(edgeType).node : undefined;
  if (!edgeNode && !f.nodes) return null;
  return { ...(edgeNode ? { edges: 'edges' } : {}), ...(f.nodes ? { nodes: 'nodes' } : {}) };
}

/** first or last of a field, read from its literal, the variables, the variable's default, else the argument's. */
function limitOf(field: GraphQLField<unknown, unknown>, node: FieldNode, variables: Record<string, unknown>, defaults: Record<string, unknown>): number | null {
  for (const name of ['first', 'last', 'limit', 'top', 'take']) {
    const def = field.args.find((a) => a.name === name);
    if (!def) continue;
    const given = node.arguments?.find((a) => a.name.value === name);
    let v: unknown;
    if (given) {
      if (given.value.kind === Kind.VARIABLE) {
        const vn = given.value.name.value;
        v = vn in variables ? variables[vn] : defaults[vn];
      } else v = valueFromAST(given.value, def.type, variables);
    } else v = defaultOf(def);
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return Math.floor(v);
  }
  return null;
}

interface Walk {
  schema: GraphQLSchema;
  fragments: Map<string, FragmentDefinitionNode>;
  variables: Record<string, unknown>;
  defaults: Record<string, unknown>;
  unbounded: string[];
  depth: number;
}

/** The fields of a selection, its fragments spread (each once per path). */
function fieldsIn(w: Walk, set: SelectionSetNode | undefined, seen: Set<string> = new Set()): FieldNode[] {
  const out: FieldNode[] = [];
  for (const s of set?.selections ?? []) {
    if (s.kind === Kind.FIELD) out.push(s);
    else if (s.kind === Kind.INLINE_FRAGMENT) out.push(...fieldsIn(w, s.selectionSet, seen));
    else if (s.kind === Kind.FRAGMENT_SPREAD && !seen.has(s.name.value)) {
      const f = w.fragments.get(s.name.value);
      if (f) out.push(...fieldsIn(w, f.selectionSet, new Set([...seen, s.name.value])));
    }
  }
  return out;
}

/** The type a field's name belongs to among a selection's possible types (interfaces, unions: the first that has it). */
function fieldDef(w: Walk, parent: GraphQLNamedType, name: string): GraphQLField<unknown, unknown> | undefined {
  const own = fieldsOf(parent)[name];
  if (own) return own;
  if (isCompositeType(parent)) {
    for (const t of w.schema.getPossibleTypes(parent as Parameters<GraphQLSchema['getPossibleTypes']>[0])) {
      const f = t.getFields()[name];
      if (f) return f;
    }
  }
  return undefined;
}

function walk(w: Walk, parent: GraphQLNamedType, set: SelectionSetNode | undefined, base: string[], parentCount: number, depth: number, pending: number | null): CostNode[] {
  const out: CostNode[] = [];
  w.depth = Math.max(w.depth, depth);
  for (const node of fieldsIn(w, set)) {
    const fname = node.name.value;
    if (fname.startsWith('__')) continue;
    const def = fieldDef(w, parent, fname);
    if (!def) continue;
    const named = getNamedType(def.type);
    const key = node.alias?.value ?? fname;
    const path = [...base, key];
    if (!isCompositeType(named)) {
      w.depth = Math.max(w.depth, depth);
      continue;
    }
    const list = isListOutput(def.type);
    const limit = limitOf(def, node, w.variables, w.defaults);
    const conn = !list ? connectionParts(named) : null;
    if (conn && node.selectionSet) {
      // A Relay connection: counted on its nodes (edges { node } or nodes), first or last of the field.
      const per = limit ?? 1;
      if (limit === null) w.unbounded.push(path.join('.'));
      const count = parentCount * per;
      const children: CostNode[] = [];
      let nodeType: GraphQLNamedType | null = null;
      for (const sub of fieldsIn(w, node.selectionSet)) {
        const subDef = fieldsOf(named)[sub.name.value];
        if (!subDef) continue;
        if (sub.name.value === 'edges' && conn.edges) {
          const edgeType = getNamedType(subDef.type);
          for (const e of fieldsIn(w, sub.selectionSet)) {
            const eDef = fieldsOf(edgeType)[e.name.value];
            if (e.name.value === 'node' && eDef) {
              nodeType = getNamedType(eDef.type);
              children.push(...walk(w, nodeType, e.selectionSet, path, count, depth + 3, null));
            } else w.depth = Math.max(w.depth, depth + 2);
          }
        } else if (sub.name.value === 'nodes' && conn.nodes) {
          nodeType = getNamedType(subDef.type);
          children.push(...walk(w, nodeType, sub.selectionSet, path, count, depth + 2, null));
        } else {
          w.depth = Math.max(w.depth, depth + 1);
          const subNamed = getNamedType(subDef.type);
          if (isCompositeType(subNamed) && sub.name.value !== 'pageInfo') children.push(...walk(w, subNamed, sub.selectionSet, path, parentCount, depth + 1, null));
          else if (isCompositeType(subNamed)) walk(w, subNamed, sub.selectionSet, path, parentCount, depth + 1, null);
        }
      }
      const total = count + children.reduce((s, c) => s + c.total, 0);
      out.push({ key: path.join('.'), name: key, field: fname, typeName: nodeType?.name ?? named.name, perParent: per, bounded: limit !== null, list: true, connection: true, count, total, ...(node.loc ? { start: node.loc.start } : {}), children });
      continue;
    }
    const per = list ? (limit ?? pending ?? 1) : 1;
    if (list && limit === null && pending === null) w.unbounded.push(path.join('.'));
    const count = parentCount * per;
    const children = walk(w, named, node.selectionSet, path, count, depth + 1, null);
    const total = count + children.reduce((s, c) => s + c.total, 0);
    out.push({ key: path.join('.'), name: key, field: fname, typeName: named.name, perParent: per, bounded: !list || limit !== null, list, connection: false, count, total, ...(node.loc ? { start: node.loc.start } : {}), children });
  }
  return out;
}

function parseVariables(json: string | undefined): Record<string, unknown> {
  if (!json?.trim()) return {};
  try {
    const v = JSON.parse(json) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The operation's estimate (null when the document names no operation it holds). */
export function costOf(schema: GraphQLSchema, doc: DocumentNode, operationName: string | undefined, variablesJson?: string): CostEstimate | null {
  const ops = doc.definitions.filter((d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION);
  const op = operationName ? ops.find((o) => o.name?.value === operationName) : ops.length === 1 ? ops[0] : undefined;
  if (!op) return null;
  const root = rootTypeOf(schema, op);
  if (!root) return null;
  const fragments = new Map(doc.definitions.filter((d): d is FragmentDefinitionNode => d.kind === Kind.FRAGMENT_DEFINITION).map((f) => [f.name.value, f]));
  const defaults: Record<string, unknown> = {};
  for (const d of op.variableDefinitions ?? []) {
    if (d.defaultValue) {
      try {
        defaults[d.variable.name.value] = valueFromAST(d.defaultValue, schema.getType('Int') as never);
      } catch {
        // Not a number: no limit from it.
      }
    }
  }
  const w: Walk = { schema, fragments, variables: parseVariables(variablesJson), defaults, unbounded: [], depth: 1 };
  const roots = walk(w, root, op.selectionSet, [], 1, 1, null);
  const nodes = roots.reduce((s, r) => s + r.total, 0);
  return { nodes, depth: w.depth, unbounded: w.unbounded, roots, level: costLevel(nodes) };
}

/** "light · ≤ 90 nodes · depth 5" (the gauge on the ticket). */
export function gaugeText(e: CostEstimate): string {
  return `${e.level} · ≤ ${e.nodes.toLocaleString('en-US')} ${e.nodes === 1 ? 'node' : 'nodes'} · depth ${e.depth}`;
}

// ─── The stalactites ────────────────────────────────────────────────────────────────────────

export interface IcicleCell {
  key: string;
  /** From 0 at the top. */
  row: number;
  /** Percent of the width. */
  x: number;
  w: number;
  name: string;
  /** "×10", "×30 · 3 per order". */
  label: string;
  /** What hovering says. */
  tip: string;
  /** The objects of the branch above, themselves (not what they bring). */
  own: boolean;
  /** Which of the dataviz palette's slots it takes (0–3), by branch. */
  slot: number;
  start?: number;
}

/** Each branch as wide as what it brings back, row by row (rows past `maxRows` are left out). */
export function icicle(e: CostEstimate, maxRows = 4): { cells: IcicleCell[]; rows: number } {
  const cells: IcicleCell[] = [];
  const total = e.nodes || 1;
  let rows = 0;
  const pct = (v: number): number => (v / total) * 100;
  const per = (c: CostNode, parent?: CostNode): string => (c.list && parent ? ` · ${c.perParent} per ${parent.typeName.charAt(0).toLowerCase()}${parent.typeName.slice(1)}` : '');
  const place = (c: CostNode, row: number, x: number, slot: number, parent?: CostNode): void => {
    if (row >= maxRows) return;
    rows = Math.max(rows, row + 1);
    cells.push({
      key: c.key,
      row,
      x: pct(x),
      w: pct(c.total),
      name: c.name,
      label: `×${c.count.toLocaleString('en-US')}${c.children.length ? ` and all they bring: ${c.total.toLocaleString('en-US')}` : ''}`,
      tip: `${c.key}: ${c.count.toLocaleString('en-US')} ${c.typeName}${c.children.length ? `, ${c.total.toLocaleString('en-US')} with everything under them` : ''}${per(c, parent)}${c.bounded ? '' : ' · no first: counted as 1'}`,
      own: false,
      slot,
      ...(c.start !== undefined ? { start: c.start } : {}),
    });
    if (!c.children.length || row + 1 >= maxRows) return;
    rows = Math.max(rows, row + 2);
    cells.push({ key: `${c.key}#own`, row: row + 1, x: pct(x), w: pct(c.count), name: c.typeName, label: `×${c.count.toLocaleString('en-US')}`, tip: `The ${c.typeName} objects themselves: ${c.count.toLocaleString('en-US')}`, own: true, slot });
    let at = x + c.count;
    c.children.forEach((k, i) => {
      place(k, row + 1, at, row === 0 ? (i + 1) % 4 : slot, c);
      at += k.total;
    });
  };
  let x = 0;
  e.roots.forEach((r, i) => {
    place(r, 0, x, i % 4);
    x += r.total;
  });
  return { cells, rows };
}

/** The heaviest branch under the roots, and what multiplies (the stalactites' caption). */
export function costStory(e: CostEstimate): { heaviest?: { name: string; total: number }; multiplies: string[] } {
  const all: { node: CostNode; parent: CostNode }[] = [];
  const visit = (c: CostNode): void => {
    for (const k of c.children) {
      all.push({ node: k, parent: c });
      visit(k);
    }
  };
  e.roots.forEach(visit);
  const top = e.roots.flatMap((r) => r.children).sort((a, b) => b.total - a.total)[0];
  const multiplies = all.filter((x) => x.node.list && x.node.perParent > 1).map((x) => `${x.node.name} ${x.node.perParent} per ${x.parent.typeName.charAt(0).toLowerCase()}${x.parent.typeName.slice(1)}`);
  return { ...(top ? { heaviest: { name: top.name, total: top.total } } : {}), multiplies };
}

// ─── The trip in one line ───────────────────────────────────────────────────────────────────

export interface TripStop {
  key: string;
  typeName: string;
  count: number;
  start?: number;
}

/** "Query → Order ×10 · Customer ×10": each object of the operation, in the answer's order. */
export function tripStops(e: CostEstimate): TripStop[] {
  const out: TripStop[] = [];
  const visit = (c: CostNode): void => {
    out.push({ key: c.key, typeName: c.typeName, count: c.count, ...(c.start !== undefined ? { start: c.start } : {}) });
    c.children.forEach(visit);
  };
  e.roots.forEach(visit);
  return out;
}

// ─── What the server says it cost ───────────────────────────────────────────────────────────

export interface ServerCost {
  /** What the server counted before (requested) and after (actual), in its points. */
  requested?: number;
  actual?: number;
  /** The points left, the window's size, when it fills again. */
  remaining?: number;
  limit?: number;
  resetAt?: string;
  restoreRate?: number;
  /** Where Ridestack read it. */
  source: string[];
}

function num(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** The cost an answer announces: its extensions, a rateLimit field (GitHub), the rate limit headers. */
export function serverCostOf(body: unknown, headers: readonly [string, string][]): ServerCost | null {
  const out: ServerCost = { source: [] };
  const root = obj(body);
  const ext = obj(root?.extensions);
  const cost = ext ? ext.cost : undefined;
  const c = obj(cost);
  if (c) {
    // Shopify: requestedQueryCost, actualQueryCost, throttleStatus. IBM / others: requested, actual.
    const requested = num(c.requestedQueryCost) ?? num(c.requested) ?? num(c.requestedCost);
    const actual = num(c.actualQueryCost) ?? num(c.actual) ?? num(c.actualCost);
    if (requested !== undefined) out.requested = requested;
    if (actual !== undefined) out.actual = actual;
    const t = obj(c.throttleStatus);
    if (t) {
      const left = num(t.currentlyAvailable);
      const max = num(t.maximumAvailable);
      const rate = num(t.restoreRate);
      if (left !== undefined) out.remaining = left;
      if (max !== undefined) out.limit = max;
      if (rate !== undefined) out.restoreRate = rate;
    }
    out.source.push('extensions.cost');
  } else if (num(cost) !== undefined) {
    out.actual = num(cost);
    out.source.push('extensions.cost');
  }
  const hc = obj(ext?.operationCost);
  if (hc) {
    // Hot Chocolate: fieldCost (the work), typeCost (the objects).
    const field = num(hc.fieldCost);
    const type = num(hc.typeCost);
    if (field !== undefined) out.requested = field;
    if (type !== undefined && out.actual === undefined) out.actual = type;
    out.source.push('extensions.operationCost');
  }
  const data = obj(root?.data);
  if (data) {
    for (const v of Object.values(data)) {
      const r = obj(v);
      if (r && num(r.cost) !== undefined && (num(r.remaining) !== undefined || num(r.limit) !== undefined)) {
        out.actual = num(r.cost);
        if (num(r.remaining) !== undefined) out.remaining = num(r.remaining);
        if (num(r.limit) !== undefined) out.limit = num(r.limit);
        if (typeof r.resetAt === 'string') out.resetAt = r.resetAt;
        out.source.push('rateLimit');
        break;
      }
    }
  }
  const h = (name: string): string | undefined => headers.find(([k]) => k.toLowerCase() === name)?.[1];
  const limit = num(h('x-ratelimit-limit') ?? h('ratelimit-limit'));
  const remaining = num(h('x-ratelimit-remaining') ?? h('ratelimit-remaining'));
  const reset = h('x-ratelimit-reset') ?? h('ratelimit-reset');
  if (limit !== undefined || remaining !== undefined) {
    if (out.limit === undefined && limit !== undefined) out.limit = limit;
    if (out.remaining === undefined && remaining !== undefined) out.remaining = remaining;
    if (out.resetAt === undefined && reset) out.resetAt = resetWords(reset);
    out.source.push('headers');
  }
  return out.source.length ? out : null;
}

/** A reset as a time: epoch seconds, or seconds from now (RateLimit-Reset). */
function resetWords(v: string): string {
  const x = Number(v);
  if (!Number.isFinite(x)) return v;
  if (x > 1e9) return new Date(x * 1000).toISOString();
  return `in ${Math.round(x)} s`;
}

/** "12 points of 1,000 · 988 left" (the answer's cost line). */
export function serverCostWords(c: ServerCost): string {
  const f = (x: number): string => x.toLocaleString('en-US');
  const parts: string[] = [];
  if (c.actual !== undefined) parts.push(`${f(c.actual)} ${c.actual === 1 ? 'point' : 'points'}${c.requested !== undefined && c.requested !== c.actual ? ` (${f(c.requested)} asked)` : ''}`);
  else if (c.requested !== undefined) parts.push(`${f(c.requested)} points asked`);
  if (c.remaining !== undefined) parts.push(`${f(c.remaining)}${c.limit !== undefined ? ` of ${f(c.limit)}` : ''} left`);
  else if (c.limit !== undefined) parts.push(`${f(c.limit)} a window`);
  if (c.restoreRate !== undefined) parts.push(`${f(c.restoreRate)} a second back`);
  if (c.resetAt) parts.push(`reset ${c.resetAt}`);
  return parts.join(' · ');
}
