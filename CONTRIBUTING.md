# Contributing to Ridestack

Thanks for helping. Bug reports, ideas, documentation and code are all welcome.

## Before you start

- **A bug or an idea**: open an [issue](https://github.com/a2dev-fr/ridestack/issues). For a bug, say which version, which broker or database, what you did, what you expected and what happened. Settings › About gives the version, and an error's **Details** gives a report with names and addresses masked.
- **A security vulnerability**: never in an issue. Follow [SECURITY.md](SECURITY.md).
- **A large change** (a new broker, a new screen, a change to how something works): open an issue first, so we agree on the approach before you spend time on it.

## Set up

See [Build from source](README.md#build-from-source) and [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). The test brokers and databases run with Docker Compose from [dev/brokers](dev/brokers/README.md).

## Make the change

- Keep each pull request to one change, with a title that says what it does for the user.
- Follow the code around you. The rules that hold the app together are in [CLAUDE.md](CLAUDE.md), for example:
  - broker SDKs are imported only under `src/main/brokers`, never from the preload or the window;
  - the window calls the main process through hooks (`useBroker`, `useConnection`), not directly from components;
  - an optional piece of the interface gets a flag in `useSettings` and a switch in Settings › What's shown;
  - a usage statistics event never carries a name, an address, a message or an error text (see [docs/PRIVACY.md](docs/PRIVACY.md)).
- Put pure logic in `src/shared` and test it in `tests/` (Node's own test runner).
- Some files end their lines with LF, others with CRLF: keep each file's own.

Before you push:

```bash
npm run typecheck
npm run lint
npm test
```

For a change in a Rust folder (`relay/`, `winauth/`, `emulator/`): `cargo fmt --check` and `cargo test` there.

## Sign off your commits (DCO)

Ridestack uses the [Developer Certificate of Origin](DCO) (DCO), as Linux and Git do. Signing off a commit certifies that you wrote it, or otherwise have the right to submit it under the project's license. There is nothing to sign beforehand.

Add a `Signed-off-by` line to every commit, with your real name and an email you use:

```bash
git commit -s -m "Explain what the change does"
```

which adds:

```text
Signed-off-by: Your Name <you@example.com>
```

Forgot it? `git commit --amend -s` signs the last commit, and `git rebase --signoff master` signs all the commits of your branch. A check on each pull request tells you when a commit lacks it.

## License of your contribution

Ridestack is licensed under the [GNU General Public License, version 3 or later](LICENSE). By contributing, you agree that your contribution is licensed under the same terms (GPL-3.0-or-later). You keep the copyright on what you wrote.

The emulator (`emulator/`) is a separate project under MIT or Apache-2.0: contributions to it go to [its repository](https://github.com/a2dev-fr/ridestack-emulator), under its license.
