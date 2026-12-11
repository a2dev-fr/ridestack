// The console's limits (src/main/sql/driver.ts): each cell cut to 64 KB of text (a binary to
// 32 KB of bytes, before hexadecimal), maxRows a result set, a budget for the whole run, and
// when a read may ask the server to stop.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CELL_BYTES, CELL_CHARS, cellOf, RunCollector, stopsAtMaxRows } from '../src/main/sql/driver.ts';

describe('cellOf', () => {
  it('keeps a small value as it is', () => {
    assert.deepEqual(cellOf('abc'), { value: 'abc', cut: false, bytes: 16 + 6 });
    assert.equal(cellOf(42).value, 42);
    assert.equal(cellOf(null).value, null);
    assert.equal(cellOf(Uint8Array.from([1, 255])).value, '0x01FF');
  });

  it('cuts a long text to 64 KB of characters', () => {
    const c = cellOf('x'.repeat(CELL_CHARS + 10));
    assert.equal(c.cut, true);
    assert.equal(c.value.length, CELL_CHARS);
  });

  it('cuts a binary before hexadecimal: 32 KB of bytes, never the doubled text of all of it', () => {
    const c = cellOf(new Uint8Array(5 * 1024 * 1024).fill(0xab));
    assert.equal(c.cut, true);
    assert.equal(c.value.length, 2 + 2 * CELL_BYTES);
    assert.ok(c.value.length <= CELL_CHARS);
    assert.ok(c.value.startsWith('0xABAB'));
    assert.equal(cellOf(new Uint8Array(CELL_BYTES)).cut, false);
    assert.equal(cellOf(new Uint8Array(CELL_BYTES + 1)).cut, true);
  });

  it('cuts PostgreSQL’s bytea text and JSON alike', () => {
    assert.equal(cellOf(`\\x${'00'.repeat(CELL_CHARS)}`).value.length, CELL_CHARS);
    assert.equal(cellOf({ a: 'y'.repeat(CELL_CHARS) }).cut, true);
  });

  it('writes a date as its column says, in the one conversion', () => {
    const d = new Date(Date.UTC(2026, 2, 1, 10, 0, 0, 123));
    assert.equal(cellOf(d).value, '2026-03-01 10:00:00.123');
    assert.equal(cellOf(d, { dateOnly: true }).value, '2026-03-01');
    assert.equal(cellOf(d, { withZone: true }).value, '2026-03-01 10:00:00.123 +00:00');
    assert.equal(cellOf(d, {}).bytes, 16 + 23 * 2);
  });

  it('is not changed by the cell before it (no state kept between cells)', () => {
    cellOf('x'.repeat(CELL_CHARS + 1));
    assert.deepEqual(cellOf('abc'), { value: 'abc', cut: false, bytes: 16 + 6 });
    assert.deepEqual(cellOf(7), { value: 7, cut: false, bytes: 16 + 8 });
  });
});

describe('RunCollector', () => {
  it('keeps maxRows a set, counts the rest, and says when the set is full', () => {
    const c = new RunCollector(2);
    const set = c.open([{ name: 'a' }]);
    assert.equal(c.add(set, [1]), false);
    assert.equal(c.add(set, [2]), false);
    assert.equal(c.add(set, [3]), true);
    assert.equal(c.add(set, [4]), true);
    assert.deepEqual(set.rows, [[1], [2]]);
    assert.equal(set.rowCount, 4);
    assert.equal(set.truncated, true);
    assert.equal(set.truncatedBy, 'rows');
    // Another set of the run starts again.
    const next = c.open([{ name: 'b' }]);
    assert.equal(c.add(next, [5]), false);
    assert.equal(next.truncated, false);
  });

  it('marks the cells it cut by row and column', () => {
    const c = new RunCollector(10);
    const set = c.open([{ name: 'id' }, { name: 'body' }]);
    c.add(set, [1, 'short']);
    c.add(set, [2, 'z'.repeat(CELL_CHARS + 1)]);
    assert.deepEqual(set.cut, [[1, 1]]);
    assert.equal(set.rows[1][1].length, CELL_CHARS);
  });

  it('marks no cut when no cell was cut, and gives each row its own array', () => {
    const c = new RunCollector(10);
    const set = c.open([{ name: 'a' }, { name: 'b' }]);
    const cells = [1, 'x'];
    c.add(set, cells);
    c.add(set, cells);
    assert.equal(set.cut, undefined);
    assert.deepEqual(set.rows, [[1, 'x'], [1, 'x']]);
    assert.notEqual(set.rows[0], cells);
    assert.notEqual(set.rows[0], set.rows[1]);
  });

  it('writes each column’s dates as that column says', () => {
    const c = new RunCollector(10);
    const set = c.open([{ name: 'at' }, { name: 'day' }, { name: 'zoned' }, { name: 'n' }]);
    const d = new Date(Date.UTC(2026, 2, 1, 10, 0, 0));
    c.add(set, [d, d, d, 5], [{}, { dateOnly: true }, { withZone: true }, {}]);
    assert.deepEqual(set.rows[0], ['2026-03-01 10:00:00', '2026-03-01', '2026-03-01 10:00:00 +00:00', 5]);
    // Without options, as PostgreSQL's rows come.
    c.add(set, [d, null, 'x', 1]);
    assert.deepEqual(set.rows[1], ['2026-03-01 10:00:00', null, 'x', 1]);
  });

  it('cuts cells of several columns in one row, and counts the weight of what it kept', () => {
    const c = new RunCollector(10);
    const set = c.open([{ name: 'a' }, { name: 'b' }, { name: 'c' }]);
    const big = 'z'.repeat(CELL_CHARS + 5);
    c.add(set, [big, 'ok', big]);
    c.add(set, ['ok', 'ok', 'ok']);
    c.add(set, ['ok', big, 'ok']);
    assert.deepEqual(set.cut, [[0, 0], [0, 2], [2, 1]]);
    assert.equal(c.used, 3 * (16 + CELL_CHARS * 2) + 6 * (16 + 4));
  });

  it('spends one budget for every set of the run, then keeps nothing more', () => {
    const c = new RunCollector(1000, 1000);
    const a = c.open([{ name: 'x' }]);
    let stopped = false;
    for (let i = 0; i < 100 && !stopped; i++) stopped = c.add(a, ['x'.repeat(100)]);
    assert.equal(stopped, true);
    assert.equal(a.truncatedBy, 'budget');
    assert.ok(a.rows.length > 0 && a.rows.length < 10);
    assert.ok(c.used <= 1000);
    const b = c.open([{ name: 'y' }]);
    assert.equal(c.add(b, [1]), true);
    assert.deepEqual(b.rows, []);
    assert.equal(b.truncatedBy, 'budget');
    assert.equal(b.rowCount, 1);
  });
});

describe('stopsAtMaxRows', () => {
  const st = (verb, kind = 'read') => ({ verb, kind, tables: [], line: 1, start: 0, end: 1 });
  it('lets one read stop the server, never several statements or a write', () => {
    assert.equal(stopsAtMaxRows({ statements: [st('SELECT')] }), true);
    assert.equal(stopsAtMaxRows({ statements: [st('WITH')] }), true);
    assert.equal(stopsAtMaxRows({ statements: [st('SELECT'), st('SELECT')] }), false);
    assert.equal(stopsAtMaxRows({ statements: [st('EXEC', 'unknown')] }), false);
    assert.equal(stopsAtMaxRows({ statements: [st('UPDATE', 'write')] }), false);
    assert.equal(stopsAtMaxRows({ statements: [] }), false);
  });
});
