// Reading a table page after page by key (decision 3A): the SELECT * rewritten (the columns
// shown named, the version column added, heavy columns cut to 200 characters), the sentence's
// conditions as parameters, and the next page starting after the last row read, never OFFSET.
// Each part is written so an index serves it (checked on real plans, SQL Server and PostgreSQL):
// a varchar column compared as varchar, the next page as a range, the key following the sort's
// direction, each engine's own NULL order.
// Also the sentence itself ("Show Orders where Status is Shipped, newest first") and the
// identifiers of each engine, and the statements of a ticket of edits (decision 4A): each row
// named by its key and changed only if its version is the one read, the opposite statements
// kept as the return ticket, Copy as INSERT. Pure: no imports but types (tests/sqlPaging.test.mjs
// and tests/sqlEdits.test.mjs read it).
import type { SqlCellChange, SqlColumn, SqlCondition, SqlEdit, SqlEngine, SqlPageRequest, SqlPart, SqlSort, SqlTableDetails, SqlTicket, SqlValue } from './types';

export const PAGE_SIZE = 50;
/** A table without a key isn't paged: the first rows, then Stop. */
export const NO_KEY_LIMIT = 1000;
/** Heavy columns are cut to this many characters in the table (read in full when the row opens). */
export const CUT_CHARS = 200;
/** Binary columns are cut to this many bytes. */
export const CUT_BYTES = 100;

/** A name quoted for the engine: [a]]b] or "a""b". */
export function quoteIdent(engine: SqlEngine, name: string): string {
  return engine === 'sqlserver' ? `[${name.replace(/]/g, ']]')}]` : `"${name.replace(/"/g, '""')}"`;
}

/** schema.name, both quoted. */
export function qualified(engine: SqlEngine, schema: string, name: string): string {
  return `${quoteIdent(engine, schema)}.${quoteIdent(engine, name)}`;
}

/** Builds a SELECT TOP (100) * / LIMIT 100 query for the console. */
export function buildSelectPreviewSql(engine: SqlEngine, schema: string, name: string): string {
  const full = qualified(engine, schema, name);
  return engine === 'postgres' ? `SELECT *\nFROM ${full}\nLIMIT 100;` : `SELECT TOP (100) *\nFROM ${full};`;
}

/** A literal for display only (the SQL line): never sent, the values go as parameters. */
export function literal(engine: SqlEngine, value: string | null): string {
  if (value === null) return 'NULL';
  if (/^-?\d+(\.\d+)?$/.test(value) && value.length < 16) return value;
  return `${engine === 'sqlserver' ? 'N' : ''}'${value.replace(/'/g, "''")}'`;
}

const TEXT_TYPES = new Set(['char', 'nchar', 'varchar', 'nvarchar', 'text', 'ntext', 'character', 'character varying', 'bpchar', 'citext', 'name', 'sysname']);
const BINARY_TYPES = new Set(['binary', 'varbinary', 'image', 'bytea']);
const DATE_TYPES = new Set([
  'date', 'datetime', 'datetime2', 'smalldatetime', 'datetimeoffset', 'time',
  'timestamp', 'timestamptz', 'timestamp without time zone', 'timestamp with time zone', 'timetz', 'time without time zone', 'time with time zone',
]);
const NUMBER_TYPES = new Set([
  'int', 'bigint', 'smallint', 'tinyint', 'decimal', 'numeric', 'float', 'real', 'money', 'smallmoney',
  'integer', 'int2', 'int4', 'int8', 'float4', 'float8', 'double precision', 'serial', 'bigserial',
]);

export function isTextType(dataType: string): boolean {
  return TEXT_TYPES.has(dataType.toLowerCase());
}
export function isBinaryType(dataType: string): boolean {
  return BINARY_TYPES.has(dataType.toLowerCase());
}
export function isDateType(dataType: string): boolean {
  return DATE_TYPES.has(dataType.toLowerCase());
}
export function isNumberType(dataType: string): boolean {
  return NUMBER_TYPES.has(dataType.toLowerCase());
}

/** Large columns, cut in the table: (n)varchar(max), varbinary(max), text, ntext, image, xml; PostgreSQL's text, json, jsonb, xml, bytea. */
export function isHeavyType(engine: SqlEngine, column: Pick<SqlColumn, 'type' | 'dataType'>): boolean {
  const d = column.dataType.toLowerCase();
  if (engine === 'sqlserver') return /\(max\)/i.test(column.type) || ['text', 'ntext', 'image', 'xml', 'geography', 'geometry', 'hierarchyid', 'sql_variant'].includes(d);
  return ['text', 'json', 'jsonb', 'xml', 'bytea', 'tsvector', 'citext'].includes(d) || ((d === 'character varying' || d === 'varchar') && !/\(\d+\)/.test(column.type));
}

/** A parameter placeholder: @p0 (tedious), $1 (pg). */
export function placeholder(engine: SqlEngine, index: number): string {
  return engine === 'sqlserver' ? `@p${index}` : `$${index + 1}`;
}

/** SQL Server's CONVERT style that writes a value as text and reads it back exactly. */
function sqlServerStyle(c: SqlColumn): number | undefined {
  const d = c.dataType.toLowerCase();
  if (['datetime', 'datetime2', 'smalldatetime', 'datetimeoffset', 'time', 'date'].includes(d)) return 126;
  if (d === 'float' || d === 'real') return 3;
  if (d === 'binary' || d === 'varbinary' || d === 'timestamp' || d === 'rowversion') return 1;
  if (d === 'money' || d === 'smallmoney') return 2;
  return undefined;
}

/**
 * The column as exact text: CONVERT(nvarchar(4000), c, 126), c::text. 4,000 characters do for
 * a key or a version (the cursor, what an edit names); `full` (nvarchar(max)) for a value that
 * puts a row back or copies it (the return ticket, the copy before, Export): never cut.
 */
