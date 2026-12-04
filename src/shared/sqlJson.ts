import type { JsonNode, JsonPathStep } from './jsonText';
export type JsonSqlFunction = 'JSON_VALUE' | 'JSON_QUERY';

export const JSON_SAMPLE_LIMIT = 8;

export interface JsonSample {
  label: string;
  text: string;
}

export function looksLikeJsonDocument(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const first = value.trimStart()[0];
  return first === '{' || first === '[';
}

/** SQL Server uses a dot and a quoted key for punctuation, spaces and numeric keys. */
export function sqlJsonPath(steps: readonly JsonPathStep[]): string {
  return '$' + steps.map((step) => {
    if (typeof step === 'number') return `[${step}]`;
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(step) ? `.${step}` : `.${JSON.stringify(step)}`;
  }).join('');
}

export function jsonSqlFunction(node: JsonNode): JsonSqlFunction {
  return node.kind === 'object' || node.kind === 'array' ? 'JSON_QUERY' : 'JSON_VALUE';
}

export type JsonPreview =
  | { kind: 'scalar' | 'fragment'; value: string }
  | { kind: 'null'; reason: string };

/** An extraction in SQL Server's default lax mode, without rounding numeric values. */
export function previewJsonSql(text: string, node: JsonNode | undefined, fn: JsonSqlFunction): JsonPreview {
  if (!node) return { kind: 'null', reason: 'Path missing in this document' };
  if (node.kind === 'null') return { kind: 'null', reason: 'JSON null' };
  const expected = jsonSqlFunction(node);
  if (fn !== expected) return { kind: 'null', reason: `Use ${expected} for this ${node.kind}` };
  const raw = text.slice(node.start, node.end);
  if (fn === 'JSON_QUERY') return { kind: 'fragment', value: raw };
  const value = node.kind === 'string' ? JSON.parse(raw) as string : raw;
  return value.length > 4000
    ? { kind: 'null', reason: 'Scalar exceeds the 4,000-character limit' }
    : { kind: 'scalar', value };
}

/** `expression` and `table` come from quoted SQL identifiers, never from the document. */
export function buildJsonSql(fn: JsonSqlFunction, expression: string, steps: readonly JsonPathStep[], table?: string): string {
  const path = `N'${sqlJsonPath(steps).replace(/'/g, "''")}'`;
  if (!table) return `${fn}(${expression}, ${path})`;
  const alias = fn === 'JSON_VALUE' ? 'json_value' : 'json_fragment';
  return `SELECT TOP (100)\n    ${fn}(\n        CASE WHEN ISJSON(${expression}) = 1 THEN ${expression} END,\n        ${path}\n    ) AS [${alias}]\nFROM ${table};`;
}
