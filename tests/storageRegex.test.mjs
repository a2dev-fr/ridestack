import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regexLiteral, regexProblem } from '../src/shared/storageSearch.ts';

test('everyday patterns run', () => {
  for (const p of ['order-\\d+', '^2026/0[12]/.*\\.json$', 'FAILED|ERROR', '(prod|staging)/.+\\.json', '[a-z]+-\\d{3,5}', 'tr-\\d+(?:-\\w+)?']) {
    assert.equal(regexProblem(p), null, p);
  }
});

test('patterns that can backtrack for ever are refused', () => {
  for (const p of ['(a+)+', '(\\w*)*', '(.*a){2,}', '((ab)+c)+', '(a|ab)*', '(x+x+)+y', '(?:a+)+b']) {
    assert.match(regexProblem(p) ?? '', /too long/, p);
  }
});

test('invalid, back-references and very long patterns are refused with a reason', () => {
  assert.match(regexProblem('(abc') ?? '', /Not a valid expression/);
  assert.match(regexProblem('(a)\\1') ?? '', /Back-references/);
  assert.match(regexProblem('a'.repeat(300)) ?? '', /longer than 256/);
});

test('a character class or an escape is not a group', () => {
  assert.equal(regexProblem('[(+)]+'), null);
  assert.equal(regexProblem('\\(a+\\)+'), null);
});

test('regex literals: /pattern/flags, i by default, g refused', () => {
  assert.deepEqual(regexLiteral('/order-\\d+/'), { pattern: 'order-\\d+', flags: 'i' });
  assert.deepEqual(regexLiteral('/FAILED/m'), { pattern: 'FAILED', flags: 'm' });
  assert.equal(regexLiteral('/x/g'), null);
  assert.equal(regexLiteral('order'), null);
});