export function asText(engine: SqlEngine, c: SqlColumn, full = false): string {
  const q = quoteIdent(engine, c.name);
  if (engine === 'postgres') return `${q}::text`;
  const style = sqlServerStyle(c);
  // A rowversion converts to text only through binary.
  const d = c.dataType.toLowerCase();
  const v = d === 'timestamp' || d === 'rowversion' ? `CAST(${q} AS binary(8))` : q;
  return `CONVERT(nvarchar(${full ? 'max' : 4000}), ${v}${style !== undefined ? `, ${style}` : ''})`;
}

/**
 * A text parameter read back as the column's type. A varchar or char column whose collation
 * is given (SqlColumn's `collation`, filled where it isn't the database's) is read back in its own
 * code page: CAST(nvarchar AS varchar) would otherwise use the database's, and a character it
 * lacks (Japanese text in a Latin1 database) becomes ?, so the next page never finds its place.
 */
export function fromText(engine: SqlEngine, c: SqlColumn & { collation?: string }, param: string): string {
  if (engine === 'postgres') return `${param}::${pgCastType(c)}`;
  const style = sqlServerStyle(c);
  const d = c.dataType.toLowerCase();
  const type = d === 'timestamp' || d === 'rowversion' ? 'binary(8)' : c.type;
  if (style !== undefined) return `CONVERT(${type}, ${param}, ${style})`;
  const collate = (d === 'varchar' || d === 'char') && c.collation && /^\w+$/.test(c.collation) ? ` COLLATE ${c.collation}` : '';
  return `CAST(${param}${collate} AS ${type})`;
}

