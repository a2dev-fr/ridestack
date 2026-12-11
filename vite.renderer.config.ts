import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { enabledFeatures, featureDefines } from './features.config';
import { leaveOutFeatures } from './build/featureModules';
import { enabledProtections } from './protection.config';
import { libraryChunks, obfuscate } from './build/obfuscate';

/**
 * Content-Security-Policy of the packaged renderer: only the app's own
 * scripts run, nothing is fetched or framed. Styles allow 'unsafe-inline'
 * because Fluent UI (Griffel) inserts its rules at runtime. Build only: in
 * dev, Vite's React refresh preamble is an inline script.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'ridestack-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
        injectTo: 'head-prepend',
      },
    ],
  };
}

// https://vitejs.dev/config
export default defineConfig(({ mode }) => {
  // Obfuscated, Ridestack's own code goes in a chunk apart from the libraries (protection.config.ts).
  const obfuscated = enabledProtections(mode).obfuscate;
  return {
    // The modules of the features this build lacks are left out (build/featureModules.ts).
    plugins: [leaveOutFeatures(enabledFeatures(mode)), react(), contentSecurityPolicy(), ...(obfuscated ? [obfuscate()] : [])],
    define: featureDefines(mode),
    root: path.join(__dirname, 'src/renderer'),
    base: './',
    build: {
      outDir: path.join(__dirname, '.vite/renderer/main_window'),
      emptyOutDir: true,
      // See vite.main.config.ts.
      sourcemap: 'hidden',
      rolldownOptions: obfuscated ? { output: { codeSplitting: libraryChunks } } : undefined,
    },
  };
});
