// The GraphQL counter's logic: the schema index (shared/gqlSchema.ts), the document and the
// ticket's gestures (shared/gqlDocument.ts), the answer (shared/gqlResult.ts), the switcher
// (shared/gqlViews.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSchema, graphqlSync, introspectionFromSchema } from 'graphql';
import { buildSchemaFrom, introspectionCounts, needsLegacyIntrospection, schemaCounts, schemaIndex, searchSchema, usedByOf, INTROSPECTION_QUERY, LEGACY_INTROSPECTION_QUERY } from '../src/shared/gqlSchema.ts';
import {
  addFieldEdit,
  applyChanges,
  checkVariables,
  operationAt,
  operationKindOf,
  operationsOf,
  parseDocument,
  prettify,
  removeFieldEdit,
  ticketOf,
} from '../src/shared/gqlDocument.ts';
import { defaultResultView, errorsOf, mergePages, nextPageVariables, pagingPlan, parseServerTiming, tableOf, verdictOf } from '../src/shared/gqlResult.ts';
import { parseJsonText } from '../src/shared/jsonText.ts';
import { alone, back, backTarget, beside, goTo, initialViews, restoreViews, swap } from '../src/shared/gqlViews.ts';

const SDL = `
interface Node { id: ID! }
type PageInfo { hasNextPage: Boolean! endCursor: String }
type Customer implements Node { id: ID! name: String! orders(first: Int, after: String): OrderConnection! }
type Order implements Node { id: ID! number: String! total: Float! status: OrderStatus! customer: Customer! oldTotal: Float @deprecated(reason: "Use total") }
type OrderEdge { node: Order! cursor: String! }
type OrderConnection { edges: [OrderEdge!]! pageInfo: PageInfo! }
enum OrderStatus { OPEN SHIPPED CANCELLED @deprecated(reason: "No more") }
input OrderFilter @oneOf { status: OrderStatus number: String }
union SearchResult = Order | Customer
type Query { node(id: ID!): Node order(id: ID!): Order orders(first: Int, after: String, filter: OrderFilter): OrderConnection! search(text: String!): [SearchResult!]! viewer: Customer }
type Mutation { cancelOrder(id: ID!): Order }
type Subscription { orderShipped: Order! }
`;
const schema = buildSchema(SDL);

function edit(text, path, on) {
  const parsed = parseDocument(text);
  assert.ok(parsed.ok, 'the text parses');
  const op = operationsOf(parsed.doc, text)[0];
  const changes = on ? addFieldEdit(schema, parsed.doc, text, op, path) : removeFieldEdit(parsed.doc, text, op, path);
  assert.ok(changes, 'a change');
  return applyChanges(text, changes);
}

