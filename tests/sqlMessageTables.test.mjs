// Message tables (src/shared/sqlMessageTables.ts, lot 6, decision 10A): NServiceBus's, MassTransit's
// and pgmq's tables found by their columns, their ids, their SQL (reads with READPAST, keys as
// checked literals, moves and resubmits in one go), and their rows read as Ridestack messages.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  bodyOf,
  checkKeys,
  columnsSql,
  countAllSql,
  countFromEstimate,
  countSql,
  deleteSql,
  detectMessageTables,
  estimateSql,
  fromNsbTime,
  insertSql,
  massTransitCountSql,
  massTransitDeleteSql,
  massTransitInsertSql,
  massTransitMessage,
  massTransitMoveSql,
  massTransitOrigin,
  massTransitPeekSql,
  massTransitQueuesSql,
  messageOf,
  moveSql,
  nsbAddress,
  nsbTime,
  parseQueueId,
  peekSql,
  pgmqMessage,
  purgeSql,
  queueIdOf,
  queueNode,
  rowsAsRecords,
  shortType,
} from '../src/shared/sqlMessageTables.ts';

const cols = (schema, table, ...names) => names.map((column) => ({ schema, table, column, type: 'x' }));

const NSB = ['Id', 'CorrelationId', 'ReplyToAddress', 'Recoverable', 'Expires', 'Headers', 'Body', 'RowVersion'];
const NSB_PG = ['id', 'correlation_id', 'reply_to_address', 'expires', 'headers', 'body', 'seq'];
const MT_Q = ['Id', 'Updated', 'Name', 'Type', 'AutoDelete'];
const MT_M = ['TransportMessageId', 'ContentType', 'MessageType', 'Body', 'BinaryBody', 'MessageId', 'CorrelationId', 'ConversationId', 'SourceAddress', 'DestinationAddress', 'ResponseAddress', 'SentTime', 'Headers'];
const MT_D = ['MessageDeliveryId', 'TransportMessageId', 'QueueId', 'Priority', 'EnqueueTime', 'ExpirationTime', 'PartitionKey', 'RoutingKey', 'ConsumerId', 'LockId', 'DeliveryCount', 'MaxDeliveryCount', 'LastDelivered'];
const snake = (n) => n.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();

