// GraphQL lot ④: the Map view's line plan (shared/gqlLine.ts), the network, routes and a gateway's
// plan (shared/gqlNetwork.ts, laid out by shared/sqlMetro.ts), the switch between three views
// (shared/gqlViews.ts), the tour and the coverage (shared/gqlTour.ts), and a schema that changes
// (shared/gqlSchemaDiff.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSchema, parse } from 'graphql';
import { operationsOf, parseDocument, ticketOf, addFieldEdit, applyChanges } from '../src/shared/gqlDocument.ts';
import { costOf } from '../src/shared/gqlCost.ts';
import { drawLine, lineBadge, linePlan, orientationFor, stopAt, stopPath, MAX_STUBS } from '../src/shared/gqlLine.ts';
import { edgesOf, federationOf, findRoute, gatewayPlanOf, gatewayPlanText, neighbourhood, networkModel, reachableFrom, routePath, routeWords } from '../src/shared/gqlNetwork.ts';
import { buildMetro } from '../src/shared/sqlMetro.ts';
import {
  alone,
  applyPreset,
  back,
  beside,
  canRestore,
  capOf,
  checkLayouts,
  currentSignature,
  dropTarget,
  goTo,
  gridOf,
  hideView,
  initialViews,
  layoutOf,
  layoutToSave,
  nextShown,
  placeAt,
  presetSignature,
  PRESETS,
  restoreViews,
  setArrangement,
  setPlaces,
} from '../src/shared/gqlViews.ts';
import { EMPTY_COVERAGE, summaryOf, checkCoverage, coverageOf, gentlestMutation, idFrom, punch, punchesOf, stopReady, stopVariables, tourOf } from '../src/shared/gqlTour.ts';
import { diffSchemas, diffWords, driftOf, refusedFields, savedWords, sdlHash, subjectOf } from '../src/shared/gqlSchemaDiff.ts';

const SDL = `
interface Node { id: ID! }
type PageInfo { hasNextPage: Boolean! endCursor: String }
type User { id: ID! name: String! email: String }
type Address { city: String! country: String! }
type Customer implements Node { id: ID! name: String! email: String address: Address orders(first: Int): OrderConnection! }
type Product implements Node { id: ID! name: String! }
type OrderLine { quantity: Int! product: Product! }
type OrderLineConnection { edges: [OrderLineEdge!]! pageInfo: PageInfo! }
type OrderLineEdge { node: OrderLine! cursor: String! }
type Refund { amount: Float! }
type Payment { status: String! method: String! refunds: [Refund!]! }
type Invoice { number: String! }
type Shipment { carrier: String! events(last: Int): [TrackingEvent!]! }
type TrackingEvent { at: String! status: String! }
type Order implements Node { id: ID! number: String! status: String! customer: Customer! lines(first: Int): OrderLineConnection! payment: Payment invoice: Invoice shipment: Shipment }
type OrderEdge { node: Order! cursor: String! }
type OrderConnection { edges: [OrderEdge!]! pageInfo: PageInfo! totalCount: Int! }
type Query { viewer: User! orders(first: Int, after: String): OrderConnection! order(id: ID!): Order node(id: ID!): Node }
type Note { id: ID! text: String! }
type Mutation { deleteOrder(id: ID!): Boolean! addOrderNote(orderId: ID!, text: String!): Note! updateOrder(id: ID!, status: String): Order cancelOrder(id: ID!): Order }
type Subscription { orderStatusChanged: Order! }
`;
const schema = buildSchema(SDL);

function planOf(text) {
  const p = parseDocument(text);
  assert.ok(p.ok);
  const op = operationsOf(p.doc, text)[0];
  const ticket = ticketOf(schema, p.doc, text, op);
  return { plan: linePlan(schema, ticket, costOf(schema, p.doc, op.name)), doc: p.doc, op };
}

const Q = `query Orders {
  orders(first: 10) {
    edges { node { number status customer { name } lines(first: 3) { edges { node { quantity } } } } }
    pageInfo { hasNextPage }
  }
}`;

