<p align="center">
  <img src="resources/ridestack.png" alt="" width="112" />
</p>

<h1 align="center">Ridestack</h1>

<p align="center">
  <strong>One desktop app for your message brokers, storage accounts, databases and GraphQL APIs.</strong><br />
  Browse, search, send, resend and fix messages without writing a line of code, with guard rails for production.
</p>

<p align="center">
  <a href="https://apps.microsoft.com/detail/9NP026NQZQ2M">Get it from the Microsoft Store</a> ·
  <a href="https://ridestack.dev">ridestack.dev</a> ·
  <a href="docs/FEATURES.md">All features</a> ·
  <a href="docs/DEVELOPMENT.md">Build from source</a>
</p>

---

Ridestack is a free and open-source app for Windows that gives every broker the same screens: a sidebar of queues and topics with their counts, a message list you can filter and search, a message panel with the body, properties and headers, and the commands to act on them. No account is needed, and your connections never leave your computer.

## What it works with

| | |
| --- | --- |
| **Azure Service Bus** | Queues, topics, subscriptions and rules; peek, live tail, dead letters, resubmit, scheduled messages, export and import of a namespace. Connection string or **Microsoft Entra ID** (your Azure roles decide what you can do). |
| **Azure Storage** | Queue Storage, blobs (preview of JSON, images and PDF, edit, versions) and tables (query builder, typed values). |
| **RabbitMQ** | Classic, quorum and stream queues, exchanges and bindings, traffic rates, the virtual host's definitions. |
| **ActiveMQ Classic and Apache Artemis** | Queues, topics and addresses over AMQP 1.0, administered through Jolokia. |
| **SQL Server and PostgreSQL** *(Beta)* | Object tree, data grid with safe edits, query console with charts and statistics, schema model and migrations, activity and health, query optimizer, and the message tables of NServiceBus, MassTransit and pgmq. |
| **GraphQL APIs** *(Beta)* | Schema explorer, a visual query builder beside the text, subscriptions, uploads, cost and rules for mutations. |

## Highlights

- **Safe on production.** Tag connections with environments (PROD, DEV or your own). Each environment says what may change: read only, messages, or everything. It can also ask you to type the entity's name before a purge or a delete. A tab on PROD wears its colour, so it can't be mistaken for another.
- **Fix dead letters in a few clicks.** Resend or resubmit one message or hundreds, editing JSON fields, properties and headers on the way. Every bulk action ends with a receipt that shows the counts before and after.
- **A local Service Bus, without Docker.** Ridestack runs Azure Service Bus namespaces on your PC with its own [emulator](https://github.com/a2dev-fr/ridestack-emulator) (Rust, about 6 MB). Start one empty, or copy a namespace's structure and messages from a saved connection (never from PROD). Your apps connect to it with the official SDKs.
- **A message composer that knows the destination.** It shows the fields a session queue or a topic needs and which subscriptions will receive the message. It also keeps templates, body variables (`{{$uuid}}`, `{{$now}}`…) and scheduled sends.
- **AI assistants, on your terms.** An optional MCP server lets Claude, Cursor, Codex and other assistants read your queues and databases. Production is locked by default, and every change waits for your approval in Ridestack.
- **Private by design.** Connection strings and passwords are encrypted with Windows' keystore. Usage statistics are off until you say yes. No message, name or address is ever sent anywhere: see [what Ridestack sends](docs/PRIVACY.md).

The full tour, screen by screen, is in [docs/FEATURES.md](docs/FEATURES.md).

## Install

Ridestack is on the [Microsoft Store](https://apps.microsoft.com/detail/9NP026NQZQ2M), free, for Windows 10 and 11 (x64). The Store keeps it up to date.

## Build from source

You need [Node.js](https://nodejs.org) 22.17 or later and, for the AI assistants relay and the emulator, [Rust](https://rustup.rs).

```bash
git clone --recurse-submodules https://github.com/a2dev-fr/ridestack.git ridestack
cd ridestack
npm ci
npm run emulator   # optional: local Service Bus brokers
npm run relay      # optional: AI assistants
npm run dev
```

`npm test`, `npm run typecheck` and `npm run lint` check the code. Test brokers and databases (the Service Bus emulator, RabbitMQ, ActiveMQ, Artemis, Azurite, SQL Server, PostgreSQL) run with Docker Compose from [dev/brokers](dev/brokers/README.md). Packaging, installers and the architecture are explained in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) and [docs/BUILD_WINDOWS.md](docs/BUILD_WINDOWS.md).

## Repository layout

| Folder | What it holds |
| --- | --- |
| `src/main` | Electron's main process: one provider per broker, the SQL, storage and GraphQL services, saved connections, the MCP server. |
| `src/preload` | The typed bridge between the window and the main process. |
| `src/renderer` | The window: React 19 and Fluent UI 9. |
| `src/shared` | Types and pure logic shared by both sides, most of it covered by `tests/`. |
| `emulator/` | The Azure Service Bus emulator (Rust, a git submodule). |
| `relay/` | `ridestack-mcp`, the small program AI assistants start (Rust). |
| `winauth/` | Windows Authentication for SQL Server (Rust, Windows only). |
| `supabase/` | The backend of feedback, ratings and required updates ([docs/BACKEND.md](docs/BACKEND.md)). |
| `dev/` | Docker Compose test brokers and databases, and a GraphQL test API. |

## Contributing

Bug reports and ideas are welcome in [issues](https://github.com/a2dev-fr/ridestack/issues), and also from the app (**Feedback & roadmap** on the start page). Pull requests are welcome too: read [CONTRIBUTING.md](CONTRIBUTING.md) first. Every commit is signed off under the [Developer Certificate of Origin](https://developercertificate.org) (`git commit -s`).

To report a security vulnerability, don't open an issue: follow [SECURITY.md](SECURITY.md).

## License

Copyright © 2026 A2DEV.

Ridestack is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed in the hope that it will be useful, but **without any warranty**; without even the implied warranty of merchantability or fitness for a particular purpose. See [LICENSE](LICENSE) for the full text. The app shows it in **Settings › About › License**.

- The [emulator](https://github.com/a2dev-fr/ridestack-emulator) is available under MIT or Apache-2.0, at your option.
- The `legacy/` folder holds the original Service Bus Explorer, under the MIT License.
- Third-party components keep their own licenses; they ship with the app and are listed in **Settings › About › Open-source licenses**.

Ridestack and its logo are trademarks of A2DEV: the license covers the code, not the name. A modified version you distribute must use another name and logo. Azure, Microsoft Entra, SQL Server and Microsoft Store are trademarks of Microsoft; RabbitMQ of Broadcom; ActiveMQ and Artemis of the Apache Software Foundation. Ridestack is not affiliated with or endorsed by them.
