// A GraphQL answer read (decision 9A): HTTP and GraphQL told apart (200 with errors is Partial,
// never a misleading green), each error with its path and lines, the Table view (a Relay
// connection's edges flattened into rows), and Load all pages: the connection to follow, the
// variable its `after` reads, the pages merged as text so big numbers keep every digit.
// Pure: it takes the answer as text and its exact JSON tree (shared/jsonText.ts parses it;
// tests import both directly).
import type { DocumentNode, FieldNode, OperationDefinitionNode, SelectionSetNode } from 'graphql';
import type { JsonNode, JsonPathStep } from './jsonText';
import type { SqlResultColumn, SqlValue } from './types';

export type Verdict = 'complete' | 'partial' | 'failed';

export interface GqlErrorInfo {
  message: string;
  path?: JsonPathStep[];
  locations?: { line: number; column: number }[];
  /** extensions.code. */
  code?: string;
  /** extensions, as JSON text. */
  extensions?: string;
}

export interface VerdictInfo {
  verdict: Verdict;
  status: number;
  httpOk: boolean;
  /** The answer is JSON. */
  json: boolean;
  hasData: boolean;
  errors: GqlErrorInfo[];
  title: string;
  detail: string;
}

function member(node: JsonNode | null | undefined, key: string): JsonNode | undefined {
  return node?.kind === 'object' ? node.members?.find((m) => m.key === key)?.value : undefined;
}

/** A small value as JavaScript (an error, its path): JSON.parse of its slice. */
function valueOf(text: string, node: JsonNode | undefined): unknown {
  if (!node) return undefined;
  try {
    return JSON.parse(text.slice(node.start, node.end)) as unknown;
  } catch {
    return undefined;
  }
}

/** The errors of an answer, read one by one (a malformed one keeps its message). */
export function errorsOf(text: string, root: JsonNode | null): GqlErrorInfo[] {
  const list = member(root, 'errors');
  if (list?.kind !== 'array') return [];
  return (list.items ?? []).map((item) => {
    const message = valueOf(text, member(item, 'message'));
    const path = valueOf(text, member(item, 'path'));
    const locations = valueOf(text, member(item, 'locations'));
    const extensionsNode = member(item, 'extensions');
    const code = valueOf(text, member(extensionsNode, 'code'));
    return {
      message: typeof message === 'string' ? message : text.slice(item.start, item.end).slice(0, 500),
      ...(Array.isArray(path) ? { path: path.filter((p): p is string | number => typeof p === 'string' || typeof p === 'number') } : {}),
      ...(Array.isArray(locations)
        ? { locations: locations.filter((l): l is { line: number; column: number } => !!l && typeof l === 'object' && typeof (l as { line?: unknown }).line === 'number').map((l) => ({ line: l.line, column: l.column ?? 1 })) }
        : {}),
      ...(typeof code === 'string' ? { code } : {}),
      ...(extensionsNode ? { extensions: text.slice(extensionsNode.start, extensionsNode.end) } : {}),
    };
  });
}

/** The verdict of an answer: Complete, Partial (data and errors), Failed (no data). */
export function verdictOf(status: number, contentType: string, text: string, root: JsonNode | null): VerdictInfo {
  const httpOk = status >= 200 && status < 300;
  if (!root || root.kind !== 'object') {
    return {
      verdict: 'failed',
      status,
      httpOk,
      json: false,
      hasData: false,
      errors: [],
      title: httpOk ? 'Not a GraphQL answer' : `HTTP ${status}`,
      detail: /html/i.test(contentType) ? 'The server answered with a web page, not JSON: is this the API’s address?' : text.trim() ? 'The server’s answer isn’t JSON.' : 'The server’s answer is empty.',
    };
  }
  const data = member(root, 'data');
  const hasData = !!data && data.kind === 'object';
  const errors = errorsOf(text, root);
  const n = errors.length;
  const plural = n === 1 ? 'an error' : `${n} errors`;
  if (hasData && !n) {
    return { verdict: 'complete', status, httpOk, json: true, hasData, errors, title: 'Complete', detail: httpOk ? 'Every field answered.' : `Every field answered, with HTTP ${status}.` };
  }
  if (hasData && n) {
    return { verdict: 'partial', status, httpOk, json: true, hasData, errors, title: 'Partial', detail: `HTTP ${status}, data with ${plural}: some fields are missing or null.` };
  }
  if (n) {
    return { verdict: 'failed', status, httpOk, json: true, hasData, errors, title: 'Failed', detail: `${httpOk ? `HTTP ${status} but` : `HTTP ${status},`} no data: ${errors[0].message}` };
  }
  return { verdict: 'failed', status, httpOk, json: true, hasData, errors, title: 'Failed', detail: httpOk ? 'Neither data nor errors in the answer.' : `HTTP ${status}, with neither data nor errors.` };
}

