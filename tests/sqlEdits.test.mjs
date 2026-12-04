// The ticket of edits (src/shared/sqlPaging.ts, lot 2): statements by key and version, the
// return ticket, Copy as INSERT, and the cells merged into the ticket.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildEdit,
  buildLockRead,
  insertScript,
  notEditable,
  returnTicket,
  ticketScript,
  withCellChange,
  withDeletes,
} from '../src/shared/sqlPaging.ts';

const ss = {
  kind: 'table',
  schema: 'dbo',
  name: 'Orders',
  columns: [
    { name: 'Id', type: 'int', dataType: 'int', nullable: false, identity: true, primaryKey: 1 },
    { name: 'Status', type: 'nvarchar(20)', dataType: 'nvarchar', nullable: false },
    { name: 'Total', type: 'decimal(12,2)', dataType: 'decimal', nullable: true },
    { name: 'PlacedAt', type: 'datetime2(3)', dataType: 'datetime2', nullable: false },
    { name: 'Rv', type: 'timestamp', dataType: 'timestamp', nullable: false, rowVersion: true },
  ],
  indexes: [],
  foreignKeys: [],
  referencedBy: [],
  key: ['Id'],
  versionColumn: 'Rv',
};

const pg = {
  kind: 'table',
  schema: 'public',
  name: 'orders',
  columns: [
    { name: 'id', type: 'integer', dataType: 'int4', nullable: false, identity: true, primaryKey: 1 },
    { name: 'status', type: 'text', dataType: 'text', nullable: false },
    { name: 'total', type: 'numeric(12,2)', dataType: 'numeric', nullable: true },
  ],
  indexes: [],
  foreignKeys: [],
  referencedBy: [],
  key: ['id'],
  versionColumn: 'xmin',
};

describe('buildEdit', () => {
  it('updates a SQL Server row by key and rowversion, and gives back the new version', () => {
    const q = buildEdit('sqlserver', ss, { kind: 'update', key: ['42'], version: '0x00000000000007D1', set: [{ column: 'Status', value: 'Shipped' }] });
    assert.equal(
      q.sql,
      'UPDATE [dbo].[Orders] SET [Status] = CAST(@p0 AS nvarchar(20)) OUTPUT CONVERT(nvarchar(4000), CAST(INSERTED.[Rv] AS binary(8)), 1) WHERE [Id] = CAST(@p1 AS int) AND [Rv] = CONVERT(binary(8), @p2, 1)',
    );
    assert.deepEqual(q.params, ['Shipped', '42', '0x00000000000007D1']);
    assert.equal(q.shown, "UPDATE [dbo].[Orders] SET [Status] = CAST(N'Shipped' AS nvarchar(20)) WHERE [Id] = CAST(42 AS int) AND [Rv] = 0x00000000000007D1");
  });

  it('updates a PostgreSQL row by key and xmin', () => {
    const q = buildEdit('postgres', pg, { kind: 'update', key: ['7'], version: '1234', set: [{ column: 'total', value: null }] });
    assert.equal(q.sql, 'UPDATE "public"."orders" SET "total" = NULL WHERE "id" = $1::integer AND xmin = $2::xid RETURNING xmin::text');
    assert.deepEqual(q.params, ['7', '1234']);
  });

  it('refuses the key, the version and identity columns', () => {
    assert.throws(() => buildEdit('sqlserver', ss, { kind: 'update', key: ['1'], set: [{ column: 'Id', value: '2' }] }), /numbered by the table/);
    assert.throws(() => buildEdit('sqlserver', ss, { kind: 'update', key: ['1'], set: [{ column: 'Rv', value: '0x00' }] }), /version/);
    assert.match(notEditable({ ...ss, key: undefined }, ss.columns[1]), /no key/);
  });

  it('deletes by key and version', () => {
    const q = buildEdit('postgres', pg, { kind: 'delete', key: ['7'], version: '99' });
    assert.equal(q.sql, 'DELETE FROM "public"."orders" WHERE "id" = $1::integer AND xmin = $2::xid');
  });

  it('inserts and gives back the new key and version', () => {
    const q = buildEdit('sqlserver', ss, { kind: 'insert', values: [{ column: 'Status', value: 'New' }, { column: 'PlacedAt', value: '2026-11-16 10:00' }] });
    assert.equal(
      q.sql,
      'INSERT INTO [dbo].[Orders] ([Status], [PlacedAt]) OUTPUT CONVERT(nvarchar(4000), INSERTED.[Id]), CONVERT(nvarchar(4000), CAST(INSERTED.[Rv] AS binary(8)), 1) VALUES (CAST(@p0 AS nvarchar(20)), CAST(@p1 AS datetime2(3)))',
    );
    const p = buildEdit('postgres', pg, { kind: 'insert', values: [{ column: 'status', value: 'New' }] });
    assert.equal(p.sql, 'INSERT INTO "public"."orders" ("status") VALUES ($1::text) RETURNING "id"::text, xmin::text');
  });

  it('puts an identity back with IDENTITY_INSERT or OVERRIDING SYSTEM VALUE', () => {
    const q = buildEdit('sqlserver', ss, { kind: 'insert', values: [{ column: 'Id', value: '42' }, { column: 'Status', value: 'New' }], exact: true, withIdentity: true });
    assert.match(q.sql, /^SET IDENTITY_INSERT \[dbo\]\.\[Orders\] ON; INSERT INTO .* VALUES \(CAST\(@p0 AS int\), CAST\(@p1 AS nvarchar\(20\)\)\); SET IDENTITY_INSERT \[dbo\]\.\[Orders\] OFF$/);
    const p = buildEdit('postgres', pg, { kind: 'insert', values: [{ column: 'id', value: '7' }], exact: true, withIdentity: true });
    assert.match(p.sql, /OVERRIDING SYSTEM VALUE VALUES \(\$1::integer\)/);
  });

  it('reads exact values back with the style that round-trips (dates)', () => {
    const q = buildEdit('sqlserver', ss, { kind: 'update', key: ['1'], set: [{ column: 'PlacedAt', value: '2026-11-16T10:00:00.123' }], exact: true });
    assert.match(q.sql, /\[PlacedAt\] = CONVERT\(datetime2\(3\), @p0, 126\)/);
  });
});

