# Building Ridestack on Windows

## Prerequisites

- **Node.js** 20+ (LTS recommended) — <https://nodejs.org>
- **npm** 10+ (bundled with Node.js)
- **Git** for Windows — <https://git-scm.com>
- **Visual Studio Build Tools 2022** with the *Desktop development with C++* workload (required by `electron-rebuild` for any native modules)
- **Python 3.x** (used by `node-gyp`)
- **Rust** (stable, via <https://rustup.rs>): `npm run package` / `make` build the AI assistants relay (`relay/`) with `cargo` and ship `ridestack-mcp.exe` in the app's resources
- **Windows 11 SDK 10.0.26100.0** (Visual Studio Installer › Individual components, or the standalone installer), for the Microsoft Store package: `makeappx.exe`, `makepri.exe` and `signtool.exe`. It comes with the Windows App Certification Kit.

> Tip: `npm install --global windows-build-tools` is deprecated. Install the VS Build Tools manually from the Visual Studio Installer.

## Install dependencies

```powershell
git clone https://github.com/a2dev-fr/ridestack.git
cd ridestack
npm install
```

## Run in development

Launches the Vite dev server and the Electron main process with hot reload:

```powershell
npm run dev
```

## Type-check & lint

```powershell
npm run typecheck
npm run lint
```

## Package (unpacked build)

Produces an unpacked Electron app under `out/Ridestack-win32-x64/`:

```powershell
npm run package
```

Run the result with `out\Ridestack-win32-x64\Ridestack.exe`.

## Make installers

Builds the Squirrel.Windows installer and the Microsoft Store package under `out/make/`:

```powershell
npm run make
```

Output:

- `out/make/squirrel.windows/x64/RidestackSetup.exe` — installer
- `out/make/squirrel.windows/x64/RELEASES` + `*-full.nupkg` — Squirrel update feed
- `out/make/msix/x64/Ridestack.msix` — the Microsoft Store package (below)

## Microsoft Store package (MSIX)

Ridestack is distributed through the Microsoft Store. To build its package only:

```powershell
npm run make:store
```

`out/make/msix/x64/Ridestack.msix` carries Ridestack's Store identity (`STORE_IDENTITY` in [`forge.config.ts`](../forge.config.ts), copied from Partner Center › Product identity), the images of `resources/msix`, and the version of `package.json` with a fourth number, 0 (`1.0.0` → `1.0.0.0`; every submission needs a higher one). It is not signed: the Store signs it after certification. Upload it as it is in Partner Center › Submission › Packages.

The package's manifest comes from `@electron-forge/maker-msix`: `runFullTrust` (justified in the submission) and `internetClient`, English only. Installed from the Store, the app runs as the `store` flavor (`src/main/flavor.ts`) and Windows keeps its data in the package's own folder.

### Images

`resources/msix` is generated from `resources/ridestack.png` (square, 300 px or more): run it again when the icon changes, and commit the result.

```powershell
npm run store:images
```

It also writes the Store listing's icon, `out/store/Ridestack-300x300.png` (Partner Center › Store listings › Store logos).

### Install it on a test computer

Windows installs only a signed package, and the certificate's subject must be the package's publisher.

1. Once, create a test certificate and trust it on this computer (the second part in an administrator PowerShell). Keep the `.pfx` out of the repository: the certification kit refuses a package that contains one.

   ```powershell
   $cert = New-SelfSignedCertificate -Type Custom -KeyUsage DigitalSignature -Subject "CN=06ACA0E0-52D3-4E0F-A159-D79AF9A27084" -FriendlyName "Ridestack test" -CertStoreLocation Cert:\CurrentUser\My -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
   $pwd = Read-Host -AsSecureString "Password of the .pfx"
   Export-PfxCertificate -Cert $cert -FilePath "$env:USERPROFILE\ridestack-test.pfx" -Password $pwd
   ```

   ```powershell
   $pwd = Read-Host -AsSecureString "Password of the .pfx"
   Import-PfxCertificate -FilePath "$env:USERPROFILE\ridestack-test.pfx" -CertStoreLocation Cert:\LocalMachine\TrustedPeople -Password $pwd
   ```

2. Build a signed package: `forge.config.ts` signs it when `WINDOWS_CERTIFICATE_FILE` is set, after checking that the certificate opens with the password and that its subject is the publisher. Put the password in single quotes (a `'` inside it is written `''`): in double quotes PowerShell would expand a `$` or a backtick.

   ```powershell
   $env:WINDOWS_CERTIFICATE_FILE = "$env:USERPROFILE\ridestack-test.pfx"
   $env:WINDOWS_CERTIFICATE_PASSWORD = '<the password>'
   npm run make:store
   ```

   `Get-AuthenticodeSignature .\out\make\msix\x64\Ridestack.msix` shows the signer; its status stays `UnknownError` until the certificate is trusted (the administrator part of step 1).

3. Install it, open Ridestack from the Start menu, and uninstall it (Settings › Apps) before installing the Store's version:

   ```powershell
   Add-AppxPackage -Path .\out\make\msix\x64\Ridestack.msix
   ```

   `0x800B0109` (or "the root certificate is not trusted") means the certificate isn't in `Cert:\LocalMachine\TrustedPeople` yet: run the administrator part of step 1.

4. Run the Windows App Certification Kit, the technical checks of the Store's certification (administrator PowerShell). Its required tests must pass; unsigned files inside the package only give a warning.

   ```powershell
   & "${env:ProgramFiles(x86)}\Windows Kits\10\App Certification Kit\appcert.exe" test -appxpackagepath "$PWD\out\make\msix\x64\Ridestack.msix" -reportoutputpath "$env:USERPROFILE\ridestack-wack.xml"
   ```

Build the package you upload without `WINDOWS_CERTIFICATE_FILE`.

## Configuration notes

- Forge config: [`forge.config.ts`](../forge.config.ts) — icon and Squirrel setup icon point to `resources/ridestack.ico`.
- The installer's entry in Settings › Apps takes its icon from the Squirrel maker's `iconUrl` (`https://ridestack.dev/favicon.ico`), which Squirrel downloads into `%LOCALAPPDATA%\ridestack\app.ico` when it installs or updates; at each start the app puts its own `resources/ridestack.ico` back there (`src/main/squirrel.ts`). The installer's description (also `Setup.exe`'s product name) is the build's, like the Store package's: Service Bus only in 1.0.
- Electron Fuses are enabled (ASAR integrity, cookie encryption, `RunAsNode` disabled). If you add native modules, repackage to refresh ASAR integrity.
- Bump `version` in `package.json` before running `npm run make` so Squirrel produces a new release.

## Troubleshooting

- **`electron-rebuild` fails** — ensure VS Build Tools (C++ workload) and Python are installed, then `npm rebuild`.
- **Squirrel maker fails with a code-signing error** — code signing is not configured; remove any `certificateFile`/`certificatePassword` env vars or add valid ones.
- **Long path errors** — enable Windows long paths: `git config --system core.longpaths true` and set the `LongPathsEnabled` registry key.
- **Antivirus quarantines `Squirrel.exe`** — whitelist the `out/` directory while building.
