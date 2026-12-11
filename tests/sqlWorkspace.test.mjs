// A folder opened as a workspace (lot 4, 15A): workspace.json, migration files and their state,
// Flyway's checksum, and the passwords a file holds (src/shared/sqlWorkspace.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import {
  checkWorkspaceConfig,
  connectionTextAround,
  efMigration,
  eolOf,
  findSecrets,
  flywayChecksum,
  flywayMigration,
  maskSecrets,
  matchConnection,
  migrationStates,
  safeRelativePath,
  withEol,
  workspaceFileKind,
} from '../src/shared/sqlWorkspace.ts';

describe('workspace.json', () => {
  it('reads connections by name and environment', () => {
    const c = checkWorkspaceConfig(
      JSON.stringify({ ridestack: 1, name: 'sales-db', connections: [{ name: 'sales-dev', engine: 'sqlserver', environment: 'DEV', signIn: 'entra' }, { name: 'x', engine: 'oracle' }], migrations: { tool: 'flyway', path: 'db/migration/' } }),
      'folder',
    );
    assert.deepEqual(c.connections, [{ name: 'sales-dev', engine: 'sqlserver', environment: 'DEV', signIn: 'entra' }]);
    assert.deepEqual(c.migrations, { tool: 'flyway', path: 'db/migration/' });
  });

  it('refuses a secret', () => {
    assert.throws(() => checkWorkspaceConfig(JSON.stringify({ connections: [{ name: 'a', engine: 'postgres', password: 'x' }] }), 'f'), /no secret/);
    assert.throws(() => checkWorkspaceConfig(JSON.stringify({ note: 'Server=db;User Id=sa;Password=Hunter2!;' }), 'f'), /no secret/);
  });
});

describe('files', () => {
  it('tells migrations, queries and docs apart', () => {
    assert.equal(workspaceFileKind('src/Data/Migrations/20261114093012_AddShipments.cs'), 'migration');
    assert.equal(workspaceFileKind('src/Data/Migrations/20261114093012_AddShipments.Designer.cs'), null);
    assert.equal(workspaceFileKind('db/migration/V42__shipments.sql'), 'migration');
    assert.equal(workspaceFileKind('queries/a.sql'), 'query');
    assert.equal(workspaceFileKind('.ridestack/workspace.json'), 'config');
    assert.equal(workspaceFileKind('README.md'), 'doc');
    assert.equal(workspaceFileKind('app.exe'), null);
    assert.deepEqual(efMigration('Migrations/20261020101500_AddPayments.cs'), { id: '20261020101500_AddPayments', name: 'AddPayments' });
    assert.deepEqual(flywayMigration('V2_1__credit_notes.sql'), { version: '2.1', description: 'credit notes' });
  });

  it('keeps a path inside the folder', () => {
    assert.equal(safeRelativePath('queries\\a.sql'), 'queries/a.sql');
    assert.equal(safeRelativePath('../secret.sql'), null);
    assert.equal(safeRelativePath('C:/x.sql'), null);
    assert.equal(safeRelativePath('/etc/x'), null);
    assert.equal(safeRelativePath('a//b.sql'), null);
  });

  it('keeps the file’s line endings', () => {
    assert.equal(eolOf('a\r\nb\r\nc\n'), '\r\n');
    assert.equal(withEol('a\nb\n', '\r\n'), 'a\r\nb\r\n');
  });
});

describe('Flyway’s checksum', () => {
  it('is the CRC32 of the lines without their endings, signed', () => {
    const text = '-- V1\r\nCREATE TABLE t (id int);\nINSERT INTO t VALUES (1);\n';
    const expected = zlib.crc32(Buffer.from('-- V1CREATE TABLE t (id int);INSERT INTO t VALUES (1);', 'utf8')) | 0;
    assert.equal(flywayChecksum(text), expected);
    assert.equal(flywayChecksum('\uFEFF' + text), expected);
    assert.equal(flywayChecksum('é'), zlib.crc32(Buffer.from('é', 'utf8')) | 0);
  });
});

describe('migration states', () => {
  it('applied, pending, checksum differs, and missing from the folder', () => {
    const files = [
      { path: 'db/migration/V41__carriers.sql', text: 'A' },
      { path: 'db/migration/V42__shipments.sql', text: 'B' },
      { path: 'db/migration/V43__refunds.sql', text: 'C' },
    ];
    const h = (entries) => ({ tool: 'flyway', table: 'public.flyway_schema_history', entries });
    const out = migrationStates(files, {
      dev: h([{ id: '41', checksum: flywayChecksum('A'), success: true }, { id: '42', checksum: flywayChecksum('B'), success: true }]),
      prod: h([{ id: '41', checksum: 123, success: true }, { id: '40', success: true }]),
      other: null,
    });
    assert.deepEqual(out.files.map((f) => [f.id, f.states.dev.state, f.states.prod.state, f.states.other.state]), [
      ['41', 'applied', 'checksum', 'unknown'],
      ['42', 'applied', 'pending', 'unknown'],
      ['43', 'pending', 'pending', 'unknown'],
    ]);
    assert.deepEqual(out.missing, [{ connection: 'prod', id: '40' }]);
  });
});

describe('secrets', () => {
  it('finds passwords in strings, URLs, JSON and logins; leaves placeholders', () => {
    const text = [
      '-- connection: Server=db01;Database=Sales;User Id=report;Password=S3cret!;',
      "-- psql postgres://app:p%40ss@db.example.com:5432/sales",
      '{ "password": "hunter2", "pwd": "${DB_PASSWORD}" }',
      "CREATE LOGIN report WITH PASSWORD = N'Very$ecret1';",
      'Password=<your password>;',
    ].join('\n');
    const found = findSecrets(text);
    assert.deepEqual(found.map((s) => [s.line, s.what, text.slice(s.start, s.end)]), [
      [1, 'a password in a connection string', 'S3cret!'],
      [2, 'a password in a URL', 'p%40ss'],
      [3, 'a password', '"hunter2"'],
      [4, 'a login’s password', "N'Very$ecret1'"],
    ]);
    const masked = maskSecrets(text, found);
    assert.ok(!masked.includes('S3cret!') && !masked.includes('hunter2'));
    assert.match(masked, /Password=•••••••;/);
  });

  it('reads the connection string around a password', () => {
    const text = 'var cs = "Server=db01,1433;Database=Sales;User Id=report;Password=S3cret!;";\n';
    const [s] = findSecrets(text);
    assert.equal(connectionTextAround(text, s).text, 'Server=db01,1433;Database=Sales;User Id=report;Password=S3cret!;');
    const line = '-- Host=pg;Username=app;Password=abc;Database=sales\n';
    const [p] = findSecrets(line);
    assert.equal(connectionTextAround(line, p).text, 'Host=pg;Username=app;Password=abc;Database=sales');
  });

  it('matches a workspace connection with a saved one by its label', () => {
    const saved = [{ label: 'Sales Dev', broker: 'sqlserver' }, { label: 'sales-dev', broker: 'postgres' }];
    assert.equal(matchConnection({ name: 'sales-dev', engine: 'sqlserver' }, saved), saved[0]);
    assert.equal(matchConnection({ name: 'sales-dev', engine: 'postgres' }, saved), saved[1]);
  });
});
