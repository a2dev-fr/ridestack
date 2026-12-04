# Ridestack features

Everything Ridestack does, screen by screen. The [README](../README.md) has the short version.

## Brokers

The same screens work with every broker; what a broker can't do is left out of them.

| | Azure Service Bus | Azure Queue Storage | RabbitMQ 4 | ActiveMQ Classic | Apache Artemis |
| --- | --- | --- | --- | --- | --- |
| **Connect with** | a connection string | a storage account's connection string or a SAS URL of its queues; Microsoft Entra ID; Azurite | management URL, AMQP URL, user and password | AMQP 1.0 URL, user and password; Jolokia URL (optional) | same as ActiveMQ Classic |
| **Sidebar** | queues, topics and subscriptions | the account's queues, with their counts | queues (classic, quorum, stream), exchanges and the queues they route to | queues and topics | queues, addresses and their queues |
| **Reading messages** | peek, nothing changes | the first 32 visible, nothing changes; the rest (up to 1,000) by receiving them and giving them back, after asking; Base64 bodies decoded | streams by offset; other queues by taking the first ones (up to 1,000) and handing them all back, after asking | browse, nothing changes | browse, nothing changes |
| **Dead letters** | the dead-letter sub-queue | the queue Azure Functions moves a queue's failed messages to, named after it | the queue bound to the dead-letter exchange | `ActiveMQ.DLQ.Queue.<name>`, or this queue's share of `ActiveMQ.DLQ` | this queue's share of the dead-letter address |
| **Delete, dead-letter, resubmit, move** | yes | delete, resubmit, move (the messages ahead are received and given back) | yes (not on streams) | messages with an id | messages with an id |
| **Copies changed on resubmit or move** | yes | yes, each in its original's encoding | yes | yes | yes |
| **Scheduled send** | yes, cancelled from its receipt | yes (visible later, up to 7 days), cancelled from its receipt | no | where the broker's scheduler is on; cancelled in the console | yes, cancelled from its receipt (with Jolokia) |
| **Purge** | all, or a date range | all | all (ready messages) | all, or a range of sender dates | all, or a range of sender dates |
| **Live tail, timeline** | yes | no | streams only | live (read again every few seconds), timeline (sender dates) | live, timeline (sender dates) |
| **Administration** | queues, topics, subscriptions, rules; duplicate; export and import | create and delete queues | queues, exchanges, bindings; duplicate; export and import of the virtual host's definitions | queues and topics (with Jolokia) | queues and addresses, edit and duplicate (with Jolokia) |