describe('the line plan', () => {
  it('has one stop per object field, in the order of the answer, a connection as its node', () => {
    const { plan } = planOf(Q);
    const on = plan.stops.filter((s) => s.on);
    assert.deepEqual(on.map((s) => s.typeName), ['Query', 'Order', 'Customer', 'OrderLine']);
    const order = on[1];
    assert.equal(order.field, 'orders');
    assert.equal(order.connection, true);
    assert.deepEqual(order.reads, ['number', 'status', 'pageInfo']);
    assert.deepEqual(order.base, ['orders', 'edges', 'node']);
    assert.equal(order.count, 10);
    assert.equal(order.per, '10 per page');
    const lines = on[3];
    assert.equal(lines.count, 30);
    assert.equal(lines.per, '3 per order');
    assert.deepEqual(lines.reads, ['quantity']);
    assert.equal(lineBadge(plan), '3 stops');
  });
  it('puts the unread object fields as stubs at their place, after the stops', () => {
    const { plan } = planOf(Q);
    const stubs = plan.stops.filter((s) => !s.on && s.parent === 'orders');
    const names = plan.stops.filter((s) => !s.on && s.parent === plan.stops[1].id).map((s) => s.field);
    assert.deepEqual(names, ['payment', 'invoice', 'shipment']);
    assert.ok(stubs.length >= 3);
    // A stub under the customer: its address, and its orders (a connection, added down to its node).
    const cust = plan.stops.filter((s) => s.parent === 'orders.edges.node.customer');
    assert.deepEqual(cust.map((s) => [s.field, s.connection]), [['address', false], ['orders', true]]);
    assert.deepEqual(cust[1].addPath, ['orders', 'edges', 'node', 'customer', 'orders', 'edges', 'node']);
    // The root has no stubs: Route to and the sidebar add its fields.
    assert.equal(plan.stops.filter((s) => s.parent === '').every((s) => s.on), true);
  });
  it('lays it out left to right, a first child on its parent’s row; a stub added stays where it was', () => {
    const { plan } = planOf(Q);
    const d = drawLine(plan, 'h');
    const at = (field, parent) => d.stops.find((s) => s.field === field && (parent === undefined || s.parent === parent));
    assert.equal(at('Query').y, at('orders').y);
    assert.equal(at('customer').y, at('orders').y);
    assert.ok(at('lines').y > at('customer').y);
    const payment = at('payment', 'orders');
    assert.equal(payment.on, false);
    // Check payment: it lights up where its stub was, and what stood above it doesn't move.
    const p = parseDocument(Q);
    const op = operationsOf(p.doc, Q)[0];
    const added = applyChanges(Q, addFieldEdit(schema, p.doc, Q, op, ['orders', 'edges', 'node', 'payment']));
    const d2 = drawLine(planOf(added).plan, 'h');
    const payment2 = d2.stops.find((s) => s.field === 'payment' && s.parent === 'orders');
    assert.equal(payment2.on, true);
    assert.deepEqual([payment2.x, payment2.y], [payment.x, payment.y]);
    for (const s of d.stops.filter((x) => x.y < payment.y)) {
      const t = d2.stops.find((x) => x.id === s.id);
      assert.deepEqual([t.x, t.y], [s.x, s.y], s.id);
    }
    // The tracks: solid between stops, a stub's dotted.
    assert.ok(d.segments.some((g) => g.to === 'orders.edges.node.customer' && g.on));
    assert.ok(d.segments.some((g) => g.to === 'orders.edges.node.payment' && !g.on));
  });
  it('runs top to bottom in a narrow place, one stop a row, indented by depth', () => {
    const { plan } = planOf(Q);
    const v = drawLine(plan, 'v');
    for (let i = 1; i < v.stops.length; i++) assert.ok(v.stops[i].y > v.stops[i - 1].y);
    assert.ok(v.stops.find((s) => s.field === 'customer').x > v.stops.find((s) => s.field === 'orders').x);
    assert.equal(orientationFor(469), 'v');
    assert.equal(orientationFor(900), 'h');
    assert.equal(orientationFor(900, true), 'v');
  });
  it('follows the caret, says its path, folds many stubs', () => {
    const { plan } = planOf(Q);
    assert.equal(stopAt(plan, Q.indexOf('name')).typeName, 'Customer');
    assert.equal(stopAt(plan, 0).typeName, 'Query');
    assert.equal(stopPath(plan, plan.stops.find((s) => s.typeName === 'Customer')), 'Query › orders › customer');
    const wide = buildSchema(`type T { a: X b: X c: X d: X e: X f: X g: X h: X } type X { v: Int } type Query { t: T }`);
    const text = 'query { t { a { v } } }';
    const p = parseDocument(text);
    const op = operationsOf(p.doc, text)[0];
    const pl = linePlan(wide, ticketOf(wide, p.doc, text, op), null);
    const t = pl.stops.find((s) => s.field === 't');
    assert.equal(pl.stops.filter((s) => !s.on).length, MAX_STUBS);
    assert.deepEqual(t.more, ['h']);
  });
});

