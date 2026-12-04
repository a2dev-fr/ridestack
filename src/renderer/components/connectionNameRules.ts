// The names of connections saved together (the databases checked on one server, the servers picked
// at once): one per connection, the suggestion until the user types another. Pure, tested
// (tests/connectionNameRules.test.mjs); the fields are ConnectionNames.tsx.

export interface NameRow {
  /** What tells the connection apart in the batch (its database, its server). */
  key: string;
  /** What it names, shown over the field. */
  caption: string;
  /** The name it gets when the user types nothing. */
  suggestion: string;
}

/** What the user typed, by row key. */
export type NameEdits = Record<string, string>;

/** `empty` can't be saved; `twice` and `taken` only make two tabs look alike. */
export type NameProblem = 'empty' | 'twice' | 'taken';

export const nameOf = (row: NameRow, edits: NameEdits): string => edits[row.key] ?? row.suggestion;

const same = (name: string): string => name.trim().toLowerCase();

/** The problem of each row that has one: an empty name, then one used twice in the batch, then one a saved connection has. */
export function nameProblems(rows: readonly NameRow[], edits: NameEdits, saved: readonly string[]): Map<string, NameProblem> {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(same(nameOf(row, edits)), (counts.get(same(nameOf(row, edits))) ?? 0) + 1);
  const taken = new Set(saved.map(same));
  const problems = new Map<string, NameProblem>();
  for (const row of rows) {
    const name = same(nameOf(row, edits));
    if (name === '') problems.set(row.key, 'empty');
    else if ((counts.get(name) ?? 0) > 1) problems.set(row.key, 'twice');
    else if (taken.has(name)) problems.set(row.key, 'taken');
  }
  return problems;
}

/** Whether every row has a name to save with. */
export const allNamed = (rows: readonly NameRow[], edits: NameEdits): boolean => rows.every((row) => nameOf(row, edits).trim() !== '');
