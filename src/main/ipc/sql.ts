// The SQL explorer's channels (feature sql): each takes the tab's session id first and goes to
// that tab's SqlService. Reads go as they are; the console's text is classified there (decision
// 6A). Changes (lot 2: the ticket, the console's writes, definitions) go through a ChangeGate
// built here from the tab's environment: what it allows, and the name to type where it asks.
// Where the environment has rules for database changes (17A, shared/sqlRules.ts), the gate
// decides with them, with what main itself knows (the dry runs it made, the second looks it
// started, the glass, the write login), never with the window's word alone; it keeps the copy
// before and the journal (sql/journal.ts). sql:check runs the checks of a connection being made.
import { windowsWorkAccounts } from '../sql/winauth';
import { handle } from './handle';
import { sessionOf, setQueueGates } from '../brokers/session';
import { BrokerError } from '../brokers/engine/errors';
import { connectionsStore } from '../services/ConnectionsStore';
import { checkSecret, requireBrokerAvailable } from '../../shared/connections';
import { randomUUID } from 'node:crypto';
import { allows, lockedMessage, lockedWhere, type WriteAction } from '../../shared/environmentRules';
import { assessChange, GLASS_MINUTES, heldBy, SECOND_LOOK_MS } from '../../shared/sqlRules';
import type { SqlAskResult, SqlAssessment, SqlAssessRequest, SqlCheckReport, SqlGlass, SqlKillResult, SqlObjectKind, SqlQueryDrafts, SqlSecret, SqlServerSecret, StandbyRequest } from '../../shared/types';
import { checkConsent, checkSqlConnection, discoverSqlServerDatabases, type ChangeGate, type ChangeInfo, type SqlService } from '../sql/SqlService';
import { ENTRA_TEST, simulatedAccounts, simulatedDirectory } from '../azure/simulated';
import { cancelSqlOp, runInSqlOp, sqlOpContext } from '../sql/opContext';
import { addToJournal, journalOf, purgeOldCopies, readCopy, saveCopy } from '../sql/journal';
import { setMute, withMutes } from '../sql/tuneMutes';
import { deleteValueMap, saveValueMap, valueMapsOf } from '../sql/valueMaps';
import { checkTarget, standbyMappingText } from '../../shared/sqlValueMap';
import { flushQueryDraftsOnQuit, queryDrafts, saveQueryDrafts } from '../sql/queryDrafts';
import { boardOf, pin, sessionOfItem, takeItems, unpin } from '../sql/assistantCharts';
import { checkSpec, specText } from '../../shared/sqlChart';
import { samplerOf } from '../mcp/sampling';
import { FEATURE_AI, FEATURE_ENTRA, FEATURE_STANDBY } from '../../shared/features';
import { addStandbyRequest } from '../mcp/standby';
import { dialog, BrowserWindow } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { flywayChecksum, flywayHistoryInsert } from '../../shared/sqlWorkspace';
import {
  closeWorkspace,
  createWorkspaceFiles,
  forgetWorkspace,
  migrationFileText,
  moveSecret,
  openWorkspace,
  pinWorkspace,
  readWorkspaceFile,
  saveWorkspaceConfig,
  saveWorkspaceFile,
  setLastFile,
  workspaceMigrations,
  workspacePool,
  workspacesState,
  workspaceView,
} from '../sql/workspaces';

function sqlOf(sessionId: string): SqlService {
  return sessionOf(sessionId).requireSql();
}

const KINDS: readonly SqlObjectKind[] = ['table', 'view', 'procedure', 'function'];

/** Where the tab's versions are kept: its saved connection, or the endpoint of one used once. */
function scopeOf(sessionId: string): string {
  return sessionOf(sessionId).libraryKey ?? 'once';
}

/** The environment a tab's rules come from: its id, or 'untagged'. */
function environmentOf(sessionId: string): string {
  const { environment } = connectionsStore.rulesFor(sessionOf(sessionId).savedId);
  return environment?.id ?? 'untagged';
}

/** The tab's label, for the journal. */
function labelOf(sessionId: string): string {
  const session = sessionOf(sessionId);
  const saved = session.savedId ? connectionsStore.list().find((c) => c.id === session.savedId)?.label : undefined;
  return saved ?? session.requireSql().displayName() ?? 'a connection used once';
}

/** The second looks started ("Asks" alone): ready 30 s later, for 10 minutes. */
const asks = new Map<string, { at: number; sessionId: string }>();
/** The glass broken, by environment. */
const glasses = new Map<string, SqlGlass>();

function glassOf(environment: string): SqlGlass | null {
  const g = glasses.get(environment);
  if (g && g.until > Date.now()) return g;
  glasses.delete(environment);
  return null;
}

const sameText = (a: string, b: string): boolean => a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim();

/**
 * A console text that is a migration file of an open workspace, as main reads it (lot 4): the
 * file's name, its tool and version. Null when the text isn't the file's (edited in the console).
 */
async function migrationSource(req: SqlAssessRequest): Promise<Awaited<ReturnType<typeof migrationFileText>>> {
  if (req.kind !== 'console' || !req.migration || typeof req.migration !== 'object') return null;
  const m = req.migration as { workspaceId?: unknown; path?: unknown };
  if (typeof m.workspaceId !== 'string' || typeof m.path !== 'string') return null;
  const file = await migrationFileText(m.workspaceId, m.path);
  return file && file.tool !== 'ef' && sameText(file.text, typeof req.text === 'string' ? req.text : '') ? file : null;
}

