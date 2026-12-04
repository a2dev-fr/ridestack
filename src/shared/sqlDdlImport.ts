// A .sql file read into the Model (lot 4, decision 12A's "un .sql importé"): CREATE TABLE with its
// columns, types, NULL, defaults, identity, keys and inline references, CREATE INDEX, and ALTER
// TABLE … ADD CONSTRAINT (primary and foreign keys). Everything else (views, procedures, data)
// is listed as left out, never run. T-SQL's GO separates statements like a semicolon.
// Pure: no imports but types (tests/sqlModel.test.mjs reads it directly), so the two names it
// shares with sqlModel.ts (objectName, unwrapDefault) are written again here, the same.
import type { SqlEngine, SqlModel, SqlModelColumn, SqlModelForeignKey, SqlModelTable } from './types';

function objectName(engine: SqlEngine, kind: 'pk' | 'index' | 'fk', table: string, columns: string[], refTable?: string): string {
  if (engine === 'postgres') return `${table}_${kind === 'pk' ? 'pkey' : `${columns.join('_')}_${kind === 'index' ? 'idx' : 'fkey'}`}`.slice(0, 63);
  if (kind === 'pk') return `PK_${table}`;
  return (kind === 'index' ? `IX_${table}_${columns.join('_')}` : `FK_${table}_${refTable ?? columns.join('_')}`).slice(0, 128);
}

function unwrapDefault(text: string): string {
  let t = text.trim();
  const balanced = (x: string): boolean => {
    let depth = 0;
    let quote = false;
    for (const ch of x) {
      if (ch === "'") quote = !quote;
      if (quote) continue;
      if (ch === '(') depth++;
      if (ch === ')' && --depth < 0) return false;
    }
    return depth === 0 && !quote;
  };
  while (t.startsWith('(') && t.endsWith(')') && balanced(t.slice(1, -1))) t = t.slice(1, -1).trim();
  return t;
}

interface Tok {
  t: 'word' | 'ident' | 'str' | 'num' | 'punct';
  v: string;
}

