import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  actionCounts,
  actionTitle,
  actionWhere,
  copies,
  messages,
  purgeCounts,
  sendCounts,
  sendTitle,
  STOPPED_TITLES,
  subqueueField,
} from '../src/renderer/receipts.ts';

const before = { active: 1243, deadLetter: 12, transferDeadLetter: 3, scheduled: 2 };

describe('receipt titles', () => {
  it('says how many, singular or plural', () => {
    assert.equal(messages(1), '1 message');
    assert.equal(messages(0), '0 messages');
    assert.equal(messages(2, 'scheduled message'), '2 scheduled messages');
  });

  it('words each bulk action', () => {
    assert.equal(actionTitle('delete', 3), 'Deleted 3 messages');
    assert.equal(actionTitle('delete', 1), 'Deleted 1 message');
    assert.equal(actionTitle('deadLetter', 5), 'Moved 5 messages to dead-letter');
    assert.equal(actionTitle('resubmit', 12), 'Resubmitted 12 messages');
    assert.equal(actionTitle('move', 8, 'payments'), 'Moved 8 messages to payments');
    assert.equal(actionTitle('cancelScheduled', 2), 'Cancelled 2 scheduled messages');
    assert.equal(STOPPED_TITLES.delete, 'Delete stopped');
  });

  it('says where: the entity, its part, where messages went', () => {
    assert.equal(actionWhere('orders', 'active', 'delete'), 'orders · Active');
    assert.equal(actionWhere('orders', 'deadLetter', 'resubmit'), 'orders · Dead-letter');
    assert.equal(actionWhere('orders', 'active', 'move', 'payments'), 'orders · Active → payments');
    assert.equal(actionWhere('orders', 'active', 'deadLetter'), 'orders · Active → Dead-letter');
  });
});

describe('the part an action reads', () => {
  it('maps the dead-letter flags to a count', () => {
    assert.equal(subqueueField(false), 'active');
    assert.equal(subqueueField(true), 'deadLetter');
    assert.equal(subqueueField(true, true), 'transferDeadLetter');
    assert.equal(subqueueField(false, true), 'active');
  });
});

describe('the counts a purge reads again', () => {
  it('expects an emptied part to read 0', () => {
    assert.deepEqual(purgeCounts('q:orders', 'active', before, 1243, true), [
      { entity: 'q:orders', field: 'active', label: 'Active messages', before: 1243, expected: 0 },
    ]);
  });

  it('expects what is left after a date range or a stop', () => {
    assert.equal(purgeCounts('q:orders', 'active', before, 312, false)[0].expected, 931);
    assert.equal(purgeCounts('q:orders', 'deadLetter', before, 20, false)[0].expected, 0);
  });

  it('plans nothing without a count before', () => {
    assert.deepEqual(purgeCounts('q:orders', 'active', undefined, 3, true), []);
    assert.deepEqual(purgeCounts('q:orders', 'active', { deadLetter: 1 }, 3, true), []);
  });
});

