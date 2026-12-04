// copyIfChanged (src/main/copyIfChanged.ts): how an installed build puts its icon back in
// Squirrel's app.ico (src/main/squirrel.ts).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { copyIfChanged } from '../src/main/copyIfChanged.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'ridestack-copy-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const source = path.join(dir, 'ridestack.ico');
writeFileSync(source, Buffer.from([0, 0, 1, 0, 9, 0]));

describe('copyIfChanged', () => {
  it('writes a missing target', async () => {
    const target = path.join(dir, 'missing.ico');
    assert.equal(await copyIfChanged(source, target), true);
    assert.deepEqual(readFileSync(target), readFileSync(source));
  });

  it('replaces a different target (the icon Squirrel downloaded)', async () => {
    const target = path.join(dir, 'electron.ico');
    writeFileSync(target, 'Electron icon');
    assert.equal(await copyIfChanged(source, target), true);
    assert.deepEqual(readFileSync(target), readFileSync(source));
  });

  it('leaves an identical target alone', async () => {
    const target = path.join(dir, 'same.ico');
    writeFileSync(target, readFileSync(source));
    const before = statSync(target).mtimeMs;
    assert.equal(await copyIfChanged(source, target), false);
    assert.equal(statSync(target).mtimeMs, before);
  });

  it('fails when the source is missing', async () => {
    await assert.rejects(copyIfChanged(path.join(dir, 'none.ico'), path.join(dir, 'x.ico')));
  });
});
