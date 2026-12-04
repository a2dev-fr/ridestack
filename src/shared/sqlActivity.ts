// The server's activity and health (lot 5, decision 7A): the traffic jams built from who waits
// for whom (blocking_session_id, pg_blocking_pids), the waits of the moment, what a cancel or a
// kill would undo and when it is refused, and the health check's stickers (OK, Look, Act) from
// the facts main reads, each with what to do and, where it is SQL, its remedy to review.
// Pure: no imports but types (tests/sqlActivity.test.mjs reads it directly).
import type { SqlActivity, SqlActivityRights, SqlActivitySession, SqlEngine, SqlHealthCheck, SqlJam, SqlKillAction, SqlKillPreview } from './types';

/** The board is read again this often while it shows. */
export const ACTIVITY_REFRESH_MS = 5000;

/** A transaction open this long is worth a look; this long, or idle in it this long, to act on. */
export const LONG_TX_LOOK_S = 5 * 60;
export const LONG_TX_ACT_S = 30 * 60;
export const IDLE_TX_ACT_S = 5 * 60;

/** "Session 69", "PID 51877". */
export const sessionWord = (engine: SqlEngine, id: number): string => `${engine === 'postgres' ? 'PID' : 'Session'} ${id}`;

/** "00:48", "06:20", "1 h 12 min", "3 d 4 h". */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number): string => String(n).padStart(2, '0');
  if (s < 3600) return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ${pad(Math.floor((s % 3600) / 60))} min`;
  return `${Math.floor(s / 86_400)} d ${Math.floor((s % 86_400) / 3600)} h`;
}

const n = (x: number): string => x.toLocaleString('en-US');
const plural = (x: number, one: string, many = `${one}s`): string => `${n(x)} ${x === 1 ? one : many}`;

// ─── Traffic jams ────────────────────────────────────────────────────────────────────────────

/**
 * Who blocks whom, from the head that blocks to those waiting behind it. A head waits for no
 * one listed (or for one that isn't listed: then the jam starts at what can be seen); sessions
 * waiting for each other in a circle make one jam whose head is the circle's lowest id. The
 * largest jam comes first, then the one whose head has waited longest.
 */
export function blockingChains(sessions: readonly Pick<SqlActivitySession, 'id' | 'blockedBy' | 'seconds' | 'txSeconds'>[]): SqlJam[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  // Who waits for each session (only links to sessions other than itself).
  const behind = new Map<number, number[]>();
  for (const s of sessions) {
    for (const b of new Set(s.blockedBy)) {
      if (b === s.id) continue;
      if (!behind.has(b)) behind.set(b, []);
      behind.get(b)!.push(s.id);
    }
  }
  if (behind.size === 0) return [];
  // A session waits for another one known here (listed, or waited for by someone).
  const waitsForKnown = (id: number): boolean => (byId.get(id)?.blockedBy ?? []).some((b) => b !== id && (byId.has(b) || behind.has(b)));
  const walk = (head: number): SqlJam['waiting'] => {
    const seen = new Set([head]);
    const out: SqlJam['waiting'] = [];
    let level = [head];
    for (let depth = 1; level.length > 0; depth++) {
      const next: number[] = [];
      for (const from of level) {
        for (const id of [...(behind.get(from) ?? [])].sort((a, b) => a - b)) {
          if (seen.has(id)) continue;
          seen.add(id);
          out.push({ id, depth, blockedBy: from });
          next.push(id);
        }
      }
      level = next;
    }
    return out;
  };
  const jams: SqlJam[] = [];
  const covered = new Set<number>();
  // Heads: they block someone and wait for nobody listed.
  for (const head of [...behind.keys()].sort((a, b) => a - b)) {
    if (waitsForKnown(head)) continue;
    const waiting = walk(head);
    jams.push({ head, waiting });
    covered.add(head);
    for (const w of waiting) covered.add(w.id);
  }
  // What is left waits in a circle.
  for (const id of [...behind.keys()].sort((a, b) => a - b)) {
    if (covered.has(id)) continue;
    const waiting = walk(id);
    jams.push({ head: id, waiting, circle: true });
    covered.add(id);
    for (const w of waiting) covered.add(w.id);
  }
  const age = (id: number): number => byId.get(id)?.txSeconds ?? byId.get(id)?.seconds ?? 0;
  return jams.sort((a, b) => b.waiting.length - a.waiting.length || age(b.head) - age(a.head) || a.head - b.head);
}

/** What the sessions wait on now, by wait, the most sessions first (a running one without a wait isn't counted). */
export function waitSummary(sessions: readonly Pick<SqlActivitySession, 'wait' | 'state' | 'system'>[]): SqlActivity['waits'] {
  const counts = new Map<string, number>();
  for (const s of sessions) {
    if (!s.wait || s.system || s.state === 'sleeping') continue;
    counts.set(s.wait, (counts.get(s.wait) ?? 0) + 1);
  }
  return [...counts.entries()].map(([name, sessions]) => ({ name, sessions })).sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name));
}

/** A wait in plain words, for the board's tooltip. */
export function waitWords(engine: SqlEngine, wait: string): string {
  const w = wait.toUpperCase();
  if (engine === 'sqlserver') {
    if (w.startsWith('LCK_M_')) return 'waiting for another session’s lock';
    if (w.startsWith('PAGEIOLATCH')) return 'reading pages from disk';
    if (w === 'CXPACKET' || w === 'CXCONSUMER') return 'parallel queries waiting on each other';
    if (w === 'WRITELOG') return 'writing the log';
    if (w === 'ASYNC_NETWORK_IO') return 'the application isn’t reading the results';
    if (w.startsWith('RESOURCE_SEMAPHORE')) return 'waiting for memory to run';
    if (w === 'SOS_SCHEDULER_YIELD') return 'waiting for a CPU';
    return 'a wait of the server';
  }
  if (w.startsWith('LOCK:')) return 'waiting for another session’s lock';
  if (w.startsWith('IO:')) return 'reading or writing files';
  if (w.startsWith('CLIENT:')) return 'waiting for its application';
  if (w.startsWith('LWLOCK:')) return 'a short internal lock';
  if (w.startsWith('IPC:')) return 'waiting for another process of the server';
  if (w.startsWith('TIMEOUT:')) return 'sleeping on purpose';
  return 'a wait of the server';
}

// ─── Cancel and kill ─────────────────────────────────────────────────────────────────────────

/** A session id as the statement takes it: a positive integer, nothing else. */
export function checkSessionId(v: unknown): number {
  const id = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,10}$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) throw new Error('A session id is a positive whole number.');
  return id;
}

/** The statement a cancel or a kill runs. */
export function killStatement(engine: SqlEngine, action: SqlKillAction, id: number): string {
  const sid = checkSessionId(id);
  if (engine === 'sqlserver') return `KILL ${sid}`;
  return `SELECT ${action === 'cancel' ? 'pg_cancel_backend' : 'pg_terminate_backend'}(${sid})`;
}

/** The right a cancel or a kill needs, in the engine's words. */
export function killRight(engine: SqlEngine): string {
  return engine === 'sqlserver' ? 'ALTER ANY CONNECTION (or the processadmin role)' : 'pg_signal_backend, or to be the same role';
}

/** Why a cancel or a kill is refused before anything runs; null: it may be asked. */
export function killRefusal(engine: SqlEngine, action: SqlKillAction, s: SqlActivitySession | undefined): string | null {
  if (!s) return 'This session isn’t on the server any more: it ended by itself.';
  const who = sessionWord(engine, s.id);
  if (s.system) return `${who} is the server’s own: Ridestack never stops a system session.`;
  if (s.own) return `${who} is Ridestack’s own connection, from this computer and this login: close its tab instead.`;
  if (action === 'cancel') {
    if (engine === 'sqlserver') return 'SQL Server can’t cancel another session’s statement: only its own application can, or KILL ends the session.';
    if (s.state !== 'running' && s.state !== 'blocked') {
      return `${who} runs nothing${s.state === 'idleInTx' ? ': it is idle with its transaction open, so cancelling frees nothing. Only terminating it releases its locks' : ': there is nothing to cancel'}.`;
    }
  }
  return null;
}

/** What a cancel or a kill would do to this session, read now; `name` is the id to type. */
export function killPreview(engine: SqlEngine, action: SqlKillAction, id: number, activity: Pick<SqlActivity, 'sessions' | 'jams' | 'rights'>): SqlKillPreview {
  const s = activity.sessions.find((x) => x.id === id);
  const session: SqlActivitySession = s ?? { id, login: '', application: '', database: '', state: 'sleeping', blockedBy: [], seconds: 0, system: false, own: false };
  const refused = killRefusal(engine, action, s);
  const jam = activity.jams.find((j) => j.head === id);
  const freed = jam ? jam.waiting.length : 0;
  const effects: string[] = [];
  if (s) {
    const tx = s.txSeconds !== undefined;
    if (action === 'cancel') {
      effects.push(`${engine === 'postgres' ? 'pg_cancel_backend' : 'The cancel'} stops its running statement; the session stays connected${tx ? ', and its transaction stays open unless the application ends it' : ''}.`);
      if (s.state === 'blocked') effects.push('It is waiting for a lock: cancelling ends that wait with an error for its application.');
    } else {
      effects.push(`${engine === 'postgres' ? 'pg_terminate_backend ends the session' : `KILL ends session ${id}`}: ${s.login || 'its login'}${s.application ? ` (${s.application})` : ''} sees the connection drop.`);
      if (tx) {
        effects.push(
          s.wrote
            ? `Its open transaction (${duration(s.txSeconds!)}) rolls back: what it wrote is undone${s.logRecords ? `, about ${plural(s.logRecords, 'row')} (${plural(s.logRecords, 'log record')})` : ''}.`
            : `Its open transaction (${duration(s.txSeconds!)}) ends; it wrote nothing, so nothing is undone.`,
        );
        effects.push(rollbackWords(engine, s));
      } else effects.push('It has no open transaction: nothing is undone.');
      if (s.locks) effects.push(`Its ${plural(s.locks, 'lock')} ${s.locks === 1 ? 'is' : 'are'} released.`);
    }
    if (freed > 0) effects.push(`${plural(freed, 'session')} waiting behind it ${freed === 1 ? 'goes' : 'go'} on.`);
  }
  return {
    action,
    session,
    ...(refused ? { refused } : {}),
    statement: killStatement(engine, action, id),
    effects,
    right: killRight(engine),
    hasRight: activity.rights.signal,
    freed,
    name: String(id),
  };
}

/** About how long a kill's rollback takes. */
export function rollbackWords(engine: SqlEngine, s: Pick<SqlActivitySession, 'wrote' | 'logBytes' | 'txSeconds'>): string {
  if (!s.wrote) return 'The rollback is immediate.';
  if (engine === 'postgres') return 'The rollback is immediate on PostgreSQL: the rows it wrote stay as dead rows until VACUUM.';
  // SQL Server undoes its log: about the time it took to write it, faster for small ones.
  const mb = (s.logBytes ?? 0) / 1048576;
  const secs = Math.max(1, Math.round(mb / 20));
  const upTo = s.txSeconds ? Math.min(secs, Math.max(1, s.txSeconds)) : secs;
  return upTo <= 2
    ? `The rollback should take a second or two (${mb < 1 ? 'under 1 MB' : `${mb.toFixed(0)} MB`} of log to undo).`
    : `The rollback may take about ${duration(upTo)} (${mb.toFixed(0)} MB of log to undo): the session shows KILLED/ROLLBACK until then, its locks held.`;
}

/** The receipt's words once it is done. */
export function killDoneText(engine: SqlEngine, action: SqlKillAction, s: Pick<SqlActivitySession, 'id' | 'txSeconds' | 'wrote'> | undefined, id: number): string {
  const who = sessionWord(engine, id);
  if (action === 'cancel') return `${who}: its statement cancelled`;
  const verb = engine === 'postgres' ? 'terminated' : 'killed';
  return `${who} ${verb}${s?.txSeconds !== undefined ? (s.wrote ? ' · its transaction rolled back' : ' · its transaction ended') : ''}`;
}

/** The board for an assistant: on a locked connection (or unlocked without content) no statement's text, no host. */
export function activityForAssistant(a: SqlActivity, masked: boolean): SqlActivity {
  if (!masked) return a;
  return {
    ...a,
    sessions: a.sessions.map((s) => {
      const copy = { ...s };
      delete copy.sql;
      delete copy.host;
      return copy;
    }),
  };
}

/** The pips' words of what the login lacks. */
export function rightsMissing(r: SqlActivityRights): string[] {
  const out: string[] = [];
  if (!r.seeAll) out.push(`Other sessions and their statements need ${r.seeRight}.`);
  if (!r.signal) out.push(`Cancelling and killing other sessions needs ${r.signalRight}.`);
  return out;
}

// ─── Health ──────────────────────────────────────────────────────────────────────────────────

/** What main reads for the health check; a list left out couldn't be read (its right is in `locked`). */
export interface SqlHealthFacts {
  engine: SqlEngine;
  database: string;
  /** Seconds since the server started (SQL Server's usage counters) or its statistics were reset. */
  statsAgeSeconds?: number;
  /** SQL Server: sys.dm_db_missing_index_*; PostgreSQL: tables read whole often (pg_stat_user_tables). */
  missingIndexes?: { schema: string; table: string; equality?: string; inequality?: string; include?: string; uses: number; impact?: number; rows?: number; seqScans?: number }[];
  unusedIndexes?: { schema: string; table: string; index: string; sizeKb: number; writes: number }[];
  staleStats?: { schema: string; table: string; rows: number; modified: number; days?: number }[];
  /** PostgreSQL: dead rows. */
  bloat?: { schema: string; table: string; live: number; dead: number; lastVacuumDays?: number }[];
  /** SQL Server: sys.dm_db_index_physical_stats, LIMITED. */
  fragmentation?: { schema: string; table: string; index: string; percent: number; pages: number }[];
  longTransactions?: Pick<SqlActivitySession, 'id' | 'login' | 'application' | 'state' | 'txSeconds' | 'blockedBy'>[];
  /** The right the login lacks to see other sessions: transactions and blocking are then only partly visible. */
  transactionVisibility?: string;
  /** Sessions waiting behind each jam's head, however young its transaction. */
  blockedBehind?: Record<number, number>;
  /** What is known of each head (one the login can't see has no entry), and how long the longest of those behind it has waited. */
  blockers?: Record<number, Pick<SqlActivitySession, 'login' | 'application' | 'database' | 'state' | 'txSeconds' | 'system'> & { waitedSeconds: number }>;
  /** Reads that failed for another reason than a missing right: what the server said. */
  failed?: { title: string; message: string }[];
  /** The database's files (SQL Server), or its size (PostgreSQL: one entry). */
  files?: { name: string; kind: 'data' | 'log'; sizeKb: number; usedKb?: number; maxKb?: number }[];
  /** The disks the files are on (SQL Server: sys.dm_os_volume_stats). */
  volumes?: { name: string; totalKb: number; freeKb: number }[];
  /** Replicas and replication slots; absent: nothing replicated, or not readable. */
  replication?: { name: string; kind: 'slot' | 'replica' | 'ag'; active: boolean; lagSeconds?: number; lagBytes?: number }[];
  /** Checks the login can't read: the check's words and the right to ask. */
  locked?: { title: string; right: string }[];
  /** Index builds can be ONLINE (SQL Server's Enterprise, Developer, Azure). */
  online?: boolean;
}

/** SQL Server's "permission denied" errors (object, column, database, server, VIEW DATABASE STATE, database access). */
const DENIED_NUMBERS = new Set([229, 230, 262, 297, 300, 371, 916]);

/**
 * What a failed read of the health check says: the login is refused (a right to ask for: the
 * sticker is locked), it was stopped (nothing to say), or the server failed it (the sticker
 * can't claim anything: neither healthy nor locked).
 */
export function healthReadFailure(err: unknown): 'denied' | 'cancelled' | 'failed' {
  const errors: unknown[] = err instanceof AggregateError ? [err, ...err.errors] : [err];
  const of = (x: unknown): { name?: unknown; number?: unknown; code?: unknown } => (x && typeof x === 'object' ? x : {});
  if (errors.some((x) => of(x).name === 'SqlCancelledError')) return 'cancelled';
  if (errors.some((x) => (typeof of(x).number === 'number' && DENIED_NUMBERS.has(of(x).number as number)) || of(x).code === '42501')) return 'denied';
  return 'failed';
}

/** What the server said, in one line: tedious gives several errors at once, its own message empty. */
export function readFailureWords(err: unknown): string {
  const e = err as { message?: unknown; errors?: unknown };
  const parts = [typeof e?.message === 'string' ? e.message : '', ...(Array.isArray(e?.errors) ? e.errors.map((x) => String((x as { message?: unknown })?.message ?? '')) : [])];
  const text = parts.map((p) => p.trim()).filter(Boolean).join(' ') || String(err);
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

const qi = (engine: SqlEngine, s: string): string => (engine === 'sqlserver' ? `[${s.replace(/]/g, ']]')}]` : `"${s.replace(/"/g, '""')}"`);
const qt = (engine: SqlEngine, schema: string, table: string): string => `${qi(engine, schema)}.${qi(engine, table)}`;
const sizeWords = (kb: number): string => (kb >= 1048576 ? `${(kb / 1048576).toFixed(1)} GB` : kb >= 1024 ? `${Math.round(kb / 1024)} MB` : `${kb} KB`);
const pct = (x: number): string => `${Math.round(x * 100)}%`;
const splitCols = (v: string | undefined): string[] =>
  (v ?? '')
    .split(',')
    .map((c) => c.trim().replace(/^\[|\]$/g, ''))
    .filter(Boolean);

