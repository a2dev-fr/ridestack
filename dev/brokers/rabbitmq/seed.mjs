// Fills the local RabbitMQ with test entities and messages (run from the repo root):
//   node dev/brokers/rabbitmq/seed.mjs [count]
// Queues: orders (classic, dead-letters to "dlx"), invoices (quorum), audit-log (stream),
// dead-letters (classic, bound to "dlx"). Exchanges: events (topic), dlx (fanout).
import amqp from 'amqplib';

const API = 'http://localhost:15682/api';
const AUTH = 'Basic ' + Buffer.from('busrider:busrider-dev').toString('base64');
const VHOST = encodeURIComponent('/');
const count = Number(process.argv[2] ?? 40);

async function api(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: AUTH, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok && res.status !== 404) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
}

await api('PUT', `/exchanges/${VHOST}/events`, { type: 'topic', durable: true });
await api('PUT', `/exchanges/${VHOST}/dlx`, { type: 'fanout', durable: true });
await api('PUT', `/queues/${VHOST}/dead-letters`, { durable: true, arguments: { 'x-queue-type': 'classic' } });
await api('PUT', `/queues/${VHOST}/orders`, {
  durable: true,
  arguments: { 'x-queue-type': 'classic', 'x-dead-letter-exchange': 'dlx' },
});
await api('PUT', `/queues/${VHOST}/invoices`, {
  durable: true,
  arguments: { 'x-queue-type': 'quorum', 'x-dead-letter-exchange': 'dlx' },
});
await api('PUT', `/queues/${VHOST}/audit-log`, { durable: true, arguments: { 'x-queue-type': 'stream' } });
await api('POST', `/bindings/${VHOST}/e/dlx/q/dead-letters`, { routing_key: '' });
await api('POST', `/bindings/${VHOST}/e/events/q/orders`, { routing_key: 'order.*' });
await api('POST', `/bindings/${VHOST}/e/events/q/invoices`, { routing_key: 'invoice.*' });
await api('POST', `/bindings/${VHOST}/e/events/q/audit-log`, { routing_key: '#' });

const conn = await amqp.connect({ hostname: 'localhost', port: 5682, username: 'busrider', password: 'busrider-dev' });
const ch = await conn.createConfirmChannel();
const now = Math.floor(Date.now() / 1000);
for (let i = 1; i <= count; i++) {
  const kind = i % 3 === 0 ? 'invoice' : 'order';
  ch.publish('events', `${kind}.${i % 5 === 0 ? 'cancelled' : 'created'}`, Buffer.from(JSON.stringify({ id: i, amount: i * 12.5 })), {
    messageId: `${kind}-${i}`,
    correlationId: `corr-${Math.ceil(i / 3)}`,
    contentType: 'application/json',
    timestamp: now - (count - i) * 60,
    persistent: true,
    headers: { attempt: { '!': 'int', value: i % 4 }, priority: i % 3 === 0 ? 'high' : 'normal', amount: { '!': 'double', value: i * 12.5 } },
  });
}
await ch.waitForConfirms();

// A few dead letters from "orders".
const take = await conn.createChannel();
for (let i = 0; i < 4; i++) {
  const m = await take.get('orders', { noAck: false });
  if (m) take.reject(m, false);
}
await take.close();
await conn.close();
console.log(`Published ${count} messages to exchange "events"; 4 orders dead-lettered to "dead-letters".`);
