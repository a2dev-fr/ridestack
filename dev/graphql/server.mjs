// A GraphQL API on this computer, to try the GraphQL module (feature graphql) without a real one:
//
//   node dev/graphql/server.mjs            serves http://localhost:4100/graphql
//   node dev/graphql/server.mjs token      prints a Bearer token it accepts (valid 1 h)
//   node dev/graphql/server.mjs token -60  …one that expired an hour ago
//
// It asks for a token: without one it answers 401 with WWW-Authenticate: Bearer (resource_id
// api://busrider-dev), like an API behind Entra ID. It takes a Bearer JWT for that audience (its
// signature isn't checked: this is a test server) or Basic dev:dev. The schema has Relay
// connections (orders, 42 of them, to try Load all pages), Node, a union, an enum with a
// deprecated value, a @oneOf input, a field that fails (broken: a Partial answer), a mutation, a
// subscription (listed, not served), and sends Server-Timing.
//
// Lot ② (mutations, cost, OAuth): it is also an OAuth 2.0 provider on the same port, found by
// OpenID Connect (issuer http://localhost:4100): client credentials for client "busrider-dev" with
// secret "dev-secret", and the browser's code with PKCE for client "ridestack-app" (any loopback
// redirect, approved at once), with refresh tokens. Its answers carry extensions.cost (Shopify's
// shape). PORT=4101 node dev/graphql/server.mjs runs a second one, a DEV twin with its own data.
//
// Lot ③ (live, @defer/@stream, uploads, APQ, trusted documents, the trace): subscriptions on the
// same address over WebSocket (graphql-transport-ws and the older subscriptions-transport-ws, the
// credential read from connection_init: Authorization, headers.Authorization or authToken; an
// expired token closes it 4401) and over server-sent events (POST with Accept: text/event-stream,
// graphql-sse's distinct connections); orderStatusChanged(orderId) and orderShipped tick every
// 2.5 s. @defer and @stream answer multipart/mixed (deferSpec 20220824) when asked; Order.shipment
// is slow. Mutation attachToOrder(orderId, file: Upload!) takes the multipart request spec. APQ is
// on; TRUSTED=1 takes only the operations of dev/graphql/trusted-manifest.json (by hash, id or
// documentId). Every answer carries extensions.tracing (Apollo's format), and the traceparent of
// each request is printed. NO_WS=1 refuses WebSockets (a proxy that cuts them: Ridestack falls back
// to SSE); TOKEN_MINUTES=6 makes OAuth's tokens last 6 minutes (renewed after 1 in Live).
//
// Lot ④ (the map, the tour, the schema that changes): sent Apollo-Expose-Query-Plan: true, it
// answers like a federated Apollo Router, with extensions.apolloQueryPlan: orders from the
// "orders" subgraph, a customer from "accounts", a shipment from "shipping" (in parallel).
// SCHEMA_V=2 serves the next version of its schema, to try "what changed since the last read":
// Order.oldTotal removed (breaking), OrderStatus.ON_HOLD added (dangerous), Order.giftMessage
// and a Warehouse on Shipment added (safe).
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { buildSchema, defaultFieldResolver, experimentalExecuteIncrementally, GraphQLError, Kind, parse, responsePathAsArray, subscribe, validate, visit } from 'graphql';

const PORT = Number(process.env.PORT ?? 4100);
let spent = 0;
setInterval(() => (spent = Math.max(0, spent - 50)), 1000).unref();
const AUDIENCE = 'api://busrider-dev';

if (process.argv[2] === 'token') {
  const minutes = Number(process.argv[3] ?? 60);
  const now = Math.floor(Date.now() / 1000);
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const claims = { iss: 'https://login.microsoftonline.com/00000000-0000-0000-0000-00000000dev0/v2.0', aud: AUDIENCE, upn: 'dev@ridestack.test', scp: 'Orders.Read Orders.Write', iat: now, nbf: now - 60, exp: now + minutes * 60 };
  console.log(`${part({ alg: 'none', typ: 'JWT' })}.${part(claims)}.dGVzdC1zaWduYXR1cmUtbm90LWNoZWNrZWQ`);
  process.exit(0);
}

const SCHEMA_V = process.env.SCHEMA_V === '2' ? 2 : 1;
/** The next version of the schema (SCHEMA_V=2): what a release would change. */
const nextVersion = (sdl) =>
  sdl
    .replace(/\n\s*"{3}The total before tax, as it was\."{3}\n\s*oldTotal: Float @deprecated\(reason: "Use total\.amount\."\)/, '\n    "A message for the gift, if any."\n    giftMessage: String')
    .replace('enum OrderStatus { OPEN SHIPPED CANCELLED', 'enum OrderStatus { OPEN ON_HOLD SHIPPED CANCELLED')
    .replace('type Shipment { carrier: String! tracking: String! eta: String! }', 'type Shipment { carrier: String! tracking: String! eta: String! warehouse: Warehouse }\n\n  type Warehouse { name: String! city: String! }');