- **RabbitMQ** has no way to look at a classic or quorum queue without taking its messages: meanwhile consumers don't get them, and they come back marked redelivered. Ridestack asks before the first read, and reads quorum queues only from RabbitMQ 4.3 (earlier versions count each read against the delivery limit).
- **Azure Queue Storage** shows only the first 32 visible messages without taking them. Past them, a message must be received: it is hidden from its consumers for a moment and counts one more read (its dequeue count, which Azure Functions gives up at, 5 by default). The list stops at 32 and says so; "Read the rest…" asks first, like a RabbitMQ snapshot. Messages carry no properties: a text body (shown decoded when Azure Functions stored it in Base64) and the facts Azure keeps (ID, arrival, expiry, reads). Azure Functions' failure queue of a queue shows as that queue's Dead-letter tab, and Resubmit… sends its messages back. With Microsoft Entra ID, the Storage Queue Data roles decide what is greyed.
- **ActiveMQ and Artemis** are read over AMQP 1.0, which must be enabled on the broker. Jolokia (the web console's JMX over HTTP) lists the destinations with their counts and administers them; without it, the connection names the queues to show. Messages are acted on by their id (a JMS selector), so no message ahead of them is touched.

## Connections

- Save several connections (a Service Bus connection string, or a broker's URLs and credentials) and connect in one click from the start page or the **+** menu of the top bar.
- **Several connections at once**, one per tab in the top bar: each tab keeps its own entities, selection and filters, and a live tail or a purge goes on while another tab is used. Closing a tab disconnects it. Tabs can connect to different brokers. A tab dragged along the bar takes another place (the others slide aside; it stops at either end of the row, **Esc** puts it back); **Ctrl+Shift+PageUp** / **PageDown** moves the tab shown. Tabs shrink down to their icon, environment and the first letters of their name, then the row scrolls: with the wheel, under a tab dragged to either end, and to the tab shown; a fade marks the end where tabs are hidden.
- The start page has **one box** to search the saved connections (labels and namespace names) or paste a connection string. **Ctrl+K** goes to it, **Enter** connects the first match.
- Pasting a connection string shows what it holds (namespace, shared access policy, scope; the key stays hidden) with a suggested label and environment. Save and connect, or connect once without saving. A namespace that is already saved is pointed out.
- **Microsoft Entra ID** (built, not released yet: feature `entra`): sign in to Service Bus with an Azure account and its roles, no key. Microsoft's page opens in the browser (MFA, Conditional Access and passkeys work; Ridestack never sees the password), then the start page lists the namespaces the account sees in Azure, with what its roles allow; a namespace's name or its Azure portal page can be pasted too, also for a directory where the account is a guest. Without Azure Service Bus Data Owner, Ridestack lists through Azure Resource Manager (Reader, or a data role, is enough), and the commands the roles don't allow are greyed with the role to ask for. When Microsoft asks to sign in again, Ridestack says so (Sign in again) and never opens the browser by itself. The accounts are in **Settings › Azure accounts**; how to set it up in Azure: `docs/ENTRA_ID.md`.
- **Pinned** connections are cards at the top; the others are listed by last use.
- **Environments** tag the connections. **PROD** (with a shield) and **DEV** (every local broker has it) are built in: their colour and rules change, not their names. The others are created by hand with a name and a colour, when saving a connection or in **Settings › Environments**; a DEV made by hand becomes the built-in one, and so does LOCAL, built in before DEV replaced it (its connections are tagged DEV). Once connected, the tab shows the environment's badge and the status bar takes its colour (PROD a bit more), so production is never mistaken.
- Each environment says **what Ridestack may change** on its connections, in **Settings › Environments**: **Read only** (browse, search and export), **Messages** (also send, resend, resubmit, delete and purge messages) or **Messages and entities** (also create, edit and delete queues, topics, subscriptions and rules, and import a configuration). A command the level locks stays in its place, greyed with a lock; hovering it says why, and the status bar shows **Read only** or **Entities locked** (a click opens the environment's card). Ridestack's main process refuses a locked change too.
- Each environment also has an **Ask to type the entity name** switch, on for PROD: a purge, a delete, a move to dead-letter or a resubmit on its connections then shows the environment and asks to type the entity's name before the button turns on.
- Connections without an environment (and connections used once) follow the **No environment** card, with the same two settings: everything allowed, no name to type, until changed.
- **Reopen**: connects and opens the queue or subscription last opened with that connection.
- A failed connection shows its error on the connection itself, with Retry and Edit.
- A connected tab can be closed even when it is the last one: it goes back to the start page.
- On Windows, **Ridestack's icon by the clock** has a menu to open Ridestack, start, stop or restart a local broker, copy its connection string, connect to it, create one, open the settings, and quit (**Settings › What's shown** turns it off). Windows 11 puts a new icon among the hidden ones (^) until you drag it out.

## Local brokers (Azure Service Bus emulator)

- **New local broker** (start page, **+** menu, tray icon) creates an Azure Service Bus namespace on this computer, run by the Ridestack emulator shipped with Ridestack (`emulator/`, Rust, about 6 MB): no Docker, no Azure. RabbitMQ and ActiveMQ are marked **Soon**.
- It starts **empty** (queues can be created on first use), as a **copy of a saved Service Bus connection** (its queues, topics, subscriptions and rules with their settings; the connection is only read; optionally up to 100 active messages per queue, never from a PROD connection), or from a **definition file** (what **Namespace › Export configuration** saves: keep it next to your code). It is tagged DEV and connects at once; the tab shows the steps (start, read, create, copy, connect), and the status bar the step under way ("Copying Acme — Rec, 112 of 237"). A production connection is copied by its configuration only, as the dialog says.
- **Local brokers** have their own section on the start page: state (running, stopped, starting; one kept running while Ridestack was closed says since when), address, where they came from with their last known queues and topics, **Connect** (starts a stopped one first), **Stop**, and a menu (copy the connection string, restart, settings, export the configuration, delete; the delete confirmation offers to export first). A port taken by another program is said, with the next free one offered; an emulator that stops unexpectedly shows its last log lines, Restart, the log and its data folder. Deleting one closes the tabs on it.
- Your apps connect with `Endpoint=sb://localhost:<port>;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true` (the development key is public). Ports start at 5680, clear of 5672 (RabbitMQ, Microsoft's emulator).
- The **Namespace** menu of a local broker's tab adds: copy the connection string, restart the emulator, empty all messages (with how many; queues, topics and rules kept), copy the source connection again, the emulator's log, the broker's settings, and disconnect with or without stopping it. Its overview says where it runs and since when, its data on disk (size and messages) and the connection string; the status bar has **Emulator log**.
- **Settings of a local broker**, a page like Settings (sections General, Access keys, Network, Data, Advanced, and a search): name and port; stop it when Ridestack closes or keep it running (found again at the next start); start it with Ridestack; extra keys with Send, Listen or Manage rights (random, stored encrypted, their connection strings copied from the main process) to test an app's rights before deploying; refuse wrong keys or accept any; this computer only (127.0.0.1, no firewall prompt) or Docker containers and other computers too; TLS (AMQPS, HTTPS and WSS, with a certificate made for localhost); create unknown queues; data folder, empty, copy again, export, delete.
- Messages and entities are kept on disk between runs. Each emulator is its own process (started with `--detach`), not a child of Ridestack, so one kept running holds none of Ridestack's files or sockets.
- Connection strings and passwords are **encrypted at rest** with the operating system keystore (Electron `safeStorage`: DPAPI on Windows). Entries saved by older versions are encrypted on first launch.

## Browsing

- Queues and topics stream in as they are listed; the virtualized sidebar stays smooth with thousands of entities.
- Per-entity counters: active messages, dead-letters in an attention badge, scheduled messages; zeros are hidden.
- Sidebar search by name (queues, topics, subscriptions; **Ctrl+K**) with **All**, **Pending** and **Dead-letter** tabs.
- **Favorites**: star a queue or subscription to keep it at the top of the sidebar (per namespace).
- **Overview** at the top of the sidebar, with the number of entities that have dead-letters: totals of active, dead-letter and scheduled messages, the entities that need attention (one click opens their dead-letters) and those with the most messages waiting.

## Command bar

One bar under the title bar holds every command, with an icon for each, and never wraps: as the window narrows, labels give way to icons, then commands move into **⋯ More commands**.

- Always: **New message ▾** (write, send to the entity shown, open a message file, send a batch from a file), open a file, refresh all, and **Namespace ▾** (overview, new queue or topic, export / import the configuration, disconnect).
- With an entity open: **Live**, **Load all**, **Export**, **Purge ▾**, and in ⋯ refresh, copy the name, edit, delete.
- With a message open or messages checked: **Resend**, or **Resubmit** for dead letters (one message opens the message editor, several the changes they have in common), **Save**, copy the body, **Export**, **Dead-letter**, **Delete**, clear the selection.
- Shortcuts: **Ctrl+N** new message, **Ctrl+O** open a file, **F5** refresh all, **Ctrl+K** find an entity, **Ctrl+T** new tab, **Ctrl+Shift+PageUp** / **PageDown** move the tab, **Ctrl+,** settings.

## Messages

- Each entity opens under its name, with **Messages** and **Dead-letter** tabs that show their counts.
- Lazy paging, **Load all** and **Live tail** (new messages stream in); the list's footer tells how many are loaded out of how many.
- Full-text search over ids, labels, bodies and properties.
- **Enqueued-date filter** (UTC, inclusive bounds) per entity, with quick periods (last hour, today, before today).
- Configurable columns: sequence number, id, label, enqueued time, state (scheduled / deferred), delivery count, dead-letter reason, content type, correlation id, session id, expiry. Times read "Today 14:02:11" (UTC, the full time in the tooltip); a delivery count of 5 or more stands out.
- Message details **on the right** (Body, Properties and System tabs; a JSON body formatted with line numbers, its numbers kept exactly as sent, or raw) or **at the bottom** (body and properties side by side), switched from the panel itself; the dead-letter reason shows at the top. **Esc** closes them.
- **Activity** tab: the waiting messages by the hour they were enqueued (last 24 hours) or by day (7 or 30 days), with the oldest message, the busiest hour and how many wait. On brokers that keep no arrival time, by the time the sender gave.
- **Properties** tab: the settings and figures of the entity as its broker gives them (for Service Bus: general, message handling, forwarding, counts), with **Edit** where the broker allows it.

## Message operations

- **New message** (Ctrl N): the destination at the top with what it asks for (a session ID, duplicate detection, the largest message, its default expiry), the body checked as JSON, properties and headers, and what will happen on the right; for a Service Bus topic, the subscriptions that will take the message light up as you type, with a warning when none does. **Ctrl Enter** sends and the window stays open: a receipt gives the message's ID and the queue's new count, **Send again** counts the sends, **Open** shows the message in its queue. Start from the last messages sent, your templates, a copy of the queue's next message or a file; `{{$uuid}}`, `{{$now}}`, `{{$n}}` and `{{$randomInt}}` in the body are filled in at each send; **Send several…** and, on Service Bus, **Schedule…** (cancelled from the receipt). A quick send bar under the message list sends a body with Ctrl Enter. Open a message from a JSON file; a file holding several messages is sent in batches.
- Multi-select (checkboxes, Ctrl / Shift-click) to **delete**, **move to dead-letter**, **resubmit** from dead-letter, **cancel scheduled** messages, or **export** them to JSON.
- **Purge** an entity or its dead-letter queue: all its messages, or only a period by enqueued date (quick periods, From / To), pre-filled from the list's date filter; progress and Cancel in the status bar.

Service Bus can only receive messages in order, so acting on specific messages or on a date range locks the messages ahead of them for a moment and releases them, which adds 1 to their delivery count. Confirmation dialogs say so. A resubmitted message keeps its id, except on entities with duplicate detection, where it gets a new one (the original is kept in `OriginalMessageId`) so the copy is never dropped.

## Entities and rules

- Create, edit (status, lock duration, TTL, delivery count, forwarding…) and delete queues, topics and subscriptions from the sidebar.
- **Rules** tab for subscriptions: add, edit and delete SQL or correlation filters, with an optional SQL action.
- Export a namespace configuration (entities, settings, rules) to JSON and import it into another namespace; existing entities are left untouched.

## Interface

- **Settings** in the Windows 11 style, shown in place of the tabs (**Ctrl+,**): sections on the left, one card per setting, every change saved at once, and **Find a setting** to jump to any of them.
- **Settings › Theme & colors**, with a live preview of both modes:
  - dark, light, or **the same as Windows**;
  - six ready-made themes (Ridestack, Azure, Forest, Grape, Ember, Graphite);
  - any **accent colour**, or the Windows one: Ridestack derives the whole Fluent palette from it and keeps white text readable (4.5:1);
  - the colours of dead-letters and of search matches, and of JSON message bodies;
  - a Mica-like background tint, high contrast, compact rows;
  - export or import a theme file to share it.
- **Settings › What's shown**: where messages open (right or bottom), the **Complete** and **Classic (1.1)** presets, and a small map of the window: click a part (command bar, entity list, tabs, toolbar, columns, message panel) to choose what it shows.
- **Settings › Loading messages**: messages per page, Live refresh and messages per Load all request, as worded sliders.
- All preferences, panel sizes and column widths persist, and can be exported, imported or reset from **Settings › Backup & reset**.
- Status bar with the connection (and its environment), the entity totals, the running purge or bulk action (progress, Cancel) and the **Activity log** of every connection, peek, send and purge event.

## Feedback and roadmap

- **Feedback & roadmap** on the start page: rate this version from 1 to 5 stars (one rating per installation for each release, changed at will, with an optional note; the card asks once per version, after 3 days of use, which **Settings › What's shown › Ask me to rate new versions** turns off), vote for the next feature (one vote per installation) and send a bug report or an idea, in a screen of the app; it can be hidden in **Settings › What's shown**.

## AI assistants (MCP)

- **Settings › AI assistants** turns on an MCP server inside Ridestack, so Claude Desktop, Claude Code, Codex, Antigravity, Antigravity CLI and other MCP clients can work with your namespaces. Off by default.
- The assistant starts `ridestack-mcp` (a small relay shipped with Ridestack), which talks to the open Ridestack window through a named pipe. Each connection starts with a key Ridestack writes at each start to a file only your account can read, so other accounts and other machines can't use it; the relay only talks to a Ridestack of your account at its normal integrity level (not to a sandboxed program that took the pipe's name). The configuration to paste in each assistant is shown, with a Copy button; it holds a command and the key file's path, never the key or a connection string. While Ridestack is closed or this is off, the assistant is told to open it: nothing starts in the background.
- **Read-only on saved connections**: list connections, queues, topics and subscriptions with their counts, read entity settings and rules, peek messages (never received, delivery counts don't change), count messages per hour or day, group dead-letters by reason, export a configuration, follow a RabbitMQ queue's traffic (`get_rates`). Nothing can be sent, moved, deleted or changed there.
- **Changes, each approved in Ridestack**, only on connections set to **Read & change** (never PROD), within what their environment allows: send messages, now or scheduled (`send_messages` with `scheduleAt`: Service Bus, Artemis, Azure Queue Storage, ActiveMQ with its scheduler on) and cancel scheduled ones; move active messages to another entity (`move_messages`) or send copies of messages read, the originals staying (`copy_messages`: Ridestack reads them, the bodies never go through the assistant); resubmit dead letters, move messages to the dead-letter queue, delete them, purge; create and edit entities and rules, delete a rule, bind and unbind on RabbitMQ; import a configuration (what is missing only: nothing existing is changed); pin or unpin a queue on ActiveMQ and Artemis without their console. The approval shows facts Ridestack read, never the assistant's words. Deleting an entity is never offered.
- **Locked connections**: PROD ones and any connection to the same namespace, plus those that look like production — "prod", "prd" or "production" in the label or namespace (also `OrdersProd`, `acmeprod`), or an environment that asks to type the name before destructive actions — until you tag them PROD or allow them. Assistants only see that they exist. Any connection can also be left out entirely (**Not shared**) in **Settings › AI assistants › Connections**. Access is checked again while a long request runs. Connection strings never leave the main process.
- **Local brokers**: `list_local_brokers` (state, address, connection string with the public key), `start_local_broker`, `stop_local_broker`, `restart_local_broker`, `get_local_broker_log`, `create_local_broker` (empty, the structure of a connection the assistant may read, never its messages, or a definition), `update_local_broker` (port, kept running when Ridestack closes, started with Ridestack, reachable from other computers, key check, unknown queues created, TLS; a running broker restarts when the emulator needs it), `empty_local_broker` (deletes its messages) and `recopy_local_broker` (the copied connection's current structure in place of its own; its messages are deleted), under the same access rules. Emptying, copying again and opening a broker to other computers (its root key is public) wait for your approval in Ridestack, like a purge; the others ask nothing. Deleting one is left to you. The other tools work on a local broker once it runs.
- Long requests (histograms, dead-letter summaries, date ranges) stop as soon as the assistant cancels, and send what they found after 25 s; a call is stopped after 50 s; at most 4 run at once. A date range is looked for without bodies; only the matching messages' bodies are read.
- **Activity**: every request (assistant, tool, connection, result) is logged for 30 days on this computer, without message content. The title bar shows an **AI** button while it is on; the start page has a card for it (hidden in **Settings › What's shown**).

## Coming soon

Shown in the app with a **Soon** chip (can be hidden in settings): Microsoft Entra ID sign-in, browsing sessions and their state. In 1.0, also what comes in 1.1 with accounts and Pro: RabbitMQ, ActiveMQ and Artemis (1.0 connects to Azure Service Bus, and Azure Queue Storage from the next version). AI assistants are released since 1.0.2, and local brokers and Azure Queue Storage from the next version, free.
