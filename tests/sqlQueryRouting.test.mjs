// Where a request for the console goes (src/renderer/components/sql/sqlQueryRouting.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newQueryText, opensNewQuery } from '../src/renderer/components/sql/sqlQueryRouting.ts';

const request = { database: 'shop', text: 'SELECT * FROM orders LIMIT 100' };

describe('opensNewQuery', () => {
  for (const engine of ['postgres', 'sqlserver']) {
    it(`reuses the blank a new ${engine} tab starts with`, () => {
      assert.equal(opensNewQuery({ database: 'shop', text: newQueryText(engine) }, request, engine), false);
    });
  }

  it('reuses an emptied tab', () => {
    assert.equal(opensNewQuery({ database: 'shop', text: ' \n' }, request, 'postgres'), false);
  });

  it('opens a new tab beside a query the user wrote', () => {
    assert.equal(opensNewQuery({ database: 'shop', text: 'select count(*) from customers' }, request, 'postgres'), true);
  });

  it('opens a new tab beside a query a table already sent, so the next table keeps it open', () => {
    const fromOrders = { database: 'shop', text: 'SELECT * FROM orders LIMIT 100' };
    assert.equal(opensNewQuery(fromOrders, { database: 'shop', text: 'SELECT * FROM customers LIMIT 100' }, 'postgres'), true);
  });

  it('lands the same request where it did', () => {
    assert.equal(opensNewQuery({ ...request }, request, 'postgres'), false);
  });

  it('opens a new tab for the same text on another database', () => {
    assert.equal(opensNewQuery({ ...request, database: 'messaging' }, request, 'postgres'), true);
  });

  it('has nothing to open beside without a panel', () => {
    assert.equal(opensNewQuery(undefined, request, 'postgres'), false);
  });
});
