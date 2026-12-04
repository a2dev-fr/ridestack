// A query's result saved to a file (the console's Export: CSV, JSON) and the cells the JSON viewer
// opens. Pure and on its own (tests import it directly): the console and the Data tab build the
// text, the window saves it.
import type { SqlResultColumn, SqlValue } from './types';

/** Column types whose values are JSON documents. */
const JSON_TYPE = /^(json|jsonb)$/i;
/** Column types whose values are numbers, written as such even when the driver gave text (big ones). */
const NUMBER_TYPE = /^(int|bigint|smallint|tinyint|decimal|numeric|float|real|money|smallmoney|integer|int2|int4|int8|float4|float8|double precision|serial|bigserial)/i;
const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** Whether a text is one JSON value (only its validity counts: numbers aren't kept from it). */
function validJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** CSV of rows: a header, then each row, quoted where needed (as the Data tab's Export). */
function toCsv(columns: string[], rows: SqlValue[][]): string {
  const cell = (v: SqlValue): string => {
    if (v === null) return '';
    const s = String(v);
    return /[",\r\n;]/.test(s) || s === '' ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map(cell).join(','), ...rows.map((r) => r.map(cell).join(','))].join('\r\n') + '\r\n';
}

/** A column name the file can use: the column's, else its place (a result's unnamed `COUNT(*)`). */
export function exportColumnNames(columns: SqlResultColumn[]): string[] {
  const seen = new Map<string, number>();
  return columns.map((c, j) => {
    const base = c.name || `column${j + 1}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}_${n + 1}`;
  });
}

/**
 * A cell holds a JSON object or array: the viewer opens it (a json column, or text that is one).
 * An object or array starts with its bracket (JSON allows only whitespace before it, and `trimStart` takes more),
 * so no other text is parsed, a json column's included: its scalars are not documents.
 */
export function isJsonValue(value: SqlValue): boolean {
  if (typeof value !== 'string') return false;
  const t = value.trimStart();
  if (!t.startsWith('{') && !t.startsWith('[')) return false;
  const parsed = validJson(value);
  return typeof parsed === 'object' && parsed !== null;
}

/** The result as CSV: a header, then each row, values as the server gave them. */
export function resultToCsv(columns: SqlResultColumn[], rows: SqlValue[][]): string {
  return toCsv(exportColumnNames(columns), rows);
}

/**
 * The result as a JSON array of objects. A json column's document is written as JSON, not as a
 * string of it, and a number column's value as a number, both from the text as given: a big
 * number keeps every digit.
 */
export function resultToJson(columns: SqlResultColumn[], rows: SqlValue[][]): string {
  const names = exportColumnNames(columns).map((n) => JSON.stringify(n));
  const value = (v: SqlValue, type: string | undefined): string => {
    if (v === null || typeof v === 'boolean') return JSON.stringify(v);
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : JSON.stringify(String(v));
    if (type && NUMBER_TYPE.test(type) && JSON_NUMBER.test(v)) return v;
    if (type && JSON_TYPE.test(type) && validJson(v) !== undefined) return v.trim();
    return JSON.stringify(v);
  };
  if (rows.length === 0) return '[]\n';
  const lines = rows.map((r) => `  {${r.map((v, j) => `${names[j]}: ${value(v ?? null, columns[j]?.type)}`).join(', ')}}`);
  return `[\n${lines.join(',\n')}\n]\n`;
}