describe('detecting message tables', () => {
  it('finds NServiceBus’s queues, its error queue, delayed messages and outbox by their columns', () => {
    const found = detectMessageTables('sqlserver', [
      ...cols('dbo', 'OrdersEndpoint', ...NSB),
      ...cols('dbo', 'error', ...NSB),
      ...cols('dbo', 'OrdersEndpoint.Delayed', 'Headers', 'Body', 'Due', 'RowVersion'),
      ...cols('dbo', 'OutboxData', 'MessageId', 'Dispatched', 'DispatchedAt', 'PersistenceVersion', 'Operations'),
      // Named like a queue, shaped like nothing: never offered.
      ...cols('dbo', 'Queue', 'Id', 'Name', 'Payload'),
      ...cols('dbo', 'Customers', 'Id', 'Name', 'Headers'),
    ]);
    assert.deepEqual(
      found.tables.map((t) => [t.table, t.flavor, t.key, !!t.error]),
      [
        ['error', 'nservicebus', 'RowVersion', true],
        ['OrdersEndpoint', 'nservicebus', 'RowVersion', false],
        ['OrdersEndpoint.Delayed', 'nservicebusDelayed', 'RowVersion', false],
        ['OutboxData', 'nservicebusOutbox', 'MessageId', false],
      ],
    );
    assert.deepEqual(found.masstransit, []);
  });

  it('finds NServiceBus’s PostgreSQL transport (snake case, seq)', () => {
    const found = detectMessageTables('postgres', [...cols('public', 'orders_endpoint', ...NSB_PG), ...cols('public', 'error', ...NSB_PG)]);
    assert.deepEqual(found.tables.map((t) => [t.table, t.key, t.columns.correlationid]), [
      ['error', 'seq', 'correlation_id'],
      ['orders_endpoint', 'seq', 'correlation_id'],
    ]);
  });

  it('finds MassTransit’s transport by its three tables, on both engines', () => {
    const ss = detectMessageTables('sqlserver', [...cols('transport', 'Queue', ...MT_Q), ...cols('transport', 'Message', ...MT_M), ...cols('transport', 'MessageDelivery', ...MT_D)]);
    assert.equal(ss.masstransit.length, 1);
    assert.equal(ss.masstransit[0].delivery.table, 'MessageDelivery');
    const pg = detectMessageTables('postgres', [...cols('transport', 'queue', ...MT_Q.map(snake)), ...cols('transport', 'message', ...MT_M.map(snake)), ...cols('transport', 'message_delivery', ...MT_D.map(snake))]);
    assert.equal(pg.masstransit[0].delivery.columns.messagedeliveryid, 'message_delivery_id');
    // Two of the three are not a transport.
    assert.deepEqual(detectMessageTables('postgres', [...cols('transport', 'queue', ...MT_Q.map(snake)), ...cols('transport', 'message', ...MT_M.map(snake))]).masstransit, []);
  });

  it('finds pgmq’s queues and archives, on PostgreSQL only', () => {
    const q = ['msg_id', 'read_ct', 'enqueued_at', 'vt', 'message', 'headers'];
    const rows = [...cols('pgmq', 'q_orders', ...q), ...cols('pgmq', 'a_orders', ...q, 'archived_at'), ...cols('pgmq', 'meta', 'queue_name', 'created_at')];
    assert.deepEqual(detectMessageTables('postgres', rows).tables.map((t) => [t.table, t.flavor]), [
      ['a_orders', 'pgmqArchive'],
      ['q_orders', 'pgmq'],
    ]);
    assert.deepEqual(detectMessageTables('sqlserver', rows).tables, []);
  });
});

describe('queue ids and nodes', () => {
  it('round-trips an id and refuses what Ridestack didn’t make', () => {
    const ref = { database: 'Sales', flavor: 'masstransit', schema: 'transport', table: 'Queue', queue: 'orders', queueId: '3' };
    assert.deepEqual(parseQueueId(queueIdOf(ref)), ref);
    assert.equal(parseQueueId('q:orders'), null);
    assert.equal(parseQueueId(JSON.stringify(['sqlq', 'Sales', 'oracle', 'dbo', 't', null, null])), null);
    assert.equal(parseQueueId(JSON.stringify(['sqlq', 'Sales', 'masstransit', 'transport', 'Queue', 'orders', '1; DROP'])).queueId, undefined);
  });

  it('makes an error queue a dead-letter queue that resubmits, an outbox read only', () => {
    const err = queueNode({ database: 'd', flavor: 'nservicebus', schema: 'dbo', table: 'error' }, { name: 'dbo.error', error: true, count: 7 });
    assert.equal(err.role, 'dead-letter');
    assert.equal(err.capabilities.actions.resubmit, true);
    assert.deepEqual(err.counts, { active: 7 });
    const outbox = queueNode({ database: 'd', flavor: 'nservicebusOutbox', schema: 'dbo', table: 'OutboxData' }, { name: 'dbo.OutboxData' });
    assert.equal(outbox.sendable, false);
    assert.equal(outbox.capabilities.actions.delete, false);
    assert.equal(outbox.capabilities.purge.full, false);
  });

  it('reads where an error came from', () => {
    assert.equal(massTransitOrigin('orders_error'), 'orders');
    assert.equal(massTransitOrigin('orders_skipped'), 'orders');
    assert.equal(massTransitOrigin('orders'), null);
    assert.deepEqual(nsbAddress('OrdersEndpoint@[dbo]@[Sales]', 'dbo'), { table: 'OrdersEndpoint', schema: 'dbo' });
    assert.deepEqual(nsbAddress('orders_endpoint@public', 'public'), { table: 'orders_endpoint', schema: 'public' });
    assert.deepEqual(nsbAddress('OrdersEndpoint', 'sales'), { table: 'OrdersEndpoint', schema: 'sales' });
  });
});

