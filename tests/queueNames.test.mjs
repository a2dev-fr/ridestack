// Queue Storage queue names (src/shared/queueNames.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { QUEUE_DEAD_LETTER_SUFFIX, checkQueueName, isHostQueue, pairDeadLetterQueues } from '../src/shared/queueNames.ts';

const failed = (name) => `${name}${QUEUE_DEAD_LETTER_SUFFIX}`;

describe('pairDeadLetterQueues', () => {
  it('pairs each queue with its dead-letter queue, in the given order', () => {
    assert.equal(QUEUE_DEAD_LETTER_SUFFIX, '-poison');
    assert.deepEqual(pairDeadLetterQueues(['orders', failed('orders'), 'payments', 'emails', failed('emails')]), {
      queues: ['orders', 'payments', 'emails'],
      deadLetterOf: { orders: failed('orders'), emails: failed('emails') },
    });
    assert.deepEqual(pairDeadLetterQueues([failed('b'), 'a', 'b']), { queues: ['a', 'b'], deadLetterOf: { b: failed('b') } });
  });

  it('keeps a dead-letter queue whose queue isn’t listed as a queue', () => {
    assert.deepEqual(pairDeadLetterQueues(['orders', failed('invoices')]), { queues: ['orders', failed('invoices')], deadLetterOf: {} });
  });

  it('pairs a dead-letter queue’s own dead-letter queue only when its queue isn’t listed', () => {
    assert.deepEqual(pairDeadLetterQueues(['orders', failed('orders'), failed(failed('orders'))]), {
      queues: ['orders', failed(failed('orders'))],
      deadLetterOf: { orders: failed('orders') },
    });
    assert.deepEqual(pairDeadLetterQueues([failed('orders'), failed(failed('orders'))]), {
      queues: [failed('orders')],
      deadLetterOf: { [failed('orders')]: failed(failed('orders')) },
    });
  });

  it('is empty for an empty listing', () => {
    assert.deepEqual(pairDeadLetterQueues([]), { queues: [], deadLetterOf: {} });
    assert.deepEqual(pairDeadLetterQueues([QUEUE_DEAD_LETTER_SUFFIX]), { queues: [QUEUE_DEAD_LETTER_SUFFIX], deadLetterOf: {} });
  });
});

describe('checkQueueName', () => {
  it('accepts Azure’s names', () => {
    for (const name of ['abc', 'orders', 'orders-2026', '1st-queue', 'a1b', 'a'.repeat(63), 'a-b-c']) {
      assert.equal(checkQueueName(name), null, name);
    }
  });

  it('says why a name is refused', () => {
    assert.match(checkQueueName(''), /3 to 63/);
    assert.equal(checkQueueName('ab'), 'At least 3 characters.');
    assert.equal(checkQueueName('a'.repeat(64)), 'At most 63 characters.');
    assert.match(checkQueueName('Orders'), /lowercase/);
    assert.equal(checkQueueName('my queue'), 'A space isn’t allowed: use lowercase letters, digits and hyphens.');
    assert.equal(checkQueueName('my_queue'), '“_” isn’t allowed: use lowercase letters, digits and hyphens.');
    assert.equal(checkQueueName('-orders'), 'Start and end with a letter or a digit.');
    assert.equal(checkQueueName('orders-'), 'Start and end with a letter or a digit.');
    assert.equal(checkQueueName('my--queue'), 'No two hyphens in a row.');
  });
});

describe('isHostQueue', () => {
  it('tells Azure Functions’ own queues', () => {
    assert.equal(isHostQueue('azure-webjobs-blobtrigger-myfunctionapp'), true);
    assert.equal(isHostQueue('webjobs-blobtrigger-poison'), true);
    assert.equal(isHostQueue('orders'), false);
    assert.equal(isHostQueue('my-azure-webjobs-queue'), false);
  });
});
