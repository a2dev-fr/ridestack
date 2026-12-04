// Compiles a script to V8 bytecode, run by Electron as Node (ELECTRON_RUN_AS_NODE=1) so that the
// bytecode is that of the V8 the app ships with (build/bytecode.ts):
//
//   electron compile-bytecode.cjs compile <source.js> <out.jsc>   every function of the script
//   electron compile-bytecode.cjs check <out.jsc> <source.js>     taken by another process, as the loader does
'use strict';
const fs = require('node:fs');
const v8 = require('node:v8');
const vm = require('node:vm');

// Where V8's code cache header keeps the hash of the source (its length) and that of the flags.
const SOURCE_HASH = 8;
const FLAG_HASH = 12;

const [mode, first, second] = process.argv.slice(2);

if (mode === 'compile') {
  // Every function compiled now, and kept: the bytecode carries no source to compile one later.
  v8.setFlagsFromString('--no-lazy');
  v8.setFlagsFromString('--no-flush-bytecode');
  const script = new vm.Script(fs.readFileSync(first, 'utf8'), { filename: 'main.cjs' });
  fs.writeFileSync(second, script.createCachedData());
} else if (mode === 'check') {
  // This process runs with other flags than the one that compiled, like the app.
  const bytecode = fs.readFileSync(first);
  const source = fs.readFileSync(second, 'utf8');
  if (bytecode.readUInt32LE(SOURCE_HASH) !== source.length) {
    console.error('The V8 code cache header has changed: build/bytecode.ts no longer knows where its hashes are.');
    process.exit(1);
  }
  new vm.Script('').createCachedData().copy(bytecode, FLAG_HASH, FLAG_HASH, FLAG_HASH + 4);
  const standIn = source.replace(/[^\n\r\u2028\u2029]/g, ' ');
  const script = new vm.Script(standIn, { filename: 'main.cjs', lineOffset: -1, cachedData: bytecode });
  if (script.cachedDataRejected) {
    console.error('V8 refuses the bytecode it has just compiled.');
    process.exit(1);
  }
} else {
  console.error(`Unknown mode ${mode}: compile or check.`);
  process.exit(1);
}
