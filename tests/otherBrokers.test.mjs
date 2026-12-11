// Pure multi-broker logic: RabbitMQ entity IDs, connection detection, RabbitMQ and AMQP 1.0 message mapping.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { build } from 'vite';
import { exchangeId, parseRabbitId, queueId, queueNameOf } from '../src/main/brokers/rabbitmq/ids.ts';

const require = createRequire(import.meta.url);

describe('RabbitMQ entity IDs', () => {
  it('round-trips queue and exchange IDs', () => {
    assert.deepEqual(parseRabbitId(queueId('orders')), { kind: 'queue', name: 'orders' });
    assert.deepEqual(parseRabbitId(exchangeId('events.topic')), { kind: 'exchange', name: 'events.topic' });
    assert.equal(queueNameOf(queueId('orders.dlq')), 'orders.dlq');
    assert.throws(() => queueNameOf(exchangeId('events')), /queue/);
    assert.throws(() => parseRabbitId('sb:q:orders'), /Not a RabbitMQ entity/);
  });
});

describe('multi-broker bundled helpers', () => {
  let dir;
  let mod;

  before(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'ridestack-other-brokers-test-'));
    const entry = path.join(dir, 'entry.ts');
    writeFileSync(
      entry,
      `
      export { detectConnection, holdsSecret } from ${JSON.stringify(path.resolve('src/shared/connectionDetect.ts').replaceAll('\\', '/'))};
      export { MessageKeys as RabbitKeys, copyOf as rabbitCopyOf, fingerprint as rabbitFingerprint, republishOptions, toMessageDto as rabbitToDto } from ${JSON.stringify(path.resolve('src/main/brokers/rabbitmq/messages.ts').replaceAll('\\', '/'))};
      export { MessageKeys as AmqpKeys, andSelectors, idSelector, jmsIdOfKey, receivedBody, timeSelector } from ${JSON.stringify(path.resolve('src/main/brokers/amqp10/messages.ts').replaceAll('\\', '/'))};
    `,
    );
    await build({
      configFile: 'vite.main.config.ts',
      logLevel: 'silent',
      build: {
        outDir: path.join(dir, 'out'),
        minify: false,
        sourcemap: false,
        lib: { entry, formats: ['cjs'], fileName: () => 'bundle.cjs' },
        rolldownOptions: { external: [...builtinModules, ...builtinModules.map((m) => `node:${m}`)] },
      },
    });
    mod = require(path.join(dir, 'out', 'bundle.cjs'));
  });

  after(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('detects AMQP, RabbitMQ management, ActiveMQ, Artemis and wrong-port URIs', () => {
    const amqp = mod.detectConnection('amqps://user:secret@broker.internal:5671/prod');
    assert.equal(amqp.kind, 'amqp');
    assert.equal(amqp.tls, true);
    assert.equal(amqp.port, 5671);
    assert.equal(amqp.username, 'user');
    assert.equal(amqp.vhost, 'prod');
    assert.equal(amqp.url, 'amqps://broker.internal:5671');
    assert.equal(mod.holdsSecret('amqps://user:secret@broker.internal:5671/prod'), true);
    assert.equal(mod.holdsSecret('amqp://user@broker.internal:5672'), false);

    const rmq = mod.detectConnection('http://guest:guest@localhost:15682/#/');
    assert.equal(rmq.kind, 'found');
    assert.equal(rmq.details.broker, 'rabbitmq');
    assert.equal(rmq.details.amqpUrl, 'amqp://localhost:5682');

    const artemis = mod.detectConnection('http://admin:admin@localhost:8161/console');
    assert.equal(artemis.kind, 'found');
    assert.equal(artemis.details.broker, 'artemis');
    assert.equal(artemis.details.jolokiaUrl, 'http://localhost:8161/console/jolokia');

    const classic = mod.detectConnection('http://admin:admin@localhost:8161/admin');
    assert.equal(classic.kind, 'found');
    assert.equal(classic.details.broker, 'activemq');
    assert.equal(classic.details.jolokiaUrl, 'http://localhost:8161/api/jolokia');

    const openwire = mod.detectConnection('tcp://localhost:61616');
    assert.equal(openwire.kind, 'wrongPort');
    assert.equal(openwire.protocol, 'OpenWire');
    assert.equal(openwire.suggestion, 'amqp://localhost:5672');
  });

  it('fingerprints RabbitMQ messages stably, handles copyOf and strips x-death on republish', () => {
    const msg = (body, extraHeaders = {}) => ({
      content: Buffer.from(body, 'utf8'),
      fields: { exchange: 'events', routingKey: 'order.created', redelivered: false, deliveryTag: 1 },
      properties: {
        messageId: 'm-1',
        contentType: 'application/json',
        deliveryMode: 2,
        headers: {
          tenant: 'acme',
          'x-delivery-count': 3,
          'x-death': [{ queue: 'orders', reason: 'rejected', count: 1 }],
          ...extraHeaders,
        },
      },
    });
    const keys = new mod.RabbitKeys();
    const first = keys.next(msg('{"ok":1}'));
    const second = keys.next(msg('{"ok":1}', { 'x-delivery-count': 9 }));
    assert.notEqual(first, second);
    assert.equal(first.split('#')[0], second.split('#')[0]);
    assert.equal(first.endsWith('#1'), true);
    assert.equal(second.endsWith('#2'), true);

    const dto = mod.rabbitToDto(msg('{"ok":1}'), first);
    assert.equal(dto.deadLetterReason, 'rejected');
    assert.equal(dto.deadLetterSource, 'orders');
    assert.equal(dto.deliveryCount, 3);
    assert.equal(dto.properties.tenant, 'acme');

    const repub = mod.republishOptions(msg('{"ok":1}'));
    assert.equal(repub.headers['x-death'], undefined);
    assert.equal(repub.headers['x-delivery-count'], undefined);
    assert.equal(repub.headers.tenant, 'acme');

    const copied = mod.rabbitCopyOf(msg('{"ok":1}'), {
      newMessageId: true,
      edits: [{ scope: 'body', op: 'set', name: 'ok', path: ['ok'], value: '2', addMissing: true }],
    });
    assert.notEqual(copied.options.messageId, 'm-1');
    assert.equal(copied.options.headers.OriginalMessageId, 'm-1');
    assert.equal(copied.content.toString('utf8'), '{"ok":2}');
  });

  it('builds JMS selectors and AMQP 1.0 message keys and bodies', () => {
    assert.equal(mod.jmsIdOfKey("id:ID:broker-1'2#3"), "ID:broker-1'2");
    assert.equal(mod.jmsIdOfKey('fp:abc'), undefined);
    assert.equal(mod.idSelector(["ID:a'b"]), "JMSMessageID = 'ID:a''b'");
    assert.equal(mod.idSelector(['ID:1', 'ID:2']), "JMSMessageID IN ('ID:1', 'ID:2')");
    assert.equal(mod.timeSelector(1000.9, 2000.1), 'JMSTimestamp >= 1000 AND JMSTimestamp <= 2000');
    assert.equal(mod.andSelectors('a = 1', undefined, 'b = 2'), '(a = 1) AND (b = 2)');

    const keys = new mod.AmqpKeys((m) => m.message_id);
    assert.equal(keys.next({ message_id: 'ID:1', body: 'hi' }), 'id:ID:1');
    assert.equal(keys.next({ message_id: 'ID:1', body: 'hi' }), 'id:ID:1#2');
    assert.equal(mod.receivedBody({ typecode: 0x75, content: Buffer.from('hello', 'utf8') }), 'hello');
    const rawBytes = Buffer.from([0xff, 0x00, 0xfe]);
    assert.deepEqual(mod.receivedBody({ typecode: 0x75, content: rawBytes }), new Uint8Array(rawBytes));
  });
});