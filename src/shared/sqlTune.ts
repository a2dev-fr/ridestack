// Optimize (lot ① of « Optimiser une requête SQL avec l'assistant », decisions 2A, 5A, 8A, 10A):
// Ridestack's own rules on a query's whole estimated plan, SQL Server's SHOWPLAN_XML or
// PostgreSQL's EXPLAIN (VERBOSE, FORMAT JSON), with the facts main read beside it (the tables'
// columns, indexes and keys, their statistics, work_mem). It gives the plan as a route (the
// operators from where rows are read to what the query gives, each with its part of the cost)
// and the findings, each pointing at its operator, with its evidence from the plan and, for an
// index, the change for the Model's migration ticket (its size, the writes it costs). Works
// without any assistant, offline, on PROD: nothing leaves Ridestack. Pure
// (tests/sqlTune.test.mjs).
import type {
  SqlEngine,
  SqlIndex,
  SqlModelChange,
  SqlTuneFacts,
  SqlTuneFinding,
  SqlTuneIndex,
  SqlTuneOperator,
  SqlTuneRule,
  SqlTuneTableFacts,
} from './types';

// ─── Words ─────────────────────────────────────────────────────────────────────────────────

/** 1.2 M, 38.2 K, 1,820. */
export function compact(n: number): string {
  const r = (x: number, big: boolean): string => (big ? String(Math.round(x)) : x.toFixed(1).replace(/\.0$/, ''));
  if (n >= 1e6) return `${r(n / 1e6, n >= 1e7)} M`;
  if (n >= 1e4) return `${r(n / 1e3, n >= 1e5)} K`;
  return Math.round(n).toLocaleString('en-US');
}

const rowsWord = (n: number): string => `${compact(n)} row${Math.round(n) === 1 ? '' : 's'}`;
const pct = (x: number): string => `${Math.round(x * 100)}%`;

// ─── The query's fingerprint ───────────────────────────────────────────────────────────────

/** The text without comments, its literals as ?, lower case, one space: the same query with other values matches. */
export function normalizeQuery(text: string): string {
  return text
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/N?'(?:[^']|'')*'/g, '?')
    .replace(/\b\d+(?:\.\d+)?\b/g, '?')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/;$/, '')
    .trim()
    .toLowerCase();
}

/** A short hash of the normalized text (FNV-1a, twice 32 bits). */
export function queryFingerprint(text: string): string {
  const s = normalizeQuery(text);
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193 ^ 0x2f) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

// ─── A plan, whichever engine ──────────────────────────────────────────────────────────────

interface ColRef {
  alias?: string;
  database?: string;
  schema?: string;
  table?: string;
  column: string;
}

/** A column a predicate wraps: in a function (DATEDIFF, ::date), or converted where the query didn't say. */
interface Wrapped {
  column: ColRef;
  /** The function, lower case ("datediff", "date"), or "" for a conversion alone. */
  func: string;
  implicit: boolean;
}

interface Warning {
  kind: 'spill' | 'noJoinPredicate' | 'convert';
  text: string;
}

interface FilterKey {
  column: ColRef;
  equality: boolean;
}

interface SortKey {
  column: ColRef;
  descending: boolean;
}

interface PlanTable {
  database?: string;
  schema?: string;
  name: string;
  alias?: string;
}

interface PNode {
  name: string;
  on: string;
  /** Rows out per execution. */
  rows: number;
  execs: number;
  /** Rows read per execution, for a read of a table or an index. */
  read?: number;
  width?: number;
  /** Cost of the node and what is below it. */
  cost: number;
  table?: PlanTable;
  index?: string;
  kind: 'scan' | 'seek' | 'lookup' | 'join' | 'sort' | 'hash' | 'limit' | 'other';
  /** A cartesian join: no condition at all. */
  noCondition?: boolean;
  predicates: string[];
  filterKeys: FilterKey[];
  sortKeys: SortKey[];
  wrapped: Wrapped[];
  joinPairs: [ColRef, ColRef][];
  /** Columns it hands on (SQL Server's OutputList; PostgreSQL's Output). */
  outputs: ColRef[];
  warnings: Warning[];
  /** PostgreSQL's Sort Method, when the plan was run. */
  sortMethod?: string;
  children: PNode[];
  /** Index in the route, once flattened. */
  at?: number;
}

interface MissingIndex {
  impact: number;
  database?: string;
  schema: string;
  table: string;
  equality: string[];
  inequality: string[];
  include: string[];
}

interface Plan {
  engine: SqlEngine;
  root: PNode | null;
  cost?: number;
  rowsOut?: number;
  missing: MissingIndex[];
  /** Plan-level warnings (SQL Server's PlanAffectingConvert). */
  warnings: Warning[];
  /** SQL Server's OptimizerStatsUsage: the statistics the plan was built from. */
  stats: { schema: string; table: string; name: string; updated?: string; modified: number }[];
}

const unbracket = (s: string | undefined): string | undefined => {
  if (s?.startsWith('[') && s.endsWith(']')) return s.slice(1, -1).replaceAll(']]', ']');
  if (s?.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).replaceAll('""', '"');
  return s;
};
const num = (v: string | number | undefined): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

// ─── SQL Server: SHOWPLAN_XML ──────────────────────────────────────────────────────────────

interface El {
  n: string;
  a: Record<string, string>;
  c: El[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()],
  );
}

/** The elements and attributes of an XML text (no text nodes: a showplan holds everything in attributes). */
export function parseXml(xml: string): El | null {
  const root: El = { n: '#', a: {}, c: [] };
  const stack: El[] = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (!m[2]) continue;
    const name = m[2].includes(':') ? m[2].slice(m[2].indexOf(':') + 1) : m[2];
    if (m[1]) {
      // Closing: up to its element (an unclosed one in between is closed with it).
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].n === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const a: Record<string, string> = {};
    const ar = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let x: RegExpExecArray | null;
    while ((x = ar.exec(m[3]))) a[x[1]] = decode(x[2] ?? x[3] ?? '');
    const el: El = { n: name, a, c: [] };
    stack[stack.length - 1].c.push(el);
    if (!m[4]) stack.push(el);
  }
  return root.c.length ? root : null;
}

/** The first element named so, depth first; `stop` names elements not to look into. */
function find(el: El, name: string, stop?: string): El | undefined {
  for (const c of el.c) {
    if (c.n === name) return c;
    if (stop && c.n === stop) continue;
    const f = find(c, name, stop);
    if (f) return f;
  }
  return undefined;
}

function findAll(el: El, name: string, stop?: string, out: El[] = []): El[] {
  for (const c of el.c) {
    if (c.n === name) out.push(c);
    if (stop && c.n === stop) continue;
    findAll(c, name, stop, out);
  }
  return out;
}

/** A RelOp's operators below it: the RelOps in its body, not those inside them. */
function childOps(el: El): El[] {
  const out: El[] = [];
  const walk = (e: El): void => {
    for (const c of e.c) {
      if (c.n === 'RelOp') out.push(c);
      else walk(c);
    }
  };
  walk(el);
  return out;
}

const colOf = (e: El): ColRef => ({
  alias: unbracket(e.a.Alias),
  database: unbracket(e.a.Database),
  schema: unbracket(e.a.Schema),
  table: unbracket(e.a.Table),
  column: unbracket(e.a.Column) ?? '',
});

/** The functions that keep an index from seeking when they wrap its column. */
const NON_SARGABLE = new Set([
  'datediff',
  'datediff_big',
  'dateadd',
  'datepart',
  'datename',
  'datetrunc',
  'year',
  'month',
  'day',
  'eomonth',
  'isnull',
  'coalesce',
  'upper',
  'lower',
  'ltrim',
  'rtrim',
  'trim',
  'substring',
  'left',
  'right',
  'len',
  'abs',
  'round',
  'floor',
  'ceiling',
  'format',
  'replace',
  'concat',
  'cast',
  'convert',
]);

/** The columns a predicate's tree wraps, with what wraps them. */
function wrappedIn(pred: El): Wrapped[] {
  const out: Wrapped[] = [];
  const walk = (e: El, funcs: string[], implicit: boolean): void => {
    for (const c of e.c) {
      if (c.n === 'Intrinsic') {
        const f = (c.a.FunctionName ?? '').toLowerCase();
        walk(c, NON_SARGABLE.has(f) ? [...funcs, f] : funcs, implicit);
      } else if (c.n === 'Convert') {
        const imp = c.a.Implicit === '1' || c.a.Implicit === 'true';
        walk(c, imp ? funcs : [...funcs, 'convert'], implicit || imp);
      } else if (c.n === 'Identifier') {
        const ref = find(c, 'ColumnReference');
        if (ref && ref.a.Table && (funcs.length || implicit)) out.push({ column: colOf(ref), func: funcs[0] ?? '', implicit });
      } else walk(c, funcs, implicit);
    }
  };
  walk(pred, [], false);
  return out;
}

