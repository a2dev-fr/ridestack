import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { MakerMSIX } from '@electron-forge/maker-msix';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { rmSync } from 'node:fs';
import { enabledFeatures } from './features.config';
import { enabledProtections } from './protection.config';
import { compileMainToBytecode } from './build/bytecode';
import { MakerMSIXWithRelay } from './build/msix';
import licenceKey from './src/main/account/licence-key.json';

// The relay AI assistants start (relay/, Rust): built before packaging and
// shipped next to the app's resources (see src/main/mcp/endpoint.ts).
const RELAY = `relay/target/release/ridestack-mcp${process.platform === 'win32' ? '.exe' : ''}`;

// The Service Bus emulator local brokers run (emulator/, a submodule, Rust):
// built and copied to resources/emulator before packaging, shipped as that
// folder (see src/main/brokers/local/paths.ts).
const EMULATOR = 'resources/emulator';

// Windows' own sign-ins for the SQL explorer (winauth/, Rust: Kerberos through SSPI, Entra
// Integrated through the Web Account Manager), shipped next to the app's resources on Windows
// (see src/main/sql/winauth.ts).
const WINAUTH = 'winauth/target/release/ridestack-winauth.exe';

// A packaged build ships only what its features need (features.config.ts): no
// relay without AI assistants, no emulator without local brokers, no winauth without the SQL explorer.
const features = enabledFeatures('production');
const shipsWinauth = features.sql && process.platform === 'win32';

// The scripts that list what a build ships (its bill of materials, its third-party notices)
// take these to add the binaries' Rust crates.
const binaries = [...(features.ai ? ['--relay'] : []), ...(features.localBrokers ? ['--emulator'] : []), ...(shipsWinauth ? ['--winauth'] : [])];

// What the Store package and the installer say Ridestack is: only the brokers this build has
// (package.json's description names them all).
const PACKAGE_DESCRIPTION = features.otherBrokers
  ? 'Desktop client for message brokers: queues, topics and messages.'
  : 'Desktop client for Azure Service Bus: queues, topics and messages.';

// How it protects its code (protection.config.ts): the obfuscation is done by the Vite builds,
// the bytecode here, on the copy of the app being packaged.
const protections = enabledProtections('production');

// Ridestack's identity in the Microsoft Store (Partner Center › Product management › Product
// identity). Not secret, but the package must carry these exact values: Partner Center refuses
// any other. Its package family name is A2DEV.Busrider_g17gw6v3cm0r2, its Store ID 9NP026NQZQ2M.
// The app was called Busrider when the Store gave it this identity, and an identity can't be renamed:
// the name users see is packageDisplayName and appDisplayName below, which must be a product name
// reserved in Partner Center (Product management › Product name).
const STORE_IDENTITY = {
  name: 'A2DEV.Busrider',
  publisher: 'CN=06ACA0E0-52D3-4E0F-A159-D79AF9A27084',
  publisherDisplayName: 'A2DEV',
};

// The Store signs the package itself after certification. A package is signed here only to be
// installed on a test computer, with a certificate whose subject is STORE_IDENTITY.publisher
// (docs/BUILD_WINDOWS.md › Microsoft Store package). The signing tool reads the certificate and
// its password from WINDOWS_CERTIFICATE_FILE and WINDOWS_CERTIFICATE_PASSWORD itself.
const testCertificate = process.env.WINDOWS_CERTIFICATE_FILE;

/**
 * The test certificate's subject must be the package's publisher, or Windows refuses to install
 * it. Read by .NET, so it doesn't depend on Windows' language: the MSIX maker's own check looks
 * for "Subject:" in certutil's output, which a French Windows writes "Objet :" (so the maker is
 * not given the certificate, which would run that check).
 */
