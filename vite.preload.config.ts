import { defineConfig } from 'vite';
import { featureDefines } from './features.config';
import { enabledProtections } from './protection.config';
import { obfuscate } from './build/obfuscate';

// https://vitejs.dev/config
export default defineConfig(({ mode }) => ({
  // The preload is obfuscated like the window (protection.config.ts).
  plugins: enabledProtections(mode).obfuscate ? [obfuscate()] : [],
  define: featureDefines(mode),
  build: {
    rolldownOptions: { output: { strict: true } },
    // See vite.main.config.ts.
    sourcemap: 'hidden',
    lib: {
      entry: 'src/preload/index.ts',
      formats: ['cjs'],
      fileName: () => 'index.cjs',
    },
  },
}));