/** PostgreSQL's type to cast a text parameter to (the declared type, without array or default noise). */
function pgCastType(c: SqlColumn): string {
  return c.type.replace(/[^\w\s(),."[\]]/g, '') || 'text';
}

/** The column as the table shows it: a heavy one cut (one character more, to tell it was cut). */
export function shownExpr(engine: SqlEngine, c: SqlColumn): { expr: string; cut: boolean } {
  const q = quoteIdent(engine, c.name);
  if (!isHeavyType(engine, c)) return { expr: q, cut: false };
  const d = c.dataType.toLowerCase();
  if (engine === 'sqlserver') {
    if (isBinaryType(d)) return { expr: `SUBSTRING(${q}, 1, ${CUT_BYTES + 1}) AS ${q}`, cut: true };
    if (['xml', 'geography', 'geometry', 'hierarchyid', 'sql_variant'].includes(d)) {
      return { expr: `LEFT(CAST(${q} AS nvarchar(max)), ${CUT_CHARS + 1}) AS ${q}`, cut: true };
    }
    // The legacy text and ntext refuse LEFT.
    if (d === 'text' || d === 'ntext') return { expr: `SUBSTRING(${q}, 1, ${CUT_CHARS + 1}) AS ${q}`, cut: true };
    return { expr: `LEFT(${q}, ${CUT_CHARS + 1}) AS ${q}`, cut: true };
  }
  if (d === 'bytea') return { expr: `substring(${q} from 1 for ${CUT_BYTES + 1}) AS ${q}`, cut: true };
  // text and varchar are cut as they are; json, jsonb, xml… are written as text first.
  const asIs = d === 'text' || d === 'varchar' || d === 'character varying';
  return { expr: `left(${asIs ? q : `${q}::text`}, ${CUT_CHARS + 1}) AS ${q}`, cut: true };
}

/** Printable ASCII: the same bytes in every code page, so a varchar column can be compared with it as varchar. */
const ASCII_TEXT = /^[\x20-\x7E]*$/;

/** The operators a varchar index can serve as varchar (is, is not, in, starts with). */
const VARCHAR_OPS: SqlCondition['op'][] = ['is', 'isNot', 'in', 'startsWith'];

/**
 * SQL Server: a varchar or char column against an nvarchar parameter is converted to nvarchar on
 * every row, so no index seek is possible (SQL collations). With ASCII values the comparison is made
 * as varchar, in the column's own collation, and the index serves it. Other values keep the nvarchar
 * one: a character outside the column's code page would turn into ?. So do the operators that
 * wouldn't seek (contains) and the ordering ones (is more than…): a SQL collation orders punctuation
 * differently as varchar and as nvarchar.
 */
function asciiTextCondition(engine: SqlEngine, c: SqlColumn, cond: SqlCondition, values: string[]): boolean {
  if (engine !== 'sqlserver' || !VARCHAR_OPS.includes(cond.op)) return false;
  const d = c.dataType.toLowerCase();
  return (d === 'varchar' || d === 'char') && values.every((v) => ASCII_TEXT.test(v));
}

/** A text parameter as the operand of a text column: varchar when `ascii` (see asciiTextCondition). */
function textParam(p: string, ascii: boolean): string {
  return ascii ? `CAST(${p} AS varchar(max))` : p;
}

/** A text value written in place: always quoted, a number too ('00123' is not 123), as varchar when `ascii`. */
function textLiteral(engine: SqlEngine, value: string, ascii: boolean): string {
  return `${engine === 'sqlserver' && !ascii ? 'N' : ''}'${value.replace(/'/g, "''")}'`;
}

/** A value written in place for a column: a text column's is always quoted. */
function literalFor(engine: SqlEngine, c: SqlColumn, value: string): string {
  return isTextType(c.dataType) ? textLiteral(engine, value, false) : literal(engine, value);
}

/** A text column as it is compared: SQL Server's text and ntext only through a cast (they refuse = and <). */
function comparedColumn(engine: SqlEngine, c: SqlColumn): string {
  const d = c.dataType.toLowerCase();
  const q = quoteIdent(engine, c.name);
  return engine === 'sqlserver' && (d === 'text' || d === 'ntext') ? `CAST(${q} AS nvarchar(max))` : q;
}

/** A comparison of the sentence: `p` is its value as parameter, or written in place; a text column's is the operand itself. */
function conditionSql(engine: SqlEngine, c: SqlColumn, cond: SqlCondition, p: string): string {
  const q = quoteIdent(engine, c.name);
  const cmp = comparedColumn(engine, c);
  const text = isTextType(c.dataType);
  const asStr = text ? q : engine === 'sqlserver' ? `CAST(${q} AS nvarchar(max))` : `${q}::text`;
  const like = engine === 'postgres' ? 'ILIKE' : 'LIKE';
  const operand = text ? p : fromText(engine, c, p);
  switch (cond.op) {
    case 'isNull':
      return `${q} IS NULL`;
    case 'isNotNull':
      return `${q} IS NOT NULL`;
    case 'contains':
    case 'startsWith':
      return `${asStr} ${like} ${p} ESCAPE '\\'`;
    case 'is':
      return `${cmp} = ${operand}`;
    case 'isNot':
      return `(${cmp} <> ${operand} OR ${q} IS NULL)`;
    case 'gt':
      return `${cmp} > ${operand}`;
    case 'gte':
      return `${cmp} >= ${operand}`;
    case 'lt':
      return `${cmp} < ${operand}`;
    case 'lte':
      return `${cmp} <= ${operand}`;
    case 'in':
      return `${cmp} IN (${p})`;
  }
}

/** A LIKE pattern for a typed value: its % _ and \ escaped. */
export function likePattern(value: string, op: 'contains' | 'startsWith'): string {
  const v = value.replace(/[\\%_[]/g, (m) => `\\${m}`);
  return op === 'contains' ? `%${v}%` : `${v}%`;
}

export interface BuiltQuery {
  /** What is sent, with placeholders. */
  sql: string;
  /** The parameters, in order, as text (cast in SQL to the column's type). */
  params: (string | null)[];
  /** The same text, its parameters written in place, in parts (the rewritten ones marked). */
  parts: SqlPart[];
}

export interface PageQuery extends BuiltQuery {
  /** SELECT * FROM … WHERE … ORDER BY …: what was asked. */
  asked: string;
  /** The columns shown, in order. */
  shown: SqlColumn[];
  /** Their indexes that are cut. */
  cut: number[];
  /** The cursor's columns, in order (sort first, then the key), read as __c0, __c1… */
  cursor: SqlColumn[];
  /** Read in a column of its own, __v (a rowversion column, xmin). */
  version?: string;
  /** No key: the first NO_KEY_LIMIT rows. */
  noKey: boolean;
  /** Rows asked for (one more than a page, to know whether more follow). */
  limit: number;
}

function columnOf(details: SqlTableDetails, name: string): SqlColumn {
  const c = details.columns.find((x) => x.name === name);
  if (!c) throw new Error(`${details.name} has no column ${name}.`);
  return c;
}

/** The WHERE of the sentence, its values as parameters starting at `first`. */
export function whereOf(
  engine: SqlEngine,
  details: SqlTableDetails,
  conditions: SqlCondition[],
  first = 0,
): { sql: string[]; params: (string | null)[]; shown: string[] } {
  const sql: string[] = [];
  const shown: string[] = [];
  const params: (string | null)[] = [];
  for (const cond of conditions) {
    const c = columnOf(details, cond.column);
    if (cond.op === 'isNull' || cond.op === 'isNotNull') {
      const s = conditionSql(engine, c, cond, '');
      sql.push(s);
      shown.push(s);
      continue;
    }
    if (cond.op === 'in') {
      const q = quoteIdent(engine, c.name);
      const text = isTextType(c.dataType);
      const list = (cond.values ?? []).slice(0, 100);
      const hasNull = list.includes(null);
      const nonNull = list.filter((x): x is string => x !== null);
      if (nonNull.length === 0) {
        const s = hasNull ? `${q} IS NULL` : '1 = 0';
        sql.push(s);
        shown.push(s);
        continue;
      }
      const ascii = text && asciiTextCondition(engine, c, cond, nonNull);
      const phs: string[] = [];
      const lits: string[] = [];
      for (const v of nonNull) {
        const p = placeholder(engine, first + params.length);
        params.push(v);
        phs.push(text ? textParam(p, ascii) : fromText(engine, c, p));
        lits.push(text ? textLiteral(engine, v, ascii) : fromText(engine, c, literal(engine, v)));
      }
      const cmp = comparedColumn(engine, c);
      const inSql = `${cmp} IN (${phs.join(', ')})`;
      const inShown = `${cmp} IN (${lits.join(', ')})`;
      sql.push(hasNull ? `(${inSql} OR ${q} IS NULL)` : inSql);
      shown.push(hasNull ? `(${inShown} OR ${q} IS NULL)` : inShown);
      continue;
    }
    const value = cond.value ?? '';
    const v = cond.op === 'contains' || cond.op === 'startsWith' ? likePattern(value, cond.op) : value;
    const text = isTextType(c.dataType);
    const ascii = text && asciiTextCondition(engine, c, cond, [v]);
    const p = placeholder(engine, first + params.length);
    params.push(v);
    sql.push(conditionSql(engine, c, cond, text ? textParam(p, ascii) : p));
    shown.push(conditionSql(engine, c, cond, text ? textLiteral(engine, v, ascii) : literal(engine, v)));
  }
  return { sql, params, shown };
}

/**
 * ORDER BY of the reading: the sort, then the key (in the sort's direction, so one index read
 * forward or backward gives the whole order). NULL keeps each engine's own place: the lowest
 * value in SQL Server, the highest in PostgreSQL, where an index has it too.
 */
function orderOf(engine: SqlEngine, cursor: SqlColumn[], dirs: boolean[], cut?: { table: string; names: Set<string> }): string {
  // A name in ORDER BY means the output column before the table's: a cut (heavy) column is written through its table.
  const name = (c: SqlColumn): string => (cut?.names.has(c.name) ? `${quoteIdent(engine, cut.table)}.` : '') + quoteIdent(engine, c.name);
  return cursor.map((c, i) => `${name(c)}${dirs[i] ? ' DESC' : ''}`).join(', ');
}

/**
 * The rows after `after` in that order: (a > x) OR (a = x AND b > y)…, NULL being the lowest
 * value in SQL Server and the highest in PostgreSQL. A bound on the first column comes before
 * it (a >= x), which an index can seek: the OR alone is read as a filter from the start of the
 * index. PostgreSQL compares the columns as one row ((a, b) > (x, y)) when none can be NULL and
 * they all go the same way. Returns the predicate with placeholders and as shown.
 */
export function seekOf(
  engine: SqlEngine,
  cursor: SqlColumn[],
  dirs: boolean[],
  after: (string | null)[],
  first: number,
): { sql: string; shown: string; params: (string | null)[] } | null {
  const params: (string | null)[] = [];
  const ph: string[] = [];
  const lit: string[] = [];
  after.forEach((v, i) => {
    if (v === null) {
      ph.push('NULL');
      lit.push('NULL');
    } else {
      ph.push(fromText(engine, cursor[i], placeholder(engine, first + params.length)));
      params.push(v);
      lit.push(fromText(engine, cursor[i], literalFor(engine, cursor[i], v)));
    }
  });
  const nullsLow = engine === 'sqlserver';
  const rowValue = engine === 'postgres' && cursor.length > 1 && dirs.every((d) => d === dirs[0]) && cursor.every((c, i) => !c.nullable && after[i] !== null);
  const build = (vals: string[]): string | null => {
    if (rowValue) return `(${cursor.map((c) => quoteIdent(engine, c.name)).join(', ')}) ${dirs[0] ? '<' : '>'} (${vals.join(', ')})`;
    const ors: string[] = [];
    for (let i = 0; i < cursor.length; i++) {
      const ands: string[] = [];
      for (let j = 0; j < i; j++) {
        const q = quoteIdent(engine, cursor[j].name);
        ands.push(after[j] === null ? `${q} IS NULL` : `${q} = ${vals[j]}`);
      }
      const q = quoteIdent(engine, cursor[i].name);
      const desc = dirs[i];
      // Where NULL sorts in this direction: after every value, or before them all.
      const nullLast = desc ? nullsLow : !nullsLow;
      let step: string | null;
      if (after[i] === null) step = nullLast ? null : `${q} IS NOT NULL`;
      else if (nullLast && cursor[i].nullable) step = `(${q} ${desc ? '<' : '>'} ${vals[i]} OR ${q} IS NULL)`;
      else step = `${q} ${desc ? '<' : '>'} ${vals[i]}`;
      if (step === null) continue;
      ands.push(step);
      ors.push(ands.length > 1 ? `(${ands.join(' AND ')})` : ands[0]);
    }
    if (ors.length === 0) return null;
    if (ors.length === 1) return ors[0];
    // The first column's range, as one condition the index can seek (rows with NULL after the cursor: SQL Server's second range only).
    let bound = '';
    if (after[0] !== null) {
      const q = quoteIdent(engine, cursor[0].name);
      const nullAfter = cursor[0].nullable && (dirs[0] ? nullsLow : !nullsLow);
      if (!nullAfter) bound = `${q} ${dirs[0] ? '<=' : '>='} ${vals[0]} AND `;
      else if (nullsLow) bound = `(${q} <= ${vals[0]} OR ${q} IS NULL) AND `;
    }
    return `${bound}(${ors.join(' OR ')})`;
  };
  const sql = build(ph);
  const shown = build(lit);
  if (sql === null || shown === null) return null;
  return { sql, shown, params };
}

/**
 * A page of a table: named columns (hidden ones not read), the version column, heavy ones
 * cut, the cursor's columns as exact text, the sentence's WHERE, the key's ORDER BY, and the
 * rows after the last one read. Names are checked against the table's columns.
 */
export function buildPageQuery(engine: SqlEngine, details: SqlTableDetails, req: SqlPageRequest): PageQuery {
  const pageSize = Math.min(Math.max(req.pageSize ?? PAGE_SIZE, 1), 500);
  const shown = (req.columns && req.columns.length > 0 ? req.columns : details.columns.map((c) => c.name)).map((n) => columnOf(details, n));
  const allShown = shown.length === details.columns.length;
  const sort = req.sort ? columnOf(details, req.sort.column) : undefined;
  const keyCols = (details.key ?? []).map((n) => columnOf(details, n));
  const noKey = keyCols.length === 0;
  const cursor: SqlColumn[] = [];
  const dirs: boolean[] = [];
  if (sort) {
    cursor.push(sort);
    dirs.push(!!req.sort?.desc);
  }
  for (const k of keyCols) {
    if (!cursor.some((c) => c.name === k.name)) {
      cursor.push(k);
      // The key follows the sort: a descending order is the ascending one reversed, which an index reads backward.
      dirs.push(!!req.sort?.desc);
    }
  }
  const table = qualified(engine, details.schema, details.name);
  const parts: SqlPart[] = [];
  const params: (string | null)[] = [];
  const sqlText: string[] = [];
  const add = (sent: string, display: string = sent, rewritten?: string): void => {
    sqlText.push(sent);
    parts.push(rewritten ? { text: display, rewritten } : { text: display });
  };
  const limit = noKey ? NO_KEY_LIMIT + 1 : pageSize + 1;
  add(engine === 'sqlserver' ? `SELECT TOP (${limit}) ` : 'SELECT ');
  const cut: number[] = [];
  const exprs = shown.map((c, i) => {
    const e = shownExpr(engine, c);
    if (e.cut) cut.push(i);
    return e;
  });
  // The columns in their order, each heavy one marked as cut.
  exprs.forEach((e, i) => {
    const sep = i > 0 ? ', ' : '';
    if (e.cut) add(sep + e.expr, sep + e.expr, `cut to ${CUT_CHARS} characters: read in full when the row opens`);
    else if (i === 0) add(e.expr, e.expr, allShown ? 'named columns: the next pages read the same ones' : 'named columns: a hidden column isn’t read');
    else add(sep + e.expr, sep + e.expr, allShown ? 'named columns: the next pages read the same ones' : 'named columns: a hidden column isn’t read');
  });
  let version: string | undefined;
  if (details.versionColumn && !shown.some((c) => c.name === details.versionColumn)) {
    version = details.versionColumn;
    const v = engine === 'postgres' && version === 'xmin' ? 'xmin::text AS __v' : `${quoteIdent(engine, version)} AS __v`;
    add(`, ${v}`, `, ${v}`, `${version}: to change a row later without overwriting another’s change`);
  }
  cursor.forEach((c, i) => {
    const e = `${asText(engine, c)} AS __c${i}`;
    add(`, ${e}`, `, ${e}`, i === 0 && sort ? 'the sort and the key as text: the next page starts after the last row' : 'the key as text: the next page starts after the last row');
  });
  add(` FROM ${table}`);
  const where = whereOf(engine, details, req.conditions, 0);
  params.push(...where.params);
  const conds = [...where.sql];
  const condsShown = [...where.shown];
  let seekShown: string | undefined;
  if (!noKey && req.after && req.after.length === cursor.length) {
    const seek = seekOf(engine, cursor, dirs, req.after, params.length);
    if (seek) {
      params.push(...seek.params);
      seekShown = seek.shown;
      conds.push(seek.sql);
    } else {
      // Nothing comes after (the last row's sort value was where NULLs end, and the key ended).
      conds.push('1 = 0');
      seekShown = '1 = 0';
    }
  }
  if (conds.length > 0) {
    sqlText.push(` WHERE ${conds.join(' AND ')}`);
    const head = condsShown.length > 0 ? ` WHERE ${condsShown.join(' AND ')}` : ' WHERE ';
    parts.push({ text: head });
    if (seekShown) parts.push({ text: `${condsShown.length > 0 ? ' AND ' : ''}${seekShown}`, rewritten: 'after the last row read: never OFFSET' });
  }
  if (cursor.length > 0) {
    const cutShown = { table: details.name, names: new Set(shown.filter((_, i) => cut.includes(i)).map((c) => c.name)) };
    const order = orderOf(engine, cursor, dirs, cutShown);
    sqlText.push(` ORDER BY ${order}`);
    const sortOnly = sort ? orderOf(engine, [sort], [dirs[0]], cutShown) : '';
    if (sort && cursor.length > 1) {
      parts.push({ text: ` ORDER BY ${sortOnly}` });
      parts.push({ text: `, ${orderOf(engine, cursor.slice(1), dirs.slice(1), cutShown)}`, rewritten: 'the key after the sort: each row has one place' });
    } else if (sort) parts.push({ text: ` ORDER BY ${order}` });
    else parts.push({ text: ` ORDER BY ${order}`, rewritten: 'by the key: pages by key, never OFFSET' });
  }
  if (engine === 'postgres') {
    sqlText.push(` LIMIT ${limit}`);
    parts.push({ text: ` LIMIT ${limit}`, rewritten: noKey ? `no key: the first ${NO_KEY_LIMIT} rows` : `${pageSize} rows, and one to know more follow` });
  } else {
    // TOP sits at the start: its part says so there.
    parts[0] = { text: parts[0].text, rewritten: noKey ? `no key: the first ${NO_KEY_LIMIT} rows` : `${pageSize} rows, and one to know more follow` };
  }
  const askedWhere = where.shown.length > 0 ? ` WHERE ${where.shown.join(' AND ')}` : '';
  const askedOrder = sort ? ` ORDER BY ${quoteIdent(engine, sort.name)}${req.sort?.desc ? ' DESC' : ''}` : '';
  return {
    sql: sqlText.join(''),
    params,
    parts,
    asked: `SELECT * FROM ${table}${askedWhere}${askedOrder}`,
    shown,
    cut,
    cursor,
    ...(version ? { version } : {}),
    noKey,
    limit,
  };
}

/** COUNT of the sentence's rows (Count them). */
export function buildCountQuery(engine: SqlEngine, details: SqlTableDetails, conditions: SqlCondition[]): BuiltQuery {
  const table = qualified(engine, details.schema, details.name);
  const where = whereOf(engine, details, conditions);
  const w = where.sql.length > 0 ? ` WHERE ${where.sql.join(' AND ')}` : '';
  const ws = where.shown.length > 0 ? ` WHERE ${where.shown.join(' AND ')}` : '';
  const head = engine === 'sqlserver' ? 'SELECT COUNT_BIG(*)' : 'SELECT count(*)';
  return { sql: `${head} FROM ${table}${w}`, params: where.params, parts: [{ text: `${head} FROM ${table}${ws}` }] };
}

/** One row in full (every column, heavy ones whole) by its key: the cursor's last values. */
export function buildRowQuery(engine: SqlEngine, details: SqlTableDetails, cursorColumns: SqlColumn[], cursor: (string | null)[]): BuiltQuery {
  const key = details.key ?? [];
  if (key.length === 0) throw new Error(`${details.name} has no key: its rows can’t be read again one by one.`);
  const table = qualified(engine, details.schema, details.name);
  const params: (string | null)[] = [];
  const conds: string[] = [];
  const shown: string[] = [];
  for (const name of key) {
    const i = cursorColumns.findIndex((c) => c.name === name);
    if (i < 0) throw new Error('The row’s key is missing.');
    const c = cursorColumns[i];
    const v = cursor[i];
    const q = quoteIdent(engine, name);
    if (v === null) {
      conds.push(`${q} IS NULL`);
      shown.push(`${q} IS NULL`);
    } else {
      conds.push(`${q} = ${fromText(engine, c, placeholder(engine, params.length))}`);
      params.push(v);
      shown.push(`${q} = ${fromText(engine, c, literalFor(engine, c, v))}`);
    }
  }
  const cols = details.columns.map((c) => quoteIdent(engine, c.name)).join(', ');
  return {
    sql: `SELECT ${cols} FROM ${table} WHERE ${conds.join(' AND ')}`,
    params,
    parts: [{ text: `SELECT ${cols} FROM ${table} WHERE ${shown.join(' AND ')}` }],
  };
}

/** The cursor columns of a request, in order (sort first, then the key): what buildRowQuery reads a row's key from. */
export function cursorColumnsOf(details: SqlTableDetails, sort: SqlSort | undefined): SqlColumn[] {
  const out: SqlColumn[] = [];
  if (sort) out.push(columnOf(details, sort.column));
  for (const k of details.key ?? []) if (!out.some((c) => c.name === k)) out.push(columnOf(details, k));
  return out;
}

// ─── The sentence ───────────────────────────────────────────────────────────────────────────

const OP_WORDS: Record<SqlCondition['op'], string> = {
  is: 'is',
  isNot: 'is not',
  in: 'in',
  contains: 'contains',
  startsWith: 'starts with',
  gt: 'is more than',
  gte: 'is at least',
  lt: 'is less than',
  lte: 'is at most',
  isNull: 'is empty',
  isNotNull: 'is not empty',
};

/** What an operator is called in the sentence. */
export function opWords(op: SqlCondition['op'], dataType?: string): string {
  if (dataType && isDateType(dataType)) {
    if (op === 'gt') return 'is after';
    if (op === 'lt') return 'is before';
    if (op === 'gte') return 'is on or after';
    if (op === 'lte') return 'is on or before';
  }
  return OP_WORDS[op];
}

/** How a sort reads: "newest first", "largest first", "A to Z", or "by Name, descending". */
export function sortWords(sort: SqlSort, column: Pick<SqlColumn, 'dataType'> | undefined): string {
  const d = column?.dataType ?? '';
  if (isDateType(d)) return sort.desc ? 'newest first' : 'oldest first';
  if (isNumberType(d)) return `${sort.desc ? 'largest' : 'smallest'} ${sort.column} first`;
  if (isTextType(d)) return `${sort.column} ${sort.desc ? 'Z to A' : 'A to Z'}`;
  return `by ${sort.column}${sort.desc ? ', descending' : ''}`;
}

/** "Show Orders where Status is Shipped and Total is more than 100, newest first". */
export function sentenceOf(table: string, conditions: SqlCondition[], sort: SqlSort | undefined, columns: Pick<SqlColumn, 'name' | 'dataType'>[]): string {
  const type = (n: string): string | undefined => columns.find((c) => c.name === n)?.dataType;
  const conds = conditions.map((c) => {
    const words = opWords(c.op, type(c.column));
    if (c.op === 'isNull' || c.op === 'isNotNull') return `${c.column} ${words}`;
    if (c.op === 'in') return `${c.column} ${words} ${(c.values ?? []).map((v) => (v === null ? 'NULL' : v)).join(', ')}`;
    return `${c.column} ${words} ${c.value ?? ''}`;
  });
  const where = conds.length > 0 ? ` where ${conds.join(' and ')}` : '';
  const sorted = sort ? `, ${sortWords(sort, columns.find((c) => c.name === sort.column))}` : '';
  return `Show ${table}${where}${sorted}`;
}

/** The ops a column offers in the sentence. */
export function opsFor(column: Pick<SqlColumn, 'dataType' | 'nullable'>): SqlCondition['op'][] {
  const ops: SqlCondition['op'][] = ['is', 'isNot'];
  if (isTextType(column.dataType)) ops.push('contains', 'startsWith');
  if (isNumberType(column.dataType) || isDateType(column.dataType) || isTextType(column.dataType)) ops.push('gt', 'gte', 'lt', 'lte');
  if (column.nullable) ops.push('isNull', 'isNotNull');
  return ops;
}

// ─── Changes (lot 2): the ticket of edits ───────────────────────────────────────────────────

/** Rows a ticket holds at most (an import beyond it is refused: the console is for more). */
export const TICKET_LIMIT = 5000;

/**
 * A value typed by the user (or imported) read as the column's type: CAST, forgiving of how a
 * date is written; binary from 0x… hexadecimal. Exact values (read by Ridestack) use fromText.
 */
export function castUserText(engine: SqlEngine, c: SqlColumn, param: string): string {
  if (engine === 'postgres') return `${param}::${pgCastType(c)}`;
  const d = c.dataType.toLowerCase();
  if (isBinaryType(d)) return `CONVERT(${c.type}, ${param}, 1)`;
  return `CAST(${param} AS ${c.type})`;
}

/** Why a column can't be changed in a ticket, or null: it is computed, a version, an identity, or part of the key. */
export function notEditable(details: SqlTableDetails, c: SqlColumn): string | null {
  if (details.kind !== 'table') return 'A view’s rows are changed in their table.';
  if (!details.key || details.key.length === 0) return `${details.name} has no key: its rows stay read only (the console can change them).`;
  if (c.computed) return `${c.name} is computed from other columns.`;
  if (c.rowVersion) return `${c.name} is the row’s version: the server writes it.`;
  if (c.identity) return `${c.name} is numbered by the table.`;
  if (details.key.includes(c.name)) return `${c.name} is part of the key: change it in the console.`;
  return null;
}

/** The columns an INSERT names: not computed, not the version, an identity only when its value is given. */
export function insertableColumns(details: SqlTableDetails, withIdentity = false): SqlColumn[] {
  return details.columns.filter((c) => !c.computed && !c.rowVersion && (withIdentity || !c.identity));
}

/** The column as exact text, read from INSERTED (SQL Server's OUTPUT). */
function insertedText(engine: SqlEngine, c: SqlColumn): string {
  const t = asText(engine, c);
  return engine === 'sqlserver' ? t.replace(quoteIdent(engine, c.name), `INSERTED.${quoteIdent(engine, c.name)}`) : t;
}

/** The version column as exact text: xmin::text, CONVERT(nvarchar(4000), [rv], 1). */
function versionText(engine: SqlEngine, name: string, prefix = ''): string {
  if (engine === 'postgres') return 'xmin::text';
  return `CONVERT(nvarchar(4000), CAST(${prefix}${quoteIdent(engine, name)} AS binary(8)), 1)`;
}

interface Params {
  params: (string | null)[];
}

function addValue(engine: SqlEngine, p: Params, c: SqlColumn, value: string | null, exact: boolean): { sql: string; shown: string } {
  if (value === null) return { sql: 'NULL', shown: 'NULL' };
  const ph = placeholder(engine, p.params.length);
  p.params.push(value);
  const cast = exact ? fromText : castUserText;
  return { sql: cast(engine, c, ph), shown: cast(engine, c, literalFor(engine, c, value)) };
}

/** The row's key (and version) as a WHERE: [Id] = CAST(@p0 AS int) AND [rv] = CONVERT(binary(8), @p1, 1). */
function keyWhere(engine: SqlEngine, details: SqlTableDetails, p: Params, key: (string | null)[], version: string | null | undefined): { sql: string; shown: string } {
  const names = details.key ?? [];
  if (names.length === 0 || key.length !== names.length) throw new Error(`${details.name} has no key: its rows can’t be changed one by one.`);
  const sql: string[] = [];
  const shown: string[] = [];
  names.forEach((n, i) => {
    const c = columnOf(details, n);
    const q = quoteIdent(engine, n);
    if (key[i] === null) {
      sql.push(`${q} IS NULL`);
      shown.push(`${q} IS NULL`);
      return;
    }
    const v = addValue(engine, p, c, key[i], true);
    sql.push(`${q} = ${v.sql}`);
    shown.push(`${q} = ${v.shown}`);
  });
  if (version !== undefined && version !== null && details.versionColumn) {
    const ph = placeholder(engine, p.params.length);
    p.params.push(version);
    if (engine === 'postgres') {
      sql.push(`xmin = ${ph}::xid`);
      shown.push(`xmin = ${literal(engine, version)}::xid`);
    } else {
      const q = quoteIdent(engine, details.versionColumn);
      sql.push(`${q} = CONVERT(binary(8), ${ph}, 1)`);
      shown.push(`${q} = ${version}`);
    }
  }
  return { sql: sql.join(' AND '), shown: shown.join(' AND ') };
}

export interface EditStatement extends BuiltQuery {
  /** What the review shows: the statement with its values in place. */
  shown: string;
}

/**
 * The row of an update or a delete, locked and read before it changes (in the same transaction):
 * every column as exact text (the return ticket, the copy before), its version as __v, then the
 * expected columns as the window shows them (to tell a change made meanwhile).
 */
export function buildLockRead(engine: SqlEngine, details: SqlTableDetails, key: (string | null)[], expected: string[] = []): EditStatement {
  const p: Params = { params: [] };
  const w = keyWhere(engine, details, p, key, undefined);
  // In full: what it reads is what the return ticket and the copy before put back.
  const cols = details.columns.map((c) => asText(engine, c, true));
  const v = details.versionColumn ? versionText(engine, details.versionColumn) : 'NULL';
  const exp = expected.map((n) => quoteIdent(engine, columnOf(details, n).name));
  const list = [...cols, `${v} AS __v`, ...exp].join(', ');
  const table = qualified(engine, details.schema, details.name);
  const sql =
    engine === 'sqlserver'
      ? `SELECT ${list} FROM ${table} WITH (UPDLOCK, ROWLOCK, HOLDLOCK) WHERE ${w.sql}`
      : `SELECT ${list} FROM ${table} WHERE ${w.sql} FOR UPDATE`;
  return { sql, params: p.params, parts: [{ text: sql }], shown: sql };
}

/**
 * One edit's statement. An update or a delete names its row by key and, where the table has
 * one, its version (another's change since makes it miss: 0 rows, a conflict); an update and an
 * insert give back what the return ticket needs (the new version; the new key).
 */
export function buildEdit(engine: SqlEngine, details: SqlTableDetails, edit: SqlEdit): EditStatement {
  const table = qualified(engine, details.schema, details.name);
  const p: Params = { params: [] };
  const version = details.versionColumn;
  const keyCols = (details.key ?? []).map((n) => columnOf(details, n));
  if (edit.kind === 'update') {
    if (edit.set.length === 0) throw new Error('An update changes at least one column.');
    const sets: string[] = [];
    const shownSets: string[] = [];
    for (const change of edit.set) {
      const c = columnOf(details, change.column);
      if (!edit.exact) {
        const why = notEditable(details, c);
        if (why) throw new Error(why);
      }
      const v = addValue(engine, p, c, change.value, !!edit.exact);
      sets.push(`${quoteIdent(engine, c.name)} = ${v.sql}`);
      shownSets.push(`${quoteIdent(engine, c.name)} = ${v.shown}`);
    }
    const w = keyWhere(engine, details, p, edit.key, edit.version);
    const sql =
      engine === 'sqlserver'
        ? `UPDATE ${table} SET ${sets.join(', ')}${version ? ` OUTPUT ${versionText(engine, version, 'INSERTED.')}` : ''} WHERE ${w.sql}`
        : `UPDATE ${table} SET ${sets.join(', ')} WHERE ${w.sql}${version ? ' RETURNING xmin::text' : ''}`;
    const shown = `UPDATE ${table} SET ${shownSets.join(', ')} WHERE ${w.shown}`;
    return { sql, params: p.params, parts: [{ text: shown }], shown };
  }
  if (edit.kind === 'delete') {
    const w = keyWhere(engine, details, p, edit.key, edit.version);
    const sql = `DELETE FROM ${table} WHERE ${w.sql}`;
    const shown = `DELETE FROM ${table} WHERE ${w.shown}`;
    return { sql, params: p.params, parts: [{ text: shown }], shown };
  }
  const allowed = insertableColumns(details, !!edit.withIdentity);
  const names: string[] = [];
  const vals: string[] = [];
  const shownVals: string[] = [];
  for (const change of edit.values) {
    const c = allowed.find((x) => x.name === change.column);
    if (!c) {
      const known = details.columns.find((x) => x.name === change.column);
      throw new Error(known ? (notEditable(details, known) ?? `${change.column} can’t be given.`) : `${details.name} has no column ${change.column}.`);
    }
    const v = addValue(engine, p, c, change.value, !!edit.exact);
    names.push(quoteIdent(engine, c.name));
    vals.push(v.sql);
    shownVals.push(v.shown);
  }
  const identity = !!edit.withIdentity && edit.values.some((v) => details.columns.find((c) => c.name === v.column)?.identity);
  const back = [...keyCols.map((c) => insertedText(engine, c)), ...(version ? [versionText(engine, version, 'INSERTED.')] : [])];
  const colList = names.length > 0 ? ` (${names.join(', ')})` : '';
  const valuesSql = names.length > 0 ? ` VALUES (${vals.join(', ')})` : ' DEFAULT VALUES';
  const valuesShown = names.length > 0 ? ` VALUES (${shownVals.join(', ')})` : ' DEFAULT VALUES';
  let sql: string;
  let shown: string;
  if (engine === 'sqlserver') {
    sql = `INSERT INTO ${table}${colList}${back.length > 0 ? ` OUTPUT ${back.join(', ')}` : ''}${valuesSql}`;
    shown = `INSERT INTO ${table}${colList}${valuesShown}`;
    if (identity) {
      sql = `SET IDENTITY_INSERT ${table} ON; ${sql}; SET IDENTITY_INSERT ${table} OFF`;
      shown = `SET IDENTITY_INSERT ${table} ON; ${shown}; SET IDENTITY_INSERT ${table} OFF`;
    }
  } else {
    const over = identity ? ' OVERRIDING SYSTEM VALUE' : '';
    sql = `INSERT INTO ${table}${colList}${over}${valuesSql}${back.length > 0 ? ` RETURNING ${back.join(', ')}` : ''}`;
    shown = `INSERT INTO ${table}${colList}${over}${valuesShown}`;
  }
  return { sql, params: p.params, parts: [{ text: shown }], shown };
}

/** The ticket as the review shows it: one statement a line, in one transaction. */
export function ticketScript(engine: SqlEngine, details: SqlTableDetails, ticket: Pick<SqlTicket, 'edits'>): string {
  const lines = ticket.edits.map((e) => `${buildEdit(engine, details, e).shown};`);
  return [engine === 'sqlserver' ? 'BEGIN TRANSACTION;' : 'BEGIN;', ...lines, 'COMMIT;'].join('\n');
}

/** What an applied edit gives back: the row before (every column as exact text) and after (its key and version). */
export interface AppliedEdit {
  edit: SqlEdit;
  /** Update, delete: the row as it was, by column name. */
  before?: Record<string, string | null>;
  /** Update, insert: the row's version after; insert: its key. */
  after?: { key?: (string | null)[]; version?: string | null };
}

/**
 * The return ticket (4A): the opposite edits, last first. An update goes back to the values read
 * before it (only while the row keeps the version it got); a delete puts the row back with its
 * identity; an insert is deleted by the key it got.
 */
export function returnTicket(details: SqlTableDetails, ticket: SqlTicket, applied: AppliedEdit[]): SqlTicket {
  const edits: SqlEdit[] = [];
  for (const a of [...applied].reverse()) {
    const e = a.edit;
    if (e.kind === 'update' && a.before) {
      const before = a.before;
      edits.push({
        kind: 'update',
        key: e.key,
        ...(details.versionColumn ? { version: a.after?.version ?? null } : {}),
        set: e.set.map((c) => ({ column: c.column, value: before[c.column] ?? null })),
        exact: true,
      });
    } else if (e.kind === 'delete' && a.before) {
      const before = a.before;
      const cols = insertableColumns(details, true);
      edits.push({ kind: 'insert', values: cols.map((c) => ({ column: c.name, value: before[c.name] ?? null })), exact: true, withIdentity: cols.some((c) => c.identity) });
    } else if (e.kind === 'insert' && a.after?.key) {
      edits.push({ kind: 'delete', key: a.after.key, ...(details.versionColumn ? { version: a.after.version ?? null } : {}) });
    }
  }
  return { database: ticket.database, schema: ticket.schema, table: ticket.table, edits, undo: true };
}

/** Copy as INSERT: the rows as a script of literal values, read exactly (SqlRowsByKey.texts). */
export function insertScript(engine: SqlEngine, details: SqlTableDetails, columns: string[], texts: (string | null)[][]): string {
  const table = qualified(engine, details.schema, details.name);
  const cols = columns.map((n) => columnOf(details, n)).filter((c) => !c.computed && !c.rowVersion);
  const at = cols.map((c) => columns.indexOf(c.name));
  const identity = cols.some((c) => c.identity);
  const names = cols.map((c) => quoteIdent(engine, c.name)).join(', ');
  const lines = texts.map((row) => {
    const vals = at.map((i, j) => {
      const v = row[i];
      return v === null || v === undefined ? 'NULL' : fromText(engine, cols[j], literalFor(engine, cols[j], v));
    });
    return `INSERT INTO ${table} (${names})${engine === 'postgres' && identity ? ' OVERRIDING SYSTEM VALUE' : ''} VALUES (${vals.join(', ')});`;
  });
  if (engine === 'sqlserver' && identity) return [`SET IDENTITY_INSERT ${table} ON;`, ...lines, `SET IDENTITY_INSERT ${table} OFF;`].join('\n');
  return lines.join('\n');
}

const sameKey = (a: (string | null)[], b: (string | null)[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** The ticket with a cell's change: a second change of the same cell replaces the first; going back to the value read takes it out. */
export function withCellChange(
  edits: SqlEdit[],
  row: { key: (string | null)[]; version?: string | null },
  change: SqlCellChange,
  shown: SqlValue,
): SqlEdit[] {
  const i = edits.findIndex((e) => e.kind === 'update' && sameKey(e.key, row.key));
  const asText = shown === null ? null : String(shown);
  if (i < 0) {
    if (change.value === asText) return edits;
    return [...edits, { kind: 'update', key: row.key, ...(row.version !== undefined ? { version: row.version } : {}), expected: { [change.column]: shown }, set: [change] }];
  }
  const e = edits[i] as Extract<SqlEdit, { kind: 'update' }>;
  const was = e.expected && change.column in e.expected ? e.expected[change.column] : shown;
  const back = change.value === (was === null ? null : String(was));
  const set = [...e.set.filter((c) => c.column !== change.column), ...(back ? [] : [change])];
  const expected = { ...(e.expected ?? {}), [change.column]: was };
  if (back) delete expected[change.column];
  const next = [...edits];
  if (set.length === 0) next.splice(i, 1);
  else next[i] = { ...e, set, expected };
  return next;
}

/** The ticket with rows deleted (checked rows): an update of the same row goes, a row added in the ticket is just taken out. */
export function withDeletes(edits: SqlEdit[], rows: { key: (string | null)[]; version?: string | null }[]): SqlEdit[] {
  const out = edits.filter((e) => !(e.kind === 'update' && rows.some((r) => sameKey(r.key, e.key))));
  for (const r of rows) {
    if (out.some((e) => e.kind === 'delete' && sameKey(e.key, r.key))) continue;
    out.push({ kind: 'delete', key: r.key, ...(r.version !== undefined ? { version: r.version } : {}) });
  }
  return out;
}
