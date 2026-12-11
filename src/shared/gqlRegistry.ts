// Schema registries, read and never published (design canvas « Ridestack — Module GraphQL »,
// decision 22A, lot ⑤): a connection links to its API in a registry, ChilliCream Nitro first, then
// Apollo GraphOS and GraphQL Hive, with a key (kept sealed in main) and a stage (Nitro's stage,
// GraphOS's variant, Hive's target). Ridestack reads there the stage's schema (the safest when PROD
// hides its introspection, ahead of a twin's borrowed one), the operations of its published
// clients (the trusted documents an API in persisted operations asks for), its last versions (what
// changed, compared by Ridestack itself with shared/gqlSchemaDiff.ts) and how much production uses
// a type's fields, beside Used by. Publishing stays the CI's work: no request here writes.
//
// Each registry is itself a GraphQL API: this module writes the requests and reads the answers.
// The queries follow each registry's public API as documented; they were tried against the dev
// mock (dev/graphql/registry.mjs), not against real accounts. Pure: no imports.

export type RegistryKind = 'nitro' | 'graphos' | 'hive';

export const REGISTRY_NAMES: Record<RegistryKind, string> = { nitro: 'Nitro', graphos: 'Apollo GraphOS', hive: 'GraphQL Hive' };

/** In the order the canvas gives (22A): Nitro first. */
export const REGISTRY_KINDS: readonly RegistryKind[] = ['nitro', 'graphos', 'hive'];

export const REGISTRY_ENDPOINTS: Record<RegistryKind, string> = {
  nitro: 'https://api.chillicream.com/graphql',
  graphos: 'https://api.apollographql.com/api/graphql',
  hive: 'https://app.graphql-hive.com/graphql',
};

/** What each registry calls its parts, for the window's form. */
export const REGISTRY_WORDS: Record<RegistryKind, { api: string; apiHint: string; stage: string; stageHint: string; key: string }> = {
  nitro: { api: 'API id', apiHint: 'From the API’s page in Nitro (QXBpOj…)', stage: 'Stage', stageHint: 'dev, qa, prod', key: 'API key' },
  graphos: { api: 'Graph id', apiHint: 'The graph’s id in GraphOS Studio', stage: 'Variant', stageHint: 'current, staging, prod', key: 'Graph API key' },
  hive: { api: 'Organization/project', apiHint: 'The slugs, as in the target’s address', stage: 'Target', stageHint: 'development, production', key: 'Access token' },
};

/** A connection's link to its registry, nothing secret (the key is kept apart, sealed). */
export interface RegistryLink {
  kind: RegistryKind;
  /** A self-hosted registry, or the dev mock; else the registry's own address. */
  endpoint?: string;
  api: string;
  stage: string;
}

export type RegistryWhat = 'schema' | 'versions' | 'clients' | 'usage';

export interface RegistryRequest {
  url: string;
  /** The header that carries the key, and how ("Bearer " before it for Hive). */
  keyHeader: string;
  keyPrefix: string;
  headers: Record<string, string>;
  body: { query: string; operationName: string; variables: Record<string, unknown> };
}

const SLUG = /^[A-Za-z0-9][A-Za-z0-9_.:@=+/-]{0,199}$/;

