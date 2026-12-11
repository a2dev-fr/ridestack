// A schema registry on this computer, to try GraphQL lot ⑤'s registries (decision 22A) without a
// Nitro, GraphOS or Hive account:
//
//   node dev/graphql/registry.mjs          serves http://localhost:4200/graphql
//
// It answers as each registry is asked by Ridestack (shared/gqlRegistry.ts), telling them apart by
// the key's header: CCC-api-key (Nitro), X-API-Key (Apollo GraphOS), Authorization: Bearer (GraphQL
// Hive). The key is "dev-registry-key"; any other gets 401. Any API id, graph, organization/project
// and stage are accepted, except "missing" (the registry knows no such stage).
//
// The schema it publishes is the dev test API's (dev/graphql/server.mjs, read by introspection from
// API_URL, http://localhost:4100/graphql with Basic dev:dev, at each request): version 1.4.0. Its
// version 1.3.0 had Order.legacyRef (removed since: breaking) and no Order.shipment (added: safe).
// Its published client "web-checkout" holds the operations of dev/graphql/trusted-manifest.json,
// and each field's use in production is a made-up count. Nothing here writes: a registry is read.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { buildClientSchema, getIntrospectionQuery, printSchema } from 'graphql';

const PORT = Number(process.env.PORT ?? 4200);
const API_URL = process.env.API_URL ?? 'http://localhost:4100/graphql';
const KEY = 'dev-registry-key';
const manifest = JSON.parse(readFileSync(new URL('./trusted-manifest.json', import.meta.url), 'utf8'));

