import type { SqlObject } from '../../../shared/types';

/** Keep each connected set of tables together, using the catalog order to break ties. */
export function orderTablesByRelations(tables: SqlObject[]): SqlObject[] {
  const key = ({ schema, name }: { schema: string; name: string }): string => `${schema}\0${name}`;
  const positions = new Map(tables.map((table, i) => [key(table), i]));
  const neighbors = tables.map(() => new Set<number>());
  for (const [i, table] of tables.entries()) {
    for (const reference of table.references ?? []) {
      const j = positions.get(key(reference));
      if (j === undefined || i === j) continue;
      neighbors[i].add(j);
      neighbors[j].add(i);
    }
  }

  // Start at endpoints when possible so that simple chains stay contiguous edge by edge.
  const indices = tables.map((_, i) => i);
  const starts = [...indices.filter((i) => neighbors[i].size === 1), ...indices];
  const groups: SqlObject[][] = [];
  const visited = new Set<number>();
  for (const start of starts) {
    if (visited.has(start)) continue;
    const group: SqlObject[] = [];
    const pending = [start];
    let first = start;
    while (pending.length > 0) {
      const i = pending.pop()!;
      if (visited.has(i)) continue;
      visited.add(i);
      first = Math.min(first, i);
      group.push(tables[i]);
      const next = [...neighbors[i]].sort((a, b) => b - a);
      for (const j of next) if (!visited.has(j)) pending.push(j);
    }
    groups[first] = group;
  }
  return groups.flat();
}
