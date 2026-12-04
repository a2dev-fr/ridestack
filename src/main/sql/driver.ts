// What the SQL explorer asks of a database engine (feature sql): SQL Server through tedious
// (sqlServer.ts), PostgreSQL through pg (postgres.ts), both pure JavaScript (no native module).
// SqlService builds on it: the queries of the Data tab, the console's guard, the checks.
import type {
  SqlCatalog,
  SqlDatabase,
  SqlDescribeResult,
  SqlEngine,
  SqlObject,
  SqlObjectKind,
  SqlResultColumn,
  SqlResultSet,
  SqlRunMessage,
  SqlSearchHit,
  SqlServerInfo,
  SqlTableDetails,
  SqlValue,
} from '../../shared/types';
import type { Classification } from '../../shared/sqlClassify';

/** The token of an Entra ID account for the database (Azure SQL's or Azure Database for PostgreSQL's scope). */
export type TokenSource = () => Promise<string>;

/** Rows as the engine gave them (before toSqlValue), and their columns. */
export interface RawResult {
  columns: SqlResultColumn[];
  rows: unknown[][];
}

/** What the console's run gives back, before SqlService adds its guard. */
export interface RawRun {
  results: SqlResultSet[];
  messages: SqlRunMessage[];
  cancelled?: boolean;
}

/** One statement in a write transaction: its rows (OUTPUT, RETURNING) and the rows it changed. */
export type TxExec = (sql: string, params: (string | null)[]) => Promise<{ rows: unknown[][]; rowCount: number }>;

/** The console's text run as a change: what run gives, and the rows changed. */
export interface RawWrite extends RawRun {
  /** Rows the statements changed (rows read aren't counted). */
  rows: number;
  /** Committed (else rolled back: a dry run, the seat belt, an error). */
  kept: boolean;
  failed: boolean;
  /** The rows the prelude read first, in the same transaction (the copy before). */
  preludeRows?: unknown[][];
}

/** What else a run as a change does. */
export interface WriteOptions {
  /** A query run first in the same transaction: its rows come back as preludeRows (17A's copy before). */
  prelude?: string;
  /** No transaction (PostgreSQL's CREATE INDEX CONCURRENTLY can't run in one): kept as it runs. */
  autocommit?: boolean;
}

export interface QueryOptions {
  /** On the long reads' connection of the database (opened when first asked), not the tree's. */
  long?: boolean;
  /**
   * On the Data tab's connection of the database (opened when first asked): its pages, a row, rows
   * by key and the gauge's plan. A page that waits for a lock, or reads a lot, then never holds
   * the tree's reads (listings, details, search) back, which stay on the tree's connection.
   */
  data?: boolean;
}

