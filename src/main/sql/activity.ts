// The server's activity and health (lot 5, decision 7A), read on a connection of their own (the
// monitor: a driver apart from the tree's, the console's and the writer's), so that a table
// read blocked by the very jam it shows can't hold the board back. SQL Server reads
// sys.dm_exec_sessions, requests and connections and the transactions' DMVs; PostgreSQL
// pg_stat_activity, pg_blocking_pids and pg_locks. What the rules make of it is in
// shared/sqlActivity.ts (pure, tested); this only reads and runs the cancel or the kill.
import type { SqlActivity, SqlActivityRights, SqlActivitySession, SqlEngine, SqlKillAction, SqlSessionState } from '../../shared/types';
import { blockingChains, healthReadFailure, killStatement, readFailureWords, waitSummary, type SqlHealthFacts } from '../../shared/sqlActivity';
import { BrokerError } from '../brokers/engine/errors';
import type { QueryOptions, SqlDriver } from './driver';
import { RightsCache, usingRights } from './rightsCache';

/** The most indexes whose fragmentation Health measures. */
const FRAGMENTATION_CANDIDATES = 500;

/** A statement shown on the board is cut to this many characters. */
const SQL_CHARS = 4000;
/** SQL Server cuts a bit further than that: cut() trims the blanks at the end first. */
const SQL_MARGIN = 256;

const num = (v: unknown): number => {
  const x = typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(x) ? x : 0;
};
const opt = (v: unknown): number | undefined => (v === null || v === undefined ? undefined : num(v));
const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const bool = (v: unknown): boolean => v === true || v === 1 || v === '1' || v === 't';
const cut = (v: unknown): string | undefined => {
  const t = str(v).trim();
  return t ? (t.length > SQL_CHARS ? `${t.slice(0, SQL_CHARS)}…` : t) : undefined;
};

// ─── SQL Server ──────────────────────────────────────────────────────────────────────────────

// SQL Server 2022 splits VIEW SERVER STATE: VIEW SERVER PERFORMANCE STATE opens the same DMVs (an older
// server doesn't know the name: HAS_PERMS_BY_NAME gives NULL, so 0).
const SS_RIGHTS = `SELECT ISNULL(HAS_PERMS_BY_NAME(NULL, NULL, 'VIEW SERVER STATE'), 0), ISNULL(HAS_PERMS_BY_NAME(NULL, NULL, 'ALTER ANY CONNECTION'), 0),
  CAST(SERVERPROPERTY('EngineEdition') AS int), ISNULL(HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'VIEW DATABASE STATE'), 0),
  ISNULL(IS_SRVROLEMEMBER('sysadmin'), 0), ISNULL(IS_SRVROLEMEMBER('processadmin'), 0),
  ISNULL(HAS_PERMS_BY_NAME(NULL, NULL, 'VIEW SERVER PERFORMANCE STATE'), 0), ISNULL(CAST(SERVERPROPERTY('ProductMajorVersion') AS int), 0)`;

/**
 * Every user session (and a system one that blocks), with its request, its transaction, its locks
 * (counted in one pass over them) and its statement, cut on the server: from its first character
 * that isn't a blank, 4,000 characters and a margin for the trailing blanks that cut() takes off,
 * so a batch of megabytes never crosses the wire.
 */
