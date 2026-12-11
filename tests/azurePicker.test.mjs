import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  azureKeyConnections,
  discoveryCounts,
  isAzureConnection,
  keyInviteText,
  unsavedItems,
  filterGroups,
  itemByHost,
  pickerGroups,
  pickerItems,
  storageServices,
  regionName,
  roleKeys,
  sqlServerMeta,
} from '../src/shared/azurePicker.ts';
import { armDatabaseNames, armSqlServer } from '../src/shared/azure.ts';

const ns = (sub, name, location = 'westeurope', sku = 'Standard') => ({
  name,
  fqdn: `${name}.servicebus.windows.net`,
  resourceId: `/subscriptions/${sub}/resourceGroups/rg/providers/Microsoft.ServiceBus/namespaces/${name}`,
  location,
  sku,
});
const sa = (sub, name) => ({
  name,
  queueEndpoint: `https://${name}.queue.core.windows.net/`,
  resourceId: `/subscriptions/${sub}/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/${name}`,
  location: 'northeurope',
});

const directories = [
  {
    tenantId: 't1',
    name: 'Contoso',
    subscriptions: [
      { id: 's1', name: 'Contoso Production', namespaces: [ns('s1', 'contoso-prod', 'westeurope', 'Premium')], storageAccounts: [sa('s1', 'contosofn')] },
      { id: 's2', name: 'Contoso Dev', namespaces: [ns('s2', 'contoso-dev')] },
      { id: 's3', name: 'Empty', namespaces: [] },
      { id: 's4', name: 'Refused', namespaces: [], error: 'AuthorizationFailed' },
    ],
  },
  { tenantId: 't2', name: 'Fabrikam', subscriptions: [], error: 'MFA', signInNeeded: true },
];

test('groups by subscription, skipping empty ones, keeping errors', () => {
  const groups = pickerGroups(directories);
  assert.deepEqual(
    groups.map((g) => [g.subscription, g.items.map((i) => i.name), g.error ?? null]),
    [
      ['Contoso Production', ['contoso-prod', 'contosofn'], null],
      ['Contoso Dev', ['contoso-dev'], null],
      ['Refused', [], 'AuthorizationFailed'],
    ],
  );
  const [prod, fn] = groups[0].items;
  assert.equal(prod.kind, 'servicebus');
  assert.equal(prod.host, 'contoso-prod.servicebus.windows.net');
  assert.equal(prod.meta, 'West Europe · Premium');
  assert.equal(prod.directory, 'Contoso');
  assert.equal(prod.key, prod.resourceId.toLowerCase());
  assert.equal(fn.kind, 'queuestorage');
  assert.equal(fn.host, 'contosofn.queue.core.windows.net');
  assert.equal(fn.meta, 'North Europe · queues');
});

test('filters by search, kind and what the roles allow', () => {
  const groups = pickerGroups(directories);
  const names = (gs) => pickerItems(gs).map((i) => i.name);
  assert.deepEqual(names(filterGroups(groups, 'DEV', 'all')), ['contoso-dev']);
  assert.deepEqual(names(filterGroups(groups, 'contosofn.queue', 'all')), ['contosofn']);
  assert.deepEqual(names(filterGroups(groups, '', 'queuestorage')), ['contosofn']);
  assert.deepEqual(names(filterGroups(groups, '', 'servicebus')), ['contoso-prod', 'contoso-dev']);
  const canSend = (i) => (i.name === 'contoso-dev' ? true : i.name === 'contoso-prod' ? false : undefined);
  assert.deepEqual(names(filterGroups(groups, '', 'send', canSend)), ['contoso-dev']);
  // An error group stays only for the whole list.
  assert.equal(filterGroups(groups, '', 'all').some((g) => g.error), true);
  assert.equal(filterGroups(groups, 'x', 'all').some((g) => g.error), false);
  assert.equal(filterGroups(groups, '', 'servicebus').some((g) => g.error), false);
});

test('counts what the readable directories hold', () => {
  assert.deepEqual(discoveryCounts(directories), { directories: 1, subscriptions: 4, namespaces: 2, storageAccounts: 1, sqlServers: 0 });
  assert.deepEqual(discoveryCounts([]), { directories: 0, subscriptions: 0, namespaces: 0, storageAccounts: 0, sqlServers: 0 });
});

