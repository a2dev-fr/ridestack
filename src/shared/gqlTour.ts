// The guided tour and the coverage ticket (design canvas « Ridestack — Module GraphQL », decision 4A,
// lot ④). At the first opening of an API, « Start here »: six stops traced from the schema, each a
// real request: who am I (viewer, me), a first list (a Relay connection with first: 5, else a list
// with a limit), follow a link (the list's object and one it points to, by its id when the API
// has a lookup), one by its id (node(id:), the Node interface), watch it live (a subscription for
// 10 s), and change something on DEV (the gentlest mutation, one that only adds: prepared, never
// run by the tour; skipped on PROD). An id one stop returns feeds the next. A schema without what a
// stop needs skips it, and says why. Then the coverage ticket of a connection, punched by every
// operation tried: the root fields run (a mutation only off PROD), and the types read.
// Pure over graphql-js (tests import it directly).
import {
  Kind,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isLeafType,
  isListType,
  isNonNullType,
  isObjectType,
  isUnionType,
  type DocumentNode,
  type FragmentDefinitionNode,
  type GraphQLField,
  type GraphQLInputType,
  type GraphQLNamedType,
  type GraphQLSchema,
  type OperationDefinitionNode,
  type SelectionSetNode,
  valueFromAST,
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

export type TourStopId = 'viewer' | 'list' | 'link' | 'node' | 'live' | 'change';

export interface TourStop {
  id: TourStopId;
  n: number;
  title: string;
  why: string;
  kind: 'query' | 'subscription' | 'mutation';
  /** Why the schema can't have this stop. */
  skipped?: string;
  query?: string;
  operationName?: string;
  /** The stop whose id this one takes, as its $id. */
  needs?: TourStopId;
  /** Where in this stop's answer the id the next stops use is ("*": the first of a list). */
  idPath?: string[];
  /** The variables, $id left out (filled from `needs`). */
  variables?: Record<string, unknown>;
}

export const LIVE_SECONDS = 10;

function fieldsOf(type: GraphQLNamedType | null | undefined): Record<string, GraphQLField<unknown, unknown>> {
  return type && (isObjectType(type) || isInterfaceType(type)) ? type.getFields() : {};
}

const required = (f: GraphQLField<unknown, unknown>): number => f.args.filter((a) => isNonNullType(a.type) && defaultOf(a) === undefined).length;
const isList = (t: GraphQLField<unknown, unknown>['type']): boolean => isListType(isNonNullType(t) ? t.ofType : t);

/** A Relay connection's node type and its way there. */
function connectionOf(type: GraphQLNamedType): { node: GraphQLNamedType; via: 'edges' | 'nodes' } | null {
  const f = fieldsOf(type);
  if (f.edges) {
    const n = fieldsOf(getNamedType(f.edges.type)).node;
    if (n) return { node: getNamedType(n.type), via: 'edges' };
  }
  if (f.nodes && isList(f.nodes.type)) return { node: getNamedType(f.nodes.type), via: 'nodes' };
  return null;
}

const NICE = ['name', 'title', 'number', 'displayName', 'email', 'status', 'code', 'label', 'slug', 'login', 'createdAt'];

/** "id name status": the id first, then up to `n` scalars that read well, without required arguments. */
export function scalarsFor(type: GraphQLNamedType, n = 3): string {
  const f = Object.entries(fieldsOf(type)).filter(([k, v]) => !k.startsWith('__') && isLeafType(getNamedType(v.type)) && !required(v) && v.deprecationReason == null);
  const id = f.find(([k]) => k === 'id');
  const rest = f.filter(([k]) => k !== 'id').sort(([a], [b]) => (NICE.indexOf(a) < 0 ? 99 : NICE.indexOf(a)) - (NICE.indexOf(b) < 0 ? 99 : NICE.indexOf(b)));
  const names = [...(id ? ['id'] : []), ...rest.slice(0, n).map(([k]) => k)];
  return names.length ? names.join(' ') : '__typename';
}

const hasId = (type: GraphQLNamedType): boolean => !!fieldsOf(type).id;

/** A value for an argument the tour prepares: text, a number, the first value of an enum, an input's required fields. */
export function exampleValue(type: GraphQLInputType, id: string | null, depth = 0): unknown {
  const t = isNonNullType(type) ? type.ofType : type;
  if (isListType(t)) return [exampleValue(t.ofType, id, depth + 1)];
  if (isEnumType(t)) return t.getValues()[0]?.value ?? null;
  if (isInputObjectType(t)) {
    if (depth > 2) return {};
    const o: Record<string, unknown> = {};
    for (const [k, f] of Object.entries(t.getFields())) if (isNonNullType(f.type) && defaultOf(f) === undefined) o[k] = exampleValue(f.type, id, depth + 1);
    return o;
  }
  switch (t.name) {
    case 'ID':
      return id ?? '';
    case 'Int':
      return 1;
    case 'Float':
      return 1.5;
    case 'Boolean':
      return false;
    default:
      return 'First visit';
  }
}

const GENTLE = [/^add/i, /^(create|post|submit|log|record|comment|note)/i, /^(set|update|upsert|rename|tag|attach|link)/i];
const HARSH = /^(delete|remove|purge|cancel|refund|destroy|archive|drop|reset|clear|revoke|ban|kill|wipe|void|close|disable|terminate|unlink|detach)/i;

/** The gentlest mutation: one that only adds, else creates, else sets; never one that removes or cancels. */
export function gentlestMutation(schema: GraphQLSchema): GraphQLField<unknown, unknown> | null {
  const all = Object.values(fieldsOf(schema.getMutationType())).filter((f) => !HARSH.test(f.name) && f.deprecationReason == null);
  const scored = all.map((f) => ({ f, rank: GENTLE.findIndex((r) => r.test(f.name)) }));
  const ok = scored.filter((x) => x.rank >= 0).sort((a, b) => a.rank - b.rank || required(a.f) - required(b.f) || a.f.name.length - b.f.name.length);
  return ok[0]?.f ?? null;
}

/** The six stops this schema allows, each its operation or why it's skipped. */
export function tourOf(schema: GraphQLSchema): TourStop[] {
  const q = fieldsOf(schema.getQueryType());
  const stops: TourStop[] = [];

  // 1. Who am I?
  const viewer = ['viewer', 'me', 'currentUser', 'whoami', 'self', 'myself'].map((n) => q[n]).find((f) => f && !required(f) && isObjectType(getNamedType(f.type)));
  stops.push(
    viewer
      ? { id: 'viewer', n: 1, kind: 'query', title: 'Who am I?', why: `Ridestack found ${viewer.name}: ${String(viewer.type)} on ${schema.getQueryType()?.name}. An API that has one answers this first.`, operationName: 'TourWhoAmI', query: `query TourWhoAmI {\n  ${viewer.name} { ${scalarsFor(getNamedType(viewer.type))} }\n}\n` }
      : { id: 'viewer', n: 1, kind: 'query', title: 'Who am I?', why: 'No viewer or me field on Query: this stop is skipped.', skipped: 'no viewer or me' },
  );

  // 2. A first list: a connection with first, else a list with a limit, else a list without arguments.
  let listType: GraphQLNamedType | null = null;
  let listField: GraphQLField<unknown, unknown> | null = null;
  let listStop: TourStop | null = null;
  const fields = Object.values(q).filter((f) => !f.name.startsWith('_') && !required(f) && f.deprecationReason == null);
  const conn = fields.find((f) => connectionOf(getNamedType(f.type)) && f.args.some((a) => a.name === 'first'));
  if (conn) {
    const c = connectionOf(getNamedType(conn.type))!;
    listType = c.node;
    listField = conn;
    const inner = `${scalarsFor(c.node)}`;
    listStop = {
      id: 'list',
      n: 2,
      kind: 'query',
      title: 'A first list',
      why: `${conn.name} is a Relay connection: first: 5 is enough to see what ${article(c.node.name)} looks like.`,
      operationName: 'TourFirstList',
      query: c.via === 'edges' ? `query TourFirstList {\n  ${conn.name}(first: 5) {\n    edges { node { ${inner} } }\n    pageInfo { hasNextPage }\n  }\n}\n` : `query TourFirstList {\n  ${conn.name}(first: 5) { nodes { ${inner} } }\n}\n`,
      idPath: c.via === 'edges' ? [conn.name, 'edges', '*', 'node', 'id'] : [conn.name, 'nodes', '*', 'id'],
    };
  } else {
    const limited = fields.find((f) => isList(f.type) && isObjectType(getNamedType(f.type)) && f.args.some((a) => ['limit', 'first', 'take', 'top'].includes(a.name)));
    const plain = limited ?? fields.find((f) => isList(f.type) && isObjectType(getNamedType(f.type)) && !f.args.length);
    if (plain) {
      listType = getNamedType(plain.type);
      listField = plain;
      const arg = plain.args.find((a) => ['limit', 'first', 'take', 'top'].includes(a.name));
      const offset = plain.args.find((a) => ['offset', 'skip'].includes(a.name));
      const call = arg ? `(${arg.name}: 5${offset ? `, ${offset.name}: 0` : ''})` : '';
      listStop = {
        id: 'list',
        n: 2,
        kind: 'query',
        title: 'A first list',
        why: arg ? `No Relay connection; ${plain.name} takes ${arg.name}${offset ? ` and ${offset.name}` : ''}: ${arg.name}: 5 it is.` : `${plain.name} is a list: the first answer shows what ${article(listType.name)} looks like.`,
        operationName: 'TourFirstList',
        query: `query TourFirstList {\n  ${plain.name}${call} { ${scalarsFor(listType)} }\n}\n`,
        idPath: [plain.name, '*', 'id'],
      };
    }
  }
  if (listStop && listType && !hasId(listType)) delete listStop.idPath;
  stops.push(listStop ?? { id: 'list', n: 2, kind: 'query', title: 'A first list', why: 'No list on Query without required arguments: this stop is skipped.', skipped: 'no list' });

  // 3. Follow a link: an object field of the list's type, by the item's id when there is a lookup.
  let linkType: GraphQLNamedType | null = null;
  const lookup = listType ? Object.values(q).find((f) => getNamedType(f.type) === listType && !isList(f.type) && f.args.length >= 1 && required(f) === 1 && f.args.some((a) => isNonNullType(a.type) && getNamedType(a.type).name === 'ID')) : undefined;
  const link = listType
    ? Object.values(fieldsOf(listType))
        .filter((f) => !required(f) && f.deprecationReason == null && (isObjectType(getNamedType(f.type)) || isInterfaceType(getNamedType(f.type))) && !connectionOf(getNamedType(f.type)))
        // An object with an id (something to look up next) before a value (Money), one before a list.
        .sort((a, b) => Number(!hasId(getNamedType(a.type))) - Number(!hasId(getNamedType(b.type))) || Number(isList(a.type)) - Number(isList(b.type)))[0]
    : undefined;
  if (listType && link) {
    linkType = getNamedType(link.type);
    const linkSel = `${link.name} { ${scalarsFor(linkType, 2)} }`;
    if (lookup && listStop?.idPath) {
      const idArg = lookup.args.find((a) => isNonNullType(a.type) && getNamedType(a.type).name === 'ID')!;
      stops.push({
        id: 'link',
        n: 3,
        kind: 'query',
        title: 'Follow a link',
        why: `${article(listType.name, true)} points to its ${link.name}: one field, one more object. The id comes from stop 2.`,
        operationName: 'TourFollowALink',
        query: `query TourFollowALink($id: ID!) {\n  ${lookup.name}(${idArg.name}: $id) {\n    ${scalarsFor(listType, 2)}\n    ${linkSel}\n  }\n}\n`,
        needs: 'list',
        ...(hasId(linkType) ? { idPath: [lookup.name, link.name, ...(isList(link.type) ? ['*'] : []), 'id'] } : {}),
      });
    } else {
      const lf = listField!;
      const c = connectionOf(getNamedType(lf.type));
      const firstArg = lf.args.find((a) => ['first', 'limit', 'take', 'top'].includes(a.name));
      const wrap = (s: string): string => (c ? (c.via === 'edges' ? `edges { node { ${s} } }` : `nodes { ${s} }`) : s);
      const at = c ? (c.via === 'edges' ? [lf.name, 'edges', '*', 'node'] : [lf.name, 'nodes', '*']) : [lf.name, '*'];
      stops.push({
        id: 'link',
        n: 3,
        kind: 'query',
        title: 'Follow a link',
        why: `${article(listType.name, true)} points to its ${link.name}: one field, one more object.`,
        operationName: 'TourFollowALink',
        query: `query TourFollowALink {\n  ${lf.name}${firstArg ? `(${firstArg.name}: 1)` : ''} { ${wrap(`${scalarsFor(listType, 1)} ${linkSel}`)} }\n}\n`,
        ...(hasId(linkType) ? { idPath: [...at, link.name, ...(isList(link.type) ? ['*'] : []), 'id'] } : {}),
      });
    }
  } else stops.push({ id: 'link', n: 3, kind: 'query', title: 'Follow a link', why: listType ? `${listType.name} points to no other object: this stop is skipped.` : 'No list to start from: this stop is skipped.', skipped: 'no link' });

  // 4. One by its id: the Node interface.
  const node = q.node;
  const nodeIface = node ? getNamedType(node.type) : null;
  const target = [linkType, listType].find((t): t is GraphQLNamedType => !!t && isObjectType(t) && !!nodeIface && t.getInterfaces().some((i) => i.name === nodeIface.name));
  const from = target && target === linkType && stops[2].idPath ? 'link' : target && listStop?.idPath ? 'list' : null;
  if (node && nodeIface && isInterfaceType(nodeIface) && target && from) {
    stops.push({
      id: 'node',
      n: 4,
      kind: 'query',
      title: 'One by its id',
      why: `The ${nodeIface.name} interface: any object by its id. … on ${target.name} reads the fields of the type it turns out to be.`,
      operationName: 'TourOneById',
      query: `query TourOneById($id: ID!) {\n  node(id: $id) {\n    __typename\n    ... on ${target.name} { ${scalarsFor(target)} }\n  }\n}\n`,
      needs: from,
    });
  } else stops.push({ id: 'node', n: 4, kind: 'query', title: 'One by its id', why: node ? 'No object read so far implements Node: this stop is skipped.' : 'No Node interface: this stop is skipped.', skipped: 'no node' });

  // 5. Watch it live.
  const subs = Object.values(fieldsOf(schema.getSubscriptionType()));
  const sub = subs.find((f) => !required(f)) ?? subs.find((f) => required(f) === 1 && f.args.some((a) => isNonNullType(a.type) && getNamedType(a.type).name === 'ID'));
  if (sub) {
    const named = getNamedType(sub.type);
    const sel = isLeafType(named) ? '' : ` { ${isUnionType(named) ? '__typename' : scalarsFor(named)} }`;
    const idArg = required(sub) ? sub.args.find((a) => isNonNullType(a.type))! : null;
    stops.push({
      id: 'live',
      n: 5,
      kind: 'subscription',
      title: 'Watch it live',
      why: `${subs.length} ${subs.length === 1 ? 'subscription' : 'subscriptions'}. Ridestack listens for ${LIVE_SECONDS} seconds, then closes.`,
      operationName: 'TourWatchItLive',
      query: idArg ? `subscription TourWatchItLive($id: ID!) {\n  ${sub.name}(${idArg.name}: $id)${sel}\n}\n` : `subscription TourWatchItLive {\n  ${sub.name}${sel}\n}\n`,
      ...(idArg ? { needs: 'list' as const } : {}),
    });
  } else stops.push({ id: 'live', n: 5, kind: 'subscription', title: 'Watch it live', why: 'No subscription in this schema: this stop is skipped.', skipped: 'no subscription' });

  // 6. Change something, on DEV: prepared, never run.
  const m = gentlestMutation(schema);
  if (m) {
    const req = m.args.filter((a) => isNonNullType(a.type) && defaultOf(a) === undefined);
    const named = getNamedType(m.type);
    const sel = isLeafType(named) ? '' : ` { ${isUnionType(named) ? '__typename' : scalarsFor(named, 2)} }`;
    const vars = req.map((a) => `$${a.name}: ${String(a.type)}`).join(', ');
    const call = req.length ? `(${req.map((a) => `${a.name}: $${a.name}`).join(', ')})` : '';
    const usesId = req.some((a) => getNamedType(a.type).name === 'ID');
    stops.push({
      id: 'change',
      n: 6,
      kind: 'mutation',
      title: 'Change something, on DEV',
      why: `The gentlest mutation Ridestack found: ${m.name}${/^add/i.test(m.name) ? ' only adds' : ''}. Prepared here, run by you.`,
      operationName: 'TourChangeSomething',
      query: `mutation TourChangeSomething${vars ? `(${vars})` : ''} {\n  ${m.name}${call}${sel}\n}\n`,
      variables: Object.fromEntries(req.map((a) => [a.name, exampleValue(a.type, null)])),
      ...(usesId && listStop?.idPath ? { needs: 'list' as const } : {}),
    });
  } else stops.push({ id: 'change', n: 6, kind: 'mutation', title: 'Change something, on DEV', why: 'No mutation that only adds: this stop is skipped.', skipped: 'no gentle mutation' });
  return stops;
}

function article(name: string, capital = false): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  const a = /^[aeiou]/.test(words) ? 'an' : 'a';
  return `${capital ? a[0].toUpperCase() + a.slice(1) : a} ${words}`;
}