const SS_ACTIVITY_FULL = `SELECT s.session_id, s.login_name, ISNULL(s.program_name, ''), ISNULL(s.host_name, ''), ISNULL(DB_NAME(COALESCE(r.database_id, s.database_id)), ''),
  CASE WHEN r.session_id IS NULL THEN 0 ELSE 1 END, r.wait_type, ISNULL(r.blocking_session_id, 0),
  DATEDIFF(SECOND, COALESCE(r.start_time, s.last_request_end_time, s.login_time), SYSDATETIME()),
  DATEDIFF(SECOND, ta.begin_time, SYSDATETIME()), td.log_records, td.log_bytes,
  ISNULL(lk.n, 0),
  SUBSTRING(tx.t, ISNULL(NULLIF(PATINDEX(N'%[^ ' + NCHAR(9) + NCHAR(10) + NCHAR(13) + N']%', tx.t), 0), 1), ${SQL_CHARS + SQL_MARGIN}), CASE WHEN s.is_user_process = 0 THEN 1 ELSE 0 END,
  CASE WHEN s.session_id = @@SPID OR (s.host_name = HOST_NAME() AND s.program_name = APP_NAME() AND s.login_name = SUSER_SNAME()) THEN 1 ELSE 0 END,
  s.open_transaction_count
FROM sys.dm_exec_sessions s
LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id
LEFT JOIN (SELECT request_session_id, COUNT(*) AS n FROM sys.dm_tran_locks WHERE request_status = 'GRANT' AND resource_type <> 'DATABASE' GROUP BY request_session_id) lk ON lk.request_session_id = s.session_id
OUTER APPLY (SELECT TOP (1) c.most_recent_sql_handle FROM sys.dm_exec_connections c WHERE c.session_id = s.session_id) c
OUTER APPLY sys.dm_exec_sql_text(r.sql_handle) rt
OUTER APPLY sys.dm_exec_sql_text(c.most_recent_sql_handle) ct
OUTER APPLY (SELECT COALESCE(rt.text, ct.text) AS t) tx
OUTER APPLY (SELECT MIN(a.transaction_begin_time) AS begin_time FROM sys.dm_tran_session_transactions st
  JOIN sys.dm_tran_active_transactions a ON a.transaction_id = st.transaction_id WHERE st.session_id = s.session_id) ta
OUTER APPLY (SELECT SUM(d.database_transaction_log_record_count) AS log_records, SUM(d.database_transaction_log_bytes_used) AS log_bytes
  FROM sys.dm_tran_session_transactions st JOIN sys.dm_tran_database_transactions d ON d.transaction_id = st.transaction_id WHERE st.session_id = s.session_id) td
WHERE s.session_id <> @@SPID AND (s.is_user_process = 1 OR s.session_id IN (SELECT blocking_session_id FROM sys.dm_exec_requests WHERE blocking_session_id > 0))`;

/** Without VIEW SERVER STATE: the login's own sessions only, and none of the transactions' DMVs. */
const SS_ACTIVITY_OWN = `SELECT s.session_id, s.login_name, ISNULL(s.program_name, ''), ISNULL(s.host_name, ''), ISNULL(DB_NAME(COALESCE(r.database_id, s.database_id)), ''),
  CASE WHEN r.session_id IS NULL THEN 0 ELSE 1 END, r.wait_type, ISNULL(r.blocking_session_id, 0),
  DATEDIFF(SECOND, COALESCE(r.start_time, s.last_request_end_time, s.login_time), SYSDATETIME()),
  NULL, NULL, NULL, NULL, NULL, CASE WHEN s.is_user_process = 0 THEN 1 ELSE 0 END,
  CASE WHEN s.session_id = @@SPID OR (s.host_name = HOST_NAME() AND s.program_name = APP_NAME() AND s.login_name = SUSER_SNAME()) THEN 1 ELSE 0 END,
  s.open_transaction_count
FROM sys.dm_exec_sessions s LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id
WHERE s.session_id <> @@SPID AND s.is_user_process = 1`;

function ssSession(r: unknown[]): SqlActivitySession {
  const [id, login, app, host, db, hasRequest, wait, blocking, seconds, txSeconds, logRecords, logBytes, locks, sql, system, own, openTx] = r;
  const blockedBy = num(blocking) > 0 ? [num(blocking)] : [];
  const tx = opt(txSeconds);
  const state: SqlSessionState = bool(hasRequest) ? (blockedBy.length ? 'blocked' : 'running') : num(openTx) > 0 ? 'idleInTx' : 'sleeping';
  const records = opt(logRecords);
  return {
    id: num(id),
    login: str(login),
    application: str(app),
    ...(str(host) ? { host: str(host) } : {}),
    database: str(db),
    state,
    ...(str(wait) ? { wait: str(wait) } : {}),
    blockedBy,
    seconds: Math.max(0, num(seconds)),
    // A sleeping session's autocommit leftovers aren't a transaction: only one it holds open.
    ...(tx !== undefined && (state !== 'sleeping' || num(openTx) > 0) ? { txSeconds: Math.max(0, tx) } : {}),
    ...(opt(locks) !== undefined ? { locks: num(locks) } : {}),
    ...(records !== undefined ? { wrote: records > 0, logRecords: records, logBytes: num(logBytes) } : {}),
    ...(cut(sql) ? { sql: cut(sql) } : {}),
    system: bool(system),
    own: bool(own),
  };
}

// ─── PostgreSQL ──────────────────────────────────────────────────────────────────────────────

