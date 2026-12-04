// Where a request for the console goes (a table's Query, the tree's Query in the console, a pinned
// chart, an assistant, a workspace file): into the query in use only while that one is still the blank
// a new tab starts with. Otherwise it opens its own tab: a query the user wrote or ran stays open, as
// in SSMS and Azure Data Studio. Pure, tested (tests/sqlQueryRouting.test.mjs).

/** What a new query tab starts with. */
export const newQueryText = (engine: 'postgres' | 'sqlserver'): string => (engine === 'postgres' ? 'SELECT now();\n' : 'SELECT SYSDATETIME();\n');

export interface QueryContent {
  text: string;
  database: string;
}

export function opensNewQuery(current: QueryContent | undefined, request: QueryContent, engine: 'postgres' | 'sqlserver'): boolean {
  if (!current) return false;
  // The same request again lands where it did.
  if (current.text === request.text && current.database === request.database) return false;
  const text = current.text.trim();
  return text !== '' && text !== newQueryText(engine).trim();
}
