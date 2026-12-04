// The Map view's network (design canvas « Ridestack — Module GraphQL », decisions 3A and 20A, lot
// ④): Line · Network turns the query's line plan into the schema's metro around it. The types two
// stops away from the query's (never the whole schema), each object field a track, laid out by the
// SQL metro's engine (shared/sqlMetro.ts: this module gives it the neighbourhood as a model of
// tables and keys, the window calls buildMetro); Route to and Find a route follow the fields from
// one type to another (fewest fields, a Relay connection one step to its node), and the route is
// written as the ticket's path. A federated gateway that gives its plan (Apollo Router's
// apolloQueryPlan, Hot Chocolate Fusion's queryPlan) becomes one coloured line per subgraph, one
// stop per call, an interchange where the subgraph changes. A subgraph's own schema says so:
// Query._service and the _Entity union. Pure over graphql-js (tests import it directly).
import { getNamedType, isInterfaceType, isListType, isNonNullType, isObjectType, isUnionType, type GraphQLField, type GraphQLNamedType, type GraphQLSchema, type GraphQLOutputType } from 'graphql';
import type { SqlModel, SqlModelTable } from './types';

function fieldsOf(type: GraphQLNamedType | null | undefined): Record<string, GraphQLField<unknown, unknown>> {
  return type && (isObjectType(type) || isInterfaceType(type)) ? type.getFields() : {};
}

function isListOutput(t: GraphQLOutputType): boolean {
  return isListType(isNonNullType(t) ? t.ofType : t);
}

/** A Relay connection's node type (edges { node } or nodes), else null. */
function nodeOfConnection(type: GraphQLNamedType): string | null {
  const f = fieldsOf(type);
  if (f.edges) {
    const n = fieldsOf(getNamedType(f.edges.type)).node;
    if (n) return getNamedType(n.type).name;
  }
  if (f.nodes && isListOutput(f.nodes.type)) return getNamedType(f.nodes.type).name;
  return null;
}

/** The plumbing of Relay and the introspection: never a station. */
function isPlumbing(type: GraphQLNamedType): boolean {
  if (type.name.startsWith('__') || type.name === 'PageInfo' || type.name === '_Service' || type.name === '_Entity') return true;
  if (nodeOfConnection(type)) return true;
  const f = fieldsOf(type);
  return !!f.node && !!f.cursor;
}

export interface NetEdge {
  /** The type holding the field. */
  from: string;
  field: string;
  /** The field's type (a connection: its node's). */
  to: string;
  list: boolean;
  connection: boolean;
  deprecated?: boolean;
}

/** Every object field between stations: a connection is a track to its node. */
export function edgesOf(schema: GraphQLSchema, typeName: string): NetEdge[] {
  const out: NetEdge[] = [];
  for (const [name, f] of Object.entries(fieldsOf(schema.getType(typeName)))) {
    if (name.startsWith('__')) continue;
    const named = getNamedType(f.type);
    if (!(isObjectType(named) || isInterfaceType(named) || isUnionType(named))) continue;
    const node = nodeOfConnection(named);
    const to = node ?? named.name;
    const target = schema.getType(to);
    if (!target || isPlumbing(target)) continue;
    out.push({ from: typeName, field: name, to, list: !!node || isListOutput(f.type), connection: !!node, ...(f.deprecationReason != null ? { deprecated: true } : {}) });
  }
  return out;
}

export interface Neighbourhood {
  /** The stations: the centres first, then by distance. */
  types: string[];
  edges: NetEdge[];
  /** How far each is from the nearest centre. */
  distance: Record<string, number>;
  /** Types two stops away the neighbourhood left out (past its size). */
  more: number;
}

/**
 * The types within `hops` fields of the centres, both ways (what they lead to, what leads to
 * them), at most `max`: the network around the query, never the whole schema.
 */
