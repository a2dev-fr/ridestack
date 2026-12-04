// Pure helpers for inline tab renaming (src/renderer/tabRename.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renameInputSize, resolveConnectionTabName, resolveTabRename } from '../src/renderer/tabRename.ts';

describe('resolveTabRename', () => {
  it('returns the trimmed new title when non-empty and changed', () => {
    assert.equal(resolveTabRename('  Orders check  ', 'Query 1'), 'Orders check');
    assert.equal(resolveTabRename('Prod debug', 'New tab'), 'Prod debug');
  });

  it('returns null when empty, whitespace-only, or unchanged', () => {
    assert.equal(resolveTabRename('', 'Query 1'), null);
    assert.equal(resolveTabRename('   \t  ', 'Query 1'), null);
    assert.equal(resolveTabRename('Query 1', 'Query 1'), null);
    assert.equal(resolveTabRename('  Query 1  ', 'Query 1'), null);
  });
});

describe('renameInputSize', () => {
  it('clamps the input size between min and max', () => {
    assert.equal(renameInputSize('a'), 8);
    assert.equal(renameInputSize('Query 1'), 8);
    assert.equal(renameInputSize('Orders check'), 13);
    assert.equal(renameInputSize('x'.repeat(50)), 32);
  });
});

describe('resolveConnectionTabName', () => {
  it('prefers customName when set', () => {
    assert.equal(
      resolveConnectionTabName({ customName: 'Scratch', connected: false, connecting: false, namespace: null }, undefined),
      'Scratch',
    );
    assert.equal(
      resolveConnectionTabName({ customName: 'Orders investigation', connected: true, connecting: false, namespace: 'acme.servicebus.windows.net' }, 'Prod SB'),
      'Orders investigation',
    );
  });

  it('falls back to New tab, saved label, namespace, or Connecting…', () => {
    assert.equal(
      resolveConnectionTabName({ connected: false, connecting: false, namespace: null }, undefined),
      'New tab',
    );
    assert.equal(
      resolveConnectionTabName({ connected: true, connecting: false, namespace: 'acme' }, 'Prod SB'),
      'Prod SB',
    );
    assert.equal(
      resolveConnectionTabName({ connected: true, connecting: false, namespace: 'acme' }, undefined),
      'acme',
    );
    assert.equal(
      resolveConnectionTabName({ connected: false, connecting: true, namespace: null }, undefined),
      'Connecting…',
    );
  });
});