/** A bare column compared with a constant in a conjunctive scan predicate. */
function showplanFilterKeys(scalar: El | undefined): FilterKey[] {
  const expr = scalar?.c[0];
  if (!expr) return [];
  if (expr.n === 'Logical' && expr.a.Operation === 'AND') return expr.c.flatMap(showplanFilterKeys);
  if (expr.n !== 'Compare' || !['EQ', 'LT', 'LE', 'GT', 'GE'].includes(expr.a.CompareOp)) return [];
  const [left, right] = expr.c.map((c) => c.c[0]);
  const column = left?.n === 'Const' ? right : right?.n === 'Const' ? left : undefined;
  const ref = column?.n === 'Identifier' ? column.c[0] : undefined;
  return ref?.n === 'ColumnReference' && ref.a.Table ? [{ column: colOf(ref), equality: expr.a.CompareOp === 'EQ' }] : [];
}

/** A scalar string as people read it: [Shop].[dbo].[Orders].[PlacedAt] as [o].[PlacedAt] → o.PlacedAt. */
export function readableScalar(s: string): string {
  return s
    .replace(/(?:\[[^\]]+\]\.){1,3}\[[^\]]+\] as (\[[^\]]+\]\.\[[^\]]+\])/g, '$1')
    .replace(/\[([^\]]+)\]/g, '$1');
}

function showplanNode(el: El): PNode {
  const a = el.a;
  const op = a.PhysicalOp ?? '';
  const logical = a.LogicalOp ?? '';
  const obj = find(el, 'Object', 'RelOp');
  const table = obj && obj.a.Table ? { database: unbracket(obj.a.Database), schema: unbracket(obj.a.Schema), name: unbracket(obj.a.Table)!, alias: unbracket(obj.a.Alias) } : undefined;
  const index = unbracket(obj?.a.Index);
  const lookup = find(el, 'IndexScan', 'RelOp')?.a.Lookup;
  const kind: PNode['kind'] = /Lookup/.test(op) || lookup === '1' || lookup === 'true'
    ? 'lookup'
    : /Seek/.test(op)
      ? 'seek'
      : /Scan/.test(op)
        ? 'scan'
        : /Sort/.test(op)
          ? 'sort'
          : op === 'Top'
            ? 'limit'
            : /Join|Apply/.test(logical) || op === 'Nested Loops' || op === 'Merge Join' || (op === 'Hash Match' && /Join|Semi|Anti|Union|Intersect|Except/.test(logical))
              ? 'join'
              : op === 'Hash Match'
                ? 'hash'
                : 'other';
  const own = (name: string): El[] => findAll(el, name, 'RelOp');
  const filters = own('Predicate');
  const preds = [...filters, ...own('SeekPredicates')];
  const predicates = preds.map((p) => find(p, 'ScalarOperator')?.a.ScalarString).filter((s): s is string => !!s);
  const wrapped = filters.flatMap(wrappedIn);
  const order = own('OrderByColumn');
  const sortKeys = order.flatMap((c) => c.c[0]?.n === 'ColumnReference' ? [{ column: colOf(c.c[0]), descending: c.a.Ascending === '0' || c.a.Ascending === 'false' }] : []);
  // Join keys: a hash join's build and probe columns, a merge join's inner and outer.
  const joinPairs: [ColRef, ColRef][] = [];
  const pairUp = (x?: El, y?: El): void => {
    if (!x || !y) return;
    const xs = findAll(x, 'ColumnReference').map(colOf);
    const ys = findAll(y, 'ColumnReference').map(colOf);
    xs.forEach((c, i) => ys[i] && joinPairs.push([c, ys[i]]));
  };
  if (kind === 'join') {
    pairUp(find(el, 'HashKeysBuild', 'RelOp'), find(el, 'HashKeysProbe', 'RelOp'));
    pairUp(find(el, 'InnerSideJoinColumns', 'RelOp'), find(el, 'OuterSideJoinColumns', 'RelOp'));
  }
  const outputList = el.c.find((c) => c.n === 'OutputList');
  const outputs = outputList ? findAll(outputList, 'ColumnReference').map(colOf).filter((c) => !!c.table) : [];
  const warnings: Warning[] = [];
  const w = el.c.find((c) => c.n === 'Warnings');
  if (w) {
    if (w.a.NoJoinPredicate === 'true' || w.a.NoJoinPredicate === '1') warnings.push({ kind: 'noJoinPredicate', text: 'Warnings · NoJoinPredicate' });
    for (const s of w.c) {
      if (s.n === 'SpillToTempDb') warnings.push({ kind: 'spill', text: `SpillToTempDb · SpillLevel ${s.a.SpillLevel ?? '?'}` });
      if (s.n === 'SortSpillDetails' || s.n === 'HashSpillDetails')
        warnings.push({ kind: 'spill', text: `${s.n} · ${s.a.WritesToTempDb ?? '?'} pages written to tempdb` });
      if (s.n === 'PlanAffectingConvert') warnings.push({ kind: 'convert', text: `PlanAffectingConvert · ${s.a.ConvertIssue ?? ''} · ${s.a.Expression ?? ''}` });
    }
  }
  const rebinds = num(a.EstimateRebinds) ?? 0;
  const rewinds = num(a.EstimateRewinds) ?? 0;
  const rows = num(a.EstimateRows) ?? 0;
  const read = kind === 'scan' || kind === 'seek' || kind === 'lookup' ? (num(a.EstimatedRowsRead) ?? (kind === 'scan' ? num(a.TableCardinality) : undefined) ?? rows) : undefined;
  const on =
    kind === 'scan' || kind === 'seek' || kind === 'lookup'
      ? [index ?? table?.name, index && table ? table.name : undefined].filter(Boolean).join(' · ')
      : logical && logical !== op
        ? logical
        : '';
  return {
    name: kind === 'lookup' ? (op === 'RID Lookup' ? op : 'Key Lookup') : op === 'Sort' && logical === 'TopN Sort' ? 'Top N Sort' : op,
    on,
    rows,
    execs: 1 + rebinds + rewinds,
    ...(read !== undefined ? { read } : {}),
    width: num(a.AvgRowSize),
    cost: num(a.EstimatedTotalSubtreeCost) ?? 0,
    ...(table ? { table } : {}),
    ...(index ? { index } : {}),
    kind,
    predicates,
    filterKeys: filters.flatMap((p) => showplanFilterKeys(p.c[0])),
    sortKeys: sortKeys.length === order.length ? sortKeys : [],
    wrapped,
    joinPairs,
    outputs,
    warnings,
    children: childOps(el).map(showplanNode),
  };
}

/** SQL Server's estimated plan: its first statement with a plan. */
export function readShowplan(xml: string): Plan {
  const doc = parseXml(xml);
  const empty: Plan = { engine: 'sqlserver', root: null, missing: [], warnings: [], stats: [] };
  if (!doc) return empty;
  const stmt = findAll(doc, 'StmtSimple').find((s) => find(s, 'QueryPlan'));
  if (!stmt) return empty;
  const qp = find(stmt, 'QueryPlan')!;
  const rootOp = qp.c.find((c) => c.n === 'RelOp');
  const missing: MissingIndex[] = findAll(qp, 'MissingIndexGroup', 'RelOp').flatMap((g) =>
    g.c
      .filter((m) => m.n === 'MissingIndex')
      .map((m) => {
        const cols = (usage: string): string[] =>
          m.c.filter((cg) => cg.n === 'ColumnGroup' && cg.a.Usage === usage).flatMap((cg) => cg.c.filter((c) => c.n === 'Column').map((c) => unbracket(c.a.Name) ?? ''));
        return { impact: num(g.a.Impact) ?? 0, database: unbracket(m.a.Database), schema: unbracket(m.a.Schema) ?? 'dbo', table: unbracket(m.a.Table) ?? '', equality: cols('EQUALITY'), inequality: cols('INEQUALITY'), include: cols('INCLUDE') };
      }),
  );
  const warnings: Warning[] = [];
  const qw = qp.c.find((c) => c.n === 'Warnings');
  for (const s of qw?.c ?? []) {
    if (s.n === 'PlanAffectingConvert') warnings.push({ kind: 'convert', text: `PlanAffectingConvert · ${s.a.ConvertIssue ?? ''} · ${s.a.Expression ?? ''}` });
  }
  const usage = find(qp, 'OptimizerStatsUsage', 'RelOp');
  const stats = (usage?.c ?? [])
    .filter((s) => s.n === 'StatisticsInfo')
    .map((s) => ({ schema: unbracket(s.a.Schema) ?? 'dbo', table: unbracket(s.a.Table) ?? '', name: unbracket(s.a.Statistics) ?? '', ...(s.a.LastUpdate ? { updated: s.a.LastUpdate } : {}), modified: num(s.a.ModificationCount) ?? 0 }));
  const root = rootOp ? showplanNode(rootOp) : null;
  // A join without a condition: SQL Server says so; a nested loop with nothing to match on is one too.
  const mark = (n: PNode): void => {
    if (n.warnings.some((w) => w.kind === 'noJoinPredicate')) n.noCondition = true;
    n.children.forEach(mark);
  };
  if (root) mark(root);
  return { engine: 'sqlserver', root, cost: num(stmt.a.StatementSubTreeCost), rowsOut: num(stmt.a.StatementEstRows), missing, warnings, stats };
}

