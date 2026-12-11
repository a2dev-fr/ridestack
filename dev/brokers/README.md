# Local brokers

Brokers in Docker for developing and testing Ridestack without touching real
namespaces. Each broker is a profile of [docker-compose.yml](docker-compose.yml):

```bash
docker compose -f dev/brokers/docker-compose.yml --profile servicebus up -d
```

Stop them with the same command and `down` instead of `up -d`.

## Azure Service Bus emulator (`servicebus`)

- Entities come from [servicebus/Config.json](servicebus/Config.json): queues
  `orders` and `invoices`, topic `events` with subscriptions `audit` and
  `billing` (SQL rule `kind = 'invoice'`).
- Fill them with test messages (some dead-lettered on `orders`):

  ```bash
  node dev/brokers/servicebus/seed.mjs 40
  ```

- Connection string to paste on the start page:

  ```
  Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;
  ```

The emulator serves its management API over HTTP on port 5300; Ridestack
redirects its administration calls there when the connection string has
`UseDevelopmentEmulator=true`. The emulator gives no runtime counts for
queues, so their counters stay empty.

## RabbitMQ (`rabbitmq`)

- RabbitMQ 4 with the management plugin: AMQP on `localhost:5682`, management
  UI and API on <http://localhost:15682>, user `busrider` / `busrider-dev`.
- Fill it (run once the container is up):

  ```bash
  node dev/brokers/rabbitmq/seed.mjs 40
  ```

  Queues `orders` (classic, dead-letters to exchange `dlx`), `invoices`
  (quorum), `audit-log` (stream) and `dead-letters` (bound to `dlx`); exchange
  `events` (topic) routes `order.*`, `invoice.*` and everything to the stream.
- In Ridestack: **Add connection › RabbitMQ…**, AMQP URL `amqp://localhost:5682`,
  management URL `http://localhost:15682`, virtual host `/`.

## ActiveMQ Classic (`activemq`) and Apache Artemis (`artemis`)

- ActiveMQ Classic: AMQP on `localhost:5692`, web console and Jolokia on
  <http://localhost:8171> (user `admin` / `admin`).
- Artemis: AMQP on `localhost:5702`, web console and Jolokia on
  <http://localhost:8181> (user `busrider` / `busrider-dev`).
- Fill them (run once the containers are up):

  ```bash
  node dev/brokers/activemq/seed.mjs classic 30
  node dev/brokers/activemq/seed.mjs artemis 30
  ```

  Queues `orders` and `invoices`, topic (Classic) or multicast address
  (Artemis) `events`, with queues `audit` and `billing` on Artemis. Three
  `orders` messages are rejected to the dead-letter queue (`ActiveMQ.DLQ`,
  `DLQ`).
- ActiveMQ Classic's scheduler is off in this image, so Ridestack offers no
  **Schedule…** there. To try it, turn it on and restart the container:

  ```bash
  docker exec -u root busrider-brokers-activemq-1 sed -i 's|<broker xmlns="http://activemq.apache.org/schema/core"|<broker xmlns="http://activemq.apache.org/schema/core" schedulerSupport="true"|' /opt/apache-activemq/conf/activemq.xml
  docker restart busrider-brokers-activemq-1
  ```
- In Ridestack: **Add connection › ActiveMQ Classic…** with AMQP URL
  `amqp://localhost:5692` and Jolokia URL `http://localhost:8171/api/jolokia`,
  or **Apache Artemis…** with `amqp://localhost:5702` and
  `http://localhost:8181/console/jolokia`. Leaving the Jolokia URL empty tests
  the AMQP-only mode (queues named in the connection).

## Azure Queue Storage (`queuestorage`)

