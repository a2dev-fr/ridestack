// Fills Azurite's Queue Storage with test queues and messages (run from the repo root):
//   node dev/brokers/queuestorage/seed.mjs [count]
// Queues: orders ([count] orders, Base64 JSON as Azure Functions writes them; the 6 oldest
// received 1 to 4 times and not deleted, the last 5 hidden for 10 minutes), orders-poison (7),
// invoices (40, plain-text JSON as the current SDKs send them), notifications (3, plain text),
// payments (empty), payments-poison (2), reports (12 of every kind, one of about 40 KiB) and
// thumbnails (empty). Run again, it empties these queues and fills them the same way.
// No SDK: the REST API, signed with Shared Key and Azurite's well-known development account.
import { createHmac } from 'node:crypto';

const ACCOUNT = 'devstoreaccount1';
const KEY = Buffer.from('Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==', 'base64');
const ENDPOINT = `http://127.0.0.1:10001/${ACCOUNT}`;
const count = Math.max(Number(process.argv[2] ?? 120), 12);

// https://learn.microsoft.com/rest/api/storageservices/authorize-with-shared-key
async function api(method, path, { query = {}, headers = {}, body, accept = [] } = {}) {
  const url = new URL(`${ENDPOINT}${path}`);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, String(value));
  const data = body === undefined ? undefined : Buffer.from(body, 'utf8');
  const all = { 'x-ms-date': new Date().toUTCString(), 'x-ms-version': '2021-12-02', ...headers };
  if (data) all['content-type'] = 'application/xml; charset=utf-8';
  const canonicalHeaders = Object.keys(all)
    .filter((name) => name.startsWith('x-ms-'))
    .sort()
    .map((name) => `${name}:${all[name]}\n`)
    .join('');
  const canonicalQuery = [...new Set(url.searchParams.keys())]
    .sort()
    .map((name) => `\n${name}:${url.searchParams.getAll(name).sort().join(',')}`)
    .join('');
  // VERB, Content-Encoding, -Language, -Length (empty when 0), -MD5, -Type, Date, If-Modified-Since,
  // If-Match, If-None-Match, If-Unmodified-Since, Range; then the x-ms- headers and the resource
  // (the account appears twice with a path-style URL such as the emulator's).
  const stringToSign =
    [method, '', '', data?.length || '', '', all['content-type'] ?? '', '', '', '', '', '', ''].join('\n') +
    '\n' +
    canonicalHeaders +
    `/${ACCOUNT}${url.pathname}${canonicalQuery}`;
  all.authorization = `SharedKey ${ACCOUNT}:${createHmac('sha256', KEY).update(stringToSign, 'utf8').digest('base64')}`;
  const res = await fetch(url, { method, headers: all, body: data });
  const text = await res.text();
  if (!res.ok && !accept.includes(res.status)) throw new Error(`${method} ${url.pathname}${url.search}: ${res.status} ${text}`);
  return { headers: res.headers, text };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const escapeXml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const base64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8').toString('base64');
const json = (value) => JSON.stringify(value);

/** Creates the queue if needed, replaces its metadata and deletes all its messages, hidden ones included. */
async function reset(queue, metadata = {}) {
  await api('PUT', `/${queue}`, { accept: [409] }); // 409: already there with other metadata
  const meta = Object.fromEntries(Object.entries(metadata).map(([name, value]) => [`x-ms-meta-${name}`, value]));
  await api('PUT', `/${queue}`, { query: { comp: 'metadata' }, headers: meta });
  await api('DELETE', `/${queue}/messages`);
}

/** Put Message: `hiddenFor` is the initial visibility delay, `ttl` the time to live (-1: never expires), in seconds. */
async function send(queue, text, { hiddenFor, ttl } = {}) {
  const query = {};
  if (hiddenFor) query.visibilitytimeout = hiddenFor;
  if (ttl) query.messagettl = ttl;
  await api('POST', `/${queue}/messages`, { query, body: `<QueueMessage><MessageText>${escapeXml(text)}</MessageText></QueueMessage>` });
}

/** Get Messages without deleting them: every visible message (up to 32) is hidden for `seconds`, its dequeue count + 1. */
const receive = (queue, seconds) => api('GET', `/${queue}/messages`, { query: { numofmessages: 32, visibilitytimeout: seconds } });

const approximateCount = async (queue) =>
  Number((await api('GET', `/${queue}`, { query: { comp: 'metadata' } })).headers.get('x-ms-approximate-messages-count'));

const order = (i) => ({
  orderId: `A-${1100 + i}`,
  customer: `C-${2000 + ((i * 37) % 211)}`,
  status: i % 11 === 0 ? 'cancelled' : i % 4 === 0 ? 'pending' : 'paid',
  amount: Math.round(((i * 7919) % 40000) + 990) / 100,
  currency: i % 9 === 0 ? 'USD' : i % 13 === 0 ? 'GBP' : 'EUR',
  items: (i % 5) + 1,
});
const requestId = (n) => `0f8fad5b-d9cb-469f-a165-${(0x70867728c000 + n * 0x1f3d).toString(16)}`;

await reset('orders', { owner: 'checkout', trigger: 'ProcessOrder' });
await reset('orders-poison', { owner: 'checkout' });
await reset('invoices', { owner: 'billing' });
await reset('notifications');
await reset('payments', { owner: 'billing', trigger: 'CapturePayment' });
await reset('payments-poison', { owner: 'billing' });
await reset('reports');
await reset('thumbnails', { owner: 'media' });

