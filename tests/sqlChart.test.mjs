// Charts and statistics of the SQL explorer (src/shared/sqlChart.ts, decision 11A): the spec's
// grammar, the chart built from a result, what an assistant gets on a locked environment, and
// the Statistics of each column.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildChart,
  chartForAssistant,
  checkSpec,
  columnKind,
  countBins,
  MIN_GROUP,
  niceTicks,
  parseFilter,
  parseMeasure,
  profileColumns,
  profileForAssistant,
  quantile,
  suggestSpec,
  toTime,
} from '../src/shared/sqlChart.ts';

const columns = [
  { name: 'Day', type: 'date' },
  { name: 'Status', type: 'nvarchar' },
  { name: 'Orders', type: 'int' },
  { name: 'Total', type: 'decimal' },
];
const rows = [
  ['2026-11-02', 'Shipped', 10, '100.50'],
  ['2026-11-02', 'Paid', 4, '40.00'],
  ['2026-11-01', 'Shipped', 6, '60.00'],
  ['2026-11-01', 'Paid', 2, '20.00'],
  ['2026-11-01', 'Cancelled', 1, '5.00'],
];

describe('the spec grammar', () => {
  it('reads measures', () => {
    assert.deepEqual(parseMeasure('sum(Total)', 'bar'), { aggregate: 'sum', column: 'Total' });
    assert.deepEqual(parseMeasure('COUNT(*)', 'line'), { aggregate: 'count', column: null });
    assert.deepEqual(parseMeasure(undefined, 'bar'), { aggregate: 'count', column: null });
    assert.deepEqual(parseMeasure('Total', 'bar'), { aggregate: 'sum', column: 'Total' });
    assert.deepEqual(parseMeasure('Total', 'point'), { aggregate: null, column: 'Total' });
    assert.deepEqual(parseMeasure('avg([Unit Price])', 'bar'), { aggregate: 'avg', column: 'Unit Price' });
    assert.throws(() => parseMeasure('median(Total)', 'bar'), /isn’t an aggregate/);
    assert.throws(() => parseMeasure('sum(*)', 'bar'), /name a column/);
    assert.throws(() => parseMeasure('sum(Total)', 'point'), /not an aggregate/);
  });

  it('reads filters', () => {
    assert.deepEqual(parseFilter("Status = 'Shipped' AND Total >= 10.5"), [
      { column: 'Status', op: '=', values: ['Shipped'] },
      { column: 'Total', op: '>=', values: [10.5] },
    ]);
    assert.deepEqual(parseFilter(`"Order Status" not in ('A', 'it''s') and [x] is not null and y <> -2`), [
      { column: 'Order Status', op: 'not in', values: ['A', "it's"] },
      { column: 'x', op: 'is not null', values: [] },
      { column: 'y', op: '!=', values: [-2] },
    ]);
    assert.deepEqual(parseFilter("Name LIKE 'A%'"), [{ column: 'Name', op: 'like', values: ['A%'] }]);
    assert.deepEqual(parseFilter('  '), []);
    assert.throws(() => parseFilter("a = 1 OR b = 2"), /AND only/);
    assert.throws(() => parseFilter("a = 'open"), /isn’t closed/);
    assert.throws(() => parseFilter('a = b'), /isn’t a value/);
    assert.throws(() => parseFilter('a ='), /ends too early/);
    assert.throws(() => parseFilter('a; DROP TABLE x'), /can’t read/);
  });

  it('checks a whole spec', () => {
    assert.deepEqual(checkSpec({ mark: 'bar', x: 'Day', y: 'sum(Total)', color: 'Status', stack: true }), {
      mark: 'bar',
      x: 'Day',
      y: 'sum(Total)',
      color: 'Status',
      stack: true,
    });
    assert.throws(() => checkSpec({ mark: 'pie', x: 'a' }), /mark is one of/);
    assert.throws(() => checkSpec({ mark: 'bar' }), /x names/);
    assert.throws(() => checkSpec({ mark: 'bar', x: 'a', colour: 'b' }), /no “colour”/);
    assert.throws(() => checkSpec({ mark: 'histogram', x: 'a', bins: 1000 }), /bins is a whole number/);
    assert.throws(() => checkSpec({ mark: 'bar', x: 'a', filter: 'b = ' }), /ends too early/);
    assert.throws(() => checkSpec('bar'), /is an object/);
  });
});

