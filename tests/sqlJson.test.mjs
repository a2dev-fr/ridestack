import assert from 'node:assert/strict';
import { it } from 'node:test';
import { jsonNodeAt, parseJsonText } from '../src/shared/jsonText.ts';
import { buildJsonSql, previewJsonSql, sqlJsonPath } from '../src/shared/sqlJson.ts';

it('writes SQL Server paths for array indexes and quoted object keys', () => {
  assert.equal(sqlJsonPath(['items', 0, '0', 'first.name', '$id']), '$.items[0]."0"."first.name"."$id"');
  assert.equal(buildJsonSql('JSON_VALUE', '[Payload]', ["O'Brien"]), `JSON_VALUE([Payload], N'$."O''Brien"')`);
  const sql = buildJsonSql('JSON_QUERY', '[Payload]', [], '[dbo].[Events]');
  assert.match(sql, /CASE WHEN ISJSON\(\[Payload\]\) = 1 THEN \[Payload\] END/);
  assert.match(sql, /FROM \[dbo\]\.\[Events\];$/);
});

it('previews exact scalars and JSON fragments with lax-mode type matching', () => {
  const text = '{"items":[{"0":9007199254740993}],"name":"First\\nLast","items":[false],"none":null}';
  const root = parseJsonText(text);
  const read = (path, fn) => previewJsonSql(text, jsonNodeAt(root, path), fn);
  assert.deepEqual(read(['items', 0, '0'], 'JSON_VALUE'), { kind: 'scalar', value: '9007199254740993' });
  assert.deepEqual(read(['items'], 'JSON_QUERY'), { kind: 'fragment', value: '[{"0":9007199254740993}]' });
  assert.deepEqual(read(['name'], 'JSON_VALUE'), { kind: 'scalar', value: 'First\nLast' });
  assert.match(read(['items', '0'], 'JSON_VALUE').reason, /missing/);
  assert.match(read(['none'], 'JSON_VALUE').reason, /JSON null/);
  assert.match(read(['items'], 'JSON_VALUE').reason, /JSON_QUERY/);
  assert.match(read(['name'], 'JSON_QUERY').reason, /JSON_VALUE/);
});

it('returns SQL NULL for scalars above 4,000 characters', () => {
  const text = JSON.stringify({ value: 'x'.repeat(4001) });
  const node = jsonNodeAt(parseJsonText(text), ['value']);
  assert.match(previewJsonSql(text, node, 'JSON_VALUE').reason, /4,000/);
});
