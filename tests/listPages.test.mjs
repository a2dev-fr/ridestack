// Service Bus admin listings read page by page, the next pages read ahead by offset
// (src/main/brokers/servicebus/listPages.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { listPages } from '../src/main/brokers/servicebus/listPages.ts';

const noWait = () => Promise.resolve();

/**
 * A listing of `total` entities served `size` (or `size(offset)`) at a time, like the admin API: the token is the
 * offset of the next page ($skip). `token(offset, n)` overrides the token a page carries;
 * `fail(token)` makes a page fail. Records the tokens asked for.
 */
function fakeListing(total, size, { token, fail } = {}) {
  const asked = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const listing = () => ({
    byPage: ({ continuationToken } = {}) => ({
      next: async () => {
        asked.push(continuationToken);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        const err = fail?.(continuationToken);
        if (err) throw err;
        const offset = Number(continuationToken ?? 0);
        const n = Math.max(0, Math.min(typeof size === 'function' ? size(offset) : size, total - offset));
        const page = Array.from({ length: n }, (_, i) => offset + i);
        const next = token ? token(offset, n) : offset + n < total ? String(offset + n) : undefined;
        if (next !== undefined) page.continuationToken = next;
        return { done: false, value: page };
      },
    }),
  });
  return { listing, asked, maxInFlight: () => maxInFlight };
}

async function all(listing) {
  const items = [];
  for await (const page of listPages(listing, noWait)) items.push(...page);
  return items;
}

const range = (n) => Array.from({ length: n }, (_, i) => i);

describe('listPages', () => {
  it('lists everything once, in order, reading pages ahead', async () => {
    const fake = fakeListing(351, 100);
    assert.deepEqual(await all(fake.listing), range(351));
    assert.ok(fake.maxInFlight() > 1, 'pages after the first are read at once');
    // Read ahead past the end: a page or two more, never more than three at once.
    assert.ok(fake.asked.length <= 6, `asked ${fake.asked.join(',')}`);
    assert.ok(fake.maxInFlight() <= 3);
  });

  it('asks for one page when everything fits in it', async () => {
    const fake = fakeListing(40, 100);
    assert.deepEqual(await all(fake.listing), range(40));
    assert.deepEqual(fake.asked, [undefined]);
  });

  it('ends on an exact multiple of the page size', async () => {
    const fake = fakeListing(300, 100);
    assert.deepEqual(await all(fake.listing), range(300));
  });

  it('follows the service when it pages otherwise than foreseen', async () => {
    // Pages of 100 at first, then the service hands out 30 at a time.
    const fake = fakeListing(260, (offset) => (offset === 0 ? 100 : 30));
    assert.deepEqual(await all(fake.listing), range(260));
  });

  it('reads one page at a time when the token is not an offset', async () => {
    let call = 0;
    const listing = () => ({
      byPage: () => ({
        next: async () => {
          call += 1;
          const page = [call];
          if (call < 4) page.continuationToken = `opaque-${call}`;
          return { done: false, value: page };
        },
      }),
    });
    assert.deepEqual(await all(listing), [1, 2, 3, 4]);
  });

  it('ends quietly when the first page cannot be read (the emulator)', async () => {
    const fake = fakeListing(10, 100, {
      fail: () => new Error('Error occurred while parsing the response body - cannot form a list of queues'),
    });
    assert.deepEqual(await all(fake.listing), []);
  });

  it('tries a failing page again, then fails the listing', async () => {
    let failures = 0;
    const once = fakeListing(250, 100, {
      fail: (token) => (token === '200' && failures++ === 0 ? new Error('ServerBusy') : undefined),
    });
    assert.deepEqual(await all(once.listing), range(250));

    const always = fakeListing(250, 100, { fail: (token) => (token === '100' ? new Error('ServerBusy') : undefined) });
    await assert.rejects(all(always.listing), /ServerBusy/);
  });

  it('leaves no failure unhandled when the reader stops early', async () => {
    const unhandled = [];
    const onUnhandled = (err) => unhandled.push(err);
    process.on('unhandledRejection', onUnhandled);
    try {
      const fake = fakeListing(1000, 100, { fail: (token) => (Number(token) >= 200 ? new Error('gone') : undefined) });
      for await (const page of listPages(fake.listing, noWait)) {
        assert.equal(page[0], 0);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.deepEqual(unhandled, []);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
