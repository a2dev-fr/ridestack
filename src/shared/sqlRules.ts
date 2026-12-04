// The rules of database changes on an environment (decision 17A, the Prod board): a rule per
// kind of statement (Never, Asks, Yes), its row limit, what it needs (a WHERE, a reason, a dry
// run, a copy before, an index built online, a migration), the change window and its freezes,
// exceptions per object, and the verdict on a change, light by light. Main decides with it
// (ipc/sql.ts) and the window shows the same lights (Try a statement, the PROD panel).
// Pure: no imports but types (tests/sqlRules.test.mjs reads it directly).
import type { SqlAssessment, SqlChangeKind, SqlCheck, SqlFreeze, SqlKindRule, SqlNeed, SqlRuleException, SqlRules } from './types';

export const SQL_CHANGE_KINDS: readonly SqlChangeKind[] = ['insert', 'update', 'delete', 'merge', 'truncate', 'create', 'alter', 'drop', 'exec', 'grant', 'kill', 'other'];

/** The kinds whose rows are counted (a row limit makes sense). */
export const ROW_KINDS: readonly SqlChangeKind[] = ['insert', 'update', 'delete', 'merge'];

/** What each kind may need. */
export const KIND_NEEDS: Record<SqlChangeKind, SqlNeed[]> = {
  insert: ['reason', 'dryRun'],
  update: ['where', 'reason', 'dryRun', 'copyBefore'],
  delete: ['where', 'reason', 'dryRun', 'copyBefore'],
  merge: ['reason', 'dryRun'],
  truncate: ['reason'],
  create: ['reason', 'online'],
  alter: ['reason', 'migration'],
  drop: ['reason', 'migration'],
  exec: ['reason', 'dryRun'],
  grant: ['reason'],
  kill: ['reason'],
  other: ['reason'],
};

export const NEED_WORDS: Record<SqlNeed, [string, string]> = {
  where: ['WHERE', 'A WHERE is required: never every row by mistake'],
  reason: ['Reason', 'A reason, kept in the journal with the statement'],
  dryRun: ['Dry run', 'Run once in a transaction, counted, rolled back, before the real run'],
  copyBefore: ['Copy before', 'The rows are copied before they change, kept 30 days: Restore from the journal'],
  online: ['Online', 'Indexes built ONLINE (SQL Server) or CONCURRENTLY (PostgreSQL): writes go on'],
  migration: ['From a migration', 'Only from a migration file of a workspace, never typed'],
};

export const KIND_WORDS: Record<SqlChangeKind, [string, string]> = {
  insert: ['INSERT', 'adds rows'],
  update: ['UPDATE', 'changes rows'],
  delete: ['DELETE', 'removes rows'],
  merge: ['MERGE', 'adds, changes, removes'],
  truncate: ['TRUNCATE', 'empties a table'],
  create: ['CREATE', 'table, index, view'],
  alter: ['ALTER', 'changes a table'],
  drop: ['DROP', 'removes an object'],
  exec: ['EXEC · CALL', 'runs a procedure'],
  grant: ['GRANT · logins', 'rights and users'],
  kill: ['KILL · terminate', 'ends a session (Activity)'],
  other: ['Anything else', 'BACKUP, VACUUM, COPY…'],
};

/** Row limits offered, from the smallest. */
export const MAX_ROWS_STEPS = [10, 50, 100, 500, 1000, 5000, 10000];

/** A reason counts from this many characters. */
export const REASON_MIN = 6;

/** "Asks" alone: the second look lasts this long before the name. */
export const SECOND_LOOK_MS = 30_000;

/** How long the glass may stay broken, in minutes. */
export const GLASS_MINUTES = [15, 30, 60];

/** PROD's rules as the canvas proposes them. */
export const DEFAULT_SQL_RULES: SqlRules = {
  on: true,
  kinds: {
    insert: { allow: 'yes', maxRows: 1000, needs: ['reason'], inWindow: false },
    update: { allow: 'yes', maxRows: 100, needs: ['where', 'reason', 'dryRun', 'copyBefore'], inWindow: false },
    delete: { allow: 'asks', maxRows: 50, needs: ['where', 'reason', 'dryRun', 'copyBefore'], inWindow: false },
    merge: { allow: 'asks', maxRows: 100, needs: ['reason', 'dryRun'], inWindow: false },
    truncate: { allow: 'never', needs: ['reason'], inWindow: true },
    create: { allow: 'asks', needs: ['reason', 'online'], inWindow: true },
    alter: { allow: 'asks', needs: ['reason'], inWindow: true },
    drop: { allow: 'never', needs: ['reason', 'migration'], inWindow: true },
    exec: { allow: 'asks', needs: ['reason'], inWindow: false },
    grant: { allow: 'never', needs: [], inWindow: false },
    // An incident doesn't wait for the change window: the session's id is typed, a reason kept (lot 5).
    kill: { allow: 'yes', needs: ['reason'], inWindow: false },
    other: { allow: 'never', needs: ['reason'], inWindow: false },
  },
  exceptions: [],
  window: { days: [1, 2, 3, 4, 5], from: '07:00', to: '19:00' },
  freezes: [],
  writeLogin: false,
};

