// What a SQL text will do, before it is sent (decisions 5A and 6A): read, write, change the
// session, control the transaction, or something Ridestack can't tell (dynamic SQL, EXEC). The
// console's seat belt shows it; main refuses what the tab's environment doesn't allow. SQL
// Server has no read-only session, so this classification is its guard and anything not
// recognized counts as a write; PostgreSQL runs everything in a READ ONLY transaction, which
// the server enforces, and only what would end that transaction is refused here.
// Pure: no imports but types (tests/sqlClassify.test.mjs reads it directly).
import type { AllowLevel, SqlChangeKind, SqlEngine } from './types';

export type SqlTokenKind = 'word' | 'quoted' | 'string' | 'number' | 'punct' | 'variable';

export interface SqlToken {
  kind: SqlTokenKind;
  /** The text as written. */
  text: string;
  /** Upper case for words, the name without its quotes for quoted identifiers. */
  value: string;
  start: number;
  end: number;
  /** Parentheses around it. */
  depth: number;
}

export type StatementKind = 'read' | 'write' | 'session' | 'transaction' | 'unknown';

export interface ClassifiedStatement {
  /** "SELECT", "UPDATE", "EXEC"… */
  verb: string;
  kind: StatementKind;
  /** The tables it names (FROM, JOIN, INTO, UPDATE…), as written. */
  tables: string[];
  /** 1-based line of its verb. */
  line: number;
  start: number;
  end: number;
  /** An UPDATE or a DELETE without WHERE: every row. */
  noWhere?: boolean;
  /** The kinds of change it makes (decision 17A's rules), every one its words name. */
  kinds?: SqlChangeKind[];
  /** Why it is unknown, refused or worth a word. */
  reason?: string;
}

export interface Classification {
  /** The whole text: a write as soon as one statement writes; unknown as soon as one can't be told. */
  kind: 'read' | 'write' | 'unknown';
  statements: ClassifiedStatement[];
  tables: string[];
  /** Transaction control: refused on PostgreSQL (it would end Ridestack's READ ONLY transaction). */
  transactionControl: boolean;
  /** A text that doesn't tokenize (an unclosed string or comment). */
  incomplete?: string;
}

const GO_LINE = /^\s*go(\s+\d+)?\s*(--.*)?$/i;

function batchSeparators(text: string, tokens: SqlToken[]): { from: number; to: number }[] {
  const separators = [];
  for (const token of tokens) {
    if (token.kind !== 'word' || token.value !== 'GO') continue;
    const from = token.start === 0 ? 0 : text.lastIndexOf('\n', token.start - 1) + 1;
    const newline = text.indexOf('\n', token.end);
    const to = newline < 0 ? text.length : newline + 1;
    if (GO_LINE.test(text.slice(from, to).trimEnd())) separators.push({ from, to });
  }
  return separators;
}

/** Splits a T-SQL script at GO lines outside strings, quoted names and comments. */
export function splitBatches(text: string): { text: string; line: number }[] {
  const batches = [];
  let from = 0;
  const separators = /\bgo\b/i.test(text) ? batchSeparators(text, tokenize('sqlserver', text, true)) : [];
  for (const separator of [...separators, { from: text.length, to: text.length }]) {
    const chunk = text.slice(from, separator.from);
    const body = separator.from === text.length ? chunk : chunk.replace(/\r?\n$/, '');
    if (body.trim()) batches.push({ text: body, line: lineOf(text, from) });
    from = separator.to;
  }
  return batches;
}

