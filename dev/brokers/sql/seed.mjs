// Test databases for Ridestack's SQL explorer: a shop (customers, products, 200,000 orders and
// their lines, a log without key, a view, a procedure, a function), a second schema and a second
// database, a login that may only read, and a database of message tables (lot 6): NServiceBus's
// (queue, error queue, delayed, outbox), MassTransit's SQL transport, and pgmq's tables
// (PostgreSQL; their shape, without the extension). The same data in both engines:
//
//   node dev/brokers/sql/seed.mjs sqlserver   (profile sqlserver, localhost:14330)
//   node dev/brokers/sql/seed.mjs postgres    (profile postgres, localhost:54320)
//
// Running it again starts the databases over.
import tedious from 'tedious';
import pg from 'pg';

const engine = process.argv[2];
const ORDERS = Number(process.argv[3] ?? 200_000);

// ─── SQL Server ────────────────────────────────────────────────────────────────────────────

function mssql(database) {
  return new Promise((resolve, reject) => {
    const c = new tedious.Connection({
      server: 'localhost',
      authentication: { type: 'default', options: { userName: 'sa', password: 'Busrider-Dev-2026!' } },
      options: { port: 14330, database, encrypt: true, trustServerCertificate: true, requestTimeout: 300_000, rowCollectionOnRequestCompletion: false },
    });
    c.connect((err) => (err ? reject(err) : resolve(c)));
  });
}

function batch(c, sql) {
  return new Promise((resolve, reject) => {
    c.execSqlBatch(new tedious.Request(sql, (err) => (err ? reject(err) : resolve())));
  });
}

