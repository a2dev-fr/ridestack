# Security policy

Ridestack is published by A2DEV (France). This page says how to report a vulnerability, what happens then, and how Ridestack meets the vulnerability-handling duties of the EU Cyber Resilience Act (Regulation (EU) 2024/2847, "CRA"). Its public summary is on ridestack.dev (`/.well-known/security.txt`).

> **Before 1.0 is published**, one point is still open, marked **[to decide]** below: the address that receives reports (the ridestack.dev addresses are forwarded by Cloudflare Email Routing to the mailboxes busrider.app had at OVH since 29 October 2026; check that this address receives mail).

## Reporting a vulnerability

Write to **security@ridestack.dev** **[to decide: create this address, or use another one, and the same in `security.txt`]**. Please don't open a public issue, and don't post about it before a fix is out.

Say what you can of:

- the version (Settings › About) and the distribution channel (Microsoft Store or installer);
- what an attacker needs (local access, a message on a broker, a network position…) and what they get;
- the steps to reproduce it, or a proof of concept.

Never send real connection strings, passwords or message contents: a test namespace or a local broker is enough.

What happens next:

| Step | When |
| --- | --- |
| Acknowledgement | within 3 working days |
| First assessment (confirmed or not, severity with CVSS 4.0) | within 10 working days |
| Fix released | critical: as fast as possible, aim 7 days · high: 30 days · medium and low: next release, 90 days at most |
| Public advisory | once the fix is out, with credit to you if you want it |

We follow coordinated disclosure: 90 days from the report by default, sooner once the fix is out, later only by agreement. Research done in good faith, on your own data and test brokers, without harming others or their data, will not be pursued.

**In scope:** the Ridestack desktop app (Windows, every channel), the AI assistants' relay `ridestack-mcp`, the local brokers' emulator, the Ridestack service it calls (feedback, updates, accounts) and ridestack.dev.
**Out of scope:** the message brokers themselves (Azure Service Bus, RabbitMQ, ActiveMQ, Artemis), the AI assistants and their providers, and attacks that need full control of the user's Windows account already.

## Supported versions

Security updates are free, and are given separately from new features where possible.

| Version | Security updates |
| --- | --- |
| The latest 1.x on each channel | yes |
| An older 1.x | update to the latest: the Store does it by itself |

When a version must no longer be used, Ridestack says so itself: a release required for a `security` reason (`app_releases`, docs/PRIVACY.md › Required updates) shows a banner, then the update screen, in every installation of that version.

## How a vulnerability is handled

1. **Triage**: the report is recorded in the vulnerability register (private), reproduced and scored (CVSS 4.0). Is it actively exploited?
2. **CRA reporting**: if it is actively exploited, or if an incident has a severe impact on Ridestack's security, it is reported to the CSIRT coordinator (in France, CERT-FR at ANSSI) and to ENISA through the CRA's single reporting platform:
   - **within 24 hours** of becoming aware of it: early warning;
   - **within 72 hours**: notification, with what is known, the corrective or mitigating measures, and how sensitive the information is;
   - **final report**: within 14 days after a fix or mitigation is available (vulnerability); within one month after the notification (incident).
   - Users are told, with what they can do meanwhile. This applies since 11 September 2026.
3. **Fix**: on a private branch. It is tested and released on every channel, then made required for a `security` reason if users must not keep the old version.
4. **Advisory**: what was affected, from which version it is fixed, the CVE when there is one, and credit.
5. **Lessons**: a test or a check (lint rule, unit test) so it doesn't come back.

A personal data breach also follows GDPR's own procedure: the CNIL within 72 hours, and the people concerned when the risk is high.

## Dependencies and bill of materials

- **Electron** stays on one of its three supported major versions (a new one comes every 8 weeks). An unsupported Electron no longer gets Chromium's security fixes.
- **Dependabot** (`.github/dependabot.yml`) proposes updates every week (npm, the relay's crates, GitHub Actions). New versions wait 7 days before they are proposed; security updates don't wait.
- **Before every release**: `npm audit --omit=dev` (what the app is built from) shows no known vulnerability, or each one left is written down with why it doesn't apply.
- **SBOM**: every `npm run package` / `make` writes the CycloneDX bill of materials of what it built to `sbom/<version>/ridestack.cdx.json`: the npm packages the bundles come from, Electron with its Chromium and Node, and the crates of the relay and emulator when the build ships them (`npm run sbom` writes it on its own). Archive it with the release; the CRA asks to keep the technical documentation for 10 years.

## What Ridestack does to protect its users

The details are in the code and in `CLAUDE.md`. In short:

- **Secrets stay on the computer and in the main process.** Connection strings and passwords are encrypted with the operating system's keystore (`safeStorage`). The window never gets them back, and a saved password is only reused for the same user at the same addresses (`keepsSavedPassword`).
- **Message contents never leave the computer.** Ridestack talks to the brokers directly. Statistics carry no names or contents, and error reports go out only when the user sends them, with secrets removed (`src/shared/redact.ts`, tested by `npm test`).
- **The window is locked down:**
  - It is sandboxed, with context isolation and no Node.
  - A strict Content-Security-Policy applies.
  - There are no pop-ups and no navigation away from the app.
  - Every permission is refused except the clipboard.
  - IPC answers the app's own page only.
  - In a packaged build there are no DevTools, and a debugging port makes Ridestack refuse to start.
- **The packaged app is sealed** with Electron fuses: no `RunAsNode`, no `NODE_OPTIONS`, no `--inspect`, the asar's integrity is checked, and the app is only loaded from its asar. Its code is also obfuscated and its main process compiled to V8 bytecode. That makes it harder to read; it is not a security boundary.
- **AI assistants** only read, and only the connections the user allows. PROD connections are always locked. They reach Ridestack through a pipe that only this Windows user can write to, with a key that changes at every start.
