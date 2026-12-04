# Ridestack 1.2.0 — Microsoft Store listing

| | |
|---|---|
| Product ID | `9NP026NQZQ2M` |
| Package identity | `A2DEV.Busrider` (can't change), version `1.2.0.0`, x64, unsigned (the Store signs it) |
| Package | `out/make/msix/x64/Ridestack-win32-x64-1.2.0.msix` (`npm run make:store`), kept as `out/store/1.2.0/` |
| Pricing | Free (unchanged: never change it) |
| Privacy policy | `https://ridestack.dev/legal/privacy` (**new**: was `https://busrider.app/legal/privacy`, which redirects there; the site must be live on ridestack.dev first) |
| Website | `https://ridestack.dev` (**new**: was `https://busrider.app`) |
| Support contact | `support@ridestack.dev` (**new**: was `support@busrider.app`) |

**The product is renamed.** It was published as **Busrider** (the Store's `PrimaryName` on 2026-11-26). **Ridestack** was
reserved for it on 2026-11-30 (Partner Center › Product management › Manage app names). Then, in
the draft, once the 1.2.0 package is uploaded, Store listings › English (and French, if kept) › **Product name**:
Ridestack. Keep the name Busrider reserved: deleted, anyone could take it. The package already says Ridestack
(`packageDisplayName`, `appDisplayName`); its identity `A2DEV.Busrider` stays, so 1.1 users get 1.2 as an update.

New in this build: the SQL Server and PostgreSQL explorer and GraphQL APIs (features `sql` and `graphql`,
both Beta, free). The assistant on standby, accounts and Team stay out.

The website moves to **ridestack.dev** with this version (busrider.app redirects there, so links in 1.0 and 1.1 keep working):
change the privacy policy URL, the website and the support contact in Partner Center (the product's Properties and
the listing), and the Entra app registration's home page, privacy and terms URLs (`docs/ENTRA_ID.md` § 3).

The texts below replace the 1.1 ones (en-us). Ridestack's words apply: never "poison" (Azure Functions' failure
queue, dead letters), never "no telemetry" (usage statistics are opt-in), no plan, account or Pro promised.
Each text was checked against the limit next to its heading.

---

## Description (10,000 characters at most)

```
Ridestack (formerly Busrider) is a free desktop app for Azure Service Bus, Azure Queue Storage and Azure Storage accounts, RabbitMQ, ActiveMQ Classic and Apache Artemis, SQL Server and PostgreSQL databases, and GraphQL APIs. Sign in with Microsoft Entra ID, or use a connection string: no Ridestack account is needed. With no broker at hand, Ridestack runs Service Bus namespaces on your PC.

Sign in with Microsoft Entra ID
• Sign in with your work account in your browser: Ridestack lists your directories, subscriptions, Service Bus namespaces, storage accounts and Azure SQL and PostgreSQL servers, with what your Azure roles let you do on each.
• Open one, or save several at once, without copying any key. Guest directories and multi-factor authentication work.
• What your roles don't allow is greyed, with the role to ask for.
• Or paste a connection string, a SAS URL, a namespace's address or its Azure portal page.

Azure Service Bus
• Queues, topics and subscriptions with their active, dead-letter, transfer dead-letter and scheduled counts, even with thousands of entities. A namespace overview: totals, the entities that need attention, the busiest ones.
• Peek messages: nothing is received and delivery counts don't change. Search ids, labels, bodies and properties, filter by enqueued date, follow new messages live, and see when messages arrived.
• Message details: JSON bodies formatted with their numbers exactly as sent, application properties with their types, system fields, the dead-letter reason.
• Write a message with what its destination asks for in view. On a topic, see which subscriptions will take it as you type. Start from a recent send, a template, the next message or a file; send several or schedule one.
• Resend a message, or resubmit a dead letter, in an editor that checks the JSON and shows what changed. Resend or resubmit many at once, setting or removing JSON fields and properties on the way.
• Move, delete, export messages; purge an entity or its dead letters, entirely or for a date range. Each purge or bulk action ends with the count before and after, read again from Service Bus.
• Create queues, topics with their subscriptions and filters, and rules, in plain words; edit, duplicate and delete them. Export a namespace's configuration and import it into another.

SQL Server and PostgreSQL (Beta)
• SQL Server, Azure SQL, PostgreSQL and Azure Database for PostgreSQL. Sign in with a SQL login, Windows Authentication, or Microsoft Entra ID (MFA, Integrated, a service principal, a managed identity). Paste an ADO.NET, JDBC or Npgsql connection string.
• Browse schemas, tables, views and routines. Tables open at once, however large: rows are read page by page by key. Filter, sort, export as CSV or JSON.
• A query console with completion from your catalog and joins from foreign keys. Results as a grid, a chart or column statistics.
• Give the codes in integer columns their meaning: type the labels, read them from another table, or let your AI assistant find the enum. The label shows beside the value, never in its place.
• Change rows through a ticket you review first: Ridestack checks no one changed a row since you read it, can try the change first and undo it after.
• Rules per environment for database changes: what is never allowed on PROD, what asks for a reason, a dry run or a second look, a change window. Each change is journaled with a copy of the rows it changed, kept 30 days.
• The Model: your schema as cards, changes turned into a migration script (plain SQL, Flyway, Liquibase), DEV compared with PROD.
• Activity and health: who blocks whom, long transactions, waits, and what ending a session would undo.
• Optimize: Ridestack reads the query's plan and points at missing indexes, conversions, scans and old statistics.
• A metro map of your tables joined by foreign keys, and the JOIN between any two of them.
• NServiceBus, MassTransit and pgmq message tables shown as queues: peek, resubmit, move.

GraphQL APIs (Beta)
• Paste a request copied from your browser (cURL, fetch, PowerShell) or an API's address: Ridestack finds how it signs in (Bearer token, Basic, Entra ID, OAuth 2.0) and reads its schema. Tokens are checked before they are sent and never shown in full.
• Build a query by ticking fields, or write it with completion and the schema's docs. Arguments as forms.
• Results as a table, a tree or text; load every page of a list; export as CSV or JSON.
• Mutations follow your environment's rules: on PROD, deletions never run and other changes ask for a reason. Rehearse a change on DEV first. Each change is journaled.
• Subscriptions live over WebSocket or server-sent events, @defer and @stream, file uploads, persisted queries.
• See what changed in the schema since the last reading, or between DEV and PROD, and which saved operations it breaks.

Azure Queue Storage (Beta)
• The queues of a storage account or of Azurite, with a connection string, a SAS URL or Entra ID.
• The first 32 visible messages are read without taking them; Ridestack reads the rest on demand, after asking, and gives them back at once.
• Base64 bodies, as Azure Functions writes them, are shown decoded, and copies go out in their original encoding.
• Azure Functions' failure queue is shown as the queue's dead letters: resubmit them or purge them.

Azure Storage accounts (Beta)
• A storage account's blobs, tables and queues in one tab, signed in with Entra ID, a connection string, a SAS URL, or Azurite.
• Browse containers and folders; upload by dragging files in, download and delete blobs.
• Search blobs by name or path pattern, and inside their text, plainly or with a regular expression.
• Preview JSON blobs and PDFs, edit text blobs: a save never overwrites someone else's change. Compare and restore versions, edit metadata.
• Query tables with a sentence builder or OData, and edit entities with their types.

RabbitMQ, ActiveMQ Classic and Apache Artemis (Beta)
• RabbitMQ 4: queues, exchanges and bindings. Streams are read from the start, the end, a time or an offset without taking messages. Reading a classic or quorum queue takes its messages for a moment and gives them back, so Ridestack asks first.
• ActiveMQ Classic and Apache Artemis over AMQP 1.0: queues, topics and addresses browsed without taking messages; with Jolokia, counts, dead letters and administration.
• As with Service Bus: follow new messages live, write messages, resubmit dead letters with edits, move, delete and purge.

Local Service Bus brokers
• Run Azure Service Bus namespaces on your PC with Ridestack's own emulator: no Docker, no Azure subscription.
• Start one empty, copied from a saved connection (never from PROD), or from a definition file. Your applications connect to it with an ordinary connection string.

Work with your AI assistant
• Let Claude, Codex, Cursor, Antigravity and other MCP clients read your queues, messages, tables and GraphQL APIs through Ridestack.
• Decide what assistants may do, for each environment or connection: nothing, read, or read and change. Where changes are allowed, an assistant asks and you decide, seeing what will be done.
• PROD stays locked. On a locked database an assistant only gets totals of groups large enough not to single anyone out.
• Assistants never get your keys or passwords. Every request is kept 30 days on your computer, without message content.

Work safely, quickly
• Several connections at once, one per tab, stacked by environment, along the top or down the side.
• Search or paste (Ctrl K): go to any queue, table or tab, run a command, open a setting, or paste a connection string.
• Right-click a value to copy it, or to copy it as UPPERCASE, camelCase, snake_case, a quoted string and more.
• Environments (PROD, DEV and your own) tag each connection and say what Ridestack may change. PROD asks you to type a name before a purge or a delete.
• Connection strings, passwords, tokens and the messages you sent are encrypted with your Windows account. Ridestack talks to your brokers, databases, APIs and Azure directly from your PC.
• Ridestack asks before sending any anonymous usage statistics.
• Dark, light or the Windows theme, any accent colour, a theme per environment.

Features marked Soon in the app are not in this version.
```

## Short description

```
A free desktop app for Azure Service Bus and Storage, RabbitMQ, ActiveMQ and Artemis, SQL Server and PostgreSQL, and GraphQL APIs: sign in with Entra ID, read without taking or changing, change only what your environment allows, and let your AI assistant help.
```

## What's new in this version (1,500 characters at most)

```
• Busrider is now Ridestack. Your connections, settings and local brokers come along. An AI assistant set up with Busrider needs adding again (Settings › AI assistants).
• SQL Server and PostgreSQL (Beta): browse and query databases, change rows through a reviewed ticket, rules for PROD, labels for integer codes, the Model and migrations, activity and health, Optimize.
• GraphQL APIs (Beta): paste a request from your browser, build queries by ticking fields, mutations under your environment's rules, live subscriptions.
• A new window: Search or paste (Ctrl K) finds queues, tables, tabs, commands and settings; tabs stacked by environment, along the top or down the side; Ctrl Tab, Ctrl W and Ctrl Shift T as in a browser.
• Right-click a value: Copy, or Copy as UPPERCASE, camelCase, snake_case…
```

## Features (20 at most, 200 characters each, one per field)

```
Sign in with Microsoft Entra ID and pick namespaces, storage accounts and SQL servers, with no key to copy
Azure Service Bus, Queue Storage, Storage accounts, RabbitMQ, ActiveMQ, Artemis, SQL Server, PostgreSQL and GraphQL in one app
Peek messages without receiving them: delivery counts don't change
Search ids, labels, bodies and properties, filter by date, and follow new messages live
Write a message and see which subscriptions of a topic will take it; send several or schedule one
Resend or resubmit many messages at once, editing JSON fields and properties
Purge all messages or a date range, with the count before and after read again from the broker
Create queues, topics with their subscriptions and filters, and rules, in plain words
Storage accounts: browse, search inside and edit blobs, restore versions, query and edit tables
SQL Server and PostgreSQL: tables of any size, a query console with completion, charts and column statistics
Change database rows through a ticket you review, checked against changes made since you read them
Rules for database and GraphQL changes on PROD: never, ask for a reason, dry run, change window
Database activity and health, query plans explained by Optimize, and migrations from your schema
GraphQL: paste a request from your browser, build queries by ticking fields, follow subscriptions live
Run Azure Service Bus namespaces on your PC, empty or copied from a saved connection, with no Docker
Let Claude, Codex, Cursor and other MCP assistants read your queues, messages, tables and APIs
Approve each change an AI assistant asks for; PROD stays locked for assistants
Search or paste with Ctrl K: go to any queue, table or tab, or run a command
Tabs stacked by environment, along the top or down the side, with browser shortcuts
Keys, passwords and tokens encrypted with your Windows account; dark and light themes
```

## Search terms (7 at most, 30 characters each, 21 words in all)

```
azure service bus
rabbitmq
sql server
postgresql
graphql
blob storage
dead letter queue
```

(1.1 had `azure queue storage`, `activemq` and `amqp` in place of `sql server`, `postgresql` and `graphql`.)

## Screenshots (1920 × 1080, in this order) and captions (200 characters at most)

Taken on 1.2.0 (1d22802) on 2026-11-27, in `out/store/1.2.0/screenshots/` (outside the repository), with the test
brokers of `dev/brokers` and sample data; uploaded in place of the 1.1 tiles (see the publish-store skill).

| File | Caption |
| --- | --- |
| 01-start-page.png | Every connection on one start page, tagged by environment: Service Bus, storage, brokers, databases and APIs |
| 02-entra-picker.png | Sign in with Microsoft Entra ID: pick namespaces, storage accounts and SQL servers, each showing what your Azure roles allow |
| 03-sql-data.png | SQL Server and PostgreSQL: tables of any size, a query console with completion, results as a chart |
| 04-sql-ticket.png | Change rows through a ticket you review first; on PROD, the environment's rules decide what may run |
| 05-graphql.png | GraphQL: build a query by ticking fields and read the answer as a table or a tree |
| 06-service-bus-messages.png | Peek and read Service Bus messages without taking them |
| 07-new-message.png | Write a message to a topic and see which subscriptions' rules will take it |
| 08-storage-explorer.png | Azure Storage accounts: search blobs by name, path and content, preview and edit them safely |
| 09-ai-approval.png | An AI assistant asks to resubmit two dead letters with two fields corrected: you see the changes, then allow or deny it |
| 10-search-or-paste.png | Search or paste with Ctrl K: go to a queue or a table, run a command, or open a setting |

## French (fr-fr) release notes

The fr-fr listing, if kept, takes the English texts above (the Store shows them) and these release notes:

```
• Busrider s'appelle maintenant Ridestack. Vos connexions, réglages et brokers locaux suivent. Un assistant IA configuré avec Busrider est à ajouter de nouveau (Réglages › Assistants IA).
• SQL Server et PostgreSQL (bêta) : parcourir et interroger des bases, modifier des lignes par un ticket relu, des règles pour la PROD, des libellés pour les codes entiers, le modèle et les migrations, l'activité et la santé, Optimiser.
• API GraphQL (bêta) : collez une requête de votre navigateur, construisez des requêtes en cochant des champs, des mutations soumises aux règles de l'environnement, des abonnements en direct.
• Une nouvelle fenêtre : Rechercher ou coller (Ctrl K) trouve files, tables, onglets, commandes et réglages ; onglets groupés par environnement, en haut ou sur le côté ; Ctrl Tab, Ctrl W et Ctrl Maj T comme dans un navigateur.
• Clic droit sur une valeur : Copier, ou Copier en MAJUSCULES, camelCase, snake_case…
```

## Certification notes (replace the 1.1 paragraph "New in 1.1.0" with this one)

```
New in 1.2.0: the app is renamed Ridestack (formerly Busrider); at its first start it moves its former data folder to its new name. The package ships two programs of its own besides Ridestack.exe: busrider-emulator.exe (app\resources\emulator), an Azure Service Bus emulator that runs only when the user starts a "local broker", on 127.0.0.1; and ridestack-winauth.exe (app\resources), started only when the user connects to SQL Server with Windows Authentication (SSPI) or Microsoft Entra Integrated (Web Account Manager), which gives Ridestack the sign-in token and exits. The AI assistants relay's app execution alias is now ridestack-mcp.exe. Ridestack connects to the databases and GraphQL APIs the user adds, directly from the PC. Sign-ins with Microsoft Entra ID or OAuth 2.0 open the system browser and receive the answer on a loopback address (127.0.0.1, a free port, closed after the sign-in or 5 minutes). Testers can try Ridestack with no account: on the start page, New local broker › Create, then open it; or GraphQL API, then paste the address of any public GraphQL API.
```

## Unchanged

Pricing, category, additional system requirements, copyright, licence terms, logos (check they are the new
logo: `npm run store:images` writes `out/store/Ridestack-300x300.png`), the rest of the certification notes and the runFullTrust
justification stay as in the 1.1 submission. The **title**, the privacy policy URL, the website and the support contact
change, as above.
