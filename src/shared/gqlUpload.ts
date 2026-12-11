// File uploads (feature graphql, design canvas « Ridestack — Module GraphQL », lot ③): GraphQL's
// multipart request specification (jaydenseric's, which Apollo, Hot Chocolate, graphql-yoga and
// most servers read). Pure: the variables that take a file (a scalar named Upload, or File), the
// operations with null where each file goes, the map, and the body's bytes. The files themselves
// are read in main from a path picked in main's own dialog: the window never holds them.
import { Kind, isScalarType, type DocumentNode, type GraphQLSchema, type TypeNode } from 'graphql';

/** The scalars that take a file. */
const UPLOAD_SCALARS = new Set(['Upload', 'File']);

/** A variable (or an item of a list variable) that takes a file. */
export interface UploadSlot {
  /** "file", or "files" for a list. */
  variable: string;
  list: boolean;
  required: boolean;
  typeText: string;
}

function named(t: TypeNode): { name: string; list: boolean; required: boolean } {
  let list = false;
  let required = t.kind === Kind.NON_NULL_TYPE;
  let n: TypeNode = t;
  while (n.kind !== Kind.NAMED_TYPE) {
    if (n.kind === Kind.LIST_TYPE) list = true;
    n = n.type;
  }
  if (list) required = required || t.kind === Kind.NON_NULL_TYPE;
  return { name: n.name.value, list, required };
}

function typeText(t: TypeNode): string {
  return t.kind === Kind.NAMED_TYPE ? t.name.value : t.kind === Kind.LIST_TYPE ? `[${typeText(t.type)}]` : `${typeText(t.type)}!`;
}

/** The operation's variables that take a file, from their declared type (the schema says it's a scalar). */
export function uploadSlots(schema: GraphQLSchema | null, doc: DocumentNode, operationName?: string): UploadSlot[] {
  const op = doc.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION && (operationName ? d.name?.value === operationName : true));
  if (!op || op.kind !== Kind.OPERATION_DEFINITION) return [];
  const out: UploadSlot[] = [];
  for (const v of op.variableDefinitions ?? []) {
    const n = named(v.type);
    const t = schema?.getType(n.name);
    // Without a schema the name decides; with one, it must be a scalar.
    if (!UPLOAD_SCALARS.has(n.name) || (t && !isScalarType(t))) continue;
    out.push({ variable: v.variable.name.value, list: n.list, required: n.required, typeText: typeText(v.type) });
  }
  return out;
}

/** A file attached to a run: where it goes ("variables.file", "variables.files.1"), and its name. */
export interface UploadTarget {
  path: string;
  name: string;
  type?: string;
}

/** The path of a file in the operations: a slot's variable, an index for a list. */
export function uploadPath(slot: UploadSlot, index = 0): string {
  return slot.list ? `variables.${slot.variable}.${index}` : `variables.${slot.variable}`;
}

/** Whether a path is one this request can take: variables. then names and indexes. */
export function isUploadPath(path: string): boolean {
  return /^variables(\.[A-Za-z_][A-Za-z0-9_]*)(\.(\d{1,4}|[A-Za-z_][A-Za-z0-9_]*))*$/.test(path) && path.length < 300;
}

function setAt(root: Record<string, unknown>, steps: readonly string[], value: unknown): void {
  let o: Record<string, unknown> | unknown[] = root;
  steps.forEach((step, i) => {
    const last = i === steps.length - 1;
    const nextIsIndex = !last && /^\d+$/.test(steps[i + 1]);
    if (Array.isArray(o)) {
      const k = Number(step);
      if (last) o[k] = value;
      else {
        if (o[k] === null || typeof o[k] !== 'object') o[k] = nextIsIndex ? [] : {};
        o = o[k] as Record<string, unknown> | unknown[];
      }
    } else {
      if (last) o[step] = value;
      else {
        if (o[step] === null || typeof o[step] !== 'object') o[step] = nextIsIndex ? [] : {};
        o = o[step] as Record<string, unknown> | unknown[];
      }
    }
  });
}

/** The operations (with null where each file goes) and the map ({ "0": ["variables.file"] }). */
export function uploadOperations(operation: { query: string; variables?: Record<string, unknown>; operationName?: string; extensions?: Record<string, unknown> }, files: readonly UploadTarget[]): { operations: string; map: string } {
  const copy: Record<string, unknown> = { ...operation, variables: JSON.parse(JSON.stringify(operation.variables ?? {})) as Record<string, unknown> };
  const map: Record<string, string[]> = {};
  files.forEach((f, i) => {
    if (!isUploadPath(f.path)) throw new Error(`“${f.path}” isn’t a place for a file.`);
    setAt(copy, f.path.split('.'), null);
    map[String(i)] = [f.path];
  });
  return { operations: JSON.stringify(copy), map: JSON.stringify(map) };
}

/** A part of multipart/form-data: a field, or a file with its bytes. */
export type FormPart = { name: string; value: string } | { name: string; filename: string; type: string; bytes: Uint8Array };

const quoteName = (s: string): string => s.replace(/["\r\n\\]/g, (c) => (c === '"' ? '%22' : c === '\\' ? '\\\\' : ''));

/** The body's bytes: operations, map, then the files, in the spec's order. */
export function multipartBody(boundary: string, parts: readonly FormPart[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  for (const p of parts) {
    const head =
      'value' in p
        ? `--${boundary}\r\nContent-Disposition: form-data; name="${quoteName(p.name)}"\r\n\r\n`
        : `--${boundary}\r\nContent-Disposition: form-data; name="${quoteName(p.name)}"; filename="${quoteName(p.filename)}"\r\nContent-Type: ${p.type || 'application/octet-stream'}\r\n\r\n`;
    chunks.push(enc.encode(head));
    chunks.push('value' in p ? enc.encode(p.value) : p.bytes);
    chunks.push(enc.encode('\r\n'));
  }
  chunks.push(enc.encode(`--${boundary}--\r\n`));
  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** The headers a multipart request adds: CSRF preflight for Apollo and Hot Chocolate. */
export const UPLOAD_HEADERS: Record<string, string> = { 'apollo-require-preflight': 'true', 'graphql-preflight': '1' };

/** A file's type from its name, for the part's Content-Type. */
export function mimeOf(name: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  const types: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    pdf: 'application/pdf',
    txt: 'text/plain',
    csv: 'text/csv',
    json: 'application/json',
    xml: 'application/xml',
    zip: 'application/zip',
    md: 'text/markdown',
    html: 'text/html',
  };
  return types[ext] ?? 'application/octet-stream';
}