const schema = buildSchema((SCHEMA_V === 2 ? nextVersion : (x) => x)(`
  directive @defer(label: String, if: Boolean! = true) on FRAGMENT_SPREAD | INLINE_FRAGMENT
  directive @stream(label: String, initialCount: Int! = 0, if: Boolean! = true) on FIELD

  """A file, sent by the multipart request specification."""
  scalar Upload

  """Something node(id:) finds."""
  interface Node { id: ID! }

  type PageInfo { hasNextPage: Boolean! endCursor: String hasPreviousPage: Boolean! startCursor: String }

  enum OrderStatus { OPEN SHIPPED CANCELLED RETURNED @deprecated(reason: "Returns are cancellations now.") }

  """A customer of the shop."""
  type Customer implements Node {
    id: ID!
    name: String!
    email: String
    orders(first: Int = 10, after: String): OrderConnection!
  }

  type Money { amount: Float! currency: String! }

  type OrderLine { sku: String! quantity: Int! price: Money! }

  """An order, with its lines."""
  type Order implements Node {
    id: ID!
    number: String!
    status: OrderStatus!
    total: Money!
    lines: [OrderLine!]!
    customer: Customer!
    placedAt: String!
    """The total before tax, as it was."""
    oldTotal: Float @deprecated(reason: "Use total.amount.")
    """Asks the warehouse: slow (a good field to @defer)."""
    shipment: Shipment
  }

  type Shipment { carrier: String! tracking: String! eta: String! }

  type OrderStatusChange { order: Order! from: OrderStatus! to: OrderStatus! by: String! at: String! }

  type Attachment { orderId: ID! name: String! size: Int! type: String! sha256: String! }

  type OrderEdge { node: Order! cursor: String! }
  type OrderConnection { edges: [OrderEdge!]! pageInfo: PageInfo! totalCount: Int! }

  union SearchResult = Order | Customer

  """Find an order by one of these, exactly one."""
  input OrderKey @oneOf { id: ID number: String }

  type Query {
    """Who the token is for."""
    viewer: Customer!
    orders(first: Int = 10, after: String, status: OrderStatus): OrderConnection!
    order(key: OrderKey!): Order
    node(id: ID!): Node
    search(text: String!): [SearchResult!]!
    """Always fails: an answer with data and errors."""
    broken: String
  }

  enum CancelReason { CUSTOMER_REQUEST OUT_OF_STOCK FRAUD OTHER }

  input CancelOrderInput { orderId: ID! reason: CancelReason! notifyCustomer: Boolean = true }

  type UserError { field: [String!] message: String! }
  type CancelOrderPayload { order: Order userErrors: [UserError!]! }

  type Mutation {
    cancelOrder(id: ID!, reason: String): Order
    """Cancels an order that has not shipped."""
    cancelOrderWithInput(input: CancelOrderInput!): CancelOrderPayload!
    addOrderNote(orderId: ID!, text: String!): Order
    deleteCustomer(id: ID!): Boolean
    """Attaches a file to an order (multipart)."""
    attachToOrder(orderId: ID!, file: Upload!): Attachment!
  }

  type Subscription {
    orderShipped: Order!
    orderStatusChanged(orderId: ID): OrderStatusChange!
  }
`));

const customers = [
  { id: 'C1', name: 'Ann Rivera', email: 'ann@ridestack.test' },
  { id: 'C2', name: 'Bob Okafor', email: null },
  { id: 'C3', name: 'Chen Li', email: 'chen@ridestack.test' },
];
const STATUSES = ['OPEN', 'SHIPPED', 'CANCELLED'];
const orders = Array.from({ length: 42 }, (_, i) => ({
  id: `O${i + 1}`,
  number: `SO-${String(1000 + i)}`,
  status: STATUSES[i % 3],
  total: { amount: Math.round((19.9 + i * 7.35) * 100) / 100, currency: 'EUR' },
  lines: Array.from({ length: 1 + (i % 3) }, (_, j) => ({ sku: `SKU-${j + 1}`, quantity: 1 + j, price: { amount: 9.95 + j, currency: 'EUR' } })),
  customerId: customers[i % 3].id,
  placedAt: new Date(Date.UTC(2026, 10, 1 + (i % 22), 8 + (i % 9))).toISOString(),
  oldTotal: 19 + i,
}));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withCustomer = (o) =>
  o && {
    ...o,
    customer: () => customer(customers.find((c) => c.id === o.customerId)),
    shipment: async () => {
      await sleep(180);
      return o.status === 'OPEN' ? null : { carrier: 'Ridestack Freight', tracking: `BF${o.id.slice(1).padStart(6, '0')}`, eta: o.placedAt.slice(0, 10) };
    },
  };
const customer = (c) => c && { ...c, __typename: 'Customer', orders: (args) => connection(orders.filter((o) => o.customerId === c.id), args) };

