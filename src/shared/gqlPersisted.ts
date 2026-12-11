// Persisted queries and trusted documents (feature graphql, design canvas « Ridestack — Module
// GraphQL », decision 13A, lot ③). Pure. APQ (Apollo's automatic persisted queries): the hash
// first, the text with it when the server answers PersistedQueryNotFound. Trusted documents: a
// manifest (Apollo's persisted query manifest, Relay's persisted_queries.json, Hasura's allow list
// as exported metadata) loaded from a workspace or a file; one of its operations is sent by its id,
// and on a connection that takes only them, free text is refused before it goes. The hashes are
// SHA-256, computed by main (node:crypto) and handed in.
import type { GraphqlTrustedFormat, GraphqlTrustedOperation, GraphqlTrustedSend } from './types';

/** APQ's extension for a hash. */
export function apqExtension(sha256Hash: string): { persistedQuery: { version: 1; sha256Hash: string } } {
  return { persistedQuery: { version: 1, sha256Hash } };
}

function codesAndMessages(body: unknown): { codes: string[]; messages: string[] } {
  const errors = (body as { errors?: unknown } | null)?.errors;
  if (!Array.isArray(errors)) return { codes: [], messages: [] };
  const codes: string[] = [];
  const messages: string[] = [];
  for (const e of errors) {
    if (!e || typeof e !== 'object') continue;
    const m = (e as { message?: unknown }).message;
    if (typeof m === 'string') messages.push(m);
    const c = (e as { extensions?: { code?: unknown } }).extensions?.code;
    if (typeof c === 'string') codes.push(c);
  }
  return { codes, messages };
}

/** The server doesn't know the hash yet: send it again with the text. */
export function persistedNotFound(body: unknown): boolean {
  const { codes, messages } = codesAndMessages(body);
  return codes.includes('PERSISTED_QUERY_NOT_FOUND') || messages.some((m) => /^PersistedQueryNotFound$/i.test(m.trim()) || /persisted query not found/i.test(m));
}

/** The server doesn't do APQ at all: send text from now on. */
export function persistedNotSupported(body: unknown): boolean {
  const { codes, messages } = codesAndMessages(body);
  return codes.includes('PERSISTED_QUERY_NOT_SUPPORTED') || messages.some((m) => /^PersistedQueryNotSupported$/i.test(m.trim()) || /persisted quer(y|ies) (are )?not supported/i.test(m));
}

/** The server takes only persisted operations (a trusted documents API seen from outside). */
export function persistedOnly(body: unknown): boolean {
  const { codes, messages } = codesAndMessages(body);
  return codes.some((c) => /PERSISTED_QUERY_(REQUIRED|ONLY)|OPERATION_NOT_ALLOWED|PERSISTED_OPERATION_NOT_FOUND/.test(c)) || messages.some((m) => /only persisted|persisted (queries|operations|documents) (are )?required|not in the allow ?list|trusted document/i.test(m));
}

// ─── Manifests ──────────────────────────────────────────────────────────────────────────────

export interface TrustedManifest {
  format: GraphqlTrustedFormat;
  operations: GraphqlTrustedOperation[];
}

const MAX_OPERATIONS = 20_000;

function kindOf(body: string): GraphqlTrustedOperation['kind'] {
  const m = /^\s*(?:#[^\n]*\n\s*)*(query|mutation|subscription)\b/.exec(body);
  return m ? (m[1] as GraphqlTrustedOperation['kind']) : body.trim().startsWith('{') ? 'query' : undefined;
}

function nameOf(body: string): string | undefined {
  return /^\s*(?:#[^\n]*\n\s*)*(?:query|mutation|subscription)\s+([_A-Za-z][_0-9A-Za-z]*)/.exec(body)?.[1];
}

function entry(id: string, body: string, name?: string, kind?: string): GraphqlTrustedOperation {
  const k = kind === 'query' || kind === 'mutation' || kind === 'subscription' ? kind : kindOf(body);
  const n = name ?? nameOf(body);
  return { id, body, ...(n ? { name: n } : {}), ...(k ? { kind: k } : {}) };
}

/**
 * A manifest's operations, whatever its format:
 * - Apollo: { format: "apollo-persisted-query-manifest", version: 1, operations: [{ id, name, type, body }] };
 * - Relay: { "<id>": "<text>", … } (persisted_queries.json);
 * - Hasura: its metadata's query_collections ([{ name, definition: { queries: [{ name, query }] } }],
 *   alone or under "query_collections"), sent as text: the allow list compares the text.
 */
export function readManifest(text: string): TrustedManifest | { error: string } {
  let v: unknown;
  try {
    // A byte order mark (U+FEFF) ahead of the JSON goes.
    v = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (err) {
    return { error: `This file isn’t JSON: ${(err as Error).message}` };
  }
  const ops: GraphqlTrustedOperation[] = [];
  const push = (o: GraphqlTrustedOperation): void => {
    if (ops.length < MAX_OPERATIONS && o.body.trim()) ops.push(o);
  };
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.operations)) {
      for (const x of o.operations) {
        if (!x || typeof x !== 'object') continue;
        const r = x as Record<string, unknown>;
        if (typeof r.id === 'string' && typeof r.body === 'string') push(entry(r.id, r.body, typeof r.name === 'string' ? r.name : undefined, typeof r.type === 'string' ? r.type : undefined));
      }
      return ops.length ? { format: 'apollo', operations: ops } : { error: 'This manifest lists no operation.' };
    }
    if (Array.isArray(o.query_collections)) return readHasura(o.query_collections);
    const values = Object.entries(o);
    if (values.length && values.every(([, x]) => typeof x === 'string')) {
      for (const [id, body] of values) push(entry(id, body as string));
      return { format: 'relay', operations: ops };
    }
  }
  if (Array.isArray(v)) return readHasura(v);
  return { error: 'Ridestack reads Apollo’s persisted query manifest, Relay’s persisted_queries.json and Hasura’s allow list (query_collections).' };
}

