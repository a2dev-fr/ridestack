import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEV_STORAGE_ACCOUNT,
  DEV_STORAGE_BLOB_ENDPOINT,
  DEV_STORAGE_TABLE_ENDPOINT,
  blobSasRights,
  isBlobSpecificInput,
  parseBlobStorageConnection,
} from '../src/shared/storageConnection.ts';

const KEY = 'Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==';
const BLOB_SAS = 'sv=2022-11-02&ss=bfqt&srt=sco&sp=rwdlacupx&se=2026-12-31T00:00:00Z&spr=https&sig=abc%2Bdef%3D';

describe('parseBlobStorageConnection', () => {
  it('parses UseDevelopmentStorage=true for Azurite', () => {
    const parsed = parseBlobStorageConnection('UseDevelopmentStorage=true');
    assert.deepEqual(parsed, {
      kind: 'connectionString',
      accountName: DEV_STORAGE_ACCOUNT,
      blobEndpoint: DEV_STORAGE_BLOB_ENDPOINT,
      tableEndpoint: DEV_STORAGE_TABLE_ENDPOINT,
      auth: 'key',
      emulator: true,
    });
  });

  it('parses standard Azure Storage account key connection string', () => {
    const parsed = parseBlobStorageConnection(
      `DefaultEndpointsProtocol=https;AccountName=MyShopProd;AccountKey=${KEY};EndpointSuffix=core.windows.net`,
    );
    assert.equal(parsed?.kind, 'connectionString');
    if (parsed?.kind === 'connectionString') {
      assert.equal(parsed.accountName, 'myshopprod');
      assert.equal(parsed.blobEndpoint, 'https://myshopprod.blob.core.windows.net');
      assert.equal(parsed.tableEndpoint, 'https://myshopprod.table.core.windows.net');
      assert.equal(parsed.auth, 'key');
      assert.equal(parsed.emulator, false);
    }
  });

  it('parses blob container SAS URL and extracts container + permissions', () => {
    const url = `https://myshopprod.blob.core.windows.net/app-configs?${BLOB_SAS}`;
    const parsed = parseBlobStorageConnection(url);
    assert.equal(parsed?.kind, 'sasUrl');
    if (parsed?.kind === 'sasUrl') {
      assert.equal(parsed.accountName, 'myshopprod');
      assert.equal(parsed.blobEndpoint, 'https://myshopprod.blob.core.windows.net');
      assert.equal(parsed.containerName, 'app-configs');
      assert.equal(isBlobSpecificInput(url), true);
      const rights = blobSasRights(parsed.permissions);
      assert.deepEqual(rights, { read: true, list: true, write: true, delete: true });
    }
  });

  it('recognizes blob-only connection strings without queue endpoint', () => {
    const cs = `BlobEndpoint=https://contoso.blob.core.windows.net;SharedAccessSignature=${BLOB_SAS}`;
    assert.equal(isBlobSpecificInput(cs), true);
    assert.equal(isBlobSpecificInput('UseDevelopmentStorage=true'), false);
  });
});

it('an Entra ID token goes only to an Azure storage host of the account', async () => {
  const { azureStorageAccountOf } = await import('../src/shared/storageConnection.ts');
  assert.equal(azureStorageAccountOf('https://contosofn.blob.core.windows.net', 'blob'), 'contosofn');
  assert.equal(azureStorageAccountOf('https://contosofn.table.core.chinacloudapi.cn/', 'table'), 'contosofn');
  assert.equal(azureStorageAccountOf('https://contosofn.blob.attacker.com', 'blob'), null);
  assert.equal(azureStorageAccountOf('https://contosofn.blob.core.windows.net.attacker.com', 'blob'), null);
  assert.equal(azureStorageAccountOf('http://contosofn.blob.core.windows.net', 'blob'), null);
  assert.equal(azureStorageAccountOf('https://contosofn.blob.core.windows.net:444', 'blob'), null);
  assert.equal(azureStorageAccountOf('https://contosofn.table.core.windows.net', 'blob'), null);
});
