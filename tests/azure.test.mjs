import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  armCounts,
  armNamespace,
  armNextLink,
  armStorageKey,
  isNamespaceResourceId,
  keyRoleAccess,
  permits,
  roleAccess,
  storageKeyAccepted,
  storageKeyWanted,
} from '../src/shared/azure.ts';

// The built-in roles as Azure defines them (learn.microsoft.com, built-in roles › Integration).
const DATA_OWNER = { actions: ['Microsoft.ServiceBus/*'], dataActions: ['Microsoft.ServiceBus/*'] };
const READS = ['Microsoft.ServiceBus/*/queues/read', 'Microsoft.ServiceBus/*/topics/read', 'Microsoft.ServiceBus/*/topics/subscriptions/read'];
const DATA_RECEIVER = { actions: READS, dataActions: ['Microsoft.ServiceBus/*/receive/action'] };
const DATA_SENDER = { actions: READS, dataActions: ['Microsoft.ServiceBus/*/send/action'] };
const READER = { actions: ['*/read'] };
const CONTRIBUTOR = {
  actions: ['*'],
  notActions: ['Microsoft.Authorization/*/Delete', 'Microsoft.Authorization/*/Write', 'Microsoft.Authorization/elevateAccess/Action'],
};

const ID = '/subscriptions/0b1f6471-1bf0-4dda-aec3-111122223333/resourceGroups/rg-messaging-prod/providers/Microsoft.ServiceBus/namespaces/contoso-prod';

describe('roleAccess', () => {
  it('Data Owner can do everything, listed by Service Bus', () => {
    assert.deepEqual(roleAccess([DATA_OWNER]), { receive: true, send: true, manage: true, listing: 'serviceBus' });
  });

  it('Reader with Data Receiver reads and purges, lists through Resource Manager', () => {
    assert.deepEqual(roleAccess([READER, DATA_RECEIVER]), { receive: true, send: false, manage: false, listing: 'resourceManager' });
  });

  it('a data role alone may still list through Resource Manager', () => {
    assert.deepEqual(roleAccess([DATA_SENDER]), { receive: false, send: true, manage: false, listing: 'resourceManager' });
  });

  it('Reader alone sees the list and nothing of the messages', () => {
    assert.deepEqual(roleAccess([READER]), { receive: false, send: false, manage: false, listing: 'resourceManager' });
  });

  it('Contributor manages the resource, not the data', () => {
    assert.deepEqual(roleAccess([CONTRIBUTOR]), { receive: false, send: false, manage: false, listing: 'resourceManager' });
  });

  it('no role: nothing', () => {
    assert.deepEqual(roleAccess([]), { receive: false, send: false, manage: false, listing: 'none' });
  });

  it('honours notDataActions', () => {
    const custom = { dataActions: ['Microsoft.ServiceBus/*'], notDataActions: ['Microsoft.ServiceBus/namespaces/messages/send/action'] };
    assert.equal(permits([custom], 'Microsoft.ServiceBus/namespaces/messages/send/action', true), false);
    assert.equal(permits([custom], 'Microsoft.ServiceBus/namespaces/messages/receive/action', true), true);
  });

  it('matches without regard to case, and never reads an action as a data action', () => {
    assert.equal(permits([{ actions: ['microsoft.servicebus/*'] }], 'Microsoft.ServiceBus/namespaces/queues/read', false), true);
    assert.equal(permits([{ actions: ['Microsoft.ServiceBus/*'] }], 'Microsoft.ServiceBus/namespaces/messages/send/action', true), false);
  });
});

describe('ARM answers', () => {
  it('recognizes a namespace resource ID', () => {
    assert.equal(isNamespaceResourceId(ID), true);
    assert.equal(isNamespaceResourceId(`${ID}/queues/orders`), false);
    assert.equal(isNamespaceResourceId('/subscriptions/x/resourceGroups/rg/providers/Microsoft.EventHub/namespaces/contoso-prod'), false);
  });

  it('reads a namespace of the list', () => {
    assert.deepEqual(
      armNamespace({
        id: ID,
        name: 'contoso-prod',
        location: 'West Europe',
        sku: { name: 'Premium', tier: 'Premium' },
        properties: { serviceBusEndpoint: 'https://contoso-prod.servicebus.windows.net:443/' },
      }),
      { name: 'contoso-prod', fqdn: 'contoso-prod.servicebus.windows.net', resourceId: ID, location: 'West Europe', sku: 'Premium' },
    );
    assert.equal(armNamespace({ id: ID, name: 'x', properties: { serviceBusEndpoint: 'https://x.servicebus.chinacloudapi.cn:443/' } }), null);
    assert.equal(armNamespace({ id: '/elsewhere', name: 'contoso-prod' }), null);
  });

  it('reads the counts', () => {
    assert.deepEqual(
      armCounts({ activeMessageCount: 12, deadLetterMessageCount: 3, scheduledMessageCount: 0, transferMessageCount: 0, transferDeadLetterMessageCount: 1 }),
      { active: 12, deadLetter: 3, transferDeadLetter: 1, scheduled: 0 },
    );
    assert.equal(armCounts(undefined), undefined);
  });

  it('follows the next page only on Resource Manager', () => {
    assert.equal(
      armNextLink({ nextLink: 'https://management.azure.com/subscriptions/x/providers/Microsoft.ServiceBus/namespaces?api-version=2021-11-01&$skiptoken=abc' }),
      '/subscriptions/x/providers/Microsoft.ServiceBus/namespaces?api-version=2021-11-01&$skiptoken=abc',
    );
    assert.equal(armNextLink({ nextLink: 'https://evil.example.com/next' }), null);
    assert.equal(armNextLink({}), null);
  });
});

