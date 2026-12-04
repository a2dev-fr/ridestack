// GraphQL lot ⑤: what assistants get of an API (shared/gqlAssist.ts), the bridges with the rest of
// Ridestack (shared/gqlBridges.ts) and the schema registries, read only (shared/gqlRegistry.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSchema } from 'graphql';
import {
  answerForAssistant,
  checkProposal,
  isDevEnvironment,
  namedProposal,
  sdlPart,
  shapeOf,
  subscribeLimits,
  typeForAssistant,
  SUBSCRIBE_MAX_EVENTS,
  SUBSCRIBE_MAX_SECONDS,
} from '../src/shared/gqlAssist.ts';
import { backendOf, eventAsMessage, eventMatches, rowTypes, singular, tableForType, tripOutcome, tripPlan, tripProperties, valueAt, valuesOfKey } from '../src/shared/gqlBridges.ts';
import {
  checkRegistryLink,
  clientsAsTrusted,
  endpointProblem,
  maskedKey,
  readRegistryClients,
  readRegistrySchema,
  readRegistryUsage,
  readRegistryVersions,
  registryError,
  registryOrigin,
  registryRequest,
} from '../src/shared/gqlRegistry.ts';

const SDL = `
type Query { order(id: ID!): Order orders(first: Int = 10): [Order!]! viewer: User }
type Mutation { cancelOrder(id: ID!): Order }
type Subscription { orderStatusChanged(orderId: ID): Order }
"An order, as the customer placed it."
type Order { id: ID! number: String! total: Float status: OrderStatus! customer: User invoice: Invoice
  oldTotal: Float @deprecated(reason: "Use total") }
type Invoice { number: String! amount: Float }
type User { id: ID! name: String! }
enum OrderStatus { NEW SHIPPED CANCELLED }
input OrderFilter { status: OrderStatus }
`;
const schema = buildSchema(SDL);

describe('gqlAssist: the shape of an answer', () => {
  it('keeps keys, list lengths and types, never a value', () => {
    const shape = shapeOf({ order: { number: 'ORD-10482', total: 12.5, paid: true, invoice: null, lines: [{ sku: 'A' }, { sku: 'B', qty: 2 }] } });
    assert.deepEqual(shape, {
      order: { number: 'String, present', total: 'Number, present', paid: 'Boolean, present', invoice: 'null', lines: { list: 2, of: { sku: 'String, present', qty: 'Number, present' } } },
    });
    assert.ok(!JSON.stringify(shape).includes('ORD-10482'));
  });
  it('says both when a field is null in one element and present in another', () => {
    assert.deepEqual(shapeOf([{ a: null }, { a: 'x' }]), { list: 2, of: { a: 'String, present or null' } });
  });
  it('an empty list has no element shape', () => {
    assert.deepEqual(shapeOf({ items: [] }), { items: { list: 0 } });
  });
});

describe('gqlAssist: answers for an assistant', () => {
  const text = JSON.stringify({
    data: { order: { number: 'ORD-10482', invoice: null } },
    errors: [{ message: 'Order ORD-10482 is not yours', path: ['order', 'invoice'], extensions: { code: 'FORBIDDEN' }, locations: [{ line: 1, column: 30 }] }],
    extensions: { cost: { requestedQueryCost: 12, throttleStatus: { currentlyAvailable: 988 } } },
  });
  it('a locked connection gets the shape and errors by path and code, no message', () => {
    const a = answerForAssistant(text, 200, { shapeOnly: true });
    assert.equal(a.verdict, 'partial');
    assert.equal(a.data, undefined);
    assert.deepEqual(a.shape, { order: { number: 'String, present', invoice: 'null' } });
    assert.deepEqual(a.errors, [{ path: 'order.invoice', code: 'FORBIDDEN', line: 1 }]);
    assert.ok(!JSON.stringify(a).includes('ORD-10482'));
    assert.equal(a.cost['cost.requestedQueryCost'], 12);
  });
  it('an open connection gets the data and the messages', () => {
    const a = answerForAssistant(text, 200, { shapeOnly: false });
    assert.deepEqual(a.data, { order: { number: 'ORD-10482', invoice: null } });
    assert.equal(a.errors[0].message, 'Order ORD-10482 is not yours');
  });
  it('a big answer is cut, with the shape of the whole', () => {
    const big = JSON.stringify({ data: { orders: Array.from({ length: 500 }, (_, i) => ({ number: `ORD-${i}` })) } });
    const a = answerForAssistant(big, 200, { shapeOnly: false, maxChars: 1000 });
    assert.equal(a.truncated, true);
    assert.equal(typeof a.data, 'string');
    assert.deepEqual(a.shape, { orders: { list: 500, of: { number: 'String, present' } } });
  });
  it('HTTP errors and empty data fail', () => {
    assert.equal(answerForAssistant('{"errors":[{"message":"x"}]}', 200, { shapeOnly: false }).verdict, 'failed');
    assert.equal(answerForAssistant('not json', 500, { shapeOnly: true }).verdict, 'failed');
    assert.equal(answerForAssistant('{"data":{"order":null}}', 200, { shapeOnly: false }).verdict, 'failed');
  });
});

