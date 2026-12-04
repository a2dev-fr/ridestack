// A ticket's consecutive INSERTs sent as one request (the Data tab's import was a round trip a
// row). The statements are the ones shared/sqlPaging.ts builds for each edit, joined, never
// written again: SQL Server runs them one after the other in a single batch (each keeps its own
// OUTPUT, so the rows come back in the edits' order), PostgreSQL, which takes one statement a
// request, runs them as one multi-row INSERT (its RETURNING gives the rows in the order they
// were listed). Pure: no imports but types (tests/sqlTicketBatch.test.mjs reads it).
import type { SqlEngine } from './types';

export interface TicketStatement {
  sql: string;
  params: (string | null)[];
}

/** Statements `from` up to (not including) `to` of the ticket, as one request. */
export interface InsertBatch {
  from: number;
  to: number;
  sql: string;
  params: (string | null)[];
}

/** Rows a batch holds at most; SQL Server takes 2,100 parameters a request, PostgreSQL 65,535. */
export const BATCH_ROWS: Record<SqlEngine, number> = { sqlserver: 500, postgres: 1000 };
export const BATCH_PARAMS: Record<SqlEngine, number> = { sqlserver: 2000, postgres: 60_000 };
/** Characters of values a batch carries at most: rows with big cells go in smaller batches, or alone. */
export const BATCH_CHARS = 2_000_000;

const sizeOf = (st: TicketStatement): number => st.params.reduce((n, p) => n + (p === null ? 0 : p.length), 0);

/** The text with each parameter moved up by `by`: @p0 → @p37, $1 → $38 (never inside a quoted identifier or a string). */
function shifted(engine: SqlEngine, sql: string, by: number): string {
  if (by === 0) return sql;
  if (engine === 'sqlserver') return sql.replace(/\[(?:[^\]]|\]\])*\]|'(?:[^']|'')*'|@p(\d+)/g, (m, n?: string) => (n === undefined ? m : `@p${Number(n) + by}`));
  return sql.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|\$(\d+)/g, (m, n?: string) => (n === undefined ? m : `$${Number(n) + by}`));
}

/** Where the quoted name or string starting at `at` ends. */
function endOfQuoted(sql: string, at: number): number {
  const q = sql[at];
  let i = at + 1;
  while (i < sql.length) {
    if (sql[i] === q) {
      if (sql[i + 1] === q) i += 2;
      else return i + 1;
    } else i++;
  }
  return sql.length;
}

/** `INSERT INTO t (cols) VALUES ` , `(tuple)` and ` RETURNING …` of one PostgreSQL INSERT; null when it isn't one row of VALUES. */
export function insertParts(sql: string): { head: string; tuple: string; tail: string } | null {
  const values = ' VALUES (';
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === '"' || ch === "'") {
      i = endOfQuoted(sql, i);
      continue;
    }
    if (depth === 0 && sql.startsWith(values, i)) break;
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    i++;
  }
  if (i >= sql.length) return null;
  const head = sql.slice(0, i + values.length - 1);
  let j = i + values.length - 1;
  const start = j;
  depth = 0;
  while (j < sql.length) {
    const ch = sql[j];
    if (ch === '"' || ch === "'") {
      j = endOfQuoted(sql, j);
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) break;
    j++;
  }
  if (j >= sql.length) return null;
  const tuple = sql.slice(start, j + 1);
  const tail = sql.slice(j + 1);
  return tail === '' || tail.startsWith(' RETURNING ') ? { head, tuple, tail } : null;
}

/**
 * The runs of two or more consecutive INSERTs of a ticket, each cut where a batch would hold too
 * many rows or parameters. `inserts[i]` is the statement of edit i when it is an INSERT, else null.
 * PostgreSQL merges only statements that name the same columns and give back the same things.
 */
export function planInsertBatches(engine: SqlEngine, inserts: (TicketStatement | null)[]): InsertBatch[] {
  const out: InsertBatch[] = [];
  let i = 0;
  while (i < inserts.length) {
    const first = inserts[i];
    if (!first) {
      i++;
      continue;
    }
    const firstParts = engine === 'postgres' ? insertParts(first.sql) : null;
    if (engine === 'postgres' && !firstParts) {
      i++;
      continue;
    }
    let j = i + 1;
    let params = first.params.length;
    let chars = sizeOf(first);
    const parts = [firstParts];
    while (j < inserts.length && j - i < BATCH_ROWS[engine]) {
      const next = inserts[j];
      if (!next || params + next.params.length > BATCH_PARAMS[engine] || chars + sizeOf(next) > BATCH_CHARS) break;
      const nextParts = engine === 'postgres' ? insertParts(next.sql) : null;
      if (engine === 'postgres' && (!nextParts || nextParts.head !== firstParts!.head || nextParts.tail !== firstParts!.tail)) break;
      parts.push(nextParts);
      params += next.params.length;
      chars += sizeOf(next);
      j++;
    }
    if (j - i >= 2) {
      let by = 0;
      const texts: string[] = [];
      const all: (string | null)[] = [];
      for (let k = i; k < j; k++) {
        const st = inserts[k]!;
        texts.push(engine === 'sqlserver' ? shifted(engine, st.sql, by) : shifted(engine, parts[k - i]!.tuple, by));
        all.push(...st.params);
        by += st.params.length;
      }
      const sql = engine === 'sqlserver' ? texts.join(';\n') : `${firstParts!.head}${texts.join(', ')}${firstParts!.tail}`;
      out.push({ from: i, to: j, sql, params: all });
    }
    i = j;
  }
  return out;
}
