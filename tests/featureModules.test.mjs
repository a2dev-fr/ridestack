// The modules a build without their feature leaves out, and their stand-ins (build/featureModules.ts).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { featureModules, standInOf, standIns } from '../build/featureModules.ts';

/** The names a module exports (functions, constants, classes). */
const exportsOf = (file) =>
  [...readFileSync(file, 'utf8').matchAll(/^export (?:async )?(?:function|const|class) (\w+)/gm)].map((m) => m[1]).sort();

describe('feature modules', () => {
  it('names a stand-in beside the module', () => {
    assert.equal(standInOf('src/a/b.ts'), 'src/a/b.off.ts');
    assert.equal(standInOf('src/a/Form.tsx'), 'src/a/Form.off.tsx');
  });

  for (const { module, standIn } of featureModules()) {
    it(`${module} has a stand-in with the same exports`, () => {
      assert.ok(existsSync(module), `${module} is missing`);
      assert.ok(existsSync(standIn), `${standIn} is missing`);
      assert.deepEqual(exportsOf(standIn), exportsOf(module));
    });
  }

  it('swaps only the modules of the features a build lacks', () => {
    const all = { ai: true, localBrokers: true, otherBrokers: true, accounts: true, team: true, entra: true, queueStorage: true, storageExplorer: true, sql: true, standby: true, graphql: true };
    assert.equal(standIns(all).size, 0);
    const swapped = standIns({ ...all, otherBrokers: false }, path.resolve('.'));
    assert.ok(swapped.size > 0);
    for (const [module, standIn] of swapped) {
      assert.match(module, /brokers/);
      assert.match(standIn, /\.off\.tsx?$/);
    }
    // Relative to the checkout: its own folder's name may hold the word.
    assert.ok(![...swapped.keys()].some((m) => path.relative(path.resolve('.'), m).includes('entra')));
  });
});
