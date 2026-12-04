// The Model (lot 4, 12A): the changes between two schemas, their risks, the script by engine,
// the migration files and a .sql file imported (src/shared/sqlModel.ts, sqlDdlImport.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  alignChanges,
  applyChange,
  checkModelChanges,
  diffModels,
  migrationFiles,
  nextFlywayVersion,
  planMigration,
  revertChange,
  typeChange,
} from '../src/shared/sqlModel.ts';
import { importDdl } from '../src/shared/sqlDdlImport.ts';

const orders = (engine) => ({
  schema: engine === 'postgres' ? 'public' : 'dbo',
  name: engine === 'postgres' ? 'orders' : 'Orders',
  columns: [
    { name: 'Id', type: engine === 'postgres' ? 'bigint' : 'int', nullable: false, identity: true },
    { name: 'Status', type: engine === 'postgres' ? 'text' : 'nvarchar(20)', nullable: false, default: engine === 'postgres' ? "'new'::text" : "N'New'" },
    { name: 'ShippedAt', type: engine === 'postgres' ? 'timestamptz' : 'datetime2', nullable: true },
    { name: 'Details', type: engine === 'postgres' ? 'jsonb' : 'nvarchar(max)', nullable: true },
    { name: 'Quantity', type: engine === 'postgres' ? 'integer' : 'int', nullable: false },
  ],
  primaryKey: { name: 'PK_Orders', columns: ['Id'] },
  indexes: [],
  foreignKeys: [],
  rows: 1_200_000,
});
const model = (engine) => ({ engine, tables: [orders(engine)] });
const facts = (engine, extra = {}) => ({ rows: { [engine === 'postgres' ? 'public.orders' : 'dbo.Orders']: 1_200_000 }, nulls: {}, online: true, metadataDefaults: true, ...extra });

function edited(engine, fn) {
  const m = JSON.parse(JSON.stringify(model(engine)));
  fn(m.tables[0]);
  return m;
}

describe('diffModels', () => {
  it('finds added, changed and dropped columns', () => {
    const to = edited('sqlserver', (t) => {
      t.columns.push({ name: 'RefundedAt', type: 'datetime2', nullable: true });
      t.columns = t.columns.filter((c) => c.name !== 'Details');
      t.columns.find((c) => c.name === 'Quantity').type = 'bigint';
    });
    const kinds = diffModels(model('sqlserver'), to).map((c) => `${c.kind}:${c.column?.name ?? c.column ?? c.to?.name}`);
    assert.deepEqual(kinds.sort(), ['addColumn:RefundedAt', 'alterColumn:Quantity', 'dropColumn:Details']);
  });

  it('sees no change in a default written in parentheses', () => {
    const to = edited('sqlserver', (t) => {
      t.columns[1].default = "((N'New'))";
    });
    assert.deepEqual(diffModels(model('sqlserver'), to), []);
  });

  it('adds a new table, then its keys', () => {
    const to = model('sqlserver');
    to.tables.push({ schema: 'dbo', name: 'Refunds', columns: [{ name: 'Id', type: 'int', nullable: false }, { name: 'OrderId', type: 'int', nullable: false }], primaryKey: { name: 'PK_Refunds', columns: ['Id'] }, indexes: [], foreignKeys: [{ name: 'FK_Refunds_Orders', columns: ['OrderId'], refSchema: 'dbo', refTable: 'Orders', refColumns: ['Id'] }] });
    assert.deepEqual(diffModels(model('sqlserver'), to).map((c) => c.kind), ['addTable', 'addForeignKey']);
  });
});

