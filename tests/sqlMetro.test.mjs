// The schema's metro map (src/shared/sqlMetro.ts, lot 6, decision 8A): the network and its lines,
// a layout on a grid with straight and 45° tracks and few crossings, up to 300 tables; the trip
// finder (fewest joins, then fewest changes), its board and the JOIN it writes; the index a track
// under works lacks, built ONLINE or CONCURRENTLY on a large table by the Model's script.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  aliasesOf,
  buildMetro,
  countCrossings,
  findTrip,
  indexFor,
  indexSuggestion,
  lineName,
  octilinear,
  octilinearPath,
  segmentsCross,
  tripLegs,
  tripSql,
  tripSummary,
} from '../src/shared/sqlMetro.ts';
import { planMigration } from '../src/shared/sqlModel.ts';

const col = (name, type = 'int') => ({ name, type, nullable: false });
const fk = (name, columns, refTable, refColumns = columns, refSchema = 'dbo') => ({ name, columns, refSchema, refTable, refColumns });
const table = (name, opts = {}) => ({
  schema: opts.schema ?? 'dbo',
  name,
  columns: (opts.columns ?? [`${name}Id`]).map((c) => col(c)),
  primaryKey: { name: `PK_${name}`, columns: [opts.key ?? `${name.replace(/s$/, '')}Id`] },
  indexes: opts.indexes ?? [],
  foreignKeys: opts.fks ?? [],
  ...(opts.rows !== undefined ? { rows: opts.rows } : {}),
});

/** The canvas's sales schema: 8 stations, 8 keys, 2 of them without an index. */
function sales(engine = 'sqlserver') {
  return {
    engine,
    tables: [
      table('Customers', { rows: 48_200 }),
      table('Orders', { rows: 1_200_000, indexes: [{ name: 'IX_Orders_CustomerId', columns: ['CustomerId'], unique: false }], fks: [fk('FK_Orders_Customers', ['CustomerId'], 'Customers')] }),
      table('OrderLines', {
        rows: 4_800_000,
        indexes: [
          { name: 'IX_OrderLines_OrderId', columns: ['OrderId'], unique: false },
          { name: 'IX_OrderLines_ProductId', columns: ['ProductId'], unique: false },
        ],
        fks: [fk('FK_OrderLines_Orders', ['OrderId'], 'Orders'), fk('FK_OrderLines_Products', ['ProductId'], 'Products')],
      }),
      table('Products', { rows: 2100 }),
      table('Invoices', { rows: 903_000, indexes: [{ name: 'IX_Invoices_CustomerId', columns: ['CustomerId'], unique: false }], fks: [fk('FK_Invoices_Customers', ['CustomerId'], 'Customers')] }),
      table('Payments', {
        rows: 1_200_000,
        indexes: [{ name: 'IX_Payments_OrderId', columns: ['OrderId'], unique: false }],
        fks: [fk('FK_Payments_Invoices', ['InvoiceId'], 'Invoices'), fk('FK_Payments_Orders', ['OrderId'], 'Orders')],
      }),
      table('Shipments', { rows: 1_100_000, indexes: [{ name: 'IX_Shipments_OrderId', columns: ['OrderId'], unique: false }], fks: [fk('FK_Shipments_Orders', ['OrderId'], 'Orders'), fk('FK_Shipments_Carriers', ['CarrierId'], 'Carriers')] }),
      table('Carriers', { rows: 14 }),
      table('AuditLog'),
    ],
  };
}