/** Rules switched off: what a new environment starts with. */
export const NO_SQL_RULES: SqlRules = { ...DEFAULT_SQL_RULES, on: false };

const ALLOWS = ['never', 'asks', 'yes'];
const isTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Rules from the window or the store, checked (anything unknown takes PROD's default). */
export function checkSqlRules(v: unknown, fallback: SqlRules = DEFAULT_SQL_RULES): SqlRules {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const kindsIn = (o.kinds && typeof o.kinds === 'object' ? o.kinds : {}) as Record<string, unknown>;
  const kinds = {} as Record<SqlChangeKind, SqlKindRule>;
  for (const k of SQL_CHANGE_KINDS) {
    const r = (kindsIn[k] && typeof kindsIn[k] === 'object' ? kindsIn[k] : {}) as Record<string, unknown>;
    const def = fallback.kinds[k];
    const max = typeof r.maxRows === 'number' && r.maxRows > 0 ? Math.min(Math.round(r.maxRows), 100_000_000) : r.maxRows === null ? null : def.maxRows;
    kinds[k] = {
      allow: ALLOWS.includes(r.allow as string) ? (r.allow as SqlKindRule['allow']) : def.allow,
      ...(ROW_KINDS.includes(k) && max !== undefined ? { maxRows: max } : {}),
      needs: Array.isArray(r.needs) ? KIND_NEEDS[k].filter((n) => (r.needs as unknown[]).includes(n)) : def.needs,
      inWindow: typeof r.inWindow === 'boolean' ? r.inWindow : def.inWindow,
    };
  }
  const exceptions = (Array.isArray(o.exceptions) ? o.exceptions : fallback.exceptions).slice(0, 100).flatMap((x): SqlRuleException[] => {
    const e = (x ?? {}) as Record<string, unknown>;
    const object = typeof e.object === 'string' ? e.object.trim().slice(0, 256) : '';
    if (!object) return [];
    const ks = Array.isArray(e.kinds) ? SQL_CHANGE_KINDS.filter((k) => (e.kinds as unknown[]).includes(k)) : [];
    return [
      {
        object,
        ...(ks.length > 0 ? { kinds: ks } : {}),
        ...(ALLOWS.includes(e.allow as string) ? { allow: e.allow as SqlKindRule['allow'] } : {}),
        ...(typeof e.maxRows === 'number' && e.maxRows > 0 ? { maxRows: Math.round(e.maxRows) } : {}),
        ...(typeof e.note === 'string' && e.note.trim() ? { note: e.note.trim().slice(0, 300) } : {}),
      },
    ];
  });
  const w = o.window === null ? null : ((o.window && typeof o.window === 'object' ? o.window : fallback.window) as Record<string, unknown> | null);
  const window =
    w && Array.isArray(w.days) && isTime(w.from) && isTime(w.to)
      ? { days: [...new Set((w.days as unknown[]).filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6))].sort(), from: w.from, to: w.to }
      : w === null
        ? null
        : fallback.window;
  const freezes = (Array.isArray(o.freezes) ? o.freezes : fallback.freezes).slice(0, 50).flatMap((x): SqlFreeze[] => {
    const f = (x ?? {}) as Record<string, unknown>;
    return isDate(f.from) && isDate(f.to) ? [{ from: f.from, to: f.to, label: typeof f.label === 'string' ? f.label.slice(0, 120) : '' }] : [];
  });
  return {
    on: typeof o.on === 'boolean' ? o.on : fallback.on,
    kinds,
    exceptions,
    window,
    freezes,
    writeLogin: typeof o.writeLogin === 'boolean' ? o.writeLogin : fallback.writeLogin,
  };
}

