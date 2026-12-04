// The bridges between a GraphQL API and the rest of Ridestack (design canvas « Ridestack — Module
// GraphQL », decision 15A, lot ⑤): a subscription's event opened as a message (Resend… to a queue,
// through the Composer), the database behind an API Ridestack recognizes (Data API builder, Hasura,
// PostGraphile) and a type's table in it (« Open the table »), and the trip from a broker: a test
// message sent, the event that comes out, the latency. Pure: imports only graphql-js.
import { getNamedType, isObjectType, type GraphQLSchema } from 'graphql';

// ─── An event as a message ─────────────────────────────────────────────────────────────────

export interface EventMessage {
  /** The event's payload (its data), as JSON text indented, numbers as written. */
  body: string;
  /** The root field's name: the message's subject. */
  subject?: string;
}

/** A subscription's event (the payload's text as received) as a message's body and subject. */
export function eventAsMessage(text: string): EventMessage {
  let v: unknown;
  try {
    v = JSON.parse(text) as unknown;
  } catch {
    return { body: text };
  }
  const data = v && typeof v === 'object' && !Array.isArray(v) && 'data' in (v as object) ? (v as { data: unknown }).data : v;
  const keys = data && typeof data === 'object' && !Array.isArray(data) ? Object.keys(data as object) : [];
  // One root field: its value is the message; the subject names it.
  if (keys.length === 1) {
    const inner = (data as Record<string, unknown>)[keys[0]];
    return { body: reindent(text, inner), subject: keys[0] };
  }
  return { body: reindent(text, data) };
}

/** Indented JSON, keeping big numbers as the API wrote them (JSON.parse would round them). */
function reindent(original: string, value: unknown): string {
  const big = /-?\d{16,}(?:\.\d+)?(?:[eE][+-]?\d+)?/.test(original);
  if (!big) return JSON.stringify(value, null, 2);
  // A number too big for a double: say so rather than send a rounded one.
  return JSON.stringify(value, (_k, x: unknown) => (typeof x === 'number' && !Number.isSafeInteger(x) && Number.isInteger(x) ? `${x} (rounded: check the event's text)` : x), 2);
}

// ─── The database behind ───────────────────────────────────────────────────────────────────

export type BackendKind = 'hasura' | 'postgraphile' | 'dab';

export const BACKEND_NAMES: Record<BackendKind, string> = { hasura: 'Hasura', postgraphile: 'PostGraphile', dab: 'Data API builder' };

export interface Backend {
  kind: BackendKind;
  /** What gave it away, in words. */
  why: string;
}

/**
 * The server behind an API, from its schema: Hasura (`<table>_aggregate`, `<table>_bool_exp`,
 * `<table>_by_pk`), PostGraphile (`all<Tables>`, `nodeId`, `<Table>Condition`), Data API builder
 * (`@model` directives on types, `<Entity>FilterInput` with `items`/`endCursor` connections).
 */
