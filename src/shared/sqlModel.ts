// The Model of the SQL explorer (lot 4, decision 12A): a schema read from a database (or started
// empty, or imported from a .sql file), the changes between two schemas (the migration ticket,
// and DEV ↔ PROD), each change's risk (instant, online, rewrite or lock, loss, failure) from what
// Ridestack read of the database, and the script engine by engine: one transaction, the indexes
// built ONLINE (SQL Server) or CONCURRENTLY (PostgreSQL) after it, a foreign key on a large
// table in two steps. Also the migration files (plain SQL, Flyway, Liquibase, a script beside
// EF Core) and the check of changes from the window or an assistant (never trusted as SQL).
// Pure: no imports but types (tests/sqlModel.test.mjs reads it directly).
import type {
  SqlChangeKind,
  SqlEngine,
  SqlMigrationFacts,
  SqlModel,
  SqlModelChange,
  SqlModelColumn,
  SqlModelForeignKey,
  SqlModelIndex,
  SqlModelTable,
  SqlRisk,
  SqlTableDetails,
  SqlTuneIndex,
} from './types';

/** From this many rows an index is built ONLINE / CONCURRENTLY and a foreign key added in two steps. */
export const BIG_TABLE = 100_000;

/** Tables the Model reads at most from a database. */
export const MODEL_TABLES = 300;

/** The risks, the worst first. */
export const RISKS: readonly SqlRisk[] = ['fail', 'loss', 'rewrite', 'online', 'instant'];

export const RISK_WORDS: Record<SqlRisk, string> = {
  fail: 'will fail',
  loss: 'loses data',
  rewrite: 'locks the table',
  online: 'online',
  instant: 'instant',
};

const worst = (a: SqlRisk, b: SqlRisk): SqlRisk => (RISKS.indexOf(a) <= RISKS.indexOf(b) ? a : b);

// ─── Names ────────────────────────────────────────────────────────────────────────────────