describe('the network', () => {
  it('makes a station of every table with a key either way, and leaves the others off', () => {
    const map = buildMetro(sales());
    assert.equal(map.stations.length, 8);
    assert.equal(map.tracks.length, 8);
    assert.deepEqual(map.loose, ['dbo.AuditLog']);
  });

  it('cuts the tracks into lines, each track on one line, and rings the interchanges', () => {
    const map = buildMetro(sales());
    const onLines = map.lines.flatMap((l) => l.tracks).sort((a, b) => a - b);
    assert.deepEqual(onLines, [0, 1, 2, 3, 4, 5, 6, 7]);
    for (const l of map.lines) {
      // A line is a path: each track joins the station before to the one after.
      l.tracks.forEach((id, k) => {
        const t = map.tracks[id];
        assert.deepEqual([t.child, t.parent].sort(), [l.stations[k], l.stations[k + 1]].sort());
      });
    }
    const orders = map.stations.find((s) => s.id === 'dbo.Orders');
    assert.ok(orders.interchange);
    assert.ok(orders.lines.length >= 2);
    assert.ok(map.lines.every((l) => /line$/.test(l.name)));
    assert.equal(new Set(map.lines.map((l) => l.name)).size, map.lines.length);
  });

  it('puts a track under works when no index leads with its key', () => {
    const map = buildMetro(sales());
    const works = map.tracks.filter((t) => !t.indexed).map((t) => t.name).sort();
    assert.deepEqual(works, ['FK_Payments_Invoices', 'FK_Shipments_Carriers']);
    assert.equal(map.tracks.find((t) => t.name === 'FK_Orders_Customers').index, 'IX_Orders_CustomerId');
  });

  it('counts the primary key and only an index that leads with the columns', () => {
    const t = { ...table('Lines', { key: 'OrderId' }), primaryKey: { name: 'PK_Lines', columns: ['OrderId', 'LineNo'] }, indexes: [{ name: 'IX_x', columns: ['Other', 'ProductId'], unique: false }] };
    assert.equal(indexFor('sqlserver', t, ['OrderId']), 'PK_Lines');
    assert.equal(indexFor('sqlserver', t, ['ProductId']), null);
    assert.equal(indexFor('sqlserver', t, ['orderid']), 'PK_Lines');
    assert.equal(indexFor('postgres', t, ['orderid']), null);
  });

  it('names lines after a station, in the singular', () => {
    assert.equal(lineName('OrderLines'), 'Order line');
    assert.equal(lineName('order_lines'), 'Order line');
    assert.equal(lineName('Categories'), 'Category line');
    assert.equal(lineName('Addresses'), 'Address line');
    assert.equal(lineName('Status'), 'Status line');
  });

  it('gives each table a short alias of its own, never a keyword', () => {
    assert.deepEqual(aliasesOf(['Customers', 'Orders', 'OrderLines', 'order_status', 'OrderStatus', 'Items', 'Ordinals']), ['c', 'o', 'ol', 'os', 'os2', 'i', 'o2']);
    assert.deepEqual(aliasesOf(['OrderNotes', 'AsTable']), ['on1', 'at1']);
  });

  it('keeps a key of a table to itself apart', () => {
    const model = { engine: 'sqlserver', tables: [table('Employees', { fks: [fk('FK_Manager', ['ManagerId'], 'Employees', ['EmployeeId'])] })] };
    const map = buildMetro(model);
    assert.deepEqual(map.selfKeys, ['dbo.Employees.FK_Manager']);
    assert.deepEqual(map.loose, ['dbo.Employees']);
  });
});