describe('gqlAssist: the structure', () => {
  it('a type’s page: fields, arguments, deprecations, description', () => {
    const t = typeForAssistant(schema, 'Order');
    assert.equal(t.kind, 'object');
    assert.equal(t.description, 'An order, as the customer placed it.');
    assert.equal(t.fields.find((f) => f.name === 'oldTotal').deprecated, 'Use total');
    assert.equal(typeForAssistant(schema, 'Query').fields.find((f) => f.name === 'orders').args[0], 'first: Int = 10');
    assert.deepEqual(typeForAssistant(schema, 'OrderStatus').values, ['NEW', 'SHIPPED', 'CANCELLED']);
    assert.equal(typeForAssistant(schema, 'Nope'), null);
    assert.equal(typeForAssistant(schema, '__Type'), null);
  });
  it('a part of the SDL: the types asked for and those their fields name', () => {
    const part = sdlPart(schema, ['Order']);
    assert.deepEqual(part.types, ['Order', 'OrderStatus', 'User', 'Invoice']);
    assert.match(part.sdl, /type Order/);
    assert.equal(part.truncated, false);
    const cut = sdlPart(schema, ['Order'], 120);
    assert.equal(cut.truncated, true);
  });
});

describe('gqlAssist: limits, DEV, proposals', () => {
  it('subscribe limits clamp', () => {
    assert.deepEqual(subscribeLimits(1000, 600), { events: SUBSCRIBE_MAX_EVENTS, seconds: SUBSCRIBE_MAX_SECONDS });
    assert.deepEqual(subscribeLimits(undefined, 0), { events: 20, seconds: 1 });
  });
  it('DEV only: the built-in DEV or a DEV-like name, never PROD or none', () => {
    assert.equal(isDevEnvironment({ id: 'dev', name: 'DEV' }), true);
    assert.equal(isDevEnvironment({ id: 'x', name: 'QA (Europe)' }), true);
    assert.equal(isDevEnvironment({ id: 'prod', name: 'dev' }), false);
    assert.equal(isDevEnvironment({ id: 'x', name: 'Staging' }), false);
    assert.equal(isDevEnvironment(undefined), false);
  });
  it('a proposal is checked against the schema', () => {
    assert.equal(checkProposal(schema, 'query Check($id: ID!) { order(id: $id) { number invoice { number } } }', '{"id":"1"}', 'Check').ok, true);
    const bad = checkProposal(schema, 'query { order(id: 1) { nope } }', undefined, undefined);
    assert.equal(bad.ok, false);
    assert.match(bad.problems.join(' '), /nope/);
    assert.equal(checkProposal(schema, 'mutation Cancel { cancelOrder(id: "1") { id } }', undefined, undefined).kind, 'mutation');
    assert.equal(checkProposal(null, 'query A { x } query B { y }', undefined, undefined).ok, false);
    assert.equal(checkProposal(null, 'query A { x }', '[1]', undefined).ok, false);
    assert.match(checkProposal(null, 'query A { x }', undefined, 'B').problems[0], /named A/);
  });
  it('names a proposal that has none', () => {
    assert.equal(namedProposal('{ viewer { name } }', 'Me'), 'query Me { viewer { name } }');
    assert.equal(namedProposal('query($id: ID!) { order(id: $id) { id } }', 'One'), 'query One($id: ID!) { order(id: $id) { id } }');
    assert.equal(namedProposal('query Named { x }', 'Other'), 'query Named { x }');
  });
});

