// Unit tests for Excel-style column filtering and sorting (src/renderer/components/sql/resultFilter.ts & sqlPaging.ts `in`).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildSqlConditionsFromChecklist,
  collectDistinctValues,
  compareSqlValues,
  filterAndSortRows,
  matchesGridCondition,
  sortedPositions,
  valueKey,
} from '../src/renderer/components/sql/resultFilter.ts';
import { buildPageQuery, sentenceOf } from '../src/shared/sqlPaging.ts';

describe('collectDistinctValues', () => {
  it('groups, counts, and sorts distinct values with NULL first', () => {
    const { items, truncated } = collectDistinctValues(['b', null, 'a', 'b', null], false);
    assert.equal(truncated, false);
    assert.deepEqual(
      items.map((x) => ({ label: x.label, count: x.count })),
      [
        { label: 'NULL', count: 2 },
        { label: 'a', count: 1 },
        { label: 'b', count: 2 },
      ],
    );
  });

  it('sorts numeric values numerically', () => {
    const { items } = collectDistinctValues([10, 2, 100, 2], true);
    assert.deepEqual(
      items.map((x) => x.value),
      [2, 10, 100],
    );
  });
});

describe('matchesGridCondition', () => {
  it('evaluates text, numeric, and NULL rules', () => {
    assert.equal(matchesGridCondition('Hello World', { op: 'contains', value: 'world' }, false), true);
    assert.equal(matchesGridCondition('Hello World', { op: 'startsWith', value: 'hel' }, false), true);
    assert.equal(matchesGridCondition(42, { op: 'gt', value: '9' }, true), true);
    assert.equal(matchesGridCondition(42, { op: 'lte', value: '42' }, true), true);
    assert.equal(matchesGridCondition(null, { op: 'isNull' }, false), true);
    assert.equal(matchesGridCondition(null, { op: 'isNot', value: 'x' }, false), true);
    assert.equal(matchesGridCondition(null, { op: 'contains', value: 'x' }, false), false);
  });
});

describe('filterAndSortRows', () => {
  const rows = [
    [1, 'Pending', 30],
    [2, 'Shipped', 10],
    [3, 'Shipped', 25],
    [4, null, 5],
  ];

  it('filters across multiple columns and sorts preserving original row indexes', () => {
    const result = filterAndSortRows(
      rows,
      {
        1: { included: new Set([valueKey('Shipped')]) },
        2: { condition: { op: 'gt', value: '9' } },
      },
      { column: 2, desc: true },
      [true, false, true],
    );
    assert.deepEqual(result, [2, 1]);
  });
});