export function backendOf(schema: GraphQLSchema): Backend | null {
  const types = schema.getTypeMap();
  const names = Object.keys(types);
  const query = schema.getQueryType();
  const roots = query ? Object.keys(query.getFields()) : [];
  // Hasura: every table gives a _bool_exp input and _aggregate / _by_pk roots.
  const boolExp = names.filter((n) => n.endsWith('_bool_exp')).length;
  const aggregates = roots.filter((r) => r.endsWith('_aggregate') || r.endsWith('_by_pk')).length;
  if (boolExp >= 1 && aggregates >= 1) return { kind: 'hasura', why: `${aggregates} roots like ${roots.find((r) => r.endsWith('_aggregate') || r.endsWith('_by_pk'))} and _bool_exp inputs` };
  // PostGraphile: all<Plural> connections, nodeId on rows, <Table>Condition inputs.
  const allRoots = roots.filter((r) => /^all[A-Z]/.test(r));
  const conditions = names.filter((n) => /Condition$/.test(n) && types[n] && !isObjectType(types[n])).length;
  const nodeId = names.some((n) => {
    const t = types[n];
    return isObjectType(t) && !n.startsWith('__') && 'nodeId' in t.getFields();
  });
  if (allRoots.length >= 1 && (conditions >= 1 || nodeId)) return { kind: 'postgraphile', why: `roots like ${allRoots[0]}${nodeId ? ' and nodeId on rows' : ''}` };
  // Data API builder: @model on types (in an SDL), else its FilterInput / OrderByInput pairs and items connections.
  const model = names.some((n) => {
    const t = types[n];
    return isObjectType(t) && (t.astNode?.directives ?? []).some((d) => d.name.value === 'model');
  });
  const filters = names.filter((n) => n.endsWith('FilterInput') && names.includes(`${n.slice(0, -'FilterInput'.length)}OrderByInput`)).length;
  const items = names.some((n) => {
    const t = types[n];
    return isObjectType(t) && n.endsWith('Connection') && 'items' in t.getFields() && 'endCursor' in t.getFields();
  });
  if (model || (filters >= 1 && items)) return { kind: 'dab', why: model ? '@model on its types' : 'FilterInput and OrderByInput pairs, items connections' };
  return null;
}

/** A table of the database: what the SQL catalog lists. */
export interface TableRef {
  schema: string;
  name: string;
}

const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** "categories" → "category", "orders" → "order", "addresses" → "address": enough for names. */
export function singular(word: string): string {
  const w = word;
  if (/ies$/i.test(w) && w.length > 4) return `${w.slice(0, -3)}y`;
  if (/(ses|xes|zes|ches|shes)$/i.test(w)) return w.slice(0, -2);
  if (/(ss|us|is)$/i.test(w)) return w;
  if (/s$/i.test(w) && w.length > 2) return w.slice(0, -1);
  return w;
}

/**
 * The table behind a type of the API: Hasura names its types after tables (`public_orders` for a
 * schema other than public: `sales_orders`), PostGraphile in PascalCase singular (`orders` →
 * `Order`), Data API builder after its entities (often the table, singular or not). Exact first,
 * then without case and underscores, then singular; null when none or several fit equally.
 */