function checkTestCertificate(): void {
  if (!process.env.WINDOWS_CERTIFICATE_PASSWORD) {
    throw new Error('WINDOWS_CERTIFICATE_FILE is set: WINDOWS_CERTIFICATE_PASSWORD must hold its password.');
  }
  let subject: string;
  try {
    subject = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        // The password stays in the environment: never on a command line.
        '[System.Security.Cryptography.X509Certificates.X509Certificate2]::new($env:WINDOWS_CERTIFICATE_FILE, $env:WINDOWS_CERTIFICATE_PASSWORD).Subject',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  } catch {
    throw new Error('Cannot open WINDOWS_CERTIFICATE_FILE with WINDOWS_CERTIFICATE_PASSWORD: check the path and the password.');
  }
  if (subject !== STORE_IDENTITY.publisher) {
    throw new Error(`The test certificate is for ${subject}, not ${STORE_IDENTITY.publisher}: Windows would refuse the package.`);
  }
}

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    // What the Vite plugin keeps (the .vite folder), without the source maps:
    // they stay out of the package (postPackage keeps them in sourcemaps/<version>).
    ignore: (file: string) => !!file && (!file.startsWith('/.vite') || file.endsWith('.map')),
    icon: 'resources/ridestack',
    extraResource: [
      'resources/ridestack.ico',
      'resources/ridestack.png',
      ...(features.ai ? [RELAY] : []),
      ...(features.localBrokers ? [EMULATOR] : []),
      ...(shipsWinauth ? [WINAUTH] : []),
    ],
  },
  rebuildConfig: {},
  hooks: {
    // The MSIX maker doesn't replace the package an earlier make left ("dest already exists").
    preMake: async () => {
      rmSync('out/make/msix', { recursive: true, force: true });
      if (testCertificate) checkTestCertificate();
    },
    prePackage: async () => {
      // Without the licence key's public half, no licence could be checked: Pro would never open.
      if (features.accounts && !licenceKey.publicKey) {
        throw new Error('Accounts need the licence public key in src/main/account/licence-key.json (docs/BACKEND.md).');
      }
      if (features.ai) {
        execFileSync('cargo', ['build', '--release', '--manifest-path', 'relay/Cargo.toml'], { stdio: 'inherit' });
      }
      if (features.localBrokers) {
        execFileSync(process.execPath, ['scripts/build-emulator.mjs'], { stdio: 'inherit' });
      }
      if (shipsWinauth) {
        execFileSync('cargo', ['build', '--release', '--manifest-path', 'winauth/Cargo.toml'], { stdio: 'inherit' });
      }
    },
    // The main process compiled to V8 bytecode, before the app is put in its asar.
    packageAfterCopy: async (_config, buildPath, electronVersion, platform, arch) => {
      if (protections.bytecode) compileMainToBytecode(buildPath, { electronVersion, platform, arch });
      // The licences of the packages these bundles hold (read from their source maps, still in
      // .vite), in the app's resources: Settings › About shows them (src/main/notices.ts).
      const notices = path.join(path.dirname(buildPath), 'THIRD-PARTY-NOTICES.txt');
      execFileSync(process.execPath, ['scripts/notices.mjs', '--maps', '.vite', '--out', notices, ...binaries], { stdio: 'inherit' });
    },
    // The source maps of what was just packaged, kept per version to read the
    // stacks of error reports (npm run symbolicate).
    postPackage: async () => {
      execFileSync(process.execPath, ['scripts/keep-sourcemaps.mjs'], { stdio: 'inherit' });
      // Its bill of materials, with the binaries this build ships (SECURITY.md).
      execFileSync(process.execPath, ['scripts/sbom.mjs', ...binaries], { stdio: 'inherit' });
    },
  },
  makers: [
    new MakerSquirrel({
      setupIcon: 'resources/ridestack.ico',
      // The package's description, which Squirrel also gives Setup.exe as its product name.
      description: PACKAGE_DESCRIPTION,
      // The icon of Ridestack's entry in Settings › Apps: Squirrel downloads it when it installs
      // or updates (Electron's otherwise). The app puts its own back at each start
      // (src/main/squirrel.ts), in case the download failed.
      iconUrl: 'https://ridestack.dev/favicon.ico',
    }),
    // The Microsoft Store package (npm run make:store): out/make/msix/x64/Ridestack.msix, its
    // version package.json's with a fourth number, 0 (1.0.0 → 1.0.0.0). Images from resources/msix
    // (npm run store:images); the maker's manifest declares runFullTrust and internetClient, in English.
    // With AI assistants, the manifest also gives the relay its alias, ridestack-mcp.exe (build/msix.ts).
    new (features.ai ? MakerMSIXWithRelay : MakerMSIX)({
      manifestVariables: {
        packageIdentity: STORE_IDENTITY.name,
        publisher: STORE_IDENTITY.publisher,
        publisherDisplayName: STORE_IDENTITY.publisherDisplayName,
        packageDisplayName: 'Ridestack',
        appDisplayName: 'Ridestack',
        packageDescription: PACKAGE_DESCRIPTION,
        packageBackgroundColor: 'transparent',
        // Windows 10 version 1809 (Electron needs Windows 10; 1809 is the oldest still supported, as LTSC 2019).
        packageMinOSVersion: '10.0.17763.0',
        packageMaxOSVersionTested: '10.0.26100.0',
      },
      packageAssets: 'resources/msix',
      windowsKitVersion: '10.0.26100.0',
      sign: !!testCertificate,
    }),
    new MakerZIP({}, ['darwin']),
    new MakerRpm({}),
    new MakerDeb({}),
  ],
  plugins: [
    new VitePlugin({
      // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
      // If you are familiar with Vite configuration, it will look really familiar.
      build: [
        {
          // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
          entry: 'src/main/index.ts',
          config: 'vite.main.config.ts',
          target: 'main',
        },
        {
          entry: 'src/preload/index.ts',
          config: 'vite.preload.config.ts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.ts',
        },
      ],
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
