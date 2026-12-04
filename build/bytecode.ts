// Compiles the main process to V8 bytecode in a packaged build (protection.config.ts).
//
// main.cjs becomes main.jsc, compiled with every function in it by the Electron the app ships
// with, run as Node (build/compile-bytecode.cjs), and main.cjs a short loader that runs it. V8
// checks bytecode against its source by the source's length only, so the loader gives it a
// stand-in: spaces, with main.cjs's line breaks where they were. Stacks keep the lines and
// columns of main.cjs, which npm run symbolicate reads with main.cjs.map as before.
//
// Bytecode is bound to the version of Electron, the platform and the architecture: a build for
// another one than this computer's is refused.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

/** CommonJS's wrapper, on a line of its own: main.cjs's lines stay theirs (lineOffset -1). */
const HEAD = '(function (exports, require, module, __filename, __dirname) {\n';
const TAIL = '\n});';

/** Where V8's code cache header keeps the hash of the flags it was made with. */
const FLAG_HASH = 12;

const COMPILER = path.resolve('build', 'compile-bytecode.cjs');

/**
 * The Electron of node_modules: the binary `require('electron')` gives in Node, and its version.
 * Since Electron 42 npm install no longer downloads the binary: requiring the package does, once.
 */
function localElectron(): { binary: string; version: string } {
  const dir = path.resolve('node_modules', 'electron');
  const { version } = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version: string };
  const binary = createRequire(path.join(dir, 'package.json'))('./index.js') as string;
  return { binary, version };
}

/**
 * The line breaks of a source: the number of characters before each and its character code,
 * then the characters after the last one ([n, code, n, code, …, n]).
 */
function lineBreaks(source: string): number[] {
  const shape: number[] = [];
  let start = 0;
  for (const match of source.matchAll(/[\n\r\u2028\u2029]/g)) {
    shape.push(match.index - start, match[0].charCodeAt(0));
    start = match.index + 1;
  }
  shape.push(source.length - start);
  return shape;
}

/** main.cjs once compiled: it runs main.jsc in its place, with its require, module and paths. */
function loader(shape: number[]): string {
  return `'use strict';
// Ridestack's main process, compiled to V8 bytecode (main.jsc): this loader runs it.
const fs = require('fs');
const path = require('path');
const v8 = require('v8');
const vm = require('vm');

// The bytecode holds no source to compile a function again from: V8 must keep it.
v8.setFlagsFromString('--no-flush-bytecode');

const bytecode = fs.readFileSync(path.join(__dirname, 'main.jsc'));
// V8 takes bytecode made with the flags it runs with: this process's replace those of Electron
// run as Node, which compiled it.
new vm.Script('').createCachedData().copy(bytecode, ${FLAG_HASH}, ${FLAG_HASH}, ${FLAG_HASH + 4});

// A stand-in for the source, of its length and with its line breaks: stacks keep main.cjs's
// lines and columns.
const shape = ${JSON.stringify(shape)};
let source = '';
for (let i = 0; i < shape.length; i += 2) {
  source += ' '.repeat(shape[i]) + (i + 1 < shape.length ? String.fromCharCode(shape[i + 1]) : '');
}
const script = new vm.Script(source, { filename: __filename, lineOffset: -1, cachedData: bytecode });
if (script.cachedDataRejected) throw new Error('The main process was compiled for another version of Electron.');
script.runInThisContext().call(exports, exports, require, module, __filename, __dirname);
`;
}

/** Compiles `.vite/build/main.cjs` of a package being built (Forge's packageAfterCopy). */
export function compileMainToBytecode(
  buildPath: string,
  target: { electronVersion: string; platform: string; arch: string },
): void {
  if (target.platform !== process.platform || target.arch !== process.arch) {
    throw new Error(
      `V8 bytecode is compiled by the Electron of this computer (${process.platform}-${process.arch}), not for ` +
        `${target.platform}-${target.arch}: package there, or without bytecode (RIDESTACK_PROTECT=obfuscate).`,
    );
  }
  const electron = localElectron();
  if (electron.version !== target.electronVersion) {
    throw new Error(`V8 bytecode needs Electron ${target.electronVersion} in node_modules, not ${electron.version}: run npm ci.`);
  }

  const dir = path.join(buildPath, '.vite', 'build');
  const main = path.join(dir, 'main.cjs');
  const compiled = path.join(dir, 'main.jsc');
  const code = readFileSync(main, 'utf8');
  // Only main.cjs is compiled: code in a chunk beside it would ship as readable JavaScript
  // (a dependency's `import()` once moved the whole process there, vite.main.config.ts).
  const chunk = /\brequire\(\s*["']\.{1,2}\/[^"']+["']\s*\)/.exec(code);
  if (chunk) {
    throw new Error(
      `V8 bytecode: main.cjs loads another file of the build (${chunk[0]}), which would not be compiled. ` +
        'The main process must be bundled in one file (codeSplitting: false in vite.main.config.ts).',
    );
  }
  const source = HEAD + code + TAIL;
  const work = mkdtempSync(path.join(os.tmpdir(), 'ridestack-bytecode-'));
  try {
    const wrapped = path.join(work, 'main.cjs');
    writeFileSync(wrapped, source);
    const run = (...args: string[]) =>
      execFileSync(electron.binary, [COMPILER, ...args], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: 'inherit',
      });
    run('compile', wrapped, compiled);
    run('check', compiled, wrapped);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  writeFileSync(main, loader(lineBreaks(source)));
}
