import test from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_CLOSE_MS, IdleSweeper, realClock } from '../src/main/sql/idleSweeper.ts';

/** A clock the test turns by hand: `advance` runs the repeating timer as many times as it would have fired. */
function fakeClock() {
  let now = 1_000_000;
  const timers = new Set();
  return {
    now: () => now,
    every(ms, fn) {
      const t = { ms, fn, next: now + ms };
      timers.add(t);
      return { stop: () => timers.delete(t) };
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter((t) => t.next <= end).sort((a, b) => a.next - b.next)[0];
        if (!due) break;
        now = due.next;
        due.next += due.ms;
        due.fn();
      }
      now = end;
    },
    timers,
  };
}

const slot = () => ({ busy: 0, last: 0 });

test('a slot unused for five minutes is handed over, once', () => {
  const clock = fakeClock();
  const closed = [];
  const sweeper = new IdleSweeper((s) => closed.push(s), IDLE_CLOSE_MS, clock);
  const a = slot();
  sweeper.add(a);
  clock.advance(IDLE_CLOSE_MS - 1000);
  assert.deepEqual(closed, []);
  clock.advance(61_000);
  assert.deepEqual(closed, [a]);
  clock.advance(IDLE_CLOSE_MS * 3);
  assert.deepEqual(closed, [a]);
});

test('a slot with a call running or waiting is never closed, and counts from the call’s end', () => {
  const clock = fakeClock();
  const closed = [];
  const sweeper = new IdleSweeper((s) => closed.push(s), IDLE_CLOSE_MS, clock);
  const a = slot();
  sweeper.add(a);
  sweeper.begin(a);
  sweeper.begin(a);
  clock.advance(IDLE_CLOSE_MS * 4);
  assert.deepEqual(closed, []);
  sweeper.end(a);
  clock.advance(IDLE_CLOSE_MS * 4);
  assert.deepEqual(closed, [], 'one call is still there');
  sweeper.end(a);
  clock.advance(IDLE_CLOSE_MS - 61_000);
  assert.deepEqual(closed, [], 'the five minutes start when the last call ends');
  clock.advance(120_000);
  assert.deepEqual(closed, [a]);
});

test('use keeps a slot open: each call restarts the countdown', () => {
  const clock = fakeClock();
  const closed = [];
  const sweeper = new IdleSweeper((s) => closed.push(s), IDLE_CLOSE_MS, clock);
  const a = slot();
  sweeper.add(a);
  for (let i = 0; i < 5; i++) {
    clock.advance(IDLE_CLOSE_MS - 90_000);
    sweeper.begin(a);
    sweeper.end(a);
  }
  assert.deepEqual(closed, []);
});

test('a call that begins just before a sweep wins: sweep leaves the busy slot', () => {
  const clock = fakeClock();
  const closed = [];
  const sweeper = new IdleSweeper((s) => closed.push(s), IDLE_CLOSE_MS, clock);
  const a = slot();
  const b = slot();
  sweeper.add(a);
  sweeper.add(b);
  clock.advance(IDLE_CLOSE_MS - 10_000);
  sweeper.begin(a);
  clock.advance(15_000);
  assert.deepEqual(closed, [b]);
  assert.equal(a.busy, 1);
});

test('a slot is out of the watch before onIdle runs, so it is never handed over twice', () => {
  const clock = fakeClock();
  const sweeper = new IdleSweeper(
    (s) => {
      assert.equal(sweeper.sweep(), 0, 'never handed over twice');
      s.closed = true;
    },
    IDLE_CLOSE_MS,
    clock,
  );
  const a = slot();
  sweeper.add(a);
  clock.advance(IDLE_CLOSE_MS + 61_000);
  assert.equal(a.closed, true);
});

test('delete forgets a slot, and the timer stops with the last one', () => {
  const clock = fakeClock();
  const closed = [];
  const sweeper = new IdleSweeper((s) => closed.push(s), IDLE_CLOSE_MS, clock);
  const a = slot();
  sweeper.add(a);
  assert.equal(clock.timers.size, 1);
  sweeper.delete(a);
  assert.equal(clock.timers.size, 0);
  clock.advance(IDLE_CLOSE_MS * 2);
  assert.deepEqual(closed, []);
  sweeper.add(a);
  assert.equal(clock.timers.size, 1);
});

test('dispose clears the timer and the slots', () => {
  const clock = fakeClock();
  const closed = [];
  const sweeper = new IdleSweeper((s) => closed.push(s), IDLE_CLOSE_MS, clock);
  sweeper.add(slot());
  sweeper.add(slot());
  sweeper.dispose();
  assert.equal(clock.timers.size, 0);
  clock.advance(IDLE_CLOSE_MS * 2);
  assert.deepEqual(closed, []);
});

test('end never goes below zero', () => {
  const sweeper = new IdleSweeper(() => undefined, IDLE_CLOSE_MS, fakeClock());
  const a = slot();
  sweeper.end(a);
  assert.equal(a.busy, 0);
});

test('the real clock’s timer is unref’d: it never keeps the process alive', () => {
  const made = [];
  const real = globalThis.setInterval;
  globalThis.setInterval = (...args) => {
    const t = real(...args);
    made.push(t);
    return t;
  };
  let handle;
  try {
    handle = realClock.every(60_000, () => undefined);
  } finally {
    globalThis.setInterval = real;
  }
  assert.equal(made.length, 1);
  assert.equal(made[0].hasRef(), false);
  handle.stop();
});