describe('risks', () => {
  it('a nullable column without default is instant', () => {
    const p = planMigration('sqlserver', [{ kind: 'addColumn', schema: 'dbo', table: 'Orders', column: { name: 'RefundedAt', type: 'datetime2', nullable: true } }], facts('sqlserver'));
    assert.equal(p.steps[0].risk, 'instant');
    assert.match(p.inside[0], /^ALTER TABLE \[dbo\]\.\[Orders\] ADD \[RefundedAt\] datetime2 NULL;$/);
  });

  it('a NOT NULL column without default fails on a table with rows', () => {
    const p = planMigration('postgres', [{ kind: 'addColumn', schema: 'public', table: 'orders', column: { name: 'channel', type: 'text', nullable: false } }], facts('postgres'));
    assert.equal(p.steps[0].risk, 'fail');
  });

  it('int → bigint rewrites the table, a longer varchar does not', () => {
    const from = { name: 'Quantity', type: 'int', nullable: false };
    const p = planMigration('sqlserver', [{ kind: 'alterColumn', schema: 'dbo', table: 'Orders', from, to: { ...from, type: 'bigint' } }], facts('sqlserver'));
    assert.equal(p.steps[0].risk, 'rewrite');
    assert.match(p.steps[0].text, /1\.2 M rows/);
    assert.equal(typeChange('sqlserver', 'nvarchar(20)', 'nvarchar(40)'), 'widen');
    assert.equal(typeChange('postgres', 'character varying(20)', 'text'), 'widen');
    assert.equal(typeChange('sqlserver', 'nvarchar(40)', 'nvarchar(20)'), 'narrow');
  });

  it('NOT NULL fails where rows have NULL, and says how many', () => {
    const from = { name: 'ShippedAt', type: 'datetime2', nullable: true };
    const p = planMigration('sqlserver', [{ kind: 'alterColumn', schema: 'dbo', table: 'Orders', from, to: { ...from, nullable: false } }], facts('sqlserver', { nulls: { 'dbo.Orders.ShippedAt': 312 } }));
    assert.equal(p.steps[0].risk, 'fail');
    assert.match(p.steps[0].text, /312 rows have no ShippedAt/);
  });

  it('dropping a column loses data', () => {
    const p = planMigration('postgres', [{ kind: 'dropColumn', schema: 'public', table: 'orders', column: 'Details' }], facts('postgres'));
    assert.equal(p.steps[0].risk, 'loss');
  });
});

describe('the script by engine', () => {
  const index = { name: 'IX_Orders_Status', columns: ['Status'], unique: false };

  it('PostgreSQL: one transaction, CONCURRENTLY after it', () => {
    const p = planMigration('postgres', [
      { kind: 'addIndex', schema: 'public', table: 'orders', index },
      { kind: 'addColumn', schema: 'public', table: 'orders', column: { name: 'refunded_at', type: 'timestamptz', nullable: true } },
    ], facts('postgres'));
    assert.equal(p.inside.length, 1);
    assert.equal(p.after[0], 'CREATE INDEX CONCURRENTLY "IX_Orders_Status" ON public.orders ("Status");');
    assert.ok(p.script.startsWith('BEGIN;\nALTER TABLE public.orders ADD COLUMN refunded_at timestamptz;\nCOMMIT;'));
    assert.equal(p.steps.find((s) => s.change.kind === 'addIndex').risk, 'online');
  });

  it('SQL Server: XACT_ABORT, ONLINE = ON after COMMIT where the edition can', () => {
    const p = planMigration('sqlserver', [{ kind: 'addIndex', schema: 'dbo', table: 'Orders', index }], facts('sqlserver'));
    assert.match(p.after[0], /WITH \(ONLINE = ON\);$/);
    const standard = planMigration('sqlserver', [{ kind: 'addIndex', schema: 'dbo', table: 'Orders', index }], facts('sqlserver', { online: false }));
    assert.equal(standard.after.length, 0);
    assert.equal(standard.steps[0].risk, 'rewrite');
  });

  it('a foreign key on a large table goes in two steps', () => {
    const key = { name: 'FK_Orders_Customers', columns: ['CustomerId'], refSchema: 'dbo', refTable: 'Customers', refColumns: ['Id'] };
    const ss = planMigration('sqlserver', [{ kind: 'addForeignKey', schema: 'dbo', table: 'Orders', key }], facts('sqlserver'));
    assert.match(ss.inside[0], /WITH NOCHECK ADD CONSTRAINT/);
    assert.match(ss.after[0], /WITH CHECK CHECK CONSTRAINT \[FK_Orders_Customers\]/);
    const pg = planMigration('postgres', [{ kind: 'addForeignKey', schema: 'public', table: 'orders', key }], facts('postgres'));
    assert.match(pg.inside[0], /NOT VALID;$/);
    assert.match(pg.after[0], /VALIDATE CONSTRAINT "FK_Orders_Customers";$/);
    const small = planMigration('postgres', [{ kind: 'addForeignKey', schema: 'public', table: 'orders', key }], facts('postgres', { rows: { 'public.orders': 40 } }));
    assert.equal(small.after.length, 0);
  });

  it('SQL Server drops a column’s default constraint first, by its column', () => {
    const p = planMigration('sqlserver', [{ kind: 'dropColumn', schema: 'dbo', table: 'Orders', column: 'Status' }], facts('sqlserver'));
    assert.match(p.inside[0], /sys\.default_constraints/);
    assert.equal(p.inside[1], 'ALTER TABLE [dbo].[Orders] DROP COLUMN [Status];');
  });

  it('new tables come before the keys between them', () => {
    const a = { schema: 'dbo', name: 'A', columns: [{ name: 'Id', type: 'int', nullable: false }, { name: 'BId', type: 'int', nullable: true }], primaryKey: { name: 'PK_A', columns: ['Id'] }, indexes: [], foreignKeys: [{ name: 'FK_A_B', columns: ['BId'], refSchema: 'dbo', refTable: 'B', refColumns: ['Id'] }] };
    const b = { schema: 'dbo', name: 'B', columns: [{ name: 'Id', type: 'int', nullable: false }], primaryKey: { name: 'PK_B', columns: ['Id'] }, indexes: [], foreignKeys: [] };
    const p = planMigration('sqlserver', [{ kind: 'addTable', table: a }, { kind: 'addTable', table: b }], facts('sqlserver'));
    assert.match(p.inside[2], /ADD CONSTRAINT \[FK_A_B\]/);
    assert.ok(p.inside.slice(0, 2).every((s) => s.startsWith('CREATE TABLE')));
  });
});

