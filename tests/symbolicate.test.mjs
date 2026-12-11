import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

test('symbolicates both CommonJS bundles and existing JavaScript stacks', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ridestack-symbolicate-'));
  try {
    for (const extension of ['cjs', 'js', 'mjs']) {
      const name = `main.${extension}`;
      writeFileSync(path.join(dir, `${name}.map`), JSON.stringify({
        version: 3, file: name, sources: ['../../src/main/index.ts'],
        names: [], mappings: 'AAAA',
      }));
      const result = spawnSync(process.execPath, ['scripts/symbolicate.mjs', '--maps', dir], {
        input: `at connect (${name}:1:1)\n${name}:1:1\n`, encoding: 'utf8',
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, 'at connect (src/main/index.ts:1:1)\nsrc/main/index.ts:1:1\n');
      assert.match(result.stderr, /2 position\(s\) read back/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