function connection(list, { first = 10, after } = {}) {
  const start = after ? Number(Buffer.from(after, 'base64url').toString()) + 1 : 0;
  const slice = list.slice(start, start + Math.min(first ?? 10, 100));
  const cursor = (i) => Buffer.from(String(start + i)).toString('base64url');
  return {
    edges: slice.map((o, i) => ({ node: withCustomer(o), cursor: cursor(i) })),
    pageInfo: { hasNextPage: start + slice.length < list.length, endCursor: slice.length ? cursor(slice.length - 1) : null, hasPreviousPage: start > 0, startCursor: slice.length ? cursor(0) : null },
    totalCount: list.length,
  };
}

const root = {
  viewer: () => customer(customers[0]),
  orders: ({ first, after, status }) => connection(status ? orders.filter((o) => o.status === status) : orders, { first, after }),
  order: ({ key }) => withCustomer(orders.find((o) => o.id === key.id || o.number === key.number)),
  node: ({ id }) => {
    const o = orders.find((x) => x.id === id);
    if (o) return { ...withCustomer(o), __typename: 'Order' };
    return customer(customers.find((c) => c.id === id));
  },
  search: ({ text }) => [
    ...orders.filter((o) => o.number.includes(text)).map((o) => ({ ...withCustomer(o), __typename: 'Order' })),
    ...customers.filter((c) => c.name.toLowerCase().includes(text.toLowerCase())).map(customer),
  ],
  broken: () => {
    throw new GraphQLError('The warehouse service didn’t answer.', { extensions: { code: 'UPSTREAM_TIMEOUT' } });
  },
  cancelOrderWithInput: ({ input }) => {
    const o = orders.find((x) => x.id === input.orderId);
    if (!o) return { order: null, userErrors: [{ field: ['input', 'orderId'], message: `No order ${input.orderId}.` }] };
    if (o.status === 'SHIPPED') return { order: withCustomer(o), userErrors: [{ field: ['input', 'orderId'], message: 'Shipped orders can’t be cancelled.' }] };
    o.status = 'CANCELLED';
    return { order: withCustomer(o), userErrors: [] };
  },
  addOrderNote: ({ orderId }) => withCustomer(orders.find((x) => x.id === orderId)),
  deleteCustomer: () => true,
  attachToOrder: ({ orderId, file }) => {
    if (!orders.some((o) => o.id === orderId)) throw new GraphQLError(`No order ${orderId}.`, { extensions: { code: 'NOT_FOUND' } });
    if (!file) throw new GraphQLError('No file came with the request.', { extensions: { code: 'BAD_USER_INPUT' } });
    return { orderId, ...file };
  },
  cancelOrder: ({ id }) => {
    const o = orders.find((x) => x.id === id);
    if (!o) throw new GraphQLError(`No order ${id}.`, { extensions: { code: 'NOT_FOUND' } });
    o.status = 'CANCELLED';
    return withCustomer(o);
  },
};

// Unions and interfaces: the type is named on each object.
const typeResolvers = { SearchResult: (v) => v.__typename ?? 'Order', Node: (v) => v.__typename ?? 'Order' };
for (const [name, resolve] of Object.entries(typeResolvers)) schema.getType(name).resolveType = resolve;

