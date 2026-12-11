// The gauge of the Data tab (decision 3A): how the estimated plan reaches a table's rows, read
// from SQL Server's SHOWPLAN_XML or PostgreSQL's EXPLAIN (FORMAT JSON). By the key (a seek on
// equality), a range of an index (a seek on a range, or an ordered read that stops early), or
// the whole table (a scan that filters). Pure: no imports but types (tests/sqlPlan.test.mjs).
import type { SqlPlanGauge } from './types';

const SCAN_OPS = new Set(['Table Scan', 'Clustered Index Scan', 'Index Scan', 'Columnstore Index Scan']);
const SEEK_OPS = new Set(['Clustered Index Seek', 'Index Seek']);

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : undefined;
}

const num = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/** SQL Server's estimated plan (SET SHOWPLAN_XML ON), for the table `table` (unquoted). */
export function gaugeFromShowplan(xml: string, table?: string): SqlPlanGauge {
  const stmt = /<StmtSimple\b[^>]*>/.exec(xml)?.[0];
  const cost = num(stmt && attr(stmt, 'StatementSubTreeCost'));
  // Each RelOp up to its end tag: its operator, then what it reads (Object) and how (SeekPredicates, Predicate).
  const ops: { op: string; rows?: number; index?: string; table?: string; eq: boolean; range: boolean; predicate: boolean; ordered: boolean }[] = [];
  const re = /<RelOp\b[^>]*>/g;
  let m: RegExpExecArray | null;
  const starts: { index: number; tag: string }[] = [];
  while ((m = re.exec(xml))) starts.push({ index: m.index, tag: m[0] });
  starts.forEach((s, i) => {
    const op = attr(s.tag, 'PhysicalOp') ?? '';
    if (!SCAN_OPS.has(op) && !SEEK_OPS.has(op)) return;
    // Its body: up to the next RelOp (a scan or seek has none below it).
    const body = xml.slice(s.index, starts[i + 1]?.index ?? xml.length);
    const object = /<Object\b[^>]*>/.exec(body)?.[0] ?? '';
    const scanTag = /<IndexScan\b[^>]*>/.exec(body)?.[0] ?? /<TableScan\b[^>]*>/.exec(body)?.[0] ?? '';
    const seek = /<SeekPredicates>([\s\S]*?)<\/SeekPredicates>/.exec(body)?.[1] ?? '';
    const prefix = /<Prefix\b[^>]*ScanType="EQ"/.test(seek);
    const range = /<(StartRange|EndRange)\b/.test(seek);
    ops.push({
      op,
      rows: num(attr(s.tag, 'EstimatedRowsRead')) ?? num(attr(s.tag, 'EstimateRowsWithoutRowGoal')) ?? num(attr(s.tag, 'EstimateRows')),
      index: attr(object, 'Index')?.replace(/^\[|\]$/g, ''),
      table: attr(object, 'Table')?.replace(/^\[|\]$/g, ''),
      eq: prefix && !range,
      range: range || (prefix && /<Prefix\b[^>]*ScanType="EQ"[\s\S]*<RangeColumns>[\s\S]*<RangeColumns>/.test(seek)),
      predicate: /<Predicate>/.test(body.slice(0, body.indexOf('</RelOp>') > 0 ? body.indexOf('</RelOp>') : undefined)),
      ordered: attr(scanTag, 'Ordered') === 'true',
    });
  });
  const mine = table ? ops.filter((o) => !o.table || o.table.toLowerCase() === table.toLowerCase()) : ops;
  const read = mine[0] ?? ops[0];
  if (!read) return { access: 'unknown', ...(cost !== undefined ? { cost } : {}) };
  let access: SqlPlanGauge['access'];
  if (SEEK_OPS.has(read.op)) access = read.eq ? 'key' : 'range';
  else access = read.predicate ? 'full' : 'range';
  // An ordered read without a filter under TOP stops at TOP's rows.
  const top = /<RelOp\b[^>]*PhysicalOp="Top"[^>]*>/.exec(xml)?.[0];
  const topRows = num(top && attr(top, 'EstimateRows'));
  const rows = access === 'range' && !read.predicate && topRows !== undefined && read.rows !== undefined ? Math.min(read.rows, topRows) : read.rows;
  return {
    access,
    ...(rows !== undefined ? { rows: Math.round(rows) } : {}),
    ...(read.index ? { index: read.index } : {}),
    ...(cost !== undefined ? { cost } : {}),
  };
}

