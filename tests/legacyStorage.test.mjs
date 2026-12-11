import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { currentKey, isAppMarker, moveFormerKeys } from '../src/renderer/legacyStorage.ts';

/** localStorage, on a Map. */
function storage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe('the keys of the former name', () => {
  it('names the key under the current name', () => {
    assert.equal(currentKey('busrider.settings'), 'ridestack.settings');
    assert.equal(currentKey('busrider.favorites.sb://x/'), 'ridestack.favorites.sb://x/');
    assert.equal(currentKey('ridestack.settings'), 'ridestack.settings');
    assert.equal(currentKey('theme'), 'theme');
    assert.equal(currentKey('xbusrider.settings'), 'xbusrider.settings');
  });

  it('moves every busrider.* entry and nothing else', () => {
    const s = storage({ 'busrider.settings': '{"a":1}', 'busrider.sidebarWidth': '320', other: 'x' });
    assert.equal(moveFormerKeys(s), 2);
    assert.deepEqual(Object.fromEntries(s.map), { 'ridestack.settings': '{"a":1}', 'ridestack.sidebarWidth': '320', other: 'x' });
  });

  it('keeps the newer entry when both names have one, and drops the former', () => {
    const s = storage({ 'busrider.settings': 'old', 'ridestack.settings': 'new' });
    assert.equal(moveFormerKeys(s), 0);
    assert.deepEqual(Object.fromEntries(s.map), { 'ridestack.settings': 'new' });
  });

  it('has nothing to do the second time', () => {
    const s = storage({ 'busrider.settings': 'old' });
    assert.equal(moveFormerKeys(s), 1);
    assert.equal(moveFormerKeys(s), 0);
    assert.equal(s.getItem('ridestack.settings'), 'old');
  });

  it('reads the marker of a file saved under either name', () => {
    assert.equal(isAppMarker('ridestack'), true);
    assert.equal(isAppMarker('busrider'), true);
    assert.equal(isAppMarker('something else'), false);
    assert.equal(isAppMarker(undefined), false);
  });
});
