import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyError, toAppError } from '../src/shared/errors.ts';

/** A system error as Node throws it. */
function systemError(code, syscall, message) {
  return Object.assign(new Error(message), { code, syscall, errno: -4078 });
}

/**
 * What core-amqp makes of a system error: the fields kept, the code replaced by
 * "GeneralError", the system code at the start of the message.
 */
function messagingError(systemCode, syscall, rest) {
  return Object.assign(new Error(`${systemCode}: ${rest}`), {
    name: 'MessagingError',
    code: 'GeneralError',
    syscall,
    errno: -4078,
    address: '127.0.0.1',
    port: 5671,
    retryable: false,
  });
}

describe('classifyError, system errors', () => {
  it('reads Node codes', () => {
    assert.equal(classifyError(systemError('ECONNREFUSED', 'connect', 'connect ECONNREFUSED 127.0.0.1:5671')), 'network');
    assert.equal(classifyError(systemError('ETIMEDOUT', 'connect', 'connect ETIMEDOUT 10.0.0.1:5671')), 'timeout');
  });

  it('reads a system error the Service Bus SDK gave its own code', () => {
    assert.equal(classifyError(messagingError('ECONNREFUSED', 'connect', 'connect ECONNREFUSED 127.0.0.1:5399')), 'network');
    assert.equal(classifyError(messagingError('ENOTFOUND', 'getaddrinfo', 'getaddrinfo ENOTFOUND acme.servicebus.windows.net')), 'network');
    assert.equal(classifyError(messagingError('ECONNRESET', 'read', 'read ECONNRESET')), 'network');
    assert.equal(classifyError(messagingError('ETIMEDOUT', 'connect', 'connect ETIMEDOUT 10.0.0.1:5671')), 'timeout');
  });

  it('reads it as the cause of the error Ridestack gets', () => {
    const outer = Object.assign(new Error('ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:5399'), {
      name: 'ServiceBusError',
      code: 'GeneralError',
      cause: messagingError('ECONNREFUSED', 'connect', 'connect ECONNREFUSED 127.0.0.1:5399'),
    });
    assert.equal(classifyError(outer), 'network');
  });

  it('takes an unknown code on a connection call for the network', () => {
    assert.equal(classifyError(messagingError('EWHATEVER', 'connect', 'connect EWHATEVER 127.0.0.1:5671')), 'network');
  });

  it('leaves other system errors to the rest of the rules', () => {
    // A file that can't be opened is no network error.
    assert.equal(classifyError(messagingError('ENOENT', 'open', "open 'C:\\missing.json'")), 'refused');
    // Without syscall and errno, a message that merely starts like one proves nothing.
    assert.equal(classifyError(new Error('ECONNREFUSED: written by hand')), 'refused');
  });
});

describe('an error without a message', () => {
  it('takes the words of its first cause that has some', () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5550'), { code: 'ECONNREFUSED' });
    const outer = new AggregateError([refused], '');
    assert.equal(toAppError(outer, { op: 'peek' }).message, 'connect ECONNREFUSED 127.0.0.1:5550');
    assert.equal(toAppError(new Error(''), { op: 'peek' }).message, 'Unknown error');
  });
});

describe('the Service Bus SDK’s refusals of a message’s fields', () => {
  it('are refusals, not bugs', () => {
    assert.equal(classifyError(new TypeError("The fields 'partitionKey' and 'sessionId' cannot have different values.")), 'refused');
    assert.equal(classifyError(new TypeError("Cannot read properties of undefined (reading 'x')")), 'bug');
  });
});