describe('the schema', () => {
  const index = schemaIndex(schema);
  it('has three lines, its types, Relay', () => {
    assert.deepEqual(index.roots.map((r) => [r.kind, r.typeName, r.fields.length]), [['query', 'Query', 5], ['mutation', 'Mutation', 1], ['subscription', 'Subscription', 1]]);
    assert.equal(index.relayNode, true);
    assert.equal(index.connections.get('OrderConnection'), 'Order');
    assert.equal(index.deprecatedCount, 2);
    assert.deepEqual(schemaCounts(index), { types: 17, queries: 5, mutations: 1, subscriptions: 1 });
  });
  it('knows where a type is used', () => {
    const used = usedByOf(index, 'Order');
    assert.ok(used.some((u) => u.kind === 'returns' && u.typeName === 'Query' && u.field === 'order'));
    assert.ok(used.some((u) => u.kind === 'member' && u.typeName === 'SearchResult'));
    assert.ok(usedByOf(index, 'Node').some((u) => u.kind === 'implements' && u.typeName === 'Customer'));
    assert.ok(usedByOf(index, 'OrderFilter').some((u) => u.kind === 'argument' && u.argument === 'filter'));
  });
  it('searches everything, best first', () => {
    assert.equal(searchSchema(index, 'order')[0].label, 'Order');
    assert.ok(searchSchema(index, 'shipped').some((e) => e.kind === 'enumValue'));
    assert.ok(searchSchema(index, 'after').some((e) => e.kind === 'argument'));
  });
  it('reads an introspection, an SDL, an introspection file', () => {
    const data = introspectionFromSchema(schema);
    assert.equal(buildSchemaFrom({ introspection: { data } }).getQueryType().name, 'Query');
    assert.equal(buildSchemaFrom({ sdl: SDL + '\ndirective @key(fields: String!) on OBJECT\ntype Extra @unknown { a: Int }' }).getType('Extra').name, 'Extra');
    assert.equal(buildSchemaFrom({ sdl: JSON.stringify({ data }) }).getMutationType().name, 'Mutation');
    assert.deepEqual(introspectionCounts({ data }), { types: 17, queries: 5, mutations: 1, subscriptions: 1 });
    // The queries graphql-js answers.
    assert.ok(!graphqlSync({ schema, source: INTROSPECTION_QUERY }).errors);
    assert.ok(!graphqlSync({ schema, source: LEGACY_INTROSPECTION_QUERY }).errors);
    assert.ok(needsLegacyIntrospection(['Cannot query field "isOneOf" on type "__Type".']));
    assert.ok(!needsLegacyIntrospection(['Not authorized']));
  });
});