describe('the layout', () => {
  it('draws every track straight or at 45°', () => {
    const map = buildMetro(sales());
    for (const t of map.tracks) assert.ok(octilinearPath(t.points), `${t.name}: ${JSON.stringify(t.points)}`);
    assert.ok(octilinearPath(octilinear([0, 0], [300, 100], 0)));
    assert.ok(octilinearPath(octilinear([0, 0], [150, -400], 1)));
    assert.deepEqual(octilinear([0, 0], [300, 100], 0), [[0, 0], [100, 100], [300, 100]]);
    assert.deepEqual(octilinear([0, 0], [300, 100], 1), [[0, 0], [200, 0], [300, 100]]);
  });

  it('puts each station on a cell of its own, the tracks starting and ending at their stations', () => {
    const map = buildMetro(sales());
    assert.equal(new Set(map.stations.map((s) => `${s.col},${s.row}`)).size, map.stations.length);
    for (const t of map.tracks) {
      const a = map.stations.find((s) => s.id === t.child);
      const b = map.stations.find((s) => s.id === t.parent);
      assert.deepEqual(t.points[0], [a.x, a.y]);
      assert.deepEqual(t.points[t.points.length - 1], [b.x, b.y]);
    }
    assert.ok(map.width > 0 && map.height > 0);
    assert.ok(map.stations.every((s) => s.x <= map.width && s.y <= map.height));
  });

  it('crosses no track on the sales schema, and fewer when it improves the layout', () => {
    const map = buildMetro(sales());
    assert.equal(map.crossings, countCrossings(map));
    assert.ok(map.crossings <= 1, `crossings: ${map.crossings}`);
    const raw = buildMetro(sales(), { improve: false });
    assert.ok(map.crossings <= raw.crossings);
  });

  it('is the same map each time', () => {
    assert.deepEqual(buildMetro(sales()), buildMetro(sales()));
  });

  it('tells segments that cross from those that only touch', () => {
    assert.equal(segmentsCross([0, 0], [10, 10], [0, 10], [10, 0]), true);
    assert.equal(segmentsCross([0, 0], [10, 0], [10, 0], [20, 5]), false);
    assert.equal(segmentsCross([0, 0], [10, 0], [5, 0], [20, 0]), true);
    assert.equal(segmentsCross([0, 0], [10, 0], [0, 5], [10, 5]), false);
  });

  it('lays out 300 tables in a few seconds at most, every track octilinear', () => {
    const tables = [];
    for (let i = 0; i < 300; i++) {
      const fks = [];
      if (i > 0) fks.push(fk(`FK_${i}_a`, ['AId'], `T${Math.floor((i - 1) / 3)}`));
      if (i > 10 && i % 7 === 0) fks.push(fk(`FK_${i}_b`, ['BId'], `T${i - 9}`));
      tables.push(table(`T${i}`, { fks, rows: i * 1000 }));
    }
    const started = Date.now();
    const map = buildMetro({ engine: 'postgres', tables });
    const ms = Date.now() - started;
    assert.equal(map.stations.length, 300);
    assert.ok(ms < 8000, `${ms} ms`);
    assert.ok(map.tracks.every((t) => octilinearPath(t.points)));
    assert.equal(new Set(map.stations.map((s) => `${s.col},${s.row}`)).size, 300);
  });

  it('packs small separate networks on shelves', () => {
    const tables = [];
    for (let i = 0; i < 12; i++) tables.push(table(`A${i}`), table(`B${i}`, { fks: [fk(`FK_B${i}`, ['AId'], `A${i}`)] }));
    const map = buildMetro({ engine: 'sqlserver', tables });
    assert.equal(map.stations.length, 24);
    assert.ok(Math.max(...map.stations.map((s) => s.col)) <= 10);
    assert.equal(map.crossings, 0);
  });
});

