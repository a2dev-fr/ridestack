// The names of connections saved together (src/renderer/components/connectionNameRules.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { allNamed, nameOf, nameProblems } from '../src/renderer/components/connectionNameRules.ts';

const rows = [
  { key: 'shop', caption: 'shop', suggestion: 'localhost · shop' },
  { key: 'messaging', caption: 'messaging', suggestion: 'localhost · messaging' },
];

describe('nameOf', () => {
  it('is the suggestion until something is typed', () => {
    assert.equal(nameOf(rows[0], {}), 'localhost · shop');
    assert.equal(nameOf(rows[0], { shop: 'Shop (local)' }), 'Shop (local)');
  });

  it('keeps an emptied name empty rather than going back to the suggestion', () => {
    assert.equal(nameOf(rows[0], { shop: '' }), '');
  });
});

describe('nameProblems', () => {
  it('finds none when every name is its own', () => {
    assert.equal(nameProblems(rows, {}, ['other']).size, 0);
  });

  it('flags an empty name', () => {
    const problems = nameProblems(rows, { shop: '  ' }, []);
    assert.equal(problems.get('shop'), 'empty');
    assert.equal(problems.has('messaging'), false);
  });

  it('flags two names alike in the batch, whatever their case', () => {
    const problems = nameProblems(rows, { shop: 'Local', messaging: ' local ' }, []);
    assert.equal(problems.get('shop'), 'twice');
    assert.equal(problems.get('messaging'), 'twice');
  });

  it('flags a name a saved connection already has', () => {
    const problems = nameProblems(rows, {}, ['LOCALHOST · SHOP']);
    assert.equal(problems.get('shop'), 'taken');
    assert.equal(problems.has('messaging'), false);
  });

  it('says empty before twice before taken', () => {
    const two = [...rows, { key: 'c', caption: 'c', suggestion: 'x' }];
    const problems = nameProblems(two, { shop: '', messaging: 'x' }, ['x']);
    assert.equal(problems.get('shop'), 'empty');
    assert.equal(problems.get('messaging'), 'twice');
    assert.equal(problems.get('c'), 'twice');
  });
});

describe('allNamed', () => {
  it('needs a name on every row', () => {
    assert.equal(allNamed(rows, {}), true);
    assert.equal(allNamed(rows, { messaging: ' ' }), false);
  });
});
