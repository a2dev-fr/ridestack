// Value mappings of integer columns (design canvas « Ridestack — Mapping des colonnes entières (SQL) »,
// 12 decisions all A). A mapping gives a column's integers their meaning, shown beside the value
// (`3 · Shipped`), never in its place: copying, sorting, filtering, exporting and editing keep the value.
// Three kinds: `custom` (typed, or pasted from a CSV), `enum` (an int of code, found in the code by an
// assistant, pasted from an enum, or from its JSON answer) and `join` (the label read from another table,
// by key). Values and flags ([Flags]: one label per bit). Kept by Ridestack per database · schema · table
// · column, shared between the twins of a database (DEV and PROD of one name).
//
// Pure, so `npm test` runs it: the model and its checks, the columns that look like codes, the label of
// a value, the reading of an enum (C#, TypeScript, Java, Python), of a pasted answer (JSON, enum, CSV),
// the prompt to copy, the CASE and the LEFT JOIN written for a query, and where a result's columns
// come from (a readable SELECT's FROM and aliases).
import type { SqlColumn, SqlEngine, SqlTableDetails, SqlValue } from './types';

export type SqlValueMapKind = 'custom' | 'enum' | 'join';

/** The column a mapping is for. */
export interface SqlValueMapTarget {
  database: string;
  schema: string;
  table: string;
  column: string;
}

/** A join mapping: the label is `label` of the row of `schema.table` whose `key` is the value. */
export interface SqlJoinMap {
  schema: string;
  table: string;
  key: string;
  label: string;
  /** Only the rows where this column is this value (`lang = 'fr'`). */
  filter?: { column: string; value: string };
}

export interface SqlValueMap {
  kind: SqlValueMapKind;
  /** custom, enum: the labels by value, written as an integer ("3", "-1"). */
  values?: Record<string, string>;
  /** custom, enum: a [Flags] enum, a label per bit (0 has its own). */
  flags?: boolean;
  join?: SqlJoinMap;
  /** The enum's name (OrderStatus). */
  name?: string;
  /** Where it came from: "src/Orders/OrderStatus.cs:4", "Pasted", "Typed". */
  source?: string;
  /** Who made it: "You", or the assistant ("Claude Code"). */
  by?: string;
  /** Show the label alone, the value on hover. */
  labelOnly?: boolean;
  at: number;
}

export interface SqlValueMapEntry {
  target: SqlValueMapTarget;
  map: SqlValueMap;
}

/** The labels a join mapping found for values (by value as text): `null` for a value without its row. */
export type SqlJoinLabels = Record<string, string | null>;

export const MAX_VALUES = 2000;
export const MAX_LABEL = 200;
/** Values a join reads per call. */
export const JOIN_BATCH = 200;
/** A column with at most this many distinct values read looks like a code. */
export const CODE_DISTINCT = 64;

/** The store's key of a column. */
export function mapKey(t: SqlValueMapTarget): string {
  return [t.database, t.schema, t.table, t.column].join('\u0000');
}

const INT_TYPES = new Set(['tinyint', 'smallint', 'int', 'integer', 'bigint', 'int2', 'int4', 'int8', 'smallserial', 'serial', 'bigserial', 'serial2', 'serial4', 'serial8']);

/** An integer column: a mapping can be given to it. */
export function isIntegerColumn(c: Pick<SqlColumn, 'dataType'>): boolean {
  const t = c.dataType.toLowerCase();
  return INT_TYPES.has(t);
}

const CODE_NAME = /(^|_|[a-z])(status|state|type|kind|level|flags?|category|mode|role|stage|phase|priority|reason|code|severity|channel|source|origin|gender|visibility)(_?id)?$/i;

/** The foreign key a column is the only column of, if any. */
export function foreignKeyOf(details: Pick<SqlTableDetails, 'foreignKeys'>, column: string): SqlTableDetails['foreignKeys'][number] | undefined {
  return details.foreignKeys.find((k) => k.columns.length === 1 && k.columns[0] === column);
}

export type Suggestion = { kind: 'join'; why: string } | { kind: 'enum'; why: string } | null;

/**
 * What Ridestack proposes for a column (1A, 7A): a single-column foreign key → a join; an integer that is
 * neither a key nor an identity and is named like a code, or has few distinct values among enough rows
 * read → an enum. Anything else: nothing (a quantity, an amount, a year), though a mapping can still be given.
 */