describe('the counts a bulk action reads again', () => {
  const plan = (input) => actionCounts({ target: 'q:orders', before, ...input }).map((p) => [p.label, p.before, p.expected]);

  it('delete: the part the messages left', () => {
    assert.deepEqual(plan({ action: 'delete', field: 'active', done: 3 }), [['Active messages', 1243, 1240]]);
    assert.deepEqual(plan({ action: 'delete', field: 'transferDeadLetter', done: 3 }), [['Transfer dead-letter', 3, 0]]);
  });

  it('move to dead-letter: both parts', () => {
    assert.deepEqual(plan({ action: 'deadLetter', field: 'active', done: 5 }), [
      ['Active messages', 1243, 1238],
      ['Dead-letter', 12, 17],
    ]);
  });

  it('resubmit from dead-letter: back among the active messages', () => {
    assert.deepEqual(plan({ action: 'resubmit', field: 'deadLetter', done: 12 }), [
      ['Dead-letter', 12, 0],
      ['Active messages', 1243, 1255],
    ]);
  });

  it('resubmit of active messages counts them once', () => {
    assert.deepEqual(plan({ action: 'resubmit', field: 'active', done: 2 }), [['Active messages', 1243, 1241]]);
  });

  it('move: the destination, by its name, when its counts are known', () => {
    const destination = { id: 'q:payments', label: 'payments', before: { active: 87 } };
    const planned = actionCounts({ action: 'move', target: 'q:orders', field: 'active', before, destination, done: 12 });
    assert.deepEqual(
      planned.map((p) => [p.entity, p.label, p.before, p.expected]),
      [
        ['q:orders', 'Active messages', 1243, 1231],
        ['q:payments', 'payments · Active', 87, 99],
      ],
    );
    const unknown = actionCounts({ action: 'move', target: 'q:orders', field: 'active', before, destination: { ...destination, before: undefined }, done: 12 });
    assert.equal(unknown.length, 1);
  });

  it('cancel scheduled: the scheduled count', () => {
    assert.deepEqual(plan({ action: 'cancelScheduled', field: 'active', done: 2 }), [['Scheduled', 2, 0]]);
  });

  it('takes a count behind what left as at least that', () => {
    assert.deepEqual(plan({ action: 'delete', field: 'deadLetter', done: 50 }), [['Dead-letter', 50, 0]]);
    assert.deepEqual(purgeCounts('q:orders', 'active', { active: 0 }, 7800, true).map((p) => [p.before, p.expected]), [[7800, 0]]);
  });

  it('leaves out what the broker doesn’t count', () => {
    assert.deepEqual(actionCounts({ action: 'deadLetter', target: 'q', field: 'active', before: undefined, done: 1 }), []);
  });

  it('a dead-letter queue of its own (RabbitMQ): its messages are dead letters, not active ones', () => {
    assert.deepEqual(plan({ action: 'resubmit', field: 'active', done: 12, role: 'dead-letter' }), [['Dead letters', 1243, 1231]]);
    assert.equal(actionWhere('dlx/dead-letters', 'active', 'resubmit', undefined, 'dead-letter'), 'dlx/dead-letters');
    assert.equal(actionWhere('orders', 'active', 'resubmit'), 'orders · Active');
  });
});

describe('the counts messages sent from Resend… or the editor change', () => {
  const payments = { id: 'q:payments', label: 'payments', before: { active: 87 } };
  const plan = (input) =>
    sendCounts({ source: 'q:orders', sourceBefore: before, ...input }).map((p) => [p.entity, p.label, p.before, p.expected]);

  it('copies: only where they went', () => {
    assert.deepEqual(plan({ field: 'active', destination: payments, sent: 12, removed: false }), [['q:payments', 'payments · Active', 87, 99]]);
  });

  it('copies sent back to the same queue add up there', () => {
    assert.deepEqual(plan({ field: 'active', destination: { ...payments, id: 'q:orders' }, sent: 2, removed: false }), [
      ['q:orders', 'Active messages', 1243, 1245],
    ]);
  });

  it('a dead letter resubmitted to its queue: out of one part, into the other', () => {
    assert.deepEqual(plan({ field: 'deadLetter', destination: { ...payments, id: 'q:orders' }, sent: 1, removed: true }), [
      ['q:orders', 'Dead-letter', 12, 11],
      ['q:orders', 'Active messages', 1243, 1244],
    ]);
  });

  it('moved to the same part it came from: one count, unchanged', () => {
    assert.deepEqual(plan({ field: 'active', destination: { ...payments, id: 'q:orders' }, sent: 1, removed: true }), [
      ['q:orders', 'Active messages', 1243, 1243],
    ]);
  });

  it('sent to another connection: only what left here', () => {
    assert.deepEqual(plan({ field: 'deadLetter', sent: 1, removed: true }), [['q:orders', 'Dead-letter', 12, 11]]);
    assert.deepEqual(plan({ field: 'active', sent: 3, removed: false }), []);
  });

  it('words it', () => {
    assert.equal(copies(1), '1 copy');
    assert.equal(sendTitle(12, 'active', false, 'payments'), 'Sent 12 copies to payments');
    assert.equal(sendTitle(1, 'deadLetter', true, 'orders'), 'Resubmitted 1 message');
    assert.equal(sendTitle(1, 'active', true, 'payments'), 'Moved 1 message to payments');
  });
});