describe('gqlBridges: an event as a message', () => {
  it('one root field: its value is the body, its name the subject', () => {
    const m = eventAsMessage('{"data":{"orderStatusChanged":{"orderId":"o-1","status":"SHIPPED"}}}');
    assert.equal(m.subject, 'orderStatusChanged');
    assert.deepEqual(JSON.parse(m.body), { orderId: 'o-1', status: 'SHIPPED' });
  });
  it('text that isn’t JSON goes as is', () => {
    assert.deepEqual(eventAsMessage('hello'), { body: 'hello' });
  });
});

describe('gqlBridges: the database behind', () => {
  it('recognizes Hasura, PostGraphile and Data API builder', () => {
    const hasura = buildSchema(`type Query { orders(where: orders_bool_exp): [orders!]! orders_by_pk(id: Int!): orders orders_aggregate: orders_aggregate! }
      type orders { id: Int! number: String } type orders_aggregate { count: Int } input orders_bool_exp { id: Int }`);
    assert.equal(backendOf(hasura).kind, 'hasura');
    const pg = buildSchema(`type Query { allOrders(condition: OrderCondition): OrdersConnection } type Order { nodeId: ID! id: Int! }
      type OrdersConnection { nodes: [Order] } input OrderCondition { id: Int }`);
    assert.equal(backendOf(pg).kind, 'postgraphile');
    const dab = buildSchema(`directive @model(name: String) on OBJECT type Query { books(filter: BookFilterInput, orderBy: BookOrderByInput): BookConnection! }
      type Book @model(name: "Book") { id: Int! title: String } type BookConnection { items: [Book!]! endCursor: String hasNextPage: Boolean }
      input BookFilterInput { id: Int } input BookOrderByInput { id: Int }`);
    assert.equal(backendOf(dab).kind, 'dab');
    assert.equal(backendOf(schema), null);
  });
  it('finds a type’s table: exact, Hasura’s schema prefix, PostGraphile’s singular PascalCase', () => {
    const tables = [
      { schema: 'public', name: 'orders' },
      { schema: 'public', name: 'order_lines' },
      { schema: 'sales', name: 'customers' },
      { schema: 'dbo', name: 'Category' },
    ];
    assert.deepEqual(tableForType('hasura', 'orders', tables), { schema: 'public', name: 'orders' });
    assert.deepEqual(tableForType('hasura', 'sales_customers', tables), { schema: 'sales', name: 'customers' });
    assert.deepEqual(tableForType('postgraphile', 'Order', tables), { schema: 'public', name: 'orders' });
    assert.deepEqual(tableForType('postgraphile', 'OrderLine', tables), { schema: 'public', name: 'order_lines' });
    assert.deepEqual(tableForType('dab', 'Category', tables), { schema: 'dbo', name: 'Category' });
    assert.equal(tableForType('dab', 'Invoice', tables), null);
    // Two equally good: none rather than a guess.
    assert.equal(tableForType(null, 'item', [{ schema: 'a', name: 'items' }, { schema: 'b', name: 'items' }]), null);
  });
  it('singular and the row types', () => {
    assert.equal(singular('categories'), 'category');
    assert.equal(singular('addresses'), 'address');
    assert.equal(singular('boxes'), 'box');
    assert.equal(singular('status'), 'status');
    assert.ok(rowTypes(schema).includes('Order'));
    assert.ok(!rowTypes(schema).includes('Query'));
  });
});

describe('gqlBridges: the trip from a broker', () => {
  it('values at a path and a key anywhere', () => {
    assert.equal(valueAt({ order: { lines: [{ sku: 'A' }] } }, 'order.lines.0.sku'), 'A');
    assert.equal(valueAt({ a: 1 }, 'a.b'), undefined);
    assert.deepEqual(valuesOfKey({ x: { orderId: 'o-1' }, y: [{ orderId: 'o-2' }] }, 'orderId'), ['o-1', 'o-2']);
  });
  it('a plan from the message, refused without the value', () => {
    const plan = tripPlan('{"orderId":"o-9","status":"NEW"}', 'orderId');
    assert.equal(plan.value, 'o-9');
    assert.equal(plan.eventKey, 'orderId');
    assert.match(tripPlan('{"x":1}', 'orderId').error, /no value/);
    assert.match(tripPlan('nope', 'orderId').error, /isn’t JSON/);
  });
  it('the first matching event after the send gives the latency', () => {
    const plan = { eventKey: 'orderId', value: 'o-9' };
    const events = [
      { at: 900, text: '{"data":{"orderStatusChanged":{"orderId":"o-9"}}}' },
      { at: 1100, text: '{"data":{"orderStatusChanged":{"orderId":"o-1"}}}' },
      { at: 1312, text: '{"data":{"orderStatusChanged":{"orderId":"o-9","status":"SHIPPED"}}}' },
    ];
    assert.deepEqual(tripOutcome(plan, 1000, events), { at: 1312, latencyMs: 312 });
    assert.equal(tripOutcome(plan, 2000, events), null);
    assert.equal(eventMatches({ eventKey: 'orderStatusChanged.orderId', value: 'o-1' }, events[1].text), true);
    assert.deepEqual(tripProperties('t1'), { test: true, ridestackTrip: 't1' });
  });
});