describe('values', () => {
  it('tells kinds apart, by type then by values', () => {
    assert.equal(columnKind({ name: 'a', type: 'datetime2' }, ['2026-01-01 10:00:00']), 'time');
    assert.equal(columnKind({ name: 'a', type: 'numeric' }, ['1.5']), 'number');
    assert.equal(columnKind({ name: 'a', type: 'varchar' }, ['1', '2']), 'text');
    assert.equal(columnKind({ name: 'a' }, ['1', 2, null]), 'number');
    assert.equal(columnKind({ name: 'a' }, ['2026-01-01', '2026-02-01']), 'time');
    assert.equal(columnKind({ name: 'a', type: 'bit' }, [true]), 'bool');
    assert.equal(columnKind({ name: 'a', type: 'DecimalN' }, ['12.50']), 'number');
    assert.equal(columnKind({ name: 'a', type: 'DateTimeN' }, ['2026-01-01 10:00:00']), 'time');
    assert.equal(columnKind({ name: 'a', type: 'NVarChar' }, ['12']), 'text');
  });

  it('reads the drivers’ dates as UTC', () => {
    assert.equal(toTime('2026-03-01'), Date.UTC(2026, 2, 1));
    assert.equal(toTime('2026-03-01 10:00:00.123'), Date.UTC(2026, 2, 1, 10, 0, 0, 123));
    assert.equal(toTime('2026-03-01 10:00:00 +02:00'), Date.UTC(2026, 2, 1, 8));
    assert.equal(toTime('2026-11-09 05:05:13.123456+00'), Date.UTC(2026, 10, 9, 5, 5, 13, 123));
    assert.equal(toTime('soon'), null);
  });

  it('makes round ticks', () => {
    assert.deepEqual(niceTicks(0, 87, 5), [0, 20, 40, 60, 80, 100]);
    assert.deepEqual(niceTicks(-3, 7, 4), [-5, -2.5, 0, 2.5, 5, 7.5]);
    assert.deepEqual(niceTicks(0, 0), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  });
});

describe('charts', () => {
  it('stacks bars by series, the dates in order', () => {
    const d = buildChart({ mark: 'bar', x: 'Day', y: 'sum(Orders)', color: 'Status' }, columns, rows);
    assert.deepEqual(d.categories, ['2026-11-01', '2026-11-02']);
    assert.deepEqual(d.series, ['Shipped', 'Paid', 'Cancelled']);
    assert.deepEqual(d.values, [
      [6, 10],
      [2, 4],
      [1, null],
    ]);
    assert.equal(d.stacked, true);
    assert.equal(d.yLabel, 'sum(Orders)');
  });

  it('applies the filter before anything', () => {
    const d = buildChart({ mark: 'line', x: 'Day', y: 'avg(Total)', filter: "Status IN ('Shipped', 'Paid')" }, columns, rows);
    assert.deepEqual(d.values, [[40, 70.25]]);
    assert.equal(d.rows, 4);
    assert.match(d.notes[0], /keeps 4 of 5/);
  });

  it('never stacks averages', () => {
    const d = buildChart({ mark: 'bar', x: 'Day', y: 'avg(Total)', color: 'Status', stack: true }, columns, rows);
    assert.equal(d.stacked, false);
    assert.ok(d.notes.some((n) => /don’t add up/.test(n)));
  });

  it('says which column is missing, and refuses sums of text', () => {
    assert.throws(() => buildChart({ mark: 'bar', x: 'Month' }, columns, rows), /no column “Month” for x: it has Day, Status/);
    assert.throws(() => buildChart({ mark: 'bar', x: 'Day', y: 'sum(Status)' }, columns, rows), /needs numbers/);
    assert.throws(() => buildChart({ mark: 'histogram', x: 'Status' }, columns, rows), /holds text/);
  });

  it('folds series past four into Other, the largest kept', () => {
    const cols = [{ name: 'k', type: 'int' }, { name: 's', type: 'text' }];
    const many = ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((s, i) => Array.from({ length: 6 - i }, () => [1, s]));
    const d = buildChart({ mark: 'bar', x: 'k', color: 's' }, cols, many);
    assert.deepEqual(d.series, ['a', 'b', 'c', 'Other']);
    assert.deepEqual(d.values.map((v) => v[0]), [6, 5, 4, 6]);
  });

  it('keeps the series largest by value, not by rows', () => {
    const cols = [{ name: 'k', type: 'int' }, { name: 's', type: 'text' }, { name: 'v', type: 'int' }];
    const r = [[1, 'a', 1], [1, 'b', 1], [1, 'c', 1], [1, 'd', 50], [1, 'e', 40], [1, 'f', 30]];
    const d = buildChart({ mark: 'bar', x: 'k', y: 'sum(v)', color: 's' }, cols, r);
    assert.deepEqual(d.series, ['d', 'e', 'f', 'Other']);
  });

  it('folds text categories past top into Other', () => {
    const cols = [{ name: 'c', type: 'text' }];
    const r = ['x', 'x', 'x', 'y', 'y', 'z', 'w'].map((c) => [c]);
    const d = buildChart({ mark: 'bar', x: 'c', top: 2 }, cols, r);
    assert.deepEqual(d.categories, ['x', 'y', 'Other']);
    assert.deepEqual(d.values, [[3, 2, 2]]);
  });

  it('counts histograms in round classes', () => {
    const d = buildChart({ mark: 'histogram', x: 'Orders', bins: 5 }, columns, rows);
    assert.equal(d.bins.reduce((n, b) => n + b.n, 0), 5);
    assert.equal(d.bins[0].from, 0);
  });

  it('suggests a first chart from the shape of a result', () => {
    assert.deepEqual(suggestSpec(columns, rows), { mark: 'line', x: 'Day', y: 'sum(Orders)' });
    assert.deepEqual(suggestSpec([{ name: 'Status', type: 'text' }], [['a']]), { mark: 'bar', x: 'Status', y: 'count(*)' });
    assert.deepEqual(suggestSpec([{ name: 'Total', type: 'int' }], [[1]]), { mark: 'histogram', x: 'Total' });
    assert.equal(suggestSpec(columns, []), null);
    const stamps = Array.from({ length: 100 }, (_, i) => [`2026-01-01 00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`]);
    assert.deepEqual(suggestSpec([{ name: 'At', type: 'datetime2' }], stamps), { mark: 'histogram', x: 'At' });
  });
});

describe('what a locked environment lets an assistant have', () => {
  const cols = [{ name: 'Customer', type: 'text' }, { name: 'Total', type: 'int' }];
  // Alice 6 rows, Bob 5, Carol 2, Dan 1: Carol and Dan would each tell about one or two people.
  const r = [
    ...Array.from({ length: 6 }, () => ['Alice', 10]),
    ...Array.from({ length: 5 }, () => ['Bob', 20]),
    ['Carol', 30],
    ['Carol', 40],
    ['Dan', 1000],
  ];

  it('merges groups under five rows into Other, and withholds Other when it is still too small', () => {
    const d = buildChart({ mark: 'bar', x: 'Customer', y: 'sum(Total)' }, cols, r, { minGroup: MIN_GROUP });
    assert.deepEqual(d.categories, ['Alice', 'Bob']);
    assert.deepEqual(d.values, [[60, 100]]);
    assert.deepEqual(d.withheld, { groups: 1, rows: 3 });
    const sent = JSON.stringify(chartForAssistant(d));
    assert.doesNotMatch(sent, /Carol|Dan|1000|1070/);
  });

  it('sends Other once it holds five rows', () => {
    const more = [...r, ['Eve', 1], ['Fay', 1]];
    const d = buildChart({ mark: 'bar', x: 'Customer', y: 'count(*)' }, cols, more, { minGroup: MIN_GROUP });
    assert.deepEqual(d.categories, ['Alice', 'Bob', 'Other']);
    assert.deepEqual(d.values, [[6, 5, 5]]);
    assert.equal(d.withheld, undefined);
  });

  it('folds small series into Other too', () => {
    const c3 = [{ name: 'd', type: 'int' }, { name: 's', type: 'text' }];
    const rr = [...Array.from({ length: 5 }, () => [1, 'big']), [1, 'tiny']];
    const d = buildChart({ mark: 'bar', x: 'd', color: 's' }, c3, rr, { minGroup: MIN_GROUP });
    assert.deepEqual(d.series, ['big', 'Other']);
    assert.ok(!JSON.stringify(chartForAssistant(d)).includes('tiny'));
  });

  it('counts the tables’ rows behind an aggregated query’s groups, not its rows', () => {
    // SELECT country, count(*) AS customers … GROUP BY country, with COUNT(*) read back as the weights.
    const c = [{ name: 'country', type: 'text' }, { name: 'customers', type: 'int' }];
    const r = [['FR', 333], ['DE', 334], ['LU', 2]];
    const d = buildChart({ mark: 'bar', x: 'country', y: 'sum(customers)' }, c, r, { minGroup: MIN_GROUP, weights: [333, 334, 2] });
    assert.deepEqual(d.categories, ['FR', 'DE']);
    assert.deepEqual(d.values, [[333, 334]]);
    assert.deepEqual(d.counts, [[333, 334]]);
    assert.deepEqual(d.withheld, { groups: 1, rows: 2 });
    assert.doesNotMatch(JSON.stringify(chartForAssistant(d)), /LU/);
    // Without the weights, each group would count as one row and all would be held back.
    const naive = buildChart({ mark: 'bar', x: 'country', y: 'sum(customers)' }, c, r, { minGroup: MIN_GROUP });
    assert.deepEqual(naive.categories, []);
  });

  it('weighs series and histograms too, and keeps weights with their rows through the filter', () => {
    const c = [{ name: 'm', type: 'int' }, { name: 's', type: 'text' }, { name: 'n', type: 'int' }];
    const r = [[1, 'big', 50], [1, 'tiny', 1], [2, 'big', 60]];
    const d = buildChart({ mark: 'bar', x: 'm', y: 'sum(n)', color: 's', filter: "s != 'x'" }, c, r, { minGroup: MIN_GROUP, weights: [50, 1, 60] });
    assert.deepEqual(d.series, ['big', 'Other']);
    assert.ok(!JSON.stringify(chartForAssistant(d)).includes('tiny'));
    const h = buildChart({ mark: 'histogram', x: 'n' }, c, r, { minGroup: MIN_GROUP, weights: [50, 1, 60] });
    assert.equal(h.bins.reduce((t, b) => t + b.n, 0), 0);
    assert.ok(h.notes.some((x) => /1 groups of fewer than 5 rows are left out/.test(x)));
  });

  it('refuses scatters, which show each row', () => {
    const c2 = [{ name: 'a', type: 'int' }, { name: 'b', type: 'int' }];
    assert.throws(() => buildChart({ mark: 'point', x: 'a', y: 'b' }, c2, [[1, 2]], { minGroup: MIN_GROUP }), /locked/);
    assert.equal(buildChart({ mark: 'point', x: 'a', y: 'b' }, c2, [[1, 2]]).points.length, 1);
  });

  it('merges histogram classes until each holds five rows', () => {
    const bins = countBins([1, 2, 3, 4, 5, 6, 7, 8, 9, 50], 10, MIN_GROUP);
    assert.ok(bins.every((b) => b.n === 0 || b.n >= MIN_GROUP));
    assert.equal(bins.reduce((n, b) => n + b.n, 0), 10);
  });
});

describe('statistics', () => {
  it('gives median, mean, quartiles and the distribution of numbers', () => {
    const [, , orders] = profileColumns(columns, rows);
    assert.equal(orders.kind, 'number');
    assert.equal(orders.median, 4);
    assert.equal(orders.mean, 23 / 5);
    assert.equal(orders.min, 1);
    assert.equal(orders.max, 10);
    assert.equal(orders.bins.reduce((n, b) => n + b.n, 0), 5);
    assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  });

  it('lists the values seen most, and their length', () => {
    const [, status] = profileColumns(columns, rows);
    assert.deepEqual(status.top, [
      { value: 'Paid', n: 2 },
      { value: 'Shipped', n: 2 },
      { value: 'Cancelled', n: 1 },
    ]);
    assert.equal(status.distinct, 3);
    assert.deepEqual(status.length, { min: 4, max: 9 });
  });

  it('counts empty values', () => {
    const [p] = profileColumns([{ name: 'a', type: 'text' }], [['x'], [null], [null]]);
    assert.equal(p.nulls, 2);
    assert.equal(p.rows, 3);
  });

  it('names no value seen fewer than five times on a locked environment', () => {
    const r = [...Array.from({ length: 5 }, () => ['common']), ['rare@example.com']];
    const [p] = profileColumns([{ name: 'Email', type: 'text' }], r, { minGroup: MIN_GROUP });
    assert.deepEqual(p.top, [{ value: 'common', n: 5 }]);
    assert.equal(p.topWithheld, 1);
    assert.doesNotMatch(JSON.stringify(profileForAssistant([p])), /rare/);
  });

  it('gives the fifth lowest and highest instead of the ends on a locked environment', () => {
    const r = [1, 2, 3, 4, 5, 6, 7, 8, 9, 1000000].map((v) => [v]);
    const [p] = profileColumns([{ name: 'Salary', type: 'int' }], r, { minGroup: MIN_GROUP });
    assert.equal(p.min, 5);
    assert.equal(p.max, 6);
    const [sent] = profileForAssistant([p]);
    assert.equal(sent.fifthLowest, 5);
    assert.equal(sent.min, undefined);
    assert.equal(sent.fifthHighest, 6);
    assert.equal(sent.max, undefined);
    const [six] = profileForAssistant(profileColumns([{ name: 'Salary', type: 'int' }], [1, 2, 3, 4, 5, 6].map((v) => [v]), { minGroup: MIN_GROUP }));
    assert.equal(six.fifthLowest, undefined);
    assert.equal(six.median, 3.5);
    const [few] = profileColumns([{ name: 'Salary', type: 'int' }], [[1], [2]], { minGroup: MIN_GROUP });
    assert.equal(few.median, undefined);
    assert.equal(few.held, true);
  });

  it('weighs values by the rows behind an aggregated query’s groups', () => {
    const c = [{ name: 'country', type: 'text' }, { name: 'avg_total', type: 'numeric' }];
    const r = [['FR', '100'], ['DE', '200'], ['LU', '9999']];
    const [country, avg] = profileColumns(c, r, { minGroup: MIN_GROUP, weights: [333, 334, 2] });
    assert.deepEqual(country.top, [{ value: 'DE', n: 334 }, { value: 'FR', n: 333 }]);
    assert.equal(country.topWithheld, 1);
    assert.equal(avg.held, true);
    assert.doesNotMatch(JSON.stringify(profileForAssistant([country, avg])), /LU|9999/);
  });

  it('writes dates as dates for the assistant', () => {
    const [day] = profileForAssistant(profileColumns(columns, rows));
    assert.equal(day.min, '2026-11-01');
    assert.equal(day.max, '2026-11-02');
  });
});