/** The tokens of a SQL text, comments left out. Throws on an unclosed string, identifier or comment. */
export function tokenize(engine: SqlEngine, text: string, keepUnfinished = false): SqlToken[] {
  const tokens: SqlToken[] = [];
  let i = 0;
  let depth = 0;
  const n = text.length;
  const push = (kind: SqlTokenKind, start: number, end: number, value?: string): void => {
    const raw = text.slice(start, end);
    tokens.push({ kind, text: raw, value: value ?? (kind === 'word' ? raw.toUpperCase() : raw), start, end, depth });
  };
  const unfinished = (message: string, start: number, kind?: 'string' | 'quoted'): SqlToken[] => {
    if (!keepUnfinished) throw new Error(message);
    if (kind) push(kind, start, n);
    return tokens;
  };
  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '-' && next === '-') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      const start = i;
      // Block comments nest, in both engines.
      let level = 1;
      i += 2;
      while (i < n && level > 0) {
        if (text[i] === '/' && text[i + 1] === '*') {
          level++;
          i += 2;
        } else if (text[i] === '*' && text[i + 1] === '/') {
          level--;
          i += 2;
        } else i++;
      }
      if (level > 0) return unfinished('A comment isn’t closed.', start);
      continue;
    }
    const start = i;
    // Strings: 'a''b', N'…' (T-SQL), E'…' with backslashes, B'…', X'…', U&'…' (PostgreSQL).
    const prefixed = /[nNeEbBxX]/.test(c) && next === "'" ? 1 : c.toUpperCase() === 'U' && next === '&' && text[i + 2] === "'" ? 2 : 0;
    if (c === "'" || prefixed) {
      const backslash = engine === 'postgres' && (c === 'e' || c === 'E') && prefixed === 1;
      i += prefixed + 1;
      for (;;) {
        if (i >= n) return unfinished('A string isn’t closed.', start, 'string');
        if (backslash && text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === "'") {
          if (text[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      push('string', start, i);
      continue;
    }
    // PostgreSQL's dollar quoting: $$…$$, $tag$…$tag$.
    if (engine === 'postgres' && c === '$') {
      const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 70));
      if (tag) {
        const close = text.indexOf(tag[0], i + tag[0].length);
        if (close < 0) return unfinished('A $-quoted string isn’t closed.', start, 'string');
        i = close + tag[0].length;
        push('string', start, i);
        continue;
      }
      if (/\d/.test(next ?? '')) {
        i++;
        while (i < n && /\d/.test(text[i])) i++;
        push('variable', start, i);
        continue;
      }
    }
    if (c === '"' || (engine === 'sqlserver' && c === '[')) {
      const close = c === '[' ? ']' : '"';
      i++;
      let value = '';
      for (;;) {
        if (i >= n) return unfinished('A quoted name isn’t closed.', start, 'quoted');
        if (text[i] === close) {
          if (text[i + 1] === close) {
            value += close;
            i += 2;
            continue;
          }
          i++;
          break;
        }
        value += text[i++];
      }
      push('quoted', start, i, value);
      continue;
    }
    if (engine === 'sqlserver' && c === '@') {
      i++;
      while (i < n && /[\w@$#]/.test(text[i])) i++;
      push('variable', start, i);
      continue;
    }
    if (/[A-Za-z_#À-￿]/.test(c)) {
      i++;
      while (i < n && /[\w$#À-￿]/.test(text[i])) i++;
      push('word', start, i);
      continue;
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(next ?? ''))) {
      i++;
      while (i < n && /[\d.eE]/.test(text[i])) i++;
      push('number', start, i);
      continue;
    }
    if (c === '(') {
      push('punct', i, i + 1);
      depth++;
      i++;
      continue;
    }
    if (c === ')') {
      depth = Math.max(0, depth - 1);
      push('punct', i, i + 1);
      i++;
      continue;
    }
    if (c === ':' && next === ':') {
      push('punct', i, i + 2);
      i += 2;
      continue;
    }
    push('punct', i, i + 1);
    i++;
  }
  return tokens;
}

export interface SqlQueryRange {
  from: number;
  to: number;
  kind: 'statement' | 'batch' | 'selection' | 'script';
}

/** Executable ranges in editor text. Keep T-SQL constructs that need batch scope together. */
export function sqlQueryRanges(engine: SqlEngine, text: string): SqlQueryRange[] {
  const tokens = tokenize(engine, text, true);
  const separators = engine === 'sqlserver' ? batchSeparators(text, tokens) : [];
  const ranges: SqlQueryRange[] = [];
  const append = (from: number, to: number, kind: SqlQueryRange['kind']): void => {
    const body = text.slice(from, to);
    ranges.push({ from: from + body.length - body.trimStart().length, to: from + body.trimEnd().length, kind });
  };

  let from = 0;
  let index = 0;
  for (const separator of [...separators, { from: text.length, to: text.length }]) {
    const first = index;
    while (index < tokens.length && tokens[index].start < separator.from) index++;
    const batch = tokens.slice(first, index);
    while (index < tokens.length && tokens[index].start < separator.to) index++;
    if (batch.some((token) => token.text !== ';')) {
      const keepsBatch = engine === 'sqlserver' && batch.some((token) =>
        (token.kind === 'variable' && !token.text.startsWith('@@')) ||
        ((token.kind === 'word' || token.kind === 'quoted') && token.value.startsWith('#')) ||
        (token.depth === 0 && token.kind === 'word' && ['BEGIN', 'DECLARE', 'IF', 'WHILE', 'GOTO', 'PROCEDURE', 'PROC', 'FUNCTION', 'TRIGGER'].includes(token.value)),
      );
      if (keepsBatch) append(from, separator.from, 'batch');
      else {
        let start = from;
        let hasSql = false;
        let startsWithRead = false;
        let seenSelect = false;
        for (const [i, token] of batch.entries()) {
          if (token.kind === 'punct' && token.text === ';' && token.depth === 0) {
            if (hasSql) append(start, token.end, 'statement');
            start = token.end;
            hasSql = false;
            seenSelect = false;
            continue;
          }
          if (!hasSql) startsWithRead = token.kind === 'word' && ['SELECT', 'WITH'].includes(token.value);
          if (engine === 'sqlserver' && startsWithRead && token.kind === 'word' && token.depth === 0) {
            // A T-SQL read doesn't need a trailing semicolon. Its CTE and set operations stay with it.
            const previous = batch[i - 1];
            const previousKeyword = previous?.kind === 'word' ? previous.value : '';
            const setOperator = previousKeyword === 'ALL' || previousKeyword === 'DISTINCT' ? batch[i - 2]?.value : previousKeyword;
            if (seenSelect && ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE'].includes(token.value) &&
                !['UNION', 'INTERSECT', 'EXCEPT', 'FOR', 'ON'].includes(setOperator) && previous?.text !== '.') {
              append(start, token.start, 'statement');
              start = token.start;
              startsWithRead = token.value === 'SELECT';
              seenSelect = false;
            }
            if (token.value === 'SELECT') seenSelect = true;
          }
          hasSql = true;
        }
        if (hasSql) append(start, separator.from, 'statement');
      }
    }
    from = separator.to;
  }
  return ranges;
}

/** A selection takes precedence. Between statements, use the adjacent range on the same line. */
export function sqlQueryAt(text: string, ranges: SqlQueryRange[], from: number, to: number): SqlQueryRange | null {
  if (from !== to) return text.slice(from, to).trim() ? { from, to, kind: 'selection' } : null;
  const inside = ranges.find((range) => range.from <= from && from < range.to);
  if (inside) return inside;
  const lineStart = from === 0 ? 0 : text.lastIndexOf('\n', from - 1) + 1;
  const lineEnd = text.indexOf('\n', from);
  return ranges.findLast((range) => lineStart <= range.to && range.to <= from) ??
    ranges.find((range) => range.from > from && (lineEnd < 0 || range.from <= lineEnd)) ?? null;
}

/** Statements that only write: their verb says so. */
const WRITE_VERBS = new Set([
  'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'TRUNCATE', 'CREATE', 'ALTER', 'DROP', 'GRANT', 'REVOKE', 'DENY', 'BULK',
  'BACKUP', 'RESTORE', 'KILL', 'SHUTDOWN', 'RECONFIGURE', 'WRITETEXT', 'UPDATETEXT', 'COPY', 'VACUUM', 'ANALYZE',
  'REINDEX', 'CLUSTER', 'REFRESH', 'LOCK', 'COMMENT', 'SECURITY', 'IMPORT', 'NOTIFY', 'CHECKPOINT', 'REASSIGN',
  'UPSERT', 'REPLACE', 'RENAME', 'DISABLE', 'ENABLE', 'LOAD',
]);

/** Words that can't be told: they run other code, or reach outside. */
const UNKNOWN_WORDS = new Set(['EXEC', 'EXECUTE', 'CALL', 'DO', 'DBCC', 'OPENROWSET', 'OPENQUERY', 'OPENDATASOURCE', 'SP_EXECUTESQL']);

/** SQL Server's system procedures that only read, which EXEC may run. */
const READ_PROCEDURES = new Set([
  'SP_HELP', 'SP_HELPTEXT', 'SP_HELPINDEX', 'SP_HELPCONSTRAINT', 'SP_COLUMNS', 'SP_TABLES', 'SP_WHO', 'SP_WHO2',
  'SP_SPACEUSED', 'SP_HELPDB', 'SP_LOCK', 'SP_DATABASES', 'SP_SERVER_INFO', 'SP_STATISTICS', 'SP_PKEYS', 'SP_FKEYS',
  'SP_STORED_PROCEDURES', 'SP_DESCRIBE_FIRST_RESULT_SET', 'SP_HELPROLE', 'SP_HELPUSER', 'SP_HELPROLEMEMBER',
  'SP_DEPENDS', 'SP_HELPSTATS', 'SP_HELPFILE', 'SP_HELPFILEGROUP', 'SP_SPROC_COLUMNS', 'SP_SPECIAL_COLUMNS',
]);

/** PostgreSQL functions that act although the transaction is read only, or outlive it. */
const POSTGRES_SIDE_EFFECTS =
  /^(dblink\w*|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_switch_wal|pg_promote|pg_create_restore_point|pg_create_\w*replication_slot|pg_drop_replication_slot|pg_replication_origin_\w+|pg_file_write|pg_file_unlink|pg_file_rename|lo_import|lo_export|lo_unlink|lo_create|lo_creat|lo_from_bytea|lo_put|pg_logical_emit_message|set_config|pg_advisory_lock\w*|pg_advisory_xact_lock\w*|pg_try_advisory_lock\w*|pg_notify|pg_sleep_until|pg_stat_reset\w*|pg_import_system_collations)$/i;

const STARTERS_TSQL = new Set([
  'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'WITH', 'CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'GRANT', 'REVOKE',
  'DENY', 'EXEC', 'EXECUTE', 'DECLARE', 'SET', 'PRINT', 'USE', 'BEGIN', 'COMMIT', 'ROLLBACK', 'SAVE', 'IF', 'WHILE',
  'RETURN', 'RAISERROR', 'THROW', 'WAITFOR', 'DBCC', 'BACKUP', 'RESTORE', 'KILL', 'BULK', 'OPEN', 'FETCH', 'CLOSE',
  'DEALLOCATE', 'REVERT', 'CHECKPOINT', 'RECONFIGURE', 'SHUTDOWN', 'BREAK', 'CONTINUE', 'GOTO', 'ELSE', 'END',
]);

/** The 1-based line of an offset. */
function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

/** A name as written (schema.table, [db].[schema].[table], "public"."orders"), from tokens[i]. */
function nameAt(tokens: SqlToken[], i: number): { name: string; next: number } | null {
  const parts: string[] = [];
  let j = i;
  while (j < tokens.length) {
    const t = tokens[j];
    if (t.kind !== 'word' && t.kind !== 'quoted' && !(t.kind === 'punct' && t.text === '#')) break;
    parts.push(t.kind === 'quoted' ? t.value : t.text);
    if (tokens[j + 1]?.text === '.') j += 2;
    else {
      j++;
      break;
    }
  }
  return parts.length > 0 ? { name: parts.join('.'), next: j } : null;
}

const TABLE_BEFORE = new Set(['FROM', 'JOIN', 'INTO', 'UPDATE', 'TABLE', 'MERGE', 'USING', 'APPLY']);
const NOT_TABLES = new Set(['SELECT', 'LATERAL', 'ONLY', 'UNNEST', 'VALUES', 'OPENJSON', 'STRING_SPLIT', 'GENERATE_SERIES', 'TOP', 'SET']);

function segment(engine: SqlEngine, text: string, tokens: SqlToken[]): ClassifiedStatement[] {
  if (tokens.length === 0) return [];
  const out: ClassifiedStatement[] = [];
  const first = tokens[0];
  const at = (k: number): SqlToken | undefined => tokens[k];
  const word = (k: number): string => (at(k)?.kind === 'word' ? at(k)!.value : '');
  const tables: string[] = [];
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.kind !== 'word' || !TABLE_BEFORE.has(t.value)) continue;
    if (t.value === 'UPDATE' && (word(k - 1) === 'FOR' || word(k - 1) === 'ON')) continue;
    let j = k + 1;
    if (t.value === 'MERGE' && word(j) === 'INTO') j++;
    if (word(j) === 'ONLY' || word(j) === 'LATERAL') j++;
    const nm = nameAt(tokens, j);
    if (nm && !NOT_TABLES.has(nm.name.toUpperCase()) && at(nm.next)?.text !== '(') tables.push(nm.name);
  }
  const mk = (verb: string, kind: StatementKind, token: SqlToken, extra: Partial<ClassifiedStatement> = {}): ClassifiedStatement => ({
    verb,
    kind,
    tables: [...new Set(tables)],
    line: lineOf(text, token.start),
    start: tokens[0].start,
    end: tokens[tokens.length - 1].end,
    ...extra,
  });

  let found: ClassifiedStatement | null = null;
  const kinds = new Set<SqlChangeKind>();
  let noWhere = false;
  let openCases = 0;
  const note = (s: ClassifiedStatement): void => {
    // The strongest one wins: unknown, then write, transaction, session, read.
    const rank: Record<StatementKind, number> = { read: 0, session: 1, transaction: 2, write: 3, unknown: 4 };
    if (!found || rank[s.kind] > rank[found.kind]) found = s;
  };

  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.kind !== 'word') continue;
    const prev = word(k - 1);
    const v = t.value;
    // A word right after a dot is a name's part ("o.update"), not a keyword.
    if (at(k - 1)?.text === '.') continue;
    // A CASE expression's END closes it: never a statement (PostgreSQL's END would commit).
    if (v === 'CASE') {
      openCases++;
      continue;
    }
    if (v === 'END' && openCases > 0) {
      openCases--;
      continue;
    }
    if (v === 'UPDATE' && (prev === 'FOR' || prev === 'ON' || at(k + 1)?.text === '(')) {
      if (prev === 'FOR') note(mk('SELECT … FOR UPDATE', 'write', t, { reason: 'It locks the rows it reads.' }));
      continue;
    }
    if ((v === 'DELETE' || v === 'INSERT') && prev === 'ON') continue;
    if (v === 'REPLACE' && (prev === 'OR' || at(k + 1)?.text === '(')) continue;
    if ((v === 'ENABLE' || v === 'DISABLE' || v === 'RENAME' || v === 'LOAD' || v === 'LOCK' || v === 'COMMENT' || v === 'SECURITY' || v === 'IMPORT' || v === 'REFRESH' || v === 'CLUSTER' || v === 'ANALYZE' || v === 'COPY' || v === 'UPSERT') && k !== 0 && !isStatementStart(tokens, k)) continue;
    if (v === 'ANALYZE' && prev === 'EXPLAIN') continue;
    if (v === 'ANALYZE' && at(k - 1)?.text === '(' && word(k - 2) === 'EXPLAIN') continue;
    if (v === 'CHECKPOINT' && !isStatementStart(tokens, k)) continue;
    if (WRITE_VERBS.has(v)) {
      const verb = v;
      const extra: Partial<ClassifiedStatement> = {};
      kinds.add(changeKindOf(v, word(k + 1)));
      if (v === 'UPDATE' || v === 'DELETE') {
        // Its WHERE comes before the next statement's verb (T-SQL's statements without ';').
        const rest = tokens.slice(k + 1);
        const end = rest.findIndex((x, i) => i > 0 && x.kind === 'word' && x.depth === t.depth && WRITE_VERBS.has(x.value) && isStatementStart(rest, i));
        const own = end < 0 ? rest : rest.slice(0, end);
        if (!own.some((x) => x.kind === 'word' && x.value === 'WHERE' && x.depth === t.depth)) {
          extra.noWhere = true;
          noWhere = true;
        }
      }
      note(mk(verb, 'write', t, extra));
      continue;
    }
    if (v === 'INTO' && !['INSERT', 'MERGE'].includes(prev) && engine === 'sqlserver' && word(k + 1) !== '@' && at(k + 1)?.kind !== 'variable') {
      // SELECT … INTO creates a table (FETCH … INTO @v only fills variables).
      if (!tokens.slice(0, k).some((x) => x.kind === 'word' && (x.value === 'INSERT' || x.value === 'FETCH' || x.value === 'MERGE'))) {
        kinds.add('create');
        note(mk('SELECT … INTO', 'write', t, { reason: 'It creates a table.' }));
      }
      continue;
    }
    if (v === 'INTO' && engine === 'postgres' && !['INSERT', 'MERGE', 'COPY'].includes(prev)) {
      if (tokens.slice(0, k).some((x) => x.kind === 'word' && x.value === 'SELECT') && !tokens.slice(0, k).some((x) => x.kind === 'word' && (x.value === 'INSERT' || x.value === 'MERGE'))) {
        kinds.add('create');
        note(mk('SELECT … INTO', 'write', t, { reason: 'It creates a table.' }));
      }
      continue;
    }
    if (UNKNOWN_WORDS.has(v)) {
      if (!v.startsWith('OPEN')) kinds.add('exec');
      if ((v === 'EXEC' || v === 'EXECUTE') && engine === 'sqlserver') {
        // EXEC sp_help 'x' reads; EXEC('…'), EXEC @sql and any other procedure can't be told.
        let j = k + 1;
        if (at(j)?.kind === 'variable' && at(j + 1)?.text === '=') j += 2;
        const nm = nameAt(tokens, j);
        const proc = nm?.name.split('.').pop()?.toUpperCase();
        if (proc && READ_PROCEDURES.has(proc)) {
          note(mk(`EXEC ${nm!.name}`, 'read', t));
          continue;
        }
        note(mk(nm ? `EXEC ${nm.name}` : 'EXEC', 'unknown', t, { reason: nm ? 'Ridestack can’t tell what a procedure does.' : 'Dynamic SQL: Ridestack can’t tell what it does.' }));
        continue;
      }
      if (v === 'EXECUTE' && engine === 'postgres') {
        // A prepared statement: what it does was decided by PREPARE.
        note(mk('EXECUTE', 'unknown', t, { reason: 'Ridestack can’t tell what a prepared statement does.' }));
        continue;
      }
      if (v === 'DO' && engine === 'sqlserver') continue;
      if (v === 'DO' && !isStatementStart(tokens, k)) continue;
      note(mk(v, 'unknown', t, { reason: v === 'CALL' || v === 'DO' ? 'Ridestack can’t tell what a procedure does.' : `Ridestack can’t tell what ${v} does.` }));
      continue;
    }
    if (engine === 'postgres' && at(k + 1)?.text === '(' && POSTGRES_SIDE_EFFECTS.test(t.text)) {
      kinds.add('exec');
      note(mk(`${t.text}()`, 'unknown', t, { reason: `${t.text}() acts even in a read-only transaction.` }));
      continue;
    }
    if (engine === 'sqlserver' && /^XP_/i.test(t.text) && isStatementStart(tokens, k)) {
      kinds.add('exec');
      note(mk(t.text, 'unknown', t, { reason: 'An extended procedure: Ridestack can’t tell what it does.' }));
      continue;
    }
    if (!isStatementStart(tokens, k)) continue;
    switch (v) {
      case 'SELECT':
      case 'WITH':
      case 'VALUES':
      case 'TABLE':
      case 'SHOW':
      case 'EXPLAIN':
      case 'WAITFOR':
      case 'RAISERROR':
      case 'THROW':
      case 'PRINT':
      case 'FETCH':
      case 'OPEN':
      case 'CLOSE':
      case 'DEALLOCATE':
      case 'RETURN':
      case 'IF':
      case 'WHILE':
      case 'ELSE':
      case 'BREAK':
      case 'CONTINUE':
      case 'GOTO':
      case 'REVERT':
        note(mk(v === 'WITH' ? 'SELECT' : v, 'read', t));
        break;
      case 'DECLARE':
        note(mk(v, engine === 'postgres' ? 'unknown' : 'session', t, engine === 'postgres' ? { reason: 'A cursor: Ridestack runs single statements.' } : {}));
        break;
      case 'SET':
      case 'RESET':
      case 'DISCARD':
      case 'LISTEN':
      case 'UNLISTEN':
      case 'PREPARE':
        if (engine === 'postgres' && v === 'SET' && (word(k + 1) === 'TRANSACTION' || (word(k + 1) === 'SESSION' && word(k + 2) === 'CHARACTERISTICS'))) {
          note(mk('SET TRANSACTION', 'transaction', t, { reason: 'It would change Ridestack’s read-only transaction.' }));
        } else if (engine === 'postgres' && v === 'PREPARE' && word(k + 1) === 'TRANSACTION') {
          note(mk('PREPARE TRANSACTION', 'transaction', t));
        } else note(mk(v, 'session', t));
        break;
      case 'USE':
        note(mk('USE', 'unknown', t, { reason: 'Pick the database in the console’s bar instead.' }));
        break;
      case 'BEGIN':
        if (engine === 'sqlserver') {
          const w = word(k + 1);
          if (w === 'TRAN' || w === 'TRANSACTION' || w === 'DISTRIBUTED') note(mk('BEGIN TRANSACTION', 'transaction', t));
          // BEGIN … END, BEGIN TRY: a block.
        } else note(mk('BEGIN', 'transaction', t, { reason: 'It would end Ridestack’s read-only transaction.' }));
        break;
      case 'START':
      case 'ABORT':
        if (engine === 'postgres') note(mk(v, 'transaction', t, { reason: 'It would end Ridestack’s read-only transaction.' }));
        break;
      case 'END':
        if (engine === 'postgres') note(mk('END', 'transaction', t, { reason: 'END commits: it would end Ridestack’s read-only transaction.' }));
        break;
      case 'COMMIT':
      case 'ROLLBACK':
      case 'SAVE':
      case 'SAVEPOINT':
      case 'RELEASE':
        note(mk(v, 'transaction', t, engine === 'postgres' && (v === 'COMMIT' || v === 'ROLLBACK') && word(k + 1) !== 'TO' ? { reason: 'It would end Ridestack’s read-only transaction.' } : {}));
        break;
      default:
        if (k === 0 || at(k - 1)?.text === ';') note(mk(v, 'unknown', t, { reason: `Ridestack doesn’t know ${t.text}.` }));
    }
  }
  if (found) {
    const f = found as ClassifiedStatement;
    // EXEC sp_help reads: it makes no change.
    if (f.kind !== 'read') {
      if (kinds.size > 0) f.kinds = [...kinds];
      if (noWhere) f.noWhere = true;
    }
    out.push(f);
  }
  else if (first.kind !== 'punct' || first.text !== ';') out.push(mk(first.kind === 'word' ? first.value : first.text, 'unknown', first, { reason: 'Ridestack can’t tell what this does.' }));
  return out;
}

