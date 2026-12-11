// Fills the local ActiveMQ Classic or Artemis with test entities and messages (run from the repo root):
//   node dev/brokers/activemq/seed.mjs classic [count]
//   node dev/brokers/activemq/seed.mjs artemis [count]
// Queues: orders, invoices (anycast on Artemis); topic / multicast address "events"
// (with queues "audit" and "billing" on Artemis). A few "orders" messages are rejected
// into the dead-letter queue (ActiveMQ.DLQ on Classic, DLQ on Artemis).
import rhea from 'rhea';

const which = process.argv[2] === 'artemis' ? 'artemis' : 'classic';
const count = Number(process.argv[3] ?? 30);
const cfg =
  which === 'classic'
    ? { port: 5692, user: 'admin', pass: 'admin', jolokia: 'http://localhost:8171/api/jolokia/', origin: 'http://localhost:8171' }
    : { port: 5702, user: 'busrider', pass: 'busrider-dev', jolokia: 'http://localhost:8181/console/jolokia/', origin: 'http://localhost:8181' };
const queue = (name) => (which === 'classic' ? `queue://${name}` : name);

async function jolokia(body) {
  const res = await fetch(cfg.jolokia, {
    method: 'POST',
    headers: {
      authorization: 'Basic ' + Buffer.from(`${cfg.user}:${cfg.pass}`).toString('base64'),
      'content-type': 'application/json',
      origin: cfg.origin,
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (json.status !== 200) throw new Error(`${body.operation}: ${json.error}`);
  return json.value;
}

if (which === 'classic') {
  const broker = 'org.apache.activemq:type=Broker,brokerName=localhost';
  for (const q of ['orders', 'invoices']) await jolokia({ type: 'exec', mbean: broker, operation: 'addQueue', arguments: [q] });
  await jolokia({ type: 'exec', mbean: broker, operation: 'addTopic', arguments: ['events'] });
} else {
  const broker = 'org.apache.activemq.artemis:broker="0.0.0.0"';
  const create = (config) =>
    jolokia({ type: 'exec', mbean: broker, operation: 'createQueue(java.lang.String,boolean)', arguments: [JSON.stringify(config), true] });
  await create({ name: 'orders', address: 'orders', 'routing-type': 'ANYCAST', durable: true });
  await create({ name: 'invoices', address: 'invoices', 'routing-type': 'ANYCAST', durable: true });
  await create({ name: 'audit', address: 'events', 'routing-type': 'MULTICAST', durable: true });
  await create({ name: 'billing', address: 'events', 'routing-type': 'MULTICAST', durable: true });
}

const container = rhea.create_container({ id: `ridestack-seed-${Date.now()}` });
const conn = container.connect({ host: 'localhost', port: cfg.port, username: cfg.user, password: cfg.pass, reconnect: false });
await new Promise((resolve, reject) => {
  conn.once('connection_open', resolve);
  conn.once('connection_error', (ctx) => reject(ctx.connection.error));
  conn.once('disconnected', (ctx) => reject(ctx.error ?? new Error('disconnected')));
});

function sendAll(address, messages) {
  return new Promise((resolve, reject) => {
    const sender = conn.open_sender({ target: { address } });
    let settled = 0;
    sender.on('accepted', () => {
      settled += 1;
      if (settled === messages.length) {
        sender.close();
        resolve();
      }
    });
    sender.on('rejected', (ctx) => reject(new Error(JSON.stringify(ctx.delivery.remote_state))));
    sender.once('sendable', () => {
      for (const m of messages) sender.send(m);
    });
  });
}

const now = Date.now();
const msg = (kind, i) => ({
  message_id: `${kind}-${i}`,
  correlation_id: `corr-${Math.ceil(i / 3)}`,
  subject: `${kind}.${i % 5 === 0 ? 'cancelled' : 'created'}`,
  content_type: 'application/json',
  creation_time: new Date(now - (count - i) * 60_000),
  durable: true,
  application_properties: { attempt: rhea.types.wrap_int(i % 4), priority: i % 3 === 0 ? 'high' : 'normal' },
  body: rhea.message.data_section(Buffer.from(JSON.stringify({ id: i, amount: i * 12.5 }))),
});

const orders = [];
const invoices = [];
for (let i = 1; i <= count; i++) (i % 3 === 0 ? invoices : orders).push(msg(i % 3 === 0 ? 'invoice' : 'order', i));
await sendAll(queue('orders'), orders);
await sendAll(queue('invoices'), invoices);
await sendAll(which === 'classic' ? 'topic://events' : 'events', orders.slice(0, 5).map((m) => ({ ...m, message_id: `evt-${m.message_id}` })));

// Reject a few orders: the broker moves them to its dead-letter queue.
await new Promise((resolve) => {
  let n = 0;
  const receiver = conn.open_receiver({ source: { address: queue('orders') }, autoaccept: false, credit_window: 0 });
  receiver.on('message', (ctx) => {
    ctx.delivery.reject({ condition: 'ridestack:test', description: 'Rejected by the seed script' });
    n += 1;
    if (n === 3) {
      receiver.close();
      setTimeout(resolve, 500);
    }
  });
  receiver.add_credit(3);
});
conn.close();
console.log(`Seeded ${which}: ${orders.length} orders, ${invoices.length} invoices, 5 events; 3 orders rejected to the DLQ.`);