/** The JSON path of an error's path, as the tree names it ($.data.orders[2].total). */
export function errorJsonPath(error: GqlErrorInfo): JsonPathStep[] | null {
  return error.path ? ['data', ...error.path] : null;
}

// ─── The Table view ─────────────────────────────────────────────────────────────────────────

export interface ResultTable {
  /** Where the list is in the answer (["data", "orders", "edges"]). */
  path: JsonPathStep[];
  /** "orders", "orders · edges.node". */
  label: string;
  /** A Relay connection's edges or nodes: each row is a node. */
  connection: boolean;
  columns: SqlResultColumn[];
  rows: SqlValue[][];
}

function nodeAt(root: JsonNode, steps: readonly JsonPathStep[]): JsonNode | undefined {
  let n: JsonNode | undefined = root;
  for (const s of steps) {
    if (!n) return undefined;
    n = typeof s === 'number' ? n.items?.[s] : n.members?.find((m) => m.key === s)?.value;
  }
  return n;
}

interface ListCandidate {
  path: JsonPathStep[];
  items: JsonNode[];
  connection: boolean;
  depth: number;
}

/** A connection's list: its edges' nodes, or its nodes. */
function connectionItems(node: JsonNode): { items: JsonNode[]; path: JsonPathStep[] } | null {
  if (node.kind !== 'object') return null;
  const edges = member(node, 'edges');
  if (edges?.kind === 'array') {
    const items = (edges.items ?? []).map((e) => member(e, 'node') ?? e);
    return { items, path: ['edges'] };
  }
  const nodes = member(node, 'nodes');
  if (nodes?.kind === 'array') return { items: nodes.items ?? [], path: ['nodes'] };
  return null;
}

function findLists(node: JsonNode, path: JsonPathStep[], depth: number, out: ListCandidate[]): void {
  if (depth > 6) return;
  if (node.kind === 'array') {
    out.push({ path, items: node.items ?? [], connection: false, depth });
    return;
  }
  if (node.kind !== 'object') return;
  const conn = connectionItems(node);
  // A connection: with its pageInfo, or edges whose items each hold a node.
  const edgesOfNodes = conn?.path[0] === 'edges' && (member(node, 'edges')?.items ?? []).every((e) => member(e, 'node') !== undefined);
  if (conn && (member(node, 'pageInfo') !== undefined || edgesOfNodes)) {
    out.push({ path: [...path, ...conn.path], items: conn.items, connection: true, depth });
    return;
  }
  for (const m of node.members ?? []) findLists(m.value, [...path, m.key], depth + 1, out);
}

const CELL_CUT = 2000;

function cellOf(text: string, node: JsonNode): SqlValue {
  switch (node.kind) {
    case 'null':
      return null;
    case 'boolean':
      return text.slice(node.start, node.end) === 'true';
    case 'number':
      // As written: 9007199254740993 keeps every digit.
      return text.slice(node.start, node.end);
    case 'string': {
      try {
        return JSON.parse(text.slice(node.start, node.end)) as string;
      } catch {
        return text.slice(node.start + 1, node.end - 1);
      }
    }
    default:
      return text.slice(node.start, Math.min(node.end, node.start + CELL_CUT));
  }
}

function flatten(text: string, node: JsonNode, prefix: string, depth: number, into: Map<string, { node: JsonNode }>): void {
  if (node.kind === 'object' && depth < 3) {
    for (const m of node.members ?? []) flatten(text, m.value, prefix ? `${prefix}.${m.key}` : m.key, depth + 1, into);
    return;
  }
  into.set(prefix || 'value', { node });
}

