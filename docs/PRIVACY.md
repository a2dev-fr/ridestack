# Privacy: what Ridestack sends, and when

Ridestack needs no account and sends nothing about your brokers, databases or messages. This page lists every request it can make and what each one carries.

## Usage statistics

Ridestack can send usage statistics through [Aptabase](https://aptabase.com) (open source, Technov Solutions SRL, hosted in the EU) to count how many people use it and which features matter, **only if the user agrees**. A bar under the title bar asks at first start (`StatisticsQuestion`, setting `statisticsAsked`), with both answers alike, and nothing is sent before an answer: Aptabase keeps events for up to 5 years, longer than the CNIL's consent exemption for audience measurement allows (25 months), so the statistics need consent. Settings saved before the question with a switch turned off count as an answer. The answer can be changed at any time in **Settings › Privacy › Usage statistics**; nothing is sent once it is off.

**What is sent**

- The app version, operating system and version, language, Chromium version, whether it is a development build, and the distribution channel (`dev`, `store` or `installer`).
- Feature events such as `app_started`, `connected`, `tab_opened`, `purge`, `message_action`, `entity_saved`, `feedback_opened`, with descriptive properties only (e.g. `subqueue: dlq`, `kind: queue`, a message count). Events sent while connected also say which kind of broker it is (`broker: servicebus`), never which one.
- Sending messages: `message_sent` and `messages_sent` (the count), with how (`via: composer/quick`), the kind of destination, where the message started from (`from: empty/draft/recent/template/copy/file`), `variables: 0/1`, `again: 0/1` (Send again of the same message) and `scheduled: 1`. Never the destination, the body or its properties.
- Resending messages: `messages_resent` (`mode: resend/resubmit`, `via: dialog/editor`, `from: active/dlq/tdlq`, the message count, how many changes and how many of them in bodies, or `edited: 0/1` from the editor, `new_ids: 0/1`, `removed: 0/1` (a resend with `removed: 1` is a move), `to: same/other/connection`). Never the fields, properties or values changed, nor which connection.
- Rating the version: `rating_saved` (where, `source: card/dialog/ask`, and what, `part: stars/note`), `rating_ask_dismissed` (the start page's ask closed with Not now) and `rating_store_opened` (the Microsoft Store's review page opened). Never the stars or the note.
- AI assistants: `ai_access_changed` (`enabled: on/off`) and `ai_tool_called` (the tool's name, e.g. `peek_messages`, and its result: `done`, `locked`, `error`, `denied` or `expired`). The tools that change something (`send_messages`, `purge`…) and `check_change` count the same way; the user's own unlocks and pauses send nothing.
- Local brokers: `local_broker_created` (`source: empty/copy/file`, `messages: 0/1`), `local_broker_action` (`action: start/stop/restart/empty/recopy`) and `local_broker_failed` (`problem: portInUse/crashed/missing/other`).
- Required updates: `update_blocked` (the blocking screen was shown, with the reason: `security`, `data` or `compatibility`) and `update_store_opened` (from the `banner` or the blocking screen, `gate`).
- Microsoft Entra ID: `entra_signed_in` and `entra_signed_out`; `connected` and `connect_failed` of a Service Bus connection say how it signs in (`auth: sas/entra`). Never the account, its directory or the namespace.
- The command bar's Where to? box: `where_to_used`, with the `kind` of line picked (`entity`, `tab`, `connection`, `command`, `setting`, `paste`, `server_search`). Never what was typed, found or pasted.
- GraphQL APIs (a build with them): `gql_run`, the operation's kind (`kind: query/mutation`) and how it ended (`result: complete/partial/failed`), and whether it was a page of Load all pages (`via: page`). Never an address, an operation's name, its text, its variables or its answer.
- Accounts and Pro: `account_sign_in` (where it started, `from: titlebar/settings/pro_dialog`, and `trial: 0/1` when the free months start right after), `account_signed_out`, `pro_trial_started` (`from`) and `pro_dialog_shown` (`feature: ai/resendElsewhere`). Never the email, name or plan of the account.
- A random session number kept in memory, renewed after an hour of inactivity.
- Aptabase sees the IP address and User-Agent of each request: it uses them in memory for a daily visitor count (a hash with a salt renewed every 24 hours) and doesn't store them.

**What is never sent**

- Namespace, queue, topic, subscription, rule or message names, connection strings, message bodies or properties, error texts.
- Any persistent identifier: nothing is stored on your computer for statistics, and no cookies are used.

Events go from the window to the main process, which forwards only the events and property names listed in `src/shared/telemetry.ts`, and only while their switch is on (the window tells main both switches; `src/main/telemetry.ts`). The SDK's own ways in from the page (an IPC channel and an `aptabase-ipc:` scheme) are closed.

### Error statistics

Errors are counted apart, with their own switch: **Settings › Privacy › Error statistics** (asked with usage statistics at first start, then independent of them).

- `error_shown`: an error the user met, once per signature and per session (a Live that fails every 2 s counts once). Its kind (`code: auth/network/notFound/busy/timeout/refused/bug`), the operation (`op`, e.g. `peekMessages`), where it showed (`surface: widget/toast/log/crash`), the broker kind, its signature (`fp`, 8 characters computed from the code, the operation, the error class and its first position in the built code) and, for a bug only, that position (`where`, e.g. `main.js:23544:31`).
- `error_reported`: a report left (`via: copy/save/email`), with its `code` and `fp`.
- Never the error's text, its stack, a name, an address, the error ID or the report: a report leaves the computer only when the user copies, saves or emails it.

### Error reports

The **Error details** dialog (Details on an error, or Report… on a bug) shows what happened, what to do and the technical details, and builds a report to copy, save as a `.txt` or email to support@ridestack.dev (the email app opens with a summary; the report goes by the clipboard, mailto carrying no attachment). Names and addresses are masked by default (`src/shared/redact.ts`: namespaces, hosts, entities, connections, users and key names become `<queue-1>`, `<host-1>`…); keys, passwords, tokens and home folders are always removed.

When Ridestack or part of it stops (an exception the main process didn’t catch, the window’s process dying, a page that can’t render at all), the report is offered: at once in a toast when the window can hear, otherwise at the next start (`src/main/crashes.ts` keeps the last few in `crashes.json`, in the app’s data folder, until the window takes them). A window whose process died is reloaded, at most three times a minute.

Stacks in a report point at the built code. `npm run package` and `make` keep the source maps of each version in `sourcemaps/<version>` (ignored by git, never shipped); `npm run symbolicate -- <report.txt>` prints the report with each position read back to the sources (`--maps <folder>` or `--version <x.y.z>` to choose the maps).

## Feedback and votes

**Feedback & roadmap** is a screen of the app (`src/renderer/components/FeedbackDialog.tsx`, opened from the start page) and a card of the start page: rate this version, vote for the next feature and send a bug report or an idea. The app loads no remote page for it. Nothing is sent until the user opens it or rates the version.

- The first time, the app creates a random installation id and secret, kept in `feedback.json` in the app's data folder, the secret encrypted with the OS keystore like the connection strings.
- The main process (`src/main/feedback.ts`) calls the SQL functions of the Ridestack Supabase project (see *Backend*): `app_get_state`, `app_vote`, `app_rate` and `app_send_feedback`, with the installation id and secret. The database keeps only a hash of the secret; that is what allows one vote and one rating per installation and keeps anyone outside the app from posting. The secret never leaves the main process.
- A rating is for the release of the running version (1.1 for 1.1.0, 1.1.1…), with the exact version and the channel; the user can change it at any time (30 times a day at most), and the database keeps the first stars beside the current ones. The app keeps its own rating in `feedback.json` and shows it from there: showing it sends nothing. It also counts there the days each release is used (never sent): on the third, the start page's card asks for a rating, once per release, and never while a purge, a bulk action or a connection runs, nor when an update is required.
- A feedback carries what the user writes, their email only if they give one, and the app version, system and channel only if they leave that box ticked. It is stored by Supabase (EU, Ireland) and covered by the website's privacy policy, which the screen opens in the browser (the only page the app may open, allowlisted in main).
- A development build can use a local Supabase stack: `RIDESTACK_SUPABASE_URL=http://127.0.0.1:54321 RIDESTACK_SUPABASE_KEY=<publishable key from supabase status> npm run dev`.

## Required updates

Updates come from the Microsoft Store, which installs them by itself. When a version must no longer be used (a security issue, a bug that can change the messages you send, or a Ridestack service that changed), Ridestack says so:

- Until the date set for it, a banner in every tab (it can be hidden until Ridestack starts again; a pill stays in the title bar), with a button that opens Ridestack's page in the Store.
- After that date, open connections go on under a red banner. Once none is left, a screen asks for the update before anything else; saved connections and settings are kept. Nothing running (Live, a purge, a bulk action) is ever stopped.

The main process (`src/main/updates.ts`) asks the Ridestack Supabase project for the releases of its distribution channel when Ridestack starts and every 6 hours (`app_get_releases`, table `app_releases`, see *Backend*; managed from the website's `/admin`, repository [busrider-landing](https://github.com/a2dev-fr/busrider-landing)). The call is anonymous: it sends the channel and nothing else, no installation id, no cookie; like any web request, Supabase sees the computer's IP address. Each release can be required from a date, with a reason; Ridestack compares its own version with them. The list holds no download address: the Store page is the only place Ridestack opens. When the service can't be reached or answers something else, nothing changes: the last list received stays (none if none was ever received).

The development build doesn't check. To try the banner and the screen: `RIDESTACK_UPDATE_TEST=soon` or `RIDESTACK_UPDATE_TEST=required` (optionally `required:data` or `required:compatibility`) before `npm run dev`, or point it at a local Supabase stack (`RIDESTACK_SUPABASE_URL` and `RIDESTACK_SUPABASE_KEY`, as for feedback) and add releases in its `/admin`.
