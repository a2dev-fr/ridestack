// Keeps the source maps of the build just packaged in sourcemaps/<version>/
// (ignored by git), to read the stacks of error reports later (npm run
// symbolicate). The package itself ships no map (forge.config.ts ignores them).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const built = path.join(root, '.vite');
const out = path.join(root, 'sourcemaps', version);

/** Every .map under a folder, with its path relative to it. */
function maps(dir, base = dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return maps(full, base);
    return name.endsWith('.map') ? [path.relative(base, full)] : [];
  });
}

const found = maps(built);
if (found.length === 0) {
  console.warn('No source map under .vite: the error reports of this build can’t be read back.');
  process.exit(0);
}
rmSync(out, { recursive: true, force: true });
for (const rel of found) {
  mkdirSync(path.dirname(path.join(out, rel)), { recursive: true });
  copyFileSync(path.join(built, rel), path.join(out, rel));
}
console.log(`Kept ${found.length} source map(s) of ${version} in ${path.relative(root, out)}.`);
