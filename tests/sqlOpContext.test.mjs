// Unit tests for SQL operation cancellation context (src/main/sql/opContext.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SqlCancelledError,
  cancelSqlOp,
  isOpCancelled,
  registerOpCancel,
  runInSqlOp,
  sqlOpContext,
} from '../src/main/sql/opContext.ts';

describe('sqlOpContext', () => {
  it('propagates opId across async boundaries and invokes registered cancel handlers', async () => {
    let cancelled = false;
    let seenId;
    let resolvePending;
    const pending = new Promise((resolve) => {
      resolvePending = resolve;
    });

    const run = runInSqlOp('op-1', async () => {
      await Promise.resolve();
      seenId = sqlOpContext.getStore();
      const unreg = registerOpCancel(seenId, () => {
        cancelled = true;
        resolvePending('stopped');
      });
      const result = await pending;
      unreg();
      return result;
    });

    await new Promise((r) => setTimeout(r, 10));
    assert.equal(isOpCancelled('op-1'), false);
    cancelSqlOp('op-1');
    assert.equal(isOpCancelled('op-1'), true);
    assert.equal(cancelled, true);
    assert.equal(await run, 'stopped');
    assert.equal(seenId, 'op-1');
    // Cleaned up after completion.
    assert.equal(isOpCancelled('op-1'), false);
  });

  it('invokes cancel handler immediately if registered after cancelSqlOp', async () => {
    let called = false;
    await runInSqlOp('op-2', async () => {
      cancelSqlOp('op-2');
      const unreg = registerOpCancel('op-2', () => {
        called = true;
      });
      unreg();
    });
    assert.equal(called, true);
  });

  it('creates a SqlCancelledError with expected name and message', () => {
    const err = new SqlCancelledError();
    assert.equal(err.name, 'SqlCancelledError');
    assert.equal(err.message, 'Stopped.');
  });
});
