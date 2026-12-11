// How much of a text a grid cell puts in the page (src/renderer/components/sql/cellDisplay.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CELL_TEXT_LIMIT, cellDisplay, cellTip } from '../src/renderer/components/sql/cellDisplay.ts';

describe('cellDisplay', () => {
  it('shows a text as it is up to the limit', () => {
    assert.equal(cellDisplay(''), '');
    assert.equal(cellDisplay('short'), 'short');
    const edge = 'x'.repeat(CELL_TEXT_LIMIT);
    assert.equal(cellDisplay(edge), edge);
  });

  it('cuts a longer text to its first characters and an ellipsis', () => {
    const long = 'abc'.repeat(30_000);
    const shown = cellDisplay(long);
    assert.equal(shown.length, CELL_TEXT_LIMIT + 1);
    assert.equal(shown, long.slice(0, CELL_TEXT_LIMIT) + '…');
    assert.equal(cellDisplay('y'.repeat(CELL_TEXT_LIMIT + 1)), 'y'.repeat(CELL_TEXT_LIMIT) + '…');
  });

  it('never cuts a character in two', () => {
    const text = 'a'.repeat(CELL_TEXT_LIMIT - 1) + '😀' + 'b'.repeat(10);
    const shown = cellDisplay(text);
    assert.equal(shown, 'a'.repeat(CELL_TEXT_LIMIT - 1) + '…');
    assert.doesNotMatch(shown, /[\ud800-\udbff](?![\udc00-\udfff])/);
  });
});

describe('cellTip', () => {
  it('gives a tooltip to a text that may not fit', () => {
    assert.equal(cellTip('short'), undefined);
    assert.equal(cellTip('x'.repeat(40)), undefined);
    assert.equal(cellTip('x'.repeat(41)), 'x'.repeat(41));
    assert.equal(cellTip('z'.repeat(5000)).length, CELL_TEXT_LIMIT + 1);
  });
});
