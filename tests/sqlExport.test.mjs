// A query's result saved as CSV or JSON, and the cells the JSON viewer opens (src/shared/sqlExport.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { exportColumnNames, isJsonValue, resultToCsv, resultToJson } from '../src/shared/sqlExport.ts';

describe('sqlExport', () => {
  it('names unnamed and repeated columns', () => {
    assert.deepEqual(exportColumnNames([{ name: 'id' }, { name: '' }, { name: 'id' }]), ['id', 'column2', 'id_2']);
  });

  it('writes CSV with a header and quoted values', () => {
    assert.equal(resultToCsv([{ name: 'id' }, { name: 'note' }], [[1, 'a, "b"'], [2, null]]), 'id,note\r\n1,"a, ""b"""\r\n2,\r\n');
  });

  it('writes JSON objects, json documents as JSON and big numbers exactly', () => {
    const text = resultToJson(
      [
        { name: 'id', type: 'bigint' },
        { name: 'doc', type: 'jsonb' },
        { name: 'name', type: 'nvarchar' },
        { name: 'ok', type: 'bit' },
      ],
      [
        ['9007199254740993', '{"a": [1, 2]}', 'Ann', true],
        [2, null, '{"not": "json column"}', false],
      ],
    );
    assert.equal(text, '[\n  {"id": 9007199254740993, "doc": {"a": [1, 2]}, "name": "Ann", "ok": true},\n  {"id": 2, "doc": null, "name": "{\\"not\\": \\"json column\\"}", "ok": false}\n]\n');
    assert.equal(JSON.parse(text).length, 2);
    assert.equal(resultToJson([{ name: 'x' }], []), '[]\n');
  });

  it('keeps a json column that holds invalid JSON as text', () => {
    assert.equal(resultToJson([{ name: 'doc', type: 'json' }], [['{oops']]), '[\n  {"doc": "{oops"}\n]\n');
  });

  it('tells JSON objects and arrays from other values', () => {
    assert.equal(isJsonValue('{"a":1}'), true);
    assert.equal(isJsonValue('  [1, 2]'), true);
    assert.equal(isJsonValue('{broken'), false);
    assert.equal(isJsonValue('42'), false);
    assert.equal(isJsonValue('hello'), false);
    assert.equal(isJsonValue(12), false);
    assert.equal(isJsonValue(null), false);
  });

  it('opens a json column’s objects and arrays only, as it did when it parsed every value of such a column', () => {
    // What isJsonValue answered before the bracket test came first (a json column's values were all parsed).
    const legacy = (value, type) => {
      if (typeof value !== 'string') return false;
      const t = value.trimStart();
      if (!(t.startsWith('{') || t.startsWith('[')) && !(type && /^(json|jsonb)$/i.test(type))) return false;
      try {
        const parsed = JSON.parse(value);
        return typeof parsed === 'object' && parsed !== null;
      } catch {
        return false;
      }
    };
    const samples = [
      '{"a":1}', ' \n\t[1,2]', '[]', '{}', '{', '[1,', '"text"', '42', 'true', 'null', '', ' ', 'plain', '\uFEFF{}', '\u00a0{"a":1}', '\u2028[1]',
      '  {"nested": {"deep": [1, {"x": null}]}}  ', '[1] trailing', '{"a":1}{"b":2}', '-1', '1e5', '"{}"', 'nul', '\r\n{"a":1}',
    ];
    for (const value of samples) {
      for (const type of [undefined, 'json', 'jsonb', 'JSON', 'nvarchar(max)', 'text']) {
        assert.equal(isJsonValue(value), legacy(value, type), `${JSON.stringify(value)} as ${type}`);
      }
    }
    assert.equal(isJsonValue('"x"'), false);
    assert.equal(isJsonValue('{"a":1}'), true);
  });
});
