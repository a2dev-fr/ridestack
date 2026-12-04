# Developing Ridestack

How to build and run Ridestack from source, and how the code is organised.

## Getting started

Prerequisites: Node.js 20+ and npm 10+, and [Rust](https://rustup.rs) to build the AI assistants relay (`relay/`) and the Service Bus emulator (`emulator/`, a git submodule: clone with `--recurse-submodules`, or run `git submodule update --init`). Building installers on Windows has extra requirements, see [docs/BUILD_WINDOWS.md](BUILD_WINDOWS.md).

```bash
npm install
npm run dev
```

| Script | What it does |
| --- | --- |
| `npm run dev` / `npm start` | Launch the app via electron-forge (Vite dev server + main process). |
| `npm run dev:debug` | Same, with Chromium remote debugging on port 9222 (for tools that drive the app over CDP). Not opened by `dev`. |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint on `.ts` / `.tsx` |
| `npm test` | Node's test runner on `tests/*.test.mjs`: pure modules such as the error report redaction (`src/shared/redact.ts`), run as TypeScript by Node 22.18+. |
| `npm run sbom` | The bill of materials of this version (CycloneDX) in `sbom/<version>/`; `package` and `make` write it themselves (see [SECURITY.md](../SECURITY.md)). |
| `npm run notices` | The third-party notices of the last package, `out/THIRD-PARTY-NOTICES.txt`: the licence of every open-source package it holds. `package` and `make` write them into the app, where Settings › About shows them. |
| `npm run relay` | Builds the AI assistants relay (`relay/target/release/ridestack-mcp`). Needed to try AI assistants with `npm run dev`; `package` and `make` build it themselves. |
| `npm run emulator` | Builds the Service Bus emulator of local brokers (`emulator/`) and copies it to `resources/emulator`. Needed to try local brokers with `npm run dev`; `package` and `make` build it themselves and ship it. |
| `npm run package` | Unpacked Electron build in `out/` |
| `npm run make` | Installers in `out/make/`: Squirrel.Windows and the Microsoft Store package on Windows |
| `npm run make:store` | The Microsoft Store package only, `out/make/msix/x64/Ridestack.msix` (needs the Windows SDK; see [docs/BUILD_WINDOWS.md](BUILD_WINDOWS.md)) |
| `npm run store:images` | The package's images in `resources/msix` and the Store listing's icon in `out/store`, from `resources/ridestack.png` |

Security: how to report a vulnerability, the supported versions and how dependencies are kept up to date are in [SECURITY.md](../SECURITY.md).

Some features are built but not released yet: AI assistants (`ai`), local brokers (`localBrokers`), RabbitMQ, ActiveMQ and Artemis (`otherBrokers`), Azure Queue Storage (`queueStorage`, released from the next version, free), accounts and Pro (`accounts`), Team (`team`). They are switched at build time in `features.config.ts`: `npm run dev` has them all but Team, a packaged build only the released ones (since 1.0.2: AI assistants, free while accounts are not released; from the next version, local brokers and Azure Queue Storage too, free, Pro or not), and `RIDESTACK_FEATURES` overrides both (`all`, `none`, or a list such as `ai,localBrokers`). A packaged build without AI assistants or local brokers neither builds nor ships the relay or the emulator. Without them, AI assistants, local brokers and the other brokers show as **Soon** where they will be; accounts and Team are hidden.

A packaged build protects its JavaScript (`protection.config.ts`). Ridestack's own code in the window and the preload is obfuscated with [javascript-obfuscator](https://github.com/javascript-obfuscator/javascript-obfuscator): strings encoded in an array, meaningless names, no code built at run time (the window's Content-Security-Policy refuses it). The libraries the window uses stay in a chunk of their own, as they are. The main process is compiled to V8 bytecode by the Electron it ships with (`main.jsc`, run by a short `main.js`). `npm run dev` has neither, and `RIDESTACK_PROTECT` overrides both (`all`, `none`, `obfuscate` or `bytecode`). Bytecode is bound to the version of Electron, the platform and the architecture: package on the kind of computer the build is for, or with `RIDESTACK_PROTECT=obfuscate`. This makes the code harder to read and to change, not secret: the app holds no secret in its code. Error reports are read as before: the source maps follow the obfuscation, and the bytecode keeps the lines and columns of `main.js`.

