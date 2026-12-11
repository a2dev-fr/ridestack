import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { bringFormerFolder, hasAppData } from '../src/main/legacyData.ts';

let root;
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'ridestack-legacy-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const former = () => path.join(root, 'Busrider');
const current = () => path.join(root, 'Ridestack');

function put(dir, name, text = name) {
  const file = path.join(dir, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

describe('the data folder of the former name', () => {
  it('has nothing to bring when the former folder is missing or holds no data', () => {
    assert.equal(bringFormerFolder(former(), current()), 'none');
    mkdirSync(former());
    put(former(), 'logs/old.log');
    assert.equal(hasAppData(former()), false);
    assert.equal(bringFormerFolder(former(), current()), 'none');
    assert.equal(existsSync(current()), false);
  });

  it('moves the folder when the new name has none yet', () => {
    put(former(), 'Local State', 'key');
    put(former(), 'connections.json', '[{"id":1}]');
    put(former(), 'local/broker-1/emulator-state.bin', 'messages');
    assert.equal(bringFormerFolder(former(), current()), 'moved');
    assert.equal(readFileSync(path.join(current(), 'connections.json'), 'utf8'), '[{"id":1}]');
    assert.equal(readFileSync(path.join(current(), 'local/broker-1/emulator-state.bin'), 'utf8'), 'messages');
    assert.equal(existsSync(former()), false);
  });

  it('moves the folder into the empty one Electron makes before the app runs', () => {
    put(former(), 'Local State', 'key');
    put(former(), 'connections.json', '[{"id":1}]');
    mkdirSync(current());
    assert.equal(bringFormerFolder(former(), current()), 'moved');
    assert.equal(readFileSync(path.join(current(), 'connections.json'), 'utf8'), '[{"id":1}]');
    assert.equal(existsSync(former()), false);
  });

  it('leaves a folder the app already used under the new name', () => {
    put(former(), 'connections.json', 'former');
    put(current(), 'connections.json', 'current');
    assert.equal(bringFormerFolder(former(), current()), 'none');
    assert.equal(readFileSync(path.join(current(), 'connections.json'), 'utf8'), 'current');
    assert.equal(readFileSync(path.join(former(), 'connections.json'), 'utf8'), 'former');
  });

  it('copies into a folder Chromium made first, keeping what it holds', () => {
    put(former(), 'Local State', 'key');
    put(former(), 'connections.json', 'former');
    put(current(), 'logs/new.log', 'new');
    assert.equal(bringFormerFolder(former(), current()), 'copied');
    assert.equal(readFileSync(path.join(current(), 'connections.json'), 'utf8'), 'former');
    assert.equal(readFileSync(path.join(current(), 'logs/new.log'), 'utf8'), 'new');
    assert.equal(existsSync(path.join(former(), 'connections.json')), true, 'a copy leaves the original');
    assert.equal(existsSync(`${current()}.migrating`), false, 'no staging folder is left');
  });

  it('copies the data, not what Chromium rebuilds or what a running process holds', () => {
    put(former(), 'Local State', 'key');
    put(former(), 'Cache/data_0', 'cache');
    put(former(), 'GPUCache/index', 'gpu');
    put(former(), 'Local Storage/leveldb/LOCK', '');
    put(former(), 'Local Storage/leveldb/000003.log', 'settings');
    put(former(), 'local/broker-1/Cache/kept.txt', 'a broker folder may have any name');
    put(current(), 'logs/new.log', 'a folder with something in it is copied into, not replaced');
    assert.equal(bringFormerFolder(former(), current()), 'copied');
    assert.equal(existsSync(path.join(current(), 'Cache')), false);
    assert.equal(existsSync(path.join(current(), 'GPUCache')), false);
    assert.equal(existsSync(path.join(current(), 'Local Storage/leveldb/LOCK')), false);
    assert.equal(readFileSync(path.join(current(), 'Local Storage/leveldb/000003.log'), 'utf8'), 'settings');
    assert.equal(existsSync(path.join(current(), 'local/broker-1/Cache/kept.txt')), true, 'only the top-level caches are skipped');
  });

  it('fails without touching the former folder or leaving a half copy', () => {
    put(former(), 'connections.json', 'former');
    writeFileSync(current(), 'a file where the folder should go');
    assert.equal(bringFormerFolder(former(), current()), 'failed');
    assert.equal(readFileSync(path.join(former(), 'connections.json'), 'utf8'), 'former');
    assert.equal(existsSync(`${current()}.migrating`), false);
  });

  it('does nothing when both names are the same folder', () => {
    put(former(), 'connections.json');
    assert.equal(bringFormerFolder(former(), former().toUpperCase()), 'none');
    assert.equal(existsSync(path.join(former(), 'connections.json')), true);
  });
});