describe('gqlRegistry: links and requests', () => {
  it('checks a link', () => {
    assert.deepEqual(checkRegistryLink({ kind: 'nitro', api: 'QXBpOjEy', stage: 'prod' }), { kind: 'nitro', api: 'QXBpOjEy', stage: 'prod' });
    assert.match(checkRegistryLink({ kind: 'hive', api: 'acme', stage: 'production' }).error, /organization\/project/);
    assert.match(checkRegistryLink({ kind: 'graphos', api: 'my graph', stage: 'current' }).error, /without spaces/);
    assert.match(checkRegistryLink({ kind: 'x' }).error, /Choose a registry/);
    assert.match(checkRegistryLink({ kind: 'nitro', api: 'a', stage: 'b', endpoint: 'http://registry.example.com' }).error, /https/);
    assert.equal(checkRegistryLink({ kind: 'nitro', api: 'a', stage: 'b', endpoint: 'http://localhost:4200/graphql' }).endpoint, 'http://localhost:4200/graphql');
    assert.equal(endpointProblem('https://user:pw@x.com'), 'The address carries no user or password: the key goes apart.');
  });
  it('writes each registry’s request with its key header', () => {
    const n = registryRequest({ kind: 'nitro', api: 'A', stage: 'prod' }, 'schema');
    assert.equal(n.url, 'https://api.chillicream.com/graphql');
    assert.equal(n.keyHeader, 'CCC-api-key');
    assert.deepEqual(n.body.variables, { api: 'A', stage: 'prod' });
    const g = registryRequest({ kind: 'graphos', api: 'shop', stage: 'current' }, 'usage', { type: 'Order' });
    assert.equal(g.keyHeader, 'X-API-Key');
    assert.equal(g.body.variables.from, '-604800');
    assert.equal(g.headers['apollographql-client-name'], 'ridestack');
    const h = registryRequest({ kind: 'hive', api: 'acme/shop', stage: 'production', endpoint: 'http://localhost:4200/graphql' }, 'usage', { type: 'Order', fields: ['id', 'total'], now: Date.UTC(2026, 10, 23) });
    assert.equal(h.url, 'http://localhost:4200/graphql');
    assert.equal(h.keyPrefix, 'Bearer ');
    assert.equal(h.body.variables.c1, 'Order.total');
    assert.match(h.body.query, /f_total: schemaCoordinateStats/);
    assert.equal(h.body.variables.from, '2026-11-16T00:00:00.000Z');
    assert.deepEqual(registryRequest({ kind: 'hive', api: 'acme/shop', stage: 'production' }, 'schema').body.variables, { target: { bySelector: { organizationSlug: 'acme', projectSlug: 'shop', targetSlug: 'production' } } });
    // No request writes.
    for (const kind of ['nitro', 'graphos', 'hive']) for (const what of ['schema', 'versions', 'clients', 'usage']) assert.match(registryRequest({ kind, api: 'a/b', stage: 's' }, what, { type: 'T', fields: ['f'] }).body.query, /^query /);
  });
});

