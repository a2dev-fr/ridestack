// Storage Explorer's table queries in words (decision 7A): conditions picked as chips become the
// OData $filter Azure Tables runs, the filter written by hand turns back into chips when it is
// simple, and a query is rated by how much of the table it reads. Pure: tests/tableQuery.test.mjs.
import type { StorageEdmType, StorageTableEntity } from './types';

export type QueryOp = 'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le' | 'startsWith';

export interface QueryCondition {
  field: string;
  op: QueryOp;
  value: string;
  type: StorageEdmType;
}

/** The operator in words, as the sentence reads it. */
export function opWords(op: QueryOp, type: StorageEdmType): string {
  const dated = type === 'DateTime';
  switch (op) {
    case 'eq':
      return 'is';
    case 'ne':
      return 'is not';
    case 'gt':
      return dated ? 'is after' : 'is more than';
    case 'ge':
      return dated ? 'is on or after' : 'is at least';
    case 'lt':
      return dated ? 'is before' : 'is less than';
    case 'le':
      return dated ? 'is on or before' : 'is at most';
    case 'startsWith':
      return 'starts with';
  }
}

/** The operators that make sense for a type, the usual one first. */
export function opsFor(type: StorageEdmType): QueryOp[] {
  if (type === 'String') return ['eq', 'ne', 'startsWith', 'gt', 'lt'];
  if (type === 'Boolean' || type === 'Guid' || type === 'Binary') return ['eq', 'ne'];
  return ['eq', 'ne', 'gt', 'ge', 'lt', 'le'];
}

/** A value as an OData literal of its type (Int64 with its L, dates as datetime'…'). */
export function odataLiteral(type: StorageEdmType, value: string): string {
  const v = value.trim();
  switch (type) {
    case 'String':
      return `'${value.replace(/'/g, "''")}'`;
    case 'Int64':
      return `${v}L`;
    case 'DateTime':
      return `datetime'${new Date(v).toISOString()}'`;
    case 'Guid':
      return `guid'${v}'`;
    case 'Boolean':
      return v.toLowerCase() === 'true' ? 'true' : 'false';
    case 'Binary':
      return `X'${v}'`;
    default:
      return v;
  }
}

/** Why a value doesn't fit its type, or null. */
export function valueProblem(type: StorageEdmType, value: string): string | null {
  const v = value.trim();
  if (type === 'String') return null;
  if (!v) return 'A value is needed.';
  if (type === 'Int32' && !/^-?\d{1,10}$/.test(v)) return 'A whole number.';
  if (type === 'Int64' && !/^-?\d{1,19}$/.test(v)) return 'A whole number.';
  if (type === 'Double' && !Number.isFinite(Number(v))) return 'A number.';
  if (type === 'Boolean' && !/^(true|false)$/i.test(v)) return 'true or false.';
  if (type === 'DateTime' && Number.isNaN(Date.parse(v))) return 'A date.';
  if (type === 'Guid' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) return 'A GUID.';
  return null;
}

function nextString(value: string): string {
  if (!value) return '￿';
  return value.slice(0, -1) + String.fromCharCode(value.charCodeAt(value.length - 1) + 1);
}

/** One condition as OData; "starts with" is a range on the text (Azure Tables has no startswith). */
export function conditionOData(c: QueryCondition): string {
  if (c.op === 'startsWith') {
    return `(${c.field} ge ${odataLiteral('String', c.value)} and ${c.field} lt ${odataLiteral('String', nextString(c.value))})`;
  }
  return `${c.field} ${c.op} ${odataLiteral(c.type, c.value)}`;
}

/** The conditions as one $filter (empty: every entity). */
export function toOData(conds: readonly QueryCondition[]): string {
  return conds.map(conditionOData).join(' and ');
}

/**
 * How much of the table a query reads: 3, one entity (PartitionKey and RowKey equal); 2, one
 * partition (PartitionKey equal); 1, the whole table.
 */