/** A name in SQL: [brackets] on SQL Server, "quotes" on PostgreSQL where the name isn't plain lower case. */
export function quoteName(engine: SqlEngine, name: string): string {
  if (engine === 'sqlserver') return `[${name.replace(/]/g, ']]')}]`;
  return /^[a-z_][a-z0-9_$]*$/.test(name) && !PG_RESERVED.has(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

const PG_RESERVED = new Set(['user', 'order', 'group', 'table', 'select', 'from', 'where', 'default', 'check', 'primary', 'references', 'column', 'constraint', 'index', 'limit', 'offset', 'end', 'desc', 'asc']);

/** schema.name, each part quoted. */
export function qualifiedName(engine: SqlEngine, schema: string, name: string): string {
  return `${quoteName(engine, schema)}.${quoteName(engine, name)}`;
}

/** "dbo.Orders", as the window writes it. */
export const tableLabel = (schema: string, name: string): string => `${schema}.${name}`;

/** SQL Server compares names without case; PostgreSQL as written. */
const same = (engine: SqlEngine, a: string, b: string): boolean => (engine === 'sqlserver' ? a.toLowerCase() === b.toLowerCase() : a === b);

export function findTable(model: SqlModel, schema: string, name: string): SqlModelTable | undefined {
  return model.tables.find((t) => same(model.engine, t.schema, schema) && same(model.engine, t.name, name));
}

const findColumn = (engine: SqlEngine, t: SqlModelTable, name: string): SqlModelColumn | undefined => t.columns.find((c) => same(engine, c.name, name));

// ─── A model from the catalog ───────────────────────────────────────────────────────────────

/** A table of the model from its details as the catalog gives them. */
export function tableFromDetails(d: SqlTableDetails): SqlModelTable {
  const pk = d.indexes.find((i) => i.primary);
  return {
    schema: d.schema,
    name: d.name,
    columns: d.columns.map((c) => ({
      name: c.name,
      type: c.type,
      nullable: c.nullable,
      ...(c.default !== undefined && c.default !== null && c.default !== '' ? { default: unwrapDefault(c.default) } : {}),
      ...(c.identity ? { identity: true } : {}),
      ...(c.computed ? { computed: c.computed } : {}),
    })),
    ...(pk ? { primaryKey: { name: pk.name, columns: [...pk.columns] } } : {}),
    indexes: d.indexes
      .filter((i) => !i.primary)
      .map((i) => ({ name: i.name, columns: [...i.columns], ...(i.include?.length ? { include: [...i.include] } : {}), unique: i.unique, ...(i.filter ? { filter: i.filter } : {}) })),
    foreignKeys: d.foreignKeys.map((f) => ({
      name: f.name,
      columns: [...f.columns],
      refSchema: f.refSchema,
      refTable: f.refTable,
      refColumns: [...f.refColumns],
      ...(f.onDelete && f.onDelete !== 'NO ACTION' ? { onDelete: f.onDelete } : {}),
      ...(f.onUpdate && f.onUpdate !== 'NO ACTION' ? { onUpdate: f.onUpdate } : {}),
    })),
    ...(typeof d.rows === 'number' ? { rows: d.rows } : {}),
  };
}

/** SQL Server writes defaults in parentheses: ((0)), (sysutcdatetime()). */
export function unwrapDefault(text: string): string {
  let t = text.trim();
  while (t.startsWith('(') && t.endsWith(')') && balanced(t.slice(1, -1))) t = t.slice(1, -1).trim();
  return t;
}

function balanced(t: string): boolean {
  let depth = 0;
  let quote = false;
  for (const ch of t) {
    if (ch === "'") quote = !quote;
    if (quote) continue;
    if (ch === '(') depth++;
    if (ch === ')' && --depth < 0) return false;
  }
  return depth === 0 && !quote;
}

// ─── Types ────────────────────────────────────────────────────────────────────────────────

const PG_ALIASES: Record<string, string> = {
  'character varying': 'varchar',
  character: 'char',
  int: 'integer',
  int4: 'integer',
  int8: 'bigint',
  int2: 'smallint',
  bool: 'boolean',
  decimal: 'numeric',
  float8: 'double precision',
  float4: 'real',
  'timestamp with time zone': 'timestamptz',
  'timestamp without time zone': 'timestamp',
  'time with time zone': 'timetz',
  'time without time zone': 'time',
};

/** A type's base and arguments, lower case: "nvarchar(120)" → nvarchar, [120]; "(max)" is Infinity. */
export function parseType(engine: SqlEngine, type: string): { base: string; args: number[] } {
  const m = /^\s*([a-z][a-z0-9_ ]*?)\s*(?:\(([^)]*)\))?\s*(\[\])?\s*$/i.exec(type);
  if (!m) return { base: type.trim().toLowerCase(), args: [] };
  let base = m[1].toLowerCase().replace(/\s+/g, ' ');
  if (engine === 'postgres') base = PG_ALIASES[base] ?? base;
  if (m[3]) base += '[]';
  const args = (m[2] ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
    .map((x) => (x === 'max' ? Infinity : Number(x)));
  return { base, args };
}

export const sameType = (engine: SqlEngine, a: string, b: string): boolean => {
  const x = parseType(engine, a);
  const y = parseType(engine, b);
  return x.base === y.base && x.args.join(',') === y.args.join(',');
};

const LENGTHS = new Set(['varchar', 'nvarchar', 'varbinary', 'char', 'nchar', 'binary']);

/** How a type change goes: metadata only (widening), a rewrite, or a rewrite that fails on a value that doesn't fit. */
export function typeChange(engine: SqlEngine, from: string, to: string): 'same' | 'widen' | 'rewrite' | 'narrow' {
  const a = parseType(engine, from);
  const b = parseType(engine, to);
  if (a.base === b.base && a.args.join(',') === b.args.join(',')) return 'same';
  const len = (t: { args: number[] }): number => t.args[0] ?? Infinity;
  if (engine === 'postgres') {
    if (a.base === 'varchar' && (b.base === 'text' || (b.base === 'varchar' && len(b) >= len(a)))) return 'widen';
    if (a.base === 'numeric' && b.base === 'numeric') {
      const [p1, s1 = 0] = a.args;
      const [p2, s2 = 0] = b.args;
      if (b.args.length === 0 || (p1 !== undefined && p2 !== undefined && p2 >= p1 && s2 === s1)) return 'widen';
      return 'narrow';
    }
    if (a.base === b.base && LENGTHS.has(a.base)) return len(b) >= len(a) ? (a.base === 'char' ? 'rewrite' : 'widen') : 'narrow';
  }
  if (engine === 'sqlserver' && a.base === b.base && LENGTHS.has(a.base)) {
    if (len(b) < len(a)) return 'narrow';
    // Widening a variable length stays in place; to (max), or a fixed length, rewrites.
    return ['varchar', 'nvarchar', 'varbinary'].includes(a.base) && len(b) !== Infinity ? 'widen' : 'rewrite';
  }
  const ints = ['tinyint', 'smallint', 'int', 'integer', 'bigint'];
  if (ints.includes(a.base) && ints.includes(b.base)) return ints.indexOf(b.base) >= ints.indexOf(a.base) ? 'rewrite' : 'narrow';
  if (a.base === b.base && (a.base === 'decimal' || a.base === 'numeric')) {
    const [p1, s1 = 0] = a.args;
    const [p2, s2 = 0] = b.args;
    return p2 >= p1 && s2 >= s1 ? 'rewrite' : 'narrow';
  }
  if (LENGTHS.has(b.base) && b.args.length > 0 && !LENGTHS.has(a.base)) return 'narrow';
  return 'rewrite';
}

const sameDefault = (a?: string, b?: string): boolean => (a === undefined ? '' : unwrapDefault(a).toLowerCase().replace(/\s+/g, '')) === (b === undefined ? '' : unwrapDefault(b).toLowerCase().replace(/\s+/g, ''));

const sameList = (engine: SqlEngine, a: string[] | undefined, b: string[] | undefined): boolean =>
  (a ?? []).length === (b ?? []).length && (a ?? []).every((x, i) => same(engine, x, (b ?? [])[i]));

const sameIndex = (engine: SqlEngine, a: SqlModelIndex, b: SqlModelIndex): boolean =>
  sameList(engine, a.columns, b.columns) && sameList(engine, a.include, b.include) && a.unique === b.unique && (a.filter ?? '').replace(/\s+/g, '') === (b.filter ?? '').replace(/\s+/g, '');

const sameKey = (engine: SqlEngine, a: SqlModelForeignKey, b: SqlModelForeignKey): boolean =>
  sameList(engine, a.columns, b.columns) &&
  same(engine, a.refSchema, b.refSchema) &&
  same(engine, a.refTable, b.refTable) &&
  sameList(engine, a.refColumns, b.refColumns) &&
  (a.onDelete ?? '') === (b.onDelete ?? '') &&
  (a.onUpdate ?? '') === (b.onUpdate ?? '');

/** A column changed in what the Model changes (type, NULL, default); a computed or identity column only shows. */
export function columnChanged(engine: SqlEngine, a: SqlModelColumn, b: SqlModelColumn): boolean {
  return !sameType(engine, a.type, b.type) || a.nullable !== b.nullable || !sameDefault(a.default, b.default);
}

// ─── The changes between two schemas ─────────────────────────────────────────────────────────

/**
 * What turns `from` into `to`: tables, columns, indexes and foreign keys added, changed, dropped
 * (a changed index or key is dropped and added again). Renames show as a drop and an add. A
 * primary key isn't changed on an existing table.
 */
export function diffModels(from: SqlModel, to: SqlModel): SqlModelChange[] {
  const engine = to.engine;
  const out: SqlModelChange[] = [];
  for (const t of to.tables) {
    const old = findTable(from, t.schema, t.name);
    if (!old) {
      out.push({ kind: 'addTable', table: { ...t, foreignKeys: [] } });
      for (const key of t.foreignKeys) out.push({ kind: 'addForeignKey', schema: t.schema, table: t.name, key });
      continue;
    }
    for (const c of t.columns) {
      const was = findColumn(engine, old, c.name);
      if (!was) out.push({ kind: 'addColumn', schema: t.schema, table: t.name, column: c });
      else if (!c.computed && !was.computed && columnChanged(engine, was, c)) out.push({ kind: 'alterColumn', schema: t.schema, table: t.name, from: was, to: c });
    }
    for (const c of old.columns) if (!findColumn(engine, t, c.name)) out.push({ kind: 'dropColumn', schema: t.schema, table: t.name, column: c.name });
    for (const ix of old.indexes) {
      const now = t.indexes.find((x) => same(engine, x.name, ix.name));
      if (!now || !sameIndex(engine, now, ix)) out.push({ kind: 'dropIndex', schema: t.schema, table: t.name, index: ix.name });
    }
    for (const ix of t.indexes) {
      const was = old.indexes.find((x) => same(engine, x.name, ix.name));
      if (!was || !sameIndex(engine, was, ix)) out.push({ kind: 'addIndex', schema: t.schema, table: t.name, index: ix });
    }
    for (const k of old.foreignKeys) {
      const now = t.foreignKeys.find((x) => same(engine, x.name, k.name));
      if (!now || !sameKey(engine, now, k)) out.push({ kind: 'dropForeignKey', schema: t.schema, table: t.name, key: k.name });
    }
    for (const k of t.foreignKeys) {
      const was = old.foreignKeys.find((x) => same(engine, x.name, k.name));
      if (!was || !sameKey(engine, was, k)) out.push({ kind: 'addForeignKey', schema: t.schema, table: t.name, key: k });
    }
  }
  for (const t of from.tables) if (!findTable(to, t.schema, t.name)) out.push({ kind: 'dropTable', schema: t.schema, table: t.name });
  return out;
}

/** A change removes something (a drift when it would remove what only the target has). */
export const isDrop = (c: SqlModelChange): boolean => c.kind === 'dropTable' || c.kind === 'dropColumn' || c.kind === 'dropIndex' || c.kind === 'dropForeignKey';

/**
 * What brings `target` (PROD) to `source` (the Model, DEV): every change, and whether it is a
 * drift, something only the target has. A drift is never dropped by default: it may be someone's
 * hotfix (12A); a changed index or key, dropped to be added again, isn't one.
 */
export function alignChanges(target: SqlModel, source: SqlModel): { change: SqlModelChange; drift: boolean }[] {
  const changes = diffModels(target, { ...source, engine: target.engine });
  const readded = (c: SqlModelChange): boolean =>
    (c.kind === 'dropIndex' && changes.some((x) => x.kind === 'addIndex' && x.schema === c.schema && x.table === c.table && same(target.engine, x.index.name, c.index))) ||
    (c.kind === 'dropForeignKey' && changes.some((x) => x.kind === 'addForeignKey' && x.schema === c.schema && x.table === c.table && same(target.engine, x.key.name, c.key)));
  return changes.map((change) => ({ change, drift: isDrop(change) && !readded(change) }));
}

/** A key for a change: the same change has the same key (the ticket's marks, an assistant's proposal). */
export function changeKey(c: SqlModelChange): string {
  switch (c.kind) {
    case 'addTable':
      return `addTable:${c.table.schema}.${c.table.name}`;
    case 'dropTable':
      return `dropTable:${c.schema}.${c.table}`;
    case 'addColumn':
      return `addColumn:${c.schema}.${c.table}.${c.column.name}`;
    case 'dropColumn':
      return `dropColumn:${c.schema}.${c.table}.${c.column}`;
    case 'alterColumn':
      return `alterColumn:${c.schema}.${c.table}.${c.to.name}`;
    case 'addIndex':
      return `addIndex:${c.schema}.${c.table}.${c.index.name}`;
    case 'dropIndex':
      return `dropIndex:${c.schema}.${c.table}.${c.index}`;
    case 'addForeignKey':
      return `addForeignKey:${c.schema}.${c.table}.${c.key.name}`;
    case 'dropForeignKey':
      return `dropForeignKey:${c.schema}.${c.table}.${c.key}`;
  }
}

/** The table a change is about. */
export function changeTable(c: SqlModelChange): { schema: string; table: string } {
  return c.kind === 'addTable' ? { schema: c.table.schema, table: c.table.name } : { schema: c.schema, table: c.table };
}

/** The change in words: "Column RefundedAt in dbo.Orders". */
export function changeText(c: SqlModelChange): string {
  const t = (s: string, n: string): string => tableLabel(s, n);
  switch (c.kind) {
    case 'addTable':
      return `Table ${t(c.table.schema, c.table.name)}, ${c.table.columns.length} column${c.table.columns.length === 1 ? '' : 's'}`;
    case 'dropTable':
      return `Drop table ${t(c.schema, c.table)}`;
    case 'addColumn':
      return `Column ${c.column.name} in ${t(c.schema, c.table)}`;
    case 'dropColumn':
      return `Drop column ${c.column} of ${t(c.schema, c.table)}`;
    case 'alterColumn': {
      const parts: string[] = [];
      if (c.from.type !== c.to.type) parts.push(`${c.from.type} → ${c.to.type}`);
      if (c.from.nullable !== c.to.nullable) parts.push(c.to.nullable ? 'may be NULL' : 'becomes NOT NULL');
      if (!sameDefault(c.from.default, c.to.default)) parts.push(c.to.default ? `default ${c.to.default}` : 'no default');
      return `${c.to.name} of ${t(c.schema, c.table)}: ${parts.join(', ')}`;
    }
    case 'addIndex':
      return `Index ${c.index.name} on ${t(c.schema, c.table)} (${c.index.columns.join(', ')})`;
    case 'dropIndex':
      return `Drop index ${c.index} of ${t(c.schema, c.table)}`;
    case 'addForeignKey':
      return `Key ${c.key.name}: ${t(c.schema, c.table)} → ${t(c.key.refSchema, c.key.refTable)}`;
    case 'dropForeignKey':
      return `Drop key ${c.key} of ${t(c.schema, c.table)}`;
  }
}

/** The kinds of statement a change is (17A's rules): CREATE, ALTER, DROP. */
export function changeKindsOf(c: SqlModelChange): SqlChangeKind[] {
  switch (c.kind) {
    case 'addTable':
    case 'addIndex':
      return ['create'];
    case 'dropTable':
    case 'dropIndex':
      return ['drop'];
    case 'dropColumn':
      return ['alter', 'drop'];
    default:
      return ['alter'];
  }
}

// ─── Changing a model ───────────────────────────────────────────────────────────────────────

const clone = (m: SqlModel): SqlModel => JSON.parse(JSON.stringify(m)) as SqlModel;

/** The model with the change made; throws when it doesn't fit (a column that isn't there…). */
export function applyChange(model: SqlModel, c: SqlModelChange): SqlModel {
  const m = clone(model);
  const engine = m.engine;
  const need = (schema: string, name: string): SqlModelTable => {
    const t = findTable(m, schema, name);
    if (!t) throw new Error(`${tableLabel(schema, name)} isn’t in the model.`);
    return t;
  };
  switch (c.kind) {
    case 'addTable':
      if (findTable(m, c.table.schema, c.table.name)) throw new Error(`${tableLabel(c.table.schema, c.table.name)} is already in the model.`);
      m.tables.push(JSON.parse(JSON.stringify(c.table)) as SqlModelTable);
      break;
    case 'dropTable':
      need(c.schema, c.table);
      m.tables = m.tables.filter((t) => !(same(engine, t.schema, c.schema) && same(engine, t.name, c.table)));
      break;
    case 'addColumn': {
      const t = need(c.schema, c.table);
      if (findColumn(engine, t, c.column.name)) throw new Error(`${c.column.name} is already a column of ${t.name}.`);
      t.columns.push({ ...c.column });
      break;
    }
    case 'dropColumn': {
      const t = need(c.schema, c.table);
      if (!findColumn(engine, t, c.column)) throw new Error(`${c.column} isn’t a column of ${t.name}.`);
      if (t.primaryKey?.columns.some((x) => same(engine, x, c.column))) throw new Error(`${c.column} is in ${t.name}’s primary key: the Model doesn’t drop it.`);
      t.columns = t.columns.filter((x) => !same(engine, x.name, c.column));
      t.indexes = t.indexes.filter((ix) => !ix.columns.some((x) => same(engine, x, c.column)) && !(ix.include ?? []).some((x) => same(engine, x, c.column)));
      t.foreignKeys = t.foreignKeys.filter((k) => !k.columns.some((x) => same(engine, x, c.column)));
      break;
    }
    case 'alterColumn': {
      const t = need(c.schema, c.table);
      const i = t.columns.findIndex((x) => same(engine, x.name, c.to.name));
      if (i < 0) throw new Error(`${c.to.name} isn’t a column of ${t.name}.`);
      t.columns[i] = { ...c.to };
      break;
    }
    case 'addIndex': {
      const t = need(c.schema, c.table);
      if (t.indexes.some((x) => same(engine, x.name, c.index.name))) throw new Error(`${c.index.name} is already an index of ${t.name}.`);
      for (const col of [...c.index.columns, ...(c.index.include ?? [])]) if (!findColumn(engine, t, col)) throw new Error(`${col} isn’t a column of ${t.name}.`);
      t.indexes.push({ ...c.index });
      break;
    }
    case 'dropIndex': {
      const t = need(c.schema, c.table);
      if (!t.indexes.some((x) => same(engine, x.name, c.index))) throw new Error(`${c.index} isn’t an index of ${t.name}.`);
      t.indexes = t.indexes.filter((x) => !same(engine, x.name, c.index));
      break;
    }
    case 'addForeignKey': {
      const t = need(c.schema, c.table);
      if (t.foreignKeys.some((x) => same(engine, x.name, c.key.name))) throw new Error(`${c.key.name} is already a key of ${t.name}.`);
      for (const col of c.key.columns) if (!findColumn(engine, t, col)) throw new Error(`${col} isn’t a column of ${t.name}.`);
      t.foreignKeys.push({ ...c.key });
      break;
    }
    case 'dropForeignKey': {
      const t = need(c.schema, c.table);
      if (!t.foreignKeys.some((x) => same(engine, x.name, c.key))) throw new Error(`${c.key} isn’t a key of ${t.name}.`);
      t.foreignKeys = t.foreignKeys.filter((x) => !same(engine, x.name, c.key));
      break;
    }
  }
  return m;
}

export function applyChanges(model: SqlModel, changes: SqlModelChange[]): SqlModel {
  return changes.reduce(applyChange, model);
}

/**
 * The edited model with one change of its ticket taken back (the ticket's ✕): the part of
 * `base` it changed is put back, the rest of the edits stay.
 */
export function revertChange(edited: SqlModel, base: SqlModel, c: SqlModelChange): SqlModel {
  const m = clone(edited);
  const engine = m.engine;
  const { schema, table } = changeTable(c);
  const now = findTable(m, schema, table);
  const was = findTable(base, schema, table);
  switch (c.kind) {
    case 'addTable':
      m.tables = m.tables.filter((t) => t !== now);
      break;
    case 'dropTable':
      if (was) m.tables.push(JSON.parse(JSON.stringify(was)) as SqlModelTable);
      break;
    case 'addColumn':
      if (now) now.columns = now.columns.filter((x) => !same(engine, x.name, c.column.name));
      break;
    case 'dropColumn': {
      const col = was ? findColumn(engine, was, c.column) : undefined;
      if (now && col) {
        const at = was!.columns.indexOf(col);
        now.columns.splice(Math.min(at, now.columns.length), 0, { ...col });
      }
      break;
    }
    case 'alterColumn':
      if (now) now.columns = now.columns.map((x) => (same(engine, x.name, c.to.name) ? { ...c.from } : x));
      break;
    case 'addIndex':
      if (now) now.indexes = now.indexes.filter((x) => !same(engine, x.name, c.index.name));
      {
        const old = was?.indexes.find((x) => same(engine, x.name, c.index.name));
        if (now && old) now.indexes.push({ ...old });
      }
      break;
    case 'dropIndex': {
      const old = was?.indexes.find((x) => same(engine, x.name, c.index));
      if (now && old && !now.indexes.some((x) => same(engine, x.name, c.index))) now.indexes.push({ ...old });
      break;
    }
    case 'addForeignKey':
      if (now) now.foreignKeys = now.foreignKeys.filter((x) => !same(engine, x.name, c.key.name));
      {
        const old = was?.foreignKeys.find((x) => same(engine, x.name, c.key.name));
        if (now && old) now.foreignKeys.push({ ...old });
      }
      break;
    case 'dropForeignKey': {
      const old = was?.foreignKeys.find((x) => same(engine, x.name, c.key));
      if (now && old && !now.foreignKeys.some((x) => same(engine, x.name, c.key))) now.foreignKeys.push({ ...old });
      break;
    }
  }
  return m;
}

// ─── Risks ────────────────────────────────────────────────────────────────────────────────

const n = (x: number): string => (x >= 1_000_000 ? `${(x / 1_000_000).toFixed(1)} M` : x.toLocaleString('en-US'));
const rowsOf = (x: number | undefined): string => (x === undefined ? 'every row' : `${n(x)} row${x === 1 ? '' : 's'}`);

/** A default that differs row by row (written into each row when the column is added). */
export function volatileDefault(engine: SqlEngine, text: string | undefined): boolean {
  if (!text) return false;
  return engine === 'sqlserver' ? /\bnewid\s*\(|\bnewsequentialid\s*\(|\brand\s*\(|\bcrypt_gen_random\s*\(/i.test(text) : /\b(random|gen_random_uuid|uuid_generate_v[14]\w*|clock_timestamp|nextval|timeofday)\s*\(/i.test(text);
}

/** A ticket's change as Ridestack will run it: its risk and why, its statements in the transaction and after it. */
export interface PlannedChange {
  change: SqlModelChange;
  risk: SqlRisk;
  text: string;
  inside: string[];
  after: string[];
}

export interface MigrationPlan {
  engine: SqlEngine;
  steps: PlannedChange[];
  /** In the script's order. */
  inside: string[];
  after: string[];
  /** The whole script, as Review the script shows it and a plain SQL file holds it. */
  script: string;
  counts: Partial<Record<SqlRisk, number>>;
}

const ORDER: SqlModelChange['kind'][] = ['dropForeignKey', 'dropIndex', 'addTable', 'addColumn', 'alterColumn', 'dropColumn', 'dropTable', 'addIndex', 'addForeignKey'];

/** New tables, those a new table references first. */
function tablesInOrder(engine: SqlEngine, changes: SqlModelChange[]): SqlModelChange[] {
  const adds = changes.filter((c): c is Extract<SqlModelChange, { kind: 'addTable' }> => c.kind === 'addTable');
  const keys = changes.filter((c): c is Extract<SqlModelChange, { kind: 'addForeignKey' }> => c.kind === 'addForeignKey');
  const done: typeof adds = [];
  const visit = (t: (typeof adds)[number], path: Set<(typeof adds)[number]>): void => {
    if (done.includes(t) || path.has(t)) return;
    path.add(t);
    for (const k of keys.filter((k) => same(engine, k.schema, t.table.schema) && same(engine, k.table, t.table.name))) {
      const ref = adds.find((x) => same(engine, x.table.schema, k.key.refSchema) && same(engine, x.table.name, k.key.refTable));
      if (ref && ref !== t) visit(ref, path);
    }
    done.push(t);
  };
  for (const t of adds) visit(t, new Set());
  return done;
}

/** The risk of each change and the script that makes them (12A), from what Ridestack read of the database. */
export function planMigration(engine: SqlEngine, input: SqlModelChange[], facts: SqlMigrationFacts): MigrationPlan {
  // A new table's keys are added after every new table exists (two may reference each other).
  const changes = input.flatMap((c): SqlModelChange[] =>
    c.kind === 'addTable' && c.table.foreignKeys.length > 0
      ? [{ kind: 'addTable', table: { ...c.table, foreignKeys: [] } }, ...c.table.foreignKeys.map((key): SqlModelChange => ({ kind: 'addForeignKey', schema: c.table.schema, table: c.table.name, key }))]
      : [c],
  );
  const created = new Set(changes.filter((c) => c.kind === 'addTable').map((c) => (c.kind === 'addTable' ? `${c.table.schema}.${c.table.name}`.toLowerCase() : '')));
  const isNew = (schema: string, table: string): boolean => created.has(`${schema}.${table}`.toLowerCase());
  const rowsFor = (schema: string, table: string): number | undefined => (isNew(schema, table) ? 0 : (facts.rows[`${schema}.${table}`] ?? facts.rows[`${schema}.${table}`.toLowerCase()]));
  let counter = 0;
  const ctx: ScriptContext = { engine, facts, rowsFor, isNew, nextVar: () => ++counter };
  const ordered = [
    ...ORDER.flatMap((kind) => (kind === 'addTable' ? tablesInOrder(engine, changes) : changes.filter((c) => c.kind === kind))),
  ];
  const steps = ordered.map((change) => planChange(ctx, change));
  const inside = steps.flatMap((s) => s.inside);
  const after = steps.flatMap((s) => s.after);
  const counts: Partial<Record<SqlRisk, number>> = {};
  for (const s of steps) counts[s.risk] = (counts[s.risk] ?? 0) + 1;
  return { engine, steps, inside, after, script: scriptText(engine, inside, after), counts };
}

/** The script: one transaction (SQL Server's XACT_ABORT: the first error rolls it all back), what runs alone after it. */
export function scriptText(engine: SqlEngine, inside: string[], after: string[]): string {
  if (inside.length === 0 && after.length === 0) return '-- The ticket is empty.';
  const out: string[] = [];
  if (inside.length > 0) {
    out.push(engine === 'postgres' ? 'BEGIN;' : 'SET XACT_ABORT ON;\nBEGIN TRANSACTION;');
    out.push(...inside);
    out.push('COMMIT;');
  }
  if (after.length > 0) {
    out.push(engine === 'postgres' ? '-- After COMMIT: CREATE INDEX CONCURRENTLY and VALIDATE CONSTRAINT run on their own, without blocking writes.' : '-- After COMMIT: online index builds and key checks run on their own.');
    out.push(...after);
  }
  return out.join('\n');
}

interface ScriptContext {
  engine: SqlEngine;
  facts: SqlMigrationFacts;
  rowsFor: (schema: string, table: string) => number | undefined;
  isNew: (schema: string, table: string) => boolean;
  nextVar: () => number;
}

function columnSql(engine: SqlEngine, schema: string, table: string, c: SqlModelColumn): string {
  const parts = [quoteName(engine, c.name), c.type];
  if (engine === 'sqlserver') {
    if (c.identity) parts.push('IDENTITY(1,1)');
    parts.push(c.nullable ? 'NULL' : 'NOT NULL');
    if (c.default !== undefined) parts.push(`CONSTRAINT ${quoteName(engine, defaultName(table, c.name))} DEFAULT (${c.default})`);
  } else {
    if (c.identity) parts.push('GENERATED BY DEFAULT AS IDENTITY');
    if (!c.nullable) parts.push('NOT NULL');
    if (c.default !== undefined) parts.push(`DEFAULT ${c.default}`);
  }
  void schema;
  return parts.join(' ');
}

const defaultName = (table: string, column: string): string => `DF_${table}_${column}`;

function indexSql(engine: SqlEngine, schema: string, table: string, ix: SqlModelIndex, online: boolean, options?: { multiline: boolean; replace: boolean }): string {
  const cols = ix.columns.map((c) => quoteName(engine, c)).join(', ');
  const include = ix.include?.length ? ` INCLUDE (${ix.include.map((c) => quoteName(engine, c)).join(', ')})` : '';
  const where = ix.filter ? ` WHERE ${ix.filter}` : '';
  const full = qualifiedName(engine, schema, table);
  const gap = options?.multiline ? '\n  ' : ' ';
  const flags = engine === 'sqlserver' ? [options?.replace && 'DROP_EXISTING = ON', online && 'ONLINE = ON'].filter(Boolean) : [];
  const create = `CREATE${ix.unique ? ' UNIQUE' : ''} INDEX${engine === 'postgres' && online ? ' CONCURRENTLY' : ''}`;
  return `${create} ${quoteName(engine, ix.name)}${gap}ON ${full} (${cols})${include}${where}${flags.length ? `${gap}WITH (${flags.join(', ')})` : ''};`;
}

/** The SQL copied from Optimize. The migration ticket plans its own build options. */
export function indexText(engine: SqlEngine, recommendation: SqlTuneIndex): string {
  const change = recommendation.changes.find((c) => c.kind === 'addIndex');
  return change ? indexSql(engine, change.schema, change.table, change.index, engine === 'postgres', { multiline: true, replace: !!recommendation.overlaps }) : '';
}

function keySql(engine: SqlEngine, schema: string, table: string, k: SqlModelForeignKey, unchecked: boolean): string {
  const on = `${k.onDelete ? ` ON DELETE ${k.onDelete}` : ''}${k.onUpdate ? ` ON UPDATE ${k.onUpdate}` : ''}`;
  const body = `CONSTRAINT ${quoteName(engine, k.name)} FOREIGN KEY (${k.columns.map((c) => quoteName(engine, c)).join(', ')}) REFERENCES ${qualifiedName(engine, k.refSchema, k.refTable)} (${k.refColumns.map((c) => quoteName(engine, c)).join(', ')})${on}`;
  const full = qualifiedName(engine, schema, table);
  if (engine === 'sqlserver') return `ALTER TABLE ${full}${unchecked ? ' WITH NOCHECK' : ''} ADD ${body};`;
  return `ALTER TABLE ${full} ADD ${body}${unchecked ? ' NOT VALID' : ''};`;
}

/** SQL Server: a column's default is a constraint with a name Ridestack may not know: found and dropped by its column. */
function dropDefaultTsql(ctx: ScriptContext, schema: string, table: string, column: string): string {
  const v = `@df${ctx.nextVar()}`;
  const obj = `N'${qualifiedName('sqlserver', schema, table).replace(/'/g, "''")}'`;
  const col = `N'${column.replace(/'/g, "''")}'`;
  return `DECLARE ${v} sysname = (SELECT name FROM sys.default_constraints WHERE parent_object_id = OBJECT_ID(${obj}) AND parent_column_id = COLUMNPROPERTY(OBJECT_ID(${obj}), ${col}, 'ColumnId'));\nIF ${v} IS NOT NULL EXEC (N'ALTER TABLE ${qualifiedName('sqlserver', schema, table).replace(/'/g, "''")} DROP CONSTRAINT ' + QUOTENAME(${v}));`;
}

function planChange(ctx: ScriptContext, c: SqlModelChange): PlannedChange {
  const { engine, facts } = ctx;
  const pg = engine === 'postgres';
  const done = (risk: SqlRisk, text: string, inside: string[], after: string[] = []): PlannedChange => ({ change: c, risk, text, inside, after });
  switch (c.kind) {
    case 'addTable': {
      const t = c.table;
      const full = qualifiedName(engine, t.schema, t.name);
      const lines = t.columns.filter((x) => !x.computed).map((x) => columnSql(engine, t.schema, t.name, x));
      for (const x of t.columns.filter((y) => y.computed)) lines.push(pg ? `${quoteName(engine, x.name)} ${x.type} GENERATED ALWAYS AS (${x.computed}) STORED` : `${quoteName(engine, x.name)} AS ${x.computed}`);
      if (t.primaryKey) lines.push(`CONSTRAINT ${quoteName(engine, t.primaryKey.name)} PRIMARY KEY (${t.primaryKey.columns.map((x) => quoteName(engine, x)).join(', ')})`);
      const create = `CREATE TABLE ${full} (\n    ${lines.join(',\n    ')}\n);`;
      return done('instant', 'A new, empty table: instant.', [create, ...t.indexes.map((ix) => indexSql(engine, t.schema, t.name, ix, false))]);
    }
    case 'dropTable': {
      const rows = ctx.rowsFor(c.schema, c.table);
      const sql = `DROP TABLE ${qualifiedName(engine, c.schema, c.table)};`;
      return rows === 0 ? done('instant', 'An empty table: nothing is lost.', [sql]) : done('loss', `Loses ${rowsOf(rows)}; code that reads ${c.table} breaks.`, [sql]);
    }
    case 'addColumn': {
      const col = c.column;
      const rows = ctx.rowsFor(c.schema, c.table);
      const full = qualifiedName(engine, c.schema, c.table);
      const sql = pg ? `ALTER TABLE ${full} ADD COLUMN ${columnSql(engine, c.schema, c.table, col)};` : `ALTER TABLE ${full} ADD ${columnSql(engine, c.schema, c.table, col)};`;
      if (rows === 0) return done('instant', 'An empty table: instant.', [sql]);
      if (col.identity) return done('rewrite', `Numbers ${rowsOf(rows)}: the table is rewritten and locked meanwhile.`, [sql]);
      if (col.nullable && col.default === undefined) return done('instant', pg ? 'Nullable, no default: instant, no rewrite.' : 'Nullable, no default: metadata only, instant.', [sql]);
      if (!col.nullable && col.default === undefined) {
        return done('fail', `Will fail: ${rowsOf(rows)} would have no ${col.name}. Give it a default, or add it nullable and fill it first.`, [sql]);
      }
      if (volatileDefault(engine, col.default)) return done('rewrite', `Writes a new value into ${rowsOf(rows)}: the table is rewritten and locked meanwhile.`, [sql]);
      if (facts.metadataDefaults) return done('instant', 'A constant default: metadata only, instant.', [sql]);
      return done('rewrite', `Writes the default into ${rowsOf(rows)}; the table is locked meanwhile.`, [sql]);
    }
    case 'dropColumn': {
      const rows = ctx.rowsFor(c.schema, c.table);
      const full = qualifiedName(engine, c.schema, c.table);
      const inside = pg ? [`ALTER TABLE ${full} DROP COLUMN ${quoteName(engine, c.column)};`] : [dropDefaultTsql(ctx, c.schema, c.table, c.column), `ALTER TABLE ${full} DROP COLUMN ${quoteName(engine, c.column)};`];
      return rows === 0 ? done('instant', 'An empty table: nothing is lost.', inside) : done('loss', `Loses ${rows === undefined ? 'its values' : `${n(rows)} values`}; code that reads ${c.column} breaks.`, inside);
    }
    case 'alterColumn': {
      const { from, to } = c;
      const rows = ctx.rowsFor(c.schema, c.table);
      const full = qualifiedName(engine, c.schema, c.table);
      const col = quoteName(engine, to.name);
      const typeHow = typeChange(engine, from.type, to.type);
      const nullNow = from.nullable && !to.nullable;
      const defaultChanged = !sameDefault(from.default, to.default);
      let risk: SqlRisk = 'instant';
      const why: string[] = [];
      const inside: string[] = [];
      if (typeHow === 'widen') why.push(`${from.type} → ${to.type}: metadata only`);
      else if (typeHow === 'rewrite' || typeHow === 'narrow') {
        if (rows === 0) why.push(`${from.type} → ${to.type}: an empty table`);
        else {
          risk = worst(risk, 'rewrite');
          why.push(
            `${pg ? `Rewrites ${rowsOf(rows)} under ACCESS EXCLUSIVE: reads and writes wait` : `Rewrites ${rowsOf(rows)}; the table is locked meanwhile`}${typeHow === 'narrow' ? `, and fails if a value doesn’t fit ${to.type}` : ''}`,
          );
        }
      }
      if (nullNow) {
        const nulls = facts.nulls[`${c.schema}.${c.table}.${to.name}`];
        if (nulls !== undefined && nulls > 0 && to.default === undefined) {
          risk = 'fail';
          why.unshift(`Will fail: ${rowsOf(nulls)} have no ${to.name}. Fill them, or give a default first`);
        } else if (nulls !== undefined && nulls > 0) {
          risk = 'fail';
          why.unshift(`Will fail: ${rowsOf(nulls)} have no ${to.name}; a default doesn’t fill existing rows. Fill them first`);
        } else if (rows !== undefined && rows < BIG_TABLE) why.push(`NOT NULL: checks ${rowsOf(rows)}`);
        else {
          risk = worst(risk, 'rewrite');
          why.push(`NOT NULL: reads ${rowsOf(rows)} to check them; the table is locked meanwhile`);
        }
      }
      if (from.nullable !== to.nullable && to.nullable) why.push('May be NULL: metadata only');
      if (defaultChanged) why.push(to.default === undefined ? 'The default goes: metadata only' : 'A new default: for rows added from now on');
      if (pg) {
        if (typeHow !== 'same') {
          const castNeeded = parseType(engine, from.type).base !== parseType(engine, to.type).base;
          inside.push(`ALTER TABLE ${full} ALTER COLUMN ${col} TYPE ${to.type}${castNeeded ? ` USING ${col}::${to.type}` : ''};`);
        }
        if (from.nullable !== to.nullable) inside.push(`ALTER TABLE ${full} ALTER COLUMN ${col} ${to.nullable ? 'DROP' : 'SET'} NOT NULL;`);
        if (defaultChanged) inside.push(to.default === undefined ? `ALTER TABLE ${full} ALTER COLUMN ${col} DROP DEFAULT;` : `ALTER TABLE ${full} ALTER COLUMN ${col} SET DEFAULT ${to.default};`);
      } else {
        const typeOrNull = typeHow !== 'same' || from.nullable !== to.nullable;
        // A default constraint holds on to its column's type: dropped first, put back after.
        const redoDefault = defaultChanged || (typeOrNull && typeHow !== 'same' && from.default !== undefined);
        if (redoDefault && from.default !== undefined) inside.push(dropDefaultTsql(ctx, c.schema, c.table, to.name));
        if (typeOrNull) inside.push(`ALTER TABLE ${full} ALTER COLUMN ${col} ${to.type} ${to.nullable ? 'NULL' : 'NOT NULL'};`);
        if (redoDefault && to.default !== undefined) inside.push(`ALTER TABLE ${full} ADD CONSTRAINT ${quoteName(engine, defaultName(c.table, to.name))} DEFAULT (${to.default}) FOR ${col};`);
      }
      return done(risk, `${why.join('. ')}.`, inside);
    }
    case 'addIndex': {
      const rows = ctx.rowsFor(c.schema, c.table);
      const fresh = ctx.isNew(c.schema, c.table);
      const big = !fresh && (rows === undefined || rows >= BIG_TABLE);
      const unique = c.index.unique ? '; fails if values repeat' : '';
      if (big && (pg || facts.online)) {
        return done(
          'online',
          pg ? `CONCURRENTLY: built on ${rowsOf(rows)} without blocking writes, after the transaction${unique}.` : `ONLINE = ON: built on ${rowsOf(rows)}, writes go on, after the transaction${unique}.`,
          [],
          [indexSql(engine, c.schema, c.table, c.index, true)],
        );
      }
      const sql = indexSql(engine, c.schema, c.table, c.index, false);
      if (big) return done('rewrite', `Built on ${rowsOf(rows)}; writes wait meanwhile (this edition can’t build ONLINE)${unique}.`, [sql]);
      return done('instant', fresh ? 'On a new table: instant.' : `Built on ${rowsOf(rows)}${unique}.`, [sql]);
    }
    case 'dropIndex': {
      const sql = pg ? `DROP INDEX ${qualifiedName(engine, c.schema, c.index)};` : `DROP INDEX ${quoteName(engine, c.index)} ON ${qualifiedName(engine, c.schema, c.table)};`;
      return done('instant', 'Instant; the queries it served read otherwise.', [sql]);
    }
    case 'addForeignKey': {
      const rows = ctx.rowsFor(c.schema, c.table);
      const fresh = ctx.isNew(c.schema, c.table);
      const big = !fresh && (rows === undefined || rows >= BIG_TABLE);
      const full = qualifiedName(engine, c.schema, c.table);
      if (big) {
        const check = pg ? `ALTER TABLE ${full} VALIDATE CONSTRAINT ${quoteName(engine, c.key.name)};` : `ALTER TABLE ${full} WITH CHECK CHECK CONSTRAINT ${quoteName(engine, c.key.name)};`;
        return done(
          'online',
          pg
            ? `In two steps: added NOT VALID (a short lock), then VALIDATE reads ${rowsOf(rows)} after the transaction, writes going on; it fails on a row with no match.`
            : `In two steps: added WITH NOCHECK, then checked on ${rowsOf(rows)} after the transaction; it fails on a row with no match.`,
          [keySql(engine, c.schema, c.table, c.key, true)],
          [check],
        );
      }
      return done('instant', fresh ? 'On a new table: instant.' : `Checks ${rowsOf(rows)}; fails on a row with no match.`, [keySql(engine, c.schema, c.table, c.key, false)]);
    }
    case 'dropForeignKey':
      return done('instant', 'Instant; nothing checks those rows any more.', [`ALTER TABLE ${qualifiedName(engine, c.schema, c.table)} DROP CONSTRAINT ${quoteName(engine, c.key)};`]);
  }
}

// ─── Migration files ────────────────────────────────────────────────────────────────────────

export type MigrationFormat = 'sql' | 'flyway' | 'liquibase' | 'ef';

export const FORMAT_WORDS: Record<MigrationFormat, string> = {
  sql: 'Plain SQL',
  flyway: 'Flyway (V…__….sql)',
  liquibase: 'Liquibase (formatted SQL)',
  ef: 'SQL beside EF Core',
};

/** "Add refunds, and Quantity" → add_refunds_and_quantity. */
export function slug(text: string): string {
  const s = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return s || 'ridestack_migration';
}

const stamp = (d: Date): string =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;

/** The next Flyway version after those of the folder: 43 after V42__…, V41.2__…; 1 when none. */
export function nextFlywayVersion(versions: string[]): string {
  const majors = versions.map((v) => Number(v.split(/[._]/)[0])).filter((x) => Number.isFinite(x));
  return String(majors.length === 0 ? 1 : Math.max(...majors) + 1);
}

/**
 * The files a migration is saved as, in `folder` (relative, with /): one plain script; Flyway's
 * V<version>__<name>.sql (Flyway runs it in a transaction), and what can't run in one in
 * V<version>.1__<name>_online.sql with its .conf (executeInTransaction=false); Liquibase's
 * formatted SQL, one changeset per part; beside EF Core, a script to compare with the migration
 * written in the code (EF Core owns the model).
 */
export function migrationFiles(plan: MigrationPlan, format: MigrationFormat, opts: { title: string; folder: string; version?: string; at: Date }): { path: string; text: string }[] {
  const name = slug(opts.title);
  const dir = opts.folder.replace(/\\/g, '/').replace(/\/+$/, '');
  const at = (file: string): string => (dir ? `${dir}/${file}` : file);
  const header = `-- ${opts.title}\n-- Written by Ridestack's Model on ${opts.at.toISOString().slice(0, 10)}: ${plan.steps.length} change${plan.steps.length === 1 ? '' : 's'}.\n`;
  const risks = plan.steps.map((s) => `--   ${RISK_WORDS[s.risk].padEnd(15)} ${changeText(s.change)}`).join('\n');
  const head = `${header}${risks}\n\n`;
  if (format === 'flyway') {
    const v = opts.version ?? '1';
    const files = [{ path: at(`V${v}__${name}.sql`), text: `${head}${plan.inside.join('\n')}\n` }];
    if (plan.after.length > 0) {
      files.push({ path: at(`V${v}.1__${name}_online.sql`), text: `-- ${opts.title}: what can't run in a transaction (ONLINE, CONCURRENTLY, the keys' checks)\n\n${plan.after.join('\n')}\n` });
      files.push({ path: at(`V${v}.1__${name}_online.sql.conf`), text: 'executeInTransaction=false\n' });
    }
    if (plan.inside.length === 0) files.shift();
    return files;
  }
  if (format === 'liquibase') {
    const id = stamp(opts.at);
    const parts = ['--liquibase formatted sql', ''];
    if (plan.inside.length > 0) parts.push(`--changeset ridestack:${id}-1`, `--comment: ${opts.title.replace(/\n/g, ' ')}`, ...plan.inside, '');
    if (plan.after.length > 0) parts.push(`--changeset ridestack:${id}-2 runInTransaction:false`, `--comment: ${opts.title.replace(/\n/g, ' ')}, online`, ...plan.after, '');
    return [{ path: at(`${id}_${name}.sql`), text: parts.join('\n') }];
  }
  if (format === 'ef') {
    const id = stamp(opts.at);
    const pascal = name.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
    return [
      {
        path: at(`${id}_${pascal}.sql`),
        text: `-- EF Core owns this database's model: make the same change in the code (dotnet ef migrations add ${pascal}).\n-- This script is here to compare with the migration EF Core writes.\n${head}${plan.script}\n`,
      },
    ];
  }
  return [{ path: at(`${stamp(opts.at)}_${name}.sql`), text: `${head}${plan.script}\n` }];
}

// ─── Changes from the window or an assistant, checked ────────────────────────────────────────

/** A name of 1 to 128 characters, none a control character. */
const isIdent = (v: string): boolean => v.length >= 1 && v.length <= 128 && ![...v].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);
// PostgreSQL writes some types with words after their arguments: timestamp(3) without time zone.
const TYPE = /^[A-Za-z][A-Za-z0-9_ ]{0,62}(\(\s*(\d{1,4}|max)(\s*,\s*\d{1,4})?\s*\))?( [A-Za-z ]{1,40})?(\s*\[\])?$/i;
const ACTIONS = ['CASCADE', 'SET NULL', 'SET DEFAULT', 'NO ACTION', 'RESTRICT'];

/** An expression in DDL (a default, an index's filter): one expression, nothing that ends it. */
export function checkExpression(text: string, what: string): string {
  const t = text.trim();
  if (!t || t.length > 400) throw new Error(`${what} is empty or too long.`);
  if (/;|--|\/\*|\*\//.test(t.replace(/'(?:[^']|'')*'/g, "''"))) throw new Error(`${what} holds one expression: no ;, no comment.`);
  if (!balanced(t)) throw new Error(`${what} has unbalanced parentheses or quotes.`);
  return t;
}

const ident = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !isIdent(v) || v.trim() !== v) throw new Error(`${what} isn’t a name.`);
  return v;
};
const idents = (v: unknown, what: string, min = 1): string[] => {
  if (!Array.isArray(v) || v.length < min || v.length > 32) throw new Error(`${what} are missing.`);
  return v.map((x) => ident(x, what));
};
const typeOf = (v: unknown): string => {
  if (typeof v !== 'string' || !TYPE.test(v.trim())) throw new Error(`“${String(v).slice(0, 40)}” isn’t a type Ridestack writes.`);
  return v.trim();
};

export function checkColumn(v: unknown): SqlModelColumn {
  const o = (v ?? {}) as Record<string, unknown>;
  return {
    name: ident(o.name, 'A column’s name'),
    type: typeOf(o.type),
    nullable: o.nullable !== false,
    ...(typeof o.default === 'string' && o.default.trim() ? { default: checkExpression(o.default, 'A default') } : {}),
    ...(o.identity === true ? { identity: true } : {}),
  };
}

function checkIndex(v: unknown): SqlModelIndex {
  const o = (v ?? {}) as Record<string, unknown>;
  return {
    name: ident(o.name, 'An index’s name'),
    columns: idents(o.columns, 'An index’s columns'),
    ...(Array.isArray(o.include) && o.include.length > 0 ? { include: idents(o.include, 'An index’s included columns') } : {}),
    unique: o.unique === true,
    ...(typeof o.filter === 'string' && o.filter.trim() ? { filter: checkExpression(o.filter, 'An index’s filter') } : {}),
  };
}

function checkKey(v: unknown): SqlModelForeignKey {
  const o = (v ?? {}) as Record<string, unknown>;
  const action = (x: unknown): string | undefined => {
    if (x === undefined || x === null || x === '') return undefined;
    const a = String(x).toUpperCase();
    if (!ACTIONS.includes(a)) throw new Error(`${String(x)} isn’t an action of a key.`);
    return a === 'NO ACTION' ? undefined : a;
  };
  const columns = idents(o.columns, 'A key’s columns');
  const refColumns = idents(o.refColumns, 'A key’s referenced columns');
  if (columns.length !== refColumns.length) throw new Error('A key names as many columns on both sides.');
  const onDelete = action(o.onDelete);
  const onUpdate = action(o.onUpdate);
  return { name: ident(o.name, 'A key’s name'), columns, refSchema: ident(o.refSchema, 'A key’s schema'), refTable: ident(o.refTable, 'A key’s table'), refColumns, ...(onDelete ? { onDelete } : {}), ...(onUpdate ? { onUpdate } : {}) };
}

export function checkModelTable(v: unknown): SqlModelTable {
  const o = (v ?? {}) as Record<string, unknown>;
  if (!Array.isArray(o.columns) || o.columns.length === 0 || o.columns.length > 1024) throw new Error('A table needs columns.');
  const columns = o.columns.map(checkColumn);
  const pk = o.primaryKey && typeof o.primaryKey === 'object' ? (o.primaryKey as Record<string, unknown>) : null;
  const name = ident(o.name, 'A table’s name');
  return {
    schema: ident(o.schema, 'A table’s schema'),
    name,
    columns,
    ...(pk ? { primaryKey: { name: ident(pk.name ?? `PK_${name}`, 'The primary key’s name'), columns: idents(pk.columns, 'The primary key’s columns') } } : {}),
    indexes: (Array.isArray(o.indexes) ? o.indexes : []).slice(0, 64).map(checkIndex),
    foreignKeys: (Array.isArray(o.foreignKeys) ? o.foreignKeys : []).slice(0, 64).map(checkKey),
  };
}

/** Changes from the window or an assistant (MCP propose_migration), checked: names, types, expressions. */
export function checkModelChanges(v: unknown): SqlModelChange[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error('The migration holds no change.');
  if (v.length > 500) throw new Error('A migration holds 500 changes at most.');
  return v.map((x): SqlModelChange => {
    const o = (x ?? {}) as Record<string, unknown>;
    const at = (): { schema: string; table: string } => ({ schema: ident(o.schema, 'The schema'), table: ident(o.table, 'The table') });
    switch (o.kind) {
      case 'addTable':
        return { kind: 'addTable', table: checkModelTable(o.table) };
      case 'dropTable':
        return { kind: 'dropTable', ...at() };
      case 'addColumn':
        return { kind: 'addColumn', ...at(), column: checkColumn(o.column) };
      case 'dropColumn':
        return { kind: 'dropColumn', ...at(), column: ident(o.column, 'The column') };
      case 'alterColumn': {
        const from = checkColumn(o.from);
        const to = checkColumn(o.to);
        if (from.name !== to.name) throw new Error('Renaming a column isn’t a change the Model makes: drop it and add another.');
        if (!!from.identity !== !!to.identity) throw new Error('The Model doesn’t change a column’s identity.');
        return { kind: 'alterColumn', ...at(), from, to };
      }
      case 'addIndex':
        return { kind: 'addIndex', ...at(), index: checkIndex(o.index) };
      case 'dropIndex':
        return { kind: 'dropIndex', ...at(), index: ident(o.index, 'The index') };
      case 'addForeignKey':
        return { kind: 'addForeignKey', ...at(), key: checkKey(o.key) };
      case 'dropForeignKey':
        return { kind: 'dropForeignKey', ...at(), key: ident(o.key, 'The key') };
      default:
        throw new Error(`Unknown change: ${String(o.kind).slice(0, 40)}.`);
    }
  });
}

/** A ticket's changes checked against the model they are made on (each one fits). */
export function checkChangesOn(model: SqlModel, changes: SqlModelChange[]): SqlModel {
  let m = model;
  for (const [i, c] of changes.entries()) {
    try {
      m = applyChange(m, c);
    } catch (err) {
      throw new Error(`Change ${i + 1} (${changeText(c)}): ${(err as Error).message}`);
    }
  }
  return m;
}

/** Names Ridestack gives a new object: PK_Refunds, IX_Refunds_PaymentId, FK_Refunds_Payments (SQL Server), refunds_pkey… (PostgreSQL). */
export function objectName(engine: SqlEngine, kind: 'pk' | 'index' | 'fk', table: string, columns: string[], refTable?: string): string {
  if (engine === 'postgres') {
    if (kind === 'pk') return `${table}_pkey`.slice(0, 63);
    if (kind === 'index') return `${table}_${columns.join('_')}_idx`.slice(0, 63);
    return `${table}_${columns.join('_')}_fkey`.slice(0, 63);
  }
  if (kind === 'pk') return `PK_${table}`;
  if (kind === 'index') return `IX_${table}_${columns.join('_')}`.slice(0, 128);
  return `FK_${table}_${refTable ?? columns.join('_')}`.slice(0, 128);
}

/** An empty model (12A's "a new empty model"). */
export const emptyModel = (engine: SqlEngine): SqlModel => ({ engine, tables: [] });