The development build (`npm run dev`) shows a **Dev** badge and keeps its data in `%APPDATA%\Ridestack Dev`, apart from the installed app, so both can run side by side. On its first launch it copies the installed app's saved connections. (Ridestack was called Busrider: its first start also moves `%APPDATA%\Busrider` and `%APPDATA%\Busrider Dev` to the new names, so saved connections, settings and local brokers carry over.)

## Architecture

Three strictly separated processes under `src/`:

| Process | Path | Responsibility |
| --- | --- | --- |
| **Main** | `src/main` | Node side. Each broker is a provider under `src/main/brokers/<broker>` behind the `BrokerProvider` interface; each connection tab has its own `BrokerSession` (its provider, message streams and long-running operation), and shared engines run message streams and ordered settle passes. Only providers touch broker SDKs. Registers the `broker:*`, `conn:*` and `mcp:*` IPC handlers; `ConnectionsStore` persists encrypted connections. `src/main/mcp` is the MCP server for AI assistants (official TypeScript SDK): its own provider per connection, read-only tools, PROD locked, activity log. `src/main/brokers/local` runs the local brokers' emulators (start, stop, health, ports, kept-running ones found again) and fills new ones; `src/main/tray.ts` is the Windows tray icon. |
| **Preload** | `src/preload/index.ts` | Exposes a typed `electronAPI` on `window` via `contextBridge`: `invoke` wrappers and event-stream subscribers. |
| **Emulator** | `emulator/` | Git submodule ([ridestack-emulator](https://github.com/a2dev-fr/ridestack-emulator): the Azure Service Bus emulator local brokers run, in Rust (AMQP 1.0, the management API and WebSockets on one port, SAS, TLS, persistence). `npm run emulator` builds it into `resources/emulator`, which packaging ships. |
| **Relay** | `relay/` | Rust program AI assistants start (`ridestack-mcp --endpoint …`). Passes MCP messages between the assistant (stdio) and the main process (named pipe), checks the pipe belongs to the same Windows user, and answers by itself while Ridestack is closed. Holds no secret. |
| **Renderer** | `src/renderer` | React 19 + Fluent UI app. Hooks (`useConnection`, `useBroker`, `useSavedConnections`, `useLogger`) call `window.electronAPI`; `useSettings` holds preferences and the interface flags read with `useUi()`, and `useBrokerInfo` the connected broker's capabilities. Broker-specific wording and connection forms live in `src/renderer/brokers`. |

Shared IPC payload types live in `src/shared/types.ts`, the single source of truth for both sides of the bridge. Entities cross it as opaque ids that only the provider builds and reads.

### Adding a broker capability end-to-end

1. Add the method and DTOs to `src/shared/types.ts` (and to `IElectronAPI`); if a broker may lack it, add a field to `BrokerCapabilities`.
2. Add it to `BrokerProvider` (`src/main/brokers/provider.ts`) and implement it in each provider.
3. Register a `broker:*` handler in `src/main/ipc/broker.ts`.
4. Forward it from `src/preload/index.ts`.
5. Consume it from `useBroker` / `useConnection`; UI components stay hook-driven and check the capability. If it adds an optional UI element, give it a flag in `useSettings` and a switch in Settings › What's shown (`settings/LayoutSection.tsx`).

Local brokers for testing (the Service Bus emulator, RabbitMQ, ActiveMQ Classic, Artemis, Azurite for Azure Queue Storage) are described in [dev/brokers](../dev/brokers/README.md).

## Tech stack

- **Electron 41** + `@electron-forge` with the Vite plugin (separate configs for main, preload, renderer)
- **React 19** + **Fluent UI v9** (`@fluentui/react-components`, `@fluentui/react-icons`)
- **`@azure/service-bus`** (data plane + administration), main process only
- **`react-window` v2** for virtualization
- **`electron-store`** + Electron **`safeStorage`** for saved connections
- **`@modelcontextprotocol/sdk`** for the AI assistants' MCP server, and a **Rust** relay (`relay/`, tokio) that assistants start
- **TypeScript 6** strict mode