/** The id at a path of an answer's data ("*": the first item of a list); null when it isn't there. */
export function idFrom(data: unknown, path: readonly string[]): string | null {
  let at: unknown = data;
  for (const k of path) {
    if (k === '*') {
      if (!Array.isArray(at)) return null;
      at = at.find((x) => x !== null && x !== undefined);
    } else if (at && typeof at === 'object' && !Array.isArray(at)) at = (at as Record<string, unknown>)[k];
    else return null;
  }
  return typeof at === 'string' || typeof at === 'number' ? String(at) : null;
}

/**
 * A stop's answer in a line: "5 items · ORD-10495 · PAID, ORD-10494 · PAID…" for a list, the
 * first scalars of an object otherwise; ids left out, they read badly.
 */
export function summaryOf(data: unknown, max = 140): string {
  const leaves = (o: unknown, n = 3): string[] => {
    if (o === null || o === undefined) return [];
    if (typeof o !== 'object') return [String(o)];
    if (Array.isArray(o)) return o.length ? leaves(o[0], n) : [];
    const out: string[] = [];
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (out.length >= n) break;
      if (k === 'id' || k === '__typename' || k === 'cursor' || k === 'pageInfo') continue;
      if (v !== null && typeof v === 'object') out.push(...leaves(v, n - out.length));
      else if (v !== null && v !== undefined) out.push(String(v));
    }
    return out;
  };
  const list = (o: unknown): unknown[] | null => {
    if (Array.isArray(o)) return o;
    if (!o || typeof o !== 'object') return null;
    const r = o as Record<string, unknown>;
    if (Array.isArray(r.edges)) return r.edges.map((e) => (e && typeof e === 'object' ? (e as Record<string, unknown>).node : e));
    if (Array.isArray(r.nodes)) return r.nodes;
    for (const v of Object.values(r)) {
      const l = list(v);
      if (l) return l;
    }
    return null;
  };
  const top = data && typeof data === 'object' ? Object.values(data as Record<string, unknown>)[0] : data;
  const items = list(top);
  let text: string;
  if (items) {
    const shown = items.slice(0, 3).map((x) => leaves(x, 2).join(' · ')).filter(Boolean);
    text = `${items.length} ${items.length === 1 ? 'item' : 'items'}${shown.length ? ` · ${shown.join(', ')}${items.length > 3 ? '…' : ''}` : ''}`;
  } else {
    const t = top && typeof top === 'object' ? (top as Record<string, unknown>).__typename : undefined;
    text = [typeof t === 'string' ? `a ${t}` : '', ...leaves(top, 4)].filter(Boolean).join(' · ') || 'null';
  }
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A stop's variables: its own, $id from the stop it needs (and every ID argument it has). */
export function stopVariables(stop: TourStop, ids: Partial<Record<TourStopId, string>>, schema?: GraphQLSchema): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(stop.variables ?? {}) };
  const id = stop.needs ? ids[stop.needs] : undefined;
  if (stop.kind === 'mutation' && schema && id) {
    const m = fieldsOf(schema.getMutationType());
    for (const f of Object.values(m)) {
      if (!stop.query?.includes(`  ${f.name}(`)) continue;
      for (const a of f.args) if (getNamedType(a.type).name === 'ID' && a.name in out) out[a.name] = id;
    }
  } else if (stop.needs && id !== undefined) out.id = id;
  return out;
}

