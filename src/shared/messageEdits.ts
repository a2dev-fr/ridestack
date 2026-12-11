// The changes a resend or a resubmit makes to every copy (MessageEdit), applied
// the same way in the window (copies, preview) and in main (resubmit). Keep
// free of Node/Electron imports.
import type { EditableSystemField, MessageEdit, PropertyType } from './types';
import { coercePropertyValue } from './properties';
import { parseJsonText, removeJsonField, setJsonField } from './jsonText';
import { fillVariables, maskVariables, variablesIn } from './messageVariables';

/** What a resend can change on a copy. */
export interface EditableMessage {
  /** Text, changed in place when it is a JSON object; bytes stay as they are. */
  body: string | Uint8Array;
  properties: Record<string, unknown>;
  /** AMQP type of the properties that have one; the others are typed from their value. */
  propertyTypes: Record<string, PropertyType>;
  subject?: string;
  contentType?: string;
  correlationId?: string;
  sessionId?: string;
  partitionKey?: string;
  to?: string;
  replyTo?: string;
  /** Milliseconds. */
  timeToLive?: number;
}

export const SYSTEM_FIELDS: readonly EditableSystemField[] = [
  'subject',
  'contentType',
  'correlationId',
  'sessionId',
  'partitionKey',
  'to',
  'replyTo',
  'timeToLive',
];

const PROPERTY_TYPES: readonly PropertyType[] = ['string', 'int', 'long', 'double', 'boolean', 'datetime', 'null'];

/** Set by the broker when a message is dead-lettered: never part of a copy. */
export const DEAD_LETTER_PROPERTIES = ['DeadLetterReason', 'DeadLetterErrorDescription'];

/**
 * The edits of a request, checked: anything malformed throws. Main reads what
 * the window sends through this.
 */
export function checkEdits(edits: unknown): MessageEdit[] {
  if (edits === undefined) return [];
  if (!Array.isArray(edits) || edits.length > 500) throw new Error('Invalid changes.');
  return edits.map((raw): MessageEdit => {
    const e = (raw ?? {}) as Partial<Record<keyof MessageEdit, unknown>>;
    const bad = (): never => {
      throw new Error('Invalid change.');
    };
    const scope = e.scope === 'body' || e.scope === 'app' || e.scope === 'system' ? e.scope : bad();
    const op = e.op === 'set' || e.op === 'remove' ? e.op : bad();
    const name = typeof e.name === 'string' && e.name.length <= 1024 ? e.name : bad();
    const value = e.value === undefined || (typeof e.value === 'string' && e.value.length <= 1_000_000) ? e.value : bad();
    const addMissing = e.addMissing === undefined || typeof e.addMissing === 'boolean' ? e.addMissing : bad();
    const type = e.type === undefined || PROPERTY_TYPES.includes(e.type as PropertyType) ? (e.type as PropertyType | undefined) : bad();
    let path: string[] | undefined;
    if (scope === 'body') {
      const p = e.path;
      path =
        Array.isArray(p) && p.length > 0 && p.length <= 64 && p.every((k) => typeof k === 'string' && k.length <= 1024)
          ? (p as string[]).slice()
          : bad();
      // A variable ({{$uuid}}…) stands for a value: checked as one, filled in for each copy.
      if (op === 'set' && !(typeof value === 'string' && parseJsonText(maskVariables(value)))) {
        throw new Error(`The new value of ${path.join('.')} isn’t a JSON value.`);
      }
    }
    if (scope === 'app' && name === '') bad();
    if (scope === 'system' && !SYSTEM_FIELDS.includes(name as EditableSystemField)) bad();
    return { scope, name, path, op, value, type, addMissing };
  });
}

/** A system field's new value; throws when it can't be one. */
function systemValue(field: EditableSystemField, value: string): string | number {
  if (field !== 'timeToLive') return value;
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) throw new Error('Time to live must be a positive number.');
  return ms;
}

/** Whether an edit's new value holds variables ({{$uuid}} {{$now}} {{$n}} {{$randomInt}}), filled per copy. */
export function editUsesVariables(e: Pick<MessageEdit, 'op' | 'value'>): boolean {
  return e.op === 'set' && typeof e.value === 'string' && variablesIn(e.value).length > 0;
}

/** The edits with their variables filled for one copy: `n` its number (1, 2…), a new UUID and number each time. */
export function fillEditVariables(edits: readonly MessageEdit[], copy: { n: number; now?: Date }): MessageEdit[] {
  const now = copy.now ?? new Date();
  return edits.map((e) =>
    editUsesVariables(e)
      ? {
          ...e,
          value: fillVariables(e.value ?? '', {
            n: copy.n,
            now,
            uuid: () => globalThis.crypto.randomUUID(),
            randomInt: () => Math.floor(Math.random() * 1001),
          }),
        }
      : e,
  );
}

/**
 * The message with `edits` made, in order (the input isn't changed). A set
 * leaves alone a message that lacks the field unless `addMissing`; a body
 * that isn't a JSON object keeps its body. Throws when a value doesn't fit
 * its type. Variables in the new values are filled for this copy (`copy.n`:
 * its number, 1 when not given): only what the user typed, never the message's own text.
 */
export function applyEdits<T extends EditableMessage>(message: T, edits: readonly MessageEdit[], copy?: { n: number }): T {
  const m: T = { ...message, properties: { ...message.properties }, propertyTypes: { ...message.propertyTypes } };
  for (const e of fillEditVariables(edits, { n: copy?.n ?? 1 })) {
    if (e.scope === 'body') {
      if (typeof m.body !== 'string' || !e.path) continue;
      const next = e.op === 'set' ? setJsonField(m.body, e.path, e.value ?? 'null', !!e.addMissing) : removeJsonField(m.body, e.path);
      if (next !== null) m.body = next;
    } else if (e.scope === 'app') {
      const has = Object.prototype.hasOwnProperty.call(m.properties, e.name);
      if (e.op === 'remove') {
        delete m.properties[e.name];
        delete m.propertyTypes[e.name];
      } else if (has || e.addMissing) {
        const type = e.type ?? 'string';
        m.properties[e.name] = coercePropertyValue(e.name, e.value ?? '', type);
        m.propertyTypes[e.name] = type;
      }
    } else {
      const field = e.name as EditableSystemField;
      const has = m[field] !== undefined && m[field] !== '';
      if (e.op === 'remove') {
        delete m[field];
      } else if (has || e.addMissing) {
        (m as EditableMessage)[field] = systemValue(field, e.value ?? '') as never;
      }
    }
  }
  return m;
}
