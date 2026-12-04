// A column's width from its values, added as pages come or all at once (src/renderer/components/sql/columnFit.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_PAYLOAD_COLUMN_WIDTH, MIN_AUTO_COLUMN_WIDTH, addValuesToFit, fitColumn, startValueFit } from '../src/renderer/components/sql/columnFit.ts';

// A measure without a canvas: seven pixels a character, NULL a little narrower.
const measure = {
  cell: (sample, isNull) => (isNull ? 25 : sample.length * 7) + 23,
  isJson: (value) => {
    if (typeof value !== 'string') return false;
    try {
      const parsed = JSON.parse(value);
      return typeof parsed === 'object' && parsed !== null;
    } catch {
      return false;
    }
  },
};

// What fitSqlColumns did for one column, before the fit was kept as values were added.
function legacyFit(name, headWidth, values, payload) {
  let capped = !!payload || /payload|^(?:body|messagebody|message_body)$/i.test(name);
  let width = Math.max(MIN_AUTO_COLUMN_WIDTH, headWidth);
  for (const value of values) {
    const text = value === null ? 'NULL' : String(value);
    if (text.length > 512) capped = true;
    if (capped && width >= MAX_PAYLOAD_COLUMN_WIDTH) break;
    const sample = text.slice(0, 512).replace(/[ \t\n\f\r]+/g, ' ').replace(/^ | $/g, '');
    const cellWidth = measure.cell(sample, value === null);
    if (!capped && cellWidth > MAX_PAYLOAD_COLUMN_WIDTH && (sample.startsWith('{') || sample.startsWith('[')) && measure.isJson(value)) capped = true;
    width = Math.max(width, cellWidth);
  }
  return { width: Math.ceil(capped ? Math.min(width, MAX_PAYLOAD_COLUMN_WIDTH) : width), payload: capped };
}

function fitAll(name, headWidth, values, payload, batches = [values.length]) {
  let fit = startValueFit(name, payload);
  let from = 0;
  for (const size of batches) {
    const to = Math.min(values.length, from + size);
    fit = addValuesToFit(fit, (i) => values[i], from, to, measure);
    from = to;
  }
  return fitColumn(headWidth, fit);
}

describe('column fit', () => {
  const json = JSON.stringify({ items: Array.from({ length: 30 }, (_, i) => ({ id: i, name: `item ${i}` })) });
  const cases = {
    narrow: ['a', 'bb', 'ccc', null],
    wide: ['x'.repeat(30), 'y'.repeat(12), null],
    capped: ['z'.repeat(2000), 'small'],
    longJson: [json, '{"a":1}', null],
    longBracketText: ['[' + 'not json '.repeat(60), 'ok'],
    numbers: [1, 22, 333, 4444444, -5.5, true, false],
    empty: [],
    spaces: ['  padded   with   gaps  ', '\n\tlines\r\nof text\n', ''],
    nulls: [null, null, null],
  };

  it('asks what the values asked for before it was kept as they came', () => {
    for (const [label, values] of Object.entries(cases)) {
      for (const [name, payload, head] of [['id', false, 60], ['Payload', false, 90], ['body', false, 500], ['note', true, 40]]) {
        assert.deepEqual(fitAll(name, head, values, payload), legacyFit(name, head, values, payload), `${label} / ${name}`);
      }
    }
  });

  it('is the same whatever the batches the values came in', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const pool = [null, 'a', 'hello world', 'x'.repeat(40), 'y'.repeat(70), 'z'.repeat(600), json, '{"k":"v"}', '[' + 'q '.repeat(300), 12, 3.5, true, ''];
    for (let round = 0; round < 80; round++) {
      const values = Array.from({ length: Math.floor(random() * 60) }, () => pool[Math.floor(random() * pool.length)]);
      const batches = [];
      for (let left = values.length; left > 0; ) {
        const size = 1 + Math.floor(random() * 9);
        batches.push(size);
        left -= size;
      }
      const head = 40 + Math.floor(random() * 400);
      const whole = fitAll('col', head, values, false);
      assert.deepEqual(fitAll('col', head, values, false, batches), whole, `round ${round}`);
      assert.deepEqual(whole, legacyFit('col', head, values, false), `round ${round}`);
    }
  });

  it('keeps the fit it was given when nothing changes', () => {
    const fit = addValuesToFit(startValueFit('c', false), (i) => ['abc'][i], 0, 1, measure);
    assert.equal(addValuesToFit(fit, (i) => ['abc', 'ab'][i], 1, 2, measure), fit);
    assert.equal(addValuesToFit(fit, () => 'never read', 1, 1, measure), fit);
  });

  it('caps payload columns and never goes below the minimum', () => {
    assert.deepEqual(fitColumn(10, startValueFit('c', false)), { width: MIN_AUTO_COLUMN_WIDTH, payload: false });
    assert.deepEqual(fitColumn(900, startValueFit('MessageBody', false)), { width: MAX_PAYLOAD_COLUMN_WIDTH, payload: true });
    assert.deepEqual(fitColumn(900, startValueFit('c', false)), { width: 900, payload: false });
    assert.equal(fitColumn(80.2, startValueFit('c', false)).width, 81);
  });
});
