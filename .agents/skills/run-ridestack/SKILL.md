---
name: run-ridestack
description: Launch the Ridestack dev app by yourself and drive it to test, check or screenshot a feature. One command starts the Ridestack emulator with test messages and the app on its own empty data folder with a debugging port, its window off screen so the user's desktop doesn't change; cdp.mjs clicks, types, reads the window as text and takes screenshots; one command stops everything. Same commands from Bash, PowerShell or cmd. Use it whenever a change should be seen working in the real app, a UI bug reproduced, or screenshots taken.
---

# Run and drive Ridestack

Two Node scripts in `scripts/`, run from the repository root, the same in Bash, PowerShell or cmd:

- `ridestack.mjs` starts and stops a test instance: the Ridestack emulator filled with test messages, and the
  dev app (`electron-forge start`) on its own data folder with a remote-debugging port. They run in the
  background and the command returns once the window is ready: no background-task tool is needed.
- `cdp.mjs` drives the window over the Chrome DevTools Protocol: real mouse clicks and key presses, the window
  read back as text (`ui`), screenshots you then open to look at.

The window is off screen: Chromium draws it as if it were in front (the page is visible, screenshots are
current), but it sits outside every screen, never takes the focus, has no taskbar button, DevTools or tray
icon, and the user's mouse never passes over it. The user can work while you test. Animations are off
(reduced motion), so a screenshot right after a click shows the final state.

## Rules