/** Whether tokens[k] begins a statement: the first word, after ';', or after a block's BEGIN, THEN, ELSE, AS… */
function isStatementStart(tokens: SqlToken[], k: number): boolean {
  if (k === 0) return true;
  const p = tokens[k - 1];
  if (p.kind === 'punct' && (p.text === ';' || p.text === ')')) return p.text === ';' || STARTERS_TSQL.has(tokens[k].value);
  if (p.kind === 'word' && ['BEGIN', 'ELSE', 'THEN', 'AS', 'TRY', 'CATCH', 'END'].includes(p.value)) return true;
  return STARTERS_TSQL.has(tokens[k].value) && tokens[k].depth === 0 && !['UNION', 'EXCEPT', 'INTERSECT', 'ALL', 'DISTINCT', 'EXISTS', 'IN', 'SELECT', 'FOR', 'ON', 'OR', 'AND', 'NOT', 'WHEN', 'MATCHED'].includes(p.value);
}

/** Classifies a SQL text (a whole script; T-SQL's GO lines split it into batches first). */
export function classifySql(engine: SqlEngine, text: string): Classification {
  const statements: ClassifiedStatement[] = [];
  const chunks = engine === 'sqlserver' ? splitBatches(text) : [{ text, line: 1 }];
  let incomplete: string | undefined;
  let offset = 0;
  for (const chunk of chunks) {
    const base = text.indexOf(chunk.text, offset);
    offset = base + chunk.text.length;
    let tokens: SqlToken[];
    try {
      tokens = tokenize(engine, chunk.text);
    } catch (e) {
      incomplete = (e as Error).message;
      break;
    }
    // Segments end at ';' outside parentheses (and T-SQL's statements without one are seen together).
    let seg: SqlToken[] = [];
    const flush = (): void => {
      if (seg.length === 0) return;
      for (const s of segment(engine, chunk.text, seg)) {
        statements.push({ ...s, line: s.line + chunk.line - 1, start: s.start + base, end: s.end + base });
      }
      seg = [];
    };
    for (const t of tokens) {
      if (t.kind === 'punct' && t.text === ';' && t.depth === 0) flush();
      else seg.push(t);
    }
    flush();
  }
  const tables = [...new Set(statements.flatMap((s) => s.tables))];
  const transactionControl = statements.some((s) => s.kind === 'transaction');
  let kind: Classification['kind'] = 'read';
  if (incomplete || statements.some((s) => s.kind === 'unknown')) kind = 'unknown';
  else if (statements.some((s) => s.kind === 'write')) kind = 'write';
  return { kind, statements, tables, transactionControl, ...(incomplete ? { incomplete } : {}) };
}