describe('the document', () => {
  it('reads its operations and their kind exactly', () => {
    const text = 'query A { viewer { id } }\n\nmutation B { cancelOrder(id: 1) { id } }';
    const parsed = parseDocument(text);
    const ops = operationsOf(parsed.doc, text);
    assert.deepEqual(ops.map((o) => [o.name, o.kind, o.line]), [['A', 'query', 1], ['B', 'mutation', 3]]);
    assert.equal(operationAt(ops, text.indexOf('cancel')).name, 'B');
    assert.deepEqual(operationKindOf(text, 'B'), { kind: 'mutation', name: 'B' });
    assert.ok('error' in operationKindOf(text));
    assert.ok('error' in operationKindOf('query { a'));
    assert.deepEqual(operationKindOf('{ viewer { id } }'), { kind: 'query' });
    // A mutation can't hide behind a comment or a string: the parser decides.
    assert.deepEqual(operationKindOf('# query\nmutation { cancelOrder(id: "query") { id } }'), { kind: 'mutation' });
  });

  it('builds the ticket: selected first, then what could be', () => {
    const text = 'query Q($id: ID!) {\n  order(id: $id) {\n    number\n    ... on Order { total }\n  }\n}';
    const parsed = parseDocument(text);
    const ticket = ticketOf(schema, parsed.doc, text, operationsOf(parsed.doc, text)[0]);
    assert.equal(ticket.rootType, 'Query');
    assert.equal(ticket.rows[0].name, 'order');
    assert.equal(ticket.rows[0].selected, true);
    assert.equal(ticket.rows[0].args[0].value, '$id');
    const children = ticket.rows[0].children;
    assert.deepEqual(children.filter((r) => r.selected).map((r) => r.name), ['number']);
    assert.ok(children.some((r) => r.name === 'oldTotal' && r.deprecated === 'Use total'));
    assert.equal(ticket.rows[0].hidden[0].label, '... on Order');
    assert.equal(ticket.selectedCount, 2);
    assert.ok(ticket.rows.slice(1).every((r) => !r.selected));
  });

  it('checks a field: written at its place, indented as its neighbours', () => {
    const text = 'query Q {\n  viewer {\n    id # the key\n  }\n}\n';
    assert.equal(edit(text, ['viewer', 'name'], true), 'query Q {\n  viewer {\n    id # the key\n    name\n  }\n}\n');
  });

  it('checks a composite field with its first leaf, and required arguments as variables', () => {
    const text = 'query Q {\n  viewer {\n    id\n  }\n}';
    assert.equal(edit(text, ['order'], true), 'query Q($id: ID!) {\n  viewer {\n    id\n  }\n  order(id: $id) {\n    id\n  }\n}');
    const named = 'query Q($id: ID!) {\n  order(id: $id) { id }\n}';
    assert.equal(edit(named, ['node'], true), 'query Q($id: ID!, $id2: ID!) {\n  order(id: $id) { id }\n  node(id: $id2) {\n    id\n  }\n}');
    // Parents that aren't there come with the field.
    assert.equal(edit('{\n  viewer {\n    id\n  }\n}', ['viewer', 'orders', 'pageInfo', 'hasNextPage'], true), '{\n  viewer {\n    id\n    orders {\n      pageInfo {\n        hasNextPage\n      }\n    }\n  }\n}');
    // On one line, it stays on one line.
    assert.equal(edit('{ viewer { id } }', ['viewer', 'name'], true), '{ viewer { id name } }');
    assert.equal(edit('{ viewer { id } }', ['order'], true), 'query ($id: ID!) { viewer { id } order(id: $id) { id } }');
  });

  it('unchecks a field: its line goes, a parent left empty too, its variables too', () => {
    const text = 'query Q($id: ID!, $n: Int) {\n  # first the order\n  order(id: $id) {\n    number\n  }\n  viewer {\n    id\n    orders(first: $n) { edges { cursor } }\n  }\n}';
    assert.equal(
      edit(text, ['order', 'number'], false),
      'query Q($n: Int) {\n  # first the order\n  viewer {\n    id\n    orders(first: $n) { edges { cursor } }\n  }\n}',
    );
    assert.equal(edit(text, ['viewer', 'orders'], false), 'query Q($id: ID!) {\n  # first the order\n  order(id: $id) {\n    number\n  }\n  viewer {\n    id\n  }\n}');
    assert.equal(edit('{ viewer { id name } }', ['viewer', 'name'], false), '{ viewer { id } }');
    assert.equal(edit('query ($id: ID!) { order(id: $id) { id } viewer { id } }', ['order'], false), 'query  { viewer { id } }');
  });

  it('checks variables against the types', () => {
    const text = 'query Q($id: ID!, $f: OrderFilter) { order(id: $id) { id } orders(filter: $f) { pageInfo { hasNextPage } } }';
    const { doc } = parseDocument(text);
    assert.equal(checkVariables(schema, doc, 'Q', '{"id": "1"}').ok, true);
    const missing = checkVariables(schema, doc, 'Q', '{}');
    assert.equal(missing.ok, false);
    assert.match(missing.problems[0], /\$id/);
    assert.equal(checkVariables(schema, doc, 'Q', '{"id": "1", "f": {"status": "NOPE"}}').ok, false);
    assert.equal(checkVariables(schema, doc, 'Q', '{"id": "1", "f": {"status": "OPEN", "number": "2"}}').ok, false);
    assert.equal(checkVariables(schema, doc, 'Q', '[1]').ok, false);
    assert.equal(checkVariables(schema, doc, 'Q', '{oops').ok, false);
  });

  it('prettifies, comments kept', () => {
    const text = 'query Q($id:ID!,$n:Int=5)@cached{order(id:$id){number # the number\n# then the total\ntotal customer{name}} orders(first:$n,filter:{status:OPEN}){edges{node{...F}}}}\nfragment F on Order{id ... on Order{total}}';
    assert.equal(
      prettify(text),
      [
        'query Q($id: ID!, $n: Int = 5) @cached {',
        '  order(id: $id) {',
        '    number # the number',
        '    # then the total',
        '    total',
        '    customer {',
        '      name',
        '    }',
        '  }',
        '  orders(first: $n, filter: { status: OPEN }) {',
        '    edges {',
        '      node {',
        '        ...F',
        '      }',
        '    }',
        '  }',
        '}',
        '',
        'fragment F on Order {',
        '  id',
        '  ... on Order {',
        '    total',
        '  }',
        '}',
        '',
      ].join('\n'),
    );
    assert.equal(prettify('{ search(text: "a b", ids: [1, 2, 3]) { __typename } }'), '{\n  search(text: "a b", ids: [1, 2, 3]) {\n    __typename\n  }\n}\n');
    assert.equal(prettify('{ a(x: [{a: 1}, {b: 2}]) }'), '{\n  a(x: [{ a: 1 }, { b: 2 }])\n}\n');
    assert.equal(prettify('{ broken'), null);
    const again = prettify(text);
    assert.equal(prettify(again), again);
  });
});