// ─── OAuth 2.0 (lot ②) ──────────────────────────────────────────────────────────────────────
const ISSUER = `http://localhost:${PORT}`;
const codes = new Map();
const refreshTokens = new Set();
const jwtOf = (subject, minutes = Number(process.env.TOKEN_MINUTES ?? 60)) => {
  const now = Math.floor(Date.now() / 1000);
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'none', typ: 'JWT' })}.${part({ iss: ISSUER, aud: AUDIENCE, sub: subject, preferred_username: subject, scp: 'Orders.Read Orders.Write', iat: now, nbf: now - 60, exp: now + minutes * 60 })}.dGVzdA`;
};
function oauth(req, res, url, body) {
  const json = (status, o) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(o));
  if (url.pathname === '/.well-known/openid-configuration') {
    return json(200, { issuer: ISSUER, token_endpoint: `${ISSUER}/oauth/token`, authorization_endpoint: `${ISSUER}/oauth/authorize`, code_challenge_methods_supported: ['S256'], grant_types_supported: ['client_credentials', 'authorization_code', 'refresh_token'] });
  }
  if (url.pathname === '/oauth/authorize') {
    const redirect = url.searchParams.get('redirect_uri') ?? '';
    if (url.searchParams.get('client_id') !== 'ridestack-app' || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(redirect)) return json(400, { error: 'invalid_request' });
    const code = randomBytes(12).toString('base64url');
    codes.set(code, { challenge: url.searchParams.get('code_challenge'), redirect });
    const back = new URL(redirect);
    back.searchParams.set('code', code);
    back.searchParams.set('state', url.searchParams.get('state') ?? '');
    res.writeHead(302, { location: back.toString() }).end();
    return;
  }
  if (url.pathname === '/oauth/token' && req.method === 'POST') {
    const f = new URLSearchParams(body);
    const grant = f.get('grant_type');
    if (grant === 'client_credentials') {
      if (f.get('client_id') !== 'busrider-dev' || f.get('client_secret') !== 'dev-secret') return json(401, { error: 'invalid_client', error_description: 'Unknown client or wrong secret.' });
      const minutes = Number(process.env.TOKEN_MINUTES ?? 60);
      return json(200, { access_token: jwtOf('service:busrider-dev', minutes), token_type: 'Bearer', expires_in: minutes * 60 });
    }
    if (grant === 'authorization_code') {
      const c = codes.get(f.get('code') ?? '');
      codes.delete(f.get('code') ?? '');
      const verifier = f.get('code_verifier') ?? '';
      if (!c || c.redirect !== f.get('redirect_uri') || createHash('sha256').update(verifier).digest('base64url') !== c.challenge) return json(400, { error: 'invalid_grant', error_description: 'Code or PKCE verifier refused.' });
      const refresh = randomBytes(16).toString('base64url');
      refreshTokens.add(refresh);
      return json(200, { access_token: jwtOf('dev@ridestack.test', 10), refresh_token: refresh, id_token: jwtOf('dev@ridestack.test'), token_type: 'Bearer', expires_in: 600 });
    }
    if (grant === 'refresh_token') {
      if (!refreshTokens.has(f.get('refresh_token') ?? '')) return json(400, { error: 'invalid_grant', error_description: 'Unknown refresh token.' });
      return json(200, { access_token: jwtOf('dev@ridestack.test', 10), token_type: 'Bearer', expires_in: 600 });
    }
    return json(400, { error: 'unsupported_grant_type' });
  }
  return false;
}

function authorized(header) {
  if (!header) return { ok: false };
  const [scheme, value = ''] = header.split(' ');
  if (/^basic$/i.test(scheme)) return { ok: Buffer.from(value, 'base64').toString() === 'dev:dev' };
  if (!/^bearer$/i.test(scheme)) return { ok: false };
  try {
    const claims = JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString());
    if (claims.aud !== AUDIENCE) return { ok: false, error: 'invalid_token', description: `This token is for ${claims.aud}.` };
    if (claims.exp && claims.exp * 1000 < Date.now()) return { ok: false, error: 'invalid_token', description: 'The token expired.' };
    return { ok: true };
  } catch {
    return { ok: false, error: 'invalid_token', description: 'Not a JWT.' };
  }
}


/** When a Bearer JWT ends (ms), or Infinity (Basic, no exp). */
function expiryOf(header) {
  const [scheme, value = ''] = String(header ?? '').split(' ');
  if (!/^bearer$/i.test(scheme)) return Infinity;
  try {
    const exp = JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString()).exp;
    return exp ? exp * 1000 : Infinity;
  } catch {
    return 0;
  }
}

// ─── Lot ③: live events ─────────────────────────────────────────────────────────────────────
const bus = new EventEmitter();
bus.setMaxListeners(100);
const NEXT = { OPEN: 'SHIPPED', SHIPPED: 'OPEN', CANCELLED: 'OPEN', RETURNED: 'OPEN' };
const BY = ['warehouse-bot', 'payments', 'support', 'carrier-webhook'];
let tick = 0;
setInterval(() => {
  const o = orders[tick % orders.length];
  const from = o.status;
  o.status = NEXT[from] ?? 'OPEN';
  bus.emit('change', { order: withCustomer(o), from, to: o.status, by: BY[tick % BY.length], at: new Date().toISOString() });
  tick++;
}, 2500).unref();

/** An async iterator of a subscription's events, ended by return(). */
function eventsOf(field, args) {
  const queue = [];
  let wake = null;
  let done = false;
  const onChange = (change) => {
    if (field === 'orderStatusChanged' && args.orderId && change.order.id !== args.orderId) return;
    if (field === 'orderShipped' && change.to !== 'SHIPPED') return;
    queue.push({ [field]: field === 'orderShipped' ? change.order : change });
    wake?.();
  };
  bus.on('change', onChange);
  const stop = () => {
    done = true;
    bus.off('change', onChange);
    wake?.();
  };
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      while (!queue.length && !done) await new Promise((r) => (wake = r));
      wake = null;
      return done && !queue.length ? { done: true, value: undefined } : { done: false, value: queue.shift() };
    },
    async return() {
      stop();
      return { done: true, value: undefined };
    },
  };
}

const subscribeFieldResolver = (_root, args, _ctx, info) => eventsOf(info.fieldName, args);

/** A subscription's results: an async iterator, or an error answer. */
async function subscription(input) {
  let document;
  try {
    document = parse(input.query ?? '');
  } catch (err) {
    return { errors: [{ message: err.message }] };
  }
  const errors = validate(schema, document);
  if (errors.length) return { errors };
  return subscribe({ schema, document, variableValues: input.variables, operationName: input.operationName, subscribeFieldResolver });
}

const isSubscription = (query, operationName) => {
  try {
    const doc = parse(query ?? '');
    const op = doc.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION && (!operationName || d.name?.value === operationName));
    return op?.operation === 'subscription';
  } catch {
    return false;
  }
};

// ─── A WebSocket server, by hand (RFC 6455: text frames, ping, close) ──────────────────────
function wsFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  let head;
  if (data.length < 126) head = Buffer.from([0x80 | opcode, data.length]);
  else if (data.length < 65536) head = Buffer.from([0x80 | opcode, 126, data.length >> 8, data.length & 255]);
  else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(data.length), 2);
  }
  return Buffer.concat([head, data]);
}

function wsServe(req, socket) {
  if (process.env.NO_WS === '1') {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return;
  }
  const offered = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
  const protocol = offered.includes('graphql-transport-ws') ? 'graphql-transport-ws' : offered.includes('graphql-ws') ? 'graphql-ws' : null;
  if (!protocol) {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\nNo GraphQL subprotocol.');
    return;
  }
  const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${protocol}\r\n\r\n`);
  const legacy = protocol === 'graphql-ws';
  const send = (o) => !socket.destroyed && socket.write(wsFrame(1, JSON.stringify(o)));
  const running = new Map();
  let acked = false;
  let expires = Infinity;
  const watch = setInterval(() => {
    if (acked && Date.now() > expires) close(4401, 'Unauthorized');
  }, 1000);
  const keepAlive = setInterval(() => legacy && acked && send({ type: 'ka' }), 10_000);
  const initTimer = setTimeout(() => !acked && close(4408, 'Connection initialisation timeout'), 10_000);
  const stopAll = () => {
    for (const it of running.values()) it.return?.();
    running.clear();
    clearInterval(watch);
    clearInterval(keepAlive);
    clearTimeout(initTimer);
  };
  function close(code, reason) {
    if (socket.destroyed) return;
    const b = Buffer.alloc(2 + Buffer.byteLength(reason));
    b.writeUInt16BE(code);
    b.write(reason, 2);
    socket.end(wsFrame(8, b));
    stopAll();
  }
  console.log(`WS open · ${protocol}`);

  const onMessage = async (text) => {
    let m;
    try {
      m = JSON.parse(text);
    } catch {
      return close(4400, 'Invalid message');
    }
    if (m.type === 'connection_init') {
      if (acked) return close(4429, 'Too many initialisation requests');
      const p = m.payload ?? {};
      const credential = p.Authorization ?? p.authorization ?? p.headers?.Authorization ?? p.headers?.authorization ?? (p.authToken ? `Bearer ${p.authToken}` : undefined);
      clearTimeout(initTimer);
      if (!authorized(credential).ok) return close(4403, 'Forbidden');
      expires = expiryOf(credential);
      acked = true;
      return send({ type: 'connection_ack' });
    }
    if (m.type === 'ping') return send({ type: 'pong', ...(m.payload ? { payload: m.payload } : {}) });
    if (m.type === 'connection_terminate') return close(1000, 'Bye');
    if (m.type === 'pong') return;
    if (m.type === (legacy ? 'start' : 'subscribe')) {
      if (!acked) return close(4401, 'Unauthorized');
      if (running.has(m.id)) return close(4409, `Subscriber for ${m.id} already exists`);
      const result = await subscription(m.payload ?? {});
      if (!result[Symbol.asyncIterator]) return send({ id: m.id, type: 'error', payload: legacy ? (result.errors?.[0] ?? result) : (result.errors ?? [result]) });
      running.set(m.id, result);
      for await (const value of result) send({ id: m.id, type: legacy ? 'data' : 'next', payload: value });
      if (running.delete(m.id)) send({ id: m.id, type: 'complete' });
      return;
    }
    if (m.type === (legacy ? 'stop' : 'complete')) {
      running.get(m.id)?.return?.();
      running.delete(m.id);
    }
  };

  let buffer = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      if (buffer.length < 2) return;
      const opcode = buffer[0] & 15;
      const masked = buffer[1] & 128;
      let len = buffer[1] & 127;
      let at = 2;
      if (len === 126) {
        if (buffer.length < 4) return;
        len = buffer.readUInt16BE(2);
        at = 4;
      } else if (len === 127) {
        if (buffer.length < 10) return;
        len = Number(buffer.readBigUInt64BE(2));
        at = 10;
      }
      const mask = masked ? buffer.subarray(at, at + 4) : null;
      if (masked) at += 4;
      if (buffer.length < at + len) return;
      const payload = Buffer.from(buffer.subarray(at, at + len));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      buffer = buffer.subarray(at + len);
      if (opcode === 1) void onMessage(payload.toString('utf8'));
      else if (opcode === 8) {
        if (!socket.destroyed) socket.end(wsFrame(8, payload.subarray(0, 2)));
        stopAll();
      } else if (opcode === 9) socket.write(wsFrame(10, payload));
    }
  });
  socket.on('close', () => {
    stopAll();
    console.log('WS closed');
  });
  socket.on('error', () => stopAll());
}