export function neighbourhood(schema: GraphQLSchema, centres: readonly string[], hops = 2, max = 40): Neighbourhood {
  const all = Object.values(schema.getTypeMap()).filter((t) => (isObjectType(t) || isInterfaceType(t)) && !isPlumbing(t));
  const into = new Map<string, NetEdge[]>();
  const outOf = new Map<string, NetEdge[]>();
  for (const t of all) {
    const es = edgesOf(schema, t.name);
    outOf.set(t.name, es);
    for (const e of es) into.set(e.to, [...(into.get(e.to) ?? []), e]);
  }
  const distance: Record<string, number> = {};
  const order: string[] = [];
  let frontier = centres.filter((c) => outOf.has(c));
  for (const c of frontier) {
    distance[c] = 0;
    order.push(c);
  }
  let more = 0;
  for (let d = 1; d <= hops; d++) {
    const next: string[] = [];
    for (const t of frontier) {
      for (const e of [...(outOf.get(t) ?? []), ...(into.get(t) ?? [])]) {
        const other = e.from === t ? e.to : e.from;
        if (other in distance || next.includes(other)) continue;
        if (order.length + next.length >= max) {
          more++;
          continue;
        }
        next.push(other);
      }
    }
    for (const n of next) {
      distance[n] = d;
      order.push(n);
    }
    frontier = next;
  }
  const inSet = new Set(order);
  const edges = order.flatMap((t) => (outOf.get(t) ?? []).filter((e) => inSet.has(e.to)));
  return { types: order, edges, distance, more };
}

/**
 * The neighbourhood as the SQL metro reads a schema: each type a table, each object field a
 * foreign key to its type (indexed, so no track is "under works"). buildMetro lays it out.
 */
export function networkModel(nb: Neighbourhood): SqlModel {
  const tables: SqlModelTable[] = nb.types.map((t) => {
    const keys = nb.edges.filter((e) => e.from === t && e.to !== t);
    return {
      schema: 'gql',
      name: t,
      columns: [{ name: 'id', type: 'ID', nullable: false }, ...keys.map((k) => ({ name: k.field, type: k.to, nullable: true }))],
      primaryKey: { name: `${t}_pk`, columns: ['id'] },
      indexes: keys.map((k) => ({ name: `${t}_${k.field}`, columns: [k.field], unique: false })),
      foreignKeys: keys.map((k) => ({ name: k.field, columns: [k.field], refSchema: 'gql', refTable: k.to, refColumns: ['id'] })),
    };
  });
  return { engine: 'postgres', tables };
}

// ─── Routes ──────────────────────────────────────────────────────────────────────────────────

export type RouteStep = NetEdge;

/**
 * The fewest fields from one type to another, following the fields' direction (a query can only
 * go that way): non-deprecated fields before deprecated ones, then the schema's order. Null when no
 * chain of fields leads there within `maxHops`.
 */
export function findRoute(schema: GraphQLSchema, from: string, to: string, maxHops = 6): RouteStep[] | null {
  if (!from || !to || from === to || !schema.getType(from) || !schema.getType(to)) return null;
  const prev = new Map<string, RouteStep | null>([[from, null]]);
  let frontier = [from];
  for (let d = 0; d < maxHops && frontier.length; d++) {
    const next: string[] = [];
    for (const t of frontier) {
      const es = edgesOf(schema, t).sort((a, b) => Number(!!a.deprecated) - Number(!!b.deprecated));
      for (const e of es) {
        if (prev.has(e.to)) continue;
        prev.set(e.to, e);
        if (e.to === to) {
          const steps: RouteStep[] = [];
          for (let s: RouteStep | null | undefined = e; s; s = prev.get(s.from)) steps.unshift(s);
          return steps;
        }
        next.push(e.to);
      }
    }
    frontier = next;
  }
  return null;
}

/** The route as the ticket's path under `base`: a connection goes through its edges › node. */
export function routePath(schema: GraphQLSchema, steps: readonly RouteStep[], base: readonly string[] = []): string[] {
  const out = [...base];
  for (const s of steps) {
    out.push(s.field);
    if (s.connection) {
      const holder = fieldsOf(schema.getType(s.from))[s.field];
      const conn = holder ? fieldsOf(getNamedType(holder.type)) : {};
      out.push(...(conn.edges ? ['edges', 'node'] : ['nodes']));
    }
  }
  return out;
}

/** "Query › orders › customer › address" (the departures board). */
export function routeWords(from: string, steps: readonly RouteStep[]): string {
  return [from, ...steps.map((s) => `${s.field}${s.list ? ' (list)' : ''}`)].join(' › ');
}