function tokens(text: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '-' && text[i + 1] === '-') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    if (ch === '[' || ch === '"' || ch === '`') {
      const close = ch === '[' ? ']' : ch;
      let j = i + 1;
      let v = '';
      while (j < text.length) {
        if (text[j] === close && text[j + 1] === close) {
          v += close;
          j += 2;
        } else if (text[j] === close) break;
        else v += text[j++];
      }
      out.push({ t: 'ident', v });
      i = j + 1;
      continue;
    }
    if (ch === "'" || ((ch === 'N' || ch === 'n' || ch === 'E' || ch === 'e') && text[i + 1] === "'")) {
      let j = ch === "'" ? i + 1 : i + 2;
      while (j < text.length) {
        if (text[j] === "'" && text[j + 1] === "'") j += 2;
        else if (text[j] === "'") break;
        else j++;
      }
      out.push({ t: 'str', v: text.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    const num = /^\d+(\.\d+)?/.exec(text.slice(i, i + 40));
    if (num) {
      out.push({ t: 'num', v: num[0] });
      i += num[0].length;
      continue;
    }
    const word = /^[A-Za-z_@#][\w$#@]*/.exec(text.slice(i, i + 200));
    if (word) {
      out.push({ t: 'word', v: word[0] });
      i += word[0].length;
      continue;
    }
    if (ch === ':' && text[i + 1] === ':') {
      out.push({ t: 'punct', v: '::' });
      i += 2;
      continue;
    }
    out.push({ t: 'punct', v: ch });
    i++;
  }
  return out;
}

/** The statements of a script: split at semicolons and T-SQL's GO lines, outside parentheses. */
function statements(text: string): Tok[][] {
  const all = tokens(text.replace(/^\s*GO\s*(\d+)?\s*$/gim, ';'));
  const out: Tok[][] = [];
  let cur: Tok[] = [];
  let depth = 0;
  for (const t of all) {
    if (t.t === 'punct' && t.v === '(') depth++;
    if (t.t === 'punct' && t.v === ')') depth = Math.max(0, depth - 1);
    if (t.t === 'punct' && t.v === ';' && depth === 0) {
      if (cur.length) out.push(cur);
      cur = [];
      continue;
    }
    cur.push(t);
  }
  if (cur.length) out.push(cur);
  return out;
}

const up = (t: Tok | undefined): string => (t && t.t === 'word' ? t.v.toUpperCase() : '');
const isName = (t: Tok | undefined): boolean => !!t && (t.t === 'word' || t.t === 'ident');

/** Tokens back to SQL text, spaced as written by hand. */
function textOf(ts: Tok[]): string {
  let s = '';
  ts.forEach((t, i) => {
    const prev = ts[i - 1];
    const v = t.t === 'ident' ? (/^[A-Za-z_][\w]*$/.test(t.v) ? t.v : `"${t.v}"`) : t.v;
    const tight = !prev || ['(', '.', '::'].includes(prev.v) || [')', ',', '.', '::'].includes(t.v) || (t.v === '(' && (prev.t === 'word' || prev.t === 'ident'));
    s += (tight ? '' : ' ') + v;
  });
  return s;
}

/** A dotted name: the last two parts (schema, name), the schema taking `fallback` when absent. */
function qualified(ts: Tok[], at: number, fallback: string): { schema: string; name: string; next: number } | null {
  const parts: string[] = [];
  let i = at;
  while (isName(ts[i])) {
    parts.push(ts[i].v);
    if (ts[i + 1]?.v === '.') i += 2;
    else {
      i++;
      break;
    }
  }
  if (parts.length === 0) return null;
  return { schema: parts.length > 1 ? parts[parts.length - 2] : fallback, name: parts[parts.length - 1], next: i };
}

/** Comma-separated items of a parenthesized list starting at `at` ('('): their tokens, and where it ends. */
function items(ts: Tok[], at: number): { list: Tok[][]; next: number } {
  const list: Tok[][] = [];
  let cur: Tok[] = [];
  let depth = 0;
  let i = at;
  for (; i < ts.length; i++) {
    const t = ts[i];
    if (t.v === '(' && t.t === 'punct') {
      depth++;
      if (depth === 1) continue;
    }
    if (t.v === ')' && t.t === 'punct') {
      depth--;
      if (depth === 0) {
        if (cur.length) list.push(cur);
        return { list, next: i + 1 };
      }
    }
    if (t.v === ',' && t.t === 'punct' && depth === 1) {
      list.push(cur);
      cur = [];
      continue;
    }
    cur.push(t);
  }
  if (cur.length) list.push(cur);
  return { list, next: i };
}

const names = (list: Tok[][]): string[] => list.map((x) => x.find((t) => isName(t))?.v ?? '').filter(Boolean);

const COLUMN_STOP = new Set(['NULL', 'NOT', 'DEFAULT', 'CONSTRAINT', 'PRIMARY', 'REFERENCES', 'IDENTITY', 'GENERATED', 'UNIQUE', 'CHECK', 'COLLATE', 'AS', 'ROWGUIDCOL', 'SPARSE', 'FILESTREAM']);

/** ON DELETE CASCADE, ON UPDATE SET NULL… after a REFERENCES. */
function actions(ts: Tok[], at: number): { onDelete?: string; onUpdate?: string; next: number } {
  let i = at;
  const out: { onDelete?: string; onUpdate?: string } = {};
  while (up(ts[i]) === 'ON' && ['DELETE', 'UPDATE'].includes(up(ts[i + 1]))) {
    const which = up(ts[i + 1]);
    let j = i + 2;
    const words: string[] = [];
    while (['CASCADE', 'SET', 'NULL', 'DEFAULT', 'NO', 'ACTION', 'RESTRICT'].includes(up(ts[j]))) words.push(up(ts[j++]));
    const a = words.join(' ');
    if (a && a !== 'NO ACTION') out[which === 'DELETE' ? 'onDelete' : 'onUpdate'] = a;
    i = j;
  }
  return { ...out, next: i };
}

function references(ts: Tok[], at: number, schema: string, table: string, columns: string[], name: string | undefined, engine: SqlEngine): { key: SqlModelForeignKey | null; next: number } {
  const ref = qualified(ts, at, schema);
  if (!ref) return { key: null, next: at };
  let i = ref.next;
  let refColumns: string[] = [];
  if (ts[i]?.v === '(') {
    const r = items(ts, i);
    refColumns = names(r.list);
    i = r.next;
  }
  const a = actions(ts, i);
  return {
    key: {
      name: name ?? objectName(engine, 'fk', table, columns, ref.name),
      columns,
      refSchema: ref.schema,
      refTable: ref.name,
      // PostgreSQL's REFERENCES t alone names t's primary key: the same columns' names, as the Model guesses.
      refColumns: refColumns.length ? refColumns : columns,
      ...(a.onDelete ? { onDelete: a.onDelete } : {}),
      ...(a.onUpdate ? { onUpdate: a.onUpdate } : {}),
    },
    next: a.next,
  };
}

/** A table constraint: PRIMARY KEY (…), FOREIGN KEY (…) REFERENCES …, UNIQUE (…); CHECK is left out. */
function tableConstraint(engine: SqlEngine, t: SqlModelTable, ts: Tok[]): boolean {
  let i = 0;
  let name: string | undefined;
  if (up(ts[0]) === 'CONSTRAINT') {
    name = ts[1]?.v;
    i = 2;
  }
  const head = up(ts[i]);
  if (head === 'PRIMARY' && up(ts[i + 1]) === 'KEY') {
    let j = i + 2;
    while (['CLUSTERED', 'NONCLUSTERED'].includes(up(ts[j]))) j++;
    const cols = names(items(ts, j).list);
    t.primaryKey = { name: name ?? objectName(engine, 'pk', t.name, cols), columns: cols };
    for (const c of t.columns) if (cols.includes(c.name)) c.nullable = false;
    return true;
  }
  if (head === 'FOREIGN' && up(ts[i + 1]) === 'KEY') {
    const cols = items(ts, i + 2);
    if (up(ts[cols.next]) !== 'REFERENCES') return true;
    const r = references(ts, cols.next + 1, t.schema, t.name, names(cols.list), name, engine);
    if (r.key) t.foreignKeys.push(r.key);
    return true;
  }
  if (head === 'UNIQUE') {
    let j = i + 1;
    while (['CLUSTERED', 'NONCLUSTERED'].includes(up(ts[j]))) j++;
    const cols = names(items(ts, j).list);
    t.indexes.push({ name: name ?? objectName(engine, 'index', t.name, cols), columns: cols, unique: true });
    return true;
  }
  return head === 'CHECK' || head === 'CONSTRAINT' || (head === 'INDEX' && engine === 'sqlserver');
}

function column(engine: SqlEngine, t: SqlModelTable, ts: Tok[]): void {
  if (!isName(ts[0])) return;
  const c: SqlModelColumn = { name: ts[0].v, type: '', nullable: true };
  let i = 1;
  const typeToks: Tok[] = [];
  let depth = 0;
  while (i < ts.length) {
    const w = up(ts[i]);
    if (depth === 0 && COLUMN_STOP.has(w) && !(w === 'AS' && typeToks.length === 0 && engine !== 'sqlserver')) break;
    if (ts[i].v === '(') depth++;
    if (ts[i].v === ')') depth--;
    typeToks.push(ts[i++]);
  }
  c.type = textOf(typeToks).replace(/\s*\(\s*/g, '(').replace(/\s*,\s*/g, ',');
  let constraintName: string | undefined;
  while (i < ts.length) {
    const w = up(ts[i]);
    if (w === 'NOT' && up(ts[i + 1]) === 'NULL') {
      c.nullable = false;
      i += 2;
    } else if (w === 'NULL') i++;
    else if (w === 'CONSTRAINT') {
      constraintName = ts[i + 1]?.v;
      i += 2;
    } else if (w === 'DEFAULT') {
      const expr: Tok[] = [];
      let d = 0;
      i++;
      while (i < ts.length && !(d === 0 && COLUMN_STOP.has(up(ts[i])) && up(ts[i]) !== 'NULL')) {
        if (ts[i].v === '(') d++;
        if (ts[i].v === ')') d--;
        expr.push(ts[i++]);
      }
      if (expr.length) c.default = unwrapDefault(textOf(expr));
      constraintName = undefined;
    } else if (w === 'IDENTITY') {
      c.identity = true;
      i++;
      if (ts[i]?.v === '(') i = items(ts, i).next;
    } else if (w === 'GENERATED') {
      // GENERATED ALWAYS | BY DEFAULT AS IDENTITY [(…)], or GENERATED ALWAYS AS (expr) STORED.
      let j = i + 1;
      while (['ALWAYS', 'BY', 'DEFAULT'].includes(up(ts[j]))) j++;
      if (up(ts[j]) === 'AS' && up(ts[j + 1]) === 'IDENTITY') {
        c.identity = true;
        j += 2;
        if (ts[j]?.v === '(') j = items(ts, j).next;
      } else if (up(ts[j]) === 'AS' && ts[j + 1]?.v === '(') {
        const e = items(ts, j + 1);
        c.computed = e.list.map(textOf).join(', ');
        j = e.next;
        if (up(ts[j]) === 'STORED') j++;
      }
      i = j;
    } else if (w === 'AS' && ts[i + 1]?.v === '(') {
      const e = items(ts, i + 1);
      c.computed = e.list.map(textOf).join(', ');
      i = e.next;
      if (up(ts[i]) === 'PERSISTED') i++;
    } else if (w === 'PRIMARY' && up(ts[i + 1]) === 'KEY') {
      t.primaryKey = { name: constraintName ?? objectName(engine, 'pk', t.name, [c.name]), columns: [c.name] };
      c.nullable = false;
      i += 2;
      while (['CLUSTERED', 'NONCLUSTERED', 'ASC', 'DESC'].includes(up(ts[i]))) i++;
      constraintName = undefined;
    } else if (w === 'UNIQUE') {
      t.indexes.push({ name: constraintName ?? objectName(engine, 'index', t.name, [c.name]), columns: [c.name], unique: true });
      i++;
      while (['CLUSTERED', 'NONCLUSTERED'].includes(up(ts[i]))) i++;
      constraintName = undefined;
    } else if (w === 'REFERENCES') {
      const r = references(ts, i + 1, t.schema, t.name, [c.name], constraintName, engine);
      if (r.key) t.foreignKeys.push(r.key);
      i = Math.max(r.next, i + 1);
      constraintName = undefined;
    } else if (w === 'CHECK' && ts[i + 1]?.v === '(') i = items(ts, i + 1).next;
    else if (w === 'COLLATE') i += 2;
    else i++;
  }
  if (engine === 'postgres' && /^(big|small)?serial$/i.test(c.type)) {
    c.type = c.type.toLowerCase() === 'bigserial' ? 'bigint' : c.type.toLowerCase() === 'smallserial' ? 'smallint' : 'integer';
    c.identity = true;
    c.nullable = false;
  }
  if (c.computed && !c.type) c.type = 'computed';
  t.columns.push(c);
}

/** What a .sql file holds of a schema, and the statements left out. */
export function importDdl(engine: SqlEngine, text: string): { model: SqlModel; skipped: string[] } {
  const fallback = engine === 'postgres' ? 'public' : 'dbo';
  const model: SqlModel = { engine, tables: [] };
  const skipped: string[] = [];
  const find = (schema: string, name: string): SqlModelTable | undefined => model.tables.find((t) => t.schema.toLowerCase() === schema.toLowerCase() && t.name.toLowerCase() === name.toLowerCase());
  for (const st of statements(text.slice(0, 5_000_000))) {
    const w0 = up(st[0]);
    const w1 = up(st[1]);
    try {
      if (w0 === 'CREATE' && (w1 === 'TABLE' || (['TEMP', 'TEMPORARY', 'UNLOGGED'].includes(w1) && up(st[2]) === 'TABLE'))) {
        let i = w1 === 'TABLE' ? 2 : 3;
        if (up(st[i]) === 'IF' && up(st[i + 1]) === 'NOT' && up(st[i + 2]) === 'EXISTS') i += 3;
        const q = qualified(st, i, fallback);
        if (!q || st[q.next]?.v !== '(') throw new Error('no columns');
        const t: SqlModelTable = { schema: q.schema, name: q.name, columns: [], indexes: [], foreignKeys: [] };
        for (const item of items(st, q.next).list) {
          if (!tableConstraint(engine, t, item)) column(engine, t, item);
        }
        const old = find(t.schema, t.name);
        if (old) model.tables.splice(model.tables.indexOf(old), 1);
        model.tables.push(t);
        continue;
      }
      if (w0 === 'CREATE' && (w1 === 'INDEX' || w1 === 'UNIQUE' || w1 === 'CLUSTERED' || w1 === 'NONCLUSTERED')) {
        let i = 1;
        let unique = false;
        while (['UNIQUE', 'CLUSTERED', 'NONCLUSTERED'].includes(up(st[i]))) {
          if (up(st[i]) === 'UNIQUE') unique = true;
          i++;
        }
        if (up(st[i]) !== 'INDEX') throw new Error('not an index');
        i++;
        if (up(st[i]) === 'CONCURRENTLY') i++;
        if (up(st[i]) === 'IF' && up(st[i + 1]) === 'NOT' && up(st[i + 2]) === 'EXISTS') i += 3;
        const name = st[i]?.v;
        i++;
        if (up(st[i]) !== 'ON') throw new Error('no table');
        i++;
        if (up(st[i]) === 'ONLY') i++;
        const q = qualified(st, i, fallback);
        if (!q || !name) throw new Error('no table');
        i = q.next;
        if (up(st[i]) === 'USING') i += 2;
        const cols = items(st, i);
        i = cols.next;
        let include: string[] | undefined;
        if (up(st[i]) === 'INCLUDE') {
          const inc = items(st, i + 1);
          include = names(inc.list);
          i = inc.next;
        }
        let filter: string | undefined;
        if (up(st[i]) === 'WHERE') {
          const rest: Tok[] = [];
          i++;
          while (i < st.length && up(st[i]) !== 'WITH') rest.push(st[i++]);
          filter = textOf(rest);
        }
        const t = find(q.schema, q.name);
        if (!t) throw new Error(`${q.name} isn’t created in the file`);
        t.indexes.push({ name, columns: names(cols.list), ...(include?.length ? { include } : {}), unique, ...(filter ? { filter } : {}) });
        continue;
      }
      if (w0 === 'ALTER' && w1 === 'TABLE') {
        let i = 2;
        if (up(st[i]) === 'ONLY') i++;
        if (up(st[i]) === 'IF' && up(st[i + 1]) === 'EXISTS') i += 2;
        const q = qualified(st, i, fallback);
        if (!q) throw new Error('no table');
        i = q.next;
        while (['WITH', 'CHECK', 'NOCHECK'].includes(up(st[i]))) i++;
        const t = find(q.schema, q.name);
        if (up(st[i]) === 'ADD' && t && (up(st[i + 1]) === 'CONSTRAINT' || ['PRIMARY', 'FOREIGN', 'UNIQUE'].includes(up(st[i + 1])))) {
          if (tableConstraint(engine, t, st.slice(i + 1))) continue;
        }
        throw new Error('only ADD CONSTRAINT is read');
      }
    } catch {
      // Left out below.
    }
    const words = st.slice(0, 4).map((x) => x.v).join(' ');
    if (!['SET', 'USE', 'BEGIN', 'COMMIT', 'GO', 'PRINT'].includes(w0)) skipped.push(words.length > 60 ? `${words.slice(0, 60)}…` : words);
  }
  return { model, skipped };
}
