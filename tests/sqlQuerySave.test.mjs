import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  defaultQueryFolder,
  ensureSqlExtension,
  fileBaseName,
  suggestQueryFileName,
  workspaceQueryPath,
} from '../src/renderer/components/sql/querySave.ts';

describe('querySave helpers', () => {
  it('ensures .sql extension and strips forbidden path characters', () => {
    assert.equal(ensureSqlExtension('orders'), 'orders.sql');
    assert.equal(ensureSqlExtension('orders.SQL'), 'orders.SQL');
    assert.equal(ensureSqlExtension('  '), 'query.sql');
    assert.equal(ensureSqlExtension('a/b:c*d'), 'a_b_c_d.sql');
  });

  it('suggests file names from saved title, FROM table, database, or fallback', () => {
    assert.equal(suggestQueryFileName({ currentTitle: 'top-orders.sql', text: 'SELECT 1' }), 'top-orders.sql');
    assert.equal(suggestQueryFileName({ currentTitle: 'Query 1', text: 'SELECT * FROM dbo.Orders WHERE id > 1' }), 'orders.sql');
    assert.equal(suggestQueryFileName({ currentTitle: 'Query 1', database: 'shop', text: 'SELECT now();' }), 'shop-query.sql');
    assert.equal(suggestQueryFileName({ currentTitle: 'Query 2', text: 'SELECT 1' }), 'query-2.sql');
    assert.equal(suggestQueryFileName({}), 'query.sql');
  });

  it('picks existing query folder or defaults to queries/', () => {
    assert.equal(defaultQueryFolder([]), 'queries');
    assert.equal(defaultQueryFolder([{ path: 'scripts/report.sql', kind: 'query' }]), 'scripts');
    assert.equal(defaultQueryFolder([{ path: 'root-query.sql', kind: 'query' }]), '');
  });

  it('joins folder and filename into a clean relative workspace path', () => {
    assert.equal(workspaceQueryPath('queries/', 'orders'), 'queries/orders.sql');
    assert.equal(workspaceQueryPath('/sql/reports/', 'daily.sql'), 'sql/reports/daily.sql');
    assert.equal(workspaceQueryPath('', 'orders'), 'orders.sql');
    assert.equal(fileBaseName('C:\\Users\\Alex\\orders.sql'), 'orders.sql');
    assert.equal(fileBaseName('queries/orders.sql'), 'orders.sql');
  });
});
