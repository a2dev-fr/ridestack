// GraphQL lot ②: the rules of changes (shared/gqlRules.ts), the cost and the stalactites
// (shared/gqlCost.ts), the arguments' forms (shared/gqlArgs.ts), what each view keeps
// (shared/gqlDocument.ts), Copy as (shared/gqlPaste.ts) and the twins (shared/gqlTwins.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSchema, parse } from 'graphql';
import { DEFAULT_GQL_RULES, NO_GQL_RULES, assessGql, checkGqlRules, exceptionFor, gqlHeldBy, matchesPattern, ruleFor } from '../src/shared/gqlRules.ts';
import { costOf, gaugeText, icicle, serverCostOf, serverCostWords, tripStops, costStory } from '../src/shared/gqlCost.ts';
import { argFormsOf, defaultOf, emptyValueOf, idSlots, idsOfLookup, inputProblems, inputShapeOf, literalOf, objectLookup, setArgumentEdit, setVariable, typeOfIdName } from '../src/shared/gqlArgs.ts';
import { applyChanges, caretInfo, fieldMarks, ghostLines, inlineFragmentEdit, normalizedOperation, operationsOf, parseDocument, rootFieldsOf, ticketOf } from '../src/shared/gqlDocument.ts';
import { checkGraphqlSecret, copyAs, curlOf } from '../src/shared/gqlPaste.ts';
import { addressBase, environmentWordOf, fillValues, labelBase, suggestTwins, valueNames } from '../src/shared/gqlTwins.ts';

const SDL = `
interface Node { id: ID! }
type PageInfo { hasNextPage: Boolean! endCursor: String }
type Money { amount: Float! currency: String! }
type Product { id: ID! name: String! }
type OrderLine { sku: String! quantity: Int! product: Product! }
type Customer implements Node { id: ID! name: String! email: String orders(first: Int, after: String): OrderConnection! }
type Order implements Node { id: ID! number: String! total: Money! status: OrderStatus! customer: Customer! lines: [OrderLine!]! }
type OrderEdge { node: Order! cursor: String! }
type OrderConnection { edges: [OrderEdge!]! pageInfo: PageInfo! }
enum OrderStatus { OPEN SHIPPED CANCELLED RETURNED @deprecated(reason: "gone") }
input OrderKey @oneOf { id: ID number: String }
input OrderFilter { status: OrderStatus since: String tags: [String!] }
enum CancelReason { CUSTOMER_REQUEST FRAUD OTHER }
input CancelOrderInput { orderId: ID! reason: CancelReason! notifyCustomer: Boolean = true }
type CancelOrderPayload { order: Order }
type RateLimit { cost: Int! remaining: Int! limit: Int! resetAt: String! }
type Query {
  orders(first: Int = 10, after: String, where: OrderFilter): OrderConnection!
  order(key: OrderKey!): Order
  customers(first: Int): [Customer!]!
  everything: [Order!]!
  rateLimit: RateLimit
  sendReminder(id: ID!): Boolean
}
type Mutation {
  cancelOrder(input: CancelOrderInput!): CancelOrderPayload!
  deleteCustomer(id: ID!): Boolean
  addNote(orderId: ID!, text: String!): Order
  markRead(id: ID!): Boolean
}
`;
const schema = buildSchema(SDL);
const opOf = (text, i = 0) => {
  const p = parseDocument(text);
  assert.ok(p.ok, 'parses');
  return { doc: p.doc, op: operationsOf(p.doc, text)[i] };
};