describe('SQL', () => {
  const nsb = detectMessageTables('sqlserver', [...cols('dbo', 'OrdersEndpoint', ...NSB), ...cols('dbo', 'error', ...NSB)]).tables;
  const [queue, error] = [nsb.find((t) => !t.error), nsb.find((t) => t.error)];

  it('peeks with READPAST, from a key sent as a parameter, oldest first, never taking a message', () => {
    const { sql, params } = peekSql('sqlserver', queue, 50, '120');
    assert.equal(
      sql,
      'SELECT TOP (50) [Id] AS [id], [CorrelationId] AS [correlationid], [ReplyToAddress] AS [replytoaddress], [Recoverable] AS [recoverable], [Expires] AS [expires], [Headers] AS [headers], [Body] AS [body], [RowVersion] AS [rowversion] FROM [dbo].[OrdersEndpoint] WITH (READPAST) WHERE [RowVersion] > CAST(@p0 AS bigint) ORDER BY [RowVersion]',
    );
    assert.deepEqual(params, ['120']);
    // The same text for every cursor: one plan in SQL Server's cache, not one per page.
    assert.equal(peekSql('sqlserver', queue, 50, '98765').sql, sql);
    assert.deepEqual(peekSql('sqlserver', queue, 50).params, []);
    assert.throws(() => peekSql('sqlserver', queue, 50, '1 OR 1=1'));
    assert.equal(countSql('sqlserver', queue), 'SELECT COUNT_BIG(*) FROM [dbo].[OrdersEndpoint] WITH (READPAST)');
    const pgmq = detectMessageTables('postgres', cols('pgmq', 'q_orders', 'msg_id', 'read_ct', 'enqueued_at', 'vt', 'message', 'headers')).tables[0];
    assert.equal(
      peekSql('postgres', pgmq, 10).sql,
      'SELECT "msg_id" AS "msgid", "read_ct" AS "readct", "enqueued_at" AS "enqueuedat", "vt" AS "vt", "message"::text AS "message", "headers"::text AS "headers" FROM "pgmq"."q_orders" ORDER BY "msg_id" LIMIT 10',
    );
    const next = peekSql('postgres', pgmq, 10, '77');
    assert.match(next.sql, /FROM "pgmq"\."q_orders" WHERE "msg_id" > \$1::bigint ORDER BY "msg_id" LIMIT 10$/);
    assert.deepEqual(next.params, ['77']);
  });

  it('pages an outbox by its text key, as a parameter', () => {
    const outbox = detectMessageTables('sqlserver', cols('dbo', 'OutboxData', 'MessageId', 'Dispatched', 'Operations')).tables[0];
    const { sql, params } = peekSql('sqlserver', outbox, 10, "x' OR 1=1");
    assert.match(sql, /WHERE \[MessageId\] > @p0/);
    assert.deepEqual(params, ["x' OR 1=1"]);
  });

  it('deletes, purges and moves by checked keys', () => {
    assert.equal(deleteSql('sqlserver', error, ['3', '4', '3']), 'DELETE FROM [dbo].[error] WHERE [RowVersion] IN (3, 4)');
    assert.equal(purgeSql('postgres', { ...error, schema: 'public' }), 'DELETE FROM "public"."error"');
    assert.throws(() => deleteSql('sqlserver', error, ['3); DROP TABLE x; --']));
    assert.throws(() => checkKeys(Array.from({ length: 6000 }, (_, i) => String(i))));
    assert.deepEqual(moveSql('sqlserver', error, queue, ['3']), [
      'INSERT INTO [dbo].[OrdersEndpoint] ([Id], [CorrelationId], [ReplyToAddress], [Recoverable], [Expires], [Headers], [Body]) SELECT [Id], [CorrelationId], [ReplyToAddress], [Recoverable], [Expires], [Headers], [Body] FROM [dbo].[error] WHERE [RowVersion] IN (3) ORDER BY [RowVersion]',
      'DELETE FROM [dbo].[error] WHERE [RowVersion] IN (3)',
    ]);
    const q = ['msg_id', 'read_ct', 'enqueued_at', 'vt', 'message', 'headers'];
    const [a, b] = detectMessageTables('postgres', [...cols('pgmq', 'q_a', ...q), ...cols('pgmq', 'q_b', ...q)]).tables;
    assert.equal(moveSql('postgres', a, b, ['9'])[0], 'INSERT INTO "pgmq"."q_b" ("message", "headers", "enqueued_at", "vt", "read_ct") SELECT "message", "headers", now(), now(), 0 FROM "pgmq"."q_a" WHERE "msg_id" IN (9) ORDER BY "msg_id"');
    assert.throws(() => moveSql('postgres', a, { ...queue, flavor: 'nservicebus' }, ['9']));
  });

  it('sends: NServiceBus’s headers and body bytes, pgmq’s JSON', () => {
    const at = new Date('2026-11-17T10:32:05.123Z');
    const { sql, params } = insertSql('sqlserver', queue, { id: '6f1f0a52-0000-4000-8000-000000000001', body: '{"a":1}', subject: 'OrderPlaced', properties: { Tenant: 'fr', Attempt: 2 } }, at);
    assert.equal(sql, 'INSERT INTO [dbo].[OrdersEndpoint] ([Id], [CorrelationId], [ReplyToAddress], [Recoverable], [Headers], [Body]) VALUES (CAST(@p0 AS uniqueidentifier), @p1, @p2, 1, @p3, CONVERT(varbinary(max), @p4, 1))');
    assert.deepEqual(JSON.parse(params[3]), { Tenant: 'fr', Attempt: '2', 'NServiceBus.MessageId': '6f1f0a52-0000-4000-8000-000000000001', 'NServiceBus.TimeSent': '2026-11-17 10:32:05:123000 Z', 'NServiceBus.EnclosedMessageTypes': 'OrderPlaced' });
    assert.equal(params[4], '0x7b2261223a317d');
    const pgmq = detectMessageTables('postgres', cols('pgmq', 'q_orders', 'msg_id', 'read_ct', 'enqueued_at', 'vt', 'message')).tables[0];
    assert.equal(insertSql('postgres', pgmq, { id: 'x', body: '{"a":1}' }, at).sql, 'INSERT INTO "pgmq"."q_orders" ("message", "enqueued_at", "vt", "read_ct") VALUES ($1::jsonb, now(), now(), 0)');
    assert.throws(() => insertSql('postgres', pgmq, { id: 'x', body: 'not json' }, at), /JSON/);
  });

  it('reads, moves, deletes and sends MassTransit’s deliveries', () => {
    const mt = detectMessageTables('postgres', [...cols('transport', 'queue', ...MT_Q.map(snake)), ...cols('transport', 'message', ...MT_M.map(snake)), ...cols('transport', 'message_delivery', ...MT_D.map(snake))]).masstransit[0];
    const peek = massTransitPeekSql('postgres', mt, '2', 20, '40');
    assert.match(peek.sql, /FROM "transport"\."message_delivery" AS d JOIN "transport"\."message" AS m ON m\."transport_message_id" = d\."transport_message_id" WHERE d\."queue_id" = \$1::bigint AND d\."message_delivery_id" > \$2::bigint ORDER BY d\."message_delivery_id" LIMIT 20$/);
    assert.deepEqual(peek.params, ['2', '40']);
    assert.match(peek.sql, /m\."headers"::text AS "headers"/);
    assert.match(peek.sql, /m\."body"::text AS "body"/);
    assert.throws(() => massTransitPeekSql('postgres', mt, '2 OR 1=1', 20));
    assert.throws(() => massTransitPeekSql('postgres', mt, '2', 20, '40; DROP'));
    const first = massTransitPeekSql('postgres', mt, '2', 20);
    assert.match(first.sql, /WHERE d\."queue_id" = \$1::bigint ORDER BY/);
    assert.deepEqual(first.params, ['2']);
    const mtSs = detectMessageTables('sqlserver', [...cols('transport', 'Queue', ...MT_Q), ...cols('transport', 'Message', ...MT_M), ...cols('transport', 'MessageDelivery', ...MT_D)]).masstransit[0];
    const ssPeek = massTransitPeekSql('sqlserver', mtSs, '2', 20, '40');
    assert.match(ssPeek.sql, /WHERE d\.\[QueueId\] = CAST\(@p0 AS bigint\) AND d\.\[MessageDeliveryId\] > CAST\(@p1 AS bigint\) ORDER BY/);
    assert.equal(massTransitPeekSql('sqlserver', mtSs, '2', 20, '999').sql, ssPeek.sql);
    // The queues' counts: the deliveries counted once, grouped by queue, not once per queue.
    assert.match(massTransitQueuesSql('postgres', mt), /LEFT JOIN \(SELECT d\."queue_id" AS "queueid", COUNT\(\*\) AS "n" FROM "transport"\."message_delivery" AS d GROUP BY d\."queue_id"\) AS c ON c\."queueid" = q\."id"/);
    assert.match(massTransitQueuesSql('sqlserver', mtSs), /COALESCE\(c\.\[n\], 0\) AS \[messages\] FROM \[transport\]\.\[Queue\] AS q WITH \(READPAST\) LEFT JOIN \(SELECT d\.\[QueueId\] AS \[queueid\], COUNT_BIG\(\*\) AS \[n\] FROM \[transport\]\.\[MessageDelivery\] AS d WITH \(READPAST\) GROUP BY d\.\[QueueId\]\)/);
    assert.deepEqual(massTransitCountSql('sqlserver', mtSs, '3'), { sql: 'SELECT COUNT_BIG(*) FROM [transport].[MessageDelivery] WITH (READPAST) WHERE [QueueId] = CAST(@p0 AS bigint)', params: ['3'] });
    assert.deepEqual(massTransitCountSql('postgres', mt, '3'), { sql: 'SELECT COUNT(*) FROM "transport"."message_delivery" WHERE "queue_id" = $1::bigint', params: ['3'] });
    assert.throws(() => massTransitCountSql('postgres', mt, '3 OR 1=1'));
    assert.equal(
      massTransitMoveSql('postgres', mt, '2', '1', ['41', '42']),
      'UPDATE "transport"."message_delivery" SET "queue_id" = 1, "enqueue_time" = now(), "delivery_count" = 0, "lock_id" = NULL, "consumer_id" = NULL, "last_delivered" = NULL WHERE "message_delivery_id" IN (41, 42) AND "queue_id" = 2',
    );
    const del = massTransitDeleteSql('postgres', mt, '2', ['41']);
    assert.equal(del.deliveries, 'DELETE FROM "transport"."message_delivery" WHERE "queue_id" = 2 AND "message_delivery_id" IN (41)');
    assert.match(del.messagesOf(['6f1f0a52-0000-4000-8000-000000000001']), /IN \('6f1f0a52-0000-4000-8000-000000000001'::uuid\) AND NOT EXISTS/);
    assert.equal(del.messagesOf([]), null);
    assert.throws(() => del.messagesOf(["'); DROP TABLE x; --"]));
    assert.equal(massTransitDeleteSql('postgres', mt, '2', null).deliveries, 'DELETE FROM "transport"."message_delivery" WHERE "queue_id" = 2');
    const [m, d] = massTransitInsertSql('postgres', mt, '1', { id: '6f1f0a52-0000-4000-8000-000000000001', body: '{"x":1}', subject: 'urn:message:Shop:OrderPlaced' });
    assert.match(m.sql, /^INSERT INTO "transport"\."message" \("transport_message_id", "message_id", "content_type", "message_type", "body", "headers", "sent_time"\) VALUES \(\$1::uuid, \$2::uuid, \$3, \$4, \$5::jsonb, \$6::jsonb, now\(\)\)$/);
    assert.equal(d.sql, 'INSERT INTO "transport"."message_delivery" ("transport_message_id", "queue_id", "enqueue_time", "delivery_count", "priority", "max_delivery_count") VALUES ($1::uuid, 1, now(), 0, 100, 10)');
  });
});