/** A link from the window's form: refused when a part is missing or isn't a plain name. */
export function checkRegistryLink(input: unknown): RegistryLink | { error: string } {
  const v = (input ?? {}) as Record<string, unknown>;
  const kind = v.kind;
  if (kind !== 'nitro' && kind !== 'graphos' && kind !== 'hive') return { error: 'Choose a registry: Nitro, Apollo GraphOS or GraphQL Hive.' };
  const words = REGISTRY_WORDS[kind];
  const api = typeof v.api === 'string' ? v.api.trim() : '';
  const stage = typeof v.stage === 'string' ? v.stage.trim() : '';
  if (!api) return { error: `Give the ${words.api}.` };
  if (!SLUG.test(api)) return { error: `The ${words.api} is a name or an id, without spaces.` };
  if (kind === 'hive' && api.split('/').filter(Boolean).length !== 2) return { error: 'Give Hive’s organization and project as organization/project.' };
  if (!stage) return { error: `Give the ${words.stage.toLowerCase()}.` };
  if (!SLUG.test(stage) || stage.includes('/')) return { error: `The ${words.stage.toLowerCase()} is a name, without spaces.` };
  let endpoint: string | undefined;
  if (typeof v.endpoint === 'string' && v.endpoint.trim()) {
    const e = endpointProblem(v.endpoint.trim());
    if (e) return { error: e };
    endpoint = v.endpoint.trim();
  }
  return { kind, api, stage, ...(endpoint ? { endpoint } : {}) };
}

/** A registry's address: https, or http on this computer only (the dev mock). */
export function endpointProblem(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return 'This isn’t an address.';
  }
  if (url.username || url.password) return 'The address carries no user or password: the key goes apart.';
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:' && local) return null;
  return 'A registry is reached over https (http only on this computer).';
}

export function endpointOf(link: RegistryLink): string {
  return link.endpoint || REGISTRY_ENDPOINTS[link.kind];
}

/** How many versions are read back for what changed. */
export const VERSIONS_READ = 5;
/** Operations read of the clients at most. */
export const CLIENT_OPERATIONS_MAX = 1000;
/** Usage: over the last days. */
export const USAGE_DAYS = 7;

const NITRO = {
  schema: `query RidestackSchema($api: ID!, $stage: String!) {
  node(id: $api) { ... on Api { name stage(name: $stage) { name publishedSchema { version { tag createdAt } sdl } } } }
}`,
  versions: `query RidestackVersions($api: ID!, $stage: String!, $first: Int!) {
  node(id: $api) { ... on Api { stage(name: $stage) { schemaVersions(first: $first) { edges { node { tag createdAt sdl } } } } } }
}`,
  clients: `query RidestackClients($api: ID!, $stage: String!, $first: Int!) {
  node(id: $api) { ... on Api { stage(name: $stage) { publishedClients { client { name } version { tag } operations(first: $first) { edges { node { hash operationName body } } } } } } }
}`,
  usage: `query RidestackUsage($api: ID!, $stage: String!, $type: String!, $days: Int!) {
  node(id: $api) { ... on Api { stage(name: $stage) { fieldUsage(typeName: $type, days: $days) { fieldName count } } } }
}`,
};

const GRAPHOS = {
  schema: `query RidestackSchema($graph: ID!, $variant: String!) {
  graph(id: $graph) { variant(name: $variant) { latestPublication { publishedAt schema { hash document } } } }
}`,
  versions: `query RidestackVersions($graph: ID!, $variant: String!, $first: Int!) {
  graph(id: $graph) { variant(name: $variant) { publications(limit: $first) { publishedAt schema { hash document } } } }
}`,
  clients: `query RidestackClients($graph: ID!, $variant: String!, $first: Int!) {
  graph(id: $graph) { variant(name: $variant) { persistedQueryList { name currentBuild { revision } operations(first: $first) { edges { node { id name type body } } } } } }
}`,
  usage: `query RidestackUsage($graph: ID!, $variant: String!, $type: String!, $from: Timestamp!) {
  graph(id: $graph) { statsWindow(from: $from) { fieldUsage(filter: { schemaTag: $variant, parentType: $type }) { groupBy { parentType fieldName } metrics { estimatedExecutionCount } } } }
}`,
};

const HIVE = {
  schema: `query RidestackSchema($target: TargetReferenceInput!) {
  target(reference: $target) { slug latestValidSchemaVersion { id createdAt sdl } }
}`,
  versions: `query RidestackVersions($target: TargetReferenceInput!, $first: Int!) {
  target(reference: $target) { schemaVersions(first: $first) { edges { node { id createdAt sdl } } } }
}`,
  clients: `query RidestackClients($target: TargetReferenceInput!, $first: Int!) {
  target(reference: $target) { appDeployments(first: 20) { edges { node { name version status documents(first: $first) { edges { node { hash operationName body } } } } } } }
}`,
};

