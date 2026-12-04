import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  NEVER_ISO,
  SERVICE_BUS_DURATION_LIMITS as LIMITS,
  durationProblem,
  durationWords,
  isNever,
  isoToMs,
  msToIso,
  parseDuration,
} from '../src/shared/durations.ts';

describe('ISO-8601 durations', () => {
  it('reads what the admin API returns', () => {
    assert.equal(isoToMs('PT1M'), 60_000);
    assert.equal(isoToMs('PT30S'), 30_000);
    assert.equal(isoToMs('P14D'), 14 * 86_400_000);
    assert.equal(isoToMs('P1DT12H'), 36 * 3_600_000);
    assert.equal(isoToMs('PT0.5S'), 500);
    assert.equal(isoToMs('P2W'), 14 * 86_400_000);
  });
  it('refuses what is not a duration', () => {
    for (const v of ['', 'P', 'PT', 'P1DT', '1D', 'PT1X', undefined]) assert.equal(isoToMs(v), null, String(v));
  });
  it('knows the service’s never', () => {
    assert.ok(isNever(NEVER_ISO));
    assert.ok(isNever('P36500D'));
    assert.ok(!isNever('P14D'));
  });
  it('writes the canonical form back', () => {
    assert.equal(msToIso(60_000), 'PT1M');
    assert.equal(msToIso(90_000), 'PT1M30S');
    assert.equal(msToIso(36 * 3_600_000), 'P1DT12H');
    assert.equal(msToIso(14 * 86_400_000), 'P14D');
    assert.equal(msToIso(500), 'PT0.5S');
    assert.equal(msToIso(0), 'PT0S');
    assert.equal(msToIso(Infinity), NEVER_ISO);
  });
});

describe('durations in words', () => {
  it('says them as people would', () => {
    assert.equal(durationWords('PT1M'), '1 min');
    assert.equal(durationWords('PT1M30S'), '1 min 30 s');
    assert.equal(durationWords('P1DT12H'), '1 day 12 h');
    assert.equal(durationWords('P14D'), '14 days');
    assert.equal(durationWords('PT0.5S'), '0.5 s');
    assert.equal(durationWords(NEVER_ISO), 'never');
    assert.equal(durationWords('nonsense'), '');
  });
});

describe('typed durations', () => {
  const iso = (text) => {
    const p = parseDuration(text);
    assert.ok(p && !('error' in p), `${text}: ${p && 'error' in p ? p.error : 'empty'}`);
    return p.iso;
  };
  it('takes numbers with their unit, spaced or not', () => {
    assert.equal(iso('90s'), 'PT1M30S');
    assert.equal(iso('90 s'), 'PT1M30S');
    assert.equal(iso('2h'), 'PT2H');
    assert.equal(iso('36h'), 'P1DT12H');
    assert.equal(iso('14d'), 'P14D');
    assert.equal(iso('14 days'), 'P14D');
    assert.equal(iso('1w'), 'P7D');
    assert.equal(iso('1.5h'), 'PT1H30M');
    assert.equal(iso('1d 12h'), 'P1DT12H');
    assert.equal(iso('1 day, 12 hours'), 'P1DT12H');
    assert.equal(iso('5 min'), 'PT5M');
    assert.equal(iso('5m'), 'PT5M');
    assert.equal(iso('  2 H '), 'PT2H');
  });
  it('takes ISO-8601 too, in either case', () => {
    assert.equal(iso('PT30S'), 'PT30S');
    assert.equal(iso('pt30s'), 'PT30S');
    assert.equal(iso('P1DT12H'), 'P1DT12H');
  });
  it('takes never and its synonyms', () => {
    for (const t of ['never', 'Never', 'unlimited', 'forever']) {
      const p = parseDuration(t);
      assert.ok(p && !('error' in p) && p.never, t);
      assert.equal(p.iso, NEVER_ISO);
    }
  });
  it('is empty for an empty text', () => {
    assert.equal(parseDuration(''), null);
    assert.equal(parseDuration('   '), null);
  });
  it('says what is wrong rather than guessing', () => {
    for (const t of ['90', 'abc', '2 months', '2h30', 'PT', 'P1X', '-5s']) {
      const p = parseDuration(t);
      assert.ok(p && 'error' in p, t);
    }
  });
});

describe('limits of each setting', () => {
  const check = (key, text) => durationProblem(LIMITS[key], parseDuration(text));
  it('lock duration: 5 s to 5 min, never not allowed', () => {
    assert.equal(check('lockDuration', '30s'), null);
    assert.equal(check('lockDuration', '5m'), null);
    assert.match(check('lockDuration', '4s'), /5 s to 5 min/);
    assert.match(check('lockDuration', '6m'), /5 s to 5 min/);
    assert.match(check('lockDuration', 'never'), /never/);
  });
  it('auto-delete: at least 5 min, or never', () => {
    assert.equal(check('autoDeleteOnIdle', 'never'), null);
    assert.equal(check('autoDeleteOnIdle', '1h'), null);
    assert.match(check('autoDeleteOnIdle', '1m'), /at least 5 min/i);
  });
  it('duplicate window: 20 s to 7 days', () => {
    assert.equal(check('duplicateDetectionHistoryTimeWindow', '10m'), null);
    assert.match(check('duplicateDetectionHistoryTimeWindow', '8d'), /20 s to 7 days/);
  });
  it('passes the parse error on', () => {
    assert.match(check('defaultMessageTimeToLive', '90'), /unit/);
  });
});
