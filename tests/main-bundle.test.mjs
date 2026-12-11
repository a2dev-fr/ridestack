import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { builtinModules, createRequire } from 'node:module';
import { build } from 'vite';

const require = createRequire(import.meta.url);

test('the main bundle preserves strict CommonJS semantics used by AMQP', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ridestack-amqp-bundle-'));
  try {
    const entry = path.join(dir, 'probe.js');
    writeFileSync(entry, `
      import { Connection } from ${JSON.stringify(require.resolve('rhea-promise').replaceAll('\\', '/'))};
      const connection = new Connection({ id: 'strict-mode-probe' });
      export const fallback = connection._connection.get_option('probe', 'preserved');
    `);
    await build({
      configFile: 'vite.main.config.ts', logLevel: 'silent',
      build: {
        outDir: path.join(dir, 'out'), minify: false, sourcemap: false,
        lib: { entry, formats: ['cjs'], fileName: () => 'probe.cjs' },
        rolldownOptions: { external: [...builtinModules, ...builtinModules.map((m) => `node:${m}`)] },
      },
    });
    assert.equal(require(path.join(dir, 'out', 'probe.cjs')).fallback, 'preserved');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