/** A GraphQL field coordinate's alias (Hive is asked one coordinate at a time). */
const aliasOf = (field: string): string => `f_${field.replace(/[^_0-9A-Za-z]/g, '_')}`;

function hiveTarget(link: RegistryLink): Record<string, unknown> {
  const [organizationSlug, projectSlug] = link.api.split('/').filter(Boolean);
  return { bySelector: { organizationSlug, projectSlug, targetSlug: link.stage } };
}

/**
 * The request to a registry for what is wanted. `usage` takes the type and, for Hive, its fields;
 * `now` gives Hive's period.
 */
export function registryRequest(link: RegistryLink, what: RegistryWhat, extra: { type?: string; fields?: readonly string[]; now?: number } = {}): RegistryRequest {
  const url = endpointOf(link);
  const common = { url, headers: { 'content-type': 'application/json', accept: 'application/json' } as Record<string, string> };
  if (link.kind === 'nitro') {
    const variables: Record<string, unknown> = { api: link.api, stage: link.stage };
    if (what === 'versions') variables.first = VERSIONS_READ;
    if (what === 'clients') variables.first = CLIENT_OPERATIONS_MAX;
    if (what === 'usage') Object.assign(variables, { type: extra.type ?? '', days: USAGE_DAYS });
    return { ...common, keyHeader: 'CCC-api-key', keyPrefix: '', body: { query: NITRO[what], operationName: opName(what), variables } };
  }
  if (link.kind === 'graphos') {
    const variables: Record<string, unknown> = { graph: link.api, variant: link.stage };
    if (what === 'versions') variables.first = VERSIONS_READ;
    if (what === 'clients') variables.first = CLIENT_OPERATIONS_MAX;
    if (what === 'usage') Object.assign(variables, { type: extra.type ?? '', from: String(-USAGE_DAYS * 86_400) });
    return {
      ...common,
      headers: { ...common.headers, 'apollographql-client-name': 'ridestack', 'apollographql-client-version': '1' },
      keyHeader: 'X-API-Key',
      keyPrefix: '',
      body: { query: GRAPHOS[what], operationName: opName(what), variables },
    };
  }
  // Hive: Bearer token; usage asked per field coordinate, aliased.
  const target = hiveTarget(link);
  if (what === 'usage') {
    const fields = (extra.fields ?? []).slice(0, 60);
    const to = new Date(extra.now ?? Date.now());
    const from = new Date(to.getTime() - USAGE_DAYS * 86_400_000);
    const [organizationSlug, projectSlug] = link.api.split('/').filter(Boolean);
    const parts = fields.map(
      (f, i) => `${aliasOf(f)}: schemaCoordinateStats(selector: { organizationSlug: $org, projectSlug: $project, targetSlug: $target, schemaCoordinate: $c${i}, period: { from: $from, to: $to } }) { totalRequests }`,
    );
    const decl = ['$org: String!', '$project: String!', '$target: String!', '$from: DateTime!', '$to: DateTime!', ...fields.map((_, i) => `$c${i}: String!`)].join(', ');
    const variables: Record<string, unknown> = { org: organizationSlug, project: projectSlug, target: link.stage, from: from.toISOString(), to: to.toISOString() };
    fields.forEach((f, i) => (variables[`c${i}`] = `${extra.type ?? ''}.${f}`));
    return { ...common, keyHeader: 'Authorization', keyPrefix: 'Bearer ', body: { query: `query RidestackUsage(${decl}) {\n  ${parts.join('\n  ') || '__typename'}\n}`, operationName: 'RidestackUsage', variables } };
  }
  const variables: Record<string, unknown> = { target };
  if (what !== 'schema') variables.first = what === 'versions' ? VERSIONS_READ : CLIENT_OPERATIONS_MAX;
  return { ...common, keyHeader: 'Authorization', keyPrefix: 'Bearer ', body: { query: HIVE[what], operationName: opName(what), variables } };
}