// ─── One query or mutation ─────────────────────────────────────────────────────────────────────
// Parsed and validated against the schema, @defer and @stream included; then run without them:
// graphql-js 17 runs them itself only through experimentalExecuteIncrementally, while this API
// splits the full answer by hand (splitAnswer, below).
async function runQuery(input, fieldResolver) {
  let document;
  try {
    document = parse(input.query ?? '');
  } catch (e) {
    return { errors: [e] };
  }
  const errors = validate(schema, document);
  if (errors.length) return { errors };
  const plain = visit(document, { Directive: (d) => (d.name.value === 'defer' || d.name.value === 'stream' ? null : undefined) });
  return experimentalExecuteIncrementally({
    schema,
    document: plain,
    rootValue: root,
    variableValues: input.variables,
    operationName: input.operationName,
    ...(fieldResolver ? { fieldResolver } : {}),
  });
}

// ─── @defer and @stream: the full answer split into parts ──────────────────────────────────
const directive = (node, name) => node.directives?.find((d) => d.name.value === name && !d.arguments?.some((a) => a.name.value === 'if' && a.value.kind === Kind.BOOLEAN && !a.value.value));
const argOf = (d, name, fallback) => {
  const a = d?.arguments?.find((x) => x.name.value === name);
  return a ? (a.value.kind === Kind.INT ? Number(a.value.value) : a.value.value) : fallback;
};

