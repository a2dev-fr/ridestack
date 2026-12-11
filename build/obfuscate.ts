// Obfuscation of the window's code and the preload in a packaged build (protection.config.ts).
import type { Plugin } from 'vite';
import { obfuscate as obfuscateCode, type ObfuscatorOptions } from 'javascript-obfuscator';

/** A module of the libraries, which `libraryChunk` keeps apart. */
const isLibrary = (id: string): boolean => /[\\/]node_modules[\\/]/.test(id);

/** Ridestack's own code: not a library, nor one of Vite's helpers (`\0…`). */
const isOwnCode = (id: string): boolean => !id.startsWith('\0') && !isLibrary(id);

/**
 * What javascript-obfuscator does: the strings move to an encoded array, the names become
 * meaningless. Nothing that slows the window down much or breaks it: no control flow
 * flattening, no dead code, no self-defending or debugger traps; and no code built at run time
 * ('browser-no-eval'), which the window's Content-Security-Policy refuses.
 */
const OPTIONS: ObfuscatorOptions = {
  target: 'browser-no-eval',
  // The same code gives the same output: the maps kept for a version (sourcemaps/<version>) fit
  // every build of it (Store, installer), and so do the error signatures of the statistics.
  seed: 'ridestack',
  compact: true,
  simplify: true,
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  stringArray: true,
  stringArrayThreshold: 1,
  stringArrayEncoding: ['base64'],
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayIndexShift: true,
  stringArrayWrappersCount: 1,
  stringArrayWrappersType: 'variable',
  // A chunk's file name is a placeholder until the bundle is written ("./StorageWorkspace-!~{003}~.js"
  // in a dynamic import): in the string array, the bundler can't find it to put the hash in, and
  // the import fails in the packaged app. Such strings stay as they are.
  reservedStrings: ['!~\\{[0-9a-z]+\\}~'],
  splitStrings: false,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  numbersToExpressions: false,
  transformObjectKeys: false,
  unicodeEscapeSequence: false,
  selfDefending: false,
  debugProtection: false,
  disableConsoleOutput: false,
  sourceMap: true,
  sourceMapMode: 'separate',
};

/**
 * Obfuscates the chunks that hold Ridestack's own code. It runs last, on the finished chunk:
 * after the bundler has dropped the code of the features left out (features.config.ts) and Vite
 * has minified it. Its source map is chained to Vite's, so the maps still lead to the sources.
 */
export function obfuscate(): Plugin {
  return {
    name: 'ridestack-obfuscate',
    apply: 'build',
    renderChunk: {
      order: 'post',
      handler(code, chunk) {
        if (!Object.keys(chunk.modules).some(isOwnCode)) return null;
        const result = obfuscateCode(code, { ...OPTIONS, inputFileName: chunk.fileName });
        return { code: result.getObfuscatedCode(), map: result.getSourceMap() };
      },
    },
  };
}

/**
 * Vite 8/Rolldown keeps the libraries in a chunk of their own, left as they are. pdf.js goes in
 * one apart, loaded with the first PDF a blob panel shows (the libs chunk loads with the window).
 */
export const libraryChunks = {
  groups: [
    { name: 'pdfjs', test: /[\\/]node_modules[\\/]pdfjs-dist[\\/]/, priority: 1 },
    { name: 'libs', test: isLibrary },
  ],
};
