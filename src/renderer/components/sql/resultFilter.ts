// Pure helpers for Excel-style column header filtering and sorting in SQL result grids and the Data tab.
// Kept free of runtime relative imports so `npm test` can import it directly in Node.
import type { SqlCondition, SqlConditionOp, SqlValue } from '../../../shared/types';

export type GridFilterOp = Exclude<SqlConditionOp, 'in'>;

export interface GridCondition {
  op: GridFilterOp;
  value?: string;
}

export interface GridColumnFilter {
  /** Selected value keys from the distinct values checklist (absent means all values pass). */
  included?: ReadonlySet<string>;
  /** Optional rule filter (contains, is, >, isNull…). */
  condition?: GridCondition;
}

export interface GridSort {
  column: number;
  desc: boolean;
}

export interface DistinctValueItem {
  key: string;
  value: SqlValue;
  label: string;
  count: number;
}

export function valueKey(v: SqlValue): string {
  if (v === null) return '\u0000null';
  return `${typeof v}:${String(v)}`;
}

export function valueLabel(v: SqlValue): string {
  return v === null ? 'NULL' : String(v);
}

/** localeCompare with these options builds a collator on every call: one shared collator orders the same way. */
const textCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareSqlValues(a: SqlValue, b: SqlValue, numeric: boolean): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (numeric || (typeof a === 'number' && typeof b === 'number')) {
    const na = typeof a === 'number' ? a : Number(a);
    const nb = typeof b === 'number' ? b : Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return textCollator.compare(String(a), String(b));
}

/**
 * The positions of `values` in the order of `compareSqlValues(…) * dir`, the same order as sorting them
 * with it, but each value is converted once (its number, its text) instead of in every comparison.
 */
export function sortedPositions(values: readonly SqlValue[], numeric: boolean, dir: 1 | -1): number[] {
  const kinds = new Uint8Array(values.length);
  const numbers = new Float64Array(values.length);
  const texts: (string | undefined)[] = new Array<string | undefined>(values.length);
  for (let p = 0; p < values.length; p++) {
    const v = values[p];
    if (v === null) continue;
    if (typeof v === 'number') {
      kinds[p] = 1;
      numbers[p] = v;
    } else {
      kinds[p] = typeof v === 'boolean' ? 2 : 3;
      numbers[p] = numeric ? Number(v) : NaN;
    }
  }
  const textOf = (p: number): string => {
    const v = values[p];
    if (typeof v === 'string') return v;
    return (texts[p] ??= String(v));
  };
  const compare = (p: number, q: number): number => {
    const a = values[p];
    const b = values[q];
    if (a === b) return 0;
    if (a === null) return -1;
    if (b === null) return 1;
    if (numeric || (kinds[p] === 1 && kinds[q] === 1)) {
      const na = numbers[p];
      const nb = numbers[q];
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    }
    if (kinds[p] === 2 && kinds[q] === 2) return Number(a) - Number(b);
    return textCollator.compare(textOf(p), textOf(q));
  };
  const positions = Array.from(values, (_, p) => p);
  positions.sort((p, q) => dir * compare(p, q));
  return positions;
}

/** Collects sorted distinct values and counts from `values`, capped at `limit` unique items. */
export function collectDistinctValues(
  values: readonly SqlValue[],
  numeric: boolean,
  limit = 400,
): { items: DistinctValueItem[]; truncated: boolean } {
  const map = new Map<string, DistinctValueItem>();
  let truncated = false;
  for (const v of values) {
    const key = valueKey(v);
    const existing = map.get(key);
    if (existing) {
      existing.count++;
    } else if (map.size < limit) {
      map.set(key, { key, value: v, label: valueLabel(v), count: 1 });
    } else {
      truncated = true;
    }
  }
  const items = [...map.values()].sort((a, b) => compareSqlValues(a.value, b.value, numeric));
  return { items, truncated };
}