/** The answer's main list as rows: the longest list (a connection's nodes counting as one), its leaves as columns. */
export function tableOf(text: string, root: JsonNode | null): ResultTable | null {
  const data = member(root, 'data');
  if (!data || data.kind !== 'object') return null;
  const lists: ListCandidate[] = [];
  findLists(data, ['data'], 0, lists);
  let rowsOf: JsonNode[];
  let pick: ListCandidate | undefined;
  if (lists.length) {
    pick = [...lists].sort((a, b) => b.items.length - a.items.length || a.depth - b.depth)[0];
    rowsOf = pick.items;
  } else {
    // An object: one row of its leaves.
    const first = data.members?.[0];
    if (!first) return null;
    pick = { path: ['data', first.key], items: [first.value], connection: false, depth: 1 };
    rowsOf = [first.value];
  }
  const order: string[] = [];
  const numeric = new Map<string, boolean>();
  const flat = rowsOf.map((item) => {
    const cells = new Map<string, { node: JsonNode }>();
    flatten(text, item, '', 0, cells);
    for (const [k, v] of cells) {
      if (!numeric.has(k)) {
        order.push(k);
        numeric.set(k, true);
      }
      if (v.node.kind !== 'number' && v.node.kind !== 'null') numeric.set(k, false);
    }
    return cells;
  });
  const columns: SqlResultColumn[] = order.map((name) => ({ name, ...(numeric.get(name) ? { type: 'numeric' } : {}) }));
  const rows = flat.map((cells) => order.map((k) => (cells.has(k) ? cellOf(text, cells.get(k)!.node) : null)));
  const label = pick.path.slice(1).filter((s) => typeof s === 'string').join('.') + (pick.connection && pick.path[pick.path.length - 1] === 'edges' ? '.node' : '');
  return { path: pick.path, label, connection: pick.connection, columns, rows };
}

/** How the result opens: the Table for a list, the Tree for an object. */
export function defaultResultView(table: ResultTable | null): 'table' | 'tree' {
  return table && (table.rows.length !== 1 || table.connection) ? 'table' : 'tree';
}

// ─── Load all pages ─────────────────────────────────────────────────────────────────────────

export interface PagedConnection {
  /** Where the connection object is (["data", "orders"]). */
  path: JsonPathStep[];
  /** Its response keys from the root (["orders"]): the field in the document. */
  keys: string[];
  hasNextPage: boolean;
  endCursor: string | null;
  items: number;
}

/** The connections an answer holds outside any list, with their pageInfo read. */
export function pagedConnections(text: string, root: JsonNode | null): PagedConnection[] {
  const data = member(root, 'data');
  const out: PagedConnection[] = [];
  const walk = (node: JsonNode, keys: string[]): void => {
    if (node.kind !== 'object' || keys.length > 6) return;
    const pageInfo = member(node, 'pageInfo');
    const conn = connectionItems(node);
    if (pageInfo && conn) {
      const has = valueOf(text, member(pageInfo, 'hasNextPage'));
      const cursor = valueOf(text, member(pageInfo, 'endCursor'));
      out.push({ path: ['data', ...keys], keys, hasNextPage: has === true, endCursor: typeof cursor === 'string' ? cursor : null, items: conn.items.length });
      return;
    }
    for (const m of node.members ?? []) walk(m.value, [...keys, m.key]);
  };
  if (data) walk(data, []);
  return out;
}

function fieldByKeys(op: OperationDefinitionNode, keys: readonly string[]): FieldNode | undefined {
  let set: SelectionSetNode | undefined = op.selectionSet;
  let field: FieldNode | undefined;
  for (const k of keys) {
    field = set?.selections.find((s): s is FieldNode => s.kind === 'Field' && (s.alias?.value ?? s.name.value) === k);
    if (!field) return undefined;
    set = field.selectionSet;
  }
  return field;
}

function selects(field: FieldNode, path: readonly string[]): boolean {
  let set: SelectionSetNode | undefined = field.selectionSet;
  for (const k of path) {
    const f: FieldNode | undefined = set?.selections.find((s): s is FieldNode => s.kind === 'Field' && s.name.value === k);
    if (!f) return false;
    set = f.selectionSet;
  }
  return true;
}

export type PagingPlan =
  | { ok: true; connection: PagedConnection; variable: string; direction: 'after' }
  | { ok: false; reason: string };

/**
 * What Load all pages follows: the answer's first connection with a next page, read again with its
 * `after` variable set to the end cursor. Said plainly when the operation can't be paged as written.
 */
