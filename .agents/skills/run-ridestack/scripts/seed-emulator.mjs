#!/usr/bin/env node
// Fills a Ridestack emulator (resources/emulator) with the entities of dev/brokers/servicebus/Config.json
// and test messages, run from the repository root:
//
//   node .claude/skills/run-ridestack/seed-emulator.mjs [port=5300] [count=40]
//
// Queues orders (5 messages dead-lettered) and invoices, topic events with subscriptions audit and
// billing (SQL rule kind = 'invoice'). Run it again to add more messages; existing entities are kept.
import { ServiceBusAdministrationClient, ServiceBusClient } from '@azure/service-bus';

const port = Number(process.argv[2] ?? 5300);
const count = Number(process.argv[3] ?? 40);
const CONNECTION = `Endpoint=sb://127.0.0.1:${port};SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true`;

// The emulator serves its management API over HTTP on the AMQP port: send the admin calls there.
const admin = new ServiceBusAdministrationClient(CONNECTION);
admin.pipeline.addPolicy({
  name: 'ridestack-emulator',
  sendRequest: (request, next) => {
    const url = new URL(request.url);
    url.protocol = 'http:';
    url.hostname = '127.0.0.1';
    url.port = String(port);
    request.url = url.toString();
    request.allowInsecureConnection = true;
    return next(request);
  },
});

if (!(await admin.queueExists('orders'))) await admin.createQueue('orders', { maxDeliveryCount: 3, deadLetteringOnMessageExpiration: true });
if (!(await admin.queueExists('invoices'))) await admin.createQueue('invoices', { maxDeliveryCount: 5 });
if (!(await admin.topicExists('events'))) await admin.createTopic('events');
if (!(await admin.subscriptionExists('events', 'audit'))) await admin.createSubscription('events', 'audit');
if (!(await admin.subscriptionExists('events', 'billing'))) {
  await admin.createSubscription('events', 'billing');
  await admin.deleteRule('events', 'billing', '$Default');
  await admin.createRule('events', 'billing', 'only-invoices', { sqlExpression: "kind = 'invoice'" });
}

const client = new ServiceBusClient(CONNECTION);
try {
  const stamp = Date.now().toString(36);
  const batch = [];
  for (let i = 1; i <= count; i++) {
    batch.push({
      messageId: `order-${stamp}-${i}`,
      subject: i % 5 === 0 ? 'order.cancelled' : 'order.created',
      contentType: 'application/json',
      correlationId: `corr-${Math.ceil(i / 3)}`,
      // Bytes, never an object: the SDK would JSON.stringify it again (see CLAUDE.md, message bodies).
      body: Buffer.from(JSON.stringify({ orderId: i, amount: i * 12.5, customer: { country: i % 3 ? 'FR' : 'DE' }, lines: [{ sku: `SKU-${i % 7}`, qty: (i % 3) + 1 }] })),
      applicationProperties: { kind: i % 2 ? 'order' : 'invoice', attempt: i % 4, priority: i % 3 === 0 ? 'high' : 'normal' },
    });
  }
  await client.createSender('orders').sendMessages(batch);
  const invoices = batch.filter((m) => m.applicationProperties.kind === 'invoice');
  await client.createSender('invoices').sendMessages(invoices);
  await client.createSender('events').sendMessages(batch.map((m) => ({ ...m, messageId: `evt-${m.messageId}` })));

  // A few dead letters on orders.
  const receiver = client.createReceiver('orders');
  const received = await receiver.receiveMessages(5, { maxWaitTimeInMs: 5000 });
  for (const m of received) {
    await receiver.deadLetterMessage(m, { deadLetterReason: 'ValidationFailed', deadLetterErrorDescription: 'Amount must be positive' });
  }
  await receiver.close();
  console.log(`Seeded port ${port}: ${count} messages on orders and events, ${invoices.length} on invoices, ${received.length} dead-lettered on orders.`);
} finally {
  await client.close();
}