// ─── PostgreSQL: EXPLAIN (VERBOSE, FORMAT JSON) ────────────────────────────────────────────

interface PgNode {
  'Node Type'?: string;
  'Relation Name'?: string;
  Schema?: string;
  Alias?: string;
  'Index Name'?: string;
  'Index Cond'?: string;
  'Recheck Cond'?: string;
  Filter?: string;
  'Join Filter'?: string;
  'Hash Cond'?: string;
  'Merge Cond'?: string;
  'Join Type'?: string;
  Strategy?: string;
  'Sort Key'?: string[];
  'Group Key'?: string[];
  'Sort Method'?: string;
  'Sort Space Type'?: string;
  'Plan Rows'?: number;
  'Plan Width'?: number;
  'Total Cost'?: number;
  'Parent Relationship'?: string;
  Output?: string[];
  Plans?: PgNode[];
}

const PG_REF = /(?:^|[^\w$."])([a-z_][\w$]*|"[^"]+")\.([a-z_][\w$]*|"[^"]+")/gi;
const PG_IDENTIFIER = '[a-z_][\\w$]*|"(?:[^"]|"")+"';
const PG_COLUMN_REF = `(?:((?:${PG_IDENTIFIER}))\\.)?(${PG_IDENTIFIER})`;

/** Simple comparisons from EXPLAIN, with literals erased before looking for SQL operators. */
function pgFilterKeys(expr: string | undefined): FilterKey[] {
  if (!expr) return [];
  const s = expr.replace(/'(?:[^']|'')*'/g, "''");
  if (/\b(?:OR|NOT)\b/i.test(s)) return [];
  const literal = "(?:''|[+-]?\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?|true|false|\\$\\d+)";
  const compare = new RegExp(`^\\(*\\s*${PG_COLUMN_REF}\\s*(=|<=|>=|<|>)\\s*\\(?${literal}(?=\\s|\\)|::|$)(?:\\s*::[\\w. "]+)?[\\s)]*$`, 'i');
  return s.split(/\s+AND\s+/i).flatMap((part) => {
    const m = compare.exec(part.trim());
    return m ? [{ column: { alias: unbracket(m[1]), column: unbracket(m[2])! }, equality: m[3] === '=' }] : [];
  });
}

function pgSortKeys(keys: string[]): SortKey[] {
  const plain = new RegExp(`^${PG_COLUMN_REF}(?:\\s+(ASC|DESC))?$`, 'i');
  const refs = keys.map((k) => plain.exec(k));
  return refs.every((m) => m !== null)
    ? refs.map((m) => ({ column: { alias: unbracket(m[1]), column: unbracket(m[2])! }, descending: m[3]?.toUpperCase() === 'DESC' }))
    : [];
}

/** The alias-qualified columns of an expression ("l.order_id"). */
function pgRefs(expr: string | undefined): ColRef[] {
  if (!expr) return [];
  const out: ColRef[] = [];
  const s = expr.replace(/'(?:[^']|'')*'/g, "''");
  let m: RegExpExecArray | null;
  PG_REF.lastIndex = 0;
  while ((m = PG_REF.exec(s))) out.push({ alias: unbracket(m[1]), column: unbracket(m[2]) ?? '' });
  return out;
}

/** What wraps a column in a PostgreSQL expression: (o.placed_at)::date, lower(c.email), date_trunc('day', o.placed_at). */
function pgWrapped(expr: string | undefined, alias: string | undefined): Wrapped[] {
  if (!expr) return [];
  const out: Wrapped[] = [];
  const s = expr.replace(/'(?:[^']|'')*'::[\w ]+/g, "''").replace(/'(?:[^']|'')*'/g, "''");
  const col = `(?:(${alias ? alias.replace(/[$]/g, '\\$') : '[a-z_][\\w$]*'})\\.)?([a-z_][\\w$]*|"[^"]+")`;
  // A cast of the column: (o.placed_at)::date.
  const cast = new RegExp(`\\(${col}\\)::("?[\\w ]+?"?)(?=[\\s)\\],]|$)`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = cast.exec(s))) out.push({ column: { alias: m[1] ?? alias, column: unbracket(m[2]) ?? '' }, func: `::${m[3].trim()}`, implicit: false });
  // A function of the column: lower(c.email), date_trunc('day', o.placed_at).
  const fn = new RegExp(`\\b([a-z_][\\w]*)\\(([^()]*?\\b${col}[^()]*)\\)`, 'gi');
  while ((m = fn.exec(s))) {
    const f = m[1].toLowerCase();
    if (['any', 'all', 'array', 'row'].includes(f)) continue;
    out.push({ column: { alias: m[3] ?? alias, column: unbracket(m[4]) ?? '' }, func: f, implicit: false });
  }
  return out;
}

function explainNode(n: PgNode, outerRows = 1): PNode {
  const type = n['Node Type'] ?? '';
  const rows = n['Plan Rows'] ?? 0;
  const kind: PNode['kind'] =
    type === 'Seq Scan' || type === 'Bitmap Heap Scan'
      ? 'scan'
      : /Index( Only)? Scan/.test(type) && type !== 'Bitmap Index Scan'
        ? 'seek'
        : type === 'Sort' || type === 'Incremental Sort'
          ? 'sort'
          : type === 'Limit'
            ? 'limit'
            : /Join|Nested Loop/.test(type)
              ? 'join'
              : type === 'Hash' || (type === 'Aggregate' && n.Strategy === 'Hashed')
                ? 'hash'
                : 'other';
  const table = n['Relation Name'] ? { schema: n.Schema, name: n['Relation Name'], alias: n.Alias ?? n['Relation Name'] } : undefined;
  const conds = [n['Hash Cond'], n['Merge Cond'], n['Join Filter']].filter((c): c is string => !!c);
  const joinPairs: [ColRef, ColRef][] = [];
  for (const c of conds) {
    const re = /([a-z_][\w$]*|"[^"]+")\.([a-z_][\w$]*|"[^"]+")\s*=\s*([a-z_][\w$]*|"[^"]+")\.([a-z_][\w$]*|"[^"]+")/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(c))) joinPairs.push([{ alias: unbracket(m[1]), column: unbracket(m[2]) ?? '' }, { alias: unbracket(m[3]), column: unbracket(m[4]) ?? '' }]);
  }
  const predicates = [n['Index Cond'], n['Recheck Cond'], n.Filter, ...conds].filter((c): c is string => !!c);
  const on =
    kind === 'scan' || kind === 'seek'
      ? [n['Index Name'], table?.name].filter(Boolean).join(' · ')
      : conds[0] ?? (n['Sort Key'] ?? n['Group Key'] ?? []).join(', ');
  // A nested loop runs its inner side once per row of its outer side.
  const plans = n.Plans ?? [];
  const outer = plans.find((p) => p['Parent Relationship'] === 'Outer') ?? plans[0];
  const loops = type === 'Nested Loop' ? Math.max(outer?.['Plan Rows'] ?? 1, 1) : 1;
  const children = plans.map((p) => explainNode(p, outerRows * (type === 'Nested Loop' && p !== outer ? loops : 1)));
  const sortMethod = n['Sort Method'] ? `${n['Sort Method']}${n['Sort Space Type'] ? ` · ${n['Sort Space Type']}` : ''}` : undefined;
  const warnings: Warning[] = sortMethod && /external/i.test(sortMethod) ? [{ kind: 'spill', text: `Sort Method: ${sortMethod}` }] : [];
  return {
    name: type === 'Aggregate' && n.Strategy ? (n.Strategy === 'Hashed' ? 'HashAggregate' : n.Strategy === 'Sorted' ? 'GroupAggregate' : 'Aggregate') : type,
    on,
    rows,
    execs: outerRows,
    ...(kind === 'scan' || kind === 'seek' ? { read: rows } : {}),
    width: n['Plan Width'],
    cost: (n['Total Cost'] ?? 0) * outerRows,
    ...(table ? { table } : {}),
    ...(n['Index Name'] ? { index: n['Index Name'] } : {}),
    kind,
    ...(type === 'Nested Loop' && !n['Join Filter'] && !plans.some((p) => p['Index Cond'] || p['Recheck Cond'] || p.Filter || hasParam(p)) ? { noCondition: true } : {}),
    predicates,
    filterKeys: pgFilterKeys(n.Filter),
    sortKeys: pgSortKeys(n['Sort Key'] ?? []),
    wrapped: kind === 'scan' || kind === 'seek' ? pgWrapped(n.Filter, table?.alias) : [],
    joinPairs,
    outputs: (n.Output ?? []).flatMap((o) => pgRefs(` ${o}`)),
    warnings,
    ...(sortMethod ? { sortMethod } : {}),
    children,
  };
}

/** A node below that takes a value from the outer side ($1, an index condition): the loop has a condition. */
function hasParam(n: PgNode): boolean {
  return !!(n['Index Cond'] || n.Filter || n['Recheck Cond']) || (n.Plans ?? []).some(hasParam);
}

/** PostgreSQL's estimated plan: the parsed JSON or its text. */
export function readExplain(explain: unknown): Plan {
  const empty: Plan = { engine: 'postgres', root: null, missing: [], warnings: [], stats: [] };
  let top: PgNode | undefined;
  try {
    const v = typeof explain === 'string' ? JSON.parse(explain) : explain;
    top = (Array.isArray(v) ? v[0]?.Plan : (v as { Plan?: PgNode })?.Plan) as PgNode | undefined;
  } catch {
    return empty;
  }
  if (!top) return empty;
  return { engine: 'postgres', root: explainNode(top), cost: top['Total Cost'], rowsOut: top['Plan Rows'], missing: [], warnings: [], stats: [] };
}

/** The plan of either engine. */
export function readPlan(engine: SqlEngine, plan: unknown): Plan {
  return engine === 'sqlserver' ? readShowplan(String(plan ?? '')) : readExplain(plan);
}

/** The tables a plan reads ("schema" may be missing in PostgreSQL without VERBOSE): what main reads facts for. */
export function planTables(engine: SqlEngine, plan: unknown, database?: string): { schema?: string; name: string }[] {
  const p = readPlan(engine, plan);
  const out = new Map<string, { schema?: string; name: string }>();
  const add = (t: PlanTable): void => {
    if (database && t.database && lc(t.database) !== lc(database)) return;
    const key = JSON.stringify([t.schema, t.name]);
    out.set(engine === 'sqlserver' ? lc(key) : key, { ...(t.schema ? { schema: t.schema } : {}), name: t.name });
  };
  const walk = (n: PNode): void => {
    if (n.table) add(n.table);
    n.children.forEach(walk);
  };
  if (p.root) walk(p.root);
  for (const m of p.missing) add({ ...m, name: m.table });
  return [...out.values()];
}

// ─── The route ─────────────────────────────────────────────────────────────────────────────

/** Operators that only pass rows on: left out of the route. */
const QUIET_OPS = new Set(['Compute Scalar', 'Parallelism', 'Gather', 'Gather Merge', 'Materialize', 'Memoize', 'Result', 'Hash']);

/** The plan as a route: the operators in the order rows go through them (what is read first, on the left). */
function flatten(root: PNode, total: number): { nodes: PNode[]; ops: SqlTuneOperator[] } {
  const nodes: PNode[] = [];
  const walk = (n: PNode): void => {
    n.children.forEach(walk);
    // PostgreSQL's Hash only builds the table its join probes: the join stands for it.
    if (QUIET_OPS.has(n.name) && (n.children.length > 0 || n.name !== 'Result')) return;
    nodes.push(n);
  };
  walk(root);
  const own = (n: PNode): number => Math.max(0, n.cost - n.children.reduce((s, c) => s + c.cost, 0));
  // A quiet operator's own cost goes to the next stop above it.
  const share = (n: PNode): number => {
    let c = own(n);
    const add = (k: PNode): void => {
      for (const x of k.children) {
        if (QUIET_OPS.has(x.name) && x.children.length) {
          c += own(x);
          add(x);
        }
      }
    };
    add(n);
    return total > 0 ? Math.min(1, c / total) : 0;
  };
  const ops = nodes.map((n, i) => {
    n.at = i;
    return {
      name: n.name,
      on: n.on,
      rows: n.rows * n.execs,
      ...(n.read !== undefined ? { read: n.read * n.execs } : {}),
      share: share(n),
    };
  });
  return { nodes, ops };
}

// ─── The rules ─────────────────────────────────────────────────────────────────────────────

const lc = (s: string | undefined): string => (s ?? '').toLowerCase();

function tableFacts(engine: SqlEngine, facts: SqlTuneFacts, t: PlanTable | undefined): SqlTuneTableFacts | undefined {
  if (!t || (t.database && facts.database && lc(t.database) !== lc(facts.database))) return undefined;
  const matches = facts.tables.filter((f) => sameName(engine, f.name, t.name) && (!t.schema || sameName(engine, f.schema, t.schema)));
  return matches.length === 1 ? matches[0] : undefined;
}

const sameName = (engine: SqlEngine, a: string, b: string): boolean => engine === 'postgres' ? a === b : lc(a) === lc(b);

/** Resolve plan references only against the relation (and alias) that owns this scan. */
function localColumn(engine: SqlEngine, t: SqlTuneTableFacts, op: PNode, ref: ColRef): SqlTuneTableFacts['columns'][number] | undefined {
  const rel = op.table!;
  if (ref.alias && !sameName(engine, ref.alias, rel.alias ?? rel.name)) return undefined;
  if (ref.table && !sameName(engine, ref.table, t.name)) return undefined;
  if (ref.schema && !sameName(engine, ref.schema, t.schema)) return undefined;
  if (ref.database && rel.database && lc(ref.database) !== lc(rel.database)) return undefined;
  return t.columns.find((c) => sameName(engine, c.name, ref.column));
}

const qualified = (t: SqlTuneTableFacts | { schema?: string; name: string }): string => (t.schema ? `${t.schema}.${t.name}` : t.name);

/** An index that leads with this column (a plain key: not an expression). */
function indexLeading(t: SqlTuneTableFacts | undefined, column: string): SqlIndex | undefined {
  return t?.indexes.find((ix) => !ix.filter && ix.columns[0] !== undefined && lc(ix.columns[0].replace(/\s+(asc|desc)$/i, '')) === lc(column));
}

