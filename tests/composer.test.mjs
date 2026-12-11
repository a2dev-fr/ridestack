// What the Composer says about a destination and the durations it reads and writes (src/shared/composer.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bytesText, durationText, isoDurationMs, serviceBusFacts, ttlFromMs, ttlMs } from '../src/shared/composer.ts';

describe('isoDurationMs', () => {
  it('reads days, hours, minutes and seconds', () => {
    assert.equal(isoDurationMs('P14D'), 14 * 86_400_000);
    assert.equal(isoDurationMs('PT10M'), 600_000);
    assert.equal(isoDurationMs('P1DT2H3M4.5S'), ((26 * 60 + 3) * 60 + 4.5) * 1000);
  });
  it('says nothing for no limit and for what it can’t read', () => {
    assert.equal(isoDurationMs('P10675199DT2H48M5.4775807S'), undefined);
    assert.equal(isoDurationMs('P1Y'), undefined);
    assert.equal(isoDurationMs(undefined), undefined);
  });
});

describe('durationText', () => {
  it('words a duration in its largest whole unit', () => {
    assert.equal(durationText(86_400_000), '1 day');
    assert.equal(durationText(14 * 86_400_000), '14 days');
    assert.equal(durationText(5_400_000), '1 h 30 min');
    assert.equal(durationText(600_000), '10 min');
    assert.equal(durationText(45_000), '45 s');
  });
});

describe('ttlMs and ttlFromMs', () => {
  it('turns a number and a unit into milliseconds, empty into the default', () => {
    assert.deepEqual(ttlMs('', 'minutes'), {});
    assert.deepEqual(ttlMs(' 30 ', 'minutes'), { ms: 1_800_000 });
    assert.deepEqual(ttlMs('2', 'days'), { ms: 172_800_000 });
    assert.ok(ttlMs('-1', 'hours').error);
    assert.ok(ttlMs('abc', 'seconds').error);
  });
  it('writes a duration back in the largest unit it is a whole number of', () => {
    assert.deepEqual(ttlFromMs(172_800_000), { value: '2', unit: 'days' });
    assert.deepEqual(ttlFromMs(5_400_000), { value: '90', unit: 'minutes' });
    assert.deepEqual(ttlFromMs(1500), { value: '1.5', unit: 'seconds' });
  });
});

describe('serviceBusFacts', () => {
  it('says what a queue asks of a message', () => {
    const facts = serviceBusFacts({
      requiresSession: true,
      requiresDuplicateDetection: true,
      duplicateDetectionHistoryTimeWindow: 'PT10M',
      defaultMessageTimeToLive: 'P14D',
      status: 'Active',
    });
    assert.deepEqual(facts, { sessions: true, duplicateWindowMs: 600_000, defaultTtlMs: 14 * 86_400_000, maxBytes: 256 * 1024, refusesSends: undefined });
  });
  it('takes a Premium entity’s own size, and says when it refuses sends', () => {
    const facts = serviceBusFacts({ maxMessageSizeInKilobytes: 1024, defaultMessageTimeToLive: 'P10675199DT2H48M5.4775807S', status: 'SendDisabled' });
    assert.equal(facts.maxBytes, 1024 * 1024);
    assert.equal(facts.defaultTtlMs, undefined);
    assert.equal(facts.refusesSends, 'SendDisabled');
    assert.equal(facts.duplicateWindowMs, undefined);
    assert.equal(serviceBusFacts({ status: 'ReceiveDisabled' }).refusesSends, undefined);
  });
});

describe('bytesText', () => {
  it('words a size', () => {
    assert.equal(bytesText(1), '1 byte');
    assert.equal(bytesText(214), '214 bytes');
    assert.equal(bytesText(1229), '1.2 KB');
    assert.equal(bytesText(256 * 1024), '256 KB');
    assert.equal(bytesText(3.4 * 1024 * 1024), '3.4 MB');
  });
});
