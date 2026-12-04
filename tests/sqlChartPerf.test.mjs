// The Statistics and the chart's fit check, made faster (src/shared/sqlChart.ts): their answers are
// what they were. The first implementations are kept here as the reference, and run against the new
// ones on random results.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildChart,
  chartFits,
  codePointCount,
  columnKind,
  countBins,
  labelOf,
  profileColumn,
  profileColumns,
  quantile,
  toNumber,
  toTime,
} from '../src/shared/sqlChart.ts';

// ─── The reference: sqlChart.ts before the speed-up ─────────────────────────────────────────

const NUMERIC_TYPE = /^(tinyint|smallint|int|integer|bigint|int2|int4|int8|decimal|numeric|money|smallmoney|float|float4|float8|real|double( precision)?|serial|bigserial)n?\b/i;
const TIME_TYPE = /^(date|datetime|datetime2|smalldatetime|datetimeoffset|timestamp|timestamptz|timestamp (with|without) time zone)n?\b/i;
const TEXT_TYPE = /^(n?char|n?varchar|n?text|bpchar|character( varying)?|citext|name|uuid|uniqueidentifier|xml|json|jsonb|sysname)\b/i;

function oldColumnKind(column, values) {
  const type = column?.type?.trim() ?? '';
  if (/^(bitn?|bool|boolean)$/i.test(type)) return 'bool';
  if (NUMERIC_TYPE.test(type)) return 'number';
  if (TIME_TYPE.test(type)) return 'time';
  const present = values.filter((v) => v !== null);
  if (present.length === 0) return 'text';
  if (present.every((v) => typeof v === 'boolean')) return 'bool';
  if (!TEXT_TYPE.test(type)) {
    if (present.every((v) => toNumber(v) !== null && typeof v !== 'boolean')) return 'number';
    if (present.every((v) => toTime(v) !== null)) return 'time';
  }
  return 'text';
}

function oldProfileColumns(columns, rows, opts = {}) {
  const minGroup = opts.minGroup ?? 0;
  const topN = opts.top ?? 5;
  const binCount = opts.bins ?? 12;
  const weightOf = (i) => (opts.weights ? Math.max(0, opts.weights[i] ?? 0) : 1);
  return columns.map((column, ci) => {
    const values = rows.map((r) => r[ci] ?? null);
    const kind = oldColumnKind(column, values);
    const present = values.filter((v) => v !== null);
    const counts = new Map();
    values.forEach((v, i) => {
      if (v === null) return;
      const k = labelOf(v);
      counts.set(k, (counts.get(k) ?? 0) + weightOf(i));
    });
    const p = {
      name: column.name,
      ...(column.type ? { type: column.type } : {}),
      kind,
      rows: values.length,
      nulls: values.length - present.length,
      distinct: counts.size,
    };
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const listTop = () => {
      const shown = ranked.filter(([, n]) => n >= Math.max(minGroup, 1));
      p.top = shown.slice(0, topN).map(([value, n]) => ({ value, n }));
      const withheld = Math.min(ranked.length, topN) - Math.min(shown.length, topN);
      if (minGroup > 0 && withheld > 0) p.topWithheld = withheld;
    };
    if (kind === 'number' || kind === 'time') {
      const nums = values
        .map((v, i) => (v === null || (minGroup > 0 && opts.weights && weightOf(i) < minGroup) ? null : kind === 'time' ? toTime(v) : toNumber(v)))
        .filter((v) => v !== null);
      nums.sort((a, b) => a - b);
      if (minGroup > 0 && nums.length < minGroup) {
        p.held = true;
      } else if (nums.length > 0) {
        if (minGroup === 0 || nums.length >= 2 * minGroup) {
          p.min = nums[minGroup > 0 ? minGroup - 1 : 0];
          p.max = nums[minGroup > 0 ? nums.length - minGroup : nums.length - 1];
        }
        if (minGroup > 0) p.bounded = true;
        p.median = quantile(nums, 0.5);
        p.p25 = quantile(nums, 0.25);
        p.p75 = quantile(nums, 0.75);
        if (kind === 'number') p.mean = nums.reduce((a, b) => a + b, 0) / nums.length;
        p.bins = countBins(nums, binCount, minGroup);
      }
      if (kind === 'number' && counts.size <= 20) listTop();
    } else {
      listTop();
      if (kind === 'text' && present.length > 0) {
        let min = Infinity;
        let max = 0;
        for (const v of present) {
          const n = [...labelOf(v)].length;
          if (n < min) min = n;
          if (n > max) max = n;
        }
        p.length = { min, max };
      }
    }
    return p;
  });
}