export interface SqlDriver {
  readonly engine: SqlEngine;
  /** Opens the first connection (the secret's database) and reads the server. */
  connect(): Promise<SqlServerInfo>;
  databases(): Promise<SqlDatabase[]>;
  objects(database: string): Promise<SqlObject[]>;
  table(database: string, schema: string, name: string): Promise<SqlTableDetails>;
  /**
   * Many tables' details at once (the Model, the metro map, DEV ↔ PROD): a few queries for them
   * all, on the long reads' connection. In the order asked; a table gone since isn't in it.
   */
  tables(database: string, names: { schema: string; name: string }[]): Promise<SqlTableDetails[]>;
  /** A view's or routine's definition (tables are written by SqlService from their details). */
  definition(database: string, schema: string, name: string, kind: SqlObjectKind): Promise<string>;
  /**
   * One parameterized query; the parameters are text, cast in SQL. `long`: on the database's
   * second reading connection (an exact count, a scan), so the tree and the Data tab don't wait.
   */
  query(database: string, sql: string, params: (string | null)[], opts?: QueryOptions): Promise<RawResult>;
  /**
   * The estimated plan of a query, not run: SHOWPLAN_XML's text, or EXPLAIN (FORMAT JSON)'s value.
   * `console`: the console's text (Optimize), already classified as one read: PostgreSQL's
   * EXPLAIN is VERBOSE (schemas, the columns each operator hands on), in a READ ONLY transaction,
   * over the extended protocol (one statement only). Not `console`: the Data tab's gauge, on the
   * Data tab's connection. `console` runs on the long reads' connection, not the tree's, since
   * it is read quietly after every run.
   */
  plan(database: string, sql: string, params: (string | null)[], opts?: { console?: boolean }): Promise<unknown>;
  search(database: string, text: string): Promise<SqlSearchHit[]>;
  catalog(database: string): Promise<SqlCatalog>;
  /** The console, already classified: PostgreSQL in a READ ONLY transaction, SQL Server reset after. */
  run(database: string, text: string, runId: string, maxRows: number): Promise<RawRun>;
  runningSession(runId: string): number | undefined;
  cancel(runId: string): Promise<void>;
  describe(database: string, text: string): Promise<SqlDescribeResult>;
  /**
   * A transaction on the database's write connection (its own, apart from the tree's and the
   * console's): `fn` runs its statements, then `keep` says whether it is committed or rolled
   * back. An error rolls it back and is thrown.
   */
  transaction<T>(database: string, fn: (exec: TxExec) => Promise<T>, keep: (result: T) => boolean): Promise<T>;
  /** The console's text as a change, in a transaction kept only if `keep(rows)` says so. */
  runWrite(database: string, text: string, runId: string, maxRows: number, keep: (rows: number) => boolean, opts?: WriteOptions): Promise<RawWrite>;
  dispose(): Promise<void>;
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** A date as the table shows it: 2026-03-01 10:00:00.123, in UTC (the value as stored, for types without an offset). */
export function formatDate(d: Date, withZone: boolean): string {
  if (Number.isNaN(d.getTime())) return String(d);
  const ms = d.getUTCMilliseconds();
  const text = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${ms ? `.${pad(ms, 3)}` : ''}`;
  return withZone ? `${text} +00:00` : text;
}

/** How a date of a column is written: without its time, with its offset. */
export interface ValueOptions {
  dateOnly?: boolean;
  withZone?: boolean;
}

/** A value of a row, for the window: binary in hexadecimal, big numbers and dates as text. */
export function toSqlValue(v: unknown, opts: ValueOptions = {}): SqlValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : String(v);
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Date) return opts.dateOnly ? formatDate(v, false).slice(0, 10) : formatDate(v, !!opts.withZone);
  if (v instanceof Uint8Array) return `0x${Buffer.from(v).toString('hex').toUpperCase()}`;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/** A console cell is cut past this many characters of text, after conversion. */
export const CELL_CHARS = 64 * 1024;
/** A binary cell is cut past this many bytes (32 KB less one), before hexadecimal: its 0x… text then fits CELL_CHARS. */
export const CELL_BYTES = (CELL_CHARS - 2) / 2;
/** What one run of the console keeps in all, every result set together (UTF-16: 2 bytes a character). */
export const RUN_BUDGET = 64 * 1024 * 1024;

// What convertCell found of the last cell, so a row's cells don't each allocate a result object.
let cellCut = false;
let cellBytes = 0;

function convertCell(v: unknown, opts?: ValueOptions): SqlValue {
  cellCut = false;
  let value: SqlValue;
  if (v instanceof Uint8Array && v.length > CELL_BYTES) {
    cellCut = true;
    value = toSqlValue(v.subarray(0, CELL_BYTES));
  } else value = toSqlValue(v, opts);
  if (typeof value === 'string' && value.length > CELL_CHARS) {
    cellCut = true;
    value = value.slice(0, CELL_CHARS);
  }
  cellBytes = 16 + (typeof value === 'string' ? value.length * 2 : 8);
  return value;
}

/** A cell for the console: converted, cut to CELL_CHARS (a binary to CELL_BYTES first), and what it weighs. */
export function cellOf(v: unknown, opts?: ValueOptions): { value: SqlValue; cut: boolean; bytes: number } {
  const value = convertCell(v, opts);
  return { value, cut: cellCut, bytes: cellBytes };
}

/**
 * The console's rows as they come, for every result set of a run: at most `maxRows` kept per
 * set, each cell cut (cellOf), and RUN_BUDGET for them all. `add` says when nothing more can be
 * kept, so the driver may ask the server to stop instead of reading the rest for nothing.
 */
export class RunCollector {
  used = 0;
  /** The budget is spent: no set keeps another row. */
  full = false;

  readonly maxRows: number;
  readonly budget: number;

  // Plain fields, no parameter properties: Node strips the types of this module for its tests.
  constructor(maxRows: number, budget = RUN_BUDGET) {
    this.maxRows = maxRows;
    this.budget = budget;
  }

  /** A new result set of the run. */
  open(columns: SqlResultColumn[]): SqlResultSet {
    return { columns, rows: [], rowCount: 0, truncated: false };
  }

  /**
   * One row of `set`: kept, or only counted. True once this set (or the whole run) keeps no more.
   * `cells` are the values as the engine gave them; `options` say how each column's dates are written.
   */
  add(set: SqlResultSet, cells: unknown[], options?: readonly (ValueOptions | undefined)[]): boolean {
    set.rowCount++;
    if (this.full) return this.leave(set, 'budget');
    if (set.rows.length >= this.maxRows) return this.leave(set, 'rows');
    let bytes = 0;
    let cutAt: number[] | undefined;
    const n = cells.length;
    const row: SqlValue[] = new Array(n);
    for (let i = 0; i < n; i++) {
      row[i] = convertCell(cells[i], options?.[i]);
      bytes += cellBytes;
      if (cellCut) (cutAt ??= []).push(i);
    }
    if (this.used + bytes > this.budget) {
      this.full = true;
      return this.leave(set, 'budget');
    }
    this.used += bytes;
    const r = set.rows.length;
    set.rows.push(row);
    if (cutAt) (set.cut ??= []).push(...cutAt.map((c): [number, number] => [r, c]));
    return false;
  }

  private leave(set: SqlResultSet, why: 'rows' | 'budget'): true {
    set.truncated = true;
    if (!set.truncatedBy || why === 'budget') set.truncatedBy = why;
    return true;
  }
}

/**
 * Whether a read run may stop the server once maxRows are kept: one statement that reads, so
 * nothing else would be lost (with several, a later statement's sets and messages would be).
 * The budget spent stops any read run; a write never stops (17A: a change runs to its end).
 */
export function stopsAtMaxRows(c: Pick<Classification, 'statements'>): boolean {
  const [only, ...rest] = c.statements;
  return !!only && rest.length === 0 && only.kind === 'read' && ['SELECT', 'WITH', 'VALUES', 'TABLE'].includes(only.verb);
}

/** What the console says when the budget stopped a run of several statements. */
export const BUDGET_STOP_TEXT = `Ridestack stopped reading here: the results already hold ${RUN_BUDGET / 1024 / 1024} MB. What came after wasn’t run.`;

/** A message for the console from a server error: its text and line. */
export function errorMessage(err: unknown, lineOffset = 0): SqlRunMessage {
  type Failure = { message?: unknown; lineNumber?: unknown; procName?: unknown; errors?: unknown };
  const e = err as Failure;
  // Several errors of one batch reach us as an AggregateError with no words of its own: theirs, and the first one's line.
  const inner = Array.isArray(e.errors) ? (e.errors as Failure[]) : [];
  const own = typeof e.message === 'string' && e.message !== '';
  const words = inner.map((x) => x.message).filter((m): m is string => typeof m === 'string' && m !== '');
  const at = own || inner.length === 0 ? e : inner[0];
  // A line inside a stored procedure isn't a position in the text the console sent.
  const line = !at.procName && typeof at.lineNumber === 'number' && at.lineNumber > 0 ? at.lineNumber + lineOffset : undefined;
  const text = own ? (e.message as string) : words.length > 0 ? words.join('\n') : typeof e.message === 'string' ? e.message : String(err);
  return { kind: 'error', text, ...(line ? { line } : {}) };
}
