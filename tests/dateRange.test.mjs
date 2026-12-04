import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { boundFromInput, dateRangePresets, dateRangeBounds, dateTimeInput, describeDateRange, formatMessageTime, friendlyMessageTime, isWithinBounds, shortDateRangeLabel } from '../src/shared/dateRange.ts';

describe('UTC date presets', () => {
  for (const now of ['2026-10-29T12:00:00.000Z', '2026-03-29T00:30:00.000Z', '2026-01-01T00:00:00.000Z']) {
    it(`partitions the UTC midnight boundary without losing milliseconds (${now})`, () => {
      const timestamp = Date.parse(now);
      const presets = dateRangePresets(timestamp);
      const before = presets.find(p => p.id === 'beforeToday').range;
      const today = presets.find(p => p.id === 'today').range;
      const midnight = Date.parse(today.from);
      for (const delta of [-1001, -1000, -999, -1, 0, 1]) {
        const messageTime = midnight + delta;
        assert.equal(isWithinBounds(messageTime, dateRangeBounds(before)), delta < 0);
        assert.equal(isWithinBounds(messageTime, dateRangeBounds(today)), delta >= 0);
      }
      assert.equal(shortDateRangeLabel(before, timestamp), 'Before today');
    });
  }
});

it('uses the local midnight and round-trips the same message instant through the filter', () => {
  const previousZone = process.env.TZ;
  process.env.TZ = 'Europe/Paris';
  try {
    const now = Date.parse('2026-03-29T22:30:00.000Z');
    const { range } = dateRangePresets(now, 'local').find(p => p.id === 'today');
    assert.equal(range.from, '2026-03-29T22:00:00.000Z');
    const instant = '2026-03-29T22:00:15.450Z';
    const input = dateTimeInput(instant, 'local');
    assert.equal(input, '2026-03-30T00:00:15');
    const from = boundFromInput(input, 'from', 'local');
    const to = boundFromInput(input, 'to', 'local');
    assert.equal(to, '2026-03-29T22:00:15.999Z');
    assert.equal(isWithinBounds(Date.parse(instant), dateRangeBounds({ from, to })), true);
    assert.equal(friendlyMessageTime(instant, 'local', true, now), 'Today 00:00:15');
    assert.equal(formatMessageTime(instant, 'local'), '2026-03-30 00:00:15.450 UTC+02:00');
    assert.equal(describeDateRange({ to }, 'local'), 'enqueued up to 2026-03-30 00:00:15 (local time)');
    assert.equal(boundFromInput('2026-03-29T02:30:00', 'from', 'local'), undefined);
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});

describe('bounds typed to the second', () => {
  it('“To” covers its whole second, “From” starts at it', () => {
    assert.equal(boundFromInput('2026-11-11T14:55:04', 'from'), '2026-11-11T14:55:04.000Z');
    assert.equal(boundFromInput('2026-11-11T14:55:04', 'to'), '2026-11-11T14:55:04.999Z');
    assert.equal(boundFromInput('2026-11-11T14:55', 'to'), '2026-11-11T14:55:00.999Z');
    assert.equal(boundFromInput('', 'to'), undefined);
    assert.equal(boundFromInput('nonsense', 'to'), undefined);
    const range = { from: boundFromInput('2026-11-11T14:55:04', 'from'), to: boundFromInput('2026-11-11T14:55:04', 'to') };
    const bounds = dateRangeBounds(range);
    assert.equal(isWithinBounds(Date.parse('2026-11-11T14:55:04.450Z'), bounds), true);
    assert.equal(isWithinBounds(Date.parse('2026-11-11T14:55:05.000Z'), bounds), false);
    assert.equal(isWithinBounds(Date.parse('2026-11-11T14:55:03.999Z'), bounds), false);
  });

  it('is worded without its milliseconds', () => {
    const to = boundFromInput('2026-11-11T14:55:04', 'to');
    assert.equal(describeDateRange({ to }), 'enqueued up to 2026-11-11 14:55:04 (UTC)');
    assert.equal(shortDateRangeLabel({ to }, Date.parse('2026-11-12T00:00:00Z')), '≤ 2026-11-11 14:55:04');
  });
});