function opName(what: RegistryWhat): string {
  return { schema: 'RidestackSchema', versions: 'RidestackVersions', clients: 'RidestackClients', usage: 'RidestackUsage' }[what];
}

// ─── Reading the answers ──────────────────────────────────────────────────────────────────

export interface RegistryVersion {
  sdl: string;
  /** The registry's tag, hash or id of the version. */
  version?: string;
  at?: number;
}

export interface RegistryOperation {
  /** Its hash (or id): how a persisted operation goes. */
  id: string;
  name?: string;
  body: string;
}

export interface RegistryClient {
  name: string;
  version?: string;
  operations: RegistryOperation[];
}

type Json = Record<string, unknown>;

const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null);
const at = (v: unknown, ...path: string[]): unknown => path.reduce<unknown>((x, k) => obj(x)?.[k], v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const time = (v: unknown): number | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return undefined;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : undefined;
};
const edges = (v: unknown): unknown[] => {
  const e = at(v, 'edges');
  if (Array.isArray(e)) return e.map((x) => at(x, 'node')).filter(Boolean);
  return Array.isArray(v) ? v : [];
};

/** The registry's refusal, in its words, or why the answer can't be read. */
export function registryError(status: number, text: string): string | null {
  let body: unknown;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    body = null;
  }
  const errors = at(body, 'errors');
  const first = Array.isArray(errors) ? str(at(errors[0], 'message')) : undefined;
  if (status === 401 || status === 403) return `The registry refused the key (HTTP ${status})${first ? `: ${first}` : ''}. Give another key in the connection’s registry settings.`;
  if (status === 404) return 'Nothing at the registry’s address (HTTP 404).';
  if (status === 429) return 'The registry asks to slow down (HTTP 429): try again in a moment.';
  if (status >= 400) return `The registry answered HTTP ${status}${first ? `: ${first}` : ''}.`;
  if (!obj(body)) return 'The registry’s answer isn’t JSON.';
  if (first && !obj(at(body, 'data'))) return `The registry refused: ${first}`;
  return null;
}

/** The stage of the link, from an answer's data (Nitro's node › stage, GraphOS's graph › variant, Hive's target). */
function stageOf(kind: RegistryKind, data: unknown): unknown {
  if (kind === 'nitro') return at(data, 'node', 'stage');
  if (kind === 'graphos') return at(data, 'graph', 'variant');
  return at(data, 'target');
}

const nothingThere = (kind: RegistryKind): string =>
  kind === 'hive' ? 'Hive knows no such target (check the organization/project and the target).' : `${REGISTRY_NAMES[kind]} knows no such ${kind === 'nitro' ? 'API or stage' : 'graph or variant'}.`;

/** The stage's schema. */
export function readRegistrySchema(kind: RegistryKind, body: unknown): RegistryVersion | { error: string } {
  const data = at(body, 'data');
  const stage = stageOf(kind, data);
  if (!obj(stage)) return { error: nothingThere(kind) };
  let v: RegistryVersion | null = null;
  if (kind === 'nitro') {
    const p = at(stage, 'publishedSchema');
    const sdl = str(at(p, 'sdl'));
    if (sdl) v = { sdl, ...(str(at(p, 'version', 'tag')) ? { version: str(at(p, 'version', 'tag')) } : {}), ...(time(at(p, 'version', 'createdAt')) ? { at: time(at(p, 'version', 'createdAt')) } : {}) };
  } else if (kind === 'graphos') {
    const p = at(stage, 'latestPublication');
    const sdl = str(at(p, 'schema', 'document'));
    if (sdl) v = { sdl, ...(str(at(p, 'schema', 'hash')) ? { version: str(at(p, 'schema', 'hash'))!.slice(0, 12) } : {}), ...(time(at(p, 'publishedAt')) ? { at: time(at(p, 'publishedAt')) } : {}) };
  } else {
    const p = at(stage, 'latestValidSchemaVersion');
    const sdl = str(at(p, 'sdl'));
    if (sdl) v = { sdl, ...(str(at(p, 'id')) ? { version: str(at(p, 'id'))!.slice(0, 12) } : {}), ...(time(at(p, 'createdAt')) ? { at: time(at(p, 'createdAt')) } : {}) };
  }
  return v ?? { error: `No schema is published on this ${REGISTRY_WORDS[kind].stage.toLowerCase()} yet.` };
}