const PG_RIGHTS = `SELECT COALESCE((SELECT rolsuper FROM pg_roles WHERE rolname = current_user), false) OR pg_has_role(current_user, 'pg_read_all_stats', 'USAGE'),
  COALESCE((SELECT rolsuper FROM pg_roles WHERE rolname = current_user), false) OR pg_has_role(current_user, 'pg_signal_backend', 'USAGE')`;

// Only a backend that waits on a heavyweight lock is blocked by anyone: pg_blocking_pids takes the lock
// manager's shared state for each call, so it isn't asked of the others. pg_locks is read once.
const PG_ACTIVITY = `WITH a AS (SELECT * FROM pg_stat_activity), b AS (SELECT pid, pg_blocking_pids(pid) AS by FROM a WHERE wait_event_type = 'Lock'),
  lk AS (SELECT pid, count(*) AS n FROM pg_locks WHERE granted GROUP BY pid)
SELECT a.pid, COALESCE(a.usename, ''), COALESCE(a.application_name, ''), COALESCE(host(a.client_addr), ''), COALESCE(a.datname, ''),
  a.state, a.wait_event_type, a.wait_event, COALESCE(b.by, '{}'::int[]),
  EXTRACT(EPOCH FROM now() - COALESCE(CASE WHEN a.state = 'active' THEN a.query_start END, a.state_change, a.backend_start))::bigint,
  EXTRACT(EPOCH FROM now() - a.xact_start)::bigint, a.backend_xid IS NOT NULL,
  COALESCE(lk.n, 0)::int,
  a.query, a.backend_type <> 'client backend',
  a.pid = pg_backend_pid() OR (a.application_name = current_setting('application_name') AND a.usename = current_user AND a.client_addr IS NOT DISTINCT FROM inet_client_addr())
FROM a LEFT JOIN b ON b.pid = a.pid LEFT JOIN lk ON lk.pid = a.pid
WHERE a.pid <> pg_backend_pid() AND (a.backend_type = 'client backend' OR a.pid IN (SELECT unnest(by) FROM b))`;

function pgSession(r: unknown[]): SqlActivitySession {
  const [id, login, app, host, db, st, waitType, wait, by, seconds, txSeconds, wrote, locks, sql, system, own] = r;
  // An int[] comes as text with the driver's own type parsers: "{3221,3222}".
  const list = Array.isArray(by) ? by : typeof by === 'string' ? by.replace(/[{}\s]/g, '').split(',').filter(Boolean) : [];
  const blockedBy = list.map(num).filter((x) => x > 0);
  const s = str(st);
  const state: SqlSessionState = s === 'active' ? (blockedBy.length ? 'blocked' : 'running') : s.startsWith('idle in transaction') ? 'idleInTx' : 'sleeping';
  const tx = opt(txSeconds);
  const text = str(sql);
  return {
    id: num(id),
    login: str(login),
    application: str(app),
    ...(str(host) ? { host: str(host) } : {}),
    database: str(db),
    state,
    ...(str(waitType) && str(wait) ? { wait: `${str(waitType)}: ${str(wait)}` } : {}),
    blockedBy,
    seconds: Math.max(0, num(seconds)),
    ...(tx !== undefined ? { txSeconds: Math.max(0, tx) } : {}),
    locks: num(locks),
    wrote: bool(wrote),
    // Another role's text without pg_read_all_stats: "<insufficient privilege>".
    ...(text && !text.startsWith('<insufficient privilege>') ? { sql: cut(text) } : {}),
    system: bool(system),
    own: bool(own),
  };
}

// ─── Reading ─────────────────────────────────────────────────────────────────────────────────

type Rights = SqlActivityRights & { azureDb?: boolean };

/** What the monitor's login may see and do, per database: kept so that each poll of the board doesn't read them again. A new monitor starts with none. */
export type MonitorRights = RightsCache<Rights>;