describe('the network and its routes', () => {
  it('collapses connections into tracks to their nodes, and leaves Relay’s plumbing out', () => {
    const es = edgesOf(schema, 'Customer');
    assert.deepEqual(es.map((e) => [e.field, e.to, e.connection]), [['address', 'Address', false], ['orders', 'Order', true]]);
    const nb = neighbourhood(schema, ['Order'], 1);
    assert.ok(nb.types.includes('Customer') && nb.types.includes('Query'));
    assert.ok(!nb.types.includes('OrderConnection') && !nb.types.includes('PageInfo'));
    assert.equal(nb.distance.Order, 0);
    // Two stops away, never more; a size past which it says how many it left out.
    const two = neighbourhood(schema, ['Order'], 2);
    assert.ok(two.types.includes('Address'));
    assert.equal(neighbourhood(schema, ['Order'], 2, 3).types.length, 3);
    assert.ok(neighbourhood(schema, ['Order'], 2, 3).more > 0);
  });
  it('is laid out by the SQL metro’s engine', () => {
    const nb = neighbourhood(schema, ['Order'], 2);
    const map = buildMetro(networkModel(nb));
    assert.equal(map.stations.length, nb.types.length);
    assert.ok(map.tracks.some((t) => t.child === 'gql.Order' && t.parent === 'gql.Customer' && t.name === 'customer'));
    assert.ok(map.tracks.every((t) => t.indexed));
  });
  it('finds the route with the fewest fields, the way a query goes', () => {
    const r = findRoute(schema, 'Query', 'Address');
    assert.equal(routeWords('Query', r), 'Query › orders (list) › customer › address');
    assert.deepEqual(routePath(schema, r), ['orders', 'edges', 'node', 'customer', 'address']);
    assert.deepEqual(routePath(schema, findRoute(schema, 'Customer', 'Address'), ['viewer']), ['viewer', 'address']);
    // Fields go one way: an address leads nowhere.
    assert.equal(findRoute(schema, 'Address', 'Customer'), null);
    assert.equal(findRoute(schema, 'Query', 'Nope'), null);
    const reach = reachableFrom(schema, 'Order').map((x) => x.type);
    assert.equal(reach[0], 'Customer');
    assert.ok(reach.includes('TrackingEvent'));
  });
  it('says a subgraph and its entities', () => {
    const sub = buildSchema(`type Order @key(fields: "id") { id: ID! } union _Entity = Order type _Service { sdl: String } type Query { _service: _Service! _entities(representations: [String!]!): [_Entity]! }`, { assumeValidSDL: true });
    assert.deepEqual(federationOf(sub), { subgraph: true, entities: ['Order'] });
    assert.deepEqual(federationOf(schema), { subgraph: false, entities: [] });
  });
  it('reads Apollo Router’s plan: a line per subgraph, the waves in order', () => {
    const body = {
      data: {},
      extensions: {
        apolloQueryPlan: {
          object: {
            kind: 'QueryPlan',
            node: {
              kind: 'Sequence',
              nodes: [
                { kind: 'Fetch', serviceName: 'orders', operation: '{orders{id}}' },
                {
                  kind: 'Parallel',
                  nodes: [
                    { kind: 'Flatten', path: ['orders', '@'], node: { kind: 'Fetch', serviceName: 'accounts' } },
                    { kind: 'Flatten', path: ['orders', '@'], node: { kind: 'Fetch', serviceName: 'shipping' } },
                  ],
                },
                { kind: 'Flatten', path: ['orders', '@', 'customer'], node: { kind: 'Fetch', serviceName: 'orders' } },
              ],
            },
          },
          text: 'QueryPlan { … }',
        },
      },
    };
    const plan = gatewayPlanOf(body);
    assert.equal(plan.format, 'apollo');
    assert.deepEqual(plan.subgraphs, ['orders', 'accounts', 'shipping']);
    assert.deepEqual(plan.steps.map((s) => [s.subgraph, s.wave, s.after]), [['orders', 0, []], ['accounts', 1, [0]], ['shipping', 1, [0]], ['orders', 2, [1, 2]]]);
    assert.deepEqual(plan.steps[1].path, ['orders', '@']);
    assert.equal(plan.text, 'QueryPlan { … }');
    assert.match(gatewayPlanText(plan), /^1\. orders\n2\. in parallel: accounts at orders\.@ · shipping at orders\.@\n3\. orders at orders\.@\.customer\n4 calls to 3 subgraphs, 3 changes of subgraph\.$/);
  });
  it('reads Fusion’s plans, nested and flat with dependencies', () => {
    const nested = gatewayPlanOf({ extensions: { queryPlan: { rootNode: { type: 'Sequence', nodes: [{ type: 'Resolve', subgraph: 'Accounts' }, { type: 'Parallel', nodes: [{ type: 'ResolveByKeyBatch', subgraph: 'Reviews', duration: 12 }] }] } } } });
    assert.equal(nested.format, 'fusion');
    assert.deepEqual(nested.steps.map((s) => [s.subgraph, s.wave, s.ms]), [['Accounts', 0, undefined], ['Reviews', 1, 12]]);
    const flat = gatewayPlanOf({ extensions: { fusion: { operationPlan: { nodes: [{ id: 2, type: 'Operation', schema: 'products', dependencies: [{ id: 1 }] }, { id: 1, type: 'Operation', schema: 'accounts', dependencies: [] }] } } } });
    assert.deepEqual(flat.steps.map((s) => [s.subgraph, s.wave]), [['accounts', 0], ['products', 1]]);
    assert.equal(gatewayPlanOf({ data: {} }), null);
    assert.equal(gatewayPlanOf({ extensions: { cost: 3 } }), null);
  });
});