/** Whether a stop can run now: not skipped, not the mutation, and its id known when it needs one. */
export function stopReady(stop: TourStop, ids: Partial<Record<TourStopId, string>>): boolean {
  if (stop.skipped || stop.kind === 'mutation') return false;
  return !stop.needs || ids[stop.needs] !== undefined;
}

// ─── Coverage ────────────────────────────────────────────────────────────────────────────────

export interface CoverageData {
  query: string[];
  mutation: string[];
  subscription: string[];
  types: string[];
}

export const EMPTY_COVERAGE: CoverageData = { query: [], mutation: [], subscription: [], types: [] };

export interface CoverageLine {
  kind: 'query' | 'mutation' | 'subscription';
  total: number;
  done: number;
  /** The root fields tried, in the schema's order. */
  tried: string[];
  /** Not tried yet. */
  left: string[];
}

export interface CoverageView {
  lines: CoverageLine[];
  types: { seen: number; total: number };
}

/** The object and interface types a schema has (the tour's "types seen of"). */
export function countableTypes(schema: GraphQLSchema): string[] {
  return Object.values(schema.getTypeMap())
    .filter((t) => (isObjectType(t) || isInterfaceType(t)) && !t.name.startsWith('__'))
    .map((t) => t.name);
}

/** What the coverage ticket shows: per line of the schema, the root fields tried of all; the types seen. */
export function coverageOf(schema: GraphQLSchema, data: CoverageData): CoverageView {
  const roots = { query: schema.getQueryType(), mutation: schema.getMutationType(), subscription: schema.getSubscriptionType() };
  const lines = (['query', 'mutation', 'subscription'] as const).map((kind) => {
    const names = Object.keys(fieldsOf(roots[kind])).filter((n) => !n.startsWith('_'));
    const tried = names.filter((n) => data[kind].includes(n));
    return { kind, total: names.length, done: tried.length, tried, left: names.filter((n) => !data[kind].includes(n)) };
  });
  const all = new Set(countableTypes(schema));
  return { lines, types: { seen: data.types.filter((t) => all.has(t)).length, total: all.size } };
}