/** What the rules say of a change, with what main knows of the user's steps. */
async function assessFor(sessionId: string, req: SqlAssessRequest, consentIn: unknown, forDryRun: boolean, withCopy = false): Promise<{ assessment: SqlAssessment; info: ChangeInfo | null }> {
  const session = sessionOf(sessionId);
  const service = session.requireSql();
  const rules = connectionsStore.sqlRulesFor(session.savedId);
  const env = connectionsStore.rulesFor(session.savedId);
  const none: SqlAssessment = { on: false, verdict: 'go', checks: [], rows: null, maxRows: null, needs: { reason: false, dryRun: false, ask: false, name: null, writeLogin: false, copyBefore: false } };
  if (!rules.on) return { assessment: none, info: null };
  const info = await service.changeInfo(req, withCopy);
  const fromMigration = (await migrationSource(req))?.name;
  // A migration file runs as one script, its statements together (like a ticket).
  if (fromMigration) info.shape.migration = true;
  const consent = checkConsent(consentIn);
  const ask = consent.askId ? asks.get(consent.askId) : undefined;
  const askOk = !!ask && ask.sessionId === sessionId && Date.now() - ask.at < 10 * 60_000;
  const glass = glassOf(environmentOf(sessionId));
  const assessment = assessChange(rules, info.shape, {
    now: new Date(),
    ...(consent.reason ? { reason: consent.reason } : {}),
    dryRunRows: service.dryRunOf(consent.dryRunId, info.fingerprint)?.rows ?? null,
    asked: askOk,
    askReady: askOk && Date.now() - ask!.at >= SECOND_LOOK_MS,
    glass: !!glass,
    named: consent.typedName?.trim() === info.shape.name,
    // A kill always asks its session's id where the rules are on (lot 5).
    confirm: env.rules.confirm || req.kind === 'kill',
    writeLoginReady: service.writeLoginReady(),
    forDryRun,
    ...(fromMigration ? { fromMigration } : {}),
  });
  return { assessment: { ...assessment, glass, writeLoginReady: service.writeLoginReady() }, info };
}

/**
 * The environment's say on a change of this tab: refused at once when it doesn't allow `action`.
 * Without rules for database changes, `confirmName` must be typed where the environment asks.
 * With them (17A), the verdict decides before it runs, the row limit while it runs, and what was
 * kept goes into the journal with its copy before.
 */
