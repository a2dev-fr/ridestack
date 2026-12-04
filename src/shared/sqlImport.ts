// Rows dropped on a table (lot 2): a CSV file (a header line, then the rows; comma, semicolon or
// tab, quotes as RFC 4180) or JSON (an array of objects, or one object a line). Each record's
// fields are matched to the table's columns by name, case aside; what isn't a column is said,
// never sent. The values stay text, cast to the column's type by the server (castUserText).
// Pure: no imports but types (tests/sqlImport.test.mjs reads it directly).
import type { SqlCellChange, SqlColumn, SqlEdit } from './types';

export interface ParsedRecords {
  format: 'csv' | 'json';
  /** The field names, in the file's order. */
  fields: string[];
  records: Record<string, string | null>[];
}

/** The separator a CSV header uses: the one it holds most of, outside quotes. */
function separatorOf(line: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in counts) counts[ch]++;
  }
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return n > 0 ? best : ',';
}

/** RFC 4180's fields and lines: quotes around a field, "" inside them, line breaks within quotes kept. */
export function parseCsv(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, '');
  const firstLine = body.split(/\r?\n/, 1)[0] ?? '';
  const sep = separatorOf(firstLine);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '' && !wasQuoted) {
      quoted = true;
      wasQuoted = true;
    } else if (ch === sep) {
      row.push(field);
      field = '';
      wasQuoted = false;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      row.push(field);
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      field = '';
      wasQuoted = false;
    } else field += ch;
  }
  if (quoted) throw new Error('A quote isn’t closed: the file ends inside a field.');
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

const jsonValue = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  return JSON.stringify(v);
};

/** The records of a dropped file, by its name and text. */
export function parseRecords(fileName: string, text: string): ParsedRecords {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  const json = /\.(json|jsonl|ndjson)$/i.test(fileName) || trimmed.startsWith('[') || trimmed.startsWith('{');
  if (json) {
    let items: unknown[];
    try {
      const v = JSON.parse(trimmed) as unknown;
      items = Array.isArray(v) ? v : [v];
    } catch {
      // One object a line (JSON Lines).
      try {
        items = trimmed.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown);
      } catch (e) {
        throw new Error(`This isn’t JSON Ridestack can read: ${(e as Error).message}`);
      }
    }
    const fields: string[] = [];
    const records = items.map((item, i) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`Item ${i + 1} isn’t an object: each row is { "column": value, … }.`);
      const r: Record<string, string | null> = {};
      for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
        if (!fields.includes(k)) fields.push(k);
        r[k] = jsonValue(v);
      }
      return r;
    });
    return { format: 'json', fields, records };
  }
  const rows = parseCsv(text);
  if (rows.length === 0) throw new Error('The file is empty.');
  const fields = rows[0].map((f) => f.trim());
  if (fields.some((f) => !f)) throw new Error('The first line names the columns: one of its fields is empty.');
  const records = rows.slice(1).map((r, i) => {
    if (r.length > fields.length) throw new Error(`Line ${i + 2} has ${r.length} fields; the first line names ${fields.length}.`);
    const out: Record<string, string | null> = {};
    fields.forEach((f, j) => {
      const v = r[j];
      // An empty field is NULL; "" in quotes can't be told apart from it in CSV.
      out[f] = v === undefined || v === '' ? null : v;
    });
    return out;
  });
  return { format: 'csv', fields, records };
}

export interface ImportPlan {
  /** Fields matched to columns: file field → column. */
  matched: { field: string; column: string }[];
  /** Fields that aren't columns of the table (left out). */
  unknown: string[];
  /** Fields of columns the table fills itself (identity, computed, version): left out. */
  filledByTable: string[];
  /** Columns that can't be NULL, have no default and no field. */
  missing: string[];
  edits: SqlEdit[];
}

/** The inserts of the records: their fields matched to the table's columns, case aside. */
export function planImport(columns: SqlColumn[], parsed: ParsedRecords): ImportPlan {
  const byName = new Map(columns.map((c) => [c.name.toLowerCase(), c]));
  const matched: ImportPlan['matched'] = [];
  const unknown: string[] = [];
  const filledByTable: string[] = [];
  for (const f of parsed.fields) {
    const c = byName.get(f.trim().toLowerCase());
    if (!c) unknown.push(f);
    else if (c.identity || c.computed || c.rowVersion) filledByTable.push(f);
    else matched.push({ field: f, column: c.name });
  }
  const given = new Set(matched.map((m) => m.column));
  const missing = columns.filter((c) => !c.nullable && !c.default && !c.identity && !c.computed && !c.rowVersion && !given.has(c.name)).map((c) => c.name);
  const edits: SqlEdit[] = parsed.records.map((r) => ({
    kind: 'insert',
    values: matched.map((m): SqlCellChange => ({ column: m.column, value: r[m.field] ?? null })),
  }));
  return { matched, unknown, filledByTable, missing, edits };
}

/** CSV of rows (Export): a header, then each row, quoted where needed. */
export function toCsv(columns: string[], rows: (string | number | boolean | null)[][]): string {
  const cell = (v: string | number | boolean | null): string => {
    if (v === null) return '';
    const s = String(v);
    return /[",\r\n;]/.test(s) || s === '' ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map(cell).join(','), ...rows.map((r) => r.map(cell).join(','))].join('\r\n') + '\r\n';
}