// orders: the 6 oldest are received without being deleted, as a function that keeps failing
// would: their dequeue counts end at 4, 3, 2, 2, 1 and 1. Each round adds the orders received
// that many times, then receives every visible message (hidden 1 s, so they come back).
const retried = [4, 3, 2, 2, 1, 1];
let next = 1;
for (let round = 4; round >= 1; round--) {
  for (; retried[next - 1] === round; next++) await send('orders', base64(order(next)));
  await receive('orders', 1);
  await sleep(1500);
}
for (; next <= count - 5; next++) await send('orders', base64(order(next)));
for (; next <= count; next++) await send('orders', base64(order(next)), { hiddenFor: 600 });

// orders-poison: what Azure Functions moved there after 5 failed attempts, all from one customer.
const failed = [
  {
    orderId: 'A-0987',
    amount: -15,
    debugTrace:
      'ValidationException: amount must be positive\n' +
      '   at Checkout.Orders.Validate(Order order) in /src/Orders/Validate.cs:line 42\n' +
      '   at Checkout.Functions.ProcessOrder.Run(String message) in /src/Functions/ProcessOrder.cs:line 31',
  },
  { orderId: 'A-0991', currency: 'EURO' },
  { orderId: 'A-0994', items: 0 },
  {
    orderId: 'A-1003',
    amount: '129,90',
    debugTrace: 'FormatException: The JSON value could not be converted to System.Decimal. Path: $.amount | BytePositionInLine: 61.',
  },
  { orderId: 'A-1012', status: null },
  { orderId: 'A-1020' },
  {
    orderId: 'A-1031',
    amount: 4999.9,
    debugTrace:
      'HttpRequestException: Response status code does not indicate success: 503 (Service Unavailable).\n' +
      '   at Checkout.Stock.Reserve(String orderId)',
  },
];
for (const [n, f] of failed.entries()) {
  await send('orders-poison', base64({ ...order(n + 3), customer: 'C-1187', ...f, requestId: requestId(n) }));
}

// invoices: plain-text JSON, as the current SDKs send a string.
for (let i = 1; i <= 40; i++) {
  const o = order(i);
  await send(
    'invoices',
    json({
      invoiceId: `INV-2026-${String(400 + i).padStart(4, '0')}`,
      orderId: o.orderId,
      customer: o.customer,
      total: o.amount,
      currency: o.currency,
      dueDate: new Date(Date.UTC(2026, 11, 1 + (i % 28))).toISOString().slice(0, 10),
      paid: i % 3 !== 0,
    }),
  );
}

// notifications: plain text, one with XML special characters, one with accents.
await send('notifications', 'Order A-1107 shipped to C-2048, delivery expected Thursday');
await send('notifications', 'Stock low on SKU-7: < 10 units left & reorder pending');
await send('notifications', 'Commande A-1108 expédiée — livraison prévue jeudi');

// payments-poison
const payments = [
  { paymentId: 'PAY-55102', orderId: 'A-1142', customer: 'C-1187', amount: 89.5, currency: 'EUR', method: 'card', error: 'card_declined' },
  { paymentId: 'PAY-55117', orderId: 'A-1150', customer: 'C-2093', amount: 240, currency: 'EUR', method: 'transfer', error: 'timeout', attempt: 5 },
];
for (const [n, p] of payments.entries()) await send('payments-poison', base64({ ...p, requestId: requestId(20 + n) }));

// reports: every kind of text. "test" is plain text that happens to be valid Base64.
const rows = [];
for (let i = 1; json(rows).length < 40 * 1024; i++) rows.push(order(i));
const reports = [
  base64({ reportId: 'R-2026-11-001', type: 'daily-sales', date: '2026-11-10', format: 'pdf', requestedBy: 'C-2093' }),
  json({ reportId: 'R-2026-11-002', type: 'stock', warehouse: 'LYS-1', format: 'xlsx' }),
  'test',
  base64({ reportId: 'R-2026-11-004', type: 'refunds', from: '2026-11-01', to: '2026-11-10', format: 'csv' }),
  json({ reportId: 'R-2026-11-005', type: 'monthly-orders', month: '2026-10', rows }),
  'reportId,type,status\nR-2026-11-006,weekly-returns,queued',
  base64({ reportId: 'R-2026-11-007', type: 'daily-sales', date: '2026-11-11', format: 'pdf', requestedBy: 'C-2048' }),
  json({ reportId: 'R-2026-11-008', type: 'yearly-summary', schedule: '0 6 1 1 *' }),
  base64('Report R-2026-11-009 ready for download'),
  json({ reportId: 'R-2026-11-010', type: 'stock', warehouse: 'BOD-2', format: 'xlsx', lowOnly: true }),
  base64({ reportId: 'R-2026-11-011', type: 'vat', quarter: '2026-Q3', format: 'pdf' }),
  '<report id="R-2026-11-012" type="audit" format="xml"/>',
];
for (const [n, text] of reports.entries()) await send('reports', text, n === 7 ? { ttl: -1 } : {});

const queues = ['orders', 'orders-poison', 'invoices', 'notifications', 'payments', 'payments-poison', 'reports', 'thumbnails'];
const counts = await Promise.all(queues.map(async (q) => `${q} ${await approximateCount(q)}`));
console.log(`Seeded Queue Storage at ${ENDPOINT}: ${counts.join(', ')}.`);
const large = Math.round(Buffer.byteLength(reports[4]) / 1024);
console.log(`orders: ${retried.length} received 1 to 4 times, 5 hidden for 10 minutes; reports: one of ${large} KiB.`);