/** The stage's last versions, newest first. */
export function readRegistryVersions(kind: RegistryKind, body: unknown): RegistryVersion[] | { error: string } {
  const stage = stageOf(kind, at(body, 'data'));
  if (!obj(stage)) return { error: nothingThere(kind) };
  const list: RegistryVersion[] = [];
  if (kind === 'nitro') {
    for (const n of edges(at(stage, 'schemaVersions'))) {
      const sdl = str(at(n, 'sdl'));
      if (sdl) list.push({ sdl, ...(str(at(n, 'tag')) ? { version: str(at(n, 'tag')) } : {}), ...(time(at(n, 'createdAt')) ? { at: time(at(n, 'createdAt')) } : {}) });
    }
  } else if (kind === 'graphos') {
    const pubs = at(stage, 'publications');
    for (const n of Array.isArray(pubs) ? pubs : []) {
      const sdl = str(at(n, 'schema', 'document'));
      if (sdl) list.push({ sdl, ...(str(at(n, 'schema', 'hash')) ? { version: str(at(n, 'schema', 'hash'))!.slice(0, 12) } : {}), ...(time(at(n, 'publishedAt')) ? { at: time(at(n, 'publishedAt')) } : {}) });
    }
  } else {
    for (const n of edges(at(stage, 'schemaVersions'))) {
      const sdl = str(at(n, 'sdl'));
      if (sdl) list.push({ sdl, ...(str(at(n, 'id')) ? { version: str(at(n, 'id'))!.slice(0, 12) } : {}), ...(time(at(n, 'createdAt')) ? { at: time(at(n, 'createdAt')) } : {}) });
    }
  }
  // Newest first, whatever order the registry gave.
  return list.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, VERSIONS_READ);
}

/** The published clients and their operations. */
export function readRegistryClients(kind: RegistryKind, body: unknown): RegistryClient[] | { error: string } {
  const stage = stageOf(kind, at(body, 'data'));
  if (!obj(stage)) return { error: nothingThere(kind) };
  const op = (n: unknown, idKey: string, nameKey: string): RegistryOperation | null => {
    const id = str(at(n, idKey));
    const bodyText = str(at(n, 'body'));
    if (!id || !bodyText) return null;
    return { id, body: bodyText, ...(str(at(n, nameKey)) ? { name: str(at(n, nameKey)) } : {}) };
  };
  const clients: RegistryClient[] = [];
  if (kind === 'nitro') {
    const list = at(stage, 'publishedClients');
    for (const c of Array.isArray(list) ? list : []) {
      const operations = edges(at(c, 'operations')).map((n) => op(n, 'hash', 'operationName')).filter((o): o is RegistryOperation => !!o);
      clients.push({ name: str(at(c, 'client', 'name')) ?? 'client', ...(str(at(c, 'version', 'tag')) ? { version: str(at(c, 'version', 'tag')) } : {}), operations });
    }
  } else if (kind === 'graphos') {
    const pql = at(stage, 'persistedQueryList');
    if (obj(pql)) {
      const operations = edges(at(pql, 'operations')).map((n) => op(n, 'id', 'name')).filter((o): o is RegistryOperation => !!o);
      const rev = at(pql, 'currentBuild', 'revision');
      clients.push({ name: str(at(pql, 'name')) ?? 'persisted query list', ...(rev !== undefined && rev !== null ? { version: String(rev) } : {}), operations });
    }
  } else {
    for (const d of edges(at(stage, 'appDeployments'))) {
      if (str(at(d, 'status')) && !['active', 'ACTIVE'].includes(str(at(d, 'status'))!)) continue;
      const operations = edges(at(d, 'documents')).map((n) => op(n, 'hash', 'operationName')).filter((o): o is RegistryOperation => !!o);
      clients.push({ name: str(at(d, 'name')) ?? 'app', ...(str(at(d, 'version')) ? { version: str(at(d, 'version')) } : {}), operations });
    }
  }
  return clients;
}