describe('reading their formats', () => {
  it('reads an NServiceBus message from its error queue: headers, body, the failure', () => {
    const headers = JSON.stringify({
      'NServiceBus.MessageId': 'a1',
      'NServiceBus.EnclosedMessageTypes': 'Shop.Messages.OrderPlaced, Shop.Messages, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null',
      'NServiceBus.ContentType': 'application/json',
      'NServiceBus.TimeSent': '2026-11-17 10:32:05:123456 Z',
      'NServiceBus.FailedQ': 'OrdersEndpoint@[dbo]@[Sales]',
      'NServiceBus.ExceptionInfo.Message': 'Order 42 has no customer',
      'NServiceBus.ExceptionInfo.ExceptionType': 'System.InvalidOperationException',
    });
    const m = messageOf('nservicebus', { id: 'A1B2', correlationid: null, replytoaddress: 'Shop.Web', recoverable: true, expires: null, headers, body: new Uint8Array(Buffer.from('{"orderId":42}')), rowversion: 7 });
    assert.equal(m.key, '7');
    assert.equal(m.messageId, 'A1B2');
    assert.equal(m.subject, 'OrderPlaced');
    assert.equal(m.body, '{"orderId":42}');
    assert.equal(m.contentType, 'application/json');
    assert.equal(m.replyTo, 'Shop.Web');
    assert.equal(m.enqueuedTimeUtc, '2026-11-17T10:32:05.123Z');
    assert.equal(m.deadLetterReason, 'Order 42 has no customer');
    assert.equal(m.deadLetterSource, 'OrdersEndpoint@[dbo]@[Sales]');
    assert.equal(m.properties['NServiceBus.MessageId'], 'a1');
    assert.equal(m.system.Recoverable, true);
  });

  it('keeps a body that isn’t UTF-8 as its bytes', () => {
    const bytes = bodyOf(new Uint8Array([0xff, 0x00, 0x41]));
    assert.ok(bytes instanceof Uint8Array);
    assert.deepEqual([...bytes], [0xff, 0x00, 0x41]);
    assert.equal(bodyOf(null), '');
  });

  it('reads delayed messages as scheduled, at their due time', () => {
    const m = messageOf('nservicebusDelayed', { headers: '{}', body: Buffer.from('x'), due: new Date('2026-12-01T08:00:00Z'), rowversion: '3' });
    assert.equal(m.state, 'scheduled');
    assert.equal(m.scheduledEnqueueTimeUtc, '2026-12-01T08:00:00.000Z');
  });

  it('reads a pgmq message: its JSON, its headers, how often it was read, when it shows again', () => {
    const m = pgmqMessage({ msgid: '12', readct: 2, enqueuedat: new Date('2026-11-17T09:00:00Z'), vt: new Date('2026-11-17T09:05:00Z'), message: '{"sku":"A-1"}', headers: '{"tenant":"fr"}' });
    assert.equal(m.key, '12');
    assert.equal(m.sequenceNumber, 12);
    assert.equal(m.body, '{"sku":"A-1"}');
    assert.deepEqual(m.properties, { tenant: 'fr' });
    assert.equal(m.deliveryCount, 2);
    assert.equal(m.system['Visible from'], '2026-11-17T09:05:00.000Z');
  });

  it('reads a MassTransit delivery and its fault', () => {
    const m = massTransitMessage(
      {
        messagedeliveryid: '41',
        transportmessageid: 't1',
        messageid: 'm1',
        contenttype: 'application/vnd.masstransit+json',
        messagetype: 'urn:message:Shop.Contracts:OrderSubmitted',
        body: '{"message":{"orderId":1}}',
        binarybody: null,
        headers: '{"MT-Fault-Message":"Timeout","MT-Fault-InputAddress":"db://localhost/orders"}',
        enqueuetime: new Date('2026-11-17T09:00:00Z'),
        deliverycount: 3,
        priority: 100,
      },
      true,
    );
    assert.equal(m.key, '41');
    assert.equal(m.subject, 'OrderSubmitted');
    assert.equal(m.deliveryCount, 3);
    assert.equal(m.deadLetterReason, 'Timeout');
    assert.equal(m.deadLetterSource, 'db://localhost/orders');
    assert.equal(m.body, '{"message":{"orderId":1}}');
  });

  it('reads the outbox: each incoming message, its operations as the body', () => {
    const m = messageOf('nservicebusOutbox', { messageid: 'abc', dispatched: false, dispatchedat: null, operations: '[{"MessageId":"x"},{"MessageId":"y"}]' });
    assert.equal(m.subject, 'Not dispatched yet');
    assert.equal(m.system.Operations, 2);
  });

  it('reads names and times as written', () => {
    assert.equal(shortType('Shop.Messages.Orders+Placed, Shop.Messages'), 'Orders.Placed');
    assert.equal(shortType('urn:message:Shop:OrderPlaced'), 'OrderPlaced');
    assert.equal(fromNsbTime('2026-11-17 10:32:05:123456 Z'), '2026-11-17T10:32:05.123Z');
    assert.equal(fromNsbTime('soon'), undefined);
    assert.equal(nsbTime(new Date('2026-01-02T03:04:05.006Z')), '2026-01-02 03:04:05:006000 Z');
    assert.deepEqual(rowsAsRecords([{ name: 'RowVersion' }, { name: 'body' }], [[1, 'x']]), [{ rowversion: 1, body: 'x' }]);
  });
});

