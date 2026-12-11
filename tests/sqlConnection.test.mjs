// SQL Server and PostgreSQL connections pasted and checked (src/shared/sqlConnection.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkAdditionalParams,
  checkPostgresSecret,
  checkSqlServerSecret,
  detectSqlConnection,
  keepsSavedSqlPassword,
  parseKeyValues,
  parseServerAddress,
  summarizeSql,
} from '../src/shared/sqlConnection.ts';

describe('SQL Server Entra MFA database scope', () => {
  const entra = { server: 'contoso.database.windows.net', auth: 'entra', tenantId: 'contoso.com', accountId: 'account', username: 'sam@contoso.com' };

  it('keeps the selected databases and permits a check of any database in that selection', () => {
    const databaseScope = ['Orders', 'Billing, Europe'];
    const secret = checkSqlServerSecret({ ...entra, databaseScope });
    assert.deepEqual(secret.databaseScope, databaseScope);
    assert.equal(secret.database, 'Orders');
    assert.equal(summarizeSql(secret).name, 'contoso · 2 databases');
    assert.equal(checkSqlServerSecret({ ...secret, database: 'Billing, Europe' }).database, 'Billing, Europe');
    assert.equal(checkSqlServerSecret({ ...secret, database: 'Outside' }).database, 'Orders');
  });

  it('distinguishes an explicit whole server from a legacy initial database', () => {
    const whole = checkSqlServerSecret({ ...entra, database: 'Orders', databaseScope: 'server' });
    const legacy = checkSqlServerSecret({ ...entra, database: 'Orders' });
    assert.equal(whole.databaseScope, 'server');
    assert.equal(whole.database, undefined);
    assert.equal(legacy.databaseScope, undefined);
    assert.equal(legacy.database, 'Orders');
    assert.throws(() => checkSqlServerSecret({ ...entra, databaseScope: [] }), /at least one/);
    assert.throws(() => checkSqlServerSecret({ ...entra, databaseScope: ['Orders', ''] }), /valid database/);
  });
});

describe('SQL Server connection strings', () => {
  it('reads an Azure SQL ADO.NET string with a SQL login', () => {
    const d = detectSqlConnection(
      'Server=tcp:contoso.database.windows.net,1433;Initial Catalog=Shop;Persist Security Info=False;User ID=app;Password={p;a}}ss};MultipleActiveResultSets=False;Encrypt=True;TrustServerCertificate=False;Connection Timeout=30;',
    );
    assert.equal(d.engine, 'sqlserver');
    assert.equal(d.from, 'connectionString');
    assert.deepEqual(
      { server: d.fields.server, port: d.fields.port, database: d.fields.database, user: d.fields.user, password: d.fields.password, auth: d.fields.auth, encrypt: d.fields.encrypt },
      { server: 'contoso.database.windows.net', port: 1433, database: 'Shop', user: 'app', password: 'p;a}ss', auth: 'sql', encrypt: 'mandatory' },
    );
    assert.equal(d.fields.options.connectTimeout, 30);
    assert.equal(d.fields.options.trustServerCertificate, false);
    assert.ok(d.ignored.includes('Persist Security Info'));
  });

  it('reads Entra ID authentication, strict encryption and a named instance', () => {
    const d = detectSqlConnection('Data Source=db01\\SQLEXPRESS;Database=Orders;Authentication=Active Directory Interactive;User Id=sam@contoso.com;Encrypt=Strict');
    assert.equal(d.fields.server, 'db01');
    assert.equal(d.fields.instance, 'SQLEXPRESS');
    assert.equal(d.fields.auth, 'entra');
    assert.equal(d.fields.username, 'sam@contoso.com');
    assert.equal(d.fields.user, undefined);
    assert.equal(d.fields.encrypt, 'strict');
  });

  it('reads Windows authentication with a domain', () => {
    const d = detectSqlConnection('Server=.;Database=x;Integrated Security=true;User ID=CONTOSO\\sam');
    assert.equal(d.fields.server, 'localhost');
    assert.equal(d.fields.auth, 'ntlm');
    assert.equal(d.fields.domain, 'CONTOSO');
    assert.equal(d.fields.user, 'sam');
  });

  it('reads a JDBC URL', () => {
    const d = detectSqlConnection('jdbc:sqlserver://contoso.database.windows.net:1433;database=Shop;encrypt=true;authentication=ActiveDirectoryInteractive');
    assert.equal(d.engine, 'sqlserver');
    assert.equal(d.from, 'jdbc');
    assert.equal(d.fields.server, 'contoso.database.windows.net');
    assert.equal(d.fields.port, 1433);
    assert.equal(d.fields.database, 'Shop');
    assert.equal(d.fields.auth, 'entra');
  });

  it('keeps known additional parameters and ignores the rest', () => {
    const d = detectSqlConnection('Server=db;Database=x;User ID=a;Password=b;Workstation ID=PC1;Foo=bar');
    assert.equal(d.fields.options.additional, 'Workstation ID=PC1');
    assert.ok(d.ignored.includes('Foo'));
  });

  it('parses quoted values and refuses broken ones', () => {
    assert.deepEqual(parseKeyValues("a='x;y';b=\"q\"\"r\""), [
      { key: 'a', value: 'x;y' },
      { key: 'b', value: 'q"r' },
    ]);
    assert.equal(parseKeyValues("a='open"), null);
    assert.equal(parseKeyValues('just text'), null);
  });

  it('reads server addresses', () => {
    assert.deepEqual(parseServerAddress('tcp:db,1444'), { server: 'db', port: 1444 });
    assert.deepEqual(parseServerAddress('db:1444'), { server: 'db', port: 1444 });
    assert.deepEqual(parseServerAddress('db\\INST'), { server: 'db', instance: 'INST' });
    assert.equal(parseServerAddress('(localdb)\\MSSQLLocalDB'), null);
    assert.equal(parseServerAddress('db,99999'), null);
  });
});