function gateFor(sessionId: string, action: WriteAction, consentIn: unknown, confirmName: string, req: SqlAssessRequest): ChangeGate {
  const session = sessionOf(sessionId);
  const service = session.requireSql();
  const { rules, environment } = connectionsStore.rulesFor(session.savedId);
  if (!allows(rules.allow, action)) throw new BrokerError(lockedMessage(environment?.name), 'refused');
  const consent = checkConsent(consentIn);
  const sqlRules = connectionsStore.sqlRulesFor(session.savedId);
  if (!sqlRules.on) {
    return {
      before: async (facts) => {
        if (!facts.dryRun && rules.confirm && consent.typedName?.trim() !== confirmName) {
          throw new BrokerError(`Type ${confirmName} to change it ${lockedWhere(environment?.name)}.`, 'refused');
        }
      },
      driver: () => null,
      keep: () => true,
      stopOf: () => null,
      after: async () => undefined,
    };
  }
  let verdict: SqlAssessment | null = null;
  let info: ChangeInfo | null = null;
  const max = (): number | null => verdict?.maxRows ?? null;
  return {
    before: async (facts) => {
      const r = await assessFor(sessionId, req, consentIn, facts.dryRun, !facts.dryRun);
      verdict = r.assessment;
      info = r.info;
      if (verdict.verdict !== 'go') throw new BrokerError(heldBy(verdict) ?? 'The rules hold this change back.', 'refused');
      if (!facts.dryRun && verdict.needs.copyBefore && req.kind === 'console') {
        const copy = info?.copy;
        if (!copy || 'error' in copy) throw new BrokerError(copy && 'error' in copy ? copy.error : 'Ridestack can’t copy the rows before.', 'refused');
        return { prelude: service.copyQuery(copy) };
      }
    },
    driver: () => (sqlRules.writeLogin ? service.writeDriver() : null),
    keep: (rows) => {
      const m = max();
      return m === null || rows <= m;
    },
    stopOf: (rows) => {
      const m = max();
      return m !== null && rows > m ? { kind: 'rule', rows, text: `It changed ${rows.toLocaleString('en-US')} rows, more than the ${m.toLocaleString('en-US')} this environment allows: rolled back.` } : null;
    },
    after: async ({ result, statements, applied, preludeRows }) => {
      if (sqlRules.writeLogin) service.closeWriter();
      const v = verdict;
      const i = info;
      if (!v || !i) return;
      let copyId: string | undefined;
      let copyRows: number | undefined;
      let table: { schema: string; name: string } | undefined;
      if (v.needs.copyBefore) {
        if (req.kind === 'ticket' && applied) {
          const t = req.ticket;
          const details = await service.table(t.database, t.schema, t.table);
          const rows = applied.filter((a) => a.before && (a.edit.kind === 'update' || a.edit.kind === 'delete')).map((a) => ({ kind: a.edit.kind as 'update' | 'delete', values: details.columns.map((c) => a.before![c.name] ?? null) }));
          table = { schema: t.schema, name: t.table };
          if (rows.length > 0) {
            copyId = await saveCopy({ database: t.database, schema: t.schema, table: t.table, columns: details.columns.map((c) => c.name), rows });
            copyRows = rows.length;
          }
        } else if (i.copy && !('error' in i.copy) && preludeRows) {
          const c = i.copy;
          table = { schema: c.details.schema, name: c.details.name };
          const kind = c.kind;
          copyId = await saveCopy({
            database: i.database,
            schema: c.details.schema,
            table: c.details.name,
            columns: c.details.columns.map((x) => x.name),
            rows: preludeRows.map((r) => ({ kind, values: r.map((x) => (x === null || x === undefined ? null : String(x))) })),
          });
          copyRows = preludeRows.length;
        }
      }
      const kinds = [...new Set(i.shape.statements.flatMap((x) => x.kinds))];
      const line = await addToJournal(environmentOf(sessionId), {
        connection: labelOf(sessionId),
        database: i.database,
        statement: statements.join('\n').slice(0, 20_000),
        kinds,
        rows: result.rows,
        ...(consent.reason ? { reason: consent.reason } : {}),
        how: v.how ?? 'rule: Yes',
        ...(copyId ? { copyId, copyRows } : {}),
        ...(table ? { table } : {}),
      });
      result.journalId = line.id;
    },
    done: () => {
      if (sqlRules.writeLogin) service.closeWriter();
    },
  };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

async function simulatedSqlServer(secret: SqlServerSecret) {
  const account = simulatedAccounts().find((a) => a.id === secret.accountId && !a.signInNeeded);
  if (!account) throw new BrokerError('Sign in to list databases.', 'auth');
  const directory = await simulatedDirectory(secret.tenantId ?? account.homeTenantId);
  if (directory.error) throw new BrokerError(directory.error, 'auth');
  return directory.subscriptions.flatMap((s) => s.sqlServers ?? []).find((server) => server.fqdn.toLowerCase() === secret.server.toLowerCase());
}

export function registerSqlIpc(): void {
  flushQueryDraftsOnQuit();
  handle('sql:queryDrafts', (_e, savedId: string) => queryDrafts(savedId));
  handle('sql:saveQueryDrafts', (_e, savedId: string, drafts: SqlQueryDrafts) => {
    const saved = connectionsStore.list().find((connection) => connection.id === savedId);
    if (saved?.broker !== 'sqlserver' && saved?.broker !== 'postgres') return;
    return saveQueryDrafts(savedId, drafts);
  });
  const opHandlers = new Map<string, (...args: unknown[]) => unknown>();
  const handleOp = <A extends unknown[]>(channel: string, method: string, fn: (sessionId: string, ...args: A) => unknown): void => {
    handle(channel, (_e, ...args) => fn(...(args as [string, ...A])));
    opHandlers.set(method, fn as (...args: unknown[]) => unknown);
  };

  handleOp('sql:info', 'sqlInfo', (sessionId: string) => sqlOf(sessionId).serverInfo());
  handleOp('sql:databases', 'sqlDatabases', (sessionId: string) => sqlOf(sessionId).databases());
  handleOp('sql:objects', 'sqlObjects', (sessionId: string, database: string) => sqlOf(sessionId).objects(database));
  handleOp('sql:table', 'sqlTable', (sessionId: string, database: string, schema: string, name: string) => sqlOf(sessionId).table(database, schema, name));
  handleOp('sql:ddl', 'sqlDdl', (sessionId: string, database: string, schema: string, name: string, kind: SqlObjectKind) => {
    if (!KINDS.includes(kind)) throw new BrokerError('Unknown kind of object.', 'bug');
    return sqlOf(sessionId).ddl(database, schema, name, kind);
  });
  handleOp('sql:page', 'sqlPage', (sessionId: string, req: unknown) => sqlOf(sessionId).page(req));
  handleOp('sql:row', 'sqlRow', (sessionId: string, req: unknown, cursor: unknown) => sqlOf(sessionId).row(req, cursor));
  handleOp('sql:plan', 'sqlPlan', (sessionId: string, req: unknown) => sqlOf(sessionId).plan(req));
  handleOp('sql:count', 'sqlCount', (sessionId: string, req: unknown) => sqlOf(sessionId).count(req));
  handleOp('sql:search', 'sqlSearch', (sessionId: string, database: string, text: string) => sqlOf(sessionId).search(database, text));
  handleOp('sql:run', 'sqlRun', async (sessionId: string, req: unknown) => {
    const r = (req ?? {}) as Record<string, unknown>;
    if (!r.write) return sqlOf(sessionId).run(req);
    const { rules } = connectionsStore.rulesFor(sessionOf(sessionId).savedId);
    const migration = r.migration && typeof r.migration === 'object' ? (r.migration as { workspaceId: string; path: string }) : undefined;
    const assess: SqlAssessRequest = { kind: 'console', database: str(r.database), text: str(r.text), ...(migration ? { migration } : {}) };
    // A Flyway version run from its workspace (lot 4): its line in flyway_schema_history, in the same transaction.
    let append: string | undefined;
    const file = await migrationSource(assess);
    if (file?.tool === 'flyway' && file.version) {
      const service = sqlOf(sessionId);
      const history = await service.migrationHistory(str(r.database)).catch(() => null);
      if (history?.tool === 'flyway') {
        if (history.entries.some((e) => e.id === file.version && e.success)) throw new BrokerError(`${file.name} is applied on this database already: Flyway would refuse it again.`, 'refused');
        append = flywayHistoryInsert(service.kind, history.table, file.name, file.version, file.description ?? '', flywayChecksum(file.text));
      }
    }
    return sqlOf(sessionId).run(req, rules.allow, gateFor(sessionId, 'change', r.consent, str(r.database), assess), append ? { append } : {});
  });
  handleOp('sql:applyTicket', 'sqlApplyTicket', (sessionId: string, ticket: unknown, dryRun: unknown, consent: unknown) =>
    sqlOf(sessionId).applyTicket(ticket, dryRun === true, gateFor(sessionId, 'change', consent, str((ticket as { table?: unknown } | null)?.table), { kind: 'ticket', ticket: ticket as never })),
  );
  handleOp('sql:rowsByKey', 'sqlRowsByKey', (sessionId: string, database: string, schema: string, table: string, keys: unknown) => sqlOf(sessionId).rowsByKey(database, schema, table, keys));
  handle('sql:versions', (_e, sessionId: string, database: string, schema: string, name: string) => sqlOf(sessionId).versions(scopeOf(sessionId), database, schema, name));
  handleOp('sql:keepVersion', 'sqlKeepVersion', (sessionId: string, database: string, schema: string, name: string, kind: SqlObjectKind) => {
    if (!KINDS.includes(kind)) throw new BrokerError('Unknown kind of object.', 'bug');
    return sqlOf(sessionId).keepCurrent(scopeOf(sessionId), database, schema, name, kind);
  });
  handleOp('sql:applyDefinition', 'sqlApplyDefinition', (sessionId: string, change: unknown) => {
    const c = (change ?? {}) as Record<string, unknown>;
    return sqlOf(sessionId).applyDefinition(scopeOf(sessionId), change, gateFor(sessionId, 'manage', c.consent, str(c.name), { kind: 'definition', change: change as never }));
  });
  // ─── Changes on an environment with rules (17A) ─────────────────────────────────────────
  handle('sql:assess', async (_e, sessionId: string, req: unknown, consent: unknown) => {
    const r = (req ?? {}) as SqlAssessRequest;
    if (!['console', 'ticket', 'definition', 'migration', 'kill'].includes(r.kind)) throw new BrokerError('Unknown change.', 'bug');
    return (await assessFor(sessionId, r, consent, false)).assessment;
  });
  handle('sql:ask', (_e, sessionId: string) => {
    sqlOf(sessionId);
    const askId = randomUUID();
    const at = Date.now();
    for (const [k, v] of asks) if (at - v.at > 10 * 60_000) asks.delete(k);
    asks.set(askId, { at, sessionId });
    return { askId, readyAt: at + SECOND_LOOK_MS };
  });
  handle('sql:writeLogin', (_e, sessionId: string, user: unknown, password: unknown) => sqlOf(sessionId).setWriteLogin(str(user), str(password)));
  handle('sql:breakGlass', async (_e, sessionId: string, minutes: unknown, reason: unknown) => {
    sqlOf(sessionId);
    const m = typeof minutes === 'number' && GLASS_MINUTES.includes(minutes) ? minutes : 30;
    const why = str(reason).trim().slice(0, 500);
    if (why.length < 6) throw new BrokerError('Say what is happening: it goes into the journal.', 'refused');
    const env = environmentOf(sessionId);
    const glass: SqlGlass = { until: Date.now() + m * 60_000, reason: why };
    glasses.set(env, glass);
    await addToJournal(env, { connection: labelOf(sessionId), database: '', statement: `Glass broken, ${m} min: « ${why} »`, kinds: [], rows: null, how: 'the glass' });
    return glass;
  });
  handle('sql:endGlass', async (_e, sessionId: string) => {
    const env = environmentOf(sessionId);
    if (glassOf(env)) await addToJournal(env, { connection: labelOf(sessionId), database: '', statement: 'Glass mended', kinds: [], rows: null, how: 'the glass' });
    glasses.delete(env);
  });
  handleOp('sql:journal', 'sqlJournal', (sessionId: string) => {
    sqlOf(sessionId);
    return journalOf(environmentOf(sessionId));
  });
  handleOp('sql:restoreTicket', 'sqlRestoreTicket', async (sessionId: string, journalId: unknown) => {
    const line = (await journalOf(environmentOf(sessionId))).find((x) => x.id === journalId);
    if (!line?.copyId) throw new BrokerError('This line kept no copy before.', 'refused');
    const copy = await readCopy(line.copyId);
    if (!copy) throw new BrokerError('Its copy before is gone: copies are kept 30 days.', 'notFound');
    return sqlOf(sessionId).restoreTicket(copy);
  });
  handle('sql:rules', () => connectionsStore.allSqlRules());
  handle('sql:saveRules', (_e, environmentId: unknown, rules: unknown) => connectionsStore.saveSqlRules(str(environmentId), rules));
  void purgeOldCopies();
  handle('sql:cancel', (_e, sessionId: string, runId: string) => {
    if (typeof runId === 'string' && runId) cancelSqlOp(runId);
    return sqlOf(sessionId).cancel(runId);
  });
  handleOp('sql:catalog', 'sqlCatalog', (sessionId: string, database: string) => sqlOf(sessionId).catalog(database, { reuse: true }));
  handle('sql:describe', (_e, sessionId: string, database: string, text: string) => sqlOf(sessionId).describe(database, text));
  // Optimize (lot ①): Ridestack's rules on the plan, the findings muted here set aside.
  // The quiet read after each run comes straight, an Optimize asked for comes as an operation: only the first reuses what was read a moment ago.
  handleOp('sql:tune', 'sqlTune', async (sessionId: string, req: unknown) => withMutes(scopeOf(sessionId), await sqlOf(sessionId).tune(req, { reuse: sqlOpContext.getStore() === undefined })));
  handle('sql:tuneMute', (_e, sessionId: string, fingerprint: unknown, rule: unknown, table: unknown, muted: unknown) => {
    sqlOf(sessionId);
    return setMute(scopeOf(sessionId), fingerprint, rule, table, muted);
  });
  // Value mappings of integer columns (canvas « Mapping des colonnes entières », all A): kept by
  // database · schema · table · column, shared by the twins; a join's labels read by key.
  handle('sql:valueMaps', (_e, sessionId: string, database: unknown) => {
    sqlOf(sessionId);
    return valueMapsOf(str(database));
  });
  handle('sql:saveValueMap', (_e, sessionId: string, target: unknown, map: unknown) => {
    sqlOf(sessionId);
    return saveValueMap(target, map);
  });
  handle('sql:deleteValueMap', (_e, sessionId: string, target: unknown) => {
    sqlOf(sessionId);
    return deleteValueMap(target);
  });
  handle('sql:joinLabels', (_e, sessionId: string, database: unknown, join: unknown, values: unknown) => sqlOf(sessionId).joinLabels(str(database), join, values));
  if (FEATURE_STANDBY) handle('sql:mappingToStandby', (_e, sessionId: string, target: unknown, type: unknown) => mappingToStandby(sessionId, target, type));
  // Lot 3: what assistants sent for the tab's saved connection, Ask Claude, the board.
  handle('sql:assistantTake', (_e, sessionId: string) => {
    const savedId = sessionOf(sessionId).savedId;
    return savedId ? takeItems(savedId) : [];
  });
  handleOp('sql:askAssistant', 'sqlAskAssistant', (sessionId: string, req: unknown) => askAssistant(sessionId, req));
  if (FEATURE_STANDBY) handle('sql:sendToStandby', (_e, sessionId: string, req: unknown) => sendToStandby(sessionId, req));
  handle('sql:board', (_e, sessionId: string) => {
    const savedId = sessionOf(sessionId).savedId;
    return savedId ? boardOf(savedId) : [];
  });
  handle('sql:pin', (_e, sessionId: string, chart: unknown) => {
    const savedId = sessionOf(sessionId).savedId;
    if (!savedId) throw new BrokerError('Save this connection first: a board belongs to a saved connection.', 'refused');
    return pin(savedId, chart);
  });
  handle('sql:unpin', (_e, sessionId: string, id: unknown) => {
    const savedId = sessionOf(sessionId).savedId;
    return savedId ? unpin(savedId, id) : [];
  });

  // ─── Activity and health (lot 5, 7A) ─────────────────────────────────────────────────────
  // The board's poll comes straight, a refresh asked for comes as an operation (and reads the login's rights again).
  handleOp('sql:activity', 'sqlActivity', (sessionId: string, database?: string) => sqlOf(sessionId).activity(database, sqlOpContext.getStore() !== undefined));
  handle('sql:runningSession', (_e, sessionId: string, runId: string) => sqlOf(sessionId).runningSession(runId));
  handleOp('sql:health', 'sqlHealth', (sessionId: string, database: unknown) => sqlOf(sessionId).health(database));

  // ─── Message tables (lot 6, 10A): found by their columns, opened as the tab's queues ────
  handleOp('sql:messageTables', 'sqlMessageTables', (sessionId: string, database: unknown, generation?: unknown) =>
    sessionOf(sessionId)
      .requireSqlQueues()
      .messageTables(str(database), typeof generation === 'number' && Number.isSafeInteger(generation) ? generation : undefined),
  );
  // Their changes go through broker:* (the environment's allow), then here where the environment
  // has rules for database changes: assessed as the statement they run, journaled with their copy.
  setQueueGates((sessionId, database, text, name) => (connectionsStore.sqlRulesFor(sessionOf(sessionId).savedId).on ? gateFor(sessionId, 'change', undefined, name, { kind: 'console', database, text }) : null));
  handleOp('sql:killPreview', 'sqlKillPreview', async (sessionId: string, id: unknown, action: unknown) => {
    const session = sessionOf(sessionId);
    const preview = await session.requireSql().killPreview(id, action);
    const { rules, environment } = connectionsStore.rulesFor(session.savedId);
    const sqlRules = connectionsStore.sqlRulesFor(session.savedId);
    return {
      ...preview,
      ...(allows(rules.allow, 'change') ? {} : { locked: lockedMessage(environment?.name) }),
      ...(!sqlRules.on && rules.confirm ? { askName: true } : {}),
    };
  });
  handleOp('sql:kill', 'sqlKill', (sessionId: string, id: unknown, action: unknown, consent: unknown) => killSession(sessionId, id, action, consent));

  // ─── The Model (lot 4, 12A) ──────────────────────────────────────────────────────────────
  handleOp('sql:model', 'sqlModel', (sessionId: string, database: unknown) => sqlOf(sessionId).model(str(database)));
  handleOp('sql:migrationFacts', 'sqlMigrationFacts', (sessionId: string, database: unknown, changes: unknown) => sqlOf(sessionId).migrationFacts(str(database), changes));
  handleOp('sql:migrationHistory', 'sqlMigrationHistory', (sessionId: string, database: unknown) => sqlOf(sessionId).migrationHistory(str(database)));
  handleOp('sql:applyMigration', 'sqlApplyMigration', (sessionId: string, req: unknown) => {
    const r = (req ?? {}) as Record<string, unknown>;
    return sqlOf(sessionId).applyMigration(req, gateFor(sessionId, 'manage', r.consent, str(r.database), { kind: 'migration', database: str(r.database), changes: r.changes as never }));
  });
  // DEV ↔ PROD: another saved connection of the same engine, read (never changed from here).
  handleOp('sql:compare', 'sqlCompare', async (sessionId: string, savedId: unknown, database: unknown) => {
    const service = sqlOf(sessionId);
    const other = connectionsStore.list().find((c) => c.id === savedId);
    if (!other || typeof savedId !== 'string') throw new BrokerError('That connection isn’t saved in Ridestack.', 'notFound');
    if (other.broker !== service.kind) throw new BrokerError(`${other.label} isn’t ${service.kind === 'sqlserver' ? 'SQL Server' : 'PostgreSQL'}: the Model compares databases of one engine.`, 'refused');
    return workspacePool.with(savedId, async (s) => {
      const db = str(database) || s.serverInfo().database;
      const model = await s.model(db);
      const rows: Record<string, number> = {};
      for (const t of model.tables) if (t.rows !== undefined) rows[`${t.schema}.${t.name}`] = t.rows;
      return { model, label: other.label, facts: { rows, nulls: {}, ...s.serverFacts() } };
    });
  });

  handle('sql:op', async (_e, sessionId: string, opId: unknown, method: unknown, args: unknown) => {
    if (typeof opId !== 'string' || !opId || opId.length > 64) throw new BrokerError('Invalid SQL operation id.', 'bug');
    if (typeof method !== 'string' || !opHandlers.has(method)) throw new BrokerError('Unknown SQL operation.', 'bug');
    const fn = opHandlers.get(method)!;
    const list = Array.isArray(args) ? args : [];
    return runInSqlOp(opId, () => Promise.resolve(fn(sessionId, ...list)));
  });
  handle('sql:openSqlFile', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(win, { filters: [{ name: 'SQL Files', extensions: ['sql'] }], properties: ['openFile'] });
    const file = result.filePaths[0];
    if (result.canceled || !file) return null;
    const text = await readFile(file, 'utf8');
    if (text.length > 5 * 1024 * 1024) throw new BrokerError('This file is larger than 5 MB.', 'refused');
    return { name: path.basename(file), text: text.replace(/^\uFEFF/, '') };
  });

  // ─── Workspaces (lot 4, 15A): folders opened beside the databases ────────────────────────
  handle('ws:state', () => workspacesState());
  handle('ws:openFolder', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(win, { title: 'Open a folder as a workspace', properties: ['openDirectory'] });
    const folder = result.filePaths[0];
    if (result.canceled || !folder) return null;
    return openWorkspace(folder);
  });
  handle('ws:open', (_e, folder: unknown) => openWorkspace(str(folder)));
  handle('ws:close', (_e, id: unknown) => closeWorkspace(str(id)));
  handle('ws:pin', (_e, folder: unknown, pinned: unknown) => pinWorkspace(str(folder), pinned === true));
  handle('ws:forget', (_e, folder: unknown) => forgetWorkspace(str(folder)));
  handle('ws:view', (_e, id: unknown) => workspaceView(str(id)));
  handle('ws:readFile', (_e, id: unknown, file: unknown) => readWorkspaceFile(str(id), str(file)));
  handle('ws:saveFile', (_e, id: unknown, file: unknown, text: unknown) => saveWorkspaceFile(str(id), str(file), text));
  handle('ws:createFiles', (_e, save: unknown) => createWorkspaceFiles(save));
  handle('ws:saveConfig', (_e, id: unknown, config: unknown) => saveWorkspaceConfig(str(id), config));
  handle('ws:migrations', (_e, id: unknown) => workspaceMigrations(str(id)));
  handle('ws:moveSecret', (_e, id: unknown, file: unknown, index: unknown, label: unknown) => moveSecret(str(id), str(file), typeof index === 'number' ? index : -1, label));
  handle('ws:setLastFile', (_e, id: unknown, file: unknown) => setLastFile(str(id), str(file)));

  handle('sql:windowsAccounts', () => windowsWorkAccounts());

  if (FEATURE_ENTRA) {
    handle('sql:discoverDatabases', async (_e, secret: unknown) => {
      const checked = checkSecret(secret);
      requireBrokerAvailable(checked.broker);
      if (checked.broker !== 'sqlserver' || checked.auth !== 'entra') throw new BrokerError('Choose Microsoft Entra MFA to list databases here.', 'auth');
      if (ENTRA_TEST) {
        const server = await simulatedSqlServer(checked);
        return (server?.databases ?? []).map((name) => ({ name }));
      }
      return discoverSqlServerDatabases(checked);
    });
  }

  // The connection being added or edited (its empty password is the saved one), never saved here.
  handle('sql:check', async (_e, secret: unknown, savedId: unknown): Promise<SqlCheckReport> => {
    const id = typeof savedId === 'string' ? savedId : undefined;
    const checked = secret == null && id ? await connectionsStore.secretFor(id) : await connectionsStore.secretWithSaved(id, checkSecret(secret));
    requireBrokerAvailable(checked.broker);
    if (checked.broker !== 'sqlserver' && checked.broker !== 'postgres') throw new BrokerError('This isn’t a SQL connection.', 'bug');
    if (FEATURE_ENTRA && ENTRA_TEST && checked.broker === 'sqlserver' && checked.auth === 'entra') {
      const server = await simulatedSqlServer(checked);
      const database = checked.database ?? 'master';
      const found = !!server && (database === 'master' || !!server.databases?.includes(database));
      return { steps: [{ id: 'database', status: found ? 'ok' : 'fail', title: found ? 'Available in the simulation' : 'Unavailable in the simulation', detail: database }] };
    }
    return checkSqlConnection(checked as SqlSecret);
  });
}