- **Never touch a real namespace.** Connect only to the emulator `up` starts, or to the Docker brokers of
  `dev/brokers/README.md` (Microsoft's emulator, RabbitMQ, ActiveMQ, Artemis).
- No votes or feedback from Feedback & roadmap: they reach the production Supabase. (`up` answers the
  statistics question with no.)
- Stop with `ridestack.mjs down` when you are done. It stops by PID what `up` started, and the local brokers
  created in the window. Never stop Ridestack, Electron or an emulator by name: the user may have their own running.
- Read the window with `ui` (text, a few hundred lines at most, quick to read); take a screenshot when the
  look matters (layout, colours, a bug you were shown), not after every step.

## 1. Prepare the checkout (once)

Run `npm ci` when `node_modules` is missing or stale (a new worktree). `up` copies the emulator from the
main checkout when a worktree lacks it (`resources/emulator`, ignored by git); without one, `npm run emulator`
builds it (needs the emulator submodule and `cargo`).

## 2. Start

```
node .agents/skills/run-ridestack/scripts/ridestack.mjs up
```

It takes about 10 s (longer on a new worktree, while Vite builds) and prints the window's CDP port, the
emulator's port and connection string, and where the logs are. Options:

| Option | Effect |
|---|---|
| `--features none` | the 1.0 as shipped: Service Bus only, 1.1 features marked Soon (default: `npm run dev`'s, all but Team; or `ai,localBrokers…`) |
| `--account signedOut\|signingIn\|free\|trial\|pro\|ended` | a simulated account, no network (default `pro`) |
| `--update soon\|required[:data\|:compatibility]` | the required-update banner and gate |
| `--fresh` | empty the app's and the emulator's data first (a first start, no settings) |
| `--no-emulator`, `--seed <n>` | no emulator; messages sent to a new one (default 40) |
| `--cdp-port <p>` | a fixed port for the window (default: a free one, picked by Chromium) |
| `--emulator-port <p>` | default 5300, or the next free one |
| `--scale <factor>` | the window drawn at that display scale, title bar buttons included (e.g. `1.25` for Store screenshots: larger text in the same pixels) |
| `--visible` | the window on screen, in front, with DevTools: only when the user wants to watch (it takes their focus, and `shot` brings it forward) |
| `--motion` | keep the animations (to look at one; screenshots may then catch a transition) |
| `--env NAME=value` | any other environment variable for the app (repeatable) |

The emulator has queues `orders` (5 dead letters, reason `ValidationFailed`) and `invoices`, and topic
`events` with subscriptions `audit` and `billing` (SQL rule `kind = 'invoice'`). `ridestack.mjs seed 40`
sends more. The app's and the emulator's data are kept from one run to the next unless `--fresh`.

After a code change, the renderer reloads by itself (Vite HMR). For main or preload, run `ridestack.mjs restart`:
Electron restarts and the window comes back on the start page.

Logs: `ridestack.mjs logs` (main and Vite; `logs emulator`, `logs runner`), or the files in `.ridestack-run/`.
The window's console: `cdp.mjs console errors` (`console all` for everything). The "Electron Security
Warning (Insecure Content-Security-Policy)" is expected in dev. `ridestack.mjs status` says what is running.

## 3. Drive

`ridestack.mjs connect` opens the emulator from the start page (paste, Connect without saving). Then chain
`cdp.mjs` commands in one call (each takes well under a second); each prints what it did, and the port is the
running window's. End a chain with `ui` to see where it led:

```
node .agents/skills/run-ridestack/scripts/cdp.mjs click "text=Queues" click "text=Entities >> text=orders" click "[role=tab] >> text*=Dead-letter" ui
```

`ui` prints the visible window as an outline: open dialogs, menus, tooltips and toasts first, then each
control with its role, its name (what `text=` takes), its value and its states (`selected`, `checked`,
`expanded`, `disabled`, `focused`…); a list's rows are one line each (`row "6 | order.created | Today 08:09:38 | 0"`),
cut after 20. `ui "[role=dialog]"` gives only the dialog.

```
- dialog "Purge all 5 dead-letter messages?"
  - heading "Purge all 5 dead-letter messages?"
  - radiogroup "Which messages"
    - radio "All dead-letter messages · 5 Everything in the dead-letter queue." [checked, focused]
  - button "Cancel"
  - button "Purge 5"
```

For the look, `shot .ridestack-run/shots/name.png` captures the window and `crop <sel> <file.png>` one part of
it (a smaller image, quicker to look at). Then open the PNG (Claude Code: Read; Antigravity: view the file).
Keep screenshots and scratch files in `.ridestack-run/`: ignored by git, inside the workspace, so every agent
can open them.

Commands (the full list is at the top of `cdp.mjs`): `ui [sel]`, `click`, `dblclick`, `rclick`, `hover`,
`fill <sel> <value>`, `type <text>`, `key Escape|Enter|Control+a…`, `wait <sel>`, `gone <sel>`, `text <sel>`,
`eval <code|@file.js>`, `shot <file.png>`, `crop <sel> <file.png>`, `console errors|all`, `sleep <ms>`,
`reload`, `ready`; `--timeout <ms>` (default 10000) for slow steps.

Selectors are CSS, or `text=Label` (visible text, aria-label, title or placeholder, exact but for spaces:
`text=Messages 35` is the tab that reads "Messages35"), `text*=part` (contains, any case), scoped with ` >> `.
Landmarks:

- Start page: the paste field is the first `<input>` (a password field).
- Sidebar: `[aria-label=Entities]` (`text=Entities` too). Its rows are plain `div`s: click the entity's name,
  and scope the lookup, because the overview repeats the names. Section headers `text=Queues` and
  `text=Topics` fold and unfold.
- Lists are virtual: only the rows in view exist. Scroll them (`eval`) or search to reach the others.
- Entity tabs `[role=tab]`, dialogs `[role=dialog]`, menus `[role=menu]`, tooltips `[role=tooltip]`.
  Icon-only buttons go by their aria-label, e.g. `text=Refresh all entities (F5)`.
- A failed lookup prints the visible controls: correct the selector from that list.
- `reload` closes every tab's connection (main's `resetBroker`): you are back on the start page.
- Settings and layout are `ridestack.*` keys of localStorage: `eval` them, then `reload`.

Quoting: PowerShell expands `$` inside double quotes, and Windows PowerShell 5.1 drops double quotes inside
arguments. Put JavaScript in a file and run `eval @.ridestack-run/check.js` (the value of its last expression
is printed).

## 4. Stop

```
node .agents/skills/run-ridestack/scripts/ridestack.mjs down
```

It says what it stopped and checks the ports are closed.

## Several at once

One test run per checkout: forge deletes and rebuilds `.vite` when it starts, so a second run in the same
checkout would break the first (`up` refuses it). Runs in different worktrees go side by side, each with:

- its own window port (picked by Chromium; `cdp.mjs` finds it) and emulator port (the next free one from 5300,
  chosen one `up` at a time on the computer);
- its own data folder and MCP pipe;
- its own emulator: a dev build sends a pasted `UseDevelopmentEmulator=true` string's management calls to
  `RIDESTACK_EMULATOR_ADMIN_PORT`, which `up` sets to its emulator's port (5300 otherwise, where another run's
  or the user's emulator may be listening).

Claude Code sessions each have their own worktree. In Antigravity, give each agent that runs the app its own
worktree or checkout.

## Pitfalls

- The DevTools window (`--visible` only) is a CDP target too: `cdp.mjs` picks the app's page.
- Screenshots hold the page only: the title bar's minimize, maximize and close buttons are Windows', not in them.
- A native dialog (open or save a file, from Open a message file or Export) is Windows', out of CDP's reach,
  and off screen nobody sees it: avoid them, or run with `--visible` and ask the user.
- `text=` matches text as written (`Queues`) and as shown (`QUEUES`, upper-cased by CSS).
- With `--visible`, a screenshot of a window behind others can be stale: `shot` brings it forward first.
- A test run never shows the user's saved connections (its data folder starts empty) and never answers another
  instance's assistants (its own MCP pipe).
- Port 9222 and the emulator's 5300 may belong to someone else: never assume them, read `status`.