describe('gqlRules', () => {
  const shape = (rootFields, extra = {}) => ({ kind: 'mutation', rootFields, nodes: 3, ...extra });

  it('matches patterns with * and ignores case', () => {
    assert.ok(matchesPattern('deleteCustomer', 'delete*'));
    assert.ok(matchesPattern('DeleteCustomer', 'delete*'));
    assert.ok(!matchesPattern('undelete', 'delete*'));
    assert.ok(matchesPattern('refundPayment', '*Payment'));
    assert.equal(ruleFor(DEFAULT_GQL_RULES, 'cancelOrder').allow, 'asks');
    assert.equal(ruleFor(DEFAULT_GQL_RULES, 'addNote').allow, 'yes');
  });

  it('never runs delete* on PROD', () => {
    const a = assessGql(DEFAULT_GQL_RULES, shape(['deleteCustomer']), {});
    assert.equal(a.verdict, 'stop');
    assert.ok(a.change);
    assert.match(gqlHeldBy(a), /deleteCustomer: Never/);
  });

  it('asks the name and a reason for cancel*', () => {
    let a = assessGql(DEFAULT_GQL_RULES, shape(['cancelOrder']), {});
    assert.equal(a.verdict, 'wait');
    assert.equal(a.needs.name, 'cancelOrder');
    assert.ok(a.needs.reason);
    a = assessGql(DEFAULT_GQL_RULES, shape(['cancelOrder']), { reason: 'customer asked', typed: 'cancelOrder' });
    assert.equal(a.verdict, 'go');
    assert.equal(a.how, 'cancel*: Asks');
    a = assessGql(DEFAULT_GQL_RULES, shape(['cancelOrder']), { reason: 'customer asked', typed: 'cancelorder' });
    assert.equal(a.verdict, 'wait');
  });

  it('takes the strictest of several root fields', () => {
    const a = assessGql(DEFAULT_GQL_RULES, shape(['addNote', 'deleteCustomer']), { reason: 'xxxx' });
    assert.equal(a.verdict, 'stop');
    assert.deepEqual(a.fields, ['addNote', 'deleteCustomer']);
  });

  it('suggests or requires a rehearsal on DEV', () => {
    let a = assessGql(DEFAULT_GQL_RULES, shape(['addNote']), { reason: 'fix typo', devTwin: 'orders DEV' });
    assert.equal(a.verdict, 'go');
    assert.ok(a.checks.some((c) => c.title === 'Rehearse on DEV if you like'));
    const rules = checkGqlRules({ ...DEFAULT_GQL_RULES, other: { allow: 'yes', needs: ['reason', 'rehearse'] } });
    a = assessGql(rules, shape(['addNote']), { reason: 'fix typo', devTwin: 'orders DEV' });
    assert.equal(a.verdict, 'wait');
    assert.ok(a.needs.rehearse);
    a = assessGql(rules, shape(['addNote']), { reason: 'fix typo', devTwin: null });
    assert.equal(a.verdict, 'stop');
    a = assessGql(rules, shape(['addNote']), { reason: 'fix typo', rehearsed: { connection: 'orders DEV', at: 1 } });
    assert.equal(a.verdict, 'go');
    // The rehearsal itself (on DEV) isn't held back by what it fulfills.
    a = assessGql(rules, shape(['addNote']), { rehearsal: true });
    assert.equal(a.verdict, 'go');
  });

  it('keeps queries under the ceiling', () => {
    const q = (nodes) => ({ kind: 'query', rootFields: ['orders'], nodes, operationName: 'Orders' });
    assert.equal(assessGql(DEFAULT_GQL_RULES, q(90), {}).verdict, 'go');
    assert.equal(assessGql(DEFAULT_GQL_RULES, q(20000), {}).verdict, 'stop');
    const asks = checkGqlRules({ ...DEFAULT_GQL_RULES, overMax: 'asks' });
    let a = assessGql(asks, q(20000), {});
    assert.equal(a.verdict, 'wait');
    assert.equal(a.needs.name, 'Orders');
    a = assessGql(asks, q(20000), { typed: 'Orders' });
    assert.equal(a.verdict, 'go');
    assert.equal(assessGql(DEFAULT_GQL_RULES, q(null), {}).verdict, 'go');
    assert.ok(!assessGql(DEFAULT_GQL_RULES, q(90), {}).change);
  });

  it('reads exceptions per connection', () => {
    const rules = checkGqlRules({ ...DEFAULT_GQL_RULES, exceptions: [{ field: 'markRead', treat: 'read', connection: 'c1' }, { field: 'sendReminder', treat: 'asks' }] });
    assert.equal(exceptionFor(rules, 'markRead', 'c1')?.treat, 'read');
    assert.equal(exceptionFor(rules, 'markRead', 'c2'), null);
    let a = assessGql(rules, { kind: 'mutation', rootFields: ['markRead'], nodes: 1, connection: 'c1' }, {});
    assert.ok(!a.change);
    assert.equal(a.verdict, 'go');
    a = assessGql(rules, { kind: 'query', rootFields: ['sendReminder'], nodes: 1, connection: 'c1' }, {});
    assert.ok(a.change);
    assert.equal(a.needs.name, 'sendReminder');
  });

  it('asks only the name where rules are off and the environment confirms', () => {
    let a = assessGql(NO_GQL_RULES, shape(['deleteCustomer']), { confirm: true });
    assert.equal(a.verdict, 'wait');
    assert.equal(a.needs.name, 'deleteCustomer');
    assert.ok(!a.needs.reason);
    a = assessGql(NO_GQL_RULES, shape(['deleteCustomer']), {});
    assert.equal(a.verdict, 'go');
    assert.ok(a.change, 'still journaled');
  });

  it('checks rules from the window', () => {
    const r = checkGqlRules({ on: 'yes', patterns: [{ pattern: 'drop table', allow: 'never' }, { pattern: 'wipe*', allow: 'never', needs: ['reason', 'bogus'] }], maxNodes: -1, overMax: 'x', exceptions: [{ field: 'x', treat: 'maybe' }] });
    assert.equal(r.on, true);
    assert.deepEqual(r.patterns, [{ pattern: 'wipe*', allow: 'never', needs: ['reason'] }]);
    assert.equal(r.maxNodes, DEFAULT_GQL_RULES.maxNodes);
    assert.equal(r.overMax, 'refuse');
    assert.deepEqual(r.exceptions, []);
    assert.equal(checkGqlRules({ maxNodes: null }).maxNodes, null);
  });
});