// What the grid's sort did before the shared collator and the sort keys: localeCompare with options, in every comparison.
function legacyCompare(a, b, numeric) {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (numeric || (typeof a === 'number' && typeof b === 'number')) {
    const na = typeof a === 'number' ? a : Number(a);
    const nb = typeof b === 'number' ? b : Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function legacySort(rows, column, numeric, desc) {
  const dir = desc ? -1 : 1;
  return rows.map((_, i) => i).sort((ia, ib) => dir * legacyCompare(rows[ia][column] ?? null, rows[ib][column] ?? null, numeric));
}

describe('sorting', () => {
  const pool = [
    null, null, 0, -0, 1, 2, 10, 100, -5, 2.5, 1e21, Infinity, -Infinity, NaN,
    '', ' ', '0', '1', '2', '10', '10.5', '-3', '1e3', '007', 'abc', 'ABC', 'Abc', 'abd', 'abc10', 'abc2', 'a2b', 'a10b',
    'été', 'ete', 'Été', 'zèbre', 'zebre', 'Zoë', 'zoe', 'ñ', 'n', 'ß', 'ss', 'İ', 'i', 'ǅ', 'dz',
    'row 9', 'row 10', 'row 100', '9007199254740993', '9007199254740992', '2024-01-02', '2024-01-10', '0x10', '1,5',
    true, false, true, false, 'true', 'false',
  ];

  it('orders as before, whatever the mix of numbers, numeric strings, text, accents, booleans and NULLs', () => {
    let seed = 12345;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let round = 0; round < 60; round++) {
      const size = 2 + Math.floor(random() * 120);
      const rows = Array.from({ length: size }, () => [round, pool[Math.floor(random() * pool.length)], random() < 0.1 ? null : Math.floor(random() * 50)]);
      for (const numeric of [false, true]) {
        for (const desc of [false, true]) {
          for (const column of [1, 2]) {
            const expected = legacySort(rows, column, numeric, desc);
            const got = filterAndSortRows(rows, {}, { column, desc }, [false, numeric, numeric]);
            assert.deepEqual(got, expected, `round ${round} column ${column} numeric ${numeric} desc ${desc}`);
          }
        }
      }
    }
  });

  it('keeps the original order of equal values and puts NULL first', () => {
    const rows = [['b'], ['A'], [null], ['a'], ['B'], [null]];
    assert.deepEqual(filterAndSortRows(rows, {}, { column: 0, desc: false }, [false]), [2, 5, 1, 3, 0, 4]);
    assert.deepEqual(filterAndSortRows(rows, {}, { column: 0, desc: true }, [false]), [0, 4, 1, 3, 2, 5]);
  });

  it('sorts numeric strings as numbers in a numeric column and numbers in text columns as numbers too', () => {
    const rows = [['10'], ['9'], ['100'], ['x'], [null], ['9.5']];
    assert.deepEqual(filterAndSortRows(rows, {}, { column: 0, desc: false }, [true]).map((i) => rows[i][0]), [null, '9', '9.5', '10', '100', 'x'].map((v) => v));
    const mixed = [[10], [9], ['abc'], [null], [100]];
    assert.deepEqual(filterAndSortRows(mixed, {}, { column: 0, desc: false }, [false]), legacySort(mixed, 0, false, false));
  });

  it('numbers, texts with digits and accents compare with the shared collator', () => {
    assert.equal(Math.sign(compareSqlValues('row 9', 'row 10', false)), -1);
    assert.equal(compareSqlValues('abc', 'ABC', false), 0);
    assert.equal(compareSqlValues('été', 'ete', false), 0);
    assert.equal(Math.sign(compareSqlValues('zèbre', 'zoe', false)), Math.sign(legacyCompare('zèbre', 'zoe', false)));
    assert.deepEqual(sortedPositions(['b', 'a', 'c'], false, -1), [2, 0, 1]);
    assert.deepEqual(sortedPositions([], false, 1), []);
  });
});

describe('buildSqlConditionsFromChecklist', () => {
  const items = ['Open', 'Pending', 'Shipped', 'Cancelled', null].map((v) => ({
    key: valueKey(v),
    value: v,
  }));

  it('returns empty when all or none are selected', () => {
    assert.deepEqual(buildSqlConditionsFromChecklist('Status', items, new Set(items.map((x) => x.key))), []);
    assert.deepEqual(buildSqlConditionsFromChecklist('Status', items, new Set()), []);
  });

  it('emits `is` or `isNull` when a single value is selected', () => {
    assert.deepEqual(buildSqlConditionsFromChecklist('Status', items, new Set([valueKey('Shipped')])), [
      { column: 'Status', op: 'is', value: 'Shipped' },
    ]);
    assert.deepEqual(buildSqlConditionsFromChecklist('Status', items, new Set([valueKey(null)])), [
      { column: 'Status', op: 'isNull' },
    ]);
  });

  it('emits `isNot` when only one value is unchecked from a larger list', () => {
    const allExceptCancelled = new Set(items.filter((x) => x.value !== 'Cancelled').map((x) => x.key));
    assert.deepEqual(buildSqlConditionsFromChecklist('Status', items, allExceptCancelled), [
      { column: 'Status', op: 'isNot', value: 'Cancelled' },
    ]);
  });

  it('emits `in` when a subset of multiple values is selected', () => {
    assert.deepEqual(
      buildSqlConditionsFromChecklist('Status', items, new Set([valueKey('Open'), valueKey(null)])),
      [{ column: 'Status', op: 'in', values: ['Open', null] }],
    );
  });
});

describe('sqlPaging `in` condition', () => {
  const table = {
    kind: 'table',
    schema: 'dbo',
    name: 'Orders',
    key: ['Id'],
    columns: [
      { name: 'Id', type: 'int', dataType: 'int', nullable: false, primaryKey: 1 },
      { name: 'Status', type: 'nvarchar(20)', dataType: 'nvarchar', nullable: true },
    ],
    indexes: [],
    foreignKeys: [],
    referencedBy: [],
  };

  it('builds parameterized IN and NULL predicates for SQL Server and PostgreSQL', () => {
    const q1 = buildPageQuery('sqlserver', table, {
      database: 'Shop',
      schema: 'dbo',
      table: 'Orders',
      conditions: [{ column: 'Status', op: 'in', values: ['Open', null, 'Shipped'] }],
    });
    assert.match(q1.sql, /WHERE \(\[Status\] IN \(@p0, @p1\) OR \[Status\] IS NULL\) ORDER BY/);
    assert.deepEqual(q1.params, ['Open', 'Shipped']);

    const q2 = buildPageQuery('postgres', table, {
      database: 'shop',
      schema: 'dbo',
      table: 'Orders',
      conditions: [{ column: 'Status', op: 'in', values: ['Open', 'Shipped'] }],
    });
    assert.match(q2.sql, /WHERE "Status" IN \(\$1, \$2\) ORDER BY/);
    assert.deepEqual(q2.params, ['Open', 'Shipped']);
    assert.equal(sentenceOf('Orders', [{ column: 'Status', op: 'in', values: ['Open', null] }], undefined, table.columns), 'Show Orders where Status in Open, NULL');
  });
});
