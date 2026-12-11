// Reads the stack of an error report back to the sources: each position of the
// built code ("main.js:23544:31", "index-3f2a9c.js:1:48213") becomes the file,
// line and function it came from, using the source maps kept for that version
// (sourcemaps/<version>, see scripts/keep-sourcemaps.mjs).
//
//   npm run symbolicate -- ridestack-error-BR-7F3K2Q.txt
//   npm run symbolicate -- report.txt --maps .vite        (a local build)
//   npm run symbolicate -- report.txt --version 0.2.0
//
// The report is read from the file (or stdin) and printed with its positions
// replaced. No dependency: the maps' mappings are decoded here.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const input = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && !['--maps', '--version'].includes(all[i - 1]));
const report = input ? readFileSync(input, 'utf8') : readFileSync(0, 'utf8');

// The version: given, or the report's "Ridestack 0.2.0 · store" line.
const version = arg('--version') ?? /^\s*Ridestack\s+(\d+\.\d+\.\d+\S*)\s+·/m.exec(report)?.[1];
const mapsDir = arg('--maps') ? path.resolve(arg('--maps')) : version ? path.join(root, 'sourcemaps', version) : undefined;
if (!mapsDir || !existsSync(mapsDir)) {
  console.error(
    mapsDir
      ? `No source maps in ${mapsDir}: they are kept when that version is packaged (npm run package or make).`
      : 'The report doesn’t say its version: pass --version or --maps.',
  );
  process.exit(1);
}

/** Every map under the folder, by the name of the file it maps ("main.js"). */
function findMaps(dir, out = new Map()) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) findMaps(full, out);
    else if (/\.[cm]?js\.map$/.test(name)) out.set(name.slice(0, -'.map'.length), full);
  }
  return out;
}
const mapFiles = findMaps(mapsDir);

const B64 = new Map([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((c, i) => [c, i]));

/** One segment of base 64 VLQ: its numbers. */
function decodeVlq(segment) {
  const values = [];
  let value = 0;
  let shift = 0;
  for (const c of segment) {
    const digit = B64.get(c);
    if (digit === undefined) throw new Error(`Not a source map segment: ${segment}`);
    value += (digit & 31) << shift;
    if (digit & 32) {
      shift += 5;
    } else {
      values.push(value & 1 ? -(value >>> 1) : value >>> 1);
      value = 0;
      shift = 0;
    }
  }
  return values;
}

/** The mappings of a map, per generated line: [column, source, line, column, name] (0-based). */
function decodeMappings(mappings) {
  const lines = [];
  let source = 0;
  let line = 0;
  let column = 0;
  let name = 0;
  for (const text of mappings.split(';')) {
    const segments = [];
    let generated = 0;
    if (text) {
      for (const part of text.split(',')) {
        const v = decodeVlq(part);
        generated += v[0];
        if (v.length < 4) continue;
        source += v[1];
        line += v[2];
        column += v[3];
        if (v.length >= 5) name += v[4];
        segments.push([generated, source, line, column, v.length >= 5 ? name : -1]);
      }
    }
    lines.push(segments);
  }
  return lines;
}

const loaded = new Map();
function mapOf(file) {
  if (loaded.has(file)) return loaded.get(file);
  const mapFile = mapFiles.get(file);
  let map = null;
  if (mapFile) {
    const raw = JSON.parse(readFileSync(mapFile, 'utf8'));
    map = { sources: raw.sources ?? [], names: raw.names ?? [], lines: decodeMappings(raw.mappings ?? '') };
  }
  loaded.set(file, map);
  return map;
}

/** "../../src/main/index.ts" → "src/main/index.ts". */
const tidy = (source) => source.replace(/^(?:\.\.\/)+/, '').replace(/^\/?@fs\//, '');

/** The source position of a built one (1-based, as stacks give them). */
function originalOf(file, line, column) {
  const map = mapOf(file);
  const segments = map?.lines[line - 1];
  if (!segments || segments.length === 0) return null;
  let found = null;
  for (const s of segments) {
    if (s[0] <= column - 1) found = s;
    else break;
  }
  found ??= segments[0];
  return { source: tidy(map.sources[found[1]] ?? '?'), line: found[2] + 1, column: found[3] + 1, name: found[4] >= 0 ? map.names[found[4]] : undefined };
}

let read = 0;
let unknown = 0;
// One pass: a stack frame ("at fn (main.js:1:2)") keeps its shape with the source's
// function name; a bare position (the report's "where") becomes the source's.
const POSITION = /\bat\s+(async\s+)?(?:([^\s(]+)\s+\()?([\w.-]+\.[cm]?js):(\d+):(\d+)\)?|(?<![\w.-])([\w.-]+\.[cm]?js):(\d+):(\d+)/g;
const out = report.replace(POSITION, (match, async, fn, file, line, column, bareFile, bareLine, bareColumn) => {
  const frame = file !== undefined;
  const original = frame
    ? originalOf(file, Number(line), Number(column))
    : originalOf(bareFile, Number(bareLine), Number(bareColumn));
  if (!original) {
    unknown++;
    return match;
  }
  read++;
  const where = `${original.source}:${original.line}:${original.column}`;
  if (!frame) return original.name ? `${where} (${original.name})` : where;
  const name = original.name ?? fn;
  return `at ${async ?? ''}${name ? `${name} (${where})` : where}`;
});

process.stdout.write(out);
console.error(`\n${read} position(s) read back with the maps of ${path.relative(root, mapsDir) || mapsDir}${unknown ? `, ${unknown} not found in them` : ''}.`);