export async function readRights(driver: SqlDriver, engine: SqlEngine, home: string): Promise<Rights> {
  if (engine === 'sqlserver') {
    const r = (await driver.query(home, SS_RIGHTS, [])).rows[0] ?? [];
    const azureDb = num(r[2]) === 5;
    const admin = bool(r[4]) || bool(r[5]);
    return {
      seeAll: azureDb ? bool(r[3]) : bool(r[0]) || bool(r[6]),
      signal: admin || bool(r[1]),
      seeRight: azureDb ? 'VIEW DATABASE STATE' : num(r[7]) >= 16 && num(r[2]) !== 8 ? 'VIEW SERVER PERFORMANCE STATE' : 'VIEW SERVER STATE',
      signalRight: azureDb ? 'KILL DATABASE CONNECTION' : 'ALTER ANY CONNECTION',
      azureDb,
    };
  }
  const r = (await driver.query(home, PG_RIGHTS, [])).rows[0] ?? [];
  return { seeAll: bool(r[0]), signal: bool(r[1]), seeRight: 'pg_monitor (or pg_read_all_stats)', signalRight: 'pg_signal_backend' };
}

/** The sessions, as the rights say they can be read. */
async function readSessions(driver: SqlDriver, engine: SqlEngine, home: string, rights: Rights): Promise<SqlActivitySession[]> {
  if (engine === 'sqlserver') return (await driver.query(home, rights.seeAll ? SS_ACTIVITY_FULL : SS_ACTIVITY_OWN, [])).rows.map(ssSession);
  return (await driver.query(home, PG_ACTIVITY, [])).rows.map(pgSession);
}

/** `fresh`: the rights are read now, not as the cache has them (and again, once, if the server refuses what they said it would let through). */
export async function readActivity(driver: SqlDriver, engine: SqlEngine, home: string, known: MonitorRights = new RightsCache(), fresh = false): Promise<SqlActivity> {
  const { value: sessions, rights } = await usingRights(
    known,
    home,
    () => readRights(driver, engine, home),
    (r) => readSessions(driver, engine, home, r),
    (err) => healthReadFailure(err) === 'denied',
    fresh,
  );
  // The longest first: what blocks, then what has run the longest.
  sessions.sort((a, b) => Number(b.state === 'blocked') - Number(a.state === 'blocked') || b.seconds - a.seconds || a.id - b.id);
  const jams = blockingChains(sessions);
  return {
    at: Date.now(),
    sessions,
    jams,
    waits: waitSummary(sessions),
    rights: { seeAll: rights.seeAll, signal: rights.signal, seeRight: rights.seeRight, signalRight: rights.signalRight },
    ...(rights.seeAll
      ? {}
      : { partial: engine === 'sqlserver' ? `Only this login’s sessions: the others need ${rights.seeRight}.` : `Other roles’ statements and states are hidden: they need ${rights.seeRight}.` }),
  };
}

/** Cancels or kills a session; PostgreSQL says whether it signalled it. */
export async function runKill(driver: SqlDriver, engine: SqlEngine, home: string, action: SqlKillAction, id: number): Promise<void> {
  const statement = killStatement(engine, action, id);
  const r = await driver.query(home, statement, []);
  if (engine === 'postgres' && !bool(r.rows[0]?.[0])) {
    throw new BrokerError(`PostgreSQL didn’t signal PID ${id}: it had ended, or it belongs to a superuser.`, 'refused');
  }
}

