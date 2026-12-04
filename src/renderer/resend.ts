// What the Resend / Resubmit dialog finds in the selected messages, and how it
// turns the user's choices into MessageEdits and copies. Pure: no React, no IPC.
import type {
  EditableSystemField,
  MessageDto,
  MessageEdit,
  PropertyType,
  SendField,
} from '../shared/types';
import { applyEdits, DEAD_LETTER_PROPERTIES, SYSTEM_FIELDS, type EditableMessage } from '../shared/messageEdits';
import { copyRequest, editableOf } from '../shared/messageCopy';

export { copyRequest, editableOf };
import { formatJsonPath, jsonFieldText, jsonFields, parseJsonText } from '../shared/jsonText';
import { coercePropertyValue, inferPropertyType } from '../shared/properties';

export type FieldGroup = 'body' | 'app' | 'system';

/** The type a new value is read as: a JSON kind, an AMQP property type, or a system field's own. */
export type ValueType = 'string' | 'number' | 'boolean' | 'null' | PropertyType | 'text' | 'seconds';

/** A field the selected messages have (some or all of them). */
export interface FoundField {
  group: FieldGroup;
  /** Stable within a selection: "body:[…]", "app:name", "system:subject". */
  id: string;
  /** "$.customer.country", "tenantId", "Subject". */
  label: string;
  /** The property or system field; empty for the body. */
  name: string;
  path?: string[];
  /** How many have it, out of `of` (the JSON bodies, for body fields). */
  count: number;
  of: number;
  /** As found: one type, or "mixed". */
  type: string;
  /** The type a new value is read as, unless the user picks another. */
  defaultType: ValueType;
  /** "\"acme\"", "2 values: 1 (31), 2 (9)", "40 different values". */
  values: string;
  /** Every message that has it has the same value. */
  same: boolean;
  /** Each message has its own value (an id). */
  unique: boolean;
  /** Arrays are removed or kept, not set. */
  canSet: boolean;
}

export interface FoundFields {
  body: FoundField[];
  app: FoundField[];
  system: FoundField[];
  /** Bodies that are JSON objects (body fields are counted among them). */
  jsonBodies: number;
  total: number;
}

const MAX_FIELDS = 200;
const MAX_DISTINCT = 1000;

const SYSTEM_LABELS: Record<EditableSystemField, string> = {
  subject: 'Subject',
  contentType: 'Content type',
  correlationId: 'Correlation ID',
  sessionId: 'Session ID',
  partitionKey: 'Partition key',
  to: 'To',
  replyTo: 'Reply to',
  timeToLive: 'Time to live',
};

/** "14 days", "2 h 30 min", "45 s". */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s % 86400 === 0) return s === 86400 ? '1 day' : `${s / 86400} days`;
  if (s >= 3600 && s % 60 === 0) {
    const h = Math.floor(s / 3600);
    const m = (s % 3600) / 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  if (s >= 60 && s % 60 === 0) return `${s / 60} min`;
  return `${s} s`;
}

/** A property value as shown: strings quoted, the rest as written. */
function showValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return `[${value.byteLength} bytes]`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

const clip = (s: string): string => (s.length > 60 ? `${s.slice(0, 59)}…` : s);

/** Counts what each field holds, to summarize it. */
class Tally {
  count = 0;
  readonly types = new Map<string, number>();
  readonly distinct = new Map<string, number>();
  overflow = false;
  // The range of numbers, shown as written (a double would round a large one).
  min = { n: Infinity, text: '' };
  max = { n: -Infinity, text: '' };
  numeric = true;

  add(shown: string, type: string, num?: number): void {
    this.count += 1;
    this.types.set(type, (this.types.get(type) ?? 0) + 1);
    if (this.distinct.has(shown)) this.distinct.set(shown, (this.distinct.get(shown) ?? 0) + 1);
    else if (this.distinct.size < MAX_DISTINCT) this.distinct.set(shown, 1);
    else this.overflow = true;
    if (num !== undefined && Number.isFinite(num)) {
      if (num < this.min.n) this.min = { n: num, text: shown };
      if (num > this.max.n) this.max = { n: num, text: shown };
    } else {
      this.numeric = false;
    }
  }

