// The Composer's body variables (src/shared/messageVariables.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fillVariables, maskVariables, variablesIn, variableToken, withVariablesKept } from '../src/shared/messageVariables.ts';
import { formatJsonText } from '../src/shared/jsonText.ts';

const values = (n = 1) => {
  let u = 0;
  let r = 0;
  return { n, now: new Date('2026-10-30T09:41:17.204Z'), uuid: () => `uuid-${++u}`, randomInt: () => ++r * 7 };
};

describe('variablesIn', () => {
  it('lists the variables used, once each', () => {
    assert.deepEqual(variablesIn('{"a":"{{$now}}","b":{{$n}},"c":"{{$uuid}}","d":"{{$uuid}}"}'), ['uuid', 'now', 'n']);
    assert.deepEqual(variablesIn('{"name":"{{firstName}}","x":"{{$guid}}"}'), []);
  });
});

describe('fillVariables', () => {
  it('fills each variable, each uuid and random number with its own value', () => {
    const text = '{"id":"{{$uuid}}","other":"{{$uuid}}","at":"{{$now}}","n":{{$n}},"r":{{$randomInt}}}';
    assert.equal(fillVariables(text, values(3)), '{"id":"uuid-1","other":"uuid-2","at":"2026-10-30T09:41:17.204Z","n":3,"r":7}');
  });
  it('never touches a template’s own placeholders', () => {
    const text = 'Hello {{firstName}} {{ $uuid }} {{$unknown}}';
    assert.equal(fillVariables(text, values()), text);
  });
});

describe('maskVariables', () => {
  it('keeps the length, so JSON errors keep their positions', () => {
    const text = '{"n": {{$n}}, "id": "{{$uuid}}"}';
    const masked = maskVariables(text);
    assert.equal(masked.length, text.length);
    assert.doesNotThrow(() => JSON.parse(masked));
  });
});

describe('withVariablesKept', () => {
  it('formats around the variables and puts them back', () => {
    const text = '{"n":{{$n}},"id":"{{$uuid}}"}';
    assert.equal(withVariablesKept(text, (t) => formatJsonText(t)), '{\n  "n": {{$n}},\n  "id": "{{$uuid}}"\n}');
    assert.equal(withVariablesKept(text, () => null), null);
  });
  it('writes a token', () => {
    assert.equal(variableToken('randomInt'), '{{$randomInt}}');
  });
});
