// The lightbulb helpers the console loads on their own (src/shared/sqlTuneBulb.ts) say what
// sqlTune.ts's own say: the copy is checked against the original over a sweep of values.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bulbOf, compact } from '../src/shared/sqlTuneBulb.ts';
import { bulbOf as tuneBulbOf, compact as tuneCompact } from '../src/shared/sqlTune.ts';

describe('the console’s copy of the lightbulb helpers', () => {
  it('compacts counts as Optimize does', () => {
    const values = [0, 1, 2.4, 2.5, 999, 1000, 1820, 9999, 10_000, 38_200, 99_999, 100_000, 410_000, 999_999, 1_000_000, 1_204_331, 9_999_999, 10_000_000, 48_000_000, 3e9];
    for (const n of values) assert.equal(compact(n), tuneCompact(n), String(n));
    assert.equal(compact(38_200), '38.2 K');
    assert.equal(compact(1_204_331), '1.2 M');
  });

  it('says what a run deserves as Optimize does', () => {
    const findings = (n) => Array.from({ length: n }, () => ({}));
    const reviews = [null, { rowsRead: 0, findings: [] }, { rowsRead: 300, findings: [] }, { rowsRead: 5_000_000, findings: findings(1) }, { rowsRead: 12_000, findings: findings(3) }, { rowsRead: 10_000, findings: [] }];
    const runs = [null, { ms: 0, rows: 0 }, { ms: 40, rows: 100 }, { ms: 999, rows: 1 }, { ms: 1000, rows: 1 }, { ms: 6080, rows: 100 }, { ms: 120, rows: 100 }, { ms: 120, rows: 1 }, { ms: 50, rows: 0 }, { ms: 2500, rows: 1_200_000 }];
    for (const review of reviews) for (const ran of runs) assert.deepEqual(bulbOf(review, ran), tuneBulbOf(review, ran), JSON.stringify({ review, ran }));
    assert.equal(bulbOf(null, null), null);
    assert.ok(bulbOf({ rowsRead: 5_000_000, findings: findings(2) }, { ms: 120, rows: 100 }));
  });
});
