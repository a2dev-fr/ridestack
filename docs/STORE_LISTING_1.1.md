# Ridestack 1.1.0 — Microsoft Store listing

| | |
|---|---|
| Product ID | `9NP026NQZQ2M` |
| Package identity | `A2DEV.Busrider`, version `1.1.0.0`, x64, unsigned (the Store signs it) |
| Package | `out/make/msix/x64/Ridestack-win32-x64-1.1.0.msix` (`npm run make:store`), kept as `out/store/1.1.0/` |
| Pricing | Free (unchanged: never change it) |
| Privacy policy | `https://busrider.app/legal/privacy` (unchanged) |
| Website | `https://busrider.app` (unchanged) |
| Support contact | `support@busrider.app` (unchanged) |

The texts below replace the 1.0.2 ones (en-us). Ridestack's words apply: never "poison" (Azure Functions' failure
queue, dead letters), never "no telemetry" (usage statistics are opt-in), no plan, account or Pro promised.
The title stays **Ridestack** (the reserved name). Each text was checked against the limit next to its heading.

---

## Description (10,000 characters at most)

```
Ridestack is a free desktop app for Azure Service Bus, Azure Queue Storage and Azure Storage accounts, and for RabbitMQ, ActiveMQ Classic and Apache Artemis. Sign in with Microsoft Entra ID, or use a connection string: no Ridestack account is needed. With no broker at hand, Ridestack runs Service Bus namespaces on your PC.

Sign in with Microsoft Entra ID
• Sign in with your work account in your browser: Ridestack lists your directories, subscriptions, Service Bus namespaces and storage accounts, with what your Azure roles let you do on each: read, send, manage.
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

Azure Queue Storage (Beta)
• The queues of a storage account or of Azurite, with a connection string, a SAS URL or Entra ID.
• The first 32 visible messages are read without taking them; Ridestack reads the rest on demand, after asking, and gives them back at once.
• Base64 bodies, as Azure Functions writes them, are shown decoded, and copies go out in their original encoding.
• Azure Functions' failure queue is shown as the queue's dead letters: resubmit them or purge them.
• Send, schedule, resend, move and delete messages; create and delete queues.

Azure Storage accounts (Beta)
• A storage account's blobs, tables and queues in one tab, signed in with Entra ID, a connection string, a SAS URL, or Azurite.
• Browse containers and folders; upload by dragging files in, download and delete blobs.
• Search blobs by name or path pattern, and inside their text, plainly or with a regular expression.
• Preview JSON blobs and PDFs, edit text blobs: a save never overwrites someone else's change, and can keep the version it replaces. Compare and restore versions, edit metadata.
• Query tables with a sentence builder or OData, and edit entities with their types.

RabbitMQ, ActiveMQ Classic and Apache Artemis (Beta)
• RabbitMQ 4: queues, exchanges and bindings. Streams are read from the start, the end, a time or an offset without taking messages. Reading a classic or quorum queue takes its messages for a moment and gives them back, so Ridestack asks first.
• Export a RabbitMQ virtual host's definitions and import them into another.
• ActiveMQ Classic and Apache Artemis over AMQP 1.0: queues, topics and addresses browsed without taking messages; with Jolokia, counts, dead letters and administration. Edit Artemis queues and addresses.
• As with Service Bus: follow new messages live, write messages, resubmit dead letters with edits, move, delete and purge.

Local Service Bus brokers
• Run Azure Service Bus namespaces on your PC with Ridestack's own emulator: no Docker, no Azure subscription.
• Start one empty, copied from a saved connection's queues, topics, subscriptions and rules (and up to 100 messages per queue if you want, never from PROD), or from a definition file.
• Your applications connect to it with an ordinary connection string. Its messages are kept between starts.
• Start, stop or keep it running from Ridestack or the Windows notification area, and read its log.

Work with your AI assistant
• Let Claude, Codex, Antigravity and other MCP clients read your queues and messages through Ridestack, on every broker. Add to Claude Desktop sets it up in one click.
• Decide what assistants may do, for each environment or connection: nothing, read, or read and change.
• Where changes are allowed, an assistant asks and you decide: Ridestack shows what will be sent, resubmitted, moved, deleted, purged or created, built from what Ridestack read itself.
• PROD stays locked. When an assistant asks, unlock a connection read-only for 15 minutes, an hour or until Ridestack closes, with or without message content.
• Assistants never get your keys. Every request is kept 30 days on your computer, without message content. Pause, or stop all AI access in one click.

Work safely
• Several connections at once, one per tab.
• Environments (PROD, DEV and your own) tag each connection and say what Ridestack may change: read only, messages, or messages and entities. PROD asks you to type the entity's name before a purge or a delete.
• Connection strings, passwords, Entra ID tokens, the messages you sent and your templates are encrypted with your Windows account. Ridestack talks to your brokers and to Azure directly from your PC.
• Ridestack asks before sending any anonymous usage statistics.

Make it yours
• Dark, light or the Windows theme, any accent colour, compact rows.
• Choose the columns, where messages open and what the window shows.

Features marked Soon in the app are not in this version.
```

## Short description

```
A free desktop app for Azure Service Bus, Queue Storage and Storage accounts, RabbitMQ, ActiveMQ and Artemis: sign in with Entra ID, peek and search messages without taking them, send and resubmit, run Service Bus on your PC, and let your AI assistant help, with every change approved by you.
```

## What's new in this version (1,500 characters at most)

