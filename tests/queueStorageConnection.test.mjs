// What a user pastes for a storage account's queues (src/shared/queueStorageConnection.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEV_STORAGE_QUEUE_ENDPOINT,
  holdsStorageSecret,
  parseStorageConnection,
  redactStorageSecret,
  sasRights,
} from '../src/shared/queueStorageConnection.ts';

const KEY = 'Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==';
const SAS = 'sv=2022-11-02&ss=q&srt=sco&sp=rwdlacup&se=2026-12-31T00:00:00Z&st=2026-11-01T00:00:00Z&spr=https&sig=abc%2Bdef%3D';

describe('parseStorageConnection: connection strings', () => {
  it('reads an account key connection string', () => {
    assert.deepEqual(
      parseStorageConnection(`DefaultEndpointsProtocol=https;AccountName=contoso;AccountKey=${KEY};EndpointSuffix=core.windows.net`),
      { kind: 'connectionString', accountName: 'contoso', queueEndpoint: 'https://contoso.queue.core.windows.net', auth: 'key', emulator: false },
    );
  });

  it('reads keys whatever their case, trims values, allows a final ";"', () => {
    assert.deepEqual(
      parseStorageConnection(`  defaultendpointsprotocol = http ; ACCOUNTNAME = Contoso ; accountkey=${KEY} ;  `),
      { kind: 'connectionString', accountName: 'contoso', queueEndpoint: 'http://contoso.queue.core.windows.net', auth: 'key', emulator: false },
    );
  });

  it('keeps a sovereign cloud’s suffix', () => {
    assert.equal(
      parseStorageConnection(`DefaultEndpointsProtocol=https;AccountName=contoso;AccountKey=${KEY};EndpointSuffix=core.chinacloudapi.cn`)?.queueEndpoint,
      'https://contoso.queue.core.chinacloudapi.cn',
    );
    assert.equal(
      parseStorageConnection(`AccountName=contoso;AccountKey=${KEY};EndpointSuffix=core.usgovcloudapi.net`)?.queueEndpoint,
      'https://contoso.queue.core.usgovcloudapi.net',
    );
  });

  it('takes an explicit QueueEndpoint, without its final slash', () => {
    assert.deepEqual(
      parseStorageConnection(`AccountName=contoso;AccountKey=${KEY};QueueEndpoint=https://queues.contoso.com/`),
      { kind: 'connectionString', accountName: 'contoso', queueEndpoint: 'https://queues.contoso.com', auth: 'key', emulator: false },
    );
  });

  it('reads a SAS connection string, its account from the queue endpoint', () => {
    assert.deepEqual(
      parseStorageConnection(
        `BlobEndpoint=https://contoso.blob.core.windows.net/;QueueEndpoint=https://contoso.queue.core.windows.net/;SharedAccessSignature=${SAS}`,
      ),
      { kind: 'connectionString', accountName: 'contoso', queueEndpoint: 'https://contoso.queue.core.windows.net', auth: 'sas', emulator: false },
    );
  });

  it('reads Azurite’s connection strings', () => {
    const dev = { kind: 'connectionString', accountName: 'devstoreaccount1', queueEndpoint: DEV_STORAGE_QUEUE_ENDPOINT, auth: 'key', emulator: true };
    assert.equal(DEV_STORAGE_QUEUE_ENDPOINT, 'http://127.0.0.1:10001/devstoreaccount1');
    assert.deepEqual(parseStorageConnection('UseDevelopmentStorage=true'), dev);
    assert.deepEqual(parseStorageConnection('usedevelopmentstorage=TRUE;'), dev);
    assert.deepEqual(
      parseStorageConnection(
        `DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=${KEY};BlobEndpoint=http://127.0.0.1:10000/devstoreaccount1;QueueEndpoint=http://127.0.0.1:10001/devstoreaccount1;`,
      ),
      dev,
    );
    assert.deepEqual(parseStorageConnection('UseDevelopmentStorage=true;DevelopmentStorageProxyUri=http://myproxy.contoso.com'), {
      ...dev,
      queueEndpoint: 'http://myproxy.contoso.com:10001/devstoreaccount1',
    });
    // Azurite in a container, by its name.
    assert.deepEqual(
      parseStorageConnection(`AccountName=devstoreaccount1;AccountKey=${KEY};QueueEndpoint=http://azurite:10001/devstoreaccount1`),
      { ...dev, queueEndpoint: 'http://azurite:10001/devstoreaccount1' },
    );
  });

  it('tells an account whose endpoints leave the queues out', () => {
    assert.deepEqual(
      parseStorageConnection(`BlobEndpoint=https://contoso.blob.core.windows.net/;SharedAccessSignature=${SAS.replace('ss=q', 'ss=b')}`),
      { kind: 'noQueue', accountName: 'contoso' },
    );
    assert.deepEqual(
      parseStorageConnection(`AccountName=contoso;AccountKey=${KEY};BlobEndpoint=https://contoso.blob.core.windows.net/`),
      { kind: 'noQueue', accountName: 'contoso' },
    );
    // A SAS for blobs only, with a queue endpoint all the same.
    assert.deepEqual(
      parseStorageConnection(`QueueEndpoint=https://contoso.queue.core.windows.net/;SharedAccessSignature=${SAS.replace('ss=q', 'ss=bf')}`),
      { kind: 'noQueue', accountName: 'contoso' },
    );
  });

  it('builds the queues’ address when a protocol is given beside other endpoints', () => {
    assert.equal(
      parseStorageConnection(`DefaultEndpointsProtocol=https;AccountName=contoso;AccountKey=${KEY};BlobEndpoint=https://cdn.contoso.com/`)?.queueEndpoint,
      'https://contoso.queue.core.windows.net',
    );
  });

  it('reads an account named without a key as an address', () => {
    assert.deepEqual(parseStorageConnection('AccountName=contoso;EndpointSuffix=core.windows.net'), {
      kind: 'host',
      accountName: 'contoso',
      queueEndpoint: 'https://contoso.queue.core.windows.net',
    });
  });
});