/** What the health check reads of a database and its server; the long transactions come from the activity. */
export async function readHealthFacts(driver: SqlDriver, engine: SqlEngine, home: string, database: string, activity: SqlActivity): Promise<SqlHealthFacts> {
  const locked: { title: string; right: string }[] = [];
  const failed: { title: string; message: string }[] = [];
  const blockedBehind: Record<number, number> = {};
  const blockers: NonNullable<SqlHealthFacts['blockers']> = {};
  const byId = new Map(activity.sessions.map((s) => [s.id, s]));
  for (const j of activity.jams) {
    blockedBehind[j.head] = j.waiting.length;
    const head = byId.get(j.head);
    if (head) {
      const { login, application, database: where, state, txSeconds, system } = head;
      blockers[j.head] = { login, application, database: where, state, system, ...(txSeconds !== undefined ? { txSeconds } : {}), waitedSeconds: Math.max(0, ...j.waiting.map((w) => byId.get(w.id)?.seconds ?? 0)) };
    }
  }
  const longTransactions = activity.sessions.filter((s) => s.txSeconds !== undefined && !s.system);
  const base: SqlHealthFacts = { engine, database, longTransactions, blockedBehind, blockers, locked, failed };
  if (!activity.rights.seeAll) base.transactionVisibility = activity.rights.seeRight;
  const rows = async (sql: string, opts?: QueryOptions): Promise<unknown[][]> => (await driver.query(database, sql, [], opts)).rows;
  // One read of the check: its result; a refusal marks the check locked with the right to ask; a
  // failure of the server says so (never "locked"); a stop ends the whole check.
  const attempt = async <T>(title: string, right: string, read: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await read();
    } catch (err) {
      const why = healthReadFailure(err);
      if (why === 'cancelled') throw err;
      if (why === 'denied') locked.push({ title, right });
      else failed.push({ title, message: readFailureWords(err) });
      return undefined;
    }
  };

  if (engine === 'sqlserver') {
    const server = (await driver.query(home, `SELECT CAST(SERVERPROPERTY('EngineEdition') AS int), CAST(SERVERPROPERTY('IsHadrEnabled') AS int)`, [])).rows[0] ?? [];
    const edition = num(server[0]);
    base.online = edition === 3 || edition === 5 || edition === 8;
    const see = activity.rights.seeRight;
    const age = await attempt('Index usage since the server started', see, async () => (await rows('SELECT DATEDIFF(SECOND, sqlserver_start_time, SYSDATETIME()) FROM sys.dm_os_sys_info'))[0]?.[0]);
    if (age !== undefined) base.statsAgeSeconds = num(age);
    const missing = await attempt('Missing indexes', see, () =>
      rows(`SELECT TOP (20) OBJECT_SCHEMA_NAME(d.object_id, d.database_id), OBJECT_NAME(d.object_id, d.database_id), d.equality_columns, d.inequality_columns, d.included_columns,
          s.user_seeks + s.user_scans, s.avg_user_impact
        FROM sys.dm_db_missing_index_details d JOIN sys.dm_db_missing_index_groups g ON g.index_handle = d.index_handle
        JOIN sys.dm_db_missing_index_group_stats s ON s.group_handle = g.index_group_handle
        WHERE d.database_id = DB_ID() ORDER BY (s.user_seeks + s.user_scans) * s.avg_user_impact DESC`),
    );
    if (missing) {
      base.missingIndexes = missing.map((r) => ({
        schema: str(r[0]),
        table: str(r[1]),
        ...(str(r[2]) ? { equality: str(r[2]) } : {}),
        ...(str(r[3]) ? { inequality: str(r[3]) } : {}),
        ...(str(r[4]) ? { include: str(r[4]) } : {}),
        uses: num(r[5]),
        impact: num(r[6]),
      }));
    }
    {
      const unused = await attempt('Unused indexes', see, () =>
        rows(`SELECT TOP (20) s.name, o.name, i.name, SUM(ps.used_page_count) * 8, ISNULL(MAX(u.user_updates), 0)
          FROM sys.indexes i JOIN sys.objects o ON o.object_id = i.object_id JOIN sys.schemas s ON s.schema_id = o.schema_id
          JOIN sys.dm_db_partition_stats ps ON ps.object_id = i.object_id AND ps.index_id = i.index_id
          LEFT JOIN sys.dm_db_index_usage_stats u ON u.database_id = DB_ID() AND u.object_id = i.object_id AND u.index_id = i.index_id
          WHERE o.is_ms_shipped = 0 AND o.type = 'U' AND i.type = 2 AND i.is_primary_key = 0 AND i.is_unique = 0 AND i.is_unique_constraint = 0
            AND ISNULL(u.user_seeks, 0) + ISNULL(u.user_scans, 0) + ISNULL(u.user_lookups, 0) = 0
          GROUP BY s.name, o.name, i.name ORDER BY SUM(ps.used_page_count) DESC`),
      );
      if (unused) base.unusedIndexes = unused.map((r) => ({ schema: str(r[0]), table: str(r[1]), index: str(r[2]), sizeKb: num(r[3]), writes: num(r[4]) }));
    }
    const stats = await attempt('Statistics', 'VIEW DATABASE STATE, or ownership of the tables', () =>
      rows(`SELECT TOP (50) s.name, o.name, MAX(sp.rows), MAX(sp.modification_counter), DATEDIFF(DAY, MIN(sp.last_updated), SYSDATETIME())
        FROM sys.stats st JOIN sys.objects o ON o.object_id = st.object_id JOIN sys.schemas s ON s.schema_id = o.schema_id
        CROSS APPLY sys.dm_db_stats_properties(st.object_id, st.stats_id) sp
        WHERE o.is_ms_shipped = 0 AND o.type = 'U'
        GROUP BY s.name, o.name ORDER BY MAX(sp.modification_counter) * 1.0 / NULLIF(MAX(sp.rows), 0) DESC`),
    );
    if (stats) base.staleStats = stats.map((r) => ({ schema: str(r[0]), table: str(r[1]), rows: num(r[2]), modified: num(r[3]), ...(opt(r[4]) !== undefined ? { days: num(r[4]) } : {}) }));
    // The function that measures an index is given only those that can be reported (1,000 pages or more, known at
    // once from the partitions' sizes), the largest FRAGMENTATION_CANDIDATES at most, not every index of the database.
    const frag = await attempt('Fragmentation', 'VIEW DATABASE STATE', () =>
      rows(
        `SELECT TOP (20) s.name, o.name, i.name, ps.avg_fragmentation_in_percent, ps.page_count
        FROM (SELECT TOP (${FRAGMENTATION_CANDIDATES}) p.object_id, p.index_id FROM sys.dm_db_partition_stats p JOIN sys.objects x ON x.object_id = p.object_id
          WHERE p.index_id > 0 AND x.is_ms_shipped = 0 GROUP BY p.object_id, p.index_id HAVING SUM(p.used_page_count) >= 1000 ORDER BY SUM(p.used_page_count) DESC) c
        CROSS APPLY sys.dm_db_index_physical_stats(DB_ID(), c.object_id, c.index_id, NULL, 'LIMITED') ps
        JOIN sys.indexes i ON i.object_id = ps.object_id AND i.index_id = ps.index_id
        JOIN sys.objects o ON o.object_id = ps.object_id JOIN sys.schemas s ON s.schema_id = o.schema_id
        WHERE ps.index_id > 0 AND ps.page_count >= 1000 AND ps.alloc_unit_type_desc = 'IN_ROW_DATA' AND o.is_ms_shipped = 0
        ORDER BY ps.avg_fragmentation_in_percent * ps.page_count DESC`,
        { long: true },
      ),
    );
    if (frag) base.fragmentation = frag.map((r) => ({ schema: str(r[0]), table: str(r[1]), index: str(r[2]), percent: num(r[3]), pages: num(r[4]) }));
    const files = await attempt('Files', 'VIEW DATABASE STATE', () =>
      rows(`SELECT name, CASE type WHEN 1 THEN 'log' ELSE 'data' END, CAST(size AS bigint) * 8, CAST(FILEPROPERTY(name, 'SpaceUsed') AS bigint) * 8,
          CASE WHEN max_size > 0 AND max_size <> 268435456 AND growth <> 0 THEN CAST(max_size AS bigint) * 8 END
        FROM sys.database_files WHERE type IN (0, 1)`),
    );
    if (files) {
      base.files = files.map((r) => ({
        name: str(r[0]),
        kind: str(r[1]) === 'log' ? 'log' : 'data',
        sizeKb: num(r[2]),
        ...(opt(r[3]) !== undefined ? { usedKb: num(r[3]) } : {}),
        ...(opt(r[4]) !== undefined ? { maxKb: num(r[4]) } : {}),
      }));
    }
    if (edition !== 5) {
      const volumes = await attempt('Disks', see, () =>
        rows(`SELECT DISTINCT vs.volume_mount_point, vs.total_bytes / 1024, vs.available_bytes / 1024
          FROM sys.database_files f CROSS APPLY sys.dm_os_volume_stats(DB_ID(), f.file_id) vs`),
      );
      if (volumes) base.volumes = volumes.map((r) => ({ name: str(r[0]), totalKb: num(r[1]), freeKb: num(r[2]) }));
    }
    if (num(server[1]) === 1) {
      const ag = await attempt('Availability group replicas', see, () =>
        rows(`SELECT ar.replica_server_name, DATEDIFF(SECOND, drs.last_commit_time, p.last_commit_time), CAST(drs.log_send_queue_size + drs.redo_queue_size AS bigint) * 1024
          FROM sys.dm_hadr_database_replica_states drs JOIN sys.availability_replicas ar ON ar.replica_id = drs.replica_id
          OUTER APPLY (SELECT MAX(x.last_commit_time) AS last_commit_time FROM sys.dm_hadr_database_replica_states x WHERE x.database_id = drs.database_id AND x.is_primary_replica = 1) p
          WHERE drs.database_id = DB_ID() AND drs.is_primary_replica = 0`),
      );
      if (ag) base.replication = ag.map((r) => ({ name: str(r[0]), kind: 'ag' as const, active: true, ...(opt(r[1]) !== undefined ? { lagSeconds: Math.max(0, num(r[1])) } : {}), lagBytes: num(r[2]) }));
    }
    return base;
  }

  // PostgreSQL: the database's statistics views; the server's from the connection's own database.
  const age = await attempt('Statistics since', 'pg_monitor', async () =>
    (await rows(`SELECT EXTRACT(EPOCH FROM now() - COALESCE((SELECT stats_reset FROM pg_stat_database WHERE datname = current_database()), pg_postmaster_start_time()))::bigint`))[0]?.[0],
  );
  if (age !== undefined) base.statsAgeSeconds = num(age);
  const tables = await attempt('Tables’ statistics', 'pg_monitor', () =>
    rows(`SELECT schemaname, relname, n_live_tup, n_dead_tup, seq_scan, COALESCE(idx_scan, 0), n_mod_since_analyze,
        EXTRACT(DAY FROM now() - GREATEST(last_analyze, last_autoanalyze))::int, EXTRACT(DAY FROM now() - GREATEST(last_vacuum, last_autovacuum))::int
      FROM pg_stat_user_tables`),
  );
  if (tables) {
    const t = tables.map((r) => ({ schema: str(r[0]), table: str(r[1]), live: num(r[2]), dead: num(r[3]), seq: num(r[4]), idx: num(r[5]), mod: num(r[6]), analyzed: opt(r[7]), vacuumed: opt(r[8]) }));
    base.missingIndexes = t.filter((x) => x.seq > x.idx).map((x) => ({ schema: x.schema, table: x.table, uses: x.seq, seqScans: x.seq, rows: x.live }));
    base.staleStats = t.map((x) => ({ schema: x.schema, table: x.table, rows: x.live, modified: x.mod, ...(x.analyzed !== undefined ? { days: x.analyzed } : {}) }));
    base.bloat = t.map((x) => ({ schema: x.schema, table: x.table, live: x.live, dead: x.dead, ...(x.vacuumed !== undefined ? { lastVacuumDays: x.vacuumed } : {}) }));
  }
  {
    const unused = await attempt('Unused indexes', 'pg_monitor', () =>
      rows(`SELECT s.schemaname, s.relname, s.indexrelname, pg_relation_size(s.indexrelid) / 1024, t.n_tup_ins + t.n_tup_upd + t.n_tup_del
        FROM pg_stat_user_indexes s JOIN pg_index i ON i.indexrelid = s.indexrelid JOIN pg_stat_user_tables t ON t.relid = s.relid
        WHERE s.idx_scan = 0 AND NOT i.indisunique AND NOT i.indisprimary ORDER BY pg_relation_size(s.indexrelid) DESC LIMIT 20`),
    );
    if (unused) base.unusedIndexes = unused.map((r) => ({ schema: str(r[0]), table: str(r[1]), index: str(r[2]), sizeKb: num(r[3]), writes: num(r[4]) }));
  }
  const size = await attempt('Database size', 'CONNECT on the database', () => rows(`SELECT current_database(), pg_database_size(current_database()) / 1024`));
  if (size?.[0]) base.files = [{ name: str(size[0][0]), kind: 'data', sizeKb: num(size[0][1]) }];
  const replication = await attempt('Replication', 'pg_monitor', async () => {
    const out: NonNullable<SqlHealthFacts['replication']> = [];
    const standby = bool((await driver.query(home, 'SELECT pg_is_in_recovery()', [])).rows[0]?.[0]);
    if (!standby) {
      for (const r of (await driver.query(home, `SELECT slot_name, active, pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)::bigint FROM pg_replication_slots`, [])).rows) {
        out.push({ name: str(r[0]), kind: 'slot', active: bool(r[1]), lagBytes: num(r[2]) });
      }
      for (const r of (await driver.query(home, `SELECT COALESCE(NULLIF(application_name, ''), host(client_addr), 'replica'), EXTRACT(EPOCH FROM replay_lag)::bigint FROM pg_stat_replication`, [])).rows) {
        out.push({ name: str(r[0]), kind: 'replica', active: true, ...(opt(r[1]) !== undefined ? { lagSeconds: num(r[1]) } : {}) });
      }
    }
    return out;
  });
  if (replication) base.replication = replication;
  return base;
}