export function querySpeed(conds: readonly QueryCondition[]): 1 | 2 | 3 {
  const eq = (field: string): boolean => conds.some((c) => c.field === field && c.op === 'eq');
  if (eq('PartitionKey') && eq('RowKey')) return 3;
  if (eq('PartitionKey')) return 2;
  return 1;
}

const LITERAL = /^(?:'((?:[^']|'')*)'|datetime'([^']*)'|guid'([^']*)'|X'([^']*)'|(-?\d+)L|(true|false)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?))$/;

/**
 * A $filter written by hand, as conditions, when it is a plain "a op value and b op value";
 * null when it holds anything else (or, not, parentheses, functions): it then runs as written.
 */
export function parseOData(text: string): QueryCondition[] | null {
  const t = text.trim();
  if (!t) return [];
  const parts = t.split(/\s+and\s+/i);
  const out: QueryCondition[] = [];
  for (const part of parts) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s+(eq|ne|gt|ge|lt|le)\s+(.+)$/i.exec(part.trim());
    if (!m) return null;
    const lit = LITERAL.exec(m[3].trim());
    if (!lit) return null;
    const op = m[2].toLowerCase() as QueryOp;
    let type: StorageEdmType;
    let value: string;
    if (lit[1] !== undefined) [type, value] = ['String', lit[1].replace(/''/g, "'")];
    else if (lit[2] !== undefined) [type, value] = ['DateTime', lit[2]];
    else if (lit[3] !== undefined) [type, value] = ['Guid', lit[3]];
    else if (lit[4] !== undefined) [type, value] = ['Binary', lit[4]];
    else if (lit[5] !== undefined) [type, value] = ['Int64', lit[5]];
    else if (lit[6] !== undefined) [type, value] = ['Boolean', lit[6]];
    else [type, value] = [/[.eE]/.test(lit[7]) ? 'Double' : 'Int32', lit[7]];
    out.push({ field: m[1], op, value, type });
  }
  return out;
}

/** The columns of what was read: the keys, then each property with the type it was seen with first. */
export function columnsOf(entities: readonly StorageTableEntity[]): { name: string; type: StorageEdmType }[] {
  const seen = new Map<string, StorageEdmType>();
  for (const e of entities) for (const [k, v] of Object.entries(e.properties)) if (!seen.has(k)) seen.set(k, v.type);
  return [
    { name: 'PartitionKey', type: 'String' },
    { name: 'RowKey', type: 'String' },
    ...[...seen.entries()].map(([name, type]) => ({ name, type })),
  ];
}

/** A field's text in an entity (keys included). */
export function fieldText(e: StorageTableEntity, field: string): string | undefined {
  if (field === 'PartitionKey') return e.partitionKey;
  if (field === 'RowKey') return e.rowKey;
  return e.properties[field]?.value;
}

/** The values a field takes in what was read, most frequent first, with their count. */
export function valueChips(entities: readonly StorageTableEntity[], field: string, limit = 8): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of entities) {
    const v = fieldText(e, field);
    if (v !== undefined && v.length <= 80) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
    .slice(0, limit);
}

/** The fields worth chips: few distinct values among what was read (a status, a kind), keys first. */
export function chipFields(entities: readonly StorageTableEntity[], max = 3): string[] {
  const cols = columnsOf(entities).filter((c) => c.type === 'String' || c.type === 'Boolean' || c.type === 'Int32');
  const scored = cols
    .map((c) => ({ name: c.name, distinct: new Set(entities.map((e) => fieldText(e, c.name)).filter((v) => v !== undefined)).size }))
    // A key-like field (one value per entity, RowKey) makes no chips.
    .filter((c) => c.name === 'PartitionKey' || (c.name !== 'RowKey' && c.distinct > 1 && c.distinct < entities.length && c.distinct <= Math.max(8, entities.length / 4)));
  return scored.slice(0, max).map((c) => c.name);
}
