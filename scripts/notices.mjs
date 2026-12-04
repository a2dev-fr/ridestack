// The third-party notices of a build: the licence and copyright notice of every open-source
// package Ridestack ships, as their licences require. Settings › About shows the file.
//
//   node scripts/notices.mjs [--maps <dir>] [--out <file>] [--relay] [--emulator]
//
// - The npm packages are those the bundles hold, read from the build's source maps: a package a
//   build leaves out (a feature that is off, code nothing imports) is not listed.
//   --maps: the folder of the maps, `sourcemaps/<version>` by default (the last packaged build);
//   forge.config.ts passes `.vite`, the build being packaged.
// - Electron, which Ridestack runs on. Chromium's own notices ship next to Ridestack.exe
//   (LICENSES.chromium.html, written by Electron's packager).
// - With --relay / --emulator, the Rust crates of the AI assistants' relay and of the local
//   brokers' emulator, when the build ships them.
//
// --out: `out/THIRD-PARTY-NOTICES.txt` by default, where a development build reads it;
// forge.config.ts writes it in the packaged app's resources.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** LICENSE, LICENCE.md, LICENSE-MIT, COPYING, NOTICE (Apache-2.0 asks to pass it on)… */
const LICENCE_FILE = /^(licen[cs]e|copying|notice)([-_.].*)?$/i;

const RULE = '='.repeat(80);
const THIN = '-'.repeat(80);

/**
 * The package a source of a map comes from: "node_modules/@azure/core-amqp" for
 * "../../node_modules/@azure/core-amqp/dist/esm/index.js", the innermost one when packages are
 * nested. Null for Ridestack's own code.
 */
export function packageDirOf(source) {
  const parts = source.replace(/\\/g, '/').split('/');
  const first = parts.indexOf('node_modules');
  if (first < 0) return null;
  let end = -1;
  for (let i = first; i < parts.length - 1; i++) {
    if (parts[i] !== 'node_modules') continue;
    end = parts[i + 1].startsWith('@') ? i + 2 : i + 1;
  }
  return end > first && end < parts.length ? parts.slice(first, end + 1).join('/') : null;
}

/** "MIT", "(MIT OR Apache-2.0)": package.json's `license`, or its old `licenses` list. */
export function licenceOf(pkg) {
  const one = (l) => (typeof l === 'string' ? l : l?.type);
  if (pkg.license) return one(pkg.license) ?? 'Unknown';
  if (Array.isArray(pkg.licenses) && pkg.licenses.length > 0) {
    const all = pkg.licenses.map(one).filter(Boolean);
    return all.length > 1 ? `(${all.join(' OR ')})` : all[0] ?? 'Unknown';
  }
  return 'Unknown';
}

/** Where a package lives, as a web address: "git+https://github.com/x/y.git" → "https://github.com/x/y". */
export function homeOf(pkg) {
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  if (repo) {
    const github = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(repo);
    if (github) return `https://github.com/${github[1]}`;
    return repo.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://').replace(/\.git$/, '');
  }
  return pkg.homepage ?? '';
}

/** Every .map under a folder. */
function mapsUnder(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return mapsUnder(full);
    return name.endsWith('.map') ? [full] : [];
  });
}