describe('buildLockRead', () => {
  it('locks the row and reads it as exact text, its version and the expected columns', () => {
    const q = buildLockRead('sqlserver', ss, ['42'], ['Status']);
    // In full (nvarchar(max)): the return ticket and the copy before put these values back.
    assert.match(q.sql, /^SELECT CONVERT\(nvarchar\(max\), \[Id\]\), .* CONVERT\(nvarchar\(4000\), CAST\(\[Rv\] AS binary\(8\)\), 1\) AS __v, \[Status\] FROM \[dbo\]\.\[Orders\] WITH \(UPDLOCK, ROWLOCK, HOLDLOCK\) WHERE \[Id\] = CAST\(@p0 AS int\)$/);
    const p = buildLockRead('postgres', pg, ['7']);
    assert.equal(p.sql, 'SELECT "id"::text, "status"::text, "total"::text, xmin::text AS __v FROM "public"."orders" WHERE "id" = $1::integer FOR UPDATE');
  });
});

describe('ticketScript', () => {
  it('writes the ticket as one transaction', () => {
    const text = ticketScript('postgres', pg, { edits: [{ kind: 'delete', key: ['1'] }, { kind: 'update', key: ['2'], set: [{ column: 'status', value: 'Paid' }] }] });
    assert.equal(text, `BEGIN;\nDELETE FROM "public"."orders" WHERE "id" = 1::integer;\nUPDATE "public"."orders" SET "status" = 'Paid'::text WHERE "id" = 2::integer;\nCOMMIT;`);
  });
});

describe('returnTicket', () => {
  it('undoes updates, deletes and inserts, last first, exactly', () => {
    const ticket = {
      database: 'shop',
      schema: 'dbo',
      table: 'Orders',
      edits: [
        { kind: 'update', key: ['1'], version: '0x01', set: [{ column: 'Status', value: 'Paid' }] },
        { kind: 'delete', key: ['2'], version: '0x02' },
        { kind: 'insert', values: [{ column: 'Status', value: 'New' }] },
      ],
    };
    const applied = [
      { edit: ticket.edits[0], before: { Id: '1', Status: 'New', Total: '10.00', PlacedAt: '2026-01-01T00:00:00', Rv: '0x01' }, after: { version: '0x05' } },
      { edit: ticket.edits[1], before: { Id: '2', Status: 'Old', Total: null, PlacedAt: '2026-01-02T00:00:00', Rv: '0x02' } },
      { edit: ticket.edits[2], after: { key: ['99'], version: '0x06' } },
    ];
    const back = returnTicket(ss, ticket, applied);
    assert.equal(back.undo, true);
    assert.deepEqual(back.edits[0], { kind: 'delete', key: ['99'], version: '0x06' });
    assert.deepEqual(back.edits[1], {
      kind: 'insert',
      values: [
        { column: 'Id', value: '2' },
        { column: 'Status', value: 'Old' },
        { column: 'Total', value: null },
        { column: 'PlacedAt', value: '2026-01-02T00:00:00' },
      ],
      exact: true,
      withIdentity: true,
    });
    assert.deepEqual(back.edits[2], { kind: 'update', key: ['1'], version: '0x05', set: [{ column: 'Status', value: 'New' }], exact: true });
  });
});

describe('insertScript', () => {
  it('writes literal values, an identity with IDENTITY_INSERT', () => {
    const text = insertScript('sqlserver', ss, ['Id', 'Status', 'Total', 'Rv'], [['1', "O'Neil", null, '0x01']]);
    assert.equal(
      text,
      "SET IDENTITY_INSERT [dbo].[Orders] ON;\nINSERT INTO [dbo].[Orders] ([Id], [Status], [Total]) VALUES (CAST(1 AS int), CAST(N'O''Neil' AS nvarchar(20)), NULL);\nSET IDENTITY_INSERT [dbo].[Orders] OFF;",
    );
  });
});

describe('withCellChange and withDeletes', () => {
  const row = { key: ['1'], version: '0x01' };
  it('adds, replaces and takes out a cell’s change', () => {
    let edits = withCellChange([], row, { column: 'Status', value: 'Paid' }, 'New');
    assert.deepEqual(edits, [{ kind: 'update', key: ['1'], version: '0x01', expected: { Status: 'New' }, set: [{ column: 'Status', value: 'Paid' }] }]);
    edits = withCellChange(edits, row, { column: 'Status', value: 'Shipped' }, 'Paid');
    assert.deepEqual(edits[0].set, [{ column: 'Status', value: 'Shipped' }]);
    assert.deepEqual(edits[0].expected, { Status: 'New' });
    assert.deepEqual(withCellChange(edits, row, { column: 'Status', value: 'New' }, 'Shipped'), []);
    assert.deepEqual(withCellChange([], row, { column: 'Status', value: 'New' }, 'New'), []);
  });
  it('turns a changed row into a delete', () => {
    const edits = withDeletes(withCellChange([], row, { column: 'Status', value: 'Paid' }, 'New'), [row]);
    assert.deepEqual(edits, [{ kind: 'delete', key: ['1'], version: '0x01' }]);
  });
});