/** The object types a route can go to from here (Route to's list), nearest first. */
export function reachableFrom(schema: GraphQLSchema, from: string, maxHops = 6): { type: string; hops: number }[] {
  const seen = new Map<string, number>([[from, 0]]);
  let frontier = [from];
  for (let d = 1; d <= maxHops && frontier.length; d++) {
    const next: string[] = [];
    for (const t of frontier) {
      for (const e of edgesOf(schema, t)) {
        if (seen.has(e.to)) continue;
        seen.set(e.to, d);
        next.push(e.to);
      }
    }
    frontier = next;
  }
  return [...seen].filter(([t]) => t !== from).map(([type, hops]) => ({ type, hops })).sort((a, b) => a.hops - b.hops || a.type.localeCompare(b.type));
}

// ─── Federation ──────────────────────────────────────────────────────────────────────────────

export interface Federation {
  /** The schema is a subgraph's: Query._service { sdl }. */
  subgraph: boolean;
  /** The _Entity union's members: the types other subgraphs extend by their @key. */
  entities: string[];
}

export function federationOf(schema: GraphQLSchema): Federation {
  const q = fieldsOf(schema.getQueryType());
  const entity = schema.getType('_Entity');
  return { subgraph: !!q._service, entities: entity && isUnionType(entity) ? entity.getTypes().map((t) => t.name) : [] };
}

// ─── A gateway's plan (20A) ──────────────────────────────────────────────────────────────────

export interface GatewayStep {
  id: number;
  subgraph: string;
  /** Where in the answer its objects go ("orders.@.customer"). */
  path: string[];
  /** The steps it waits for. */
  after: number[];
  /** Its order among the calls (the plan's sequence, parallel calls share it). */
  wave: number;
  ms?: number;
  operation?: string;
}

export interface GatewayPlan {
  format: 'apollo' | 'fusion';
  steps: GatewayStep[];
  subgraphs: string[];
  /** The gateway's own text of the plan, when it gives one. */
  text?: string;
}

/** The headers that ask a gateway for its plan (sent only when the connection's setting asks). */
export const GATEWAY_PLAN_HEADERS: Record<string, string> = { 'Apollo-Expose-Query-Plan': 'true', 'GraphQL-Query-Plan': '1', 'fusion-query-plan': '1' };

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const msOf = (o: Record<string, unknown>): number | undefined => {
  for (const k of ['ms', 'durationMs', 'duration']) if (typeof o[k] === 'number' && Number.isFinite(o[k])) return Math.round((k === 'duration' && (o[k] as number) > 1e5 ? (o[k] as number) / 1e6 : (o[k] as number)) * 10) / 10;
  return undefined;
};
const pathOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? v.split(/[./]/).filter(Boolean) : []);