```
• Sign in with Microsoft Entra ID: pick your Service Bus namespaces and storage accounts from your directories, with no key to copy. What your Azure roles don't allow is greyed.
• Azure Queue Storage (Beta): the first 32 messages read without taking them, the rest on demand; Base64 bodies decoded; Azure Functions' failure queue as dead letters.
• Azure Storage accounts (Beta): blobs, tables and queues in one tab; search inside blobs, edit them safely, compare and restore versions, query tables.
• RabbitMQ 4, ActiveMQ Classic and Apache Artemis (Beta): browse, send, resubmit, move and purge, as with Service Bus.
• Local Service Bus brokers: run namespaces on your PC, empty or copied from a saved connection, with no Docker and no Azure subscription.
```

## Features (20 at most, 200 characters each, one per field)

```
Sign in with Microsoft Entra ID and pick your Service Bus namespaces and storage accounts, with no key to copy
What your Azure roles don't allow is greyed, with the role to ask for
Azure Service Bus, Azure Queue Storage, RabbitMQ, ActiveMQ Classic and Apache Artemis in one app, one connection per tab
Peek messages without receiving them: delivery counts don't change
Search ids, labels, bodies and properties, filter by date, and follow new messages live
JSON bodies formatted, with their numbers kept exactly as sent
Write a message and see which subscriptions of a topic will take it; send several or schedule one
Resend or resubmit many messages at once, editing JSON fields and properties
Purge all messages or a date range, with the count before and after read again from the broker
Create queues, topics with their subscriptions and filters, and rules, in plain words
Queue Storage: the first 32 messages without taking them, Base64 bodies decoded, Azure Functions' failure queue as dead letters
Storage accounts: browse, search inside and edit blobs, restore versions, query and edit tables
RabbitMQ streams read from any offset or time, and virtual host definitions exported and imported
ActiveMQ and Artemis over AMQP 1.0, with counts, dead letters and administration through Jolokia
Run Azure Service Bus namespaces on your PC, empty or copied from a saved connection, with no Docker
Export a namespace configuration and import it into another namespace
Let Claude, Codex and other MCP assistants read your queues and messages
Approve each change an AI assistant asks for; PROD stays locked for assistants
Environments with read-only and confirmation rules for production
Keys and sign-ins encrypted with your Windows account; dark and light themes
```

## Search terms (7 at most, 30 characters each, 21 words in all)

```
azure service bus
azure queue storage
blob storage
rabbitmq
activemq
dead letter queue
amqp
```

(1.0.2 had `azure service bus` twice and spaces before the others.)

## Screenshots (1920 × 1080, in this order) and captions (200 characters at most)

Taken on 1.1.0, in `out/store/1.1.0/screenshots/`. Partner Center takes 10 at most: the ten 1.0.2 ones are
removed (Store listings › English › Screenshots) and these uploaded by hand (the CLI sends no images).

| File | Caption |
| --- | --- |
| 01-start-page.png | Connections of every broker on one start page, tagged by environment, with your Azure namespaces and a local broker running on this PC |
| 02-entra-picker.png | Sign in with Microsoft Entra ID: pick namespaces and storage accounts, each showing what your Azure roles allow, and save them with no key |
| 03-storage-explorer.png | Azure Storage accounts: search blobs by name, path and content, then preview them, PDF invoices included, or edit JSON safely |
| 04-local-broker.png | A Service Bus namespace Ridestack runs on this PC, copied from a saved connection: no Docker, no Azure |
| 05-queue-storage.png | Azure Queue Storage: read messages without taking them, with Base64 bodies decoded as Azure Functions writes them |
| 06-rabbitmq.png | RabbitMQ queues, exchanges and streams: a stream's messages read in place, nothing taken |
| 07-service-bus-messages.png | Peek and read Service Bus messages without taking them |
| 08-new-message.png | Write a message to a topic and see which subscriptions' rules will take it |
| 09-ai-approval.png | An AI assistant asks to resubmit two dead letters with a corrected field: you see the changes, then allow or deny it |
| 10-light-theme.png | Apache Artemis queues and messages, in the light or the dark theme |

## French (fr-fr) release notes

The fr-fr listing, if kept, takes the English texts above (the Store shows them) and these release notes:

```
• Connexion avec Microsoft Entra ID : choisissez vos namespaces Service Bus et vos comptes de stockage dans vos annuaires, sans clé à copier. Ce que vos rôles Azure ne permettent pas est grisé.
• Azure Queue Storage (bêta) : les 32 premiers messages lus sans les prendre, le reste à la demande ; corps Base64 décodés ; la file d'échec d'Azure Functions comme lettres mortes.
• Comptes de stockage Azure (bêta) : blobs, tables et files dans un onglet ; recherche dans les blobs, modification sûre, comparaison et restauration de versions, requêtes sur les tables.
• RabbitMQ 4, ActiveMQ Classic et Apache Artemis (bêta) : parcourir, envoyer, resoumettre, déplacer et purger, comme avec Service Bus.
• Brokers Service Bus locaux : des namespaces sur votre PC, vides ou copiés d'une connexion enregistrée, sans Docker ni abonnement Azure.
```

## Certification notes (add this paragraph to the 1.0.2 notes)

```
New in 1.1.0: the package ships busrider-emulator.exe (app\resources\emulator), Ridestack's own Azure Service Bus emulator. It runs only when the user creates or starts a "local broker", as a separate process of the same user, listening on 127.0.0.1 (or on every interface if the user chooses so for that broker), with its data in Ridestack's data folder. Testers can try Ridestack with no Azure account: on the start page, New local broker › Create, then open it. Sign in with Microsoft Entra ID opens the system browser on Microsoft's sign-in page and receives the answer on a loopback address (http://localhost, a free port, closed after the sign-in or 5 minutes); tokens are kept in Ridestack's data folder, encrypted with the user's Windows account.
```

## Unchanged

Title, pricing, category, additional system requirements, copyright, licence terms, logos, privacy policy URL,
website, support contact, the rest of the certification notes and the runFullTrust justification stay as in the
1.0.2 submission.