describe('DEV ↔ PROD', () => {
  it('never takes a drift by default', () => {
    const prod = edited('postgres', (t) => {
      t.columns.push({ name: 'legacy_ref', type: 'text', nullable: true });
    });
    const dev = edited('postgres', (t) => {
      t.columns.push({ name: 'refunded_at', type: 'timestamptz', nullable: true });
    });
    const out = alignChanges(prod, dev);
    assert.deepEqual(out.map((x) => [x.change.kind, x.drift]), [['addColumn', false], ['dropColumn', true]]);
  });

  it('a changed index dropped to be added again is no drift', () => {
    const prod = edited('postgres', (t) => {
      t.indexes.push({ name: 'ix', columns: ['Status'], unique: false });
    });
    const dev = edited('postgres', (t) => {
      t.indexes.push({ name: 'ix', columns: ['Status', 'Id'], unique: false });
    });
    assert.ok(alignChanges(prod, dev).every((x) => !x.drift));
  });
});

describe('the ticket', () => {
  it('takes one change back, the others stay', () => {
    const base = model('sqlserver');
    let m = applyChange(base, { kind: 'addColumn', schema: 'dbo', table: 'Orders', column: { name: 'A', type: 'int', nullable: true } });
    m = applyChange(m, { kind: 'dropColumn', schema: 'dbo', table: 'Orders', column: 'Details' });
    const changes = diffModels(base, m);
    const back = revertChange(m, base, changes.find((c) => c.kind === 'dropColumn'));
    assert.deepEqual(diffModels(base, back).map((c) => c.kind), ['addColumn']);
    assert.deepEqual(back.tables[0].columns.map((c) => c.name), ['Id', 'Status', 'ShippedAt', 'Details', 'Quantity', 'A']);
  });

  it('refuses SQL where a type or a default goes', () => {
    assert.throws(() => checkModelChanges([{ kind: 'addColumn', schema: 'dbo', table: 'T', column: { name: 'x', type: 'int; DROP TABLE t', nullable: true } }]), /isn’t a type/);
    assert.throws(() => checkModelChanges([{ kind: 'addColumn', schema: 'dbo', table: 'T', column: { name: 'x', type: 'int', nullable: true, default: "0; DROP TABLE t" } }]), /no ;/);
    assert.equal(checkModelChanges([{ kind: 'addColumn', schema: 'dbo', table: 'T', column: { name: 'x', type: 'decimal(10, 2)', nullable: false, default: "'a;b'" } }])[0].column.default, "'a;b'");
  });
});