export function tableForType(backend: BackendKind | null, typeName: string, tables: readonly TableRef[]): TableRef | null {
  if (!tables.length) return null;
  const want = squash(typeName);
  const candidates: { t: TableRef; score: number }[] = [];
  for (const t of tables) {
    const plain = squash(t.name);
    const qualified = squash(`${t.schema}_${t.name}`);
    let score = 0;
    if (t.name === typeName) score = 100;
    else if (backend === 'hasura' && `${t.schema}_${t.name}` === typeName) score = 95;
    else if (plain === want) score = 80;
    else if (qualified === want) score = 75;
    else if (squash(singular(t.name)) === want || plain === squash(singular(typeName))) score = 60;
    else if (squash(singular(t.name)) === squash(singular(typeName))) score = 50;
    if (!score) continue;
    // The usual schemas win a tie: public, dbo.
    if (t.schema === 'public' || t.schema === 'dbo') score += 2;
    candidates.push({ t, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  if (!candidates.length) return null;
  if (candidates[1] && candidates[1].score === candidates[0].score) return null;
  return candidates[0].t;
}

/** The object types of a schema that look like rows (not the roots, connections, edges, aggregates). */
export function rowTypes(schema: GraphQLSchema): string[] {
  const roots = new Set([schema.getQueryType()?.name, schema.getMutationType()?.name, schema.getSubscriptionType()?.name].filter(Boolean));
  return Object.values(schema.getTypeMap())
    .filter((t) => isObjectType(t) && !t.name.startsWith('__') && !roots.has(t.name) && !/(Connection|Edge|PageInfo|_aggregate|_aggregate_fields|_mutation_response|Payload)$/.test(t.name))
    .map((t) => t.name)
    .sort();
}

/** The fields a type's own table has: scalar fields, for the table's columns. */
export function scalarFieldsOf(schema: GraphQLSchema, typeName: string): string[] {
  const t = schema.getType(typeName);
  if (!t || !isObjectType(t)) return [];
  return Object.values(t.getFields())
    .filter((f) => !isObjectType(getNamedType(f.type)))
    .map((f) => f.name);
}

// ─── The trip from a broker ────────────────────────────────────────────────────────────────

/** A value at a dotted path of a JSON value ("order.id", "items.0.sku"); undefined when absent. */
export function valueAt(value: unknown, path: string): unknown {
  let v: unknown = value;
  for (const step of path.split('.').filter(Boolean)) {
    if (v === null || typeof v !== 'object') return undefined;
    v = Array.isArray(v) ? v[Number(step)] : (v as Record<string, unknown>)[step];
  }
  return v;
}

/** Values of a key anywhere in a JSON value (the event's orderId, whatever its depth), at most 50. */
export function valuesOfKey(value: unknown, key: string, out: unknown[] = [], depth = 0): unknown[] {
  if (out.length >= 50 || depth > 12 || value === null || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    for (const v of value) valuesOfKey(v, key, out, depth + 1);
    return out;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === key && (v === null || typeof v !== 'object')) out.push(v);
    else valuesOfKey(v, key, out, depth + 1);
  }
  return out;
}

const same = (a: unknown, b: unknown): boolean => a !== undefined && b !== undefined && a !== null && String(a) === String(b);

export interface TripPlan {
  /** The message's body, JSON. */
  body: string;
  /** The path in the message whose value the event must carry ("orderId"). */
  messagePath: string;
  /** The event's key (any depth) or path ("orderStatusChanged.orderId"); default: the message path's last step. */
  eventKey: string;
  /** The value looked for. */
  value: string;
}

/** A trip's plan from the message's body and the key to match: refused when the body has no such value. */
export function tripPlan(body: string, messagePath: string, eventKey?: string): TripPlan | { error: string } {
  let v: unknown;
  try {
    v = JSON.parse(body) as unknown;
  } catch (err) {
    return { error: `The message isn’t JSON: ${(err as Error).message}` };
  }
  const path = messagePath.trim();
  if (!path) return { error: 'Say which value of the message the event carries (orderId…).' };
  const found = valueAt(v, path);
  if (found === undefined || found === null || typeof found === 'object') return { error: `The message has no value at ${path}.` };
  const key = (eventKey ?? '').trim() || path.split('.').pop()!;
  return { body, messagePath: path, eventKey: key, value: String(found) };
}

/** Whether an event (its payload's text) is the one the trip waits for. */
export function eventMatches(plan: Pick<TripPlan, 'eventKey' | 'value'>, eventText: string): boolean {
  let v: unknown;
  try {
    v = JSON.parse(eventText) as unknown;
  } catch {
    return false;
  }
  const data = v && typeof v === 'object' && 'data' in (v as object) ? (v as { data: unknown }).data : v;
  if (plan.eventKey.includes('.')) return same(valueAt(data, plan.eventKey), plan.value);
  return valuesOfKey(data, plan.eventKey).some((x) => same(x, plan.value));
}

/** The first event after the send that matches, and the latency. */
export function tripOutcome(plan: Pick<TripPlan, 'eventKey' | 'value'>, sentAt: number, events: readonly { at: number; text: string }[]): { at: number; latencyMs: number } | null {
  for (const e of events) {
    if (e.at < sentAt) continue;
    if (eventMatches(plan, e.text)) return { at: e.at, latencyMs: e.at - sentAt };
  }
  return null;
}

/** The application properties a trip's test message carries (17A: marked as a test). */
export function tripProperties(tripId: string): Record<string, string | boolean> {
  return { test: true, ridestackTrip: tripId };
}