describe('gqlCost', () => {
  it('multiplies first along lists and connections', () => {
    const text = 'query { orders(first: 10) { edges { node { number customer { name } lines { sku product { name } } } } } }';
    const { doc } = opOf(text);
    const e = costOf(schema, doc, undefined, '');
    // 10 orders, 10 customers, 10 lines (no first: 1 per order), 10 products.
    assert.equal(e.nodes, 40);
    assert.deepEqual(e.unbounded, ['orders.lines']);
    assert.equal(e.roots[0].count, 10);
    assert.equal(e.roots[0].typeName, 'Order');
    assert.equal(e.level, 'light');
    assert.match(gaugeText(e), /^light · ≤ 40 nodes · depth \d+$/);
  });

  it('reads first from the variables, their defaults and the argument default', () => {
    const text = 'query Q($n: Int = 7) { a: orders(first: $n) { edges { node { id } } } b: orders { edges { node { id } } } }';
    const { doc } = opOf(text);
    assert.equal(costOf(schema, doc, 'Q', '').nodes, 17);
    assert.equal(costOf(schema, doc, 'Q', '{"n": 100}').nodes, 110);
  });

  it('nests customers and their orders', () => {
    const text = '{ customers(first: 100) { orders(first: 100) { edges { node { id } } } } }';
    const e = costOf(schema, opOf(text).doc, undefined, '');
    assert.equal(e.nodes, 100 + 100 * 100);
    assert.equal(e.level, 'heavy');
    const story = costStory(e);
    assert.equal(story.heaviest.name, 'orders');
    assert.deepEqual(story.multiplies, ['orders 100 per customer']);
  });

  it('spreads fragments', () => {
    const text = 'query { orders(first: 5) { edges { node { ...F } } } } fragment F on Order { customer { id } }';
    assert.equal(costOf(schema, opOf(text).doc, undefined, '').nodes, 10);
  });

  it('draws the stalactites, each branch as wide as what it brings', () => {
    const text = 'query { orders(first: 10) { edges { node { customer { name } lines { sku } } } } }';
    const e = costOf(schema, opOf(text).doc, undefined, '');
    const { cells, rows } = icicle(e);
    assert.equal(rows, 2);
    const top = cells.find((c) => c.row === 0);
    assert.equal(top.w, 100);
    const own = cells.find((c) => c.own);
    assert.equal(Math.round(own.w), Math.round((10 / 30) * 100));
    const customer = cells.find((c) => c.key === 'orders.customer');
    assert.ok(customer.x >= own.x + own.w - 0.001);
    assert.deepEqual(
      tripStops(e).map((s) => `${s.typeName} ×${s.count}`),
      ['Order ×10', 'Customer ×10', 'OrderLine ×10'],
    );
  });

  it('reads the cost the server announced', () => {
    const shopify = { data: {}, extensions: { cost: { requestedQueryCost: 12, actualQueryCost: 7, throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 993, restoreRate: 50 } } } };
    const c = serverCostOf(shopify, []);
    assert.equal(c.actual, 7);
    assert.equal(c.remaining, 993);
    assert.equal(serverCostWords(c), '7 points (12 asked) · 993 of 1,000 left · 50 a second back');
    const github = { data: { viewer: {}, rateLimit: { cost: 1, remaining: 4999, limit: 5000, resetAt: '2026-11-23T20:00:00Z' } } };
    assert.equal(serverCostOf(github, []).remaining, 4999);
    const headers = serverCostOf({ data: {} }, [['X-RateLimit-Limit', '5000'], ['x-ratelimit-remaining', '4998']]);
    assert.deepEqual([headers.limit, headers.remaining], [5000, 4998]);
    const hc = serverCostOf({ data: {}, extensions: { operationCost: { fieldCost: 30, typeCost: 12 } } }, []);
    assert.deepEqual([hc.requested, hc.actual], [30, 12]);
    assert.equal(serverCostOf({ data: {} }, []), null);
  });
});