describe('PostgreSQL connection strings', () => {
  it('reads a URI', () => {
    const d = detectSqlConnection('postgresql://app:s%40cret@localhost:5433/shop?sslmode=require&application_name=x');
    assert.equal(d.engine, 'postgres');
    assert.deepEqual(
      { host: d.fields.host, port: d.fields.port, database: d.fields.database, user: d.fields.user, password: d.fields.password, sslmode: d.fields.sslmode, auth: d.fields.auth },
      { host: 'localhost', port: 5433, database: 'shop', user: 'app', password: 's@cret', sslmode: 'require', auth: 'password' },
    );
    assert.equal(d.fields.options.applicationName, 'x');
  });

  it('reads libpq keywords', () => {
    const d = detectSqlConnection("host=db.postgres.database.azure.com port=5432 dbname=shop user='sam@contoso.com' sslmode=verify-full");
    assert.equal(d.from, 'keywords');
    assert.equal(d.fields.user, 'sam@contoso.com');
    assert.equal(d.fields.sslmode, 'verify-full');
    assert.equal(d.fields.auth, 'entra');
  });

  it('reads an Npgsql string', () => {
    const d = detectSqlConnection('Host=localhost;Port=5432;Database=shop;Username=postgres;Password=pw;SSL Mode=Disable');
    assert.equal(d.engine, 'postgres');
    assert.equal(d.fields.sslmode, 'disable');
    assert.equal(d.fields.password, 'pw');
  });

  it('reads a JDBC URL', () => {
    const d = detectSqlConnection('jdbc:postgresql://localhost/shop?user=app&password=pw');
    assert.equal(d.engine, 'postgres');
    assert.equal(d.from, 'jdbc');
    assert.equal(d.fields.database, 'shop');
  });
});

describe('portal pages and addresses', () => {
  it('reads an Azure SQL database page', () => {
    const d = detectSqlConnection(
      'https://portal.azure.com/#@contoso.onmicrosoft.com/resource/subscriptions/0000/resourceGroups/rg/providers/Microsoft.Sql/servers/contoso-sql/databases/Shop/overview',
    );
    assert.equal(d.engine, 'sqlserver');
    assert.equal(d.from, 'portal');
    assert.equal(d.fields.server, 'contoso-sql.database.windows.net');
    assert.equal(d.fields.database, 'Shop');
    assert.equal(d.fields.tenantId, 'contoso.onmicrosoft.com');
    assert.match(d.fields.resourceId, /servers\/contoso-sql$/);
  });

  it('reads a PostgreSQL flexible server page', () => {
    const d = detectSqlConnection('https://portal.azure.com/#@x/resource/subscriptions/1/resourceGroups/rg/providers/Microsoft.DBforPostgreSQL/flexibleServers/pg1/overview');
    assert.equal(d.engine, 'postgres');
    assert.equal(d.fields.host, 'pg1.postgres.database.azure.com');
    assert.equal(d.fields.sslmode, 'require');
  });

  it('recognizes a server by its Azure name or its port', () => {
    assert.equal(detectSqlConnection('contoso.database.windows.net').engine, 'sqlserver');
    assert.equal(detectSqlConnection('pg1.postgres.database.azure.com').engine, 'postgres');
    assert.equal(detectSqlConnection('db.local:5432').engine, 'postgres');
    assert.equal(detectSqlConnection('example.com'), null);
  });

  it('leaves Service Bus and storage strings to their own detection', () => {
    assert.equal(detectSqlConnection('Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=a;SharedAccessKey=b'), null);
    assert.equal(detectSqlConnection('DefaultEndpointsProtocol=https;AccountName=a;AccountKey=b'), null);
  });
});

describe('checking SQL secrets', () => {
  it('checks a SQL Server secret and drops the default port', () => {
    const s = checkSqlServerSecret({ server: 'db', port: '1433', auth: 'sql', user: 'sa', password: 'x', encrypt: 'optional', options: { trustServerCertificate: true, connectTimeout: '20' } });
    assert.deepEqual(s, { broker: 'sqlserver', auth: 'sql', server: 'db', encrypt: 'optional', user: 'sa', password: 'x', options: { trustServerCertificate: true, connectTimeout: 20 } });
    assert.throws(() => checkSqlServerSecret({ server: 'db', auth: 'sql' }), /login is required/);
    assert.throws(() => checkSqlServerSecret({ server: 'db x', auth: 'sql', user: 'a' }), /address/);
    assert.throws(() => checkSqlServerSecret({ server: 'db', auth: 'ntlm', user: 'a' }), /domain/);
    assert.throws(() => checkSqlServerSecret({ server: 'db', auth: 'entra' }), /Sign in/);
    assert.throws(() => checkSqlServerSecret({ server: 'db', auth: 'sql', user: 'a', options: { additional: 'Nope=1' } }), /line 1/);
  });

  it('checks a PostgreSQL secret', () => {
    const s = checkPostgresSecret({ host: 'localhost', port: 5432, auth: 'password', user: 'postgres', password: 'pw', sslmode: 'disable', database: 'shop' });
    assert.deepEqual(s, { broker: 'postgres', auth: 'password', host: 'localhost', user: 'postgres', sslmode: 'disable', database: 'shop', password: 'pw' });
    const e = checkPostgresSecret({ host: 'pg.postgres.database.azure.com', auth: 'entra', sslmode: 'prefer', tenantId: 't', accountId: 'a', username: 'sam@contoso.com' });
    assert.equal(e.user, 'sam@contoso.com');
    assert.equal(e.sslmode, 'require');
    assert.throws(() => checkPostgresSecret({ host: 'db', auth: 'cert', user: 'a', sslCert: 'nope' }), /PEM/);
    assert.throws(() => checkPostgresSecret({ host: 'db', auth: 'password', user: 'a', options: { searchPath: 'x; drop' } }), /search path/);
  });

  it('keeps a saved password only for the same server and user', () => {
    const a = { broker: 'postgres', auth: 'password', host: 'db', user: 'a', sslmode: 'prefer' };
    assert.equal(keepsSavedSqlPassword(a, { ...a }), true);
    assert.equal(keepsSavedSqlPassword({ ...a, host: 'evil' }, a), false);
    assert.equal(keepsSavedSqlPassword({ ...a, port: 5433 }, a), false);
    const b = { broker: 'sqlserver', auth: 'sql', server: 'db', user: 'sa', encrypt: 'mandatory' };
    assert.equal(keepsSavedSqlPassword({ ...b, port: 1433 }, b), true);
    assert.equal(keepsSavedSqlPassword({ ...b, user: 'x' }, b), false);
  });

  it('checks additional parameters line by line', () => {
    const r = checkAdditionalParams('Workstation ID=PC\nText Size=x\nnope\nArithAbort=true');
    assert.deepEqual(r.options, { workstationId: 'PC', enableArithAbort: true });
    assert.deepEqual(r.problems.map((p) => p.line), [2, 3]);
  });

  it('summarizes a connection', () => {
    assert.deepEqual(summarizeSql({ broker: 'sqlserver', server: 'contoso.database.windows.net', database: 'Shop' }), { endpoint: 'contoso.database.windows.net', name: 'contoso · Shop' });
    assert.deepEqual(summarizeSql({ broker: 'postgres', host: 'localhost', port: 5433 }), { endpoint: 'localhost:5433', name: 'localhost' });
  });
});