- Azurite, the queue service only, on <http://127.0.0.1:10001/devstoreaccount1>
  (Azurite's own port, so `UseDevelopmentStorage=true` reaches it). Queues and
  messages are kept in the `azurite-data` volume; `down -v` deletes them.

  ```bash
  docker compose -f dev/brokers/docker-compose.yml --profile queuestorage up -d
  ```

- Fill it (run once the container is up; run again, it empties these queues
  and fills them the same way, in about 7 seconds):

  ```bash
  node dev/brokers/queuestorage/seed.mjs 120
  ```

  - `orders`: 120 orders, Base64 JSON as Azure Functions writes them. The 6
    oldest have been received without being deleted (dequeue counts 4, 3, 2,
    2, 1, 1); the last 5 are hidden for 10 minutes after the seed. A peek
    shows 32 messages at most.
  - `orders-poison`: 7 orders that failed (Base64, all from customer
    `C-1187`, each with a `requestId`, some with a `debugTrace`).
  - `invoices`: 40 plain-text JSON messages, as the current SDKs send them.
  - `notifications`: 3 plain-text messages (one with `<` and `&`, one with
    accents).
  - `payments` (empty) and `payments-poison` (2 Base64 messages).
  - `reports`: 12 messages of every kind: Base64 JSON, plain JSON, Base64
    text, CSV, XML, `test` (plain text that is also valid Base64), one of
    about 40 KiB and one that never expires.
  - `thumbnails`: empty. Most queues carry metadata (`owner`, `trigger`).

  The script needs no SDK: it calls the REST API, signed with Shared Key and
  Azurite's well-known development account.
- Connection string to paste on the start page, either of:

  ```
  UseDevelopmentStorage=true
  DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;QueueEndpoint=http://127.0.0.1:10001/devstoreaccount1;
  ```

  The key is Azurite's public development key, the same on every computer.
- Azurite runs with `--loose` and `--skipApiVersionCheck`, so an SDK newer
  than the image is still answered, and `--disableTelemetry`.

## SQL Server (`sqlserver`) and PostgreSQL (`postgres`)

For the SQL explorer (feature `sql`). SQL Server 2022 (Developer edition) on
`localhost,14330`, user `sa` / `Busrider-Dev-2026!`; PostgreSQL 17 on
`localhost:54320`, user `postgres` / `busrider-dev`. Their data stay in the
`sqlserver-data` and `postgres-data` volumes (`down -v` deletes them).

```bash
docker compose -f dev/brokers/docker-compose.yml --profile sqlserver --profile postgres up -d
node dev/brokers/sql/seed.mjs sqlserver
node dev/brokers/sql/seed.mjs postgres
```

Each seed starts its databases over: `Shop` (`shop`) with customers, products,
200,000 orders and their lines (the column `Notes`/`notes` long enough to be
cut, `Description` too), a log without key (`AuditLog`/`audit_log`: read up to
1,000 rows), a foreign key without index (order lines → orders), a view, a
procedure, a function and a second schema `sales`; and a small `Inventory`
(`inventory`) with a two-column key; and `Messaging` (`messaging`), the message
tables the tree opens as queues (lot 6): an NServiceBus endpoint
(`OrdersEndpoint`/`orders_endpoint` with 12 messages, `error` with 4 whose
`NServiceBus.FailedQ` names it, one body not UTF-8, 2 delayed, an outbox of 3),
MassTransit's SQL transport in schema `transport` (`orders` 8, `orders_error` 3,
`orders_skipped` 1, `billing` 2) and, on PostgreSQL, pgmq's tables in schema
`pgmq` (`q_orders` 10, its archive `a_orders` 5, `q_emails` 3; their shape, the
extension isn't installed). A login that only reads:
`busrider_reader` / `Reader-Dev-2026!` (SQL Server), `busrider_reader` /
`reader-dev` (PostgreSQL).

Paste on the start page, then Continue:

```
Server=tcp:localhost,14330;Initial Catalog=Shop;User ID=sa;Password=Busrider-Dev-2026!;Encrypt=True;TrustServerCertificate=True
postgresql://postgres:busrider-dev@localhost:54320/shop?sslmode=disable
```

## A test instance of Ridestack

A development build can use its own data folder, so a test run starts with no
saved connections (the installed app's are never copied there) and leaves the
usual development data alone:

```bash
RIDESTACK_DATA_DIR=/path/to/folder npm run dev
```

The whole loop (the Ridestack emulator filled with test messages, the app
launched on its own folder and driven over CDP, everything stopped afterwards)
is the `run-ridestack` skill, for Claude Code and Antigravity alike:
[.agents/skills/run-ridestack](../../.agents/skills/run-ridestack/SKILL.md).
Runs in different worktrees go side by side, each with its own ports, data and
emulator: a dev build sends a pasted `UseDevelopmentEmulator=true` string's
management calls to `RIDESTACK_EMULATOR_ADMIN_PORT` (5300 otherwise).
