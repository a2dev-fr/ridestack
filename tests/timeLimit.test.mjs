// The time limit of the changes Ridestack makes itself for AI assistants (src/main/mcp/changes.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withinTime } from '../src/main/mcp/timeLimit.ts';

const after = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));

test('work that ends in time gives its result, and nothing is aborted', async () => {
  const abort = new AbortController();
  assert.equal(await withinTime(after(5, 'done'), 200, abort, 'late'), 'done');
  assert.equal(abort.signal.aborted, false);
});

test('work that fails in time fails with its own error', async () => {
  const abort = new AbortController();
  await assert.rejects(withinTime(Promise.reject(new Error('refused')), 200, abort, 'late'), /refused/);
  assert.equal(abort.signal.aborted, false);
});

test('work that never ends is given up: the error says why and the signal is aborted with it', async () => {
  const abort = new AbortController();
  const never = new Promise(() => undefined);
  await assert.rejects(withinTime(never, 20, abort, 'It didn’t end in time'), /didn’t end in time/);
  assert.equal(abort.signal.aborted, true);
  assert.match(abort.signal.reason.message, /didn’t end in time/);
});

test('the timer is cleared once the work ends: nothing keeps the process alive', async () => {
  const abort = new AbortController();
  const started = Date.now();
  await withinTime(Promise.resolve(1), 60_000, abort, 'late');
  // The test runner would hang 60 s on a timer left behind.
  assert.ok(Date.now() - started < 1_000);
});