describe('parseStorageConnection: SAS URLs', () => {
  it('reads an account SAS', () => {
    assert.deepEqual(parseStorageConnection(`https://contoso.queue.core.windows.net/?${SAS}`), {
      kind: 'sasUrl',
      accountName: 'contoso',
      queueEndpoint: 'https://contoso.queue.core.windows.net',
      permissions: 'rwdlacup',
      expiresOn: '2026-12-31T00:00:00Z',
      auth: 'sas',
    });
  });

  it('reads a queue’s SAS', () => {
    assert.deepEqual(
      parseStorageConnection('https://contoso.queue.core.windows.net/orders?sv=2022-11-02&sp=rap&se=2026-12-31T00%3A00%3A00Z&sig=xyz'),
      {
        kind: 'sasUrl',
        accountName: 'contoso',
        queueEndpoint: 'https://contoso.queue.core.windows.net',
        queueName: 'orders',
        permissions: 'rap',
        expiresOn: '2026-12-31T00:00:00Z',
        auth: 'sas',
      },
    );
    assert.equal(parseStorageConnection('https://contoso.queue.core.windows.net/orders/messages?sp=p&sig=xyz')?.queueName, 'orders');
  });

  it('reads one pasted without its scheme, or for Azurite', () => {
    assert.equal(parseStorageConnection(`contoso.queue.core.windows.net/?${SAS}`)?.kind, 'sasUrl');
    assert.deepEqual(parseStorageConnection('http://127.0.0.1:10001/devstoreaccount1/orders?sp=raup&sig=xyz'), {
      kind: 'sasUrl',
      accountName: 'devstoreaccount1',
      queueEndpoint: 'http://127.0.0.1:10001/devstoreaccount1',
      queueName: 'orders',
      permissions: 'raup',
      auth: 'sas',
      emulator: true,
    });
  });

  it('tells a SAS of another service', () => {
    assert.deepEqual(parseStorageConnection(`https://contoso.blob.core.windows.net/?${SAS}`), { kind: 'noQueue', accountName: 'contoso' });
    assert.deepEqual(parseStorageConnection(`https://contoso.queue.core.windows.net/?${SAS.replace('ss=q', 'ss=b')}`), {
      kind: 'noQueue',
      accountName: 'contoso',
    });
  });

  it('refuses a query without a signature, and a deeper path', () => {
    assert.equal(parseStorageConnection('https://contoso.queue.core.windows.net/?sv=2022-11-02&sp=r'), null);
    assert.equal(parseStorageConnection('https://contoso.queue.core.windows.net/orders/messages/123?sig=x'), null);
  });
});

describe('parseStorageConnection: addresses', () => {
  it('reads the queue service’s host, with or without its scheme', () => {
    const contoso = { kind: 'host', accountName: 'contoso', queueEndpoint: 'https://contoso.queue.core.windows.net' };
    for (const text of [
      'contoso.queue.core.windows.net',
      'Contoso.Queue.Core.Windows.Net/',
      'https://contoso.queue.core.windows.net',
      'https://contoso.queue.core.windows.net/',
      'https://contoso.queue.core.windows.net:443/',
      '  contoso.queue.core.windows.net  ',
    ]) {
      assert.deepEqual(parseStorageConnection(text), contoso, text);
    }
    assert.deepEqual(parseStorageConnection('https://contoso.queue.core.windows.net/orders'), { ...contoso, queueName: 'orders' });
    assert.deepEqual(parseStorageConnection('contoso.queue.core.chinacloudapi.cn'), {
      kind: 'host',
      accountName: 'contoso',
      queueEndpoint: 'https://contoso.queue.core.chinacloudapi.cn',
    });
    assert.equal(parseStorageConnection('contoso.z12.queue.storage.azure.net')?.accountName, 'contoso');
    assert.equal(parseStorageConnection('contoso-secondary.queue.core.windows.net')?.accountName, 'contoso');
  });

  it('reads Azurite’s address', () => {
    const azurite = { kind: 'host', accountName: 'devstoreaccount1', queueEndpoint: 'http://127.0.0.1:10001/devstoreaccount1', emulator: true };
    assert.deepEqual(parseStorageConnection('http://127.0.0.1:10001/devstoreaccount1'), azurite);
    assert.deepEqual(parseStorageConnection('http://127.0.0.1:10001/devstoreaccount1/'), azurite);
    assert.deepEqual(parseStorageConnection('127.0.0.1:10001/devstoreaccount1'), azurite);
    assert.deepEqual(parseStorageConnection('http://127.0.0.1:10001'), azurite);
    assert.deepEqual(parseStorageConnection('http://localhost:10001/devstoreaccount1'), {
      ...azurite,
      queueEndpoint: 'http://localhost:10001/devstoreaccount1',
    });
  });

  it('refuses account names Azure doesn’t allow', () => {
    for (const text of ['ab.queue.core.windows.net', 'contoso_prod.queue.core.windows.net', 'averyveryverylongaccountname1.queue.core.windows.net']) {
      assert.equal(parseStorageConnection(text), null, text);
    }
  });

  it('tells the address of another service of the account', () => {
    assert.deepEqual(parseStorageConnection('https://contoso.blob.core.windows.net/'), { kind: 'noQueue', accountName: 'contoso' });
    assert.deepEqual(parseStorageConnection('contoso.table.core.windows.net'), { kind: 'noQueue', accountName: 'contoso' });
  });
});