describe('the answer', () => {
  const read = (text) => parseJsonText(text);
  it('tells Complete, Partial and Failed apart from HTTP', () => {
    assert.equal(verdictOf(200, 'application/json', '{"data":{"a":1}}', read('{"data":{"a":1}}')).verdict, 'complete');
    const partial = '{"data":{"a":null},"errors":[{"message":"Nope","path":["a"],"locations":[{"line":1,"column":3}],"extensions":{"code":"FORBIDDEN"}}]}';
    const v = verdictOf(200, 'application/json', partial, read(partial));
    assert.equal(v.verdict, 'partial');
    assert.deepEqual(v.errors[0], { message: 'Nope', path: ['a'], locations: [{ line: 1, column: 3 }], code: 'FORBIDDEN', extensions: '{"code":"FORBIDDEN"}' });
    const failed = '{"errors":[{"message":"Syntax"}]}';
    assert.equal(verdictOf(400, 'application/graphql-response+json', failed, read(failed)).verdict, 'failed');
    assert.equal(verdictOf(502, 'text/html', '<html>', null).json, false);
    assert.deepEqual(errorsOf('{"errors":[{"oops":1}]}', read('{"errors":[{"oops":1}]}'))[0], { message: '{"oops":1}' });
  });

  it('flattens a connection into rows, numbers exact', () => {
    const text = '{"data":{"orders":{"edges":[{"node":{"id":"1","total":9007199254740993,"customer":{"name":"Ann"},"tags":["a"]}},{"node":{"id":"2","total":null,"customer":{"name":"Bob"},"tags":[]}}],"pageInfo":{"hasNextPage":true,"endCursor":"c2"}}}}';
    const table = tableOf(text, read(text));
    assert.equal(table.connection, true);
    assert.equal(table.label, 'orders.edges.node');
    assert.deepEqual(table.columns.map((c) => c.name), ['id', 'total', 'customer.name', 'tags']);
    assert.equal(table.columns[1].type, 'numeric');
    assert.deepEqual(table.rows[0], ['1', '9007199254740993', 'Ann', '["a"]']);
    assert.equal(defaultResultView(table), 'table');
    const bare = '{"data":{"viewer":{"orders":{"edges":[{"node":{"number":"SO-1"}}]}}}}';
    assert.equal(tableOf(bare, read(bare)).columns[0].name, 'number');
    const one = '{"data":{"viewer":{"id":"1","name":"Ann"}}}';
    assert.equal(defaultResultView(tableOf(one, read(one))), 'tree');
  });

  it('plans and merges Load all pages', () => {
    const q = 'query P($after: String) { orders(first: 2, after: $after) { edges { node { id } } pageInfo { hasNextPage endCursor } } }';
    const { doc } = parseDocument(q);
    const p1 = '{"data":{"orders":{"edges":[{"node":{"id":"1"}},{"node":{"id":"2"}}],"pageInfo":{"hasNextPage":true,"endCursor":"c2"}}}}';
    const p2 = '{"data":{"orders":{"edges":[{"node":{"id":"3"}}],"pageInfo":{"hasNextPage":false,"endCursor":"c3"}}}}';
    const plan = pagingPlan(doc, 'P', p1, read(p1));
    assert.equal(plan.ok, true);
    assert.equal(plan.variable, 'after');
    assert.equal(plan.connection.endCursor, 'c2');
    assert.equal(nextPageVariables('{"x":1}', 'after', 'c2'), '{"x":1,"after":"c2"}');
    const merged = mergePages([{ text: p1, root: read(p1) }, { text: p2, root: read(p2) }], plan.connection.path);
    assert.deepEqual(JSON.parse(merged), { data: { orders: { edges: [{ node: { id: '1' } }, { node: { id: '2' } }, { node: { id: '3' } }], pageInfo: { hasNextPage: false, endCursor: 'c3' } } } });
    const fixed = parseDocument('{ orders(first: 2, after: "x") { edges { node { id } } pageInfo { hasNextPage endCursor } } }').doc;
    assert.match(pagingPlan(fixed, undefined, p1, read(p1)).reason, /after: \$after/);
    const noInfo = parseDocument('{ orders(first: 2) { edges { node { id } } pageInfo { hasNextPage } } }').doc;
    assert.match(pagingPlan(noInfo, undefined, p1, read(p1)).reason, /endCursor/);
  });

  it('reads Server-Timing', () => {
    assert.deepEqual(parseServerTiming('db;dur=53, app;dur=47.2;desc="App"'), [{ name: 'db', dur: 53 }, { name: 'app', dur: 47.2, desc: 'App' }]);
  });
});