function splitAnswer(document, data, fragments) {
  const deferred = [];
  const streamed = [];
  const pick = (selectionSet, value, path, collect) => {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v, i) => pick(selectionSet, v, [...path, i], collect));
    const out = {};
    const walk = (set) => {
      for (const sel of set.selections) {
        if (sel.kind === Kind.FIELD) {
          const key = sel.alias?.value ?? sel.name.value;
          if (!(key in value)) continue;
          const stream = collect && directive(sel, 'stream');
          const v = value[key];
          if (stream && Array.isArray(v)) {
            const n = argOf(stream, 'initialCount', 0);
            out[key] = v.slice(0, n).map((x, i) => (sel.selectionSet ? pick(sel.selectionSet, x, [...path, key, i], collect) : x));
            v.slice(n).forEach((x, j) => streamed.push({ path: [...path, key, n + j], label: argOf(stream, 'label'), items: [sel.selectionSet ? pick(sel.selectionSet, x, [...path, key, n + j], false) : x] }));
          } else out[key] = sel.selectionSet ? pick(sel.selectionSet, v, [...path, key], collect) : v;
        } else {
          const inner = sel.kind === Kind.INLINE_FRAGMENT ? sel.selectionSet : fragments.get(sel.name.value)?.selectionSet;
          if (!inner) continue;
          const defer = collect && directive(sel, 'defer');
          if (defer) deferred.push({ path, label: argOf(defer, 'label'), data: pick(inner, value, path, false) });
          else walk(inner);
        }
      }
    };
    walk(selectionSet);
    return out;
  };
  const op = document.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
  const initial = pick(op.selectionSet, data, [], true);
  return { initial, deferred, streamed };
}

// ─── Requests ───────────────────────────────────────────────────────────────────────────────
const persisted = new Map();
const TRUSTED = process.env.TRUSTED === '1';
const trustedOps = TRUSTED ? JSON.parse(readFileSync(new URL('./trusted-manifest.json', import.meta.url), 'utf8')).operations : [];
const sha256 = (t) => createHash('sha256').update(t, 'utf8').digest('hex');

/** multipart/form-data, read by hand: fields and files by name. */
function readForm(body, contentType) {
  const boundary = /boundary=("?)([^";]+)\1/.exec(contentType)?.[2];
  const parts = {};
  if (!boundary) return parts;
  const delimiter = Buffer.from(`--${boundary}`);
  let at = body.indexOf(delimiter);
  while (at >= 0) {
    const next = body.indexOf(delimiter, at + delimiter.length);
    if (next < 0) break;
    const part = body.subarray(at + delimiter.length + 2, next - 2);
    const blank = part.indexOf('\r\n\r\n');
    const head = part.subarray(0, blank).toString();
    const content = part.subarray(blank + 4);
    const name = /name="([^"]*)"/.exec(head)?.[1];
    const filename = /filename="([^"]*)"/.exec(head)?.[1];
    const type = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1] ?? 'application/octet-stream';
    if (name !== undefined) parts[name] = filename !== undefined ? { name: filename, size: content.length, type, sha256: createHash('sha256').update(content).digest('hex') } : content.toString('utf8');
    at = next;
  }
  return parts;
}

function setPath(o, path, value) {
  const steps = path.split('.');
  let x = o;
  steps.slice(0, -1).forEach((s, i) => {
    x[s] ??= /^\d+$/.test(steps[i + 1]) ? [] : {};
    x = x[s];
  });
  x[steps[steps.length - 1]] = value;
}