describe('gqlArgs', () => {
  it('draws inputs from their types', () => {
    const key = inputShapeOf(schema.getType('OrderKey'));
    assert.equal(key.kind, 'input');
    assert.ok(key.oneOf);
    const filter = inputShapeOf(schema.getType('OrderFilter'));
    assert.equal(filter.fields.find((f) => f.name === 'tags').shape.kind, 'list');
    const status = filter.fields.find((f) => f.name === 'status').shape;
    assert.equal(status.values.find((v) => v.name === 'RETURNED').deprecated, 'gone');
    assert.deepEqual(emptyValueOf(inputShapeOf(schema.getType('CancelOrderInput'))), { orderId: '', reason: 'CUSTOMER_REQUEST' });
  });

  it('reads arguments from literals and variables', () => {
    const text = 'query Q($w: OrderFilter) { orders(first: 5, where: $w) { edges { node { id } } } }';
    const { doc, op } = opOf(text);
    const forms = argFormsOf(schema, doc, op.start, ['orders'], '{"w": {"status": "OPEN"}}');
    const first = forms.find((f) => f.name === 'first');
    assert.deepEqual([first.value, first.source], [5, 'literal']);
    const where = forms.find((f) => f.name === 'where');
    assert.deepEqual([where.source, where.variable, where.value], ['variable', 'w', { status: 'OPEN' }]);
    assert.equal(forms.find((f) => f.name === 'after').source, 'none');
  });

  it('starts an argument not given from its default, the variable then the schema', () => {
    const text = 'query Q($n: Int = 50) { orders(first: $n) { edges { node { id } } } }';
    const { doc, op } = opOf(text);
    const first = argFormsOf(schema, doc, op.start, ['orders'], '').find((f) => f.name === 'first');
    assert.deepEqual([first.value, first.fallback], [undefined, 50]);
    const bare = opOf('{ orders { edges { node { id } } } }');
    const f2 = argFormsOf(schema, bare.doc, bare.op.start, ['orders'], '').find((f) => f.name === 'first');
    const def = defaultOf(schema.getQueryType().getFields().orders.args.find((a) => a.name === 'first'));
    assert.equal(f2.fallback, def);
    assert.equal(def, 10);
  });

  it('writes an argument as the smallest change', () => {
    const text = 'query {\n  orders(first: 5) {\n    edges { node { id } }\n  }\n}\n';
    const { doc, op } = opOf(text);
    let edit = setArgumentEdit(schema, doc, text, op.start, ['orders'], 'first', 20, '');
    assert.equal(applyChanges(text, edit.changes), text.replace('first: 5', 'first: 20'));
    edit = setArgumentEdit(schema, doc, text, op.start, ['orders'], 'where', { status: 'SHIPPED', tags: ['a'] }, '');
    assert.equal(applyChanges(text, edit.changes), text.replace('first: 5', 'first: 5, where: { status: SHIPPED, tags: ["a"] }'));
    edit = setArgumentEdit(schema, doc, text, op.start, ['orders'], 'first', undefined, '');
    assert.equal(applyChanges(text, edit.changes), text.replace('(first: 5)', ''));
    const bare = 'query { customers { id } }';
    const b = opOf(bare);
    edit = setArgumentEdit(schema, b.doc, bare, b.op.start, ['customers'], 'first', 3, '');
    assert.equal(applyChanges(bare, edit.changes), 'query { customers(first: 3) { id } }');
    const two = 'query { orders(first: 5, after: "x") { edges { cursor } } }';
    const t = opOf(two);
    edit = setArgumentEdit(schema, t.doc, two, t.op.start, ['orders'], 'first', undefined, '');
    assert.equal(applyChanges(two, edit.changes), 'query { orders(after: "x") { edges { cursor } } }');
    edit = setArgumentEdit(schema, t.doc, two, t.op.start, ['orders'], 'after', undefined, '');
    assert.equal(applyChanges(two, edit.changes), 'query { orders(first: 5) { edges { cursor } } }');
  });

  it('changes the variables of a bound argument, not the text', () => {
    const text = 'mutation C($input: CancelOrderInput!) { cancelOrder(input: $input) { order { id } } }';
    const { doc, op } = opOf(text);
    const edit = setArgumentEdit(schema, doc, text, op.start, ['cancelOrder'], 'input', { orderId: 'O1', reason: 'FRAUD' }, '{"other": 1}');
    assert.deepEqual(edit.changes, []);
    assert.deepEqual(JSON.parse(edit.variables), { other: 1, input: { orderId: 'O1', reason: 'FRAUD' } });
    assert.equal(setVariable('{"a": 1}', 'a', undefined), '');
    assert.equal(setVariable('not json', 'a', 1), null);
  });

  it('writes literals and tells what a value lacks', () => {
    const shape = inputShapeOf(schema.getType('OrderFilter'));
    assert.equal(literalOf({ status: 'OPEN', since: 'x"y' }, shape), '{ status: OPEN, since: "x\\"y" }');
    const key = inputShapeOf(schema.getType('OrderKey'));
    assert.deepEqual(inputProblems({}, key), ['the value: exactly one of id, number']);
    assert.deepEqual(inputProblems({ id: '1' }, key), []);
    const cancel = inputShapeOf(schema.getType('CancelOrderInput'));
    assert.deepEqual(inputProblems({ reason: 'FRAUD' }, cancel), ['orderId is required']);
    assert.deepEqual(inputProblems({ orderId: 'O1', reason: 'NOPE' }, cancel), ['reason is one of CUSTOMER_REQUEST, FRAUD, OTHER']);
  });

  it('finds an object of DEV to rehearse on', () => {
    assert.equal(typeOfIdName('orderId'), 'Order');
    assert.equal(typeOfIdName('customer_id'), 'Customer');
    assert.equal(typeOfIdName('id'), null);
    const lookup = objectLookup(schema, 'Order', 3);
    assert.equal(lookup.field, 'orders');
    assert.match(lookup.query, /orders\(first: 3\) \{\n {4}edges/);
    assert.deepEqual(idsOfLookup({ data: { orders: { edges: [{ node: { id: 'O1' } }, { node: { id: 'O2' } }] } } }, lookup), ['O1', 'O2']);
    const c = objectLookup(schema, 'Customer');
    assert.deepEqual([c.field, c.path], ['customers', ['list']]);
    assert.equal(objectLookup(schema, 'Money'), null);
    const text = 'mutation C($input: CancelOrderInput!, $id: ID!) { cancelOrder(input: $input) { order { id } } markRead(id: $id) }';
    const { doc, op } = opOf(text);
    assert.deepEqual(idSlots(schema, doc, op.start), [{ path: ['orderId'], variable: 'input', typeName: 'Order' }]);
    const t2 = 'mutation D($id: ID!) { deleteCustomer(id: $id) addNote(orderId: $id, text: "x") { id } }';
    const d = opOf(t2);
    assert.deepEqual(idSlots(schema, d.doc, d.op.start), []);
  });
});

describe('gqlDocument lot ②', () => {
  it('shows a fragment as a node, read only, and inlines it', () => {
    const text = 'query {\n  orders {\n    edges {\n      node {\n        id\n        ...Money\n      }\n    }\n  }\n}\n\nfragment Money on Order {\n  total {\n    amount\n  }\n}\n';
    const { doc, op } = opOf(text);
    const t = ticketOf(schema, doc, text, op);
    const node = t.rows[0].children.find((r) => r.name === 'edges').children.find((r) => r.name === 'node');
    const frag = node.children.find((r) => r.fragment === 'Money');
    assert.ok(frag.readOnly);
    assert.deepEqual(frag.children.map((c) => [c.name, c.readOnly]), [['total', true]]);
    const spread = text.indexOf('...Money');
    const out = applyChanges(text, inlineFragmentEdit(doc, text, spread));
    assert.equal(out, 'query {\n  orders {\n    edges {\n      node {\n        id\n        total {\n          amount\n        }\n      }\n    }\n  }\n}\n');
  });

  it('keeps a fragment used twice when one spread is inlined', () => {
    const text = 'query { a: orders { edges { node { ...F } } } b: orders { edges { node { ...F } } } } fragment F on Order { id }';
    const { doc } = opOf(text);
    const out = applyChanges(text, inlineFragmentEdit(doc, text, text.indexOf('...F')));
    assert.equal(out, 'query { a: orders { edges { node { id } } } b: orders { edges { node { ...F } } } } fragment F on Order { id }');
  });

  it('lists aliases and directives as chips', () => {
    const text = 'query($x: Boolean!) { recent: orders { edges { cursor @include(if: $x) } } }';
    const { doc, op } = opOf(text);
    const t = ticketOf(schema, doc, text, op);
    assert.deepEqual(
      t.hidden.map((h) => h.kind),
      ['alias'],
    );
    const edges = t.rows[0].children.find((r) => r.name === 'edges');
    assert.deepEqual(edges.hidden.map((h) => h.label), ['@include on cursor']);
  });

  it('names the root fields and normalizes an operation', () => {
    const text = 'mutation A { x: cancelOrder(input: {orderId: "1", reason: FRAUD}) { order { id } } ...M } fragment M on Mutation { markRead(id: "2") }';
    const { doc } = opOf(text);
    assert.deepEqual(rootFieldsOf(doc, 'A'), ['cancelOrder', 'markRead']);
    const a = normalizedOperation(text, 'A');
    const b = normalizedOperation(`# a comment\n${text.replace(/ \{ order/, '{\n  order')}\nquery Other { orders { edges { cursor } } }`, 'A');
    assert.equal(a, b);
    assert.notEqual(a, normalizedOperation(text.replace('"1"', '"2"'), 'A'));
  });

  it('says what is at the caret', () => {
    const text = 'query { orders(first: 5) { edges { node { customer { name } } } } }';
    const { doc } = opOf(text);
    const at = caretInfo(schema, doc, text.indexOf('name'));
    assert.equal(at.path, 'Query › orders › edges › node › customer › name');
    assert.equal(at.type, 'String!');
    const arg = caretInfo(schema, doc, text.indexOf('first'));
    assert.deepEqual([arg.kind, arg.type], ['argument', 'Int']);
  });

  it('marks each field line and its ghost line', () => {
    const text = 'query {\n  orders {\n    edges {\n      node {\n        id\n        number\n      }\n    }\n  }\n}\n';
    const { doc, op } = opOf(text);
    const marks = fieldMarks(doc, text, op);
    assert.deepEqual(marks.map((m) => [m.line, m.path.join('.')]), [[2, 'orders'], [3, 'orders.edges'], [4, 'orders.edges.node'], [5, 'orders.edges.node.id'], [6, 'orders.edges.node.number']]);
    const ghosts = ghostLines(schema, doc, text, op);
    const nodeGhost = ghosts.find((g) => g.typeName === 'Order');
    assert.equal(nodeGhost.line, 7);
    assert.deepEqual(nodeGhost.fields.map((f) => f.name), ['total', 'status', 'customer', 'lines']);
    assert.deepEqual(nodeGhost.path, ['orders', 'edges', 'node']);
  });
});

describe('Copy as', () => {
  const input = { url: 'https://api.contoso.com/graphql', auth: 'bearer', headers: [{ name: 'x-api-key', secret: true }, { name: 'x-tenant', secret: false, value: 'eu' }], query: 'query { a }', variables: '{"n": 1}', operationName: 'A' };
  it('never writes a secret', () => {
    for (const f of ['curl', 'powershell', 'fetch', 'csharp']) {
      const out = copyAs(f, input);
      assert.ok(!/eyJ/.test(out));
      assert.match(out, /RIDESTACK_TOKEN/);
      assert.match(out, /RIDESTACK_X_API_KEY/);
      assert.match(out, /x-tenant/);
    }
    assert.equal(copyAs('curl', input), curlOf(input));
    assert.match(copyAs('powershell', input), /"Bearer \$env:RIDESTACK_TOKEN"/);
    assert.match(copyAs('powershell', input), /-MaximumRedirection 0/);
    assert.match(copyAs('fetch', input), /redirect: 'manual'/);
    assert.match(copyAs('csharp', input), /AllowAutoRedirect = false/);
    assert.match(copyAs('curl', { ...input, auth: 'oauth-client' }), /Bearer \$RIDESTACK_TOKEN/);
  });
  it('checks OAuth settings', () => {
    const base = { url: 'https://api.contoso.com/graphql' };
    assert.throws(() => checkGraphqlSecret({ ...base, auth: 'oauth-client', oauth: { clientId: 'c', key: 'k', issuer: 'https://id.contoso.com' } }), /secret or its certificate/);
    assert.throws(() => checkGraphqlSecret({ ...base, auth: 'oauth-client', oauth: { clientId: 'c', key: 'k', clientSecret: 's' } }), /issuer/);
    assert.throws(() => checkGraphqlSecret({ ...base, auth: 'oauth-client', oauth: { clientId: 'c', key: 'k', clientSecret: 's', tokenUrl: 'http://id.contoso.com/token' } }), /https/);
    const s = checkGraphqlSecret({ ...base, auth: 'oauth-browser', oauth: { clientId: 'c', key: 'k', issuer: 'http://localhost:4100/' } });
    assert.deepEqual(s.oauth, { clientId: 'c', key: 'k', issuer: 'http://localhost:4100' });
  });
});

describe('gqlTwins', () => {
  it('recognizes the same API on another environment', () => {
    assert.equal(environmentWordOf('orders-api QA'), 'qa');
    assert.equal(environmentWordOf('Orders'), null);
    assert.equal(labelBase('Orders API (PROD)'), 'orders api');
    assert.equal(addressBase('https://orders-api.dev.contoso.com/graphql'), 'orders-api.contoso.com/graphql');
    assert.equal(addressBase('https://orders-api-dev.contoso.com/graphql/'), 'orders-api.contoso.com/graphql');
    assert.equal(addressBase('http://localhost:4100/graphql'), 'localhost:4100/graphql');
    const self = { id: '1', label: 'orders-api', url: 'https://orders-api.contoso.com/graphql' };
    const twins = suggestTwins(self, [
      { id: '1', label: 'orders-api' },
      { id: '2', label: 'orders-api DEV', url: 'https://orders.dev.example.com/graphql' },
      { id: '3', label: 'Billing', url: 'https://orders-api.qa.contoso.com/graphql' },
      { id: '4', label: 'Billing', url: 'https://billing.contoso.com/graphql' },
    ]);
    assert.deepEqual(twins.map((t) => t.id), ['2', '3']);
  });

  it('fills {{vName}} into the variables', () => {
    assert.deepEqual(valueNames('{"t": "{{vTenant}}", "n": {{vN}}, "x": "{{vTenant}}"}'), ['vTenant', 'vN']);
    assert.deepEqual(fillValues('{"t": "{{vTenant}}-x", "n": {{vN}}, "r": {{vRegion}}}', { vTenant: 'a"b', vN: '3', vRegion: 'eu-west' }), { text: '{"t": "a\\"b-x", "n": 3, "r": "eu-west"}' });
    const missing = fillValues('{"t": "{{vTenant}}"}', {});
    assert.deepEqual(missing.missing, ['vTenant']);
    assert.deepEqual(fillValues('{"a": "{{name}}"}', {}), { text: '{"a": "{{name}}"}' });
  });
});