test('finds a card by its address', () => {
  const groups = pickerGroups(directories);
  assert.equal(itemByHost(groups, 'Contoso-Dev.servicebus.windows.net ')?.name, 'contoso-dev');
  assert.equal(itemByHost(groups, 'other.servicebus.windows.net'), undefined);
  assert.equal(itemByHost(groups, ''), undefined);
});

test('names regions and keys', () => {
  assert.equal(regionName('francecentral'), 'France Central');
  assert.equal(regionName('mars1'), 'mars1');
  assert.deepEqual(roleKeys({ receive: true, send: false, manage: false, listing: 'none' }), { read: true, send: false, manage: false });
});

test('Azure connections: Service Bus and Queue Storage in Azure, not emulators, local brokers or other brokers', () => {
  assert.equal(isAzureConnection({ broker: 'servicebus', endpoint: 'Contoso.servicebus.windows.net' }), true);
  assert.equal(isAzureConnection({ broker: 'queuestorage', endpoint: 'contosofn.queue.core.windows.net' }), true);
  assert.equal(isAzureConnection({ broker: 'servicebus', endpoint: 'localhost' }), false);
  assert.equal(isAzureConnection({ broker: 'servicebus', endpoint: 'localhost:5672', local: { port: 5672 } }), false);
  assert.equal(isAzureConnection({ broker: 'queuestorage', endpoint: '127.0.0.1:10001' }), false);
  assert.equal(isAzureConnection({ broker: 'rabbitmq', endpoint: 'rabbit.servicebus.windows.net' }), false);
  const keys = azureKeyConnections([
    { id: 'a', broker: 'servicebus', endpoint: 'contoso-prod.servicebus.windows.net' },
    { id: 'b', broker: 'servicebus', endpoint: 'contoso-dev.servicebus.windows.net', account: { id: 'x', username: 'sam@contoso.com' } },
    { id: 'c', broker: 'rabbitmq', endpoint: 'localhost:5672' },
    { id: 'd', broker: 'queuestorage', endpoint: 'contosofn.queue.core.windows.net' },
  ]);
  assert.deepEqual(keys.map((c) => c.id), ['a', 'd']);
});

test('unsaved cards: none that a saved connection of the same kind already opens', () => {
  const items = pickerItems(pickerGroups(directories));
  const left = unsavedItems(items, [
    { broker: 'servicebus', endpoint: 'CONTOSO-PROD.servicebus.windows.net' },
    { broker: 'servicebus', endpoint: 'contosofn.queue.core.windows.net' },
  ]);
  assert.deepEqual(left.map((i) => i.name), ['contosofn', 'contoso-dev']);
});

test('unsaved cards: keeps SQL server visible when another listed database is not saved yet', () => {
  const withSql = [
    {
      ...directories[0],
      subscriptions: [
        {
          id: 'sub-sql',
          name: 'SQL Sub',
          namespaces: [],
          sqlServers: [
            {
              engine: 'sqlserver',
              name: 'srv1',
              fqdn: 'srv1.database.windows.net',
              location: 'westeurope',
              resourceId: '/subscriptions/sub-sql/resourceGroups/rg/providers/Microsoft.Sql/servers/srv1',
              databases: ['db1', 'db2'],
            },
          ],
        },
      ],
    },
  ];
  const items = pickerItems(pickerGroups(withSql));
  assert.equal(unsavedItems(items, [{ broker: 'sqlserver', endpoint: 'srv1.database.windows.net', database: 'db1' }]).length, 1);
  assert.equal(
    unsavedItems(items, [
      { broker: 'sqlserver', endpoint: 'srv1.database.windows.net', database: 'db1' },
      { broker: 'sqlserver', endpoint: 'srv1.database.windows.net', database: 'db2' },
    ]).length,
    0,
  );
  assert.equal(unsavedItems(items, [{ broker: 'sqlserver', endpoint: 'srv1.database.windows.net' }]).length, 0);
});

test('the invitation counts the connections that hold an Azure key', () => {
  assert.equal(keyInviteText(1, 1), 'Your connection holds an Azure key. With your Azure account, Ridestack needs none.');
  assert.equal(keyInviteText(1, 3), 'One of your connections holds an Azure key. With your Azure account, Ridestack needs none.');
  assert.equal(keyInviteText(2, 2), 'Your 2 connections hold Azure keys. With your Azure account, Ridestack needs none.');
  assert.equal(keyInviteText(2, 5), '2 of your connections hold Azure keys. With your Azure account, Ridestack needs none.');
});

