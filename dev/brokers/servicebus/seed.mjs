// Fills the Service Bus emulator with test messages (run from the repo root):
//   node dev/brokers/servicebus/seed.mjs [count]
import { ServiceBusClient } from '@azure/service-bus';

const CONNECTION =
  'Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;';
const count = Number(process.argv[2] ?? 50);

const client = new ServiceBusClient(CONNECTION);
try {
  const orders = client.createSender('orders');
  const events = client.createSender('events');
  const batch = [];
  for (let i = 1; i <= count; i++) {
    batch.push({
      messageId: `order-${i}`,
      subject: i % 5 === 0 ? 'order.cancelled' : 'order.created',
      contentType: 'application/json',
      correlationId: `corr-${Math.ceil(i / 3)}`,
      body: Buffer.from(JSON.stringify({ orderId: i, amount: i * 12.5, lines: [{ sku: `SKU-${i % 7}`, qty: (i % 3) + 1 }] })),
      applicationProperties: { kind: i % 2 ? 'order' : 'invoice', attempt: i % 4, priority: i % 3 === 0 ? 'high' : 'normal' },
    });
  }
  await orders.sendMessages(batch);
  await events.sendMessages(batch.map((m) => ({ ...m, messageId: `evt-${m.messageId}` })));

  // A few dead-lettered messages on "orders".
  const receiver = client.createReceiver('orders');
  const received = await receiver.receiveMessages(5, { maxWaitTimeInMs: 5000 });
  for (const m of received) {
    await receiver.deadLetterMessage(m, { deadLetterReason: 'ValidationFailed', deadLetterErrorDescription: 'Amount must be positive' });
  }
  await receiver.close();
  console.log(`Sent ${count} messages to orders and events, dead-lettered ${received.length} on orders.`);
} finally {
  await client.close();
}