/**
 * A cancel or a kill from Activity (lot 5): refused where the environment lets the tab only read;
 * without rules for database changes, the session's id typed where it asks names; with them
 * (17A), the rule of kind "kill" decides (its reason, the id always typed, a second look where it
 * Asks, the write login), and the journal keeps it. Assistants never reach this: no tool kills.
 */
async function killSession(sessionId: string, id: unknown, action: unknown, consentIn: unknown): Promise<SqlKillResult> {
  const session = sessionOf(sessionId);
  const service = session.requireSql();
  const { rules, environment } = connectionsStore.rulesFor(session.savedId);
  if (!allows(rules.allow, 'change')) throw new BrokerError(lockedMessage(environment?.name), 'refused');
  const consent = checkConsent(consentIn);
  const sqlRules = connectionsStore.sqlRulesFor(session.savedId);
  let how: string | undefined;
  let statement = '';
  let result: SqlKillResult;
  try {
    result = await service.kill(id, action, async (preview) => {
      statement = preview.statement;
      if (!sqlRules.on) {
        if (rules.confirm && consent.typedName?.trim() !== preview.name) {
          throw new BrokerError(`Type ${preview.name} to ${preview.action === 'cancel' ? 'cancel its statement' : 'end it'} ${lockedWhere(environment?.name)}.`, 'refused');
        }
        return null;
      }
      const { assessment } = await assessFor(sessionId, { kind: 'kill', id: preview.session.id, action: preview.action }, consentIn, false);
      if (assessment.verdict !== 'go') throw new BrokerError(heldBy(assessment) ?? 'The rules hold this back.', 'refused');
      how = assessment.how;
      return sqlRules.writeLogin ? service.writeDriver() : null;
    });
  } finally {
    if (sqlRules.writeLogin) service.closeWriter();
  }
  if (sqlRules.on) {
    const line = await addToJournal(environmentOf(sessionId), {
      connection: labelOf(sessionId),
      database: '',
      statement,
      kinds: ['kill'],
      rows: null,
      ...(consent.reason ? { reason: consent.reason } : {}),
      how: how ?? 'rule: Yes',
    });
    result.journalId = line.id;
  }
  return result;
}