test('a storage account says what it serves', () => {
  assert.equal(storageServices({ queueEndpoint: 'https://a.queue.core.windows.net' }), 'queues');
  assert.equal(storageServices({ queueEndpoint: '', blobEndpoint: 'https://a.blob.core.windows.net' }), 'blobs');
  assert.equal(
    storageServices({ queueEndpoint: 'https://a.queue.core.windows.net', blobEndpoint: 'https://a.blob.core.windows.net', tableEndpoint: 'https://a.table.core.windows.net' }),
    'queues, blobs and tables',
  );
});

test('SQL servers are cards with their databases, and a chip of their own', () => {
  const sqlDirs = [
    {
      tenantId: 't1',
      name: 'Contoso',
      subscriptions: [
        {
          id: 's1',
          name: 'Contoso Production',
          namespaces: [],
          sqlServers: [
            { engine: 'sqlserver', name: 'contoso-sql', fqdn: 'contoso-sql.database.windows.net', resourceId: '/subscriptions/s1/resourceGroups/rg/providers/Microsoft.Sql/servers/contoso-sql', location: 'westeurope', databases: ['Orders', 'Billing'], entraOnly: true },
            { engine: 'postgres', name: 'contoso-pg', fqdn: 'contoso-pg.postgres.database.azure.com', resourceId: '/subscriptions/s1/resourceGroups/rg/providers/Microsoft.DBforPostgreSQL/flexibleServers/contoso-pg', location: 'northeurope', databases: ['app'] },
          ],
        },
      ],
    },
  ];
  const groups = pickerGroups(sqlDirs);
  const [sql, pg] = groups[0].items;
  assert.equal(sql.kind, 'sqlserver');
  assert.equal(sql.host, 'contoso-sql.database.windows.net');
  assert.equal(sql.meta, 'West Europe · 2 databases · Entra ID only');
  assert.equal(pg.kind, 'postgres');
  assert.equal(pg.meta, 'North Europe · PostgreSQL · 1 database');
  assert.deepEqual(pickerItems(filterGroups(groups, '', 'sql')).map((i) => i.name), ['contoso-sql', 'contoso-pg']);
  assert.deepEqual(pickerItems(filterGroups(groups, '', 'servicebus')), []);
  assert.equal(discoveryCounts(sqlDirs).sqlServers, 2);
  assert.equal(sqlServerMeta({ engine: 'sqlserver', name: 'x', fqdn: 'x', resourceId: 'r', location: 'westeurope' }), 'West Europe');
});

test('reads SQL servers and their databases from Resource Manager', () => {
  const server = armSqlServer(
    {
      id: '/subscriptions/s1/resourceGroups/rg/providers/Microsoft.Sql/servers/Contoso-SQL',
      name: 'Contoso-SQL',
      location: 'westeurope',
      properties: { fullyQualifiedDomainName: 'contoso-sql.database.windows.net', version: '12.0', administrators: { login: 'SQL Admins', azureADOnlyAuthentication: true } },
    },
    'sqlserver',
  );
  assert.deepEqual(server, {
    engine: 'sqlserver',
    name: 'contoso-sql',
    fqdn: 'contoso-sql.database.windows.net',
    resourceId: '/subscriptions/s1/resourceGroups/rg/providers/Microsoft.Sql/servers/Contoso-SQL',
    location: 'westeurope',
    version: '12.0',
    entraAdmin: 'SQL Admins',
    entraOnly: true,
  });
  const pg = armSqlServer(
    {
      id: '/subscriptions/s1/resourceGroups/rg/providers/Microsoft.DBforPostgreSQL/flexibleServers/pg',
      name: 'pg',
      location: 'westeurope',
      properties: { fullyQualifiedDomainName: 'pg.postgres.database.azure.com', authConfig: { activeDirectoryAuth: 'Disabled', passwordAuth: 'Enabled' } },
    },
    'postgres',
  );
  assert.equal(pg.entra, false);
  assert.equal(armSqlServer({ id: '/subscriptions/s1/x', name: 'x', properties: { fullyQualifiedDomainName: 'x' } }, 'sqlserver'), null);
  assert.deepEqual(armDatabaseNames([{ name: 'master' }, { name: 'Orders' }, { name: 'azure_sys' }, { name: 'Billing' }, {}]), ['Billing', 'Orders']);
});
