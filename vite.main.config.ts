import { defineConfig } from 'vite';
import { enabledFeatures, featureDefines } from './features.config';
import { leaveOutFeatures } from './build/featureModules';

// https://vitejs.dev/config
export default defineConfig(({ mode }) => ({
  // The modules of the features this build lacks are left out (build/featureModules.ts).
  plugins: [leaveOutFeatures(enabledFeatures(mode))],
  define: featureDefines(mode),
  build: {
    rolldownOptions: {
      output: {
        // AMQP's CommonJS modules rely on strict-mode unbound calls keeping `this`
        // undefined. Rolldown's default otherwise changes them to globalThis.
        strict: true,
        // One file, main.cjs: it is what build/bytecode.ts compiles. A dependency's
        // `import()` (proxy-agent-negotiate's optional kerberos) would otherwise move the
        // whole process to a chunk beside it, left as readable JavaScript.
        codeSplitting: false,
      },
    },
    // Maps without a link from the code: kept apart from the package to read
    // error reports' stacks (npm run symbolicate), never shipped.
    sourcemap: 'hidden',
    lib: {
      entry: 'src/main/index.ts',
      formats: ['cjs'],
      fileName: () => 'main.cjs',
    },
  },
}));