const ASK_SYSTEM =
  `You change charts in Ridestack, a desktop app. You get a chart spec in Ridestack’s grammar, the columns of its query and a request. Answer with the new spec only, as one JSON object, nothing else. The spec takes: mark (bar, line, area, point, histogram), x (a column), y (count(*), count(col), sum(col), avg(col), min(col), max(col); a point’s y is a bare column; a histogram has none), color (a column), filter (conditions joined by AND: col = 'text', col > 10, col IN ('a', 'b'), col IS NULL, col LIKE 'A%'), stack (true or false), bins (2 to 100), top (1 to 200), title. Use only the columns given; the query stays the same.`;

/** What Ask Claude and Send to Claude Code take from the window: the request, the query, its columns and spec, never rows. */
function askInput(input: unknown) {
  const v = (input ?? {}) as Record<string, unknown>;
  const words = (x: unknown, name: string, max: number): string => {
    if (typeof x !== 'string' || !x.trim()) throw new BrokerError(`${name} is missing.`, 'refused');
    return x.slice(0, max);
  };
  const request = words(v.request, 'The request', 1000).trim();
  const database = words(v.database, 'The database', 256);
  const sql = words(v.sql, 'The query', 100_000);
  const spec = checkSpec(v.spec);
  const columns = (Array.isArray(v.columns) ? v.columns : [])
    .slice(0, 200)
    .map((c) => (c && typeof c === 'object' ? (c as Record<string, unknown>) : {}))
    .map((c) => `${String(c.name ?? '').slice(0, 128)}${typeof c.type === 'string' ? ` ${c.type.slice(0, 40)}` : ''}`);
  return { v, request, database, sql, spec, columns };
}