/** Apollo's tracing: each resolver's path, start and duration, in nanoseconds. */
function tracer() {
  const t0 = process.hrtime.bigint();
  const startTime = new Date().toISOString();
  const resolvers = [];
  const fieldResolver = (source, args, ctx, info) => {
    const start = process.hrtime.bigint();
    const done = () => resolvers.push({ path: responsePathAsArray(info.path), parentType: info.parentType.name, fieldName: info.fieldName, returnType: String(info.returnType), startOffset: Number(start - t0), duration: Number(process.hrtime.bigint() - start) });
    const r = defaultFieldResolver(source, args, ctx, info);
    if (r && typeof r.then === 'function') return r.finally(done);
    done();
    return r;
  };
  const extension = () => ({ version: 1, startTime, endTime: new Date().toISOString(), duration: Number(process.hrtime.bigint() - t0), execution: { resolvers: resolvers.filter((r) => r.duration > 50_000 || r.path.length < 3).slice(0, 500) } });
  return { fieldResolver, extension };
}

/** What a federated Apollo Router would plan for this query: orders, then accounts and shipping in parallel. */
function queryPlanOf(query) {
  const root = /\b(viewer)\b/.test(query) ? 'accounts' : 'orders';
  const at = /\borders\b/.test(query) ? ['orders', 'edges', '@', 'node'] : /\border\b/.test(query) ? ['order'] : [];
  const then = [];
  if (root === 'orders' && /\bcustomer\b/.test(query)) then.push({ kind: 'Flatten', path: [...at, 'customer'], node: { kind: 'Fetch', serviceName: 'accounts', operation: '{_entities(representations:$representations){...on Customer{name email}}}' } });
  if (/\bshipment\b/.test(query)) then.push({ kind: 'Flatten', path: [...at, 'shipment'], node: { kind: 'Fetch', serviceName: 'shipping', operation: '{_entities(representations:$representations){...on Order{shipment{carrier eta}}}}' } });
  const first = { kind: 'Fetch', serviceName: root, operation: query.replace(/\s+/g, ' ').slice(0, 200) };
  const node = then.length ? { kind: 'Sequence', nodes: [first, then.length > 1 ? { kind: 'Parallel', nodes: then } : then[0]] } : first;
  const text = `QueryPlan {\n  ${then.length ? 'Sequence {\n    ' : ''}Fetch(service: "${root}")${then.map((t) => `\n    Flatten(path: "${t.path.join('.')}") { Fetch(service: "${t.node.serviceName}") }`).join('')}${then.length ? '\n  }' : ''}\n}`;
  return { object: { kind: 'QueryPlan', node }, text };
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/oauth/') || url.pathname.startsWith('/.well-known/')) {
    let form = '';
    req.on('data', (c) => (form += c));
    req.on('end', () => {
      if (oauth(req, res, url, form) === false) res.writeHead(404).end();
    });
    return;
  }
  if (url.pathname !== '/graphql') {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Nothing here: /graphql');
    return;
  }
  if (req.method === 'GET' && !url.searchParams.has('query')) {
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>GraphiQL</title><p>A test GraphQL API for Ridestack. POST to /graphql.</p>');
    return;
  }
  const auth = authorized(req.headers.authorization);
  if (!auth.ok) {
    const params = [`realm="busrider-dev"`, `resource_id="${AUDIENCE}"`, ...(auth.error ? [`error="${auth.error}"`, `error_description="${auth.description}"`] : [])];
    res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': `Bearer ${params.join(', ')}` }).end(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }));
    return;
  }
  if (req.headers.traceparent) console.log(`traceparent ${req.headers.traceparent}`);
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const t0 = performance.now();
    const raw = Buffer.concat(chunks);
    const type = String(req.headers['content-type'] ?? '');
    let input;
    try {
      if (/^multipart\/form-data/i.test(type)) {
        const form = readForm(raw, type);
        input = JSON.parse(form.operations ?? '{}');
        const map = JSON.parse(form.map ?? '{}');
        for (const [key, paths] of Object.entries(map)) for (const p of paths) setPath(input, p, form[key] ?? null);
        console.log(`upload · ${Object.keys(map).length} file(s)`);
      } else input = req.method === 'GET' ? Object.fromEntries(url.searchParams) : JSON.parse(raw.toString('utf8') || '{}');
      if (typeof input.variables === 'string') input.variables = JSON.parse(input.variables);
    } catch {
      res.writeHead(400, { 'content-type': 'application/graphql-response+json' }).end(JSON.stringify({ errors: [{ message: 'The body isn’t JSON.' }] }));
      return;
    }
    const answer = (status, o, extra = {}) => res.writeHead(status, { 'content-type': 'application/graphql-response+json; charset=utf-8', ...extra }).end(JSON.stringify(o));
    // Trusted documents, then APQ.
    const hash = input.extensions?.persistedQuery?.sha256Hash;
    const byId = input.documentId ?? input.id ?? input.doc_id;
    if (TRUSTED) {
      const op = trustedOps.find((o) => o.id === (hash ?? byId));
      const introspection = /__schema|^\s*\{\s*__typename\s*\}\s*$/.test(input.query ?? '');
      if (op) input.query = op.body;
      else if (!introspection) return answer(400, { errors: [{ message: 'Only persisted operations are allowed.', extensions: { code: 'PERSISTED_QUERY_REQUIRED' } }] });
    } else if (hash) {
      if (input.query) {
        if (sha256(input.query) !== hash) return answer(400, { errors: [{ message: 'provided sha does not match query', extensions: { code: 'INVALID_PERSISTED_QUERY' } }] });
        persisted.set(hash, input.query);
      } else if (persisted.has(hash)) input.query = persisted.get(hash);
      else return answer(200, { errors: [{ message: 'PersistedQueryNotFound', extensions: { code: 'PERSISTED_QUERY_NOT_FOUND' } }] });
    }
    const accept = String(req.headers.accept ?? '');
    // A subscription over server-sent events (graphql-sse, distinct connections).
    if (isSubscription(input.query, input.operationName)) {
      if (!/text\/event-stream/.test(accept)) return answer(400, { errors: [{ message: 'A subscription needs a WebSocket or Accept: text/event-stream.' }] });
      const result = await subscription(input);
      if (!result[Symbol.asyncIterator]) return answer(400, result);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.flushHeaders();
      console.log('SSE open');
      const expires = expiryOf(req.headers.authorization);
      const watch = setInterval(() => {
        if (Date.now() > expires) {
          result.return();
          res.end();
        }
      }, 1000);
      req.on('close', () => {
        clearInterval(watch);
        result.return();
      });
      for await (const value of result) res.write(`event: next\ndata: ${JSON.stringify(value)}\n\n`);
      clearInterval(watch);
      if (!res.writableEnded) res.end('event: complete\ndata:\n\n');
      return;
    }
    const trace = tracer();
    const big = /__schema/.test(input.query ?? '');
    const result = await runQuery(input, big ? undefined : trace.fieldResolver);
    // The cost, as Shopify announces it: points by the size of the answer, out of 1,000 a window.
    const asked = Math.max(1, Math.ceil(JSON.stringify(result.data ?? {}).length / 200));
    spent = Math.min(1000, spent + asked);
    result.extensions = { cost: { requestedQueryCost: asked, actualQueryCost: asked, throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 1000 - spent, restoreRate: 50 } }, ...(big ? {} : { tracing: trace.extension() }) };
    if (!big && String(req.headers['apollo-expose-query-plan'] ?? '') === 'true') result.extensions.apolloQueryPlan = queryPlanOf(input.query ?? '');
    const ms = performance.now() - t0;
    const status = result.data === undefined && result.errors ? 400 : 200;
    const headers = {
      'server-timing': `resolve;dur=${ms.toFixed(1)};desc="Resolvers", db;dur=${(ms * 0.6).toFixed(1)}`,
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': '4998',
    };
    // @defer and @stream: multipart/mixed, the first answer then the parts, a little apart.
    let document = null;
    try {
      document = parse(input.query ?? '');
    } catch {
      // Already answered with the error.
    }
    const incremental = document && result.data && /multipart\/mixed/.test(accept) && /@(defer|stream)\b/.test(input.query ?? '');
    if (!incremental) return answer(status, result, headers);
    const fragments = new Map(document.definitions.filter((d) => d.kind === Kind.FRAGMENT_DEFINITION).map((d) => [d.name.value, d]));
    const { initial, deferred, streamed } = splitAnswer(document, result.data, fragments);
    res.writeHead(200, { 'content-type': 'multipart/mixed; boundary="-"; deferSpec=20220824', ...headers });
    const part = (o) => res.write(`\r\n---\r\ncontent-type: application/json; charset=utf-8\r\n\r\n${JSON.stringify(o)}`);
    const later = [...deferred.map((d) => ({ data: d.data, path: d.path, ...(d.label ? { label: d.label } : {}) })), ...streamed.map((s) => ({ items: s.items, path: s.path, ...(s.label ? { label: s.label } : {}) }))];
    part({ data: initial, ...(result.errors ? { errors: result.errors } : {}), hasNext: later.length > 0 });
    for (const [i, inc] of later.entries()) {
      await sleep(inc.items ? 120 : 350);
      part({ incremental: [inc], hasNext: i < later.length - 1, ...(i === later.length - 1 ? { extensions: result.extensions } : {}) });
    }
    res.end('\r\n-----\r\n');
  });
});
server.on('upgrade', (req, socket) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  if (url.pathname !== '/graphql') return socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
  wsServe(req, socket);
});
server.listen(PORT, () => console.log(`GraphQL test API on http://localhost:${PORT}/graphql (Bearer for ${AUDIENCE}, or Basic dev:dev)${TRUSTED ? ' · trusted documents only' : ''}${process.env.NO_WS === '1' ? ' · no WebSocket' : ''}${SCHEMA_V === 2 ? ' · schema version 2' : ''}`));
