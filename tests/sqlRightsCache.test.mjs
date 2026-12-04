// The monitor's rights, kept between the board's polls (src/main/sql/rightsCache.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RIGHTS_TTL, RightsCache, usingRights } from '../src/main/sql/rightsCache.ts';

const clock = () => {
  let t = 1_000_000;
  return { now: () => t, tick: (ms) => void (t += ms) };
};

describe('RightsCache', () => {
  it('reads once for the polls that follow, per database', async () => {
    const c = new RightsCache(clock().now);
    let reads = 0;
    const read = (v) => async () => (reads++, v);
    assert.deepEqual(await c.get('Shop', read('a')), { rights: 'a', cached: false });
    assert.deepEqual(await c.get('Shop', read('b')), { rights: 'a', cached: true });
    assert.deepEqual(await c.get('Inventory', read('c')), { rights: 'c', cached: false });
    assert.equal(reads, 2);
  });

  it('reads again after the minute, or when asked', async () => {
    const t = clock();
    const c = new RightsCache(t.now);
    let n = 0;
    const read = async () => ++n;
    assert.equal((await c.get('db', read)).rights, 1);
    t.tick(RIGHTS_TTL - 1);
    assert.equal((await c.get('db', read)).rights, 1);
    t.tick(1);
    assert.deepEqual(await c.get('db', read), { rights: 2, cached: false });
    assert.deepEqual(await c.get('db', read, true), { rights: 3, cached: false });
    assert.deepEqual(await c.get('db', read), { rights: 3, cached: true });
  });

  it('shares a read still going, and keeps none that failed', async () => {
    const c = new RightsCache(clock().now);
    let reads = 0;
    let release;
    const slow = () => (reads++, new Promise((r) => (release = r)));
    const a = c.get('db', slow);
    const b = c.get('db', slow);
    release('ok');
    assert.deepEqual([await a, await b], [{ rights: 'ok', cached: false }, { rights: 'ok', cached: true }]);
    assert.equal(reads, 1);
    const bad = new RightsCache(clock().now);
    await assert.rejects(bad.get('db', async () => Promise.reject(new Error('down'))), /down/);
    assert.deepEqual(await bad.get('db', async () => 'back'), { rights: 'back', cached: false });
  });
});

describe('usingRights', () => {
  const denied = (err) => err?.number === 300;

  it('asks again with the rights read anew when the server refuses what the kept ones allowed', async () => {
    const c = new RightsCache(clock().now);
    let granted = true;
    const read = async () => ({ full: granted });
    const use = async (r) => {
      if (r.full && !granted) throw Object.assign(new Error('VIEW SERVER STATE permission was denied'), { number: 300 });
      return r.full ? 'every session' : 'its own';
    };
    assert.equal((await usingRights(c, 'db', read, use, denied)).value, 'every session');
    granted = false;
    const second = await usingRights(c, 'db', read, use, denied);
    assert.deepEqual([second.value, second.rights], ['its own', { full: false }]);
    // The new rights are the ones kept.
    assert.equal((await c.get('db', read)).cached, true);
  });

  it('throws a refusal that comes with rights just read, and any other failure', async () => {
    const c = new RightsCache(clock().now);
    const read = async () => 'r';
    const refuse = async () => Promise.reject(Object.assign(new Error('no'), { number: 300 }));
    await assert.rejects(usingRights(c, 'db', read, refuse, denied), /no/);
    await usingRights(c, 'other', read, async () => 1, denied);
    let reads = 0;
    await assert.rejects(usingRights(c, 'other', async () => (reads++, 'r'), async () => Promise.reject(new Error('timeout')), denied), /timeout/);
    assert.equal(reads, 0);
  });

  it('reads the rights again when asked, whatever the cache holds', async () => {
    const c = new RightsCache(clock().now);
    let n = 0;
    const read = async () => ++n;
    await usingRights(c, 'db', read, async (r) => r, denied);
    assert.equal((await usingRights(c, 'db', read, async (r) => r, denied, true)).rights, 2);
  });
});
