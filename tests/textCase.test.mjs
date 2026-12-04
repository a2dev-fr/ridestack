import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertText, copyChoices, looksLikeToken, splitWords } from '../src/shared/textCase.ts';

test('splitWords: separators, camelCase, acronyms and accents', () => {
  assert.deepEqual(splitWords('Société Générale'), ['Societe', 'Generale']);
  assert.deepEqual(splitWords('awaiting_payment'), ['awaiting', 'payment']);
  assert.deepEqual(splitWords('orders-created.v2'), ['orders', 'created', 'v2']);
  assert.deepEqual(splitWords('HTTPServerName'), ['HTTP', 'Server', 'Name']);
  assert.deepEqual(splitWords('customerId'), ['customer', 'Id']);
  assert.deepEqual(splitWords('  '), []);
});

test('Case keeps accents, Code takes them out', () => {
  assert.equal(convertText('upper', 'Société Générale'), 'SOCIÉTÉ GÉNÉRALE');
  assert.equal(convertText('lower', 'ACME Corp'), 'acme corp');
  assert.equal(convertText('title', 'acme corp-west'), 'Acme Corp-West');
  assert.equal(convertText('title', "john o'brien"), "John O'brien");
  assert.equal(convertText('sentence', 'HELLO WORLD'), 'Hello world');
  assert.equal(convertText('camel', 'Société Générale'), 'societeGenerale');
  assert.equal(convertText('pascal', 'awaiting_payment'), 'AwaitingPayment');
  assert.equal(convertText('snake', 'CompanyName'), 'company_name');
  assert.equal(convertText('constant', 'company name'), 'COMPANY_NAME');
  assert.equal(convertText('kebab', 'OrdersCreated'), 'orders-created');
});

test('Clean and Quoted', () => {
  assert.equal(convertText('trim', '  Wide World '), 'Wide World');
  assert.equal(convertText('line', ' a\n  b\tc '), 'a b c');
  assert.equal(convertText('json', 'say "hi"\n'), '"say \\"hi\\"\\n"');
  assert.equal(convertText('sql', "O'Brien"), "'O''Brien'");
  assert.equal(convertText('sql', 'Société', { dialect: 'sqlserver' }), "N'Société'");
  assert.equal(convertText('sql', 'Société', { dialect: 'postgres' }), "'Société'");
  assert.equal(convertText('sql', 'ACME', { dialect: 'sqlserver' }), "'ACME'");
});

test('tokens: GUIDs, numbers and dates', () => {
  assert.ok(looksLikeToken('3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b01'));
  assert.ok(looksLikeToken('2026-11-27T10:00:00Z'));
  assert.ok(looksLikeToken('42.5'));
  assert.ok(!looksLikeToken('FR'));
  assert.ok(!looksLikeToken(''));
});

test('copyChoices offers only what changes something', () => {
  const ids = (values, o) => copyChoices(values, o).map((c) => c.format.id);
  // FR: no UPPERCASE, no Title Case (Fr is a change, kept), Code forms all give fr/FR.
  assert.deepEqual(ids(['FR']), ['lower', 'title', 'sentence', 'camel', 'pascal', 'snake', 'kebab', 'json', 'sql']);
  // A GUID: no form that needs words.
  assert.deepEqual(ids(['3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b01']), ['upper', 'json', 'sql']);
  // Spaces around: Trimmed, and no On one line that says the same.
  assert.ok(ids(['  Wide World ']).includes('trim'));
  assert.ok(!ids(['  Wide World ']).includes('line'));
  assert.ok(ids(['a\nb']).includes('line'));
  assert.deepEqual(ids([]), []);
  assert.deepEqual(ids(['']), []);
  // Several values: one result each.
  const upper = copyChoices(['fr', 'de']).find((c) => c.format.id === 'upper');
  assert.deepEqual(upper.results, ['FR', 'DE']);
});