export function suggestionFor(details: Pick<SqlTableDetails, 'columns' | 'foreignKeys'>, column: string, seen?: { distinct: number; rows: number }): Suggestion {
  const c = details.columns.find((x) => x.name === column);
  if (!c || !isIntegerColumn(c)) return null;
  const fk = foreignKeyOf(details, column);
  if (fk) return { kind: 'join', why: `A key to ${fk.refTable}: its label can be read there.` };
  if (c.primaryKey || c.identity || c.computed) return null;
  if (details.foreignKeys.some((k) => k.columns.includes(column))) return null;
  if (CODE_NAME.test(c.name)) return { kind: 'enum', why: `${c.name} is named like a code.` };
  if (seen && seen.distinct > 0 && seen.distinct <= CODE_DISTINCT && seen.rows >= seen.distinct * 4) {
    return { kind: 'enum', why: `${seen.distinct} value${seen.distinct === 1 ? '' : 's'} in ${seen.rows} rows read, neither a key nor an identity.` };
  }
  return null;
}

/** The text a label column for a join is guessed from: the first text column named like a label. */
export function guessLabelColumn(columns: readonly Pick<SqlColumn, 'name' | 'dataType' | 'primaryKey'>[]): string | undefined {
  const text = columns.filter((c) => /char|text|string|citext|varchar|nvarchar|name/i.test(c.dataType) && !c.primaryKey);
  for (const re of [/^(display_?)?name$/i, /^(title|label|libelle|caption|description)$/i, /name$/i, /^code$/i]) {
    const hit = text.find((c) => re.test(c.name));
    if (hit) return hit.name;
  }
  return text[0]?.name;
}

// ─── Labels ───────────────────────────────────────────────────────────────────────────────────

export interface CellLabel {
  text: string;
  /** A value the mapping doesn't know: shown and counted (4A). */
  unknown: boolean;
}

/** An integer as the canonical text of a value (`3`, `-1`), or null for one that isn't an integer. */
export function intText(v: SqlValue | string): string | null {
  if (typeof v === 'number') return Number.isSafeInteger(v) ? String(v) : null;
  if (typeof v === 'boolean' || v === null) return null;
  const t = v.trim();
  if (!/^-?\d{1,20}$/.test(t)) return null;
  const n = t.replace(/^(-?)0+(?=\d)/, '$1');
  return n === '-0' ? '0' : n;
}

/** The label of a [Flags] value: its bits' labels joined by " | ", unknown bits as numbers. */
export function flagsLabel(values: Record<string, string>, v: string): CellLabel {
  if (values[v] !== undefined) return { text: values[v], unknown: false };
  let n: bigint;
  try {
    n = BigInt(v);
  } catch {
    return { text: '?', unknown: true };
  }
  if (n < 0n) return { text: '?', unknown: true };
  if (n === 0n) return { text: values['0'] ?? '—', unknown: false };
  const parts: string[] = [];
  let unknown = false;
  for (let b = 1n; b <= n; b <<= 1n) {
    if ((n & b) === 0n) continue;
    const l = values[b.toString()];
    if (l === undefined) {
      unknown = true;
      parts.push(b.toString());
    } else parts.push(l);
  }
  return { text: parts.join(' | '), unknown };
}

/** A cell's label under its mapping (joins: from the labels read), or null when there's nothing to say (NULL, not an integer, not read yet). */
export function labelOf(map: SqlValueMap, v: SqlValue, joined?: SqlJoinLabels): CellLabel | null {
  const t = intText(v);
  if (t === null) return null;
  if (map.kind === 'join') {
    if (!joined || !(t in joined)) return null;
    const l = joined[t];
    return l === null ? { text: '?', unknown: true } : { text: l, unknown: false };
  }
  const values = map.values ?? {};
  if (map.flags) return flagsLabel(values, t);
  const l = values[t];
  return l === undefined ? { text: '?', unknown: true } : { text: l, unknown: false };
}

/** A value and its label as a line: "3 · Shipped". */
export function labelLine(value: string, l: CellLabel | null): string {
  return l ? `${value} · ${l.text}` : value;
}

// ─── Checks (what the window, a pasted answer and an assistant send) ──────────────────────────

const str = (v: unknown, what: string, max = 128): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error(`${what} is missing.`);
  return v.trim();
};

export function checkTarget(input: unknown): SqlValueMapTarget {
  const r = (input ?? {}) as Record<string, unknown>;
  return { database: str(r.database, 'The database'), schema: str(r.schema, 'The schema'), table: str(r.table, 'The table'), column: str(r.column, 'The column') };
}