// ─── Random results ─────────────────────────────────────────────────────────────────────────

function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TYPES = [undefined, undefined, 'int', 'bigint', 'decimal(10,2)', 'nvarchar', 'varchar(20)', 'text', 'date', 'datetime2', 'timestamptz', 'bit', 'boolean', 'uuid', 'citext', 'money', 'weird_domain', 'json'];
const WORDS = ['Shipped', 'Paid', 'Cancelled', 'ünï', 'a', '', ' ', 'x'.repeat(40), 'naïve café', '😀 smile', 'a😀b😀c', '\ud83d', 'x\ude00y', 'true', 'false', 'null', '1e', '12abc'];

function pool(rand, kind) {
  switch (kind) {
    case 'int':
      return () => Math.floor(rand() * 8) - 2;
    case 'float':
      return () => Math.round(rand() * 1000) / 10;
    case 'numtext':
      return () => ['12', '-3.5', '1e3', ' 5 ', '.5', '7.', '0', '-0', '42'][Math.floor(rand() * 9)];
    case 'time':
      return () =>
        [
          '2026-11-02',
          '2026-11-01 10:20',
          '2026-11-01T10:20:30',
          '2026-11-01 10:20:30.123456',
          '2026-11-03 01:02:03 +02:00',
          '2026-11-03 01:02:03+00',
          '2026-11-04T05:06:07Z',
          '2026-11-05',
        ][Math.floor(rand() * 8)];
    case 'bool':
      return () => rand() < 0.5;
    case 'wide':
      return () => `k${Math.floor(rand() * 4000)}`;
    default:
      return () => WORDS[Math.floor(rand() * WORDS.length)];
  }
}

function randomResult(rand) {
  const columnCount = 1 + Math.floor(rand() * 5);
  const rowCount = Math.floor(rand() * 70);
  const kinds = ['int', 'float', 'numtext', 'time', 'bool', 'text', 'wide'];
  const columns = Array.from({ length: columnCount }, (_, i) => ({ name: `c${i}`, ...(TYPES[Math.floor(rand() * TYPES.length)] ? { type: TYPES[Math.floor(rand() * TYPES.length)] } : {}) }));
  const pools = columns.map(() => {
    const main = pool(rand, kinds[Math.floor(rand() * kinds.length)]);
    const odd = pool(rand, kinds[Math.floor(rand() * kinds.length)]);
    const nulls = [0, 0, 0.1, 0.5, 1][Math.floor(rand() * 5)];
    const mixed = [0, 0, 0, 0.05, 0.4][Math.floor(rand() * 5)];
    return () => (rand() < nulls ? (rand() < 0.2 ? undefined : null) : rand() < mixed ? odd() : main());
  });
  const rows = Array.from({ length: rowCount }, () => columns.map((_, c) => pools[c]()));
  return { columns, rows };
}

function randomOptions(rand, rowCount) {
  const opts = {};
  if (rand() < 0.35) opts.minGroup = [1, 2, 5][Math.floor(rand() * 3)];
  if (rand() < 0.3) opts.top = [1, 2, 3, 7, 0, 2.5, -1, 100, 101, 150][Math.floor(rand() * 10)];
  if (rand() < 0.2) opts.bins = [2, 5, 30][Math.floor(rand() * 3)];
  if (rand() < 0.4) opts.weights = Array.from({ length: rowCount }, () => [0, 1, 1, 2, 3, 5, 9, 40][Math.floor(rand() * 8)]);
  return opts;
}

// What a call gives, or the error it raises: an infinite value (the text '1e999') makes countBins throw, as it always did.
const outcome = (run) => {
  try {
    return { value: run() };
  } catch (error) {
    return { error: error.message };
  }
};