describe('the switcher', () => {
  it('goes to a view, never hides one', () => {
    let s = initialViews();
    assert.deepEqual(s.shown, ['ticket', 'text']);
    s = goTo(s, 'ticket');
    assert.equal(s.current, 'ticket');
    assert.deepEqual(s.shown, ['ticket', 'text']);
    // Going to the one you're in changes nothing.
    assert.equal(goTo(s, 'ticket'), s);
    // A third replaces the one that isn't current.
    s = goTo(s, 'map');
    assert.deepEqual(s.shown, ['ticket', 'map']);
    assert.equal(s.current, 'map');
  });
  it('goes back with Ctrl E, and forth again', () => {
    let s = alone(initialViews());
    assert.deepEqual(s.shown, ['text']);
    s = goTo(s, 'ticket');
    assert.deepEqual(s.shown, ['ticket']);
    assert.equal(backTarget(s), 'text');
    s = back(s);
    assert.equal(s.current, 'text');
    s = back(s);
    assert.equal(s.current, 'ticket');
    // Map isn't in this build: Ctrl E skips it.
    assert.equal(back({ ...s, mru: ['ticket', 'map', 'text'] }, ['ticket', 'text']).current, 'text');
  });
  it('brings a view beside, shows one alone, swaps', () => {
    let s = alone(initialViews());
    s = beside(s, 'ticket');
    assert.deepEqual(s.shown, ['ticket', 'text']);
    assert.equal(s.current, 'text');
    s = alone(s);
    assert.deepEqual(s.shown, ['text']);
    s = alone(s);
    assert.deepEqual(s.shown, ['ticket', 'text']);
    assert.deepEqual(swap(s).shown, ['text', 'ticket']);
    // Alone, moving to the other view keeps the pair to come back to.
    let t = alone(initialViews());
    t = goTo(t, 'ticket');
    assert.deepEqual(t.shown, ['ticket']);
    t = alone(t);
    assert.deepEqual(t.shown, ['ticket', 'text']);
    assert.equal(t.current, 'ticket');
  });
  it('restores a saved state without the views a build lacks', () => {
    const s = restoreViews({ shown: ['map', 'text'], current: 'map', mru: ['map'], layout: 'stacked' }, ['ticket', 'text']);
    assert.deepEqual(s.shown, ['text']);
    assert.equal(s.current, 'text');
    assert.equal(s.arr2, 'rows');
    assert.deepEqual(restoreViews('junk', ['ticket', 'text']).shown, ['ticket', 'text']);
  });
});
