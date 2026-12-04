// Acting on messages a broker hands out in order (src/main/brokers/engine/orderedSettle.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { countAhead, messagesAhead, settleInOrder } from '../src/main/brokers/engine/orderedSettle.ts';

describe('countAhead', () => {
  it('counts the other messages before the last target', () => {
    assert.equal(countAhead(['a', 'b', 'c', 'd', 'e'], new Set(['c'])), 2);
    assert.equal(countAhead(['a', 'b', 'c', 'd', 'e'], new Set(['d', 'a'])), 2);
    assert.equal(countAhead(['a', 'b', 'c', 'd'], new Set(['b', 'c'])), 1);
  });

  it('gives 0 when the targets are the first messages', () => {
    assert.equal(countAhead(['a', 'b', 'c', 'd'], new Set(['a'])), 0);
    assert.equal(countAhead(['a', 'b', 'c', 'd'], new Set(['b', 'a'])), 0);
    assert.equal(countAhead(['a', 'b'], new Set()), 0);
  });

  it('can’t tell when a target isn’t shown', () => {
    assert.equal(countAhead(['a', 'b', 'c'], new Set(['b', 'z'])), undefined);
    assert.equal(countAhead([], new Set(['a'])), undefined);
  });
});

describe('messagesAhead', () => {
  it('gives the messages up to the last target, included', () => {
    assert.deepEqual(messagesAhead(['a', 'b', 'c', 'd', 'e'], new Set(['c'])), ['a', 'b', 'c']);
    assert.deepEqual(messagesAhead(['a', 'b', 'c', 'd', 'e'], new Set(['d', 'a'])), ['a', 'b', 'c', 'd']);
    assert.deepEqual(messagesAhead(['a', 'b'], new Set(['a'])), ['a']);
  });

  it('gives none when a target isn’t shown, or there is no target', () => {
    assert.deepEqual(messagesAhead(['a', 'b', 'c'], new Set(['b', 'z'])), []);
    assert.deepEqual(messagesAhead([], new Set(['a'])), []);
    assert.deepEqual(messagesAhead(['a', 'b'], new Set()), []);
  });
});

describe('settleInOrder', () => {
  /** A queue of keys, received in order; what was received is not handed out again. */
  const queueOf = (keys) => {
    const left = [...keys];
    const asked = [];
    return {
      asked,
      receive: async (max) => {
        asked.push(max);
        return left.splice(0, max);
      },
      key: (m) => m,
    };
  };

  it('asks for no more than what is left before the last target', async () => {
    const rx = queueOf(['a', 'b', 'c', 'd', 'e']);
    const targets = new Set(['c']);
    const held = [];
    const applied = [];
    const stop = await settleInOrder(rx, (m) => targets.has(m), held, {
      targets,
      pending: new Set(['a', 'b', 'c']),
      deadline: Date.now() + 10_000,
      signal: undefined,
      onSettled: () => undefined,
      apply: async (m) => void applied.push(m),
    });
    assert.equal(stop, 'done');
    assert.deepEqual(rx.asked, [3]);
    assert.deepEqual(applied, ['c']);
    assert.deepEqual(held, ['a', 'b']);
  });
});