/** What an operation punches: its root fields, and every object type it reads (fragments spread). */
export function punchesOf(schema: GraphQLSchema, doc: DocumentNode, operationName?: string): { kind: 'query' | 'mutation' | 'subscription'; fields: string[]; types: string[] } | null {
  const ops = doc.definitions.filter((d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION);
  const op = operationName ? ops.find((o) => o.name?.value === operationName) : ops.length === 1 ? ops[0] : undefined;
  if (!op) return null;
  const root = op.operation === 'query' ? schema.getQueryType() : op.operation === 'mutation' ? schema.getMutationType() : schema.getSubscriptionType();
  if (!root) return null;
  const fragments = new Map(doc.definitions.filter((d): d is FragmentDefinitionNode => d.kind === Kind.FRAGMENT_DEFINITION).map((f) => [f.name.value, f]));
  const types = new Set<string>([root.name]);
  const fields = new Set<string>();
  const walk = (type: GraphQLNamedType, set: SelectionSetNode | undefined, top: boolean, seen: Set<string>): void => {
    for (const s of set?.selections ?? []) {
      if (s.kind === Kind.FIELD) {
        const f = fieldsOf(type)[s.name.value];
        if (!f) continue;
        if (top) fields.add(s.name.value);
        const named = getNamedType(f.type);
        if (isObjectType(named) || isInterfaceType(named)) types.add(named.name);
        if (s.selectionSet) walk(named, s.selectionSet, false, seen);
      } else if (s.kind === Kind.INLINE_FRAGMENT) {
        const t = s.typeCondition ? schema.getType(s.typeCondition.name.value) : type;
        if (t && s.typeCondition) types.add(t.name);
        if (t) walk(t, s.selectionSet, top, seen);
      } else if (!seen.has(s.name.value)) {
        const frag = fragments.get(s.name.value);
        const t = frag ? schema.getType(frag.typeCondition.name.value) : null;
        if (frag && t) {
          types.add(t.name);
          walk(t, frag.selectionSet, top, new Set([...seen, s.name.value]));
        }
      }
    }
  };
  walk(root, op.selectionSet, true, new Set());
  return { kind: op.operation, fields: [...fields], types: [...types].filter((t) => !t.startsWith('__')) };
}

/** The coverage after an operation tried: kept sorted, each name once. */
export function punch(data: CoverageData, p: { kind: 'query' | 'mutation' | 'subscription'; fields: string[]; types: string[] }): CoverageData {
  const add = (a: string[], b: string[]): string[] => [...new Set([...a, ...b])].sort().slice(0, 5000);
  return { ...data, [p.kind]: add(data[p.kind], p.fields), types: add(data.types, p.types) };
}

/** Coverage read back from disk, checked. */
export function checkCoverage(v: unknown): CoverageData {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const list = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').slice(0, 5000) : []);
  return { query: list(o.query), mutation: list(o.mutation), subscription: list(o.subscription), types: list(o.types) };
}