function readHasura(collections: unknown[]): TrustedManifest | { error: string } {
  const ops: GraphqlTrustedOperation[] = [];
  for (const c of collections) {
    const queries = (c as { definition?: { queries?: unknown } } | null)?.definition?.queries;
    if (!Array.isArray(queries)) continue;
    for (const q of queries) {
      const r = q as { name?: unknown; query?: unknown } | null;
      if (typeof r?.query === 'string' && ops.length < MAX_OPERATIONS) ops.push(entry(typeof r.name === 'string' ? r.name : `#${ops.length + 1}`, r.query, nameOf(r.query) ?? (typeof r.name === 'string' ? r.name : undefined)));
    }
  }
  return ops.length ? { format: 'hasura', operations: ops } : { error: 'This allow list holds no query.' };
}

/** How a format's operations go out by default: Apollo by its hash (APQ's extension), Relay by id, Hasura as text. */
export function defaultSend(format: GraphqlTrustedFormat): GraphqlTrustedSend {
  return format === 'apollo' ? 'hash' : format === 'relay' ? 'id' : 'text';
}

/** Whitespace and comments aside: the text a document is compared by when its hash differs. */
export function squeeze(text: string): string {
  return text
    .replace(/#[^\n\r]*/g, ' ')
    .replace(/[\s,]+/g, ' ')
    .replace(/\s*([{}():=!@$[\]|&])\s*/g, '$1')
    .trim();
}

/**
 * The manifest's operation this text is: the same text (by its hash, or whitespace and comments
 * aside), else, when the text names an operation the manifest has once, that one only if its text
 * matches. Never a guess by name alone: the server would run another text than the one shown.
 */
export function findTrusted(manifest: TrustedManifest, text: string, sha256: string, normalize: (t: string) => string | null = squeeze): GraphqlTrustedOperation | null {
  const byHash = manifest.operations.find((o) => o.id === sha256);
  if (byHash) return byHash;
  const mine = normalize(text);
  if (mine === null) return null;
  return manifest.operations.find((o) => o.body === text || normalize(o.body) === mine) ?? null;
}

/** The request's JSON for a trusted operation. */
export function trustedBody(op: GraphqlTrustedOperation, send: GraphqlTrustedSend, variables: unknown, operationName: string | undefined): Record<string, unknown> {
  const common = { ...(variables ? { variables } : {}), ...(operationName ? { operationName } : {}) };
  if (send === 'hash') return { ...common, extensions: apqExtension(op.id) };
  if (send === 'id') return { ...common, id: op.id };
  if (send === 'documentId') return { ...common, documentId: op.id };
  return { ...common, query: op.body };
}

export const SEND_LABEL: Record<GraphqlTrustedSend, string> = {
  hash: 'By its hash (extensions.persistedQuery, Apollo)',
  id: 'By its id ("id", Relay, Hot Chocolate)',
  documentId: 'By its id ("documentId", GraphQL over HTTP)',
  text: 'As its text (Hasura’s allow list compares the text)',
};

export const FORMAT_LABEL: Record<GraphqlTrustedFormat, string> = {
  apollo: 'Apollo persisted query manifest',
  relay: 'Relay persisted_queries.json',
  hasura: 'Hasura allow list',
};