  /** The most common type, and whether there are several. */
  type(): { main: string; mixed: boolean } {
    let main = '';
    let n = -1;
    for (const [t, c] of this.types) if (c > n) [main, n] = [t, c];
    return { main, mixed: this.types.size > 1 };
  }

  summary(): { values: string; same: boolean; unique: boolean } {
    if (this.count === 0) return { values: 'In none of them', same: false, unique: false };
    const d = this.distinct.size;
    if (d === 1 && !this.overflow) return { values: clip([...this.distinct.keys()][0]), same: true, unique: false };
    const many = this.overflow ? `${MAX_DISTINCT}+` : String(d);
    // An id: every message its own value, over enough messages to tell.
    if (!this.overflow && d === this.count && d >= 5) {
      return { values: `${d} different values`, same: false, unique: true };
    }
    if (!this.overflow && d <= 3) {
      const top = [...this.distinct].sort((a, b) => b[1] - a[1]).map(([v, c]) => `${clip(v)} (${c})`);
      return { values: `${d} values: ${top.join(', ')}`, same: false, unique: false };
    }
    const range = this.numeric && this.min.n <= this.max.n ? `, ${this.min.text} to ${this.max.text}` : '';
    return { values: `${many} values${range}`, same: false, unique: false };
  }
}

/** The body as text, when it is text. */
function bodyText(body: unknown): string | null {
  return typeof body === 'string' ? body : null;
}

/**
 * The fields of the selected messages: the JSON fields of their bodies, their
 * application properties, and the system fields the broker lets a send set.
 */
export function findFields(rows: readonly MessageDto[], sendFields: readonly SendField[], fromDeadLetter: boolean): FoundFields {
  const total = rows.length;

  // Body fields, among the bodies that are JSON objects.
  const bodyTallies = new Map<string, { path: string[]; tally: Tally }>();
  let jsonBodies = 0;
  for (const row of rows) {
    const text = bodyText(row.body);
    const root = text !== null ? parseJsonText(text) : null;
    if (!root || root.kind !== 'object' || text === null) continue;
    jsonBodies += 1;
    const seen = new Set<string>();
    for (const f of jsonFields(root, text)) {
      const id = JSON.stringify(f.path);
      if (seen.has(id)) continue;
      seen.add(id);
      let entry = bodyTallies.get(id);
      if (!entry) {
        if (bodyTallies.size >= MAX_FIELDS) continue;
        entry = { path: f.path, tally: new Tally() };
        bodyTallies.set(id, entry);
      }
      entry.tally.add(clip(f.raw), f.kind, f.kind === 'number' ? Number(f.raw) : undefined);
    }
  }
  const body: FoundField[] = [...bodyTallies.values()].map(({ path, tally }) => {
    const { main, mixed } = tally.type();
    const s = tally.summary();
    return {
      group: 'body',
      id: `body:${JSON.stringify(path)}`,
      label: formatJsonPath(path),
      name: '',
      path,
      count: tally.count,
      of: jsonBodies,
      type: mixed ? 'mixed' : main,
      defaultType: mixed || main === 'array' || main === 'null' ? 'string' : (main as ValueType),
      ...s,
      canSet: main !== 'array' || mixed,
    };
  });

  // Application properties (not the dead-letter markers, which a copy never keeps).
  const appTallies = new Map<string, Tally>();
  for (const row of rows) {
    for (const [name, value] of Object.entries(row.properties ?? {})) {
      if (fromDeadLetter && DEAD_LETTER_PROPERTIES.includes(name)) continue;
      let tally = appTallies.get(name);
      if (!tally) {
        if (appTallies.size >= MAX_FIELDS) continue;
        tally = new Tally();
        appTallies.set(name, tally);
      }
      const type = row.propertyTypes?.[name] ?? inferPropertyType(value) ?? 'string';
      tally.add(showValue(value), type, typeof value === 'number' ? value : undefined);
    }
  }
  const app: FoundField[] = [...appTallies].map(([name, tally]) => {
    const { main, mixed } = tally.type();
    return {
      group: 'app',
      id: `app:${name}`,
      label: name,
      name,
      count: tally.count,
      of: total,
      type: mixed ? 'mixed' : main,
      defaultType: (mixed || main === 'null' ? 'string' : main) as ValueType,
      ...tally.summary(),
      canSet: true,
    };
  });

  // System fields the broker lets a send set, whether the messages have them or not.
  const system: FoundField[] = SYSTEM_FIELDS.filter((f) => sendFields.includes(f as SendField)).map((field) => {
    const tally = new Tally();
    for (const row of rows) {
      const value = field === 'timeToLive' ? row.timeToLiveMs : row[field];
      if (value === undefined || value === '') continue;
      if (field === 'timeToLive') tally.add(formatDuration(value as number), 'seconds', value as number);
      else tally.add(showValue(String(value)), 'text');
    }
    return {
      group: 'system',
      id: `system:${field}`,
      label: SYSTEM_LABELS[field],
      name: field,
      count: tally.count,
      of: total,
      type: field === 'timeToLive' ? 'seconds' : 'text',
      defaultType: field === 'timeToLive' ? 'seconds' : 'text',
      ...tally.summary(),
      canSet: true,
    };
  });

  return { body, app, system, jsonBodies, total };
}