/** An expression index that already serves the function: lower(email), (placed_at::date). */
function expressionIndexFor(t: SqlTuneTableFacts | undefined, column: string, func: string): boolean {
  const f = func.replace(/^::/, '');
  return !!t?.indexes.some((ix) => ix.columns.some((c) => lc(c).includes(lc(column)) && lc(c).includes(lc(f)) && /[(:]/.test(c)));
}

/** Bytes a value of this type takes, about (an index's size). */
function typeBytes(engine: SqlEngine, type: string): number {
  const t = type.toLowerCase();
  const n = Number(/\((\d+)/.exec(t)?.[1]);
  if (/^(tinyint|bit|boolean|bool)\b/.test(t)) return 1;
  if (/^(smallint|int2)\b/.test(t)) return 2;
  if (/^(int|integer|int4|real|float4|date|smalldatetime)\b/.test(t)) return 4;
  if (/^(bigint|int8|float|double|money|datetime|datetime2|timestamp|time)\b/.test(t)) return 8;
  if (/^(datetimeoffset|timestamptz|timestamp with)/.test(t)) return engine === 'sqlserver' ? 10 : 8;
  if (/^(uniqueidentifier|uuid)\b/.test(t)) return 16;
  if (/^(decimal|numeric)\b/.test(t)) return 9;
  if (/^(nvarchar|nchar)\b/.test(t)) return Number.isFinite(n) ? Math.min(n, 100) : 100;
  if (/^(varchar|char|character|varbinary|binary|bpchar)\b/.test(t)) return Number.isFinite(n) ? Math.min(Math.ceil(n / 2), 60) : 60;
  return 32;
}

/** An index's estimated size: its rows times its keys, included columns (and on SQL Server the clustered key), plus each row's overhead. */
export function indexSizeKb(engine: SqlEngine, t: SqlTuneTableFacts, columns: string[], include: string[] = []): number | undefined {
  if (t.rows === undefined) return undefined;
  const colType = (c: string): string => t.columns.find((x) => lc(x.name) === lc(c))?.type ?? 'int';
  const pk = engine === 'sqlserver' ? t.columns.filter((c) => c.primaryKey && !columns.concat(include).some((x) => lc(x) === lc(c.name))).map((c) => c.name) : [];
  const bytes = [...columns, ...include, ...pk].reduce((s, c) => s + typeBytes(engine, colType(c)), 0) + (engine === 'sqlserver' ? 11 : 16);
  return Math.max(8, Math.round((t.rows * bytes * 1.25) / 1024));
}

/** An index's name, in the engine's custom: IX_OrderLines_OrderId, order_lines_order_id_idx. */
function indexName(engine: SqlEngine, t: SqlTuneTableFacts, columns: string[]): string {
  const base = engine === 'sqlserver' ? `IX_${t.name}_${columns.join('_')}` : `${t.name}_${columns.join('_')}_idx`.toLowerCase();
  const limit = engine === 'sqlserver' ? 128 : 63;
  const encoder = new TextEncoder();
  let name = base;
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : `_${n}`;
    while ((engine === 'postgres' ? encoder.encode(name).length : name.length) + suffix.length > limit) name = name.slice(0, -1);
    const candidate = name + suffix;
    if (!t.indexes.some((ix) => sameName(engine, ix.name, candidate)) && !sameName(engine, t.name, candidate)) return candidate;
  }
}

/** The change for the Model's ticket, with its size, its write cost, and the index it overlaps. */
function indexProposal(engine: SqlEngine, t: SqlTuneTableFacts, columns: string[], include: string[], preferred?: SqlIndex): SqlTuneIndex | undefined {
  const has = (names: string[], name: string): boolean => names.some((c) => sameName(engine, c, name));
  const names = t.columns.map((c) => c.name);
  if (!columns.length || !columns.every((c) => has(names, c))) return undefined;
  const inc = include.filter((c) => has(names, c) && !has(columns, c));
  const leading = t.indexes.filter((ix) => !ix.filter && (!ix.kind || ['nonclustered', 'clustered', 'btree'].includes(ix.kind)) &&
    columns.every((c, i) => ix.columns[i] !== undefined && sameName(engine, unbracket(ix.columns[i].replace(/\s+(asc|desc)$/i, ''))!, c)));
  if (leading.some((ix) => ix.kind === 'clustered' && engine === 'sqlserver' || inc.every((c) => has([...ix.columns, ...(ix.include ?? [])], c)))) return undefined;
  const overlap = engine === 'sqlserver' ? leading.find((ix) => (!preferred || preferred === ix) && !ix.primary && !ix.unique &&
    (!ix.kind || ix.kind === 'nonclustered') && ix.columns.every((c) => has(names, c))) : undefined;
  const changes: SqlModelChange[] = [];
  let index: { name: string; columns: string[]; include?: string[]; unique: boolean };
  if (overlap) {
    const keep = [...(overlap.include ?? [])];
    for (const c of inc) if (!overlap.columns.some((k) => lc(k) === lc(c)) && !keep.some((k) => lc(k) === lc(c))) keep.push(c);
    index = { name: overlap.name, columns: overlap.columns, ...(keep.length ? { include: keep } : {}), unique: overlap.unique };
    changes.push({ kind: 'dropIndex', schema: t.schema, table: t.name, index: overlap.name });
  } else index = { name: indexName(engine, t, columns), columns, ...(inc.length ? { include: inc } : {}), unique: false };
  changes.push({ kind: 'addIndex', schema: t.schema, table: t.name, index });
  const size = indexSizeKb(engine, t, index.columns, index.include ?? []);
  return {
    changes,
    table: qualified(t),
    ...(size !== undefined ? { sizeKb: size } : {}),
    ...(t.writesPerDay !== undefined ? { writesPerDay: t.writesPerDay } : {}),
    ...(overlap ? { overlaps: overlap.name } : {}),
  };
}

/** Statistics older than the changes since: SQL Server's from the plan (or main's), PostgreSQL's from pg_stat_user_tables. */
function staleOf(engine: SqlEngine, plan: Plan, t: SqlTuneTableFacts): { name: string; updated?: string; modified: number } | null {
  const fromPlan = plan.stats.filter((s) => lc(s.table) === lc(t.name) && lc(s.schema) === lc(t.schema));
  const stats = t.stats?.length ? t.stats : fromPlan;
  const rows = t.rows ?? 0;
  // When the engine itself would update them: SQL Server's dynamic threshold, autovacuum's 10%.
  const threshold = engine === 'sqlserver' ? Math.max(1000, Math.min(500 + 0.2 * rows, Math.sqrt(1000 * rows))) : Math.max(1000, 50 + 0.1 * rows);
  let worst: { name: string; updated?: string; modified: number } | null = null;
  for (const s of stats) {
    const never = !s.updated && rows >= 1000;
    if ((s.modified >= threshold || never) && (!worst || s.modified > worst.modified)) worst = s;
  }
  return worst;
}

const daysAgo = (iso: string | undefined, now: string): number | undefined => {
  if (!iso) return undefined;
  const d = (Date.parse(now) - Date.parse(iso.endsWith('Z') || /[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`)) / 86_400_000;
  return Number.isFinite(d) ? Math.max(0, Math.floor(d)) : undefined;
};

/** The query's text without comments and strings: what the text rules read. */
function bareText(text: string): string {
  return text
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/N?'(?:[^']|'')*'/g, "''");
}

/** SELECT *, or alias.*: the aliases it takes whole ('' for every table). */
function starsOf(text: string): string[] | null {
  const t = bareText(text);
  const out: string[] = [];
  if (/\bselect\s+(?:distinct\s+)?(?:top\s*\(?\s*[\w@]+\s*\)?\s*(?:percent\s+)?(?:with\s+ties\s+)?)?\*/i.test(t) || /,\s*\*\s*(?:,|\bfrom\b)/i.test(t)) out.push('');
  const re = /(?:\bselect\b|,)\s*(?:distinct\s+)?(?:top\s*\(?\s*[\w@]+\s*\)?\s*)?([a-z_][\w$]*|\[[^\]]+\]|"[^"]+")\.\*/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) out.push(unbracket(m[1]) ?? '');
  return out.length ? out : null;
}

/** Whether the text casts or converts this column itself: then the conversion isn't implicit. */
function castInText(text: string, column: string): boolean {
  const t = bareText(text);
  const c = column.replace(/[$]/g, '\\$');
  return new RegExp(`\\b${c}\\b["\\]]?\\s*::`, 'i').test(t) || new RegExp(`\\b(cast|convert|try_cast|try_convert)\\s*\\([^)]*\\b${c}\\b`, 'i').test(t);
}

const SEVERITY: Record<SqlTuneFinding['severity'], number> = { hot: 0, worth: 1, minor: 2 };

/** What the rules found in the plan, with its route. `ran`: the query's last run, where it ran. */
export function tuneReview(
  engine: SqlEngine,
  rawPlan: unknown,
  text: string,
  facts: SqlTuneFacts,
  ran?: { ms: number; rows: number; atLeast?: boolean },
): { operators: SqlTuneOperator[]; findings: SqlTuneFinding[]; cost?: number; rowsRead: number; rowsOut?: number; tables: number } {
  const plan: Plan = rawPlan === null || rawPlan === undefined ? { engine, root: null, missing: [], warnings: [], stats: [] } : readPlan(engine, rawPlan);
  const total = plan.cost ?? plan.root?.cost ?? 0;
  const ops = plan.root ? flatten(plan.root, total).ops : ([] as SqlTuneOperator[]);
  const findings: SqlTuneFinding[] = [];
  const add = (f: SqlTuneFinding): void => {
    if (!findings.some((x) => x.rule === f.rule && x.table === f.table && x.operator === f.operator && x.title === f.title)) findings.push(f);
  };
  // Every node, quiet ones too (a sort's spill, a Hash under its join).
  const all: PNode[] = [];
  const walkAll = (n: PNode): void => {
    all.push(n);
    n.children.forEach(walkAll);
  };
  if (plan.root) walkAll(plan.root);
  // The stop a quiet node stands under: itself in the route, else the next one above.
  const parent = new Map<PNode, PNode>();
  for (const n of all) for (const c of n.children) parent.set(c, n);
  const stopOf = (n: PNode): number | undefined => {
    let k: PNode | undefined = n;
    while (k && k.at === undefined) k = parent.get(k);
    return k?.at;
  };
  const reads = all.filter((n) => n.kind === 'scan' || n.kind === 'seek' || n.kind === 'lookup');
  // Rows read: PostgreSQL's Seq Scan reads the whole table, whatever its filter keeps.
  const readOf = (n: PNode): number => {
    const t = tableFacts(engine, facts, n.table);
    if (engine === 'postgres' && n.name === 'Seq Scan' && t?.rows !== undefined) return Math.max(t.rows, n.rows) * n.execs;
    return (n.read ?? n.rows) * n.execs;
  };
  for (const n of reads) if (n.at !== undefined && engine === 'postgres' && n.name === 'Seq Scan') ops[n.at] = { ...ops[n.at], read: readOf(n) };
  const rowsRead = reads.reduce((s, n) => s + readOf(n), 0);
  const tablesRead = new Set(reads.filter((n) => n.table).map((n) => lc(qualified(n.table!))));
  const severityOf = (read: number, share: number): SqlTuneFinding['severity'] => (read >= 10_000 || share >= 0.3 ? 'hot' : read >= 1000 ? 'worth' : 'minor');
  const shareOf = (n: PNode): number => (n.at !== undefined ? ops[n.at].share : 0);
  const predicateText = (n: PNode): string => (engine === 'sqlserver' ? readableScalar(n.predicates[0] ?? '') : n.predicates.join(' AND '));
  const evidenceOf = (n: PNode, what: string): string =>
    [n.name, n.on, what].filter(Boolean).join(' · ');
  const flagged = new Set<PNode>();

  // 1 · A function on an indexed column, 2 · a conversion the query didn't write.
  for (const n of reads) {
    if (n.kind !== 'scan' && !(engine === 'postgres' && n.kind === 'seek')) continue;
    const t = tableFacts(engine, facts, n.table);
    for (const w of n.wrapped) {
      if (w.column.table && n.table && lc(w.column.table) !== lc(n.table.name)) continue;
      const ix = indexLeading(t, w.column.column);
      if (!ix || (n.index && lc(n.index) === lc(ix.name) && n.kind === 'seek') || expressionIndexFor(t, w.column.column, w.func)) continue;
      const pgImplicit = engine === 'postgres' && w.func.startsWith('::') && !castInText(text, w.column.column);
      if (engine === 'postgres' && pgImplicit) {
        const colType = t?.columns.find((c) => lc(c.name) === lc(w.column.column))?.dataType ?? '';
        // varchar → text is how PostgreSQL compares strings: the index still serves.
        if (/^(text|varchar|bpchar)$/.test(w.func.slice(2)) && /char|text|citext/.test(colType)) continue;
      }
      const read = readOf(n);
      const col = w.column.column;
      const tName = t ? qualified(t) : n.table?.name;
      if ((w.func && !pgImplicit) || (engine === 'sqlserver' && w.func)) {
        const fn = w.func.startsWith('::') ? `${col}${w.func}` : w.func.toUpperCase();
        add({
          rule: 'nonSargable',
          severity: severityOf(read, shareOf(n)),
          title: `${w.func.startsWith('::') ? fn : `${fn} on ${col}`} keeps ${ix.name} from ${engine === 'sqlserver' ? 'seeking' : 'being used'}`,
          text: `The filter computes ${w.func.startsWith('::') ? `the cast` : fn} for each of the ${rowsWord(read)} of ${tName}, so ${ix.name} is ${engine === 'sqlserver' ? 'read whole instead of from a value' : 'skipped and the table read whole'}. Compare ${col} itself: move the computation to the other side of the comparison.${w.implicit ? ` SQL Server also converts ${col} to compare it (CONVERT_IMPLICIT): give the value ${col}’s own type.` : ''}`,
          evidence: evidenceOf(n, `${engine === 'sqlserver' ? 'Predicate' : 'Filter'}: ${predicateText(n)}`),
          operator: stopOf(n),
          ...(tName ? { table: tName } : {}),
        });
      } else {
        add({
          rule: 'implicitConvert',
          severity: severityOf(read, shareOf(n)),
          title: `${col} is converted to be compared: ${ix.name} can’t seek`,
          text: `The value compared with ${col} has another type, so the engine converts the column on each of the ${rowsWord(read)} rather than the value once. Give the parameter or literal ${col}’s own type${engine === 'sqlserver' ? ' (an N’…’ literal for nvarchar, none for varchar)' : ''}.`,
          evidence: evidenceOf(n, `${engine === 'sqlserver' ? 'Predicate' : 'Filter'}: ${predicateText(n)}`),
          operator: stopOf(n),
          ...(tName ? { table: tName } : {}),
        });
      }
      flagged.add(n);
    }
    for (const w of n.warnings.filter((x) => x.kind === 'convert')) {
      add({ rule: 'implicitConvert', severity: 'worth', title: `A conversion changes ${n.table?.name ?? 'the plan'}’s estimates`, text: 'SQL Server warns that a conversion in this query affects the plan it chose. Compare values of the column’s own type.', evidence: w.text, operator: stopOf(n), ...(n.table ? { table: n.table.name } : {}) });
    }
  }
  for (const w of plan.warnings) {
    if (!findings.some((f) => f.rule === 'implicitConvert') && /Seek Plan/i.test(w.text)) {
      add({ rule: 'implicitConvert', severity: 'hot', title: 'A conversion keeps an index from seeking', text: 'SQL Server warns that it converts a column to compare it, so its index can’t seek. Compare values of the column’s own type.', evidence: w.text });
    }
  }

  // 4 · The plan's MissingIndex (SQL Server).
  const missingTables = new Set<string>();
  for (const m of [...plan.missing].sort((a, b) => b.impact - a.impact)) {
    const t = tableFacts(engine, facts, { database: m.database, schema: m.schema, name: m.table });
    const keys = [...new Set([...m.equality, ...m.inequality].filter(Boolean))];
    if (!keys.length) continue;
    const scan = t && reads.filter((n) => tableFacts(engine, facts, n.table) === t).sort((a, b) => readOf(b) - readOf(a))[0];
    const proposal = t && indexProposal(engine, t, keys, [...new Set(m.include)]);
    if (t && !proposal) continue;
    if (t) missingTables.add(lc(qualified(t)));
    const name = proposal?.overlaps ?? proposal?.changes.find((c) => c.kind === 'addIndex')?.index.name;
    add({
      rule: 'missingIndex',
      severity: m.impact >= 50 ? 'hot' : 'worth',
      title: name ? `${proposal?.overlaps ? 'Widen' : 'Create'} ${name}` : `SQL Server suggests an index on ${m.schema}.${m.table}`,
      text: `SQL Server estimates a ${Math.round(m.impact)}% reduction in plan cost for this index.${proposal?.overlaps ? ` ${proposal.overlaps} already leads with ${keys[0]} and can include the additional columns.` : ''}${t ? '' : ' A script requires the table’s index metadata in this database.'}`,
      evidence: `MissingIndex · Impact ${m.impact.toFixed(1)} · ${m.schema}.${m.table} (${keys.join(', ')})${m.include.length ? ` INCLUDE (${m.include.join(', ')})` : ''}`,
      ...(scan ? { operator: stopOf(scan) } : {}),
      table: `${m.schema}.${m.table}`,
      ...(proposal ? { index: proposal } : {}),
    });
  }

  // 5 · A foreign key without an index, on a join that reads the table whole for it.
  for (const j of all.filter((n) => n.kind === 'join')) {
    const below: PNode[] = [];
    const walk = (n: PNode): void => {
      below.push(n);
      n.children.forEach(walk);
    };
    j.children.forEach(walk);
    const byAlias = (c: ColRef): PNode | undefined =>
      below.find((n) => n.table && (c.alias ? lc(n.table.alias ?? n.table.name) === lc(c.alias) : c.table ? lc(n.table.name) === lc(c.table) : false));
    for (const [x, y] of j.joinPairs) {
      for (const [child, parentCol] of [
        [x, y],
        [y, x],
      ] as const) {
        const scan = byAlias(child);
        const other = byAlias(parentCol);
        if (!scan || !other || scan.kind !== 'scan') continue;
        const t = tableFacts(engine, facts, scan.table);
        const ot = tableFacts(engine, facts, other.table);
        if (!t || !ot) continue;
        const fk = t.foreignKeys.find((k) => !k.indexed && k.columns.length === 1 && lc(k.columns[0]) === lc(child.column) && lc(k.refTable) === lc(ot.name));
        if (!fk || readOf(scan) < 1000 || missingTables.has(lc(qualified(t))) && engine === 'postgres') continue;
        // What the query takes of the table besides the key: worth including where few.
        const usedAbove = (engine === 'sqlserver' ? scan.outputs : all.filter((n) => n !== scan).flatMap((n) => [...n.outputs, ...n.joinPairs.flat()]))
          .filter((c) => (c.alias ? lc(c.alias) === lc(scan.table?.alias ?? '') : lc(c.table) === lc(t.name)) && lc(c.column) !== lc(child.column))
          .map((c) => t.columns.find((tc) => lc(tc.name) === lc(c.column)))
          .filter((c): c is SqlTuneTableFacts['columns'][number] => !!c && !c.heavy && !c.primaryKey);
        const include = [...new Set(usedAbove.map((c) => c.name))];
        const proposal = indexProposal(engine, t, fk.columns, include.length <= 3 ? include : []);
        if (!proposal) continue;
        const read = readOf(scan);
        add({
          rule: 'fkNoIndex',
          severity: severityOf(read, shareOf(scan)),
          title: `${t.name} is read whole to join ${rowsWord(j.rows * j.execs)}`,
          text: `No index on ${t.name} (${fk.columns.join(', ')}), the column${fk.columns.length > 1 ? 's' : ''} of its foreign key ${fk.name}: the ${j.name.toLowerCase()} reads all ${rowsWord(read)}${shareOf(scan) >= 0.05 ? `, ${pct(shareOf(scan))} of the cost` : ''}.${engine === 'postgres' ? ' PostgreSQL gives no missing-index hint: Ridestack found it from the join and the key.' : ''}`,
          evidence: `${j.name} · ${engine === 'sqlserver' ? `${child.alias ?? t.name}.${child.column} = ${parentCol.alias ?? ot.name}.${parentCol.column}` : j.on} · ${scan.name} on ${t.name} (${compact(read)} rows) · no index on ${t.name} (${fk.columns.join(', ')}), the foreign key’s column`,
          operator: stopOf(scan),
          table: qualified(t),
          index: proposal,
        });
        flagged.add(scan);
      }
    }
  }

  // 3 · A scan reading many rows for few kept.
  for (const n of reads.filter((r) => r.kind === 'scan' && !flagged.has(r))) {
    const read = readOf(n);
    const kept = n.rows * n.execs;
    if (read < 10_000 || kept > read * 0.1 || !n.predicates.length) continue;
    const t = tableFacts(engine, facts, n.table);
    if (t && missingTables.has(lc(qualified(t)))) continue;
    const equality = new Set<string>();
    const range = new Set<string>();
    for (const key of n.filterKeys) {
      const column = t && localColumn(engine, t, n, key.column);
      if (column && !column.heavy) (key.equality ? equality : range).add(column.name);
    }
    const firstRange = [...range].find((c) => !equality.has(c));
    const cols = [...equality, ...(firstRange ? [firstRange] : [])].slice(0, 3);
    const proposal = t && indexProposal(engine, t, cols, []);
    add({
      rule: 'wideScan',
      severity: severityOf(read, shareOf(n)),
      title: `${n.table?.name ?? 'A table'} is read whole to keep ${rowsWord(kept)}`,
      text: `The plan estimates that the ${n.name} reads ${rowsWord(read)} and keeps ${pct(kept / read)}.${proposal ? ` An index on (${cols.join(', ')}) could reduce the scan. Equality conditions lead the key, followed by a range column when applicable.` : ' There is no new index recommendation for this filter.'}`,
      evidence: evidenceOf(n, `${engine === 'sqlserver' ? 'Predicate' : 'Filter'}: ${predicateText(n)}`),
      operator: stopOf(n),
      ...(t ? { table: qualified(t) } : n.table ? { table: n.table.name } : {}),
      ...(proposal ? { index: proposal } : {}),
    });
  }

  // 6 · Statistics older than the changes since.
  for (const key of tablesRead) {
    const t = facts.tables.find((f) => lc(qualified(f)) === key || lc(f.name) === key);
    if (!t) continue;
    const s = staleOf(engine, plan, t);
    if (!s) continue;
    const scan = reads.filter((n) => n.table && lc(n.table.name) === lc(t.name)).sort((a, b) => readOf(b) - readOf(a))[0];
    const age = daysAgo(s.updated, facts.now);
    const when = s.updated ? (age === 0 ? 'today' : age === 1 ? 'yesterday' : `${age} days ago`) : 'never';
    add({
      rule: 'staleStats',
      severity: 'worth',
      title: engine === 'sqlserver' ? `${t.name}’s statistics are ${s.updated ? `out of date` : 'missing'}` : `${t.name} was ${s.updated ? `last analyzed ${when}` : 'never analyzed'}`,
      text: `${compact(s.modified)} rows changed since${t.rows ? ` (of ${compact(t.rows)})` : ''}: the plan’s estimates, and its choice of join, follow statistics that no longer describe the table.`,
      evidence:
        engine === 'sqlserver'
          ? `${s.name} · updated ${s.updated ? s.updated.slice(0, 10) : 'never'} · ${s.modified.toLocaleString('en-US')} rows changed since (${t.stats?.length ? 'sys.dm_db_stats_properties' : 'OptimizerStatsUsage'})`
          : `${t.schema}.${t.name} · last analyzed ${s.updated ? s.updated.slice(0, 10) : 'never'} · ${s.modified.toLocaleString('en-US')} rows changed since (pg_stat_user_tables.n_mod_since_analyze)`,
      ...(scan ? { operator: stopOf(scan) } : {}),
      table: qualified(t),
      sql: engine === 'sqlserver' ? `UPDATE STATISTICS [${t.schema}].[${t.name}] WITH FULLSCAN;` : `ANALYZE ${/^[a-z_][a-z0-9_]*$/.test(t.schema) ? t.schema : `"${t.schema}"`}.${/^[a-z_][a-z0-9_]*$/.test(t.name) ? t.name : `"${t.name}"`};`,
    });
  }

  // 7 · A sort or a hash that spills to disk.
  for (const n of all) {
    for (const w of n.warnings.filter((x) => x.kind === 'spill')) {
      add({ rule: 'spill', severity: 'hot', title: `The ${n.name.toLowerCase()} spills to disk`, text: 'It ran out of memory and wrote to disk: its estimate of the rows was too low, or the memory it may use too small.', evidence: `${n.name} · ${w.text}`, operator: stopOf(n) });
    }
    if (engine === 'postgres' && facts.workMemKb && (n.kind === 'sort' || n.name === 'Hash' || n.name === 'HashAggregate') && !n.warnings.length) {
      const kb = (n.rows * n.execs * ((n.width ?? 32) + 24)) / 1024;
      const limit = facts.workMemKb * (n.kind === 'sort' ? 1 : 2);
      if (kb > limit) {
        const mb = (x: number): string => (x >= 1024 ? `${(x / 1024).toFixed(x >= 10240 ? 0 : 1)} MB` : `${Math.round(x)} KB`);
        add({
          rule: 'spill',
          severity: kb > limit * 4 ? 'worth' : 'minor',
          title: `The ${n.name === 'Sort' ? 'sort' : 'hash'} may spill to disk`,
          text: `It expects about ${mb(kb)} of rows${n.kind === 'sort' ? ' to sort' : ' to hash'}, past work_mem (${mb(facts.workMemKb)}${n.kind === 'sort' ? '' : ' × hash_mem_multiplier'}): PostgreSQL then writes them to disk.`,
          evidence: `${n.name} · ${compact(n.rows * n.execs)} rows × ${n.width ?? '?'} bytes · work_mem ${mb(facts.workMemKb)}`,
          operator: stopOf(n),
        });
      }
    }
  }

  // 8 · SELECT * on a heavy column.
  const stars = starsOf(text);
  if (stars) {
    const tables = stars.includes('')
      ? reads.map((n) => n.table).filter((t): t is NonNullable<PNode['table']> => !!t)
      : reads.map((n) => n.table).filter((t): t is NonNullable<PNode['table']> => !!t && stars.some((a) => lc(a) === lc(t.alias ?? t.name) || lc(a) === lc(t.name)));
    // Without a plan, the tables main read from the text.
    const named = tables.length || plan.root ? tables.map((t) => tableFacts(engine, facts, t)) : facts.tables;
    const seen = new Set<string>();
    for (const t of named) {
      if (!t || seen.has(lc(qualified(t)))) continue;
      seen.add(lc(qualified(t)));
      const heavy = t.columns.filter((c) => c.heavy);
      if (!heavy.length) continue;
      const scan = reads.find((n) => n.table && lc(n.table.name) === lc(t.name));
      const n = plan.rowsOut ?? (ran?.rows ?? 0);
      add({
        rule: 'selectStar',
        severity: n >= 1000 ? 'worth' : 'minor',
        title: `SELECT * brings ${heavy.map((c) => c.name).join(', ')} with each row`,
        text: `${heavy.map((c) => `${c.name} (${c.type})`).join(', ')} ${heavy.length > 1 ? 'are' : 'is'} read and sent for ${n ? `each of the ${rowsWord(n)}` : 'every row'}, whether you need ${heavy.length > 1 ? 'them' : 'it'} or not. Name the columns you need.`,
        evidence: `SELECT * · ${qualified(t)} · ${heavy.map((c) => `${c.name} ${c.type}`).join(', ')}`,
        ...(scan ? { operator: stopOf(scan) } : {}),
        table: qualified(t),
      });
    }
  }

  // 9 · Estimates far from the rows that came back.
  if (ran && plan.rowsOut !== undefined && plan.root) {
    const est = plan.rowsOut;
    const got = ran.rows;
    const far = (got >= 10 * Math.max(est, 1) && got - est >= 1000 && !ran.atLeast) || (est >= 10 * Math.max(got, 1) && est - got >= 1000);
    if (far) {
      add({
        rule: 'estimateOff',
        severity: 'worth',
        title: `The plan expected ${rowsWord(est)}; ${ran.atLeast ? 'at least ' : ''}${rowsWord(got)} came back`,
        text: 'An estimate this far off makes the engine choose its joins and its memory for another query: fresh statistics, or a filter it can estimate (no function on the column, no local variable), bring them closer.',
        evidence: `${engine === 'sqlserver' ? 'StatementEstRows' : 'Plan Rows'} ${est.toLocaleString('en-US')} · the run gave ${got.toLocaleString('en-US')}`,
        operator: ops.length - 1,
      });
    }
  }

  // 10 · A join without a condition.
  for (const n of all.filter((x) => x.noCondition)) {
    const sides = n.children.map((c) => c.rows * c.execs);
    if (engine === 'postgres' && !(sides.length === 2 && sides.every((r) => r >= 100))) continue;
    add({
      rule: 'noJoinPredicate',
      severity: 'hot',
      title: 'A join without a condition: every row meets every row',
      text: `The ${n.name.toLowerCase()} pairs each of ${sides.map((r) => rowsWord(r)).join(' with each of ')}: an ON is missing, or a comma between tables in FROM.`,
      evidence: engine === 'sqlserver' ? `${n.name} · Warnings: NoJoinPredicate` : `${n.name} · no Join Filter, no index condition`,
      operator: stopOf(n),
    });
  }

  // 11 · Key lookups by the thousand (SQL Server).
  for (const n of all.filter((x) => x.kind === 'lookup')) {
    const execs = n.execs;
    if (execs < 1000) continue;
    const t = tableFacts(engine, facts, n.table);
    const seek = t && parent.get(n)?.children.find((c) => c !== n && (c.kind === 'seek' || c.kind === 'scan') && c.index &&
      tableFacts(engine, facts, c.table) === t && lc(c.table?.alias) === lc(n.table?.alias));
    const ixFacts = seek && t ? t.indexes.find((ix) => lc(ix.name) === lc(seek.index)) : undefined;
    const want = n.outputs.map((c) => c.column).filter((c, i, a) => a.indexOf(c) === i);
    const proposal = t && ixFacts && want.length ? indexProposal(engine, t, ixFacts.columns, want, ixFacts) : undefined;
    add({
      rule: 'keyLookup',
      severity: execs >= 10_000 ? 'hot' : 'worth',
      title: `${compact(execs)} lookups into ${n.table?.name ?? 'the table'} for ${want.join(', ') || 'its other columns'}`,
      text: `For each row ${seek?.index ?? 'the index'} finds, the plan goes back to the table for ${want.join(', ') || 'the columns the index lacks'}.${proposal ? ' A covering index could avoid these lookups.' : ''}`,
      evidence: `${n.name} · ${n.on} · ${compact(execs)} executions`,
      operator: stopOf(n),
      ...(t ? { table: qualified(t) } : {}),
      ...(proposal ? { index: proposal } : {}),
    });
  }

  // 12 · A big sort for a few rows.
  for (const n of all.filter((x) => x.kind === 'sort')) {
    const input = n.children.reduce((s, c) => s + c.rows * c.execs, 0);
    const immediate = parent.get(n);
    const p = immediate?.name === 'Gather Merge' ? parent.get(immediate) : immediate;
    const out = n.name === 'Top N Sort' ? n.rows : p?.kind === 'limit' ? p.rows : undefined;
    if (out === undefined || input < 100_000 || out > input / 100) continue;
    const scan = n.children.length === 1 ? n.children[0] : undefined;
    const t = scan?.kind === 'scan' && !scan.predicates.length ? tableFacts(engine, facts, scan.table) : undefined;
    // A B-tree can be scanned backward when all sort keys have the same direction.
    const keys = t && scan && n.sortKeys.every((k) => k.descending === n.sortKeys[0].descending) ? n.sortKeys.map((k) => localColumn(engine, t, scan, k.column)) : [];
    const proposal = t && keys.every((c) => c && !c.heavy) ? indexProposal(engine, t, keys.map((c) => c!.name), []) : undefined;
    add({
      rule: 'bigSort',
      severity: 'minor',
      title: `${rowsWord(input)} are sorted to keep ${rowsWord(out)}`,
      text: `The plan sorts its input before returning the first rows.${proposal ? ' A B-tree on the ORDER BY columns could supply rows in order and let the query stop early.' : ''}`,
      evidence: `${n.name} · ${n.on} · ${compact(input)} rows in`,
      operator: stopOf(n),
      ...(proposal ? { table: proposal.table, index: proposal } : {}),
    });
  }

  findings.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity] || (b.operator !== undefined ? ops[b.operator]?.share ?? 0 : 0) - (a.operator !== undefined ? ops[a.operator]?.share ?? 0 : 0));
  return {
    operators: ops,
    findings,
    ...(total ? { cost: total } : {}),
    rowsRead,
    ...(plan.rowsOut !== undefined ? { rowsOut: plan.rowsOut } : {}),
    tables: tablesRead.size,
  };
}

/** The key a finding is muted by, on a query: its rule and its table. */
export function muteKey(f: { rule: SqlTuneRule; table?: string }): string {
  return `${f.rule}:${lc(f.table)}`;
}

/** Whether a run deserves the lightbulb (1A): slow, or a plan that reads far more than it gives. */
export function bulbOf(review: { rowsRead: number; findings: SqlTuneFinding[] } | null, ran: { ms: number; rows: number } | null): { text: string } | null {
  if (!ran) return null;
  const slow = ran.ms >= 1000;
  const reads = review && review.rowsRead >= 10_000 && review.rowsRead >= 100 * Math.max(ran.rows, 1);
  if (!slow && !reads) return null;
  const n = review?.findings.length ?? 0;
  const time = ran.ms >= 1000 ? `${(ran.ms / 1000).toFixed(1)} s` : `${ran.ms} ms`;
  const lead = `${time} for ${rowsWord(ran.rows)}${review && review.rowsRead ? `: ${compact(review.rowsRead)} rows read` : ''}.`;
  return { text: `${lead} ${n ? `Ridestack sees ${n} thing${n === 1 ? '' : 's'} to fix in the plan.` : 'Optimize reads its plan.'}` };
}
