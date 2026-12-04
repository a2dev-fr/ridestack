import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parametersToText, parseParameters, parseProps, propsToText, usedParameters } from '../src/shared/ruleFilters.ts';

describe('correlation properties', () => {
  it('keeps numbers and booleans typed', () => {
    assert.deepEqual(parseProps('region=eu\ncount = 3\nurgent=true\n\n'), { region: 'eu', count: 3, urgent: true });
  });
  it('says what is wrong', () => {
    assert.equal(typeof parseProps('region'), 'string');
    assert.equal(typeof parseProps('=eu'), 'string');
  });
  it('round-trips', () => {
    assert.equal(propsToText({ region: 'eu', count: 3 }), 'region=eu\ncount=3');
  });
});

describe('SQL rule parameters', () => {
  it('names them as the service does', () => {
    assert.deepEqual(parseParameters('@min = 1000\nregion=eu'), { '@min': 1000, '@region': 'eu' });
  });
  it('refuses what is not a name', () => {
    assert.match(parseParameters('1x = 2'), /parameter name/);
    assert.match(parseParameters('min'), /@name = value/);
  });
  it('writes them back with their @', () => {
    assert.equal(parametersToText({ '@min': 1000, region: 'eu' }), '@min = 1000\n@region = eu');
  });
  it('keeps only what an expression uses', () => {
    const params = { '@min': 1000, '@minimum': 5, '@label': 'big' };
    assert.deepEqual(usedParameters('amount > @min', params), { '@min': 1000 });
    assert.deepEqual(usedParameters('SET sys.Label = @label', params), { '@label': 'big' });
    assert.equal(usedParameters('amount > 3', params), undefined);
  });
});