describe('migration files', () => {
  const plan = planMigration('postgres', [
    { kind: 'addColumn', schema: 'public', table: 'orders', column: { name: 'refunded_at', type: 'timestamptz', nullable: true } },
    { kind: 'addIndex', schema: 'public', table: 'orders', index: { name: 'orders_status_idx', columns: ['Status'], unique: false } },
  ], facts('postgres'));
  const at = new Date(2026, 10, 17, 9, 30, 0);

  it('Flyway: the next version, what can’t run in a transaction apart with its .conf', () => {
    assert.equal(nextFlywayVersion(['41', '42', '41.2']), '43');
    const files = migrationFiles(plan, 'flyway', { title: 'Refunds and quantity', folder: 'db/migration/', version: '43', at });
    assert.deepEqual(files.map((f) => f.path), ['db/migration/V43__refunds_and_quantity.sql', 'db/migration/V43.1__refunds_and_quantity_online.sql', 'db/migration/V43.1__refunds_and_quantity_online.sql.conf']);
    assert.ok(!files[0].text.includes('BEGIN;'));
    assert.equal(files[2].text, 'executeInTransaction=false\n');
  });

  it('Liquibase: formatted SQL, a changeset per part', () => {
    const [f] = migrationFiles(plan, 'liquibase', { title: 'Refunds', folder: '', at });
    assert.ok(f.text.startsWith('--liquibase formatted sql'));
    assert.match(f.text, /--changeset ridestack:20261117093000-2 runInTransaction:false/);
  });
});

describe('a .sql file imported', () => {
  it('reads SQL Server tables, keys, defaults and indexes', () => {
    const { model: m, skipped } = importDdl(
      'sqlserver',
      `CREATE TABLE [dbo].[Customers] (
  [Id] int IDENTITY(1,1) NOT NULL CONSTRAINT PK_Customers PRIMARY KEY,
  [Name] nvarchar(120) NOT NULL,
  [Country] char(2) NULL DEFAULT ('FR')
);
GO
CREATE TABLE dbo.Orders (
  OrderId int NOT NULL,
  CustomerId int NOT NULL REFERENCES dbo.Customers (Id) ON DELETE CASCADE,
  Total decimal(10, 2) NOT NULL DEFAULT 0,
  CONSTRAINT PK_Orders PRIMARY KEY CLUSTERED (OrderId)
);
CREATE NONCLUSTERED INDEX IX_Orders_CustomerId ON dbo.Orders (CustomerId) INCLUDE (Total);
CREATE VIEW dbo.V AS SELECT 1 AS x;`,
    );
    assert.equal(m.tables.length, 2);
    const c = m.tables[0];
    assert.deepEqual(c.primaryKey, { name: 'PK_Customers', columns: ['Id'] });
    assert.equal(c.columns[0].identity, true);
    assert.equal(c.columns[2].default, "'FR'");
    const o = m.tables[1];
    assert.equal(o.columns[2].type, 'decimal(10,2)');
    assert.deepEqual(o.foreignKeys[0], { name: 'FK_Orders_Customers', columns: ['CustomerId'], refSchema: 'dbo', refTable: 'Customers', refColumns: ['Id'], onDelete: 'CASCADE' });
    assert.deepEqual(o.indexes[0], { name: 'IX_Orders_CustomerId', columns: ['CustomerId'], include: ['Total'], unique: false });
    assert.equal(skipped.length, 1);
  });

  it('reads PostgreSQL identity, serial and NOT VALID keys', () => {
    const { model: m } = importDdl(
      'postgres',
      `create table public.refunds (
  refund_id bigint generated always as identity primary key,
  payment_id bigint not null,
  reason text,
  created_at timestamptz not null default now()
);
create table tags (id serial primary key, name character varying(40) unique);
alter table public.refunds add constraint refunds_payment_id_fkey foreign key (payment_id) references public.payments (payment_id) not valid;`,
    );
    const r = m.tables[0];
    assert.equal(r.columns[0].identity, true);
    assert.equal(r.columns[3].default, 'now()');
    assert.equal(r.foreignKeys[0].refTable, 'payments');
    const t = m.tables[1];
    assert.equal(t.schema, 'public');
    assert.deepEqual(t.columns[0], { name: 'id', type: 'integer', nullable: false, identity: true });
    assert.equal(t.columns[1].type, 'character varying(40)');
    assert.equal(t.indexes[0].unique, true);
  });
});