const pad = (n: number): string => String(n).padStart(2, '0');
const dayOf = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const minutesOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Whether `now` (this computer's time) is in the change window, and the freeze it falls in. */
export function changeWindowAt(rules: Pick<SqlRules, 'window' | 'freezes'>, now: Date): { open: boolean; freeze?: SqlFreeze } {
  const today = dayOf(now);
  const freeze = rules.freezes.find((f) => f.from <= today && today <= f.to);
  if (freeze) return { open: false, freeze };
  const w = rules.window;
  if (!w) return { open: true };
  const m = now.getHours() * 60 + now.getMinutes();
  const from = minutesOf(w.from);
  const to = minutesOf(w.to);
  const inHours = from <= to ? m >= from && m < to : m >= from || m < to;
  return { open: w.days.includes(now.getDay()) && inHours };
}

/** "Mon–Fri 07:00–19:00". */
export function windowWords(w: SqlRules['window']): string {
  if (!w) return 'Any time';
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const d = w.days;
  const run = d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  const days = d.length === 7 ? 'Every day' : run ? `${names[d[0]]}–${names[d[d.length - 1]]}` : d.map((x) => names[x]).join(', ');
  return `${days} ${w.from}–${w.to}`;
}

/** A table name as written ("[Shop].[dbo].[Orders]" read as "Shop.dbo.Orders"), as schema.name, lower case; one part: the name alone. */
function objectKey(name: string): string {
  const parts = name.split('.').filter(Boolean);
  return parts.slice(-2).join('.').toLowerCase();
}

/** The exception for these tables and kinds, the first that names one of them. */
export function exceptionFor(rules: SqlRules, kinds: SqlChangeKind[], tables: string[], defaultSchema: string): SqlRuleException | null {
  for (const e of rules.exceptions) {
    if (e.kinds && !kinds.some((k) => e.kinds!.includes(k))) continue;
    const want = objectKey(e.object);
    const hit = tables.some((t) => {
      const k = objectKey(t);
      const full = k.includes('.') ? k : `${defaultSchema.toLowerCase()}.${k}`;
      return want.includes('.') ? full === want : full.split('.').pop() === want;
    });
    if (hit) return e;
  }
  return null;
}

const STRICT: Record<SqlKindRule['allow'], number> = { never: 0, asks: 1, yes: 2 };

/** What a change is, for the verdict. */
export interface ChangeShape {
  /** One entry a statement: its kinds of change, the tables it names, an UPDATE or DELETE without WHERE. */
  statements: { kinds: SqlChangeKind[]; tables: string[]; noWhere?: boolean }[];
  /** Rows it changes: by the plan (a statement) or counted (a ticket); null: unknown. */
  rows: number | null;
  rowsHow: 'plan' | 'counted' | 'unknown';
  /** A CREATE INDEX built ONLINE or CONCURRENTLY. */
  online?: boolean;
  /** Its CREATE is an index (the online need applies). */
  index?: boolean;
  /** A ticket: one transaction of many edits, never "one statement at a time". */
  ticket?: boolean;
  /** A migration (the Model's ticket, a workspace's migration file): one script of many statements, like a ticket. */
  migration?: boolean;
  /** Where a table without a schema is (dbo, public). */
  defaultSchema: string;
  /** The name to type where the environment asks it (the table, the object, the database). */
  name: string;
}

/** Where the user stands. */
export interface ChangeState {
  now: Date;
  reason?: string;
  /** Rows the dry run of this very change counted; null: none made. */
  dryRunRows: number | null;
  /** The second look started; ready: its 30 s are over. */
  asked?: boolean;
  askReady?: boolean;
  glass?: boolean;
  /** The name was typed. */
  named?: boolean;
  /** The environment asks the name even when the rule says Yes. */
  confirm?: boolean;
  writeLoginReady?: boolean;
  /** A dry run is asked: the needs it fulfills or that come after it don't hold it back. */
  forDryRun?: boolean;
  /** The text is a migration file of an open workspace, as main read it (lot 4): its name. */
  fromMigration?: string;
}

const n = (x: number): string => x.toLocaleString('en-US');
const rowsText = (x: number): string => `${n(x)} row${x === 1 ? '' : 's'}`;

/** The verdict on a change, light by light (the Prod board's Try a statement). */
export function assessChange(rules: SqlRules, shape: ChangeShape, state: ChangeState): SqlAssessment {
  const checks: SqlCheck[] = [];
  const add = (c: SqlCheck): void => {
    checks.push(c);
  };
  const kinds = SQL_CHANGE_KINDS.filter((k) => shape.statements.some((s) => s.kinds.includes(k)));
  const tables = [...new Set(shape.statements.flatMap((s) => s.tables))];
  const needs: SqlAssessment['needs'] = { reason: false, dryRun: false, ask: false, name: null, writeLogin: false, copyBefore: false };
  if (!rules.on) return { on: false, verdict: 'go', checks, rows: shape.rows, maxRows: null, needs };
  if (kinds.length === 0) {
    add({ light: 'go', title: 'A read', text: 'Reads are free: no rule, it runs as in any tab.' });
    return { on: true, verdict: 'go', checks, rows: null, maxRows: null, needs };
  }
  if (!shape.ticket && !shape.migration && shape.statements.length > 1) add({ light: 'stop', title: 'One statement at a time', text: 'Here each statement goes through its own rule: run them one by one.' });

  // The rule: the strictest of its kinds, unless an exception names its object.
  const exc = exceptionFor(rules, kinds, tables, shape.defaultSchema);
  const strictest = kinds.map((k) => rules.kinds[k]).sort((a, b) => STRICT[a.allow] - STRICT[b.allow])[0];
  const allow = exc?.allow ?? strictest.allow;
  const rowKinds = kinds.filter((k) => ROW_KINDS.includes(k));
  const maxes = rowKinds.map((k) => rules.kinds[k].maxRows).filter((x): x is number => typeof x === 'number');
  const max = exc?.maxRows ?? (maxes.length > 0 ? Math.min(...maxes) : null);
  const ruleNeeds = new Set(kinds.flatMap((k) => rules.kinds[k].needs));
  const inWindow = kinds.some((k) => rules.kinds[k].inWindow);
  const what = kinds.map((k) => KIND_WORDS[k][0]).join(', ') + (tables.length > 0 ? ` on ${tables.slice(0, 3).join(', ')}` : '');
  // An exception that sets the rule speaks for it; Asks is told by the second look's own light.
  const light = (x: SqlKindRule['allow']): SqlCheck['light'] => (x === 'yes' ? 'go' : x === 'asks' ? 'info' : 'stop');
  if (!exc?.allow) {
    add({
      light: light(allow),
      title: what,
      text: allow === 'yes' ? 'The rule: Yes, with the checks below.' : allow === 'asks' ? 'The rule: Asks, a second look before it runs.' : 'The rule: Never. Ask a DBA, or change the rule.',
    });
  }
  if (exc) {
    add({
      light: exc.allow ? light(exc.allow) : 'go',
      title: `${what}: an exception for ${exc.object}`,
      text: exc.note ?? (exc.allow === 'never' ? `${exc.object} is never changed this way.` : exc.maxRows ? `${exc.object} takes up to ${rowsText(exc.maxRows)}.` : `${exc.object} has its own rule: ${exc.allow}.`),
    });
  }
  if (allow === 'never') return finish(checks, shape.rows, max, needs);

  if (ruleNeeds.has('where')) {
    const bare = shape.statements.find((s) => s.noWhere && s.kinds.some((k) => k === 'update' || k === 'delete'));
    if (bare) add({ light: 'stop', title: 'No WHERE', text: `Every row of ${bare.tables[0] ?? 'the table'}: this environment wants a WHERE.` });
  }
  if (max !== null && rowKinds.length > 0) {
    if (shape.rows === null) add({ light: 'info', title: 'Rows unknown before it runs', text: `The transaction counts them: above ${rowsText(max)} it is rolled back.` });
    else if (shape.rows <= max) add({ light: 'go', title: `${rowsText(shape.rows)} ${shape.rowsHow === 'plan' ? 'by the plan' : 'counted'}`, text: `At most ${rowsText(max)}.` });
    else add({ light: 'stop', title: `${rowsText(shape.rows)} ${shape.rowsHow === 'plan' ? 'by the plan' : 'counted'}`, text: `This environment allows ${rowsText(max)}: split it by key, or change the rule.` });
    if (shape.rows !== null) add({ light: 'info', title: 'A guard while it runs', text: `In one transaction: if more than ${rowsText(max)} change, it is rolled back, whatever the plan said.` });
  }
  if (ruleNeeds.has('online') && kinds.includes('create') && shape.index && !shape.online) {
    add({ light: 'stop', title: 'Built offline', text: 'The table would refuse writes while the index builds: add WITH (ONLINE = ON) on SQL Server, CONCURRENTLY on PostgreSQL.' });
  }
  if (ruleNeeds.has('migration') && kinds.some((k) => (k === 'alter' && rules.kinds.alter.needs.includes('migration')) || (k === 'drop' && rules.kinds.drop.needs.includes('migration')))) {
    add(
      state.fromMigration
        ? { light: 'go', title: 'From a migration', text: `${state.fromMigration}, as Ridestack read it from the workspace’s folder.` }
        : { light: 'stop', title: 'From a migration only', text: 'This environment takes it from a migration file of a workspace, never typed here: save it as a migration, then run it from the workspace.' },
    );
  }
  if (inWindow) {
    const at = changeWindowAt(rules, state.now);
    if (state.glass) add({ light: 'go', title: 'The glass is broken', text: 'The window stands aside while it lasts.' });
    else if (at.freeze) add({ light: 'stop', title: `Frozen: ${at.freeze.label || `${at.freeze.from} to ${at.freeze.to}`}`, text: 'Only the glass lets a change through until the freeze ends.', need: 'window' });
    else if (at.open) add({ light: 'go', title: 'In the change window', text: windowWords(rules.window) + '.' });
    else add({ light: 'wait', title: 'Outside the change window', text: `${windowWords(rules.window)}: wait for it, or break the glass for an incident.`, need: 'window' });
  }
  if (ruleNeeds.has('copyBefore') && kinds.some((k) => k === 'update' || k === 'delete')) {
    needs.copyBefore = true;
    add({ light: 'info', title: 'A copy before', text: 'The rows are copied before they change, kept 30 days, encrypted on this computer: Restore from the journal.' });
  }
  if (!state.forDryRun) {
    if (ruleNeeds.has('dryRun')) {
      needs.dryRun = true;
      add(
        state.dryRunRows !== null
          ? { light: 'go', title: 'A dry run', text: `Ran in a transaction, ${rowsText(state.dryRunRows)} counted, rolled back.` }
          : { light: 'wait', title: 'A dry run first', text: 'It runs once in a transaction, counted, then rolled back.', need: 'dryRun' },
      );
    }
    if (ruleNeeds.has('reason')) {
      needs.reason = true;
      const ok = (state.reason ?? '').trim().length >= REASON_MIN;
      add(ok ? { light: 'go', title: 'A reason', text: `« ${state.reason!.trim()} », into the journal.` } : { light: 'wait', title: 'A reason', text: 'What and why, for the journal.', need: 'reason' });
    }
    if (allow === 'asks') {
      if (state.glass) add({ light: 'info', title: 'No second look while the glass is broken', text: 'The name only; the journal keeps it.' });
      else {
        needs.ask = true;
        add(
          state.askReady
            ? { light: 'go', title: 'Read again', text: 'You took the 30 s.' }
            : { light: 'wait', title: 'A second look', text: state.asked ? 'Read it again: the name comes after 30 s.' : 'Alone: 30 s to read it again, then the name.', need: 'ask' },
        );
      }
    }
    if (allow === 'asks' || state.confirm) {
      needs.name = shape.name;
      add(state.named ? { light: 'go', title: 'The name typed', text: shape.name } : { light: 'wait', title: 'The name', text: `Type ${shape.name} to run it.`, need: 'name' });
    }
  }
  // A dry run writes too (then rolls back): it needs the write login as well.
  if (rules.writeLogin) {
    needs.writeLogin = true;
    add(
      state.writeLoginReady
        ? { light: 'go', title: 'The write login is open', text: 'Opened for this statement, closed after it.' }
        : { light: 'wait', title: 'A write login', text: 'The tab reads with its own login: sign in once with the login that writes.', need: 'writeLogin' },
    );
  }
  const how = `${state.glass ? 'the glass' : exc ? `exception: ${exc.object}` : allow === 'asks' ? 'a second look' : 'rule: Yes'}${state.fromMigration ? `, migration ${state.fromMigration}` : ''}`;
  return { ...finish(checks, shape.rows, max, needs), how };
}

function finish(checks: SqlCheck[], rows: number | null, max: number | null, needs: SqlAssessment['needs']): SqlAssessment {
  const verdict = checks.some((c) => c.light === 'stop') ? 'stop' : checks.some((c) => c.light === 'wait') ? 'wait' : 'go';
  return { on: true, verdict, checks, rows, maxRows: max, needs };
}

/** The first light that holds a change back, in words: what main says when it refuses. */
export function heldBy(a: SqlAssessment): string | null {
  const c = a.checks.find((x) => x.light === 'stop') ?? a.checks.find((x) => x.light === 'wait');
  return c ? `${c.title}: ${c.text}` : null;
}
