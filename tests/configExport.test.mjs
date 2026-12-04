import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { configExportProblem, isRabbitMqDefinitions, rabbitMqDefinitionsProblem } from '../src/shared/namespaceExport.ts';

const definitions = {
  rabbitmq_version: '4.2.0',
  queues: [{ name: 'orders', durable: true, arguments: { 'x-queue-type': 'quorum' } }],
  exchanges: [{ name: 'events', type: 'topic' }],
  bindings: [{ source: 'events', destination: 'orders', destination_type: 'queue', routing_key: 'order.*' }],
  policies: [{ name: 'dlx', pattern: '^orders$', definition: { 'dead-letter-exchange': 'dlx' } }],
};
const serviceBus = { version: 1, exportedAt: '2026-11-10T00:00:00Z', queues: [{ name: 'orders' }], topics: [] };

describe('configuration files', () => {
  it('tells RabbitMQ definitions from a Service Bus export', () => {
    assert.equal(isRabbitMqDefinitions(definitions), true);
    assert.equal(isRabbitMqDefinitions(serviceBus), false);
    assert.equal(isRabbitMqDefinitions(null), false);
  });
  it('takes each format on its own broker', () => {
    assert.equal(configExportProblem(definitions, 'rabbitmq'), null);
    assert.equal(configExportProblem(serviceBus, 'servicebus'), null);
  });
  it('sends each format back to its broker', () => {
    assert.match(configExportProblem(serviceBus, 'rabbitmq'), /Service Bus/);
    assert.match(configExportProblem(definitions, 'servicebus'), /RabbitMQ/);
  });
  it('says what is wrong in RabbitMQ definitions', () => {
    assert.match(rabbitMqDefinitionsProblem({}), /no "queues"/);
    assert.match(rabbitMqDefinitionsProblem({ queues: [{}] }), /queue needs a name/);
    assert.match(rabbitMqDefinitionsProblem({ exchanges: [{ name: 'x' }] }), /name and a type/);
    assert.match(rabbitMqDefinitionsProblem({ bindings: [{ source: 'x', destination: 'y', destination_type: 'topic' }] }), /queue or exchange/);
    assert.match(rabbitMqDefinitionsProblem({ queues: [], policies: [{ name: 'p', pattern: '.*' }] }), /definition/);
  });
});