interface PgNode {
  'Node Type'?: string;
  'Index Name'?: string;
  'Index Cond'?: string;
  'Relation Name'?: string;
  Filter?: string;
  'Plan Rows'?: number;
  'Total Cost'?: number;
  Plans?: PgNode[];
}

/** PostgreSQL's EXPLAIN (FORMAT JSON): the parsed JSON or its text. */
export function gaugeFromExplain(explain: unknown, table?: string): SqlPlanGauge {
  let root: PgNode | undefined;
  try {
    const v = typeof explain === 'string' ? JSON.parse(explain) : explain;
    root = (Array.isArray(v) ? v[0]?.Plan : (v as { Plan?: PgNode })?.Plan) as PgNode | undefined;
  } catch {
    return { access: 'unknown' };
  }
  if (!root) return { access: 'unknown' };
  const cost = root['Total Cost'];
  const nodes: PgNode[] = [];
  const walk = (n: PgNode): void => {
    nodes.push(n);
    for (const c of n.Plans ?? []) walk(c);
  };
  walk(root);
  const reads = nodes.filter((n) => /Scan$/.test(n['Node Type'] ?? '') && n['Node Type'] !== 'Bitmap Index Scan');
  const read = (table ? reads.find((n) => n['Relation Name']?.toLowerCase() === table.toLowerCase()) : undefined) ?? reads[0];
  if (!read) return { access: 'unknown', ...(cost !== undefined ? { cost } : {}) };
  const type = read['Node Type'] ?? '';
  // A sort above the read: every row is read before the first one comes.
  const sorted = nodes.some((n) => n['Node Type'] === 'Sort');
  let access: SqlPlanGauge['access'];
  let index = read['Index Name'];
  if (type === 'Seq Scan') access = read.Filter || sorted ? 'full' : 'range';
  else if (type === 'Bitmap Heap Scan') {
    access = 'range';
    index = nodes.find((n) => n['Node Type'] === 'Bitmap Index Scan')?.['Index Name'];
  } else if (type === 'Index Scan' || type === 'Index Only Scan') {
    const cond = read['Index Cond'] ?? '';
    access = cond && !/[<>]|<>|!=|~~/.test(cond) && /=/.test(cond) ? 'key' : 'range';
  } else access = 'unknown';
  // Under LIMIT, a read that isn't sorted after stops at the limit.
  const limit = root['Node Type'] === 'Limit' && !sorted && !read.Filter ? root['Plan Rows'] : undefined;
  const rows = limit !== undefined && read['Plan Rows'] !== undefined ? Math.min(limit, read['Plan Rows']) : read['Plan Rows'];
  return {
    access,
    ...(rows !== undefined ? { rows } : {}),
    ...(index ? { index } : {}),
    ...(cost !== undefined ? { cost } : {}),
  };
}

/** The gauge in words: "By the key", "A range of IX_Orders_Status", "The whole table". */
export function gaugeWords(g: SqlPlanGauge): { title: string; short: string } {
  const rows = g.rows !== undefined ? `${g.rows.toLocaleString('en-US')} row${g.rows === 1 ? '' : 's'} read` : '';
  switch (g.access) {
    case 'key':
      return { title: g.index ? `By the key (${g.index})` : 'By the key', short: rows || 'a few rows' };
    case 'range':
      return { title: g.index ? `A range of ${g.index}` : 'A range, in order', short: rows };
    case 'full':
      return { title: 'The whole table', short: rows ? `${rows}: no index helps this filter` : 'no index helps this filter' };
    default:
      return { title: g.quiet ? 'The plan is quiet' : 'Unknown plan', short: g.quiet ?? '' };
  }
}

/**
 * Rows a change is expected to touch, by its estimated plan (17A's row limit, checked again
 * while it runs): SQL Server's StatementEstRows; PostgreSQL's rows under ModifyTable.
 */
export function estimatedRows(engine: 'sqlserver' | 'postgres', plan: unknown): number | null {
  if (engine === 'sqlserver') {
    const m = /StatementEstRows="([0-9.eE+-]+)"/.exec(String(plan ?? ''));
    return m ? Math.ceil(Number(m[1])) : null;
  }
  try {
    const v = typeof plan === 'string' ? JSON.parse(plan) : plan;
    const root = (Array.isArray(v) ? v[0]?.Plan : (v as { Plan?: PgNode })?.Plan) as PgNode | undefined;
    if (!root) return null;
    const under = root['Node Type'] === 'ModifyTable' ? root.Plans?.[0] : root;
    const rows = (under as { 'Plan Rows'?: number } | undefined)?.['Plan Rows'];
    return typeof rows === 'number' ? Math.ceil(rows) : null;
  } catch {
    return null;
  }
}
