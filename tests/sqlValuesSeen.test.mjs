// The Data tab's "values seen" line, counted page by page (src/renderer/components/sql/valuesSeen.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addRowsToSeen, seenEligibility, seenLine, startSeen } from '../src/renderer/components/sql/valuesSeen.ts';

// What the Data tab did before the counts were kept as pages came: every row, every time.
function legacyValuesSeen(details, columns, rows) {
  if (rows.length < 4) return [];
  const out = [];
  columns.forEach((name, i) => {
    const c = details.columns.find((x) => x.name === name);
    if (!c || c.heavy || c.primaryKey || details.key?.includes(name) || c.rowVersion) return;
    const counts = new Map();
    for (const r of rows) {
      const v = r.cells[i];
      const k = v === null ? '\u0000null' : String(v);
      const e = counts.get(k);
      if (e) e.count++;
      else counts.set(k, { value: v, count: 1 });
      if (counts.size > 8) return;
    }
    if (counts.size >= 2 && counts.size <= 8) out.push({ column: name, values: [...counts.values()].sort((a, b) => b.count - a.count) });
  });
  return out.slice(0, 2);
}

const details = {
  key: ['Id'],
  columns: [
    { name: 'Id', primaryKey: 1 },
    { name: 'Status' },
    { name: 'Region' },
    { name: 'Note', heavy: true },
    { name: 'Version', rowVersion: true },
    { name: 'Flag' },
    { name: 'Amount' },
    { name: 'Tenant' },
  ],
};
const columns = ['Id', 'Status', 'Region', 'Note', 'Version', 'Flag', 'Amount', 'Tenant'];

function makeRows(count, seed) {
  let s = seed;
  const random = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  return Array.from({ length: count }, (_, i) => ({
    cells: [
      i,
      ['Pending', 'Shipped', 'Cancelled', null][Math.floor(random() * 4)],
      ['EU', 'US'][Math.floor(random() * 2)],
      'n'.repeat(5),
      'v' + i,
      random() < 0.5 ? true : false,
      Math.floor(random() * 30),
      i < 40 ? 'a' : ['a', 'b', 'c'][Math.floor(random() * 3)],
    ],
  }));
}

const cell = (row, j) => row.cells[j];
function countInBatches(rows, sizes) {
  let seen = startSeen(seenEligibility(columns, details));
  let at = 0;
  for (const size of sizes) {
    const to = Math.min(rows.length, at + size);
    seen = addRowsToSeen(seen, rows, cell, at, to);
    at = to;
  }
  return seenLine(columns, seen, rows.length);
}

describe('values seen', () => {
  it('shows what it showed when every row was counted at every page', () => {
    for (const count of [0, 1, 3, 4, 5, 50, 300]) {
      const rows = makeRows(count, 11 + count);
      const expected = legacyValuesSeen(details, columns, rows);
      assert.deepEqual(countInBatches(rows, [count]), expected, `${count} rows at once`);
      assert.deepEqual(countInBatches(rows, Array(count).fill(1)), expected, `${count} rows one by one`);
      assert.deepEqual(countInBatches(rows, [7, 50, 3, 100, 1000]), expected, `${count} rows in pages`);
    }
  });

  it('leaves out keys, heavy columns, row versions and columns with too many values', () => {
    const rows = makeRows(300, 5);
    const names = countInBatches(rows, [50, 50, 200]).map((x) => x.column);
    assert.ok(!names.includes('Id') && !names.includes('Note') && !names.includes('Version') && !names.includes('Amount'));
    assert.deepEqual(names, ['Status', 'Region']);
  });

  it('counts a column that goes past eight values as shown no more, however the rows come', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ cells: [0, i < 20 ? `s${i % 3}` : `s${i}`, 'EU', '', '', true, 1, 'a'] }));
    assert.equal(countInBatches(rows, [20, 10]).some((x) => x.column === 'Status'), false);
    assert.equal(countInBatches(rows.slice(0, 20), [10, 10]).some((x) => x.column === 'Status'), true);
  });

  it('counts a value and its text alike, keeps the first value seen and sorts by count', () => {
    const rows = [1, '1', 2, 2, 2, null, null, 'x'].map((v) => ({ cells: [0, v, 'r', '', '', true, 0, 'a'] }));
    const line = countInBatches(rows, [3, 5]);
    const status = line.find((x) => x.column === 'Status');
    assert.deepEqual(status.values, [
      { value: 2, count: 3 },
      { value: 1, count: 2 },
      { value: null, count: 2 },
      { value: 'x', count: 1 },
    ]);
  });

  it('does not change the counts it was given', () => {
    const rows = makeRows(20, 3);
    const first = addRowsToSeen(startSeen(seenEligibility(columns, details)), rows, cell, 0, 10);
    const before = seenLine(columns, first, 10);
    addRowsToSeen(first, rows, cell, 10, 20);
    assert.deepEqual(seenLine(columns, first, 10), before);
  });

  it('shows nothing before four rows', () => {
    assert.deepEqual(countInBatches(makeRows(3, 1), [3]), []);
  });
});