export function matchesGridCondition(v: SqlValue, cond: GridCondition, numeric: boolean): boolean {
  if (cond.op === 'isNull') return v === null;
  if (cond.op === 'isNotNull') return v !== null;
  const target = cond.value ?? '';
  if (v === null) return cond.op === 'isNot';
  if (cond.op === 'contains') return String(v).toLowerCase().includes(target.toLowerCase());
  if (cond.op === 'startsWith') return String(v).toLowerCase().startsWith(target.toLowerCase());

  if (numeric) {
    const nv = typeof v === 'number' ? v : Number(v);
    const nt = Number(target);
    if (Number.isFinite(nv) && Number.isFinite(nt) && target.trim() !== '') {
      switch (cond.op) {
        case 'is':
          return nv === nt;
        case 'isNot':
          return nv !== nt;
        case 'gt':
          return nv > nt;
        case 'gte':
          return nv >= nt;
        case 'lt':
          return nv < nt;
        case 'lte':
          return nv <= nt;
      }
    }
  }

  const sv = String(v);
  switch (cond.op) {
    case 'is':
      return sv === target;
    case 'isNot':
      return sv !== target;
    case 'gt':
      return sv > target;
    case 'gte':
      return sv >= target;
    case 'lt':
      return sv < target;
    case 'lte':
      return sv <= target;
  }
}

export function matchesColumnFilter(v: SqlValue, filter: GridColumnFilter, numeric: boolean): boolean {
  if (filter.included && !filter.included.has(valueKey(v))) return false;
  if (filter.condition && !matchesGridCondition(v, filter.condition, numeric)) return false;
  return true;
}

/** Returns original row indices matching all active column filters. */
export function filterRowIndices(
  rows: readonly SqlValue[][],
  filters: Readonly<Record<number, GridColumnFilter>>,
  numeric: readonly boolean[],
): number[] {
  const active = Object.entries(filters)
    .map(([col, f]) => ({ col: Number(col), filter: f }))
    .filter((x) => x.filter.included !== undefined || x.filter.condition !== undefined);

  const indices: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    let ok = true;
    for (const { col, filter } of active) {
      if (!matchesColumnFilter(row[col] ?? null, filter, !!numeric[col])) {
        ok = false;
        break;
      }
    }
    if (ok) indices.push(i);
  }

  return indices;
}

/** Returns original row indices matching all active column filters, sorted by `sort`. */
export function filterAndSortRows(
  rows: readonly SqlValue[][],
  filters: Readonly<Record<number, GridColumnFilter>>,
  sort: GridSort | null,
  numeric: readonly boolean[],
): number[] {
  const indices = filterRowIndices(rows, filters, numeric);
  if (!sort) return indices;
  const col = sort.column;
  const positions = sortedPositions(indices.map((i) => rows[i][col] ?? null), !!numeric[col], sort.desc ? -1 : 1);
  return positions.map((p) => indices[p]);
}

/**
 * Converts an Excel-style checklist selection on the Data tab into `SqlCondition`s.
 * When only a few items are unchecked from a larger set, emits `isNot` / `isNotNull` so
 * unseen values on the server aren't accidentally excluded; otherwise emits `is` / `isNull` / `in`.
 */
export function buildSqlConditionsFromChecklist(
  column: string,
  allItems: readonly Pick<DistinctValueItem, 'key' | 'value'>[],
  checkedKeys: ReadonlySet<string>,
): SqlCondition[] {
  if (allItems.length === 0 || checkedKeys.size === 0 || checkedKeys.size >= allItems.length) {
    return [];
  }
  const selected = allItems.filter((x) => checkedKeys.has(x.key));
  if (selected.length === 1) {
    const only = selected[0].value;
    return [only === null ? { column, op: 'isNull' } : { column, op: 'is', value: String(only) }];
  }
  const unchecked = allItems.filter((x) => !checkedKeys.has(x.key));
  if (unchecked.length <= 3 && selected.length > allItems.length / 2) {
    return unchecked.map((x) => (x.value === null ? { column, op: 'isNotNull' } : { column, op: 'isNot', value: String(x.value) }));
  }
  return [{ column, op: 'in', values: selected.map((x) => (x.value === null ? null : String(x.value))) }];
}