/**
 * Send to Claude Code (the assistant on standby, 18A): a request built by Ridestack from the
 * click, queued for the assistant; it changes the chart with Ridestack's chart tool, which
 * brings it to this connection's console. The query, its columns and the spec, never rows.
 */
function sendToStandby(sessionId: string, input: unknown): StandbyRequest {
  const session = sessionOf(sessionId);
  const { request, database, sql, spec, columns } = askInput(input);
  const saved = session.savedId ? connectionsStore.list().find((c) => c.id === session.savedId) : undefined;
  if (!saved) throw new BrokerError('Save this connection first: the assistant reaches only saved connections.', 'refused');
  const text = `In Ridestack’s console, change a chart the user is looking at: ${request}

Use Ridestack’s chart tool on connection "${saved.id}" (${saved.label}), database "${database}", with the same query and a new spec in Ridestack’s grammar; the chart then shows in the user’s console. If you have something to say about what it shows, use show_reading. Never change the query’s meaning, and change nothing in the database.

Query:
${sql.trim()}

Columns: ${columns.join(', ')}

Current spec:
${specText(spec)}`;
  return addStandbyRequest({
    kind: 'chart',
    title: `Chart: ${request}`,
    from: `Console · Chart tab · ${saved.label}`,
    connectionId: saved.id,
    connectionLabel: saved.label,
    text,
  });
}