function checkValues(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('The values are missing: { "1": "Pending", "2": "Paid" }.');
  const out: Record<string, string> = {};
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length === 0) throw new Error('The mapping has no value.');
  if (entries.length > MAX_VALUES) throw new Error(`At most ${MAX_VALUES} values.`);
  for (const [k, l] of entries) {
    const key = intText(k);
    if (key === null) throw new Error(`"${k.slice(0, 40)}" isn’t an integer: a mapping gives integers their label.`);
    if (typeof l !== 'string' || !l.trim()) throw new Error(`The label of ${key} is missing.`);
    out[key] = l.trim().replace(/\s+/g, ' ').slice(0, MAX_LABEL);
  }
  return out;
}

/** A mapping as it may be kept: its kind's fields checked, the rest dropped. */
export function checkMap(input: unknown, by = 'You'): SqlValueMap {
  const r = (input ?? {}) as Record<string, unknown>;
  const kind = r.kind;
  if (kind !== 'custom' && kind !== 'enum' && kind !== 'join') throw new Error('The kind is custom, enum or join.');
  const opt = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  const base: SqlValueMap = { kind, at: Date.now(), by: opt(r.by, 80) ?? by };
  const name = opt(r.name, 120);
  const source = opt(r.source, 300);
  if (name) base.name = name;
  if (source) base.source = source;
  if (r.labelOnly === true) base.labelOnly = true;
  if (kind === 'join') {
    const j = (r.join ?? {}) as Record<string, unknown>;
    const join: SqlJoinMap = { schema: str(j.schema, 'The table’s schema'), table: str(j.table, 'The table'), key: str(j.key, 'The key column'), label: str(j.label, 'The label column') };
    const f = j.filter as Record<string, unknown> | undefined;
    if (f && typeof f === 'object' && typeof f.column === 'string' && f.column.trim()) {
      if (typeof f.value !== 'string' || f.value.length > 200) throw new Error('The filter’s value is missing.');
      join.filter = { column: f.column.trim().slice(0, 128), value: f.value };
    }
    return { ...base, join };
  }
  return { ...base, values: checkValues(r.values), ...(r.flags === true ? { flags: true } : {}) };
}

// ─── Enums (C#, TypeScript, Java, Python) ─────────────────────────────────────────────────────

export interface ParsedEnum {
  name?: string;
  values: Record<string, string>;
  flags: boolean;
  language: 'csharp' | 'typescript' | 'java' | 'python';
}

const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

/** An integer expression of an enum member: 3, 0x10, 1 << 4, -1, 'A' aside. */
function evalInt(expr: string, known: Map<string, bigint>): bigint | null {
  const e = expr.trim().replace(/[uUlL]+$/, '');
  const shift = /^\(?\s*(\w+)\s*<<\s*(\w+)\s*\)?$/.exec(e);
  if (shift) {
    const a = evalInt(shift[1], known);
    const b = evalInt(shift[2], known);
    return a !== null && b !== null ? a << b : null;
  }
  const or = e.split('|').map((p) => p.trim());
  if (or.length > 1) {
    let acc = 0n;
    for (const p of or) {
      const v = evalInt(p, known);
      if (v === null) return null;
      acc |= v;
    }
    return acc;
  }
  if (/^-?0x[0-9a-f]+$/i.test(e)) return e.startsWith('-') ? -BigInt(e.slice(1)) : BigInt(e);
  if (/^-?0b[01]+$/i.test(e)) return e.startsWith('-') ? -BigInt(e.slice(1)) : BigInt(e);
  if (/^-?\d+$/.test(e)) return BigInt(e);
  const ref = /^(?:\w+\.)?(\w+)$/.exec(e);
  if (ref && known.has(ref[1])) return known.get(ref[1])!;
  return null;
}

/** A member's name as a label: kept as written (Shipped, SHIPPED, OnHold). */
const labelOfName = (n: string): string => n;

/** Splits a list by commas outside parentheses. */
function topLevel(body: string, sep = ','): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  let quote: string | null = null;
  for (const ch of body) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    if (ch === ')' || ch === ']' || ch === '}') depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/** Reads the first enum of a text: C# (with [Flags] and [Description("…")]), TypeScript, Java (PENDING(1)), Python (IntEnum, IntFlag). */