describe('the switch between three views', () => {
  it('goes to a view, never hides one; the third replaces the one used least recently', () => {
    let s = initialViews();
    s = goTo(s, 'ticket');
    s = goTo(s, 'map');
    assert.deepEqual(s.shown, ['ticket', 'map']);
    assert.equal(s.current, 'map');
    assert.equal(goTo(s, 'map'), s);
  });
  it('folds what doesn’t fit into the switcher and keeps the places', () => {
    let s = applyPreset(initialViews(), PRESETS.find((p) => p.id === 'all'));
    assert.deepEqual(s.shown, ['map', 'ticket', 'text']);
    assert.equal(s.current, 'ticket');
    assert.deepEqual(layoutOf(s, 3).vis, ['map', 'ticket', 'text']);
    assert.equal(layoutOf(s, 3).arr, 'left');
    // 1,100 px: two of them, the current and the one used last, in their places' order.
    const two = layoutOf(s, 2);
    assert.equal(two.vis.length, 2);
    assert.ok(two.vis.includes('ticket'));
    assert.equal(two.folded.length, 1);
    assert.equal(two.arr, 'cols');
    // A folded view gone to comes on screen; the places stay three.
    const folded = two.folded[0];
    const t = goTo(s, folded, 2);
    assert.deepEqual(t.shown, ['map', 'ticket', 'text']);
    assert.ok(layoutOf(t, 2).vis.includes(folded));
    // 760 px: one at a time.
    assert.deepEqual(layoutOf(s, 1).vis, ['ticket']);
    assert.equal(capOf(700), 1);
    assert.equal(capOf(1000), 2);
    assert.equal(capOf(1400), 3);
  });
  it('Ctrl E goes back and forth; Shift+click and an edge bring a view beside', () => {
    let s = alone(initialViews());
    s = goTo(s, 'map');
    assert.equal(back(s).current, 'text');
    assert.equal(back(back(s)).current, 'map');
    let b = beside(s, 'ticket');
    assert.deepEqual(b.shown, ['ticket', 'map']);
    assert.equal(b.current, 'map');
    b = beside(b, 'text', 3, 'left');
    assert.deepEqual(b.shown, ['text', 'ticket', 'map']);
    assert.equal(b.arr3, 'cols3');
    // Three on screen and room for two: the least used one gives its place.
    const two = beside(beside(alone(initialViews()), 'ticket'), 'map', 2);
    assert.equal(two.shown.length, 2);
    assert.ok(two.shown.includes('text') && two.shown.includes('map'));
    assert.equal(beside(s, 'ticket', 1), null);
  });
  it('alone and back (Esc), 1 · 2 · 3 places, a view dropped on another, hidden back into the switcher', () => {
    let s = applyPreset(initialViews(), PRESETS.find((p) => p.id === 'all'));
    s = alone(s);
    assert.deepEqual(s.shown, ['ticket']);
    assert.ok(canRestore(s));
    s = alone(s);
    assert.deepEqual(s.shown, ['map', 'ticket', 'text']);
    assert.equal(canRestore(s), false);
    assert.deepEqual(setPlaces(alone(initialViews()), 3).shown, ['ticket', 'text', 'map']);
    assert.equal(setPlaces(s, 3, 2), s);
    assert.deepEqual(setPlaces(s, 2).shown.length, 2);
    // Dropped on a view: it takes its place, or they swap when both are on screen.
    const c = applyPreset(initialViews(), PRESETS.find((p) => p.id === 'compose'));
    const m = placeAt(c, 'map', 'text');
    assert.deepEqual(m.shown, ['ticket', 'map']);
    assert.equal(m.current, 'map');
    assert.deepEqual(placeAt(c, 'text', 'ticket').shown, ['text', 'ticket']);
    assert.deepEqual(hideView(c, 'ticket').shown, ['text']);
    assert.equal(hideView(alone(c), 'ticket'), null);
    assert.equal(nextShown(c), 'text');
  });
  it('knows the presets, saves the user’s layouts, restores lot ①’s state', () => {
    const c = applyPreset(initialViews(), PRESETS.find((p) => p.id === 'explore'));
    assert.equal(currentSignature(c), presetSignature(PRESETS.find((p) => p.id === 'explore')));
    const mine = layoutToSave(setArrangement(c, 'rows'), '  Review  ', 3, 'mine-1');
    assert.equal(mine.name, 'Review');
    assert.deepEqual(mine.views, ['map', 'ticket']);
    assert.equal(mine.arr2, 'rows');
    const back = checkLayouts([mine, { name: '', views: ['map'] }, { name: 'X', views: ['nope'] }, 'junk']);
    assert.equal(back.length, 1);
    assert.equal(applyPreset(initialViews(), back[0]).arr2, 'rows');
    const old = restoreViews({ shown: ['map', 'text'], current: 'map', mru: ['map'], layout: 'stacked' }, ['ticket', 'text']);
    assert.deepEqual(old.shown, ['text']);
    assert.equal(old.arr2, 'rows');
    assert.deepEqual(restoreViews('junk').shown, ['ticket', 'text']);
  });
  it('places the views in the grid, and reads where a dragged tab would go', () => {
    assert.deepEqual(gridOf('left', 3).areas[0], '1 / 1 / 3 / 2');
    assert.equal(gridOf('cols3', 3).columns, 3);
    assert.equal(gridOf('rows', 2).rows, 2);
    assert.deepEqual(dropTarget(10, 1000, 1, 3, 'map', ['ticket']), { kind: 'beside', side: 'left' });
    assert.deepEqual(dropTarget(990, 1000, 2, 3, 'map', ['ticket', 'text']), { kind: 'beside', side: 'right' });
    assert.deepEqual(dropTarget(990, 1000, 2, 2, 'map', ['ticket', 'text'], 'text'), { kind: 'place', view: 'text' });
    assert.equal(dropTarget(500, 1000, 2, 3, 'map', ['ticket', 'text']), null);
  });
});