async function waitFor(open) {
  for (let i = 0; i < 60; i++) {
    try {
      return await open();
    } catch (err) {
      if (i === 59) throw err;
      process.stdout.write('.');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function seedSqlServer() {
  const master = await waitFor(() => mssql('master'));
  for (const db of ['Shop', 'Inventory', 'Messaging']) {
    await batch(master, `IF DB_ID('${db}') IS NOT NULL BEGIN ALTER DATABASE [${db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${db}]; END`);
    await batch(master, `CREATE DATABASE [${db}]`);
  }
  await batch(master, `IF SUSER_ID('busrider_reader') IS NULL CREATE LOGIN busrider_reader WITH PASSWORD = 'Reader-Dev-2026!', CHECK_POLICY = OFF`);
  master.close();

  const shop = await mssql('Shop');
  await batch(shop, `
    CREATE SCHEMA sales;`);
  await batch(shop, `
    CREATE TABLE sales.Regions (Code char(2) NOT NULL CONSTRAINT PK_Regions PRIMARY KEY, Name nvarchar(60) NOT NULL);
    CREATE TABLE dbo.Customers (
      Id int IDENTITY CONSTRAINT PK_Customers PRIMARY KEY,
      Name nvarchar(100) NOT NULL,
      Email nvarchar(200) NOT NULL CONSTRAINT UQ_Customers_Email UNIQUE,
      Country char(2) NOT NULL CONSTRAINT FK_Customers_Regions REFERENCES sales.Regions (Code),
      CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_Customers_CreatedAt DEFAULT SYSUTCDATETIME()
    );
    CREATE TABLE dbo.Products (
      Id int IDENTITY CONSTRAINT PK_Products PRIMARY KEY,
      Sku varchar(20) NOT NULL CONSTRAINT UQ_Products_Sku UNIQUE,
      Name nvarchar(120) NOT NULL,
      Price decimal(10,2) NOT NULL,
      Description nvarchar(max) NULL
    );
    CREATE TABLE dbo.Orders (
      Id int IDENTITY CONSTRAINT PK_Orders PRIMARY KEY,
      CustomerId int NOT NULL CONSTRAINT FK_Orders_Customers REFERENCES dbo.Customers (Id),
      Status nvarchar(20) NOT NULL CONSTRAINT DF_Orders_Status DEFAULT N'New',
      PlacedAt datetime2(7) NULL,
      Total decimal(12,2) NOT NULL,
      Notes nvarchar(max) NULL,
      RowVer rowversion
    );
    CREATE INDEX IX_Orders_CustomerId ON dbo.Orders (CustomerId);
    CREATE INDEX IX_Orders_Status ON dbo.Orders (Status) INCLUDE (PlacedAt);
    -- By date: "Best sellers this week" with DATEDIFF on PlacedAt can't seek it (Optimize's first rule).
    CREATE INDEX IX_Orders_PlacedAt ON dbo.Orders (PlacedAt);
    -- No index on OrderId: the Relations tab flags it.
    CREATE TABLE dbo.OrderLines (
      Id int IDENTITY CONSTRAINT PK_OrderLines PRIMARY KEY,
      OrderId int NOT NULL CONSTRAINT FK_OrderLines_Orders REFERENCES dbo.Orders (Id) ON DELETE CASCADE,
      ProductId int NOT NULL CONSTRAINT FK_OrderLines_Products REFERENCES dbo.Products (Id),
      Qty int NOT NULL,
      Price decimal(10,2) NOT NULL
    );
    CREATE INDEX IX_OrderLines_ProductId ON dbo.OrderLines (ProductId);
    -- No key: the Data tab reads its first 1,000 rows, then stops.
    CREATE TABLE dbo.AuditLog (At datetime2(3) NOT NULL, Who nvarchar(60) NOT NULL, What nvarchar(400) NOT NULL);
    EXEC sys.sp_addextendedproperty N'MS_Description', N'Orders placed in the shop, one row per checkout.', N'SCHEMA', N'dbo', N'TABLE', N'Orders';`);
  await batch(shop, `
    INSERT INTO sales.Regions VALUES ('FR', N'France'), ('DE', N'Germany'), ('ES', N'Spain'), ('IT', N'Italy'), ('GB', N'United Kingdom'), ('US', N'United States');
    WITH n AS (SELECT TOP (2000) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS i FROM sys.all_objects a CROSS JOIN sys.all_objects b)
    INSERT INTO dbo.Customers (Name, Email, Country, CreatedAt)
      SELECT CONCAT(N'Customer ', i), CONCAT('customer', i, '@example.com'), CHOOSE(i % 6 + 1, 'FR', 'DE', 'ES', 'IT', 'GB', 'US'), DATEADD(minute, -i * 37, CAST('2026-11-01T08:00:00.1234567' AS datetime2(7))) FROM n;
    WITH n AS (SELECT TOP (300) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS i FROM sys.all_objects)
    INSERT INTO dbo.Products (Sku, Name, Price, Description)
      SELECT CONCAT('SKU-', RIGHT(CONCAT('0000', i), 4)), CONCAT(N'Product ', i), CAST(5 + (i * 7919) % 49500 / 100.0 AS decimal(10,2)),
             CASE WHEN i % 5 = 0 THEN REPLICATE(CAST(CONCAT(N'A long description of product ', i, N'. ') AS nvarchar(max)), 20) END FROM n;`);
  await batch(shop, `
    WITH n AS (SELECT TOP (${ORDERS}) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS i FROM sys.all_objects a CROSS JOIN sys.all_objects b CROSS JOIN sys.all_objects c)
    INSERT INTO dbo.Orders (CustomerId, Status, PlacedAt, Total, Notes)
      SELECT 1 + (i * 7) % 2000, CHOOSE(i % 10 + 1, N'New', N'Paid', N'Shipped', N'Shipped', N'Shipped', N'Delivered', N'Delivered', N'Delivered', N'Cancelled', N'Returned'),
             CASE WHEN i % 50 = 0 THEN NULL ELSE DATEADD(second, -i * 113, CAST('2026-11-15T18:00:00.1234567' AS datetime2(7))) END,
             CAST((i * 104729) % 90000 / 100.0 + 10 AS decimal(12,2)),
             CASE WHEN i % 25 = 0 THEN CONCAT(N'Leave at the door. ', REPLICATE(N'Call before. ', 30)) END
      FROM n;
    INSERT INTO dbo.OrderLines (OrderId, ProductId, Qty, Price)
      SELECT o.Id, 1 + (o.Id * 31 + k.k) % 300, 1 + (o.Id + k.k) % 4, p.Price
      FROM dbo.Orders o CROSS JOIN (VALUES (1), (2)) k(k) JOIN dbo.Products p ON p.Id = 1 + (o.Id * 31 + k.k) % 300
      WHERE o.Id % 3 <> 0 OR k.k = 1;
    WITH n AS (SELECT TOP (3000) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS i FROM sys.all_objects a CROSS JOIN sys.all_objects b)
    INSERT INTO dbo.AuditLog SELECT DATEADD(second, -i * 17, CAST('2026-11-15T12:00:00' AS datetime2(3))), CHOOSE(i % 3 + 1, N'sam', N'alex', N'robin'), CONCAT(N'Changed order ', i * 3) FROM n;`);
  await batch(shop, `
    CREATE VIEW dbo.OrderTotals AS
      SELECT c.Id AS CustomerId, c.Name, COUNT(*) AS Orders, SUM(o.Total) AS Total
      FROM dbo.Customers c JOIN dbo.Orders o ON o.CustomerId = c.Id GROUP BY c.Id, c.Name;`);
  await batch(shop, `
    CREATE PROCEDURE dbo.GetCustomerOrders @CustomerId int, @Status nvarchar(20) = NULL AS
      SELECT * FROM dbo.Orders WHERE CustomerId = @CustomerId AND (@Status IS NULL OR Status = @Status) ORDER BY PlacedAt DESC;`);
  await batch(shop, `
    CREATE FUNCTION dbo.OrderCount (@CustomerId int) RETURNS int AS
    BEGIN RETURN (SELECT COUNT(*) FROM dbo.Orders WHERE CustomerId = @CustomerId) END;`);
  await batch(shop, `CREATE USER busrider_reader FOR LOGIN busrider_reader; ALTER ROLE db_datareader ADD MEMBER busrider_reader;`);
  shop.close();

  const inv = await mssql('Inventory');
  await batch(inv, `
    CREATE TABLE dbo.Warehouses (Id int CONSTRAINT PK_Warehouses PRIMARY KEY, City nvarchar(60) NOT NULL);
    CREATE TABLE dbo.Stock (WarehouseId int NOT NULL REFERENCES dbo.Warehouses (Id), Sku varchar(20) NOT NULL, Qty int NOT NULL, CONSTRAINT PK_Stock PRIMARY KEY (WarehouseId, Sku));
    INSERT INTO dbo.Warehouses VALUES (1, N'Lyon'), (2, N'Hamburg'), (3, N'Madrid');
    WITH n AS (SELECT TOP (900) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS i FROM sys.all_objects)
    INSERT INTO dbo.Stock SELECT 1 + i % 3, CONCAT('SKU-', RIGHT(CONCAT('0000', 1 + i / 3), 4)), (i * 37) % 500 FROM n;`);
  inv.close();

  // Message tables (lot 6): an NServiceBus endpoint (SQL Server transport, its error queue, its
  // delayed messages, the outbox of its SQL persistence) and MassTransit's SQL transport.
  const msg = await mssql('Messaging');
  const s = (v) => (v === null ? 'NULL' : `N'${String(v).replace(/'/g, "''")}'`);
  const nsbQueue = (name) => `CREATE TABLE dbo.[${name}] (
      Id uniqueidentifier NOT NULL, CorrelationId varchar(255) NULL, ReplyToAddress varchar(255) NULL, Recoverable bit NOT NULL,
      Expires datetime NULL, Headers nvarchar(max) NOT NULL, Body varbinary(max) NULL, RowVersion bigint IDENTITY(1,1) NOT NULL);
    CREATE CLUSTERED INDEX [Index_RowVersion] ON dbo.[${name}] (RowVersion);`;
  await batch(msg, `${nsbQueue('OrdersEndpoint')}\n${nsbQueue('error')}\n${nsbQueue('audit')}
    CREATE TABLE dbo.[OrdersEndpoint.Delayed] (Headers nvarchar(max) NOT NULL, Body varbinary(max) NULL, Due datetime NOT NULL, RowVersion bigint IDENTITY(1,1) NOT NULL);
    CREATE TABLE dbo.OutboxData (MessageId nvarchar(200) NOT NULL PRIMARY KEY, Dispatched bit NOT NULL DEFAULT 0, DispatchedAt datetime NULL, PersistenceVersion varchar(23) NOT NULL, Operations nvarchar(max) NOT NULL);`);
  await batch(msg, nsbRows('sqlserver', s));
  await batch(msg, `
    CREATE SCHEMA transport;`);
  await batch(msg, `
    CREATE TABLE transport.Queue (Id bigint IDENTITY(1,1) PRIMARY KEY, Updated datetime2 NOT NULL DEFAULT SYSUTCDATETIME(), Name nvarchar(256) NOT NULL, Type tinyint NOT NULL, AutoDelete int NULL);
    CREATE TABLE transport.Message (
      TransportMessageId uniqueidentifier NOT NULL PRIMARY KEY, ContentType nvarchar(max) NULL, MessageType nvarchar(max) NULL, Body nvarchar(max) NULL, BinaryBody varbinary(max) NULL,
      MessageId uniqueidentifier NULL, CorrelationId uniqueidentifier NULL, ConversationId uniqueidentifier NULL, RequestId uniqueidentifier NULL, InitiatorId uniqueidentifier NULL,
      SchedulingTokenId uniqueidentifier NULL, SourceAddress nvarchar(max) NULL, DestinationAddress nvarchar(max) NULL, ResponseAddress nvarchar(max) NULL, FaultAddress nvarchar(max) NULL,
      SentTime datetimeoffset NULL, Headers nvarchar(max) NULL, Host nvarchar(max) NULL);
    CREATE TABLE transport.MessageDelivery (
      MessageDeliveryId bigint IDENTITY(1,1) PRIMARY KEY, TransportMessageId uniqueidentifier NOT NULL REFERENCES transport.Message (TransportMessageId), QueueId bigint NOT NULL,
      Priority smallint NOT NULL, EnqueueTime datetime2 NOT NULL, ExpirationTime datetime2 NULL, PartitionKey nvarchar(128) NULL, RoutingKey nvarchar(256) NULL,
      ConsumerId uniqueidentifier NULL, LockId uniqueidentifier NULL, DeliveryCount int NOT NULL, MaxDeliveryCount int NOT NULL, LastDelivered datetime2 NULL, TransportHeaders nvarchar(max) NULL);`);
  await batch(msg, massTransitRows('sqlserver', s));
  msg.close();
  console.log(`\nSQL Server: Shop (${ORDERS.toLocaleString('en-US')} orders), Inventory and Messaging (NServiceBus, MassTransit) on localhost,14330. sa / Busrider-Dev-2026!, or busrider_reader / Reader-Dev-2026! (reads only).`);
}

// ─── Message tables (lot 6): the same messages in both engines ─────────────────────────────

const guid = (n) => `6f1f0a52-${String(n).padStart(4, '0')}-4000-8000-${String(n).padStart(12, '0')}`;
const at = (minutes) => new Date(Date.UTC(2026, 10, 17, 9, 0, 0) + minutes * 60_000);
const nsbTime = (d) => `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 19)}:${d.toISOString().slice(20, 23)}000 Z`;

/** NServiceBus's rows: 12 orders in the queue, 4 failed in the error queue, 2 delayed, 3 in the outbox. */
function nsbRows(engine, s) {
  const pg = engine === 'postgres';
  const queue = pg ? 'orders_endpoint' : 'OrdersEndpoint';
  const failedQ = pg ? 'orders_endpoint@public' : 'OrdersEndpoint@[dbo]@[Messaging]';
  const headers = (i, extra = {}) =>
    JSON.stringify({
      'NServiceBus.MessageId': guid(i),
      'NServiceBus.MessageIntent': 'Send',
      'NServiceBus.ConversationId': guid(900 + i),
      'NServiceBus.CorrelationId': guid(i),
      'NServiceBus.OriginatingEndpoint': 'Shop.Web',
      'NServiceBus.ContentType': 'application/json',
      'NServiceBus.EnclosedMessageTypes': `Shop.Messages.${i % 3 === 0 ? 'CancelOrder' : 'PlaceOrder'}, Shop.Messages, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null`,
      'NServiceBus.TimeSent': nsbTime(at(i)),
      'NServiceBus.Version': '9.2.3',
      ...extra,
    });
  const body = (i) => JSON.stringify({ OrderId: 1000 + i, CustomerId: 1 + (i * 7) % 2000, Total: Number((19.9 + i * 3.5).toFixed(2)), Lines: [{ Sku: `SKU-${String(1 + i).padStart(4, '0')}`, Qty: 1 + (i % 3) }] });
  const bytes = (text) => (pg ? `convert_to(${s(text)}, 'UTF8')` : `CAST(${s(text).slice(1)} AS varbinary(max))`);
  const id = (i) => (pg ? `'${guid(i)}'::uuid` : `'${guid(i)}'`);
  const t = (v) => (pg ? 'true' : '1');
  const rows = [];
  for (let i = 1; i <= 12; i++) rows.push(`INSERT INTO ${pg ? queue : `dbo.[${queue}]`} (${pg ? 'id, correlation_id, reply_to_address, recoverable, headers, body' : 'Id, CorrelationId, ReplyToAddress, Recoverable, Headers, Body'}) VALUES (${id(i)}, '${guid(i)}', 'Shop.Web', ${t()}, ${s(headers(i))}, ${bytes(body(i))});`);
  const reasons = ['Order 1013 has no customer', 'The payment provider timed out', 'Order 1015 has no customer', 'Deadlock on table Orders'];
  for (let k = 0; k < 4; k++) {
    const i = 13 + k;
    const h = headers(i, {
      'NServiceBus.FailedQ': failedQ,
      'NServiceBus.ExceptionInfo.ExceptionType': k === 1 ? 'System.TimeoutException' : 'System.InvalidOperationException',
      'NServiceBus.ExceptionInfo.Message': reasons[k],
      'NServiceBus.ExceptionInfo.Source': 'Shop.Orders',
      'NServiceBus.TimeOfFailure': nsbTime(at(i + 2)),
      'NServiceBus.ProcessingEndpoint': 'OrdersEndpoint',
    });
    rows.push(`INSERT INTO ${pg ? 'error' : 'dbo.[error]'} (${pg ? 'id, correlation_id, reply_to_address, recoverable, headers, body' : 'Id, CorrelationId, ReplyToAddress, Recoverable, Headers, Body'}) VALUES (${id(i)}, '${guid(i)}', 'Shop.Web', ${t()}, ${s(h)}, ${k === 3 ? (pg ? `'\\xff00ff41'::bytea` : '0xFF00FF41') : bytes(body(i))});`);
  }
  for (let k = 0; k < 2; k++) {
    const i = 20 + k;
    const due = at(60 * 24 * (k + 14));
    rows.push(`INSERT INTO ${pg ? 'orders_endpoint_delayed' : 'dbo.[OrdersEndpoint.Delayed]'} (${pg ? 'headers, body, due' : 'Headers, Body, Due'}) VALUES (${s(headers(i, { 'NServiceBus.DeliverAt': nsbTime(due) }))}, ${bytes(body(i))}, '${due.toISOString().replace('T', ' ').slice(0, 19)}');`);
  }
  for (let k = 0; k < 3; k++) {
    const ops = JSON.stringify([{ MessageId: guid(40 + k), Message: Buffer.from(body(40 + k)).toString('base64'), Headers: { 'NServiceBus.EnclosedMessageTypes': 'Shop.Messages.OrderAccepted' }, Options: { Destination: 'Billing' } }]);
    const cols = pg ? '"MessageId", "Dispatched", "DispatchedAt", "PersistenceVersion", "Operations"' : 'MessageId, Dispatched, DispatchedAt, PersistenceVersion, Operations';
    const done = k < 2;
    rows.push(`INSERT INTO ${pg ? '"OutboxData"' : 'dbo.OutboxData'} (${cols}) VALUES (${s(guid(30 + k))}, ${done ? t() : pg ? 'false' : '0'}, ${done ? `'${at(30 + k).toISOString().replace('T', ' ').slice(0, 19)}'` : 'NULL'}, '9.0.0', ${pg ? `${s(ops)}::jsonb` : s(ops)});`);
  }
  return rows.join('\n');
}

/** MassTransit's rows: orders (8 messages), its error queue (3) and skipped queue (1), billing (2). */
function massTransitRows(engine, s) {
  const pg = engine === 'postgres';
  const q = (name) => (pg ? `transport.${name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()}` : `transport.${name}`);
  const c = (...names) => names.map((n) => (pg ? n.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase() : n)).join(', ');
  const id = (i) => (pg ? `'${guid(500 + i)}'::uuid` : `'${guid(500 + i)}'`);
  const rows = [
    `INSERT INTO ${q('Queue')} (${c('Name', 'Type', 'AutoDelete')}) VALUES ('orders', 1, 0), ('orders_error', 2, 0), ('orders_skipped', 3, 0), ('billing', 1, 0);`,
  ];
  const queues = [...Array(8).fill(1), 2, 2, 2, 3, 4, 4];
  queues.forEach((queue, i) => {
    const error = queue === 2;
    const headers = JSON.stringify({
      'MT-Activity-Id': `00-${String(i).padStart(32, '0')}-00`,
      ...(error ? { 'MT-Fault-ExceptionType': 'System.TimeoutException', 'MT-Fault-Message': `The warehouse didn't answer for order ${2000 + i}`, 'MT-Fault-InputAddress': 'db://localhost/orders', 'MT-Reason': 'fault', 'MT-Fault-Timestamp': at(i + 1).toISOString() } : {}),
      ...(queue === 3 ? { 'MT-Reason': 'skip' } : {}),
    });
    const body = JSON.stringify({
      messageId: guid(500 + i),
      conversationId: guid(700 + i),
      sourceAddress: 'db://localhost/shop_web',
      destinationAddress: queue === 4 ? 'db://localhost/billing' : 'db://localhost/orders',
      messageType: [queue === 4 ? 'urn:message:Shop.Contracts:InvoiceRequested' : 'urn:message:Shop.Contracts:SubmitOrder'],
      message: { orderId: 2000 + i, sku: `SKU-${String(10 + i).padStart(4, '0')}`, qty: 1 + (i % 4) },
      sentTime: at(i).toISOString(),
    });
    const type = queue === 4 ? 'urn:message:Shop.Contracts:InvoiceRequested' : 'urn:message:Shop.Contracts:SubmitOrder';
    rows.push(
      `INSERT INTO ${q('Message')} (${c('TransportMessageId', 'ContentType', 'MessageType', 'Body', 'MessageId', 'ConversationId', 'SourceAddress', 'DestinationAddress', 'SentTime', 'Headers')}) VALUES (${id(i)}, 'application/vnd.masstransit+json', '${type}', ${pg ? `${s(body)}::jsonb` : s(body)}, ${id(i)}, ${pg ? `'${guid(700 + i)}'::uuid` : `'${guid(700 + i)}'`}, 'db://localhost/shop_web', '${queue === 4 ? 'db://localhost/billing' : 'db://localhost/orders'}', '${at(i).toISOString()}', ${pg ? `${s(headers)}::jsonb` : s(headers)});`,
      `INSERT INTO ${q('MessageDelivery')} (${c('TransportMessageId', 'QueueId', 'Priority', 'EnqueueTime', 'DeliveryCount', 'MaxDeliveryCount')}) VALUES (${id(i)}, ${queue}, 100, '${at(i).toISOString().replace('T', ' ').slice(0, 23)}', ${error ? 5 : i % 2}, 10);`,
    );
  });
  return rows.join('\n');
}

// ─── PostgreSQL ────────────────────────────────────────────────────────────────────────────

async function pgClient(database) {
  const c = new pg.Client({ host: 'localhost', port: 54320, user: 'postgres', password: 'busrider-dev', database });
  await c.connect();
  return c;
}

async function seedPostgres() {
  const admin = await waitFor(() => pgClient('postgres'));
  for (const db of ['shop', 'inventory', 'messaging']) {
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${db}`);
  }
  await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'busrider_reader') THEN CREATE ROLE busrider_reader LOGIN PASSWORD 'reader-dev'; END IF; END $$`);
  await admin.end();

  const shop = await pgClient('shop');
  await shop.query(`
    CREATE SCHEMA sales;
    CREATE TABLE sales.regions (code char(2) PRIMARY KEY, name varchar(60) NOT NULL);
    CREATE TABLE customers (
      id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      name varchar(100) NOT NULL,
      email varchar(200) NOT NULL UNIQUE,
      country char(2) NOT NULL REFERENCES sales.regions (code),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE products (
      id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      sku varchar(20) NOT NULL UNIQUE,
      name varchar(120) NOT NULL,
      price numeric(10,2) NOT NULL,
      description text,
      attributes jsonb
    );
    CREATE TABLE orders (
      id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      customer_id integer NOT NULL REFERENCES customers (id),
      status varchar(20) NOT NULL DEFAULT 'New',
      placed_at timestamptz,
      total numeric(12,2) NOT NULL,
      notes text
    );
    COMMENT ON TABLE orders IS 'Orders placed in the shop, one row per checkout.';
    CREATE INDEX ix_orders_customer_id ON orders (customer_id);
    CREATE INDEX ix_orders_status ON orders (status);
    -- By date: "best sellers this week" with placed_at::date can't use it (Optimize's first rule).
    CREATE INDEX ix_orders_placed_at ON orders (placed_at);
    -- No index on order_id: the Relations tab flags it.
    CREATE TABLE order_lines (
      id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      order_id integer NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
      product_id integer NOT NULL REFERENCES products (id),
      qty integer NOT NULL,
      price numeric(10,2) NOT NULL
    );
    CREATE INDEX ix_order_lines_product_id ON order_lines (product_id);
    -- No key: the Data tab reads its first 1,000 rows, then stops.
    CREATE TABLE audit_log (at timestamp(3) NOT NULL, who varchar(60) NOT NULL, what varchar(400) NOT NULL);

    INSERT INTO sales.regions VALUES ('FR', 'France'), ('DE', 'Germany'), ('ES', 'Spain'), ('IT', 'Italy'), ('GB', 'United Kingdom'), ('US', 'United States');
    INSERT INTO customers (name, email, country, created_at)
      SELECT 'Customer ' || i, 'customer' || i || '@example.com', (ARRAY['FR','DE','ES','IT','GB','US'])[i % 6 + 1], timestamptz '2026-11-01 08:00:00.123456+00' - i * interval '37 minutes'
      FROM generate_series(1, 2000) i;
    INSERT INTO products (sku, name, price, description, attributes)
      SELECT 'SKU-' || lpad(i::text, 4, '0'), 'Product ' || i, round((5 + (i * 7919) % 49500 / 100.0)::numeric, 2),
             CASE WHEN i % 5 = 0 THEN repeat('A long description of product ' || i || '. ', 20) END,
             jsonb_build_object('color', (ARRAY['red','green','blue'])[i % 3 + 1], 'weight', i % 40, 'tags', jsonb_build_array('a', 'b'))
      FROM generate_series(1, 300) i;
    INSERT INTO orders (customer_id, status, placed_at, total, notes)
      SELECT 1 + (i * 7) % 2000, (ARRAY['New','Paid','Shipped','Shipped','Shipped','Delivered','Delivered','Delivered','Cancelled','Returned'])[i % 10 + 1],
             CASE WHEN i % 50 = 0 THEN NULL ELSE timestamptz '2026-11-15 18:00:00.123456+00' - i * interval '113 seconds' END,
             round(((i::bigint * 104729) % 90000 / 100.0 + 10)::numeric, 2),
             CASE WHEN i % 25 = 0 THEN 'Leave at the door. ' || repeat('Call before. ', 30) END
      FROM generate_series(1, ${ORDERS}) i;
    INSERT INTO order_lines (order_id, product_id, qty, price)
      SELECT o.id, 1 + (o.id * 31 + k) % 300, 1 + (o.id + k) % 4, p.price
      FROM orders o CROSS JOIN generate_series(1, 2) k JOIN products p ON p.id = 1 + (o.id * 31 + k) % 300
      WHERE o.id % 3 <> 0 OR k = 1;
    INSERT INTO audit_log SELECT timestamp '2026-11-15 12:00:00' - i * interval '17 seconds', (ARRAY['sam','alex','robin'])[i % 3 + 1], 'Changed order ' || i * 3
      FROM generate_series(1, 3000) i;
    CREATE VIEW order_totals AS
      SELECT c.id AS customer_id, c.name, count(*) AS orders, sum(o.total) AS total FROM customers c JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name;
    CREATE FUNCTION order_count(p_customer_id integer) RETURNS bigint LANGUAGE sql STABLE AS $$ SELECT count(*) FROM orders WHERE customer_id = p_customer_id $$;
    CREATE PROCEDURE archive_cancelled(p_before timestamptz) LANGUAGE sql AS $$ DELETE FROM orders WHERE status = 'Cancelled' AND placed_at < p_before $$;
    ANALYZE;
    GRANT CONNECT ON DATABASE shop TO busrider_reader;
    GRANT USAGE ON SCHEMA public, sales TO busrider_reader;
    GRANT SELECT ON ALL TABLES IN SCHEMA public, sales TO busrider_reader;`);
  await shop.end();

  const inv = await pgClient('inventory');
  await inv.query(`
    CREATE TABLE warehouses (id integer PRIMARY KEY, city varchar(60) NOT NULL);
    CREATE TABLE stock (warehouse_id integer NOT NULL REFERENCES warehouses (id), sku varchar(20) NOT NULL, qty integer NOT NULL, PRIMARY KEY (warehouse_id, sku));
    INSERT INTO warehouses VALUES (1, 'Lyon'), (2, 'Hamburg'), (3, 'Madrid');
    INSERT INTO stock SELECT 1 + i % 3, 'SKU-' || lpad((1 + i / 3)::text, 4, '0'), (i * 37) % 500 FROM generate_series(1, 900) i;`);
  await inv.end();

  // Message tables (lot 6): NServiceBus's PostgreSQL transport, MassTransit's, pgmq's (their shape, without the extension).
  const msg = await pgClient('messaging');
  const s = (v) => (v === null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
  const nsbQueue = (name) => `CREATE TABLE ${name} (id uuid NOT NULL, correlation_id varchar(255), reply_to_address varchar(255), recoverable boolean NOT NULL, expires timestamptz, headers text NOT NULL, body bytea, seq serial NOT NULL);
    CREATE INDEX ${name}_seq_idx ON ${name} (seq);`;
  await msg.query(`${nsbQueue('orders_endpoint')}
    ${nsbQueue('error')}
    CREATE TABLE orders_endpoint_delayed (headers text NOT NULL, body bytea, due timestamptz NOT NULL, seq serial NOT NULL);
    CREATE TABLE "OutboxData" ("MessageId" varchar(200) NOT NULL PRIMARY KEY, "Dispatched" boolean NOT NULL DEFAULT false, "DispatchedAt" timestamp, "PersistenceVersion" varchar(23) NOT NULL, "Operations" jsonb NOT NULL);
    ${nsbRows('postgres', s)}
    CREATE SCHEMA transport;
    CREATE TABLE transport.queue (id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, updated timestamptz NOT NULL DEFAULT now(), name text NOT NULL, type integer NOT NULL, auto_delete integer);
    CREATE TABLE transport.message (
      transport_message_id uuid PRIMARY KEY, content_type text, message_type text, body jsonb, binary_body bytea, message_id uuid, correlation_id uuid, conversation_id uuid,
      request_id uuid, initiator_id uuid, scheduling_token_id uuid, source_address text, destination_address text, response_address text, fault_address text,
      sent_time timestamptz, headers jsonb, host jsonb);
    CREATE TABLE transport.message_delivery (
      message_delivery_id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, transport_message_id uuid NOT NULL REFERENCES transport.message (transport_message_id), queue_id bigint NOT NULL,
      priority smallint NOT NULL, enqueue_time timestamptz NOT NULL, expiration_time timestamptz, partition_key text, routing_key text, consumer_id uuid, lock_id uuid,
      delivery_count integer NOT NULL, max_delivery_count integer NOT NULL, last_delivered timestamptz, transport_headers jsonb);
    ${massTransitRows('postgres', s)}
    CREATE SCHEMA pgmq;
    CREATE TABLE pgmq.meta (queue_name varchar UNIQUE NOT NULL, is_partitioned boolean NOT NULL, is_unlogged boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE pgmq.q_orders (msg_id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, read_ct integer DEFAULT 0 NOT NULL, enqueued_at timestamptz DEFAULT now() NOT NULL, vt timestamptz NOT NULL, message jsonb, headers jsonb);
    CREATE TABLE pgmq.a_orders (msg_id bigint PRIMARY KEY, read_ct integer DEFAULT 0 NOT NULL, enqueued_at timestamptz DEFAULT now() NOT NULL, archived_at timestamptz DEFAULT now() NOT NULL, vt timestamptz NOT NULL, message jsonb, headers jsonb);
    CREATE TABLE pgmq.q_emails (msg_id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, read_ct integer DEFAULT 0 NOT NULL, enqueued_at timestamptz DEFAULT now() NOT NULL, vt timestamptz NOT NULL, message jsonb, headers jsonb);
    INSERT INTO pgmq.meta (queue_name, is_partitioned, is_unlogged) VALUES ('orders', false, false), ('emails', false, false);
    INSERT INTO pgmq.q_orders (read_ct, enqueued_at, vt, message, headers)
      SELECT i % 3, timestamptz '2026-11-17 09:00:00+00' + i * interval '1 minute', timestamptz '2026-11-17 09:00:00+00' + i * interval '1 minute' + CASE WHEN i % 4 = 0 THEN interval '1 day' ELSE interval '0' END,
             jsonb_build_object('orderId', 3000 + i, 'sku', 'SKU-' || lpad(i::text, 4, '0'), 'qty', 1 + i % 4), jsonb_build_object('tenant', (ARRAY['fr','de'])[i % 2 + 1])
      FROM generate_series(1, 10) i;
    INSERT INTO pgmq.a_orders (msg_id, read_ct, enqueued_at, archived_at, vt, message)
      SELECT 100 + i, 1, timestamptz '2026-11-16 09:00:00+00' + i * interval '1 minute', timestamptz '2026-11-16 10:00:00+00' + i * interval '1 minute', timestamptz '2026-11-16 09:00:30+00', jsonb_build_object('orderId', 2900 + i)
      FROM generate_series(1, 5) i;
    INSERT INTO pgmq.q_emails (vt, message) SELECT now(), jsonb_build_object('to', 'customer' || i || '@example.com', 'template', 'welcome') FROM generate_series(1, 3) i;`);
  await msg.end();
  console.log(`\nPostgreSQL: shop (${ORDERS.toLocaleString('en-US')} orders), inventory and messaging (NServiceBus, MassTransit, pgmq) on localhost:54320. postgres / busrider-dev, or busrider_reader / reader-dev (reads only).`);
}

if (engine === 'sqlserver') await seedSqlServer();
else if (engine === 'postgres') await seedPostgres();
else {
  console.error('Usage: node dev/brokers/sql/seed.mjs sqlserver|postgres [orders]');
  process.exit(1);
}