describe('column kinds', () => {
  it('come out as they did, for any column', () => {
    const rand = random(7);
    for (let n = 0; n < 4000; n++) {
      const { columns, rows } = randomResult(rand);
      columns.forEach((column, c) => {
        const values = rows.map((r) => r[c] ?? null);
        assert.equal(columnKind(column, values), oldColumnKind(column, values), `${JSON.stringify(column)} ${JSON.stringify(values)}`);
        const raw = rows.map((r) => r[c]);
        assert.equal(columnKind(column, raw), oldColumnKind(column, raw));
      });
    }
  });

  it('are decided by the first values that are not of a kind', () => {
    assert.equal(columnKind({ name: 'a' }, ['x', ...Array(1000).fill('1')]), 'text');
    assert.equal(columnKind({ name: 'a' }, [null, null, '1', 2, '3.5']), 'number');
    assert.equal(columnKind({ name: 'a' }, ['2026-01-02', '2026-01-03 10:00']), 'time');
    assert.equal(columnKind({ name: 'a' }, ['2026-01-02', '5']), 'text');
    assert.equal(columnKind({ name: 'a' }, [true, null, false]), 'bool');
    assert.equal(columnKind({ name: 'a' }, [true, 1]), 'text');
    assert.equal(columnKind({ name: 'a' }, [null, null]), 'text');
    assert.equal(columnKind({ name: 'a', type: 'varchar' }, ['1', '2']), 'text');
    assert.equal(columnKind({ name: 'a', type: 'varchar' }, [true, false]), 'bool');
    assert.equal(columnKind({ name: 'a', type: 'int' }, ['not a number']), 'number');
  });
});

describe('the Statistics of a result', () => {
  it('are the numbers they were, on random results', () => {
    const rand = random(2026);
    for (let n = 0; n < 3000; n++) {
      const { columns, rows } = randomResult(rand);
      const opts = randomOptions(rand, rows.length);
      assert.deepStrictEqual(outcome(() => profileColumns(columns, rows, opts)), outcome(() => oldProfileColumns(columns, rows, opts)), `${JSON.stringify({ columns, rows, opts })}`);
    }
  });

  it('stay what they were on infinite values (the text 1e999), whatever that was', () => {
    const columns = [{ name: 'n' }, { name: 't', type: 'nvarchar' }];
    for (const rows of [[['1e999', 'a'], ['2', 'b']], [['-1e999', 'a'], ['1e999', 'a'], ['5', 'c']], [['1e999', 'x']]]) {
      assert.deepStrictEqual(outcome(() => profileColumns(columns, rows)), outcome(() => oldProfileColumns(columns, rows)));
    }
  });

  it('are the numbers they were, on a wide result', () => {
    const rand = random(99);
    const columns = Array.from({ length: 12 }, (_, i) => ({ name: `c${i}`, type: ['int', 'nvarchar', 'datetime2', undefined][i % 4] }));
    const rows = Array.from({ length: 3000 }, (_, r) => [r % 7, `k${Math.floor(rand() * 900)}`, `2026-11-${String(1 + (r % 28)).padStart(2, '0')} 10:00:00`, r % 3 === 0 ? null : Math.floor(rand() * 50), r, `v${r % 5}`, rand() < 0.5, `x${r % 600}`, 0.5 * r, null, `${r % 11}`, 'same']);
    for (const opts of [{}, { top: 3 }, { minGroup: 5 }, { minGroup: 5, weights: rows.map((_, i) => 1 + (i % 9)) }]) {
      assert.deepStrictEqual(profileColumns(columns, rows, opts), oldProfileColumns(columns, rows, opts));
    }
  });

  it('profile one column as the whole result does', () => {
    const columns = [{ name: 'a', type: 'int' }, { name: 'b', type: 'nvarchar' }];
    const rows = [[1, 'x'], [2, 'y'], [2, null], [null, 'x']];
    assert.deepStrictEqual(profileColumn(columns[1], 1, rows), profileColumns(columns, rows)[1]);
    assert.deepStrictEqual(profileColumn(columns[0], 0, rows), profileColumns(columns, rows)[0]);
  });

  it('count a text in characters, not in code units', () => {
    const rand = random(5);
    const parts = ['a', 'é', '😀', '\ud83d', '\ude00', '\ud83d\ude00', '𝒳', '\n', ''];
    for (let n = 0; n < 5000; n++) {
      const text = Array.from({ length: Math.floor(rand() * 12) }, () => parts[Math.floor(rand() * parts.length)]).join('');
      assert.equal(codePointCount(text), [...text].length, JSON.stringify(text));
    }
    assert.equal(codePointCount(''), 0);
    assert.equal(codePointCount('a😀'), 2);
    assert.equal(codePointCount('\ud83d'), 1);
  });

  it('keep the values seen most in order, ties by text', () => {
    const columns = [{ name: 'k', type: 'nvarchar' }];
    const rows = ['b', 'a', 'c', 'a', 'b', 'd', 'e', 'e', 'f', 'g', 'e'].map((v) => [v]);
    const [p] = profileColumns(columns, rows, { top: 4 });
    assert.deepEqual(p.top, [{ value: 'e', n: 3 }, { value: 'a', n: 2 }, { value: 'b', n: 2 }, { value: 'c', n: 1 }]);
    assert.equal(p.distinct, 7);
  });
});