describe('SQL Server: the other authentications of SSMS', () => {
  const app = '11111111-2222-3333-4444-555555555555';

  it('reads them from a connection string', () => {
    const sp = detectSqlConnection(`Server=tcp:contoso.database.windows.net;Authentication=Active Directory Service Principal;User Id=${app};Password=s3cret`);
    assert.equal(sp.fields.auth, 'entra-sp');
    assert.equal(sp.fields.clientId, app);
    assert.equal(sp.fields.clientSecret, 's3cret');
    assert.equal(sp.fields.user, undefined);
    assert.equal(sp.fields.password, undefined);
    const mi = detectSqlConnection(`Server=contoso.database.windows.net;Authentication=Active Directory Managed Identity;User Id=${app}`);
    assert.equal(mi.fields.auth, 'entra-mi');
    assert.equal(mi.fields.clientId, app);
    assert.equal(detectSqlConnection('Server=contoso.database.windows.net;Authentication=Active Directory MSI').fields.auth, 'entra-mi');
    assert.equal(detectSqlConnection('Server=contoso.database.windows.net;Authentication=Active Directory Default').fields.auth, 'entra-default');
    const pw = detectSqlConnection('Server=contoso.database.windows.net;Authentication=Active Directory Password;User Id=sam@contoso.com;Password=x');
    assert.equal(pw.fields.auth, 'entra-password');
    assert.equal(pw.fields.user, 'sam@contoso.com');
    assert.equal(detectSqlConnection('Server=contoso.database.windows.net;Authentication=Active Directory Integrated').fields.auth, 'entra-integrated');
    assert.equal(detectSqlConnection('jdbc:sqlserver://contoso.database.windows.net;authentication=ActiveDirectoryServicePrincipal').fields.auth, 'entra-sp');
  });

  it('reads Integrated Security without a user as Windows Authentication', () => {
    assert.equal(detectSqlConnection('Server=db01;Database=x;Integrated Security=SSPI').fields.auth, 'windows');
    assert.equal(detectSqlConnection('Server=db01;Trusted_Connection=yes').fields.auth, 'windows');
  });

  it('checks a service principal', () => {
    const s = checkSqlServerSecret({ server: 'contoso.database.windows.net', auth: 'entra-sp', tenantId: 'contoso.onmicrosoft.com', clientId: app, clientSecret: 'x' });
    assert.equal(s.clientId, app);
    assert.equal(s.clientSecret, 'x');
    assert.throws(() => checkSqlServerSecret({ server: 'db', auth: 'entra-sp', tenantId: 't', clientId: 'nope' }), /client\) ID is a GUID/);
    assert.throws(() => checkSqlServerSecret({ server: 'db', auth: 'entra-sp', clientId: app }), /directory/);
    assert.throws(() => checkSqlServerSecret({ server: 'db', auth: 'entra-sp', tenantId: 't', clientId: app, clientCertificate: `-----BEGIN CERTIFICATE-----${'\n'}x${'\n'}-----END CERTIFICATE-----` }), /private key/);
  });

  it('checks the others', () => {
    assert.equal(checkSqlServerSecret({ server: 'db', auth: 'entra-mi' }).clientId, undefined);
    assert.throws(() => checkSqlServerSecret({ server: 'db', auth: 'entra-mi', clientId: 'x' }), /GUID/);
    assert.equal(checkSqlServerSecret({ server: 'db', auth: 'entra-default', tenantId: 'contoso.com' }).tenantId, 'contoso.com');
    assert.throws(() => checkSqlServerSecret({ server: 'db', auth: 'entra-password', user: 'sam' }), /address/);
    assert.equal(checkSqlServerSecret({ server: 'db', auth: 'entra-password', user: 'sam@contoso.com', password: 'p' }).password, 'p');
    assert.equal(checkSqlServerSecret({ server: 'db', auth: 'windows', spn: 'MSSQLSvc/db01.contoso.com:1433' }).spn, 'MSSQLSvc/db01.contoso.com:1433');
    assert.throws(() => checkSqlServerSecret({ server: 'db', auth: 'windows', spn: 'nope' }), /principal name/);
    assert.equal(checkSqlServerSecret({ server: 'db', auth: 'entra-integrated', username: 'sam@contoso.com' }).username, 'sam@contoso.com');
    assert.throws(() => checkSqlServerSecret({ server: 'db', auth: 'kerberos' }), /how to sign in/);
  });

  it('keeps the secret of a service principal for the same app only', () => {
    const old = { broker: 'sqlserver', auth: 'entra-sp', server: 'a', tenantId: 't', clientId: app, encrypt: 'mandatory' };
    assert.equal(keepsSavedSqlPassword({ ...old, server: 'b' }, old), true);
    assert.equal(keepsSavedSqlPassword({ ...old, clientId: '99999999-2222-3333-4444-555555555555' }, old), false);
  });
});
