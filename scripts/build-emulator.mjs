// Builds the Ridestack emulator (the emulator/ submodule, Rust) and copies it
// to resources/emulator with its version, where the app finds it in
// development and where packaging takes it from (forge.config.ts).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = path.join(root, 'emulator', 'Cargo.toml');
if (!existsSync(manifest)) {
  console.error('The emulator sources are missing: run `git submodule update --init emulator`.');
  process.exit(1);
}

execFileSync('cargo', ['build', '--release', '--locked', '--manifest-path', manifest], { stdio: 'inherit' });

const exe = process.platform === 'win32' ? 'busrider-emulator.exe' : 'busrider-emulator';
const out = path.join(root, 'resources', 'emulator');
mkdirSync(out, { recursive: true });
const built = path.join(root, 'emulator', 'target', 'release', exe);
const target = path.join(out, exe);
// Copies moved aside earlier, once their emulator has stopped.
for (const name of readdirSync(out)) {
  if (name.endsWith('.old')) rmSync(path.join(out, name), { force: true });
}
if (!existsSync(target) || !readFileSync(target).equals(readFileSync(built))) {
  try {
    copyFileSync(built, target);
  } catch {
    // A local broker runs this copy (Windows won't overwrite it): it can be renamed, not replaced.
    renameSync(target, `${target}.${Date.now()}.old`);
    copyFileSync(built, target);
  }
}

const version = /^version\s*=\s*"([^"]+)"/m.exec(readFileSync(manifest, 'utf8'))?.[1] ?? '';
writeFileSync(path.join(out, 'version.txt'), `${version}\n`);
console.log(`Ridestack emulator ${version} copied to ${path.relative(root, out)}`);