export function parseEnum(text: string): ParsedEnum | null {
  const src = stripComments(text);
  // Python: class OrderStatus(IntEnum): then NAME = 1 lines.
  const py = /class\s+(\w+)\s*\(\s*(?:enum\.)?(IntEnum|IntFlag|Enum|Flag)\s*\)\s*:\s*\n([\s\S]*)/.exec(text);
  if (py) {
    const values: Record<string, string> = {};
    for (const line of py[3].split('\n')) {
      if (line.trim() && !/^\s/.test(line)) break;
      const m = /^\s+([A-Za-z_]\w*)\s*=\s*([^#\n]+)/.exec(line);
      if (!m) continue;
      const v = evalInt(m[2], new Map());
      if (v !== null) values[v.toString()] = labelOfName(m[1]);
    }
    return Object.keys(values).length ? { name: py[1], values, flags: /Flag/.test(py[2]), language: 'python' } : null;
  }
  const m = /\benum\s+(?:class\s+)?(\w+)\s*(?::\s*[\w.]+\s*)?(?:implements\s+[\w.,\s]+)?\{/.exec(src);
  if (!m) return null;
  let depth = 0;
  let end = -1;
  for (let i = m.index + m[0].length - 1; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  let body = src.slice(m.index + m[0].length, end);
  const before = src.slice(Math.max(0, m.index - 200), m.index);
  const isJava = /\benum\s+\w+\s*(implements[\w.,\s]+)?\{/.test(m[0]) && /\w+\s*\(\s*-?\d/.test(body) && !/=/.test(body.split(';')[0]);
  if (isJava) body = body.split(';')[0];
  const flags = /\[\s*(System\.)?Flags(Attribute)?\s*\]/.test(before);
  const language: ParsedEnum['language'] = isJava ? 'java' : /\b(export|declare|const)\s+(const\s+)?enum\b/.test(src) && !/\[\s*\w+|\bnamespace\b|\benum\s+\w+\s*:/.test(src) ? 'typescript' : 'csharp';
  const values: Record<string, string> = {};
  const known = new Map<string, bigint>();
  let next = 0n;
  for (const raw of topLevel(body)) {
    let item = raw.trim();
    if (!item) continue;
    // [Description("Shipped to the customer")] or [EnumMember(Value = "x")] before a C# member.
    let described: string | undefined;
    const attrs = /^((?:\[[^\]]*\]\s*)+)/.exec(item);
    if (attrs) {
      const d = /(?:Description|Display\s*\(\s*Name\s*=)\s*\(?\s*"([^"]+)"/.exec(attrs[1]);
      if (d) described = d[1];
      item = item.slice(attrs[1].length).trim();
    }
    const java = /^([A-Za-z_]\w*)\s*\(\s*(-?(?:0x[0-9a-f]+|\d+))\s*[,)]/i.exec(item);
    const assign = /^([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)$/.exec(item);
    const bare = /^([A-Za-z_$][\w$]*)$/.exec(item);
    let nameOf: string;
    let v: bigint | null;
    if (java) {
      nameOf = java[1];
      v = evalInt(java[2], known);
    } else if (assign) {
      nameOf = assign[1];
      const rhs = assign[2].trim();
      if (/^["'`]/.test(rhs)) continue; // A TypeScript string enum: not integers.
      v = evalInt(rhs, known);
    } else if (bare) {
      nameOf = bare[1];
      v = next;
    } else continue;
    if (v === null) continue;
    known.set(nameOf, v);
    next = v + 1n;
    values[v.toString()] = described ?? labelOfName(nameOf);
  }
  if (!Object.keys(values).length) return null;
  return { name: m[1], values, flags, language };
}

/** "value,label" or "value;label" or tab-separated lines (a header line is skipped). */
export function parseCsvPairs(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*"?(-?\d{1,20})"?\s*[,;\t=:]\s*"?(.*?)"?\s*$/.exec(line);
    if (m && m[2].trim()) out[intText(m[1])!] = m[2].trim();
  }
  return Object.keys(out).length ? out : null;
}

export interface PastedMap {
  map: Omit<SqlValueMap, 'at'>;
  /** What it was read as, for the window to say. */
  read: 'json' | 'enum' | 'csv';
  /** A JSON answer may name the column: checked against the one being mapped. */
  column?: string;
}

/** The first JSON object of a text (in a ```json block, or bare), parsed. */
function jsonIn(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidates = fenced ? [fenced[1]] : [];
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1));
  for (const c of candidates) {
    try {
      const v = JSON.parse(c);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch {
      /* the next one */
    }
  }
  return undefined;
}

/**
 * What the user pastes back (8A, without an assistant connected): the JSON the prompt asked for, an enum
 * (C#, TS, Java, Python), or value,label lines; surrounding prose and code fences are ignored. Read as
 * data only: nothing of it runs.
 */
export function parsePasted(text: string): PastedMap {
  if (text.length > 512 * 1024) throw new Error('That text is too long for a mapping.');
  const json = jsonIn(text) as Record<string, unknown> | undefined;
  if (json && (json.values || json.join || json.kind)) {
    const map = checkMap({ kind: json.kind ?? (json.join ? 'join' : 'enum'), ...json, by: 'Pasted' }, 'Pasted');
    const rest: Omit<SqlValueMap, 'at'> & { at?: number } = { ...map };
    delete rest.at;
    return { map: rest, read: 'json', ...(typeof json.column === 'string' ? { column: json.column } : {}) };
  }
  const e = parseEnum(text);
  if (e) return { map: { kind: 'enum', values: e.values, ...(e.flags ? { flags: true } : {}), ...(e.name ? { name: e.name } : {}), source: 'Pasted', by: 'You' }, read: 'enum' };
  const csv = parseCsvPairs(text);
  if (csv) return { map: { kind: 'custom', values: checkValues(csv), source: 'Pasted', by: 'You' }, read: 'csv' };
  throw new Error('Ridestack found no mapping in it: paste the JSON answer, an enum (C#, TypeScript, Java, Python) or value,label lines.');
}

// ─── Comparison with the values seen (8A) ─────────────────────────────────────────────────────

export interface MapComparison {
  value: string;
  label: string | null;
  /** Rows read with it (0: never seen). */
  seen: number;
  /** ok: mapped and seen; never: mapped, not seen; unmapped: seen, not mapped. */
  state: 'ok' | 'never' | 'unmapped';
}

/** Each value of the mapping and of the rows read, with what it is (flags: the bits seen count as mapped). */
export function compareToSeen(map: Pick<SqlValueMap, 'values' | 'flags'>, seen: ReadonlyMap<string, number>): MapComparison[] {
  const values = map.values ?? {};
  const out = new Map<string, MapComparison>();
  // Flags: a value seen counts for each of its bits too.
  const bitSeen = new Map<string, number>();
  if (map.flags) {
    for (const [v, n] of seen) {
      let x: bigint;
      try {
        x = BigInt(v);
      } catch {
        continue;
      }
      if (x <= 0n) continue;
      for (let b = 1n; b <= x; b <<= 1n) if ((x & b) !== 0n) bitSeen.set(b.toString(), (bitSeen.get(b.toString()) ?? 0) + n);
    }
  }
  for (const [v, label] of Object.entries(values)) {
    const n = (seen.get(v) ?? 0) + (seen.has(v) ? 0 : (bitSeen.get(v) ?? 0));
    out.set(v, { value: v, label, seen: n, state: n > 0 ? 'ok' : 'never' });
  }
  for (const [v, n] of seen) {
    if (out.has(v)) continue;
    const mapped = map.flags ? !flagsLabel(values, v).unknown : false;
    if (mapped) continue;
    out.set(v, { value: v, label: null, seen: n, state: 'unmapped' });
  }
  return [...out.values()].sort((a, b) => (BigInt(a.value) < BigInt(b.value) ? -1 : BigInt(a.value) > BigInt(b.value) ? 1 : 0));
}

// ─── The prompt to copy (8A, without an assistant connected) ──────────────────────────────────

export function mappingPrompt(t: SqlValueMapTarget, c: Pick<SqlColumn, 'type'> | undefined, engine: SqlEngine, seen: readonly string[] | null): string {
  const lines = [
    `Find the meaning of the integer column ${t.schema}.${t.table}.${t.column}${c ? ` (${c.type})` : ''} of the ${engine === 'sqlserver' ? 'SQL Server' : 'PostgreSQL'} database "${t.database}".`,
    'It is most likely an enum of the application’s code (C#, TypeScript, Java, Python…): find it in the code (its name often follows the column’s or the table’s), and say whether it is a [Flags] enum.',
  ];
  if (seen && seen.length) lines.push(`Values found in the column: ${seen.slice(0, 200).join(', ')}.`);
  lines.push(
    '',
    'Answer with this JSON only, in a ```json block:',
    '{',
    `  "column": "${t.column}",`,
    '  "kind": "enum",',
    '  "name": "<the enum’s name>",',
    '  "source": "<file:line where it is defined>",',
    '  "flags": false,',
    '  "values": { "1": "<label of 1>", "2": "<label of 2>" }',
    '}',
    'If the labels are rather in another table of the database, answer { "column": "…", "kind": "join", "join": { "schema": "…", "table": "…", "key": "<its key column>", "label": "<its label column>" } } instead.',
  );
  return lines.join('\n');
}

/** What a standby request asks Claude Code (never database content: no values). */
export function standbyMappingText(t: SqlValueMapTarget, c: Pick<SqlColumn, 'type'> | undefined, connection: { id: string; label: string }): string {
  return `In Ridestack’s SQL explorer, the user wants to know what the integer column ${t.schema}.${t.table}.${t.column}${c ? ` (${c.type})` : ''} of database "${t.database}" means.

It is most likely an enum of the application’s code: find it in the repository you are working in (its name often follows the column’s or the table’s), and say whether it is a [Flags] enum. If the labels are rather in another table of the database, propose a join mapping instead (list_tables shows the schema).

Answer with Ridestack’s propose_value_mapping tool on connection "${connection.id}" (${connection.label}), database "${t.database}", schema "${t.schema}", table "${t.table}", column "${t.column}", with kind "enum", the values and their labels, the enum's name and its source (file:line). Ridestack shows it to the user, who accepts it or not. Change nothing in the database.`;
}

// ─── SQL written for a query (10A) ────────────────────────────────────────────────────────────

const q = (engine: SqlEngine, n: string): string => (engine === 'sqlserver' ? `[${n.replace(/]/g, ']]')}]` : `"${n.replace(/"/g, '""')}"`);
const lit = (engine: SqlEngine, s: string): string => `${engine === 'sqlserver' ? 'N' : ''}'${s.replace(/'/g, "''")}'`;
/** An identifier as written in a query: bare when it can be, quoted otherwise. */
export function ident(engine: SqlEngine, n: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(n) && !(engine === 'postgres' && /[A-Z]/.test(n)) ? n : q(engine, n);
}

/** `CASE status WHEN 1 THEN N'Pending' … ELSE CONCAT(N'? ', status) END AS status_label` (custom and enum; flags: one CASE per bit, joined). */
export function caseSql(engine: SqlEngine, columnRef: string, map: SqlValueMap, alias: string): string {
  const values = map.values ?? {};
  const entries = Object.entries(values).sort((a, b) => (BigInt(a[0]) < BigInt(b[0]) ? -1 : 1));
  const source = map.name || map.source ? `   -- ${[map.name, map.source].filter(Boolean).join(' · ')}` : '';
  if (map.flags) {
    const bits = entries.filter(([v]) => v !== '0' && (BigInt(v) & (BigInt(v) - 1n)) === 0n);
    const sep = lit(engine, ' | ');
    const parts = bits.map(([v, l]) => `CASE WHEN ${columnRef} & ${v} <> 0 THEN ${lit(engine, l)} END`);
    const body = `CONCAT_WS(${sep},\n  ${parts.join(',\n  ')})`;
    const zero = values['0'] ? `CASE WHEN ${columnRef} = 0 THEN ${lit(engine, values['0'])} ELSE ${body} END` : body;
    return `${zero} AS ${ident(engine, alias)}${source}`;
  }
  const whens = entries.map(([v, l]) => `  WHEN ${v} THEN ${lit(engine, l)}`).join('\n');
  const other = engine === 'sqlserver' ? `CONCAT(N'? ', ${columnRef})` : `'? ' || ${columnRef}`;
  return `CASE ${columnRef}\n${whens}\n  ELSE ${other}\nEND AS ${ident(engine, alias)}${source}`;
}

/** The LEFT JOIN of a join mapping, and the label's select item: `LEFT JOIN dbo.customers c ON c.id = o.customer_id`. */
export function joinSql(engine: SqlEngine, columnRef: string, join: SqlJoinMap, joinAlias: string, labelAlias: string): { join: string; select: string } {
  const t = `${ident(engine, join.schema)}.${ident(engine, join.table)}`;
  const on = [`${joinAlias}.${ident(engine, join.key)} = ${columnRef}`];
  if (join.filter) on.push(`${joinAlias}.${ident(engine, join.filter.column)} = ${lit(engine, join.filter.value)}`);
  return { join: `LEFT JOIN ${t} ${joinAlias} ON ${on.join(' AND ')}`, select: `${joinAlias}.${ident(engine, join.label)} AS ${ident(engine, labelAlias)}` };
}

/** What « Insert into the query » writes for a column of a table: the select item(s) and a JOIN, as one text to insert. */
export function insertText(engine: SqlEngine, t: SqlValueMapTarget, map: SqlValueMap, tableAlias?: string): string {
  const ref = `${tableAlias ? `${tableAlias}.` : ''}${ident(engine, t.column)}`;
  const alias = `${t.column}_label`;
  if (map.kind === 'join' && map.join) {
    const j = joinSql(engine, ref, map.join, `${t.column.replace(/[^A-Za-z0-9_]/g, '').slice(0, 12) || 'j'}_l`, alias);
    return `${j.select}\n-- and after FROM:\n${j.join}`;
  }
  return caseSql(engine, ref, map, alias);
}

/** A whole read of the table with the column's label beside it, for the console: `SELECT TOP (100) t.*, <label> FROM … t [LEFT JOIN …]`. */
export function queryWithLabel(engine: SqlEngine, t: SqlValueMapTarget, map: SqlValueMap): string {
  const from = `${ident(engine, t.schema)}.${ident(engine, t.table)} t`;
  const ref = `t.${ident(engine, t.column)}`;
  const alias = `${t.column}_label`;
  const top = engine === 'sqlserver' ? 'TOP (100) ' : '';
  const limit = engine === 'postgres' ? '\nLIMIT 100' : '';
  if (map.kind === 'join' && map.join) {
    const j = joinSql(engine, ref, map.join, 'l', alias);
    return `SELECT ${top}t.*, ${j.select}\nFROM ${from}\n${j.join}${limit}`;
  }
  return `SELECT ${top}t.*,\n${caseSql(engine, ref, map, alias)}\nFROM ${from}${limit}`;
}

// ─── Where a result's columns come from (11A) ─────────────────────────────────────────────────

export interface Provenance {
  /** The tables of the FROM, by the name or alias a column is qualified with. */
  tables: Map<string, { schema?: string; table: string }>;
  /** Result column name (lower case) → where it is read. */
  columns: Map<string, { qualifier?: string; column: string }>;
  /** SELECT * (or t.*): the result's columns are the tables' own. */
  star: boolean;
}

const unquote = (s: string): string => s.replace(/^\[(.*)\]$/s, '$1').replace(/^"(.*)"$/s, '$1').replace(/^`(.*)`$/s, '$1');
const IDENT = String.raw`(?:\[[^\]]+\]|"[^"]+"|[A-Za-z_#@][\w$#@]*)`;
const RESERVED = new Set(['where', 'join', 'inner', 'left', 'right', 'full', 'cross', 'outer', 'on', 'group', 'order', 'having', 'union', 'except', 'intersect', 'limit', 'offset', 'fetch', 'with', 'as', 'option', 'for', 'window']);

/** Reads a SELECT's tables and select list: a plain SELECT … FROM … JOIN …, nothing it can't tell for sure. */
export function provenanceOf(sql: string): Provenance | null {
  const text = stripComments(sql).replace(/'(?:[^']|'')*'/g, "''");
  const sel = /\bselect\b(?:\s+distinct\b)?(?:\s+top\s*\(?\s*\d+\s*\)?(?:\s+percent)?)?([\s\S]*?)\bfrom\b([\s\S]*)$/i.exec(text);
  if (!sel) return null;
  const list = sel[1];
  const from = sel[2].split(/\b(where|group\s+by|order\s+by|having|union|except|intersect|limit|offset|fetch|option|for\s+json|for\s+xml)\b/i)[0];
  const tables = new Map<string, { schema?: string; table: string }>();
  const tRe = new RegExp(String.raw`(?:^|,|\bjoin\b)\s*((?:${IDENT}\s*\.\s*){0,2})(${IDENT})(?:\s+(?:as\s+)?(${IDENT}))?`, 'gi');
  for (const m of from.matchAll(tRe)) {
    const parts = m[1].split('.').map((p) => p.trim()).filter(Boolean).map(unquote);
    const table = unquote(m[2]);
    if (RESERVED.has(table.toLowerCase())) continue;
    const schema = parts.length ? parts[parts.length - 1] : undefined;
    const alias = m[3] && !RESERVED.has(m[3].toLowerCase()) ? unquote(m[3]) : undefined;
    const t = { ...(schema ? { schema } : {}), table };
    tables.set(table.toLowerCase(), t);
    if (alias) tables.set(alias.toLowerCase(), t);
  }
  if (!tables.size) return null;
  const columns = new Map<string, { qualifier?: string; column: string }>();
  let star = false;
  for (const raw of topLevel(list)) {
    const item = raw.trim();
    if (/^(?:\w+\.)?\*$/.test(item)) {
      star = true;
      continue;
    }
    const m = new RegExp(String.raw`^(?:(${IDENT})\s*\.\s*)?(${IDENT})(?:\s+(?:as\s+)?(${IDENT}))?$`, 'i').exec(item);
    const eq = new RegExp(String.raw`^(${IDENT})\s*=\s*(?:(${IDENT})\s*\.\s*)?(${IDENT})$`, 'i').exec(item);
    if (m) {
      const column = unquote(m[2]);
      const name = unquote(m[3] ?? m[2]).toLowerCase();
      columns.set(name, { ...(m[1] ? { qualifier: unquote(m[1]).toLowerCase() } : {}), column });
    } else if (eq) {
      columns.set(unquote(eq[1]).toLowerCase(), { ...(eq[2] ? { qualifier: unquote(eq[2]).toLowerCase() } : {}), column: unquote(eq[3]) });
    }
  }
  return { tables, columns, star };
}

/**
 * The mapping of each result column (by its index), from where it is read: a qualified column takes its
 * table's mapping; an unqualified one, or one of SELECT *, the mapping of the one table of the FROM that has
 * that column mapped (none when two do). Tables named without a schema match any schema.
 */
export function mapsForResult(sql: string, resultColumns: readonly { name: string }[], maps: readonly SqlValueMapEntry[], database: string): (SqlValueMapEntry | null)[] {
  const none = resultColumns.map(() => null);
  if (!maps.length) return none;
  const p = provenanceOf(sql);
  if (!p) return none;
  const inDb = maps.filter((m) => m.target.database === database);
  const matches = (t: { schema?: string; table: string }, column: string): SqlValueMapEntry | undefined =>
    inDb.find((m) => m.target.table.toLowerCase() === t.table.toLowerCase() && (!t.schema || m.target.schema.toLowerCase() === t.schema.toLowerCase()) && m.target.column.toLowerCase() === column.toLowerCase());
  const distinctTables = [...new Map([...p.tables.values()].map((t) => [`${t.schema ?? ''}.${t.table}`.toLowerCase(), t])).values()];
  const unqualified = (column: string): SqlValueMapEntry | null => {
    const hits = distinctTables.map((t) => matches(t, column)).filter((x): x is SqlValueMapEntry => !!x);
    return hits.length === 1 ? hits[0] : null;
  };
  return resultColumns.map((c) => {
    const from = p.columns.get(c.name.toLowerCase());
    if (from) {
      if (from.qualifier) {
        const t = p.tables.get(from.qualifier);
        return t ? (matches(t, from.column) ?? null) : null;
      }
      return unqualified(from.column);
    }
    return p.star ? unqualified(c.name) : null;
  });
}

/** The mappings of the columns a query names `col = <n>` with: what the editor's hover and completion read. */
export function mapForReference(sql: string, qualifier: string | undefined, column: string, maps: readonly SqlValueMapEntry[], database: string): SqlValueMapEntry | null {
  const p = provenanceOf(sql);
  const inDb = maps.filter((m) => m.target.database === database && m.target.column.toLowerCase() === column.toLowerCase());
  if (!inDb.length) return null;
  if (!p) return inDb.length === 1 ? inDb[0] : null;
  const tables = qualifier ? [p.tables.get(qualifier.toLowerCase())].filter((x): x is { schema?: string; table: string } => !!x) : [...p.tables.values()];
  const hits = new Set<SqlValueMapEntry>();
  for (const t of tables) {
    const m = inDb.find((x) => x.target.table.toLowerCase() === t.table.toLowerCase() && (!t.schema || x.target.schema.toLowerCase() === t.schema.toLowerCase()));
    if (m) hits.add(m);
  }
  return hits.size === 1 ? [...hits][0] : null;
}

/** A mapping for an assistant: the labels (or where they are read), never values seen. */
export function mapForAssistant(e: SqlValueMapEntry): Record<string, unknown> {
  const { map, target } = e;
  return {
    column: `${target.schema}.${target.table}.${target.column}`,
    kind: map.kind,
    ...(map.name ? { name: map.name } : {}),
    ...(map.source ? { source: map.source } : {}),
    ...(map.flags ? { flags: true } : {}),
    ...(map.values ? { values: map.values } : {}),
    ...(map.join ? { join: map.join } : {}),
  };
}