/** The licence texts of a folder, each under its file name when there are several. */
function licenceTexts(dir, extra = []) {
  const names = readdirSync(dir).filter((n) => LICENCE_FILE.test(n) && statSync(path.join(dir, n)).isFile());
  for (const e of extra) if (e && !names.includes(e) && existsSync(path.join(dir, e))) names.push(e);
  names.sort((a, b) => a.localeCompare(b));
  return names.map((name) => ({
    name,
    text: readFileSync(path.join(dir, name), 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim(),
  }));
}

/** The npm packages the maps' sources come from, by name and version. */
function npmEntries(mapsDir) {
  const maps = mapsUnder(mapsDir);
  if (maps.length === 0) throw new Error(`No source map under ${path.relative(root, mapsDir) || mapsDir}: build Ridestack first.`);
  const dirs = new Set();
  for (const file of maps) {
    for (const source of JSON.parse(readFileSync(file, 'utf8')).sources ?? []) {
      const dir = packageDirOf(source);
      if (dir) dirs.add(dir);
    }
  }
  const entries = new Map();
  for (const rel of dirs) {
    const dir = path.join(root, rel);
    const file = path.join(dir, 'package.json');
    if (!existsSync(file)) throw new Error(`${rel} is in the build but not in node_modules: run npm ci.`);
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    const key = `${pkg.name}@${pkg.version}`;
    if (entries.has(key)) continue;
    entries.set(key, { name: pkg.name, version: pkg.version, licence: licenceOf(pkg), home: homeOf(pkg), author: authorOf(pkg), texts: licenceTexts(dir) });
  }
  return [...entries.values()];
}

/** "Jane Doe": the author package.json names, for a package that ships no licence file. */
function authorOf(pkg) {
  const a = pkg.author;
  if (!a) return '';
  return typeof a === 'string' ? a.replace(/\s*[<(].*$/, '').trim() : (a.name ?? '');
}

/** Electron itself (MIT). */
function electronEntry() {
  const dir = path.join(root, 'node_modules', 'electron');
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  return {
    name: 'electron',
    version: pkg.version,
    licence: licenceOf(pkg),
    home: homeOf(pkg),
    author: authorOf(pkg),
    texts: licenceTexts(dir),
    note: 'Chromium, Node.js and the other parts of Electron list their own licenses in LICENSES.chromium.html, next to Ridestack.exe.',
  };
}

/** The crates a Rust program is built from (cargo metadata, this computer's platform), its own left out. */
function cargoEntries(manifest, program) {
  if (!existsSync(path.join(root, manifest))) throw new Error(`${manifest} is missing: ${program}'s crates can't be listed.`);
  const host = /^host:\s*(\S+)/m.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))?.[1];
  const meta = JSON.parse(
    execFileSync(
      'cargo',
      ['metadata', '--format-version', '1', '--locked', '--manifest-path', manifest, ...(host ? ['--filter-platform', host] : [])],
      { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    ),
  );
  const used = new Set(meta.resolve?.nodes.map((n) => n.id) ?? meta.packages.map((p) => p.id));
  return meta.packages
    .filter((p) => used.has(p.id) && p.source)
    .map((p) => ({
      name: `${p.name} (Rust crate, ${program})`,
      version: p.version,
      licence: p.license ?? (p.license_file ? 'See its license file' : 'Unknown'),
      home: p.repository ?? p.homepage ?? '',
      author: (p.authors ?? []).map((a) => a.replace(/\s*<.*$/, '')).join(', '),
      texts: licenceTexts(path.dirname(p.manifest_path), [p.license_file]),
    }));
}

/** The usual text of the licences a package may name without shipping their file. */
const STANDARD_TEXTS = {
  MIT: (holder) => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`,
  ISC: (holder) => `ISC License

Copyright (c) ${holder}

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`,
};

/** What stands for the licence file of a package that ships none: its licence's usual text. */
export function missingLicenceText(e) {
  const standard = STANDARD_TEXTS[e.licence];
  const said = `The package ships no license file: its package.json names the ${e.licence} license`;
  if (!standard) return `${said}${e.author ? `, by ${e.author}` : ''}.`;
  return `${said}, whose text is:\n\n${standard(e.author || `the authors of ${e.name}`)}`;
}

/** One package's part of the file. */
function section(e) {
  const head = [`${e.name} ${e.version}`, [e.licence, e.home].filter(Boolean).join(' · ')];
  const body =
    e.texts.length === 0
      ? [missingLicenceText(e)]
      : e.texts.length === 1
        ? [e.texts[0].text]
        : e.texts.map((t) => `${t.name}\n\n${t.text}`);
  return [RULE, ...head, ...(e.note ? [e.note] : []), THIN, body.join(`\n\n${THIN}\n\n`)].join('\n');
}

/** The whole file. */
export function noticesText(version, entries) {
  const intro = [
    `Ridestack ${version}: third-party notices`,
    '',
    'Ridestack is built with the open-source software below. Each part keeps its own license,',
    'whose text follows its name.',
  ].join('\n');
  return `${[intro, ...entries.map(section)].join('\n\n')}\n`;
}

function main() {
  const args = process.argv.slice(2);
  const value = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const mapsDir = path.resolve(root, value('--maps') ?? path.join('sourcemaps', version));
  const out = path.resolve(root, value('--out') ?? path.join('out', 'THIRD-PARTY-NOTICES.txt'));

  const npm = npmEntries(mapsDir).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const crates = [
    ...(args.includes('--relay') ? cargoEntries('relay/Cargo.toml', 'ridestack-mcp') : []),
    ...(args.includes('--emulator') ? cargoEntries('emulator/Cargo.toml', 'busrider-emulator') : []),
    ...(args.includes('--winauth') ? cargoEntries('winauth/Cargo.toml', 'ridestack-winauth') : []),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const entries = [electronEntry(), ...npm, ...crates];

  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, noticesText(version, entries));
  const bare = entries.filter((e) => e.texts.length === 0).map((e) => `${e.name}@${e.version}`);
  console.log(`Notices of ${version}: ${entries.length} packages in ${path.relative(root, out) || out}.`);
  if (bare.length > 0) console.log(`No license file in ${bare.length}: ${bare.join(', ')}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
