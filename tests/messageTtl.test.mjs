import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseTimeToLiveSeconds } from '../src/shared/messageTtl.ts';

describe('compose TTL', () => {
  it('uses the broker default only when the field is empty', () => {
    for (const value of ['', '  ']) assert.deepEqual(parseTimeToLiveSeconds(value), {});
  });
  it('converts positive seconds to milliseconds, including fractions', () => {
    for (const [value, expected] of [['3600', 3600000], ['0.5', 500], [' 60 ', 60000]]) {
      assert.deepEqual(parseTimeToLiveSeconds(value), { timeToLive: expected });
    }
  });
  it('rejects non-positive, malformed and overflowing TTLs rather than using a default', () => {
    for (const value of ['-1', '0', 'abc', '60seconds', 'NaN', 'Infinity', '1e309', '1e308']) {
      const result = parseTimeToLiveSeconds(value);
      assert.ok(result.error, value);
      assert.equal(result.timeToLive, undefined, value);
    }
  });
});