/**
 * Whether a read-only tab may send this text, and why not (decision 6A). SQL Server: only
 * what is read or only changes the session; anything not recognized counts as a write.
 * PostgreSQL: the READ ONLY transaction refuses writes itself; only what would end it, or a
 * function that acts even so, is refused before sending.
 */
export function readOnlyRefusal(engine: SqlEngine, c: Classification): string | null {
  if (c.incomplete) return c.incomplete;
  if (c.statements.length === 0) return 'There is nothing to run.';
  if (engine === 'postgres') {
    const tx = c.statements.find((s) => s.kind === 'transaction' && s.reason);
    if (tx) return `${tx.verb}, line ${tx.line}: ${tx.reason}`;
    const fn = c.statements.find((s) => s.kind === 'unknown' && s.verb.endsWith('()'));
    if (fn) return `Line ${fn.line}: ${fn.reason}`;
    return null;
  }
  const bad = c.statements.find((s) => s.kind === 'write' || s.kind === 'unknown');
  if (!bad) return null;
  if (bad.kind === 'write') return `${bad.verb}, line ${bad.line}: this tab reads only, and Ridestack doesn’t send changes from the console yet.`;
  return `${bad.verb}, line ${bad.line}: ${bad.reason ?? 'Ridestack can’t tell what it does'} Anything it can’t tell counts as a change, which this tab doesn’t send.`;
}