describe('the tour and the coverage', () => {
  it('traces six stops from the schema, an id feeding the next', () => {
    const stops = tourOf(schema);
    assert.deepEqual(stops.map((s) => [s.id, !!s.skipped]), [['viewer', false], ['list', false], ['link', false], ['node', false], ['live', false], ['change', false]]);
    assert.match(stops[0].query, /viewer \{ id name email \}/);
    assert.match(stops[1].query, /orders\(first: 5\) \{\n {4}edges \{ node \{ id number status \} \}/);
    assert.deepEqual(stops[1].idPath, ['orders', 'edges', '*', 'node', 'id']);
    assert.match(stops[2].query, /order\(id: \$id\)[\s\S]*customer \{ id name email \}/);
    assert.equal(stops[2].needs, 'list');
    assert.deepEqual(stops[2].idPath, ['order', 'customer', 'id']);
    assert.match(stops[3].query, /\.\.\. on Customer/);
    assert.equal(stops[3].needs, 'link');
    assert.match(stops[4].query, /subscription TourWatchItLive \{\n {2}orderStatusChanged/);
    assert.equal(stops[5].kind, 'mutation');
    assert.match(stops[5].query, /addOrderNote\(orderId: \$orderId, text: \$text\)/);
    assert.equal(gentlestMutation(schema).name, 'addOrderNote');
    for (const s of stops.filter((x) => x.query)) assert.ok(parseDocument(s.query).ok, s.id);
  });
  it('fills each stop’s $id from the stop before, and never runs the mutation', () => {
    const stops = tourOf(schema);
    const data = { orders: { edges: [{ node: { id: 'O1' } }, { node: { id: 'O2' } }] } };
    const id = idFrom(data, stops[1].idPath);
    assert.equal(id, 'O1');
    assert.equal(stopReady(stops[2], {}), false);
    assert.equal(stopReady(stops[2], { list: id }), true);
    assert.deepEqual(stopVariables(stops[2], { list: id }), { id: 'O1' });
    assert.equal(stopReady(stops[5], { list: id }), false);
    assert.deepEqual(stopVariables(stops[5], { list: id }, schema), { orderId: 'O1', text: 'First visit' });
    assert.equal(idFrom({ a: [] }, ['a', '*', 'id']), null);
  });
  it('says a stop’s answer in a line', () => {
    assert.equal(summaryOf({ orders: { edges: [{ node: { id: '1', number: 'ORD-1', status: 'PAID' } }, { node: { id: '2', number: 'ORD-2', status: 'SHIPPED' } }] } }), '2 items · ORD-1 · PAID, ORD-2 · SHIPPED');
    assert.equal(summaryOf({ viewer: { id: 'u', name: 'Alex', email: 'a@b.c' } }), 'Alex · a@b.c');
    assert.equal(summaryOf({ node: { __typename: 'Customer', name: 'Léa' } }), 'a Customer · Léa');
    assert.equal(summaryOf({ order: null }), 'null');
  });
  it('skips what an unusual schema lacks, and says why', () => {
    const odd = buildSchema(`type Money { amount: Float! currency: String! } type Product { id: ID! name: String! price: Float! cost: Money supplier: Supplier } type Supplier { id: ID! name: String! country: String! } type Query { products(limit: Int, offset: Int): [Product!]! product(id: ID!): Product } type Mutation { addReview(productId: ID!, stars: Int!): Boolean! deleteProduct(id: ID!): Boolean! }`);
    const stops = tourOf(odd);
    assert.deepEqual(stops.map((s) => s.skipped ?? 'ok'), ['no viewer or me', 'ok', 'ok', 'no node', 'no subscription', 'ok']);
    assert.match(stops[1].query, /products\(limit: 5, offset: 0\) \{ id name price \}/);
    assert.match(stops[1].why, /limit and offset/);
    assert.match(stops[2].query, /product\(id: \$id\)[\s\S]*supplier \{ id name country \}/);
    assert.match(stops[5].query, /addReview/);
  });
  it('punches the coverage: root fields by kind, the types read', () => {
    const doc = parse('query { orders(first: 1) { edges { node { customer { name } ... on Order { invoice { number } } } } } }');
    const p = punchesOf(schema, doc);
    assert.deepEqual(p.fields, ['orders']);
    assert.deepEqual(p.types.sort(), ['Customer', 'Invoice', 'Order', 'OrderConnection', 'OrderEdge', 'Query']);
    let c = punch(EMPTY_COVERAGE, p);
    c = punch(c, punchesOf(schema, parse('mutation { addOrderNote(orderId: "1", text: "x") { id } }')));
    const view = coverageOf(schema, c);
    assert.deepEqual(view.lines.map((l) => [l.kind, l.done, l.total]), [['query', 1, 4], ['mutation', 1, 4], ['subscription', 0, 1]]);
    assert.deepEqual(view.lines[0].left, ['viewer', 'order', 'node']);
    assert.ok(view.types.seen >= 6 && view.types.total > view.types.seen);
    assert.deepEqual(checkCoverage({ query: ['a', 3], types: 'x' }), { query: ['a'], mutation: [], subscription: [], types: [] });
  });
});

describe('a schema that changes', () => {
  const before = buildSchema(`type Customer { name: String! email: String! } enum OrderStatus { PAID SHIPPED } type Order { number: String! shippingLabel: String status: OrderStatus! customer: Customer! } type Query { order(id: ID!): Order }`);
  const after = buildSchema(`type Customer { name: String! email: String } enum OrderStatus { PAID SHIPPED ON_HOLD } type Warehouse { name: String! } type Order { number: String! status: OrderStatus! customer: Customer! giftMessage: String } type Query { order(id: ID!): Order warehouses: [Warehouse!]! }`);
  const saved = [
    { name: 'Labels to print', query: 'query { order(id: "1") { number shippingLabel } }' },
    { name: 'Customer 360', query: 'query { order(id: "1") { customer { name email } } }' },
    { name: 'Status board', query: 'query { order(id: "1") { status } }' },
  ];
  it('says what changed since the last read, breaking first, and the saved operations it touches', () => {
    const d = diffSchemas(before, after, saved);
    assert.equal(d.changes[0].severity, 'breaking');
    assert.ok(d.changes.some((c) => c.severity === 'breaking' && c.on === 'Order.shippingLabel' && c.saved.includes('Labels to print')));
    assert.ok(d.changes.some((c) => c.severity === 'breaking' && c.on === 'Customer.email' && c.saved.includes('Customer 360')));
    assert.ok(d.changes.some((c) => c.severity === 'dangerous' && c.on === 'OrderStatus' && c.saved.includes('Status board')));
    assert.ok(d.changes.some((c) => c.severity === 'safe' && c.what === 'Order.giftMessage was added.'));
    assert.ok(d.changes.some((c) => c.severity === 'safe' && c.what === 'Warehouse was added.'));
    assert.ok(!d.changes.some((c) => c.what === 'Warehouse.name was added.'));
    assert.deepEqual(d.willFail, ['Labels to print']);
    assert.deepEqual(d.mayMisbehave.sort(), ['Customer 360', 'Status board']);
    assert.equal(diffWords(d), `${d.counts.breaking} breaking, ${d.counts.dangerous} dangerous, ${d.counts.safe} safe`);
    assert.equal(savedWords(d), 'One of your saved operations will fail; 2 may misbehave.');
    assert.equal(diffWords(diffSchemas(before, before)), 'nothing changed');
  });
  it('compares DEV with PROD: what would reach PROD, and a drift kept apart', () => {
    const d = driftOf(after, before);
    assert.ok(d.changes.some((c) => c.on === 'Order.giftMessage' && c.side === 'here'));
    assert.ok(d.changes.some((c) => c.on === 'Order.shippingLabel' && c.side === 'twin'));
    assert.ok(d.drift >= 1);
  });
  it('reads the fields an API refused, and fingerprints a reading', () => {
    assert.deepEqual(refusedFields(['Cannot query field "giftMessage" on type "Order".', 'other']), ['Order.giftMessage']);
    assert.equal(subjectOf('Order.shippingLabel was removed.'), 'Order.shippingLabel');
    assert.equal(sdlHash('a'), sdlHash('a'));
    assert.notEqual(sdlHash('a'), sdlHash('b'));
  });
});