/** A missing index (SQL Server's suggestion): its CREATE INDEX, ONLINE where the server builds it so. */
export function missingIndexFix(engine: SqlEngine, m: { schema: string; table: string; equality?: string; inequality?: string; include?: string }, online: boolean): string | null {
  const keys = [...splitCols(m.equality), ...splitCols(m.inequality)];
  if (keys.length === 0) return null;
  const name = `IX_${m.table}_${keys.join('_')}`.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 120);
  const cols = keys.map((c) => qi(engine, c)).join(', ');
  if (engine === 'postgres') return `CREATE INDEX CONCURRENTLY ${qi(engine, name.toLowerCase())} ON ${qt(engine, m.schema, m.table)} (${cols});`;
  const include = splitCols(m.include);
  return `CREATE NONCLUSTERED INDEX ${qi(engine, name)} ON ${qt(engine, m.schema, m.table)} (${cols})${include.length ? ` INCLUDE (${include.map((c) => qi(engine, c)).join(', ')})` : ''}${online ? ' WITH (ONLINE = ON)' : ''};`;
}

/** The stickers, the most urgent first: Act, Look, locked, OK. */
export function healthChecks(f: SqlHealthFacts): SqlHealthCheck[] {
  const e = f.engine;
  const out: SqlHealthCheck[] = [];
  const add = (c: SqlHealthCheck): void => {
    out.push(c);
  };
  const usageSince = f.statsAgeSeconds !== undefined ? ` since ${e === 'sqlserver' ? 'the server started' : 'its statistics were reset'} ${duration(f.statsAgeSeconds)} ago` : '';
  const youngStats = f.statsAgeSeconds !== undefined && f.statsAgeSeconds < 7 * 86_400;

  const long = (f.longTransactions ?? [])
    .filter((t) => t.txSeconds !== undefined && t.txSeconds >= LONG_TX_LOOK_S)
    .sort((a, b) => (b.txSeconds ?? 0) - (a.txSeconds ?? 0));
  const shownTransactions = long.slice(0, 5);
  const covered = new Set(shownTransactions.map((t) => t.id));
  // Someone waiting is shown at once, whatever the age of the transaction: it needs no five minutes.
  for (const [id, waiting] of Object.entries(f.blockedBehind ?? {})) {
    const session = Number(id);
    if (!waiting || covered.has(session)) continue;
    const open = f.longTransactions?.find((t) => t.id === session);
    const head = f.blockers?.[session] ?? (open ? { login: open.login, application: open.application, database: '', state: open.state, txSeconds: open.txSeconds, system: false, waitedSeconds: 0 } : undefined);
    const idle = head && (head.state === 'idleInTx' || head.state === 'sleeping');
    // A jam is the server's, not the picked database's: say where its head is.
    const who = !head ? 'The login can’t see this session.' : head.system ? 'The server’s own session.' : `${head.login || 'A login'}${head.application ? ` · ${head.application}` : ''}${head.database ? `, in ${head.database}` : ''}.`;
    const longest = head?.waitedSeconds ? `, the longest for ${duration(head.waitedSeconds)}` : '';
    const state = !head || head.system ? '' : idle ? ` It runs nothing${head.txSeconds !== undefined ? ` and has kept its transaction open for ${duration(head.txSeconds)}` : ''}: they wait for its locks.` : ' It is still running: they wait for its locks.';
    add({ id: `blocking:${id}`, level: 'act', title: `${sessionWord(e, session)} is blocking queries`,
      why: `${who} ${plural(waiting, 'session')} wait${waiting === 1 ? 's' : ''} behind it${longest}.${state}`,
      action: 'View blocking sessions', activity: true, activitySession: session });
  }

  // Long transactions first: they are what an incident is made of.
  if (f.longTransactions) {
    for (const t of shownTransactions) {
      const behind = f.blockedBehind?.[t.id] ?? 0;
      const idle = t.state === 'idleInTx' || t.state === 'sleeping';
      const act = behind > 0 || (t.txSeconds ?? 0) >= LONG_TX_ACT_S || (idle && (t.txSeconds ?? 0) >= IDLE_TX_ACT_S);
      add({
        id: `tx:${t.id}`,
        level: act ? 'act' : 'look',
        title: `${sessionWord(e, t.id)} ${idle ? (e === 'postgres' ? 'is idle in transaction' : 'sleeps with a transaction open') : 'holds a transaction'} for ${duration(t.txSeconds ?? 0)}`,
        why: `${t.login || 'A login'}${t.application ? ` · ${t.application}` : ''}. ${
          behind > 0 ? `${plural(behind, 'session')} wait${behind === 1 ? 's' : ''} behind it.` : e === 'postgres' ? 'Its old snapshot keeps VACUUM from cleaning dead rows.' : 'It keeps the log from being reused.'
        }`,
        action: behind > 0 ? 'Open the traffic jam' : 'Open the activity',
        activity: true,
        activitySession: t.id,
      });
    }
    // Only said when every session could be seen: with a partial view, "none" would be a guess.
    if (long.length === 0 && !f.transactionVisibility && !out.some((c) => c.activity)) {
      add({ id: 'tx', level: 'ok', title: 'No blocking, no long transaction', why: `Nobody waits for a lock, and none is open for more than ${duration(LONG_TX_LOOK_S)}.` });
    }
  }
  if (f.transactionVisibility) {
    add({
      id: 'tx-visibility',
      level: 'partial',
      title: 'Transactions and blocking',
      why: `The other sessions are hidden from this login, so a long transaction or a blocking session can’t be ruled out. Full visibility requires ${f.transactionVisibility}.`,
    });
  }

  // Replication: a slot nobody reads fills the disk.
  for (const r of f.replication ?? []) {
    if (r.kind === 'slot' && !r.active && (r.lagBytes ?? 0) >= 100 * 1048576) {
      add({
        id: `slot:${r.name}`,
        level: (r.lagBytes ?? 0) >= 1024 * 1048576 ? 'act' : 'look',
        title: `Replication slot ${r.name} is inactive`,
        why: `${sizeWords(Math.round((r.lagBytes ?? 0) / 1024))} of WAL kept for it, and growing: the disk fills up if nobody reads it.`,
        action: 'Review pg_drop_replication_slot…',
        fix: `-- Only once nothing will read this slot again (a Debezium or a replica that is gone):\nSELECT pg_drop_replication_slot('${r.name.replace(/'/g, "''")}');`,
      });
    } else if (r.kind !== 'slot' && (r.lagSeconds ?? 0) >= 60) {
      add({
        id: `rep:${r.name}`,
        level: (r.lagSeconds ?? 0) >= 600 ? 'act' : 'look',
        title: `${r.name} is ${duration(r.lagSeconds ?? 0)} behind`,
        why: r.kind === 'ag' ? 'The secondary replays the log late: a failover now would lose or wait for it.' : 'The replica replays the WAL late: reads there see old data.',
        action: 'Look at the replica’s disk and network',
      });
    }
  }
  if (f.replication && f.replication.length > 0 && !out.some((c) => c.id.startsWith('slot:') || c.id.startsWith('rep:'))) {
    add({ id: 'rep', level: 'ok', title: 'Replication keeps up', why: `${plural(f.replication.length, f.replication[0].kind === 'slot' ? 'slot or replica' : 'replica')}, none behind.` });
  }

  // Disks and files.
  for (const v of f.volumes ?? []) {
    const free = v.totalKb > 0 ? v.freeKb / v.totalKb : 1;
    if (free < 0.2) {
      add({
        id: `vol:${v.name}`,
        level: free < 0.1 ? 'act' : 'look',
        title: `Disk ${v.name}: ${pct(free)} free`,
        why: `${sizeWords(v.freeKb)} left of ${sizeWords(v.totalKb)}: the files grow on it.`,
        action: 'Free space or grow the disk',
      });
    }
  }
  for (const file of f.files ?? []) {
    if (file.kind === 'log' && file.usedKb !== undefined && file.sizeKb > 0) {
      const used = file.usedKb / file.sizeKb;
      if (used >= 0.6) {
        add({
          id: `log:${file.name}`,
          level: used >= 0.8 ? 'act' : 'look',
          title: `Log ${file.name} is ${pct(used)} full`,
          why: `${sizeWords(file.usedKb)} of ${sizeWords(file.sizeKb)}: a long transaction or a missed log backup keeps it from being reused.`,
          action: 'Review what holds the log…',
          fix: `SELECT name, log_reuse_wait_desc FROM sys.databases WHERE name = DB_NAME();`,
        });
      }
    }
    if (file.maxKb && file.maxKb > 0 && file.sizeKb / file.maxKb >= 0.9) {
      add({
        id: `max:${file.name}`,
        level: 'act',
        title: `${file.name} is near its maximum size`,
        why: `${sizeWords(file.sizeKb)} of the ${sizeWords(file.maxKb)} it may grow to: writes fail once it is full.`,
        action: 'Review raising its MAXSIZE…',
        fix: `ALTER DATABASE CURRENT MODIFY FILE (NAME = ${qi(e, file.name)}, MAXSIZE = UNLIMITED);`,
        ddl: true,
      });
    }
  }
  if (f.files && f.files.length > 0 && !out.some((c) => /^(vol|log|max):/.test(c.id))) {
    const total = f.files.reduce((s, x) => s + x.sizeKb, 0);
    const log = f.files.find((x) => x.kind === 'log' && x.usedKb !== undefined);
    add({
      id: 'files',
      level: 'ok',
      title: e === 'postgres' ? `Database ${sizeWords(total)}` : `Files ${sizeWords(total)}`,
      why: log ? `Log ${pct((log.usedKb ?? 0) / Math.max(1, log.sizeKb))} used of ${sizeWords(log.sizeKb)}${f.volumes?.length ? ', the disks have room' : ''}.` : f.volumes?.length ? 'The disks have room.' : 'Its size on disk.',
    });
  }

  // Indexes: missing, unused.
  if (f.missingIndexes) {
    const seen = f.missingIndexes
      .filter((m) => (e === 'sqlserver' ? m.uses >= 100 && (m.impact ?? 0) >= 50 : (m.seqScans ?? 0) >= 100 && (m.rows ?? 0) >= 10_000))
      .sort((a, b) => b.uses * (b.impact ?? 1) - a.uses * (a.impact ?? 1))
      .slice(0, 5);
    for (const m of seen) {
      const keys = [...splitCols(m.equality), ...splitCols(m.inequality)];
      const fix = e === 'sqlserver' ? missingIndexFix(e, m, !!f.online) : null;
      add({
        id: `missing:${m.schema}.${m.table}:${keys.join(',')}`,
        level: 'look',
        title: keys.length ? `An index is missing on ${m.schema}.${m.table} (${keys.join(', ')})` : `${m.schema}.${m.table} is read whole often`,
        why:
          e === 'sqlserver'
            ? `The optimizer asked for it ${plural(m.uses, 'time')}${usageSince}; it would cut those queries by about ${Math.round(m.impact ?? 0)}% (sys.dm_db_missing_index_*).`
            : `${plural(m.seqScans ?? m.uses, 'sequential scan')}${usageSince}, ${plural(m.rows ?? 0, 'row')} each (pg_stat_user_tables): index the columns its queries filter on (pg_stat_statements shows them).`,
        ...(fix ? { action: 'Review CREATE INDEX…', fix, ddl: true } : { action: 'Look at the queries that read it' }),
      });
    }
    if (seen.length === 0) add({ id: 'missing', level: 'ok', title: 'No index missing', why: e === 'sqlserver' ? 'The optimizer asked for none it would use often.' : 'No large table is read whole often.' });
  }
  if (f.unusedIndexes && !youngStats) {
    const unused = f.unusedIndexes.filter((u) => u.sizeKb >= 1024).sort((a, b) => b.sizeKb - a.sizeKb).slice(0, 5);
    for (const u of unused) {
      add({
        id: `unused:${u.schema}.${u.table}.${u.index}`,
        level: 'look',
        title: `${u.index} is never read`,
        why: `0 seeks or scans${usageSince}, ${sizeWords(u.sizeKb)}${u.writes > 0 ? `, and ${plural(u.writes, 'write')} to ${u.schema}.${u.table} updated it` : ''}.`,
        action: 'Review DROP INDEX…',
        fix:
          e === 'sqlserver'
            ? `-- Check first that no query hint, report or month-end job names it.\nDROP INDEX ${qi(e, u.index)} ON ${qt(e, u.schema, u.table)};`
            : `-- Check first that no report or month-end job needs it.\nDROP INDEX CONCURRENTLY ${qt(e, u.schema, u.index)};`,
        ddl: true,
      });
    }
    if (unused.length === 0) add({ id: 'unused', level: 'ok', title: 'Every index is read', why: `None of 1 MB or more unread${usageSince}.` });
  } else if (f.unusedIndexes && youngStats) {
    add({ id: 'unused', level: 'ok', title: 'Too early to call an index unused', why: `Its counters started ${duration(f.statsAgeSeconds ?? 0)} ago: Ridestack waits 7 days before saying one is never read.` });
  }

  // Statistics, bloat, fragmentation.
  if (f.staleStats) {
    const stale = f.staleStats
      .filter((s) => s.rows >= 1000 && s.modified / Math.max(1, s.rows) >= 0.2)
      .sort((a, b) => b.modified / Math.max(1, b.rows) - a.modified / Math.max(1, a.rows))
      .slice(0, 5);
    for (const s of stale) {
      add({
        id: `stats:${s.schema}.${s.table}`,
        level: 'look',
        title: `Statistics of ${s.schema}.${s.table} are ${s.days ? `${plural(s.days, 'day')} old` : 'out of date'}`,
        why: `${pct(s.modified / Math.max(1, s.rows))} of its rows changed since: plans may be guessed from old numbers.`,
        action: e === 'sqlserver' ? 'Review UPDATE STATISTICS…' : 'Review ANALYZE…',
        fix: e === 'sqlserver' ? `UPDATE STATISTICS ${qt(e, s.schema, s.table)};` : `ANALYZE ${qt(e, s.schema, s.table)};`,
      });
    }
    if (stale.length === 0) add({ id: 'stats', level: 'ok', title: 'Statistics are fresh', why: 'No table changed by a fifth since its statistics.' });
  }
  if (f.bloat) {
    const bloated = f.bloat
      .map((b) => ({ ...b, ratio: b.dead / Math.max(1, b.live + b.dead) }))
      .filter((b) => b.dead >= 10_000 && b.ratio >= 0.2)
      .sort((a, b) => b.ratio - a.ratio)
      .slice(0, 5);
    for (const b of bloated) {
      add({
        id: `bloat:${b.schema}.${b.table}`,
        level: b.ratio >= 0.5 ? 'act' : 'look',
        title: `${b.schema}.${b.table}: ${pct(b.ratio)} dead rows`,
        why: `${plural(b.dead, 'dead row')}${b.lastVacuumDays !== undefined ? `, last vacuumed ${plural(b.lastVacuumDays, 'day')} ago` : ', never vacuumed'}: reads go through rows nobody sees.`,
        action: 'Review VACUUM (ANALYZE)…',
        fix: `VACUUM (ANALYZE) ${qt(e, b.schema, b.table)};`,
      });
    }
    if (bloated.length === 0) add({ id: 'bloat', level: 'ok', title: 'Few dead rows', why: 'VACUUM keeps up: no table is a fifth dead rows.' });
  }
  if (f.fragmentation) {
    const frag = f.fragmentation
      .filter((x) => x.pages >= 1000 && x.percent >= 30)
      .sort((a, b) => b.percent * b.pages - a.percent * a.pages)
      .slice(0, 5);
    for (const x of frag) {
      add({
        id: `frag:${x.schema}.${x.table}.${x.index}`,
        level: 'look',
        title: `${x.index} is ${Math.round(x.percent)}% fragmented`,
        why: `${plural(x.pages, 'page')} on ${x.schema}.${x.table}: range scans read more pages than they need.`,
        action: 'Review ALTER INDEX REBUILD…',
        fix: `ALTER INDEX ${qi(e, x.index)} ON ${qt(e, x.schema, x.table)} REBUILD${f.online ? ' WITH (ONLINE = ON)' : ''};`,
        ddl: true,
      });
    }
    if (frag.length === 0) add({ id: 'frag', level: 'ok', title: 'Indexes are in order', why: 'None of 1,000 pages or more is 30% fragmented.' });
  }

  for (const l of f.locked ?? []) add({ id: `locked:${l.title}`, level: 'locked', title: l.title, why: `The login can’t read it: ask for ${l.right}.`, right: l.right });
  for (const x of f.failed ?? []) add({ id: `failed:${x.title}`, level: 'partial', title: x.title, why: `The server didn’t answer it (${x.message}): nothing can be said of it yet, check again.` });

  const rank: Record<SqlHealthCheck['level'], number> = { act: 0, partial: 1, look: 2, locked: 3, ok: 4 };
  return out.map((c, i) => ({ c, i })).sort((a, b) => rank[a.c.level] - rank[b.c.level] || a.i - b.i).map((x) => x.c);
}

/** "2 to act on · 3 to look at · 5 OK". */
export function healthLine(checks: readonly SqlHealthCheck[]): string {
  const count = (l: SqlHealthCheck['level']): number => checks.filter((c) => c.level === l).length;
  const parts = [count('act') ? `${count('act')} to act on` : '', count('look') ? `${count('look')} to look at` : '', `${count('ok')} OK`, count('partial') ? `${count('partial')} partial` : '', count('locked') ? `${count('locked')} locked` : ''];
  return parts.filter(Boolean).join(' · ');
}