// ─── IntelliSense helpers (13A): the tables a statement names, and the joins its keys offer ──

const NOT_ALIASES = new Set([
  'WHERE', 'ON', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'GROUP', 'ORDER', 'HAVING', 'UNION', 'EXCEPT',
  'INTERSECT', 'LIMIT', 'OFFSET', 'SET', 'VALUES', 'USING', 'WITH', 'AS', 'NATURAL', 'APPLY', 'FOR', 'OPTION', 'WINDOW',
  'RETURNING', 'SELECT', 'FROM', 'AND', 'OR', 'NOT', 'LATERAL', 'TABLESAMPLE', 'FETCH', 'INTO', 'OUTPUT',
]);

/** The tables a text names after FROM, JOIN, UPDATE or INTO, by the alias they get (or their own name). */
export function aliasesOf(engine: SqlEngine, text: string): Map<string, string> {
  let tokens: SqlToken[];
  try {
    tokens = tokenize(engine, text);
  } catch {
    // An unclosed string at the cursor: read what comes before it.
    try {
      tokens = tokenize(engine, text.slice(0, Math.max(text.lastIndexOf("'"), 0)));
    } catch {
      return new Map();
    }
  }
  const out = new Map<string, string>();
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.kind !== 'word' || !['FROM', 'JOIN', 'UPDATE', 'INTO'].includes(t.value)) continue;
    let j = k + 1;
    for (;;) {
      const nm = nameAt(tokens, j);
      if (!nm || tokens[nm.next]?.text === '(') break;
      let a = nm.next;
      if (tokens[a]?.kind === 'word' && tokens[a].value === 'AS') a++;
      const alias = tokens[a];
      const table = nm.name;
      if (alias && (alias.kind === 'quoted' || (alias.kind === 'word' && !NOT_ALIASES.has(alias.value)))) {
        out.set((alias.kind === 'quoted' ? alias.value : alias.text).toLowerCase(), table);
        j = a + 1;
      } else {
        out.set(table.split('.').pop()!.toLowerCase(), table);
        j = a;
      }
      // FROM a, b: the next one after a comma.
      if (t.value === 'FROM' && tokens[j]?.text === ',') {
        j++;
        continue;
      }
      break;
    }
  }
  return out;
}

