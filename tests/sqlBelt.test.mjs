// The console's changes (src/shared/sqlClassify.ts, lot 2): kinds of statement, the seat belt,
// what each environment level lets the console run.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { beltStop, changeKinds, classifySql, writeRefusal } from '../src/shared/sqlClassify.ts';

describe('changeKinds', () => {
  it('lists every kind a text makes, logins with GRANT', () => {
    assert.deepEqual(changeKinds(classifySql('sqlserver', 'UPDATE t SET a = 1 WHERE id = 2; DELETE FROM u WHERE x = 1')), ['update', 'delete']);
    assert.deepEqual(changeKinds(classifySql('sqlserver', 'CREATE LOGIN bob WITH PASSWORD = \'x\'')), ['grant']);
    assert.deepEqual(changeKinds(classifySql('postgres', 'CREATE INDEX i ON t (a); DROP TABLE x;')), ['create', 'drop']);
    assert.deepEqual(changeKinds(classifySql('sqlserver', 'EXEC dbo.Archive')), ['exec']);
    assert.deepEqual(changeKinds(classifySql('sqlserver', 'EXEC sp_help \'t\'')), []);
    assert.deepEqual(changeKinds(classifySql('postgres', 'SELECT 1')), []);
  });
  it('sees T-SQL statements without semicolons one by one', () => {
    assert.deepEqual(changeKinds(classifySql('sqlserver', 'UPDATE t SET a = 1 WHERE id = 2\nTRUNCATE TABLE u')), ['update', 'truncate']);
  });
});

describe('beltStop', () => {
  it('stops an UPDATE or a DELETE without WHERE', () => {
    assert.match(beltStop(classifySql('postgres', 'DELETE FROM orders')).text, /DELETE without WHERE, line 1: it changes every row of orders/);
    assert.equal(beltStop(classifySql('postgres', 'DELETE FROM orders WHERE id = 1')), null);
    assert.equal(beltStop(classifySql('sqlserver', 'UPDATE t SET a = 1 WHERE id IN (SELECT id FROM u)')), null);
  });
  it('sees the second statement’s missing WHERE in T-SQL without semicolons', () => {
    assert.ok(beltStop(classifySql('sqlserver', 'UPDATE t SET a = 1 WHERE id = 2\nDELETE FROM u')));
  });
});

describe('writeRefusal', () => {
  it('rows only where the environment lets messages change', () => {
    assert.equal(writeRefusal('postgres', classifySql('postgres', 'UPDATE t SET a = 1 WHERE id = 2'), 'messages'), null);
    assert.match(writeRefusal('postgres', classifySql('postgres', 'DROP TABLE t'), 'messages'), /rows only \(this is DROP\)/);
    assert.match(writeRefusal('sqlserver', classifySql('sqlserver', 'EXEC dbo.x'), 'messages'), /rows only/);
    assert.equal(writeRefusal('sqlserver', classifySql('sqlserver', 'EXEC dbo.x'), 'all'), null);
  });
  it('refuses the transaction’s own control and USE', () => {
    assert.match(writeRefusal('sqlserver', classifySql('sqlserver', 'BEGIN TRAN; UPDATE t SET a = 1 WHERE b = 2; COMMIT'), 'all'), /transaction of its own/);
    assert.match(writeRefusal('postgres', classifySql('postgres', 'COMMIT'), 'all'), /transaction of its own/);
  });
  it('reads only where the environment allows reading', () => {
    assert.match(writeRefusal('sqlserver', classifySql('sqlserver', 'DELETE FROM t WHERE a = 1'), 'read'), /reads only/);
  });
});