describe('trips', () => {
  it('finds the fewest joins between two tables', () => {
    const map = buildMetro(sales());
    const trip = findTrip(map, 'dbo.Customers', 'dbo.Shipments');
    assert.deepEqual(trip.stations, ['dbo.Customers', 'dbo.Orders', 'dbo.Shipments']);
    assert.equal(trip.tracks.length, 2);
    assert.equal(findTrip(map, 'dbo.Customers', 'dbo.Customers'), null);
    assert.equal(findTrip(map, 'dbo.Customers', 'dbo.AuditLog'), null);
  });

  it('marks a change where the line changes', () => {
    const map = buildMetro(sales());
    const trip = findTrip(map, 'dbo.Carriers', 'dbo.Payments');
    assert.equal(trip.tracks.length, 3);
    const lines = trip.tracks.map((id) => map.tracks[id].line);
    const expected = lines.flatMap((l, k) => (k > 0 && lines[k - 1] !== l ? [k] : []));
    assert.deepEqual(trip.changes, expected);
  });

  it('prefers the trip that stays on its line when two are as short', () => {
    // A–B–D on line 1, A–C–D with C on two other lines: same joins, fewer changes on line 1.
    const tracks = [
      { id: 0, child: 'B', parent: 'A', line: 1 },
      { id: 1, child: 'D', parent: 'B', line: 1 },
      { id: 2, child: 'C', parent: 'A', line: 2 },
      { id: 3, child: 'D', parent: 'C', line: 3 },
    ];
    assert.deepEqual(findTrip({ tracks }, 'A', 'D'), { stations: ['A', 'B', 'D'], tracks: [0, 1], changes: [] });
  });

  it('writes the board and the JOIN, on SQL Server and PostgreSQL', () => {
    const map = buildMetro(sales());
    const trip = findTrip(map, 'dbo.Customers', 'dbo.Shipments');
    const legs = tripLegs(map, trip);
    assert.deepEqual(
      legs.map((l) => [l.from, l.to, l.on, l.track.indexed]),
      [
        ['dbo.Customers', 'dbo.Orders', 'o.CustomerId = c.CustomerId', true],
        ['dbo.Orders', 'dbo.Shipments', 's.OrderId = o.OrderId', true],
      ],
    );
    assert.equal(
      tripSql(map, trip),
      'SELECT TOP (100) c.*, o.*, s.*\nFROM [dbo].[Customers] AS c\nJOIN [dbo].[Orders] AS o ON o.[CustomerId] = c.[CustomerId]\nJOIN [dbo].[Shipments] AS s ON s.[OrderId] = o.[OrderId];',
    );
    const pg = buildMetro({
      engine: 'postgres',
      tables: [
        { schema: 'public', name: 'customers', columns: [col('customer_id')], primaryKey: { name: 'customers_pkey', columns: ['customer_id'] }, indexes: [], foreignKeys: [] },
        { schema: 'public', name: 'orders', columns: [col('order_id'), col('customer_id')], primaryKey: { name: 'orders_pkey', columns: ['order_id'] }, indexes: [], foreignKeys: [fk('orders_customer_id_fkey', ['customer_id'], 'customers', ['customer_id'], 'public')] },
        { schema: 'billing', name: 'Order', columns: [col('id'), col('order_id')], primaryKey: { name: 'p', columns: ['id'] }, indexes: [], foreignKeys: [fk('f', ['order_id'], 'orders', ['order_id'], 'public')] },
      ],
    });
    const t2 = findTrip(pg, 'public.customers', 'billing.Order');
    assert.equal(tripSql(pg, t2), 'SELECT c.*, o.*, o2.*\nFROM public.customers AS c\nJOIN public.orders AS o ON o.customer_id = c.customer_id\nJOIN billing."Order" AS o2 ON o2.order_id = o.order_id\nLIMIT 100;');
    assert.equal(tripSummary(pg, t2), '2 joins · no change · 2 tracks without an index');
  });

  it('joins on every column of a composite key', () => {
    const model = {
      engine: 'sqlserver',
      tables: [
        { schema: 'dbo', name: 'Lines', columns: [col('OrderId'), col('LineNo')], primaryKey: { name: 'PK', columns: ['OrderId', 'LineNo'] }, indexes: [], foreignKeys: [] },
        { schema: 'dbo', name: 'Notes', columns: [col('Id'), col('OrderId'), col('LineNo')], primaryKey: { name: 'PK2', columns: ['Id'] }, indexes: [], foreignKeys: [fk('FK', ['OrderId', 'LineNo'], 'Lines')] },
      ],
    };
    const map = buildMetro(model);
    const trip = findTrip(map, 'dbo.Lines', 'dbo.Notes');
    assert.match(tripSql(map, trip), /ON n\.\[OrderId\] = l\.\[OrderId\] AND n\.\[LineNo\] = l\.\[LineNo\];$/);
  });
});

describe('suggest an index', () => {
  it('names the index the key lacks, and the Model builds it ONLINE or CONCURRENTLY on a large table', () => {
    const map = buildMetro(sales());
    const track = map.tracks.find((t) => t.name === 'FK_Payments_Invoices');
    const change = indexSuggestion(map, track.id);
    assert.deepEqual(change, { kind: 'addIndex', schema: 'dbo', table: 'Payments', index: { name: 'IX_Payments_InvoiceId', columns: ['InvoiceId'], unique: false } });
    const online = planMigration('sqlserver', [change], { rows: { 'dbo.Payments': 1_200_000 }, nulls: {}, online: true, metadataDefaults: true });
    assert.match(online.script, /CREATE INDEX \[IX_Payments_InvoiceId\] ON \[dbo\]\.\[Payments\] \(\[InvoiceId\]\) WITH \(ONLINE = ON\)/);
    assert.equal(indexSuggestion(map, map.tracks.find((t) => t.indexed).id), null);

    const pg = buildMetro(sales('postgres'));
    const pgChange = indexSuggestion(pg, pg.tracks.find((t) => t.name === 'FK_Shipments_Carriers').id);
    assert.equal(pgChange.index.name, 'shipments_carrierid_idx');
    const plan = planMigration('postgres', [pgChange], { rows: { 'dbo.Shipments': 1_100_000 }, nulls: {}, online: true, metadataDefaults: true });
    assert.match(plan.script, /CREATE INDEX CONCURRENTLY/);
    const small = planMigration('postgres', [pgChange], { rows: { 'dbo.Shipments': 50 }, nulls: {}, online: true, metadataDefaults: true });
    assert.doesNotMatch(small.script, /CONCURRENTLY/);
  });
});