describe('whether a chart spec fits a result', () => {
  const columns = [
    { name: 'Day', type: 'date' },
    { name: 'Status', type: 'nvarchar' },
    { name: 'Orders', type: 'int' },
    { name: 'Total', type: 'decimal' },
    { name: 'Note' },
    { name: 'Flag', type: 'bit' },
  ];
  const rows = Array.from({ length: 40 }, (_, i) => [`2026-11-${String(1 + (i % 28)).padStart(2, '0')}`, ['Shipped', 'Paid', 'Cancelled'][i % 3], i % 7, `${i}.50`, i % 4 === 0 ? 'late' : '12', i % 2 === 0]);

  const builds = (spec, cols, data) => {
    try {
      buildChart(spec, cols, data);
      return true;
    } catch {
      return false;
    }
  };

  it('agrees with building it, on random specs', () => {
    const rand = random(11);
    const pick = (list) => list[Math.floor(rand() * list.length)];
    const names = [...columns.map((c) => c.name), 'Nope', 'status', '"Status"', '[Total]'];
    const filters = [undefined, undefined, "Status = 'Shipped'", 'Orders > 3', 'Nope = 1', "Status IN ('Paid', 'Cancelled')", 'Orders = 99', 'Note IS NULL', "Status LIKE 'S%'", 'Orders >', 'x y z', "Total >= '10'"];
    const ys = [undefined, 'count(*)', 'count(Status)', 'sum(Orders)', 'avg(Total)', 'min(Day)', 'max(Note)', 'sum(Status)', 'Orders', 'Total', 'Nope', 'median(Orders)', 'sum(*)', 'Flag', 'sum(Flag)'];
    let fit = 0;
    for (let n = 0; n < 4000; n++) {
      const spec = {
        mark: pick(['bar', 'line', 'area', 'point', 'histogram', 'pie']),
        x: pick(names),
        ...(rand() < 0.8 ? { y: pick(ys) } : {}),
        ...(rand() < 0.4 ? { color: pick(names) } : {}),
        ...(rand() < 0.5 ? { filter: pick(filters) } : {}),
        ...(rand() < 0.1 ? { bins: pick([1, 5, 200]) } : {}),
        ...(rand() < 0.1 ? { top: pick([0, 3]) } : {}),
        ...(rand() < 0.05 ? { extra: 1 } : {}),
      };
      const expected = builds(spec, columns, rows);
      if (expected) fit++;
      assert.equal(chartFits(spec, columns, rows), expected, JSON.stringify(spec));
    }
    assert.ok(fit > 200, `only ${fit} of the specs fit: the test needs both kinds`);
  });

  it('agrees on results with no rows or only nulls', () => {
    const empty = [];
    const nulls = Array.from({ length: 5 }, () => [null, null, null, null, null, null]);
    for (const data of [empty, nulls]) {
      for (const spec of [{ mark: 'bar', x: 'Status' }, { mark: 'histogram', x: 'Orders' }, { mark: 'point', x: 'Orders', y: 'Total' }, { mark: 'line', x: 'Day', y: 'sum(Orders)' }, { mark: 'bar', x: 'Status', y: 'sum(Note)' }]) {
        assert.equal(chartFits(spec, columns, data), builds(spec, columns, data), JSON.stringify(spec));
      }
    }
  });
});