describe('parseStorageConnection: other texts', () => {
  it('is null for what isn’t a storage account', () => {
    for (const text of [
      '',
      '   ',
      'Endpoint=sb://contoso.servicebus.windows.net/;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=abc=',
      'Endpoint=sb://contoso.servicebus.windows.net/;SharedAccessSignature=SharedAccessSignature sr=x&sig=y&se=1&skn=z',
      'Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;',
      'amqp://guest:guest@localhost:5672/',
      'amqps://contoso.servicebus.windows.net',
      'contoso.servicebus.windows.net',
      'https://contoso.servicebus.windows.net/',
      'http://localhost:15672',
      'http://localhost:8161/console',
      'http://localhost:8161/admin',
      'contoso',
      'hello world',
      'just some text; with = signs',
      'SharedAccessSignature=sv=1&sig=2',
      'https://portal.azure.com/#@contoso.onmicrosoft.com/resource/subscriptions/x',
    ]) {
      assert.equal(parseStorageConnection(text), null, text);
    }
  });
});

describe('holdsStorageSecret', () => {
  it('tells a key, a SAS or a signature', () => {
    assert.equal(holdsStorageSecret(`AccountName=contoso;AccountKey=${KEY}`), true);
    assert.equal(holdsStorageSecret(`QueueEndpoint=https://contoso.queue.core.windows.net/;SharedAccessSignature=${SAS}`), true);
    assert.equal(holdsStorageSecret(`https://contoso.queue.core.windows.net/?${SAS}`), true);
    assert.equal(holdsStorageSecret(`sig=abc&sp=r`), true);
    assert.equal(holdsStorageSecret('accountkey = x'), true);
  });

  it('is false for an address or a key-less string', () => {
    assert.equal(holdsStorageSecret('https://contoso.queue.core.windows.net/orders'), false);
    assert.equal(holdsStorageSecret('UseDevelopmentStorage=true'), false);
    assert.equal(holdsStorageSecret('AccountName=contoso;EndpointSuffix=core.windows.net'), false);
    assert.equal(holdsStorageSecret('https://example.com/?design=1'), false);
  });
});

describe('sasRights', () => {
  it('reads the "sp" letters', () => {
    assert.deepEqual(sasRights('rwdlacup'), {
      read: true,
      add: true,
      update: true,
      process: true,
      delete: true,
      list: true,
      create: true,
      write: true,
    });
    assert.deepEqual(sasRights('rap'), {
      read: true,
      add: true,
      update: false,
      process: true,
      delete: false,
      list: false,
      create: false,
      write: false,
    });
    assert.equal(sasRights('').read, false);
    assert.equal(sasRights('RL').list, true);
  });
});

describe('redactStorageSecret', () => {
  it('replaces keys, SAS and signatures, and keeps the rest', () => {
    assert.equal(
      redactStorageSecret(`DefaultEndpointsProtocol=https;AccountName=contoso;AccountKey=${KEY};EndpointSuffix=core.windows.net`),
      'DefaultEndpointsProtocol=https;AccountName=contoso;AccountKey=…;EndpointSuffix=core.windows.net',
    );
    assert.equal(
      redactStorageSecret(`QueueEndpoint=https://contoso.queue.core.windows.net/;SharedAccessSignature=${SAS}`),
      'QueueEndpoint=https://contoso.queue.core.windows.net/;SharedAccessSignature=…',
    );
    assert.equal(
      redactStorageSecret('https://contoso.queue.core.windows.net/orders?sv=2022-11-02&sp=rap&sig=abc%2Bdef%3D&se=2026-12-31'),
      'https://contoso.queue.core.windows.net/orders?sv=2022-11-02&sp=rap&sig=…&se=2026-12-31',
    );
    assert.equal(redactStorageSecret('Failed with "accountkey=abc==" in it'), 'Failed with "accountkey=…" in it');
    assert.equal(redactStorageSecret('nothing secret here'), 'nothing secret here');
  });
});