export interface JoinCatalog {
  foreignKeys: { schema: string; table: string; columns: string[]; refSchema: string; refTable: string; refColumns: string[] }[];
}

/** A short alias for a table: its capitals or first letter, lower case, not taken. */
export function aliasFor(table: string, taken: Set<string>): string {
  const words = table.split(/[_\s-]+|(?=[A-Z])/).filter(Boolean);
  const base = (words.map((w) => w[0]).join('') || 't').toLowerCase().slice(0, 3);
  let alias = base;
  for (let i = 2; taken.has(alias); i++) alias = `${base}${i}`;
  return alias;
}

/**
 * After "JOIN ", the tables a foreign key links to those already named, with their ON:
 * "Customers c ON c.Id = o.CustomerId". `before` is the text up to the cursor.
 */
export function joinSuggestions(engine: SqlEngine, catalog: JoinCatalog, before: string): { label: string; apply: string; detail: string }[] {
  if (!/\bJOIN\s+[\w."[\]]*$/i.test(before)) return [];
  const scope = aliasesOf(engine, before.replace(/\bJOIN\s+[\w."[\]]*$/i, ''));
  const taken = new Set(scope.keys());
  const q = (n: string): string => (/^[A-Za-z_][\w]*$/.test(n) ? n : engine === 'sqlserver' ? `[${n.replace(/]/g, ']]')}]` : `"${n.replace(/"/g, '""')}"`);
  const same = (written: string, schema: string, table: string): boolean => {
    const parts = written.toLowerCase().split('.');
    return parts[parts.length - 1] === table.toLowerCase() && (parts.length < 2 || parts[parts.length - 2] === schema.toLowerCase());
  };
  const out: { label: string; apply: string; detail: string }[] = [];
  for (const [alias, written] of scope) {
    for (const fk of catalog.foreignKeys) {
      // This side holds the key: join what it references.
      const fromHere = same(written, fk.schema, fk.table);
      const toHere = same(written, fk.refSchema, fk.refTable);
      if (!fromHere && !toHere) continue;
      const other = fromHere ? { schema: fk.refSchema, table: fk.refTable, cols: fk.refColumns } : { schema: fk.schema, table: fk.table, cols: fk.columns };
      const mine = fromHere ? fk.columns : fk.refColumns;
      const a = aliasFor(other.table, taken);
      const on = other.cols.map((c, i) => `${a}.${q(c)} = ${alias}.${q(mine[i])}`).join(' AND ');
      const name = other.schema === 'dbo' || other.schema === 'public' ? q(other.table) : `${q(other.schema)}.${q(other.table)}`;
      const apply = `${name} ${a} ON ${on}`;
      if (!out.some((o) => o.apply === apply)) out.push({ label: apply, apply, detail: fromHere ? 'its key' : 'a key to it' });
    }
  }
  return out;
}

// ─── Changes (lot 2): the kinds of statement, the console's seat belt ──────────────────────

/** The kind of change a write verb makes; CREATE, ALTER and DROP of a LOGIN, USER or ROLE count with GRANT. */
function changeKindOf(verb: string, next: string): SqlChangeKind {
  if ((verb === 'CREATE' || verb === 'ALTER' || verb === 'DROP') && ['LOGIN', 'USER', 'ROLE'].includes(next)) return 'grant';
  switch (verb) {
    case 'INSERT':
    case 'UPSERT':
    case 'REPLACE':
    case 'BULK':
      return 'insert';
    case 'UPDATE':
    case 'WRITETEXT':
    case 'UPDATETEXT':
      return 'update';
    case 'DELETE':
      return 'delete';
    case 'MERGE':
      return 'merge';
    case 'TRUNCATE':
      return 'truncate';
    case 'CREATE':
      return 'create';
    case 'ALTER':
    case 'RENAME':
    case 'COMMENT':
      return 'alter';
    case 'DROP':
      return 'drop';
    case 'GRANT':
    case 'REVOKE':
    case 'DENY':
      return 'grant';
    case 'KILL':
      return 'kill';
    default:
      return 'other';
  }
}

/** The kinds of change, in the order 17A lists them. */
export const CHANGE_KINDS: readonly SqlChangeKind[] = ['insert', 'update', 'delete', 'merge', 'truncate', 'create', 'alter', 'drop', 'exec', 'grant', 'kill', 'other'];

export const CHANGE_KIND_WORDS: Record<SqlChangeKind, string> = {
  insert: 'INSERT',
  update: 'UPDATE',
  delete: 'DELETE',
  merge: 'MERGE',
  truncate: 'TRUNCATE',
  create: 'CREATE',
  alter: 'ALTER',
  drop: 'DROP',
  exec: 'EXEC or CALL',
  grant: 'GRANT and logins',
  kill: 'KILL',
  other: 'Anything else (BACKUP, VACUUM, COPY…)',
};

/** Every kind of change a text makes. */
export function changeKinds(c: Classification): SqlChangeKind[] {
  const all = new Set(c.statements.flatMap((s) => s.kinds ?? []));
  return CHANGE_KINDS.filter((k) => all.has(k));
}

/** Rows the console's seat belt lets a change make without asking again (5A). */
export const BELT_ROWS = 1000;

/** What the seat belt stops before sending: an UPDATE or a DELETE without WHERE (every row). */
export function beltStop(c: Classification): { line: number; text: string } | null {
  const s = c.statements.find((x) => x.noWhere && (x.kinds ?? []).some((k) => k === 'update' || k === 'delete'));
  if (!s) return null;
  return { line: s.line, text: `${s.verb} without WHERE, line ${s.line}: it changes every row of ${s.tables[0] ?? 'the table'}.` };
}

/**
 * Whether the console may run this text as a change where the environment allows `level`, and
 * why not. messages: rows only (INSERT, UPDATE, DELETE, MERGE); all: anything but the
 * transaction's own control (Ridestack runs it in a transaction it keeps or rolls back).
 */
export function writeRefusal(engine: SqlEngine, c: Classification, level: AllowLevel): string | null {
  if (c.incomplete) return c.incomplete;
  if (c.statements.length === 0) return 'There is nothing to run.';
  if (level === 'read') return readOnlyRefusal(engine, c);
  const tx = c.statements.find((s) => s.kind === 'transaction');
  if (tx) return `${tx.verb}, line ${tx.line}: Ridestack runs the text in a transaction of its own, which it keeps or rolls back. Leave this out.`;
  const use = c.statements.find((s) => s.verb === 'USE');
  if (use) return `USE, line ${use.line}: pick the database in the console’s bar instead.`;
  if (level === 'messages') {
    const rowKinds: SqlChangeKind[] = ['insert', 'update', 'delete', 'merge'];
    const bad = c.statements.find((s) => (s.kinds ?? []).some((k) => !rowKinds.includes(k)) || (s.kind === 'unknown' && !(s.kinds ?? []).length));
    if (bad) {
      const k = (bad.kinds ?? []).find((x) => !rowKinds.includes(x));
      return `${bad.verb}, line ${bad.line}: this environment lets the tab change rows only${k ? ` (this is ${CHANGE_KIND_WORDS[k]})` : ''}. Settings › Environments.`;
    }
  }
  return null;
}

/**
 * The one table and the WHERE of an UPDATE or a DELETE simple enough for Ridestack to copy its
 * rows before it runs (17A's copy before): one statement, one table (an alias allowed), no FROM
 * or USING of other tables, no TOP. `from` is the table as written with its alias, `table` its
 * name, `where` the condition as written. Null: Ridestack can't tell which rows it changes.
 */
export function copyTarget(engine: SqlEngine, text: string): { table: string; from: string; where: string } | null {
  let tokens: SqlToken[];
  try {
    tokens = tokenize(engine, text);
  } catch {
    return null;
  }
  while (tokens.length > 0 && tokens[tokens.length - 1].text === ';') tokens.pop();
  if (tokens.some((t) => t.text === ';' && t.depth === 0)) return null;
  const w = (i: number): string => (tokens[i]?.kind === 'word' ? tokens[i].value : '');
  let i = 0;
  const verb = w(0);
  if (verb !== 'UPDATE' && verb !== 'DELETE') return null;
  i = 1;
  if (w(i) === 'TOP') return null;
  if (verb === 'DELETE' && w(i) === 'FROM') i++;
  if (w(i) === 'ONLY') i++;
  const nm = nameAt(tokens, i);
  if (!nm) return null;
  let j = nm.next;
  if (w(j) === 'AS') j++;
  const stop = verb === 'UPDATE' ? 'SET' : 'WHERE';
  if (tokens[j] && tokens[j].kind !== 'punct' && w(j) !== stop && !['OUTPUT', 'WHERE', 'USING', 'FROM', 'JOIN', 'RETURNING', 'WITH'].includes(w(j))) j++; // an alias
  const fromText = text.slice(tokens[i].start, tokens[j - 1].end);
  const depth0 = tokens.filter((t, k) => k >= j && t.depth === 0 && t.kind === 'word');
  if (depth0.some((t) => t.value === 'FROM' || t.value === 'USING' || t.value === 'JOIN')) return null;
  const where = depth0.find((t) => t.value === 'WHERE');
  if (!where) return null;
  const end = depth0.find((t) => t.start > where.start && (t.value === 'RETURNING' || t.value === 'OPTION'));
  const cond = text.slice(where.end, end ? end.start : tokens[tokens.length - 1].end).trim();
  if (!cond) return null;
  return { table: nm.name, from: fromText, where: cond };
}

// ─── Rows behind a group (lot 3, an assistant's chart or profile on a locked connection) ─────────

/** The column Ridestack adds to an aggregating query: the table's rows behind each of its rows. */
export const ROWS_BEHIND_COLUMN = 'ridestack_rows_behind';

const AGGREGATE_FUNCTIONS = new Set([
  'COUNT', 'COUNT_BIG', 'SUM', 'AVG', 'MIN', 'MAX', 'STDEV', 'STDEVP', 'VAR', 'VARP', 'STDDEV', 'STDDEV_POP', 'STDDEV_SAMP', 'VARIANCE',
  'VAR_POP', 'VAR_SAMP', 'STRING_AGG', 'ARRAY_AGG', 'JSON_AGG', 'JSONB_AGG', 'JSON_OBJECT_AGG', 'JSONB_OBJECT_AGG', 'XMLAGG', 'BOOL_AND',
  'BOOL_OR', 'EVERY', 'BIT_AND', 'BIT_OR', 'PERCENTILE_CONT', 'PERCENTILE_DISC', 'MODE', 'GROUPING', 'GROUPING_ID', 'CHECKSUM_AGG',
  'APPROX_COUNT_DISTINCT', 'APPROX_PERCENTILE_CONT', 'APPROX_PERCENTILE_DISC', 'LISTAGG', 'CORR', 'COVAR_POP', 'COVAR_SAMP',
  'REGR_COUNT', 'REGR_SLOPE', 'REGR_INTERCEPT', 'REGR_R2', 'REGR_AVGX', 'REGR_AVGY', 'REGR_SXX', 'REGR_SYY', 'REGR_SXY',
]);

export type RowsBehind =
  /** Each row of the result is a row of the tables: it counts one. */
  | { kind: 'rows' }
  /** The query aggregates at its top: `sql` adds COUNT(*) as ROWS_BEHIND_COLUMN, the rows behind each group. */
  | { kind: 'groups'; sql: string }
  /** Ridestack can't tell how many rows stand behind each row of the result. */
  | { kind: 'refused'; reason: string };

/**
 * How many of the tables' rows stand behind each row a read returns, for the rule of a locked
 * connection (groups of at least 5 rows). A query that doesn't aggregate returns rows: each
 * counts one. One that aggregates in its outer SELECT (GROUP BY, an aggregate function) gets
 * COUNT(*) added at the end of that SELECT's list (so positions in ORDER BY 1 stay). Anything
 * else that aggregates (in a subquery or a CTE, a window function, SELECT DISTINCT, UNION…)
 * is refused: Ridestack would count groups as rows and could let one person's row out.
 */
export function rowsBehind(engine: SqlEngine, text: string): RowsBehind {
  let tokens: SqlToken[];
  try {
    tokens = tokenize(engine, text);
  } catch {
    return { kind: 'refused', reason: 'Ridestack couldn’t read this query.' };
  }
  while (tokens.length > 0 && tokens[tokens.length - 1].text === ';') tokens.pop();
  if (tokens.length === 0) return { kind: 'refused', reason: 'The query is empty.' };
  if (tokens.some((t) => t.text === ';' && t.depth === 0)) return { kind: 'refused', reason: 'Send one SELECT, not several statements.' };
  // Which tokens sit in a subquery or a CTE's body: a parenthesis opened right before SELECT, WITH or VALUES.
  const inner: boolean[] = [];
  const stack: boolean[] = [];
  tokens.forEach((t, k) => {
    if (t.kind === 'punct' && t.text === ')') stack.pop();
    inner[k] = stack.some(Boolean);
    if (t.kind === 'punct' && t.text === '(') {
      const nx = tokens[k + 1];
      stack.push(nx?.kind === 'word' && (nx.value === 'SELECT' || nx.value === 'WITH' || nx.value === 'VALUES'));
    }
  });
  const word = (k: number): string => (tokens[k]?.kind === 'word' ? tokens[k].value : '');
  const opens = (k: number): boolean => tokens[k + 1]?.kind === 'punct' && tokens[k + 1].text === '(';
  const aggregating = (k: number): boolean =>
    (AGGREGATE_FUNCTIONS.has(word(k)) && opens(k)) || (word(k) === 'GROUP' && word(k + 1) === 'BY') || word(k) === 'DISTINCT' || word(k) === 'HAVING';
  const marks = tokens.map((_, k) => k).filter(aggregating);
  if (marks.length === 0) return { kind: 'rows' };
  const groupsBy = 'Ridestack counts the rows behind each group only when the outer SELECT aggregates them (GROUP BY, count, sum…)';
  if (tokens.some((_, k) => word(k) === 'OVER' && opens(k))) {
    return { kind: 'refused', reason: `On a locked connection, a window function (OVER) hides how many rows stand behind each value: ${groupsBy}.` };
  }
  if (marks.some((k) => inner[k])) {
    return { kind: 'refused', reason: `On a locked connection, a subquery or a CTE that aggregates hides how many rows stand behind each group: ${groupsBy}, over the rows themselves.` };
  }
  const outer = tokens.map((t, k) => ({ t, k })).filter(({ t, k }) => t.depth === 0 && !inner[k] && t.kind === 'word');
  if (outer.some(({ t }) => ['UNION', 'INTERSECT', 'EXCEPT', 'INTO'].includes(t.value))) {
    return { kind: 'refused', reason: `On a locked connection, Ridestack can’t count the rows behind a UNION, INTERSECT or EXCEPT: ${groupsBy}.` };
  }
  const selects = outer.filter(({ t }) => t.value === 'SELECT');
  if (selects.length !== 1) return { kind: 'refused', reason: `Ridestack couldn’t find the query’s SELECT: ${groupsBy}.` };
  const sel = selects[0].k;
  // DISTINCT in the outer SELECT makes groups without saying their size (inside an aggregate, count(DISTINCT x), it is fine).
  for (const k of marks) {
    if (word(k) !== 'DISTINCT') continue;
    const inAggregate = tokens[k - 1]?.text === '(' && AGGREGATE_FUNCTIONS.has(word(k - 2));
    if (!inAggregate) return { kind: 'refused', reason: `On a locked connection, SELECT DISTINCT hides how many rows stand behind each value: use GROUP BY instead.` };
  }
  const from = outer.find(({ t, k }) => k > sel && t.value === 'FROM');
  if (!from) return { kind: 'refused', reason: `The query reads no table (no FROM): ${groupsBy}.` };
  const name = engine === 'sqlserver' ? `[${ROWS_BEHIND_COLUMN}]` : `"${ROWS_BEHIND_COLUMN}"`;
  // Right after the list's last item (a comment before FROM must not swallow it).
  const at = tokens[from.k - 1].end;
  return { kind: 'groups', sql: `${text.slice(0, at)}, COUNT(*) AS ${name}${text.slice(at)}` };
}
