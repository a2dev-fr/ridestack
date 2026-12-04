// The software bill of materials of a version (CycloneDX 1.5, JSON): what Ridestack ships, for
// the Cyber Resilience Act and for anyone checking a published vulnerability against a release.
// Written to sbom/<version>/ridestack.cdx.json (ignored by git: archive it with the release).
//
//   node scripts/sbom.mjs [--relay] [--emulator]
//
// - The npm packages the bundles are built from (production dependencies, from package-lock.json).
// - Electron, which a packaged build runs on, with its Chromium and Node versions.
// - With --relay / --emulator, the Rust crates of the AI assistants' relay and of the local
//   brokers' emulator (cargo metadata, for this computer's platform): forge.config.ts passes
//   them when the build ships those binaries.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const args = new Set(process.argv.slice(2));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

/** npm's own SBOM of the production dependencies, without touching the network. */
function npmBom() {
  const out = execFileSync(npm, ['sbom', '--sbom-format', 'cyclonedx', '--omit', 'dev', '--package-lock-only'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32',
  });
  return JSON.parse(out);
}

/** Electron as the app's framework, with the Chromium and Node it carries (read from its binary). */
function electronComponents() {
  const dir = path.join(root, 'node_modules', 'electron');
  const { version } = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const electron = {
    'bom-ref': `electron@${version}`,
    type: 'framework',
    name: 'electron',
    version,
    scope: 'required',
    purl: `pkg:npm/electron@${version}`,
    licenses: [{ license: { id: 'MIT' } }],
  };
  const parts = [electron];
  try {
    // Requiring the package gives its binary (and downloads it once, since Electron 42).
    const binary = execFileSync(process.execPath, ['-p', `require(${JSON.stringify(dir)})`], { encoding: 'utf8' }).trim();
    const versions = JSON.parse(
      execFileSync(binary, ['-p', 'JSON.stringify(process.versions)'], {
        encoding: 'utf8',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      }),
    );
    parts.push(
      { 'bom-ref': `chromium@${versions.chrome}`, type: 'library', name: 'chromium', version: versions.chrome, scope: 'required', purl: `pkg:generic/chromium@${versions.chrome}` },
      { 'bom-ref': `node@${versions.node}`, type: 'library', name: 'node', version: versions.node, scope: 'required', purl: `pkg:generic/nodejs@${versions.node}` },
    );
  } catch (err) {
    console.warn(`SBOM: Electron's Chromium and Node versions could not be read (${err.message}).`);
  }
  return parts;
}

/** The crates of a Rust program, for the platform this computer builds for. */
function cargoComponents(manifest, program) {
  if (!existsSync(path.join(root, manifest))) {
    throw new Error(`${manifest} is missing: the SBOM can't list ${program}'s crates.`);
  }
  const host = /^host:\s*(\S+)/m.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))?.[1];
  const meta = JSON.parse(
    execFileSync(
      'cargo',
      ['metadata', '--format-version', '1', '--locked', '--manifest-path', manifest, ...(host ? ['--filter-platform', host] : [])],
      { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    ),
  );
  // Only what the build resolves (not every optional crate of the lock file).
  const used = new Set(meta.resolve?.nodes.map((n) => n.id) ?? meta.packages.map((p) => p.id));
  return meta.packages
    .filter((p) => used.has(p.id))
    .map((p) => ({
      'bom-ref': `${program}:${p.name}@${p.version}`,
      type: p.source ? 'library' : 'application',
      name: p.name,
      version: p.version,
      scope: 'required',
      purl: p.source ? `pkg:cargo/${p.name}@${p.version}` : undefined,
      licenses: p.license ? [{ expression: p.license }] : undefined,
      properties: [{ name: 'ridestack:program', value: program }],
    }));
}

const bom = npmBom();
// npm names the app after its folder (a worktree's, say): it is Ridestack, an application.
Object.assign(bom.metadata.component, { name: pkg.name, type: 'application', 'bom-ref': `${pkg.name}@${pkg.version}` });
bom.metadata.lifecycles = [{ phase: 'build' }];
bom.metadata.supplier = { name: 'A2DEV', url: ['https://ridestack.dev'] };
bom.components.push(...electronComponents());
if (args.has('--relay')) bom.components.push(...cargoComponents('relay/Cargo.toml', 'ridestack-mcp'));
if (args.has('--emulator')) bom.components.push(...cargoComponents('emulator/Cargo.toml', 'busrider-emulator'));
if (args.has('--winauth')) bom.components.push(...cargoComponents('winauth/Cargo.toml', 'ridestack-winauth'));

const out = path.join(root, 'sbom', pkg.version);
mkdirSync(out, { recursive: true });
const file = path.join(out, 'ridestack.cdx.json');
writeFileSync(file, `${JSON.stringify(bom, null, 2)}\n`);
console.log(`SBOM of ${pkg.version}: ${bom.components.length} components in ${path.relative(root, file)}.`);