async function currentSdl() {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from('dev:dev').toString('base64')}` },
    body: JSON.stringify({ query: getIntrospectionQuery() }),
  });
  const body = await res.json();
  return printSchema(buildClientSchema(body.data));
}

/** Version 1.3.0: Order had legacyRef and no shipment yet. */
const previous = (sdl) =>
  sdl
    .replace(/type Order implements Node \{\n/, 'type Order implements Node {\n  legacyRef: String\n')
    .replace(/\n\s*"""Asks the warehouse[^"]*"""\n\s*shipment: Shipment/, '')
    .replace(/\n\s*"""\n\s*Asks the warehouse[\s\S]*?"""\n\s*shipment: Shipment/, '')
    .replace(/\n\s*shipment: Shipment/, '');

const DAY = 86_400_000;
const versions = async () => {
  const now = await currentSdl();
  return [
    { tag: '1.4.0', at: new Date(Date.now() - 2 * DAY).toISOString(), sdl: now },
    { tag: '1.3.0', at: new Date(Date.now() - 9 * DAY).toISOString(), sdl: previous(now) },
  ];
};

const count = (name) => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 100_000, 7) * 3;
const fieldsOf = (sdl, type) => {
  const m = new RegExp(`type ${type}(?: implements [^{]+)? \\{([\\s\\S]*?)\\n\\}`).exec(sdl);
  return m ? [...m[1].matchAll(/^\s+(\w+)(?:\(|:)/gm)].map((x) => x[1]) : [];
};

function kindOf(req) {
  if (req.headers['ccc-api-key'] !== undefined) return { kind: 'nitro', key: req.headers['ccc-api-key'] };
  if (req.headers['x-api-key'] !== undefined) return { kind: 'graphos', key: req.headers['x-api-key'] };
  const auth = req.headers.authorization ?? '';
  if (auth.startsWith('Bearer ')) return { kind: 'hive', key: auth.slice(7) };
  return null;
}

const ops = manifest.operations.map((o) => ({ hash: o.id, operationName: o.name, body: o.body }));

async function answer(kind, op, vars) {
  const stageName = kind === 'nitro' ? vars.stage : kind === 'graphos' ? vars.variant : vars.target?.bySelector?.targetSlug ?? vars.target;
  if (stageName === 'missing') {
    if (kind === 'nitro') return { data: { node: { stage: null } } };
    if (kind === 'graphos') return { data: { graph: { variant: null } } };
    return { data: { target: null } };
  }
  const list = await versions();
  const wrap = (stage) => (kind === 'nitro' ? { data: { node: { name: 'shop', stage } } } : kind === 'graphos' ? { data: { graph: { variant: stage } } } : { data: { target: stage } });
  if (op === 'RidestackSchema') {
    const v = list[0];
    if (kind === 'nitro') return wrap({ name: stageName, publishedSchema: { version: { tag: v.tag, createdAt: v.at }, sdl: v.sdl } });
    if (kind === 'graphos') return wrap({ latestPublication: { publishedAt: v.at, schema: { hash: `${v.tag.replace(/\./g, '')}abcdef0123456789`, document: v.sdl } } });
    return wrap({ slug: stageName, latestValidSchemaVersion: { id: `v-${v.tag}`, createdAt: v.at, sdl: v.sdl } });
  }
  if (op === 'RidestackVersions') {
    if (kind === 'nitro') return wrap({ schemaVersions: { edges: list.map((v) => ({ node: { tag: v.tag, createdAt: v.at, sdl: v.sdl } })) } });
    if (kind === 'graphos') return wrap({ publications: list.map((v) => ({ publishedAt: v.at, schema: { hash: `${v.tag.replace(/\./g, '')}abcdef0123456789`, document: v.sdl } })) });
    return wrap({ schemaVersions: { edges: list.map((v) => ({ node: { id: `v-${v.tag}`, createdAt: v.at, sdl: v.sdl } })) } });
  }
  if (op === 'RidestackClients') {
    if (kind === 'nitro') return wrap({ publishedClients: [{ client: { name: 'web-checkout' }, version: { tag: '2.1' }, operations: { edges: ops.map((node) => ({ node })) } }] });
    if (kind === 'graphos') return wrap({ persistedQueryList: { name: 'web-checkout', currentBuild: { revision: 7 }, operations: { edges: manifest.operations.map((o) => ({ node: { id: o.id, name: o.name, type: o.type.toUpperCase(), body: o.body } })) } } });
    return wrap({ appDeployments: { edges: [{ node: { name: 'web-checkout', version: '2.1', status: 'active', documents: { edges: ops.map((node) => ({ node })) } } }] } });
  }
  if (op === 'RidestackUsage') {
    const sdl = list[0].sdl;
    if (kind === 'nitro') return wrap({ fieldUsage: fieldsOf(sdl, vars.type).map((f) => ({ fieldName: f, count: count(`${vars.type}.${f}`) })) });
    if (kind === 'graphos') return { data: { graph: { statsWindow: { fieldUsage: fieldsOf(sdl, vars.type).map((f) => ({ groupBy: { parentType: vars.type, fieldName: f }, metrics: { estimatedExecutionCount: count(`${vars.type}.${f}`) } })) } } } };
    const data = {};
    for (const [k, v] of Object.entries(vars)) if (/^c\d+$/.test(k)) data[`f_${v.split('.')[1]}`] = { totalRequests: count(v) };
    return { data };
  }
  return { errors: [{ message: `This registry mock doesn't answer ${op}.` }] };
}

createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'POST') return send(405, { errors: [{ message: 'POST GraphQL here.' }] });
  const who = kindOf(req);
  if (!who) return send(401, { errors: [{ message: 'No key: CCC-api-key, X-API-Key or Authorization: Bearer.' }] });
  if (who.key !== KEY) return send(401, { errors: [{ message: 'This key is unknown here.' }] });
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', async () => {
    try {
      const { operationName, variables, query } = JSON.parse(raw);
      if (/^\s*mutation\b/.test(query ?? '')) return send(200, { errors: [{ message: 'Nothing is published here: a registry is read.' }] });
      console.log(`${who.kind} ${operationName} ${JSON.stringify(variables)}`);
      send(200, await answer(who.kind, operationName, variables ?? {}));
    } catch (err) {
      send(500, { errors: [{ message: String(err?.message ?? err) }] });
    }
  });
}).listen(PORT, () => console.log(`Registry mock (Nitro, GraphOS, Hive) on http://localhost:${PORT}/graphql · key ${KEY} · schema from ${API_URL}`));