/** The value a field has in the first message that has it, as the user would type it. */
export function currentValue(field: FoundField, rows: readonly MessageDto[]): string {
  for (const row of rows) {
    if (field.group === 'body' && field.path) {
      const text = bodyText(row.body);
      const raw = text !== null ? jsonFieldText(text, field.path) : undefined;
      if (raw === undefined) continue;
      if (raw.startsWith('"')) {
        try {
          return JSON.parse(raw) as string;
        } catch {
          return raw;
        }
      }
      return raw.startsWith('[') || raw.startsWith('{') ? '' : raw;
    }
    if (field.group === 'app') {
      if (!row.properties || !(field.name in row.properties)) continue;
      const v = row.properties[field.name];
      return v instanceof Date ? v.toISOString() : v === null || v === undefined ? '' : typeof v === 'object' ? '' : String(v);
    }
    if (field.group === 'system') {
      if (field.name === 'timeToLive') {
        if (row.timeToLiveMs !== undefined) return String(row.timeToLiveMs / 1000);
        continue;
      }
      const v = row[field.name as Exclude<EditableSystemField, 'timeToLive'>];
      if (v) return v;
    }
  }
  return '';
}

/** What the user chose for one field. */
export interface FieldChoice {
  op: 'keep' | 'set' | 'remove';
  value: string;
  type: ValueType;
  /** Also add it to the messages without it. */
  addMissing: boolean;
}

/** The edit a choice makes, or why its value can't be used. */
export function editOf(field: FoundField, choice: FieldChoice): { edit: MessageEdit | null; error?: string } {
  if (choice.op === 'keep') return { edit: null };
  const base = { scope: field.group, name: field.name, path: field.path, addMissing: choice.addMissing || undefined } as const;
  if (choice.op === 'remove') return { edit: { ...base, op: 'remove', addMissing: undefined } };
  const raw = choice.value;
  if (field.group === 'body') {
    const literal = jsonLiteral(raw, choice.type);
    return literal.error ? { edit: null, error: literal.error } : { edit: { ...base, op: 'set', value: literal.text } };
  }
  if (field.group === 'app') {
    const type = choice.type as PropertyType;
    try {
      coercePropertyValue(field.name, raw, type);
    } catch (e) {
      return { edit: null, error: (e as Error).message.replace(/^Property "[^"]*" must be/, 'Must be') };
    }
    return { edit: { ...base, op: 'set', value: raw, type } };
  }
  if (field.name === 'timeToLive') {
    const s = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(s) || s <= 0) return { edit: null, error: 'A number of seconds above 0' };
    return { edit: { ...base, op: 'set', value: String(Math.round(s * 1000)) } };
  }
  if (raw === '') return { edit: null, error: 'Empty: use Remove to take it away' };
  return { edit: { ...base, op: 'set', value: raw } };
}