describe('PostgreSQL’s bytea as text', () => {
  it('decodes "\\x…" into its UTF-8 text, or its bytes', async () => {
    const { bytesBodyOf } = await import('../src/shared/sqlMessageTables.ts');
    assert.equal(bytesBodyOf('\\x7b7d'), '{}');
    assert.deepEqual([...bytesBodyOf('\\xff00')], [0xff, 0]);
    assert.equal(bytesBodyOf('plain'), 'plain');
  });
});

describe('estimateSql', () => {
  it('reads the statistics of every table in one query, names as parameters', () => {
    const t = [{ schema: 'nsb', table: 'Orders' }, { schema: 'dbo', table: 'a]b' }];
    const ss = estimateSql('sqlserver', t);
    assert.equal(ss.sql, 'SELECT OBJECT_SCHEMA_NAME(object_id), OBJECT_NAME(object_id), SUM(rows) FROM sys.partitions WHERE index_id IN (0, 1) AND object_id IN (OBJECT_ID(@p0), OBJECT_ID(@p1)) GROUP BY object_id');
    assert.deepEqual(ss.params, ['[nsb].[Orders]', '[dbo].[a]]b]']);
    const pg = estimateSql('postgres', [{ schema: 'pgmq', table: 'q_jobs' }]);
    assert.match(pg.sql, /c\.reltuples::bigint, .*pg_relation_size\(c\.oid\).*, pg_stat_get_live_tuples\(c\.oid\) FROM pg_class c .* WHERE c\.oid IN \(to_regclass\(\$1\)\)$/);
    assert.deepEqual(pg.params, ['"pgmq"."q_jobs"']);
  });

  it('turns a row of statistics into a count, or says to count exactly', () => {
    // SQL Server: sys.partitions follows the rows as they come and go.
    assert.equal(countFromEstimate(['dbo', 'Orders', '1000000']), 1_000_000);
    assert.equal(countFromEstimate(['dbo', 'Orders', 0]), 0);
    assert.equal(countFromEstimate(undefined), null);
    assert.equal(countFromEstimate(['dbo', 'Orders', null]), null);
    // PostgreSQL after an ANALYZE: reltuples and the live counters agree.
    assert.equal(countFromEstimate(['public', 'q', '1000000', 11364, '1000000']), 1_000_000);
    // The counters are the more current: a table that grew or drained a little since.
    assert.equal(countFromEstimate(['public', 'q', '1000000', 22728, '2300000']), 2_300_000);
    assert.equal(countFromEstimate(['public', 'q', '1000000', 11364, '900000']), 900_000);
    // Far below the statistics (rows deleted, or counters reset by a crash): counted exactly.
    assert.equal(countFromEstimate(['public', 'q', '1000000', 11364, '300000']), null);
    assert.equal(countFromEstimate(['public', 'q', '1000000', 11364, '0']), null);
    assert.equal(countFromEstimate(['public', 'q', '0', 0, '0']), 0);
    // A partitioned table has no pages nor counters of its own: reltuples as it is.
    assert.equal(countFromEstimate(['public', 'p', '500000', null, '0']), 500_000);
    // Never analyzed (-1): small, or no live counter to go by: counted exactly.
    assert.equal(countFromEstimate(['public', 'small', '-1', 4, '500']), null);
    assert.equal(countFromEstimate(['public', 'big', '-1', 5406, '1000000']), 1_000_000);
    assert.equal(countFromEstimate(['public', 'big', '-1', 5406, '0']), null);
    assert.equal(countFromEstimate(['public', 'big', '-1', 5406, '99999']), null);
    assert.equal(countFromEstimate(['public', 'part', '-1', null, '1000000']), null);
  });

  it('counts several tables in one statement', () => {
    const t = [{ schema: 'dbo', table: 'a' }, { schema: 'dbo', table: 'b]c' }];
    assert.equal(countAllSql('sqlserver', t), 'SELECT 0, COUNT_BIG(*) FROM [dbo].[a] WITH (READPAST)\nUNION ALL\nSELECT 1, COUNT_BIG(*) FROM [dbo].[b]]c] WITH (READPAST)');
    assert.equal(countAllSql('postgres', t), 'SELECT 0, COUNT(*) FROM "dbo"."a"\nUNION ALL\nSELECT 1, COUNT(*) FROM "dbo"."b]c"');
  });
});

describe('finding the tables', () => {
  it('reads the catalogs directly, not INFORMATION_SCHEMA, for the same telling columns', () => {
    for (const engine of ['sqlserver', 'postgres']) {
      const sql = columnsSql(engine);
      assert.doesNotMatch(sql, /(FROM|JOIN)\s+information_schema/i);
      for (const word of ['headers', 'message', 'operations', 'transportmessageid', 'messagedeliveryid', 'queue']) assert.match(sql, new RegExp(`'${word}'`));
    }
    assert.match(columnsSql('sqlserver'), /FROM sys\.columns WHERE LOWER\(REPLACE\(name COLLATE Latin1_General_BIN2, N'_', N''\)\) IN \(/);
    assert.match(columnsSql('sqlserver'), /ORDER BY s\.name, t\.name, c\.column_id$/);
    assert.match(columnsSql('postgres'), /c\.relkind IN \('r', 'p'\) AND c\.relpersistence <> 't'/);
    assert.match(columnsSql('postgres'), /a\.attnum > 0 AND NOT a\.attisdropped/);
    assert.match(columnsSql('postgres'), /ORDER BY n\.nspname, c\.relname, a\.attnum$/);
  });
});