/** A type's fields' use in production over USAGE_DAYS days: requests per field. */
export function readRegistryUsage(kind: RegistryKind, body: unknown, type: string, fields: readonly string[]): Record<string, number> | { error: string } {
  const data = at(body, 'data');
  const out: Record<string, number> = {};
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null);
  if (kind === 'nitro') {
    const stage = stageOf(kind, data);
    if (!obj(stage)) return { error: nothingThere(kind) };
    const list = at(stage, 'fieldUsage');
    for (const u of Array.isArray(list) ? list : []) {
      const f = str(at(u, 'fieldName'));
      const n = num(at(u, 'count'));
      if (f && n !== null) out[f] = (out[f] ?? 0) + n;
    }
  } else if (kind === 'graphos') {
    const list = at(data, 'graph', 'statsWindow', 'fieldUsage');
    if (!Array.isArray(list)) return { error: nothingThere(kind) };
    for (const u of list) {
      if (str(at(u, 'groupBy', 'parentType')) && str(at(u, 'groupBy', 'parentType')) !== type) continue;
      const f = str(at(u, 'groupBy', 'fieldName'));
      const n = num(at(u, 'metrics', 'estimatedExecutionCount'));
      if (f && n !== null) out[f] = (out[f] ?? 0) + n;
    }
  } else {
    if (!obj(data)) return { error: nothingThere(kind) };
    for (const f of fields) {
      const n = num(at(data, aliasOf(f), 'totalRequests'));
      if (n !== null) out[f] = n;
    }
  }
  return out;
}

/** The clients' operations as a trusted documents manifest's (each operation once, by id). */
export function clientsAsTrusted(clients: readonly RegistryClient[]): { id: string; name?: string; kind?: 'query' | 'mutation' | 'subscription'; body: string }[] {
  const seen = new Set<string>();
  const out: { id: string; name?: string; kind?: 'query' | 'mutation' | 'subscription'; body: string }[] = [];
  for (const c of clients) {
    for (const o of c.operations) {
      if (seen.has(o.id)) continue;
      seen.add(o.id);
      const m = /^\s*(?:#[^\n]*\n\s*)*(query|mutation|subscription)\b/.exec(o.body);
      const kind = m ? (m[1] as 'query' | 'mutation' | 'subscription') : o.body.trim().startsWith('{') ? 'query' : undefined;
      out.push({ id: o.id, ...(o.name ? { name: o.name } : {}), ...(kind ? { kind } : {}), body: o.body });
      if (out.length >= CLIENT_OPERATIONS_MAX) return out;
    }
  }
  return out;
}

/** "Nitro · prod", "Apollo GraphOS · current": where a schema came from. */
export function registryOrigin(link: Pick<RegistryLink, 'kind' | 'stage'>, version?: string): string {
  return `${REGISTRY_NAMES[link.kind]} · ${link.stage}${version ? ` · ${version}` : ''}`;
}

/** A key masked for the window: its last four characters. */
export function maskedKey(key: string): string {
  return key.length > 8 ? `••••${key.slice(-4)}` : '••••';
}