/** A body value typed by the user, as JSON text. */
export function jsonLiteral(raw: string, type: ValueType): { text: string; error?: string } {
  switch (type) {
    case 'number': {
      const t = raw.trim();
      // A number variable, filled for each copy.
      if (/^\{\{\$(?:n|randomInt)\}\}$/.test(t)) return { text: t };
      return /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(t) ? { text: t } : { text: '', error: 'Not a JSON number' };
    }
    case 'boolean': {
      const t = raw.trim();
      return t === 'true' || t === 'false' ? { text: t } : { text: '', error: 'true or false' };
    }
    case 'null':
      return { text: 'null' };
    default:
      return { text: JSON.stringify(raw) };
  }
}

/** A new application property, added to every copy. */
export function newPropertyEdit(name: string, value: string, type: PropertyType, existing: readonly FoundField[]): { edit: MessageEdit | null; error?: string } {
  const n = name.trim();
  if (n === '') return { edit: null, error: 'Name it' };
  if (existing.some((f) => f.name === n)) return { edit: null, error: 'Already listed: use Set' };
  if (DEAD_LETTER_PROPERTIES.includes(n)) return { edit: null, error: 'Set by the broker' };
  try {
    coercePropertyValue(n, value, type);
  } catch (e) {
    return { edit: null, error: (e as Error).message.replace(/^Property "[^"]*" must be/, 'Must be') };
  }
  return { edit: { scope: 'app', name: n, op: 'set', value, type, addMissing: true } };
}

/** One change a copy shows in the preview: undefined before = it didn't have it; after = removed. */
export interface PreviewChange {
  label: string;
  before?: string;
  after?: string;
}

/** What the edits do to one message, as the preview shows it; `n` is its number among the copies ({{$n}}). */
export function previewOf(
  row: MessageDto,
  fromDeadLetter: boolean,
  edits: readonly MessageEdit[],
  n = 1,
): { changes: PreviewChange[]; unchanged: number; notJson: boolean; error?: string } {
  const before = editableOf(row, fromDeadLetter);
  let after: EditableMessage;
  try {
    after = applyEdits(before, edits, { n });
  } catch (e) {
    return { changes: [], unchanged: 0, notJson: false, error: (e as Error).message };
  }
  const bodyBefore = typeof before.body === 'string' ? before.body : null;
  const bodyAfter = typeof after.body === 'string' ? after.body : null;
  const root = bodyBefore !== null ? parseJsonText(bodyBefore) : null;
  const notJson = edits.some((e) => e.scope === 'body') && (!root || root.kind !== 'object');

  const changes: PreviewChange[] = [];
  const seen = new Set<string>();
  for (const e of edits) {
    const id = e.scope === 'body' ? `body:${JSON.stringify(e.path)}` : `${e.scope}:${e.name}`;
    if (seen.has(id)) continue;
    seen.add(id);
    let label: string;
    let b: string | undefined;
    let a: string | undefined;
    if (e.scope === 'body') {
      if (notJson || !e.path) continue;
      label = formatJsonPath(e.path);
      b = bodyBefore !== null ? jsonFieldText(bodyBefore, e.path) : undefined;
      a = bodyAfter !== null ? jsonFieldText(bodyAfter, e.path) : undefined;
    } else if (e.scope === 'app') {
      label = e.name;
      b = e.name in before.properties ? showValue(before.properties[e.name]) : undefined;
      a = e.name in after.properties ? showValue(after.properties[e.name]) : undefined;
    } else {
      const f = e.name as EditableSystemField;
      label = SYSTEM_LABELS[f];
      const show = (v: unknown): string | undefined =>
        v === undefined || v === '' ? undefined : f === 'timeToLive' ? formatDuration(v as number) : showValue(String(v));
      b = show(before[f]);
      a = show(after[f]);
    }
    if (b === undefined && a === undefined) continue;
    changes.push({ label, before: b, after: a });
  }
  const props = Object.keys(before.properties).length;
  const edited = changes.length;
  return { changes, unchanged: Math.max(0, props - edited), notJson };
}