export function pagingPlan(doc: DocumentNode, operationName: string | undefined, text: string, root: JsonNode | null): PagingPlan {
  const conns = pagedConnections(text, root);
  if (!conns.length) return { ok: false, reason: 'No Relay connection with its pageInfo in the answer.' };
  const ops = doc.definitions.filter((d): d is OperationDefinitionNode => d.kind === 'OperationDefinition');
  const op = operationName ? ops.find((o) => o.name?.value === operationName) : ops.length === 1 ? ops[0] : undefined;
  if (!op) return { ok: false, reason: 'Say which operation to page.' };
  if (op.operation !== 'query') return { ok: false, reason: 'Only a query is paged.' };
  const withNext = conns.find((c) => c.hasNextPage) ?? conns[0];
  const field = fieldByKeys(op, withNext.keys);
  if (!field) return { ok: false, reason: 'The connection isn’t a field of the operation itself (a fragment).' };
  const pageInfo = field.selectionSet?.selections.find((s): s is FieldNode => s.kind === 'Field' && s.name.value === 'pageInfo');
  if (!pageInfo || !selects(field, ['pageInfo', 'hasNextPage']) || !selects(field, ['pageInfo', 'endCursor'])) {
    return { ok: false, reason: `Ask for pageInfo { hasNextPage endCursor } on ${withNext.keys.join('.')}.` };
  }
  const after = field.arguments?.find((a) => a.name.value === 'after');
  if (!after || after.value.kind !== 'Variable') {
    return { ok: false, reason: `Give ${withNext.keys[withNext.keys.length - 1]} an after: $after argument: Ridestack sets it for each page.` };
  }
  if (!withNext.hasNextPage) return { ok: false, reason: 'This is the last page.' };
  return { ok: true, connection: withNext, variable: after.value.name.value, direction: 'after' };
}

/** The variables of the next page: the operation's, with `after` set to the end cursor. */
export function nextPageVariables(variables: string, variable: string, cursor: string): string {
  let value: Record<string, unknown> = {};
  try {
    const parsed = variables.trim() ? (JSON.parse(variables) as unknown) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed as Record<string, unknown>;
  } catch {
    // Checked before the first page.
  }
  return JSON.stringify({ ...value, [variable]: cursor });
}

export interface PageText {
  text: string;
  root: JsonNode;
}

/**
 * The pages as one answer: the first page's text, the connection's list holding every page's
 * items, its pageInfo the last page's. Built from the texts: every number stays as written.
 */
export function mergePages(pages: readonly PageText[], connectionPath: readonly JsonPathStep[]): string | null {
  if (!pages.length) return null;
  const first = pages[0];
  const conn = nodeAt(first.root, connectionPath);
  if (!conn || conn.kind !== 'object') return null;
  const listKey = member(conn, 'edges')?.kind === 'array' ? 'edges' : member(conn, 'nodes')?.kind === 'array' ? 'nodes' : null;
  if (!listKey) return null;
  const items: string[] = [];
  let lastPageInfo: string | null = null;
  for (const p of pages) {
    const c = nodeAt(p.root, connectionPath);
    const list = member(c, listKey);
    for (const it of list?.items ?? []) items.push(p.text.slice(it.start, it.end));
    const pi = member(c, 'pageInfo');
    if (pi) lastPageInfo = p.text.slice(pi.start, pi.end);
  }
  const list = member(conn, listKey)!;
  const pi = member(conn, 'pageInfo');
  const edits: { from: number; to: number; insert: string }[] = [{ from: list.start, to: list.end, insert: `[${items.join(',')}]` }];
  if (pi && lastPageInfo !== null) edits.push({ from: pi.start, to: pi.end, insert: lastPageInfo });
  let out = first.text;
  for (const e of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

/** How many items a connection holds in an answer. */
export function connectionCount(root: JsonNode, connectionPath: readonly JsonPathStep[]): number {
  const c = nodeAt(root, connectionPath);
  return c ? (connectionItems(c)?.items.length ?? 0) : 0;
}

// ─── Server-Timing ──────────────────────────────────────────────────────────────────────────

/** A Server-Timing header's entries (`db;dur=53, app;dur=47.2;desc="App"`). */
export function parseServerTiming(header: string | null | undefined): { name: string; dur?: number; desc?: string }[] {
  if (!header) return [];
  return header
    .split(',')
    .map((part) => {
      const [name, ...params] = part.split(';').map((s) => s.trim());
      const entry: { name: string; dur?: number; desc?: string } = { name };
      for (const p of params) {
        const [k, v = ''] = p.split('=').map((s) => s.trim());
        if (k === 'dur' && Number.isFinite(Number(v))) entry.dur = Number(v);
        if (k === 'desc') entry.desc = v.replace(/^"|"$/g, '');
      }
      return entry;
    })
    .filter((e) => e.name);
}