/** « Find the enum with Claude Code » (8A): the column named, never its values (a standby request carries no database content). */
function mappingToStandby(sessionId: string, targetIn: unknown, type: unknown): StandbyRequest {
  const session = sessionOf(sessionId);
  sqlOf(sessionId);
  const target = checkTarget(targetIn);
  const saved = session.savedId ? connectionsStore.list().find((c) => c.id === session.savedId) : undefined;
  if (!saved) throw new BrokerError('Save this connection first: the assistant reaches only saved connections.', 'refused');
  return addStandbyRequest({
    kind: 'mapping',
    title: `Mapping: ${target.table}.${target.column}`,
    from: `Data tab · Labels · ${saved.label}`,
    connectionId: saved.id,
    connectionLabel: saved.label,
    text: standbyMappingText(target, typeof type === 'string' && type.length < 64 ? { type } : undefined, { id: saved.id, label: saved.label }),
  });
}

/** Ask Claude (lot 3): the request and the chart, never its rows, to the assistant that allows sampling; else ready to paste. */
async function askAssistant(sessionId: string, input: unknown): Promise<SqlAskResult> {
  const session = sessionOf(sessionId);
  const { v, request, database, sql, spec, columns } = askInput(input);
  const user = `Request: ${request}

Columns of the query: ${columns.join(', ')}

Current spec:
${specText(spec)}`;
  const sampler = FEATURE_AI ? samplerOf() : null;
  const prefer = sessionOfItem(typeof v.itemId === 'string' ? v.itemId : undefined);
  if (sampler && sampler.available(prefer)) {
    const answer = await sampler.ask({ system: ASK_SYSTEM, user, maxTokens: 800 }, prefer);
    const start = answer.text.indexOf('{');
    const end = answer.text.lastIndexOf('}');
    if (start < 0 || end <= start) throw new BrokerError(`${answer.client} answered without a chart spec. Try asking it another way.`, 'refused');
    let parsed: unknown;
    try {
      parsed = JSON.parse(answer.text.slice(start, end + 1));
    } catch {
      throw new BrokerError(`${answer.client} answered with a spec Ridestack can’t read. Try asking it another way.`, 'refused');
    }
    let next;
    try {
      next = checkSpec(parsed);
    } catch (err) {
      throw new BrokerError(`${answer.client}’s spec doesn’t fit: ${(err as Error).message}`, 'refused');
    }
    const said = answer.text.slice(0, start).trim().slice(0, 300);
    return { mode: 'sampled', spec: next, client: answer.client, ...(said ? { said } : {}) };
  }
  const saved = session.savedId ? connectionsStore.list().find((c) => c.id === session.savedId) : undefined;
  const how = saved
    ? `Use Ridestack’s chart tool: connection "${saved.id}" (${saved.label}), database "${database}", the same query, and a new spec.`
    : 'This connection isn’t saved in Ridestack, so its tools can’t reach it: write the new spec, and I will paste it in the chart’s Spec.';
  const text = `In Ridestack, change this chart: ${request}

${how}

Query:
${sql.trim()}

Columns: ${columns.join(', ')}

Current spec:
${specText(spec)}
`;
  const reason = !FEATURE_AI
    ? 'This build has no AI assistants.'
    : sampler
      ? 'No connected assistant lets Ridestack ask it (MCP sampling): its client doesn’t offer it, or none is connected.'
      : 'AI assistants aren’t on.';
  return { mode: 'copy', text, reason };
}