/** The plan in an answer's extensions, read: Apollo Router's, else Fusion's (both of its shapes). */
export function gatewayPlanOf(body: unknown): GatewayPlan | null {
  const ext = obj(obj(body)?.extensions);
  if (!ext) return null;
  const steps: GatewayStep[] = [];
  const add = (subgraph: string, path: string[], after: number[], o: Record<string, unknown>): number => {
    const id = steps.length;
    const wave = after.length ? Math.max(...after.map((a) => steps[a].wave)) + 1 : 0;
    const ms = msOf(o);
    steps.push({ id, subgraph, path, after, wave, ...(ms !== undefined ? { ms } : {}), ...(typeof o.operation === 'string' ? { operation: o.operation } : typeof o.document === 'string' ? { operation: o.document } : {}) });
    return id;
  };
  // Returns the steps that end this node: what the next one waits for.
  const walk = (node: unknown, after: number[], path: string[]): number[] => {
    const o = obj(node);
    if (!o) return after;
    const kind = String(o.kind ?? o.type ?? '');
    const list = Array.isArray(o.nodes) ? o.nodes : [];
    if (/^sequence$/i.test(kind)) {
      let at = after;
      for (const n of list) at = walk(n, at, path);
      return at;
    }
    if (/^parallel$/i.test(kind)) return [...new Set(list.flatMap((n) => walk(n, after, path)))];
    if (/^flatten$/i.test(kind)) return walk(o.node, after, [...path, ...pathOf(o.path)]);
    if (/^condition$/i.test(kind)) return [...new Set([...walk(o.ifClause, after, path), ...walk(o.elseClause, after, path)])];
    if (/^defer$/i.test(kind)) {
      const primary = walk(obj(o.primary)?.node ?? o.primary, after, path);
      const deferred = Array.isArray(o.deferred) ? o.deferred.flatMap((d) => walk(obj(d)?.node ?? d, primary, path)) : [];
      return [...new Set([...primary, ...deferred])];
    }
    const subgraph = o.serviceName ?? o.subgraph ?? o.schemaName ?? (typeof o.schema === 'string' ? o.schema : undefined);
    if (typeof subgraph === 'string' && subgraph) return [add(subgraph, [...path, ...pathOf(o.path)], after, o)];
    // A node holding others (Fusion's rootNode, Compose): its children in turn.
    if (o.rootNode || o.node) return walk(o.rootNode ?? o.node, after, path);
    if (list.length) {
      let at = after;
      for (const n of list) at = walk(n, at, path);
      return at;
    }
    return after;
  };

  const apollo = obj(ext.apolloQueryPlan);
  if (apollo) {
    walk(obj(apollo.object)?.node ?? apollo.object, [], []);
    if (steps.length) return finish('apollo', typeof apollo.text === 'string' ? apollo.text : undefined);
  }
  const fusion = obj(ext.queryPlan) ?? obj(obj(ext.fusion)?.queryPlan) ?? obj(obj(ext.fusion)?.operationPlan) ?? obj(ext.operationPlan);
  if (fusion) {
    const nodes = Array.isArray(fusion.nodes) ? fusion.nodes : null;
    if (nodes && nodes.some((n) => Array.isArray(obj(n)?.dependencies))) {
      // Fusion's flat plan: nodes with ids and their dependencies.
      const ids = new Map<unknown, number>();
      const pending = nodes.map(obj).filter((n): n is Record<string, unknown> => !!n);
      for (let guard = 0; pending.length && guard < 1000; guard++) {
        const i = pending.findIndex((n) => ((n.dependencies as unknown[]) ?? []).every((d) => ids.has(obj(d)?.id ?? d)));
        const n = pending.splice(i < 0 ? 0 : i, 1)[0];
        const after = ((n.dependencies as unknown[]) ?? []).map((d) => ids.get(obj(d)?.id ?? d)).filter((x): x is number => x !== undefined);
        const subgraph = n.schema ?? n.subgraph ?? n.schemaName;
        if (typeof subgraph === 'string') ids.set(n.id, add(subgraph, pathOf(n.path ?? n.source), after, n));
      }
    } else walk(fusion.rootNode ?? fusion, [], []);
    if (steps.length) return finish('fusion', typeof fusion.text === 'string' ? fusion.text : undefined);
  }
  return null;

  function finish(format: GatewayPlan['format'], text: string | undefined): GatewayPlan {
    return { format, steps, subgraphs: [...new Set(steps.map((s) => s.subgraph))], ...(text ? { text } : {}) };
  }
}

/** The plan in words, one call per line, the waves numbered (the result's Plan tab). */
export function gatewayPlanText(plan: GatewayPlan): string {
  const lines: string[] = [];
  const waves = Math.max(0, ...plan.steps.map((s) => s.wave)) + 1;
  for (let w = 0; w < waves; w++) {
    const at = plan.steps.filter((s) => s.wave === w);
    if (!at.length) continue;
    lines.push(`${w + 1}. ${at.length > 1 ? 'in parallel: ' : ''}${at.map((s) => `${s.subgraph}${s.path.length ? ` at ${s.path.join('.')}` : ''}${s.ms !== undefined ? ` (${s.ms} ms)` : ''}`).join(' · ')}`);
  }
  const changes = plan.steps.filter((s) => s.after.some((a) => plan.steps[a].subgraph !== s.subgraph)).length;
  lines.push(`${plan.steps.length} ${plan.steps.length === 1 ? 'call' : 'calls'} to ${plan.subgraphs.length} ${plan.subgraphs.length === 1 ? 'subgraph' : 'subgraphs'}, ${changes} ${changes === 1 ? 'change' : 'changes'} of subgraph.`);
  return lines.join('\n');
}