describe('gqlRegistry: answers', () => {
  it('reads each registry’s schema', () => {
    assert.deepEqual(readRegistrySchema('nitro', { data: { node: { stage: { publishedSchema: { version: { tag: '1.4.0', createdAt: '2026-11-20T10:00:00Z' }, sdl: 'type Query { a: Int }' } } } } }), {
      sdl: 'type Query { a: Int }',
      version: '1.4.0',
      at: Date.parse('2026-11-20T10:00:00Z'),
    });
    assert.equal(readRegistrySchema('graphos', { data: { graph: { variant: { latestPublication: { publishedAt: '2026-11-20T10:00:00Z', schema: { hash: 'abcdef1234567890', document: 'type Query { a: Int }' } } } } } }).version, 'abcdef123456');
    assert.equal(readRegistrySchema('hive', { data: { target: { latestValidSchemaVersion: { id: 'v1', sdl: 'type Query { a: Int }' } } } }).sdl, 'type Query { a: Int }');
    assert.match(readRegistrySchema('nitro', { data: { node: null } }).error, /knows no such/);
    assert.match(readRegistrySchema('hive', { data: { target: { latestValidSchemaVersion: null } } }).error, /No schema is published/);
  });
  it('reads versions newest first', () => {
    const v = readRegistryVersions('hive', { data: { target: { schemaVersions: { edges: [{ node: { id: 'a', createdAt: '2026-11-01T00:00:00Z', sdl: 'type Query { a: Int }' } }, { node: { id: 'b', createdAt: '2026-11-10T00:00:00Z', sdl: 'type Query { a: Int b: Int }' } }] } } } });
    assert.deepEqual(v.map((x) => x.version), ['b', 'a']);
  });
  it('reads clients as trusted documents, each operation once', () => {
    const clients = readRegistryClients('nitro', {
      data: {
        node: {
          stage: {
            publishedClients: [
              { client: { name: 'web' }, version: { tag: '2.1' }, operations: { edges: [{ node: { hash: 'h1', operationName: 'Orders', body: 'query Orders { orders { id } }' } }] } },
              { client: { name: 'app' }, version: { tag: '9' }, operations: { edges: [{ node: { hash: 'h1', operationName: 'Orders', body: 'query Orders { orders { id } }' } }, { node: { hash: 'h2', body: 'mutation { cancelOrder(id: 1) { id } }' } }] } },
            ],
          },
        },
      },
    });
    assert.equal(clients.length, 2);
    assert.deepEqual(clientsAsTrusted(clients), [
      { id: 'h1', name: 'Orders', kind: 'query', body: 'query Orders { orders { id } }' },
      { id: 'h2', kind: 'mutation', body: 'mutation { cancelOrder(id: 1) { id } }' },
    ]);
    const hive = readRegistryClients('hive', { data: { target: { appDeployments: { edges: [{ node: { name: 'web', version: '1', status: 'retired', documents: { edges: [] } } }, { node: { name: 'web', version: '2', status: 'active', documents: { edges: [{ node: { hash: 'x', body: '{ a }' } }] } } }] } } } });
    assert.deepEqual(hive.map((c) => c.version), ['2']);
    assert.equal(readRegistryClients('graphos', { data: { graph: { variant: { persistedQueryList: { name: 'pql', currentBuild: { revision: 3 }, operations: { edges: [{ node: { id: 'p1', name: 'A', body: 'query A { a }' } }] } } } } } })[0].version, '3');
  });
  it('reads usage per field', () => {
    assert.deepEqual(readRegistryUsage('nitro', { data: { node: { stage: { fieldUsage: [{ fieldName: 'total', count: 1200 }, { fieldName: 'oldTotal', count: 3 }] } } } }, 'Order', []), { total: 1200, oldTotal: 3 });
    assert.deepEqual(
      readRegistryUsage('graphos', { data: { graph: { statsWindow: { fieldUsage: [{ groupBy: { parentType: 'Order', fieldName: 'total' }, metrics: { estimatedExecutionCount: '40' } }, { groupBy: { parentType: 'User', fieldName: 'name' }, metrics: { estimatedExecutionCount: 9 } }] } } } }, 'Order', []),
      { total: 40 },
    );
    assert.deepEqual(readRegistryUsage('hive', { data: { f_total: { totalRequests: 7 }, f_id: { totalRequests: 0 } } }, 'Order', ['id', 'total']), { id: 0, total: 7 });
  });
  it('errors, origin, masked key', () => {
    assert.match(registryError(401, '{"errors":[{"message":"bad key"}]}'), /refused the key \(HTTP 401\): bad key/);
    assert.match(registryError(200, '{"errors":[{"message":"nope"}]}'), /refused: nope/);
    assert.equal(registryError(200, '{"data":{}}'), null);
    assert.equal(registryOrigin({ kind: 'nitro', stage: 'prod' }, '1.4.0'), 'Nitro · prod · 1.4.0');
    assert.equal(maskedKey('abcdefghijkl'), '••••ijkl');
    assert.equal(maskedKey('abc'), '••••');
  });
});
