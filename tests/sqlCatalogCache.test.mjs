// The catalog the console's panels share (src/renderer/components/sql/sqlCatalogCache.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CATALOG_TTL_MS, forgetCatalogs, onCatalogsForgotten, readCatalog } from '../src/renderer/components/sql/sqlCatalogCache.ts';

/** A tab's api: every read is one call, answered when the test says so. */
function fakeApi() {
  const calls = [];
  return {
    calls,
    sqlCatalog: (database) =>
      new Promise((resolve, reject) => {
        calls.push({ database, resolve: () => resolve({ database, n: calls.length }), reject });
      }),
  };
}

describe('the catalog shared by the panels of a tab', () => {
  it('is read once for panels that ask while it is being read, and after', async () => {
    const api = fakeApi();
    const a = readCatalog(api, 'Shop');
    const b = readCatalog(api, 'Shop');
    assert.equal(api.calls.length, 1);
    api.calls[0].resolve();
    const [x, y] = await Promise.all([a, b]);
    assert.equal(x, y, 'one object, held by every panel');
    assert.equal(await readCatalog(api, 'Shop'), x);
    assert.equal(api.calls.length, 1);
  });

  it('is one per database', async () => {
    const api = fakeApi();
    void readCatalog(api, 'Shop');
    void readCatalog(api, 'Inventory');
    assert.deepEqual(api.calls.map((c) => c.database), ['Shop', 'Inventory']);
  });

  it('is one per tab', () => {
    const one = fakeApi();
    const two = fakeApi();
    void readCatalog(one, 'Shop');
    void readCatalog(two, 'Shop');
    assert.equal(one.calls.length, 1);
    assert.equal(two.calls.length, 1);
  });

  it('is read again when it is old, not before', async () => {
    const api = fakeApi();
    let clock = 1_000;
    const now = () => clock;
    const first = readCatalog(api, 'Shop', null, now);
    api.calls[0].resolve();
    await first;
    clock += CATALOG_TTL_MS - 1;
    await readCatalog(api, 'Shop', null, now);
    assert.equal(api.calls.length, 1);
    clock += 2;
    void readCatalog(api, 'Shop', null, now);
    assert.equal(api.calls.length, 2);
  });

  it('is read again when the tab read its server again', async () => {
    const api = fakeApi();
    const first = readCatalog(api, 'Shop', 'server 1');
    api.calls[0].resolve();
    await first;
    await readCatalog(api, 'Shop', 'server 1');
    assert.equal(api.calls.length, 1);
    void readCatalog(api, 'Shop', 'server 2');
    assert.equal(api.calls.length, 2);
  });

  it('does not keep a read that failed', async () => {
    const api = fakeApi();
    const a = readCatalog(api, 'Shop');
    const b = readCatalog(api, 'Shop');
    api.calls[0].reject(new Error('timeout'));
    await assert.rejects(a, /timeout/);
    await assert.rejects(b, /timeout/);
    void readCatalog(api, 'Shop');
    assert.equal(api.calls.length, 2, 'the next panel tries again');
  });

  it('is read again once a change was applied', async () => {
    const api = fakeApi();
    const first = readCatalog(api, 'Shop');
    void readCatalog(api, 'Inventory');
    api.calls[0].resolve();
    await first;
    forgetCatalogs(api, 'Shop');
    void readCatalog(api, 'Shop');
    void readCatalog(api, 'Inventory');
    assert.deepEqual(api.calls.map((c) => c.database), ['Shop', 'Inventory', 'Shop']);
    forgetCatalogs(api);
    void readCatalog(api, 'Inventory');
    assert.equal(api.calls.length, 4);
    assert.doesNotThrow(() => forgetCatalogs(fakeApi(), 'Shop'));
  });

  it('a read that fails after it was forgotten does not drop the newer one', async () => {
    const api = fakeApi();
    const old = readCatalog(api, 'Shop');
    forgetCatalogs(api, 'Shop');
    const fresh = readCatalog(api, 'Shop');
    api.calls[0].reject(new Error('late failure'));
    await assert.rejects(old, /late failure/);
    assert.equal(await Promise.race([fresh, Promise.resolve('pending')]), 'pending');
    void readCatalog(api, 'Shop');
    assert.equal(api.calls.length, 2, 'the newer read is still shared');
  });

  it('tells the ones who asked when a change may have changed a schema, until they stop', () => {
    const api = fakeApi();
    let told = 0;
    const stop = onCatalogsForgotten(api, () => told++);
    forgetCatalogs(api, 'Shop');
    forgetCatalogs(api);
    assert.equal(told, 2, 'also when no catalog was read yet');
    stop();
    forgetCatalogs(api, 'Shop');
    assert.equal(told, 2);
    forgetCatalogs(fakeApi(), 'Shop');
    assert.equal(told, 2, 'another tab is not told');
  });
});