// Storage roles as Azure defines them (learn.microsoft.com, built-in roles › Storage).
const BLOB_DATA_CONTRIBUTOR = {
  actions: ['Microsoft.Storage/storageAccounts/blobServices/containers/*', 'Microsoft.Storage/storageAccounts/blobServices/generateUserDelegationKey/action'],
  dataActions: ['Microsoft.Storage/storageAccounts/blobServices/containers/blobs/*'],
};
const TABLE_DATA_CONTRIBUTOR = {
  actions: ['Microsoft.Storage/storageAccounts/tableServices/tables/*'],
  dataActions: ['Microsoft.Storage/storageAccounts/tableServices/tables/entities/*'],
};
const QUEUE_DATA_CONTRIBUTOR = {
  actions: ['Microsoft.Storage/storageAccounts/queueServices/queues/*'],
  dataActions: ['Microsoft.Storage/storageAccounts/queueServices/queues/messages/*'],
};
const STORAGE_ACCOUNT_CONTRIBUTOR = { actions: ['Microsoft.Storage/storageAccounts/*', 'Microsoft.Resources/subscriptions/resourceGroups/read'] };
const READER_AND_DATA_ACCESS = { actions: ['Microsoft.Storage/storageAccounts/listKeys/action', 'Microsoft.Storage/storageAccounts/read'] };
const OWNER = { actions: ['*'] };

describe('storageKeyWanted', () => {
  it('a Contributor or an Owner without any data role opens the account with its key', () => {
    assert.equal(storageKeyWanted([CONTRIBUTOR]), true);
    assert.equal(storageKeyWanted([OWNER]), true);
    assert.equal(storageKeyWanted([STORAGE_ACCOUNT_CONTRIBUTOR]), true);
    assert.equal(storageKeyWanted([READER_AND_DATA_ACCESS]), true);
  });

  it('a Reader can’t read the keys: its token, and the roles it lacks', () => {
    assert.equal(storageKeyWanted([READER]), false);
    assert.equal(storageKeyWanted([READER, BLOB_DATA_CONTRIBUTOR]), false);
  });

  it('data roles that cover blobs, tables and queues keep the token, even for a Contributor', () => {
    assert.equal(storageKeyWanted([CONTRIBUTOR, BLOB_DATA_CONTRIBUTOR, TABLE_DATA_CONTRIBUTOR, QUEUE_DATA_CONTRIBUTOR]), false);
  });

  it('data roles that leave part of it out take the key', () => {
    assert.equal(storageKeyWanted([CONTRIBUTOR, BLOB_DATA_CONTRIBUTOR]), true);
    assert.equal(storageKeyWanted([CONTRIBUTOR, BLOB_DATA_CONTRIBUTOR, TABLE_DATA_CONTRIBUTOR]), true);
  });

  it('a role that denies reading the keys keeps the token', () => {
    assert.equal(storageKeyWanted([{ actions: ['*'], notActions: ['Microsoft.Storage/storageAccounts/listKeys/action'] }]), false);
  });
});

describe('storage account keys', () => {
  it('an account accepts its keys unless its admins turned them off', () => {
    assert.equal(storageKeyAccepted({ properties: {} }), true);
    assert.equal(storageKeyAccepted({ properties: { allowSharedKeyAccess: null } }), true);
    assert.equal(storageKeyAccepted({ properties: { allowSharedKeyAccess: true } }), true);
    assert.equal(storageKeyAccepted({ properties: { allowSharedKeyAccess: false } }), false);
    assert.equal(storageKeyAccepted(null), true);
  });

  it('takes the first key with full rights of a listKeys answer', () => {
    assert.equal(
      armStorageKey({
        keys: [
          { keyName: 'key0', value: 'read-only', permissions: 'READ' },
          { keyName: 'key1', value: 'first-full', permissions: 'FULL' },
          { keyName: 'key2', value: 'second-full', permissions: 'Full' },
        ],
      }),
      'first-full',
    );
    assert.equal(armStorageKey({ keys: [{ keyName: 'key1', value: 'no-permissions-said' }] }), 'no-permissions-said');
    assert.equal(armStorageKey({ keys: [{ keyName: 'key1', value: '', permissions: 'FULL' }] }), null);
    assert.equal(armStorageKey({ keys: [{ keyName: 'key1', value: 'x', permissions: 'READ' }] }), null);
    assert.equal(armStorageKey({}), null);
    assert.equal(armStorageKey(null), null);
  });

  it('opened with its key, an account allows everything and says so', () => {
    assert.deepEqual(keyRoleAccess({ receive: 'r', send: 's', manage: 'm', purge: 'p', on: 'storage account' }), {
      receive: true,
      send: true,
      manage: true,
      listing: 'serviceBus',
      purge: true,
      giveBack: true,
      roles: { receive: 'r', send: 's', manage: 'm', purge: 'p', on: 'storage account' },
      viaKey: true,
    });
  });
});
