// Where an operation goes through the rules (design canvas « Ridestack — Module GraphQL », decisions
// 10A, 11A and 19A, lot ②). The kind is exact (graphql-js), the root fields named, the objects
// counted on the last schema read; the environment's rules (allow, confirm) and GraphQL's own
// (shared/gqlRules.ts) decide, from facts main holds: the reason and the name typed come from the
// window, the rehearsal on a DEV twin is one main ran and noted itself. A change is journaled with
// what the API answered and comes back with its receipt; every run goes into the history. The same
// operation goes to a twin (Run on ▾) under the twin's own rules, through a service of its own.
import type { GraphqlJournalEntry, GraphqlLivePlan, GraphqlLiveRequest, GraphqlLiveUpdate, GraphqlPart, GraphqlReceipt, GraphqlRunRequest, GraphqlRunResult, GraphqlTabRules, GraphqlTwin } from '../../shared/types';
import { allows, lockedMessage } from '../../shared/environmentRules';
import { assessGql, gqlHeldBy } from '../../shared/gqlRules';
import { costOf } from '../../shared/gqlCost';
import { normalizedOperation, operationKindOf, parseDocument, rootFieldsOf } from '../../shared/gqlDocument';
import { environmentWordOf, fillValues, suggestTwins } from '../../shared/gqlTwins';
import { punchesOf } from '../../shared/gqlTour';
import { DEV_ENVIRONMENT_ID, PROD_ENVIRONMENT_ID } from '../../shared/types';
import { BrokerError } from '../brokers/engine/errors';
import { connectionsStore } from '../services/ConnectionsStore';
import { addToJournal, libraryOf, punchCoverage, remember, settingsOf, twinsOf } from './library';
import { GraphqlService } from './GraphqlService';
import { registryManifestLoader } from './registry';

/** A rehearsal counts this long. */
const REHEARSAL_MS = 60 * 60_000;
/** A twin's service closes after this unused. */
const IDLE_MS = 5 * 60_000;

/** Who runs: a tab's saved connection (or none: used once), its label. */
export interface RunContext {
  savedId?: string;
  label: string;
}

/** The key of a connection's library and journal: its id, or its address for one used once. */
export function libraryKey(ctx: RunContext, api: GraphqlService): string {
  return ctx.savedId ?? `once:${api.url}`;
}

/** Rehearsals main ran: by the PROD connection they rehearse and the operation, normalized. */
const rehearsals = new Map<string, { connection: string; at: number }>();
const rehearsalKey = (target: string, normalized: string): string => `${target}\n${normalized}`;

function rehearsalOf(target: string | undefined, normalized: string | null): { connection: string; at: number } | null {
  if (!target || !normalized) return null;
  const r = rehearsals.get(rehearsalKey(target, normalized));
  if (!r) return null;
  if (Date.now() - r.at > REHEARSAL_MS) {
    rehearsals.delete(rehearsalKey(target, normalized));
    return null;
  }
  return r;
}

function environmentOf(savedId: string | undefined): GraphqlTabRules['environment'] {
  const env = connectionsStore.rulesFor(savedId).environment;
  return env ? { id: env.id, name: env.name, ...(env.color ? { color: env.color } : {}) } : undefined;
}

/** A twin to rehearse on: DEV, or a test-looking environment or label, never PROD. */
function isDevLike(t: GraphqlTwin): boolean {
  if (t.environment?.id === PROD_ENVIRONMENT_ID) return false;
  if (t.environment?.id === DEV_ENVIRONMENT_ID) return true;
  const word = environmentWordOf(`${t.environment?.name ?? ''} ${t.label}`);
  return !!word && ['dev', 'develop', 'development', 'test', 'tst', 'qa', 'local', 'sandbox', 'int', 'integration'].includes(word);
}

/** A connection's twins: declared (19A), then those whose names look alike, suggested. */
export async function twinsFor(savedId: string | undefined, url: string): Promise<GraphqlTwin[]> {
  if (!savedId) return [];
  const all = connectionsStore.list().filter((c) => c.broker === 'graphql' && !c.unreadable);
  const self = all.find((c) => c.id === savedId);
  if (!self) return [];
  const declared = new Set(await twinsOf(savedId));
  const twin = (id: string, suggested: boolean): GraphqlTwin[] => {
    const c = all.find((x) => x.id === id);
    if (!c) return [];
    const environment = environmentOf(c.id);
    const { rules: env } = connectionsStore.rulesFor(c.id);
    return [
      {
        savedId: c.id,
        label: c.label,
        ...(c.endpoint ? { endpoint: c.endpoint } : {}),
        ...(environment ? { environment } : {}),
        ...(suggested ? { suggested: true } : {}),
        rules: connectionsStore.gqlRulesFor(c.id),
        allow: env.allow,
        confirm: env.confirm,
        variablesFor: [],
      },
    ];
  };
  const out = [...declared].flatMap((id) => twin(id, false));
  if (!declared.size) {
    const like = suggestTwins({ id: self.id, label: self.label, url }, all.map((c) => ({ id: c.id, label: c.label, ...(c.endpoint ? { endpoint: c.endpoint } : {}) })));
    out.push(...like.flatMap((c) => twin(c.id, true)));
  }
  for (const t of out) t.variablesFor = Object.keys((await libraryOf(t.savedId)).variablesByOperation);
  return out;
}

export async function tabRules(ctx: RunContext, api: GraphqlService): Promise<GraphqlTabRules> {
  const { rules: env } = connectionsStore.rulesFor(ctx.savedId);
  const environment = environmentOf(ctx.savedId);
  return {
    rules: connectionsStore.gqlRulesFor(ctx.savedId),
    allow: env.allow,
    confirm: env.confirm,
    ...(environment ? { environment } : {}),
    ...(ctx.savedId ? { savedId: ctx.savedId } : {}),
    label: ctx.label,
    twins: await twinsFor(ctx.savedId, api.url),
  };
}

/** A short line of what the answer said: the first values of the payload, else its first error. */
export function outcomeOf(text: string, status: number): { outcome: string; verdict: 'complete' | 'partial' | 'failed' } {
  type Body = { data?: unknown; errors?: { message?: unknown }[] };
  let body: Body | null;
  try {
    body = JSON.parse(text) as Body | null;
  } catch {
    body = null;
  }
  const errors = body && Array.isArray(body.errors) ? body.errors : [];
  const data = body?.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : null;
  const verdict = status >= 400 || !data || Object.values(data).every((v) => v === null) ? 'failed' : errors.length ? 'partial' : 'complete';
  const leaves: string[] = [];
  const walk = (v: unknown, path: string): void => {
    if (leaves.length >= 4) return;
    if (v === null || typeof v !== 'object') {
      leaves.push(`${path}: ${JSON.stringify(v)}`);
      return;
    }
    if (Array.isArray(v)) {
      leaves.push(`${path}: ${v.length} item${v.length === 1 ? '' : 's'}`);
      return;
    }
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, path ? `${path}.${k}` : k);
  };
  if (data) walk(data, '');
  const first = errors[0]?.message;
  const said = [leaves.join(' · '), typeof first === 'string' ? `error: ${first}` : ''].filter(Boolean).join(' · ');
  return { outcome: said.slice(0, 600) || `HTTP ${status}`, verdict };
}

/**
 * Runs an operation under the tab's rules: refused before anything goes when the rules hold it
 * back; a change journaled with its receipt; the run in the history. `rehearsalFor` (a PROD
 * connection's id) makes this run its rehearsal: noted only once the answer came back with data.
 */
export async function runUnderRules(
  api: GraphqlService,
  ctx: RunContext,
  req: GraphqlRunRequest,
  hooks: { onPart?: (part: GraphqlPart) => void; /** An assistant's run (17A): queries only, never one the rules count as a change. */ readsOnly?: boolean } = {},
): Promise<GraphqlRunResult> {
  if (!req || typeof req.query !== 'string' || typeof req.runId !== 'string') throw new BrokerError('No operation given.', 'bug');
  const kind = operationKindOf(req.query, req.operationName || undefined);
  if ('error' in kind) throw new BrokerError(kind.error, 'refused');
  const key = libraryKey(ctx, api);
  const { rules: env, environment } = connectionsStore.rulesFor(ctx.savedId);
  const rules = connectionsStore.gqlRulesFor(ctx.savedId);
  // {{vName}}: this connection's values, never a secret.
  const library = await libraryOf(key);
  let variables = req.variables ?? '';
  if (variables.trim()) {
    const filled = fillValues(variables, library.values);
    if ('error' in filled) throw new BrokerError(filled.error, 'refused');
    variables = filled.text;
  }
  const parsed = parseDocument(req.query);
  const rootFields = parsed.ok ? rootFieldsOf(parsed.doc, req.operationName || undefined) : [];
  const schema = api.schemaForCost();
  const cost = schema && parsed.ok ? costOf(schema, parsed.doc, req.operationName || undefined, variables) : null;
  const normalized = normalizedOperation(req.query, req.operationName || undefined);
  const twins = await twinsFor(ctx.savedId, api.url);
  const dev = twins.find((t) => !t.suggested && isDevLike(t)) ?? twins.find(isDevLike);
  const rehearsal = typeof req.rehearsalFor === 'string' && req.rehearsalFor ? req.rehearsalFor : undefined;
  if (rehearsal) {
    if (environment?.id === PROD_ENVIRONMENT_ID) throw new BrokerError('A rehearsal runs on DEV, never on PROD.', 'refused');
    if (kind.kind !== 'mutation') throw new BrokerError('Only a mutation is rehearsed.', 'refused');
  }
  const assessment = assessGql(
    rules,
    { kind: kind.kind, rootFields, nodes: cost ? cost.nodes : null, unbounded: cost?.unbounded.length ?? 0, ...(ctx.savedId ? { connection: ctx.savedId } : {}), ...(kind.name ? { operationName: kind.name } : {}) },
    {
      ...(req.reason ? { reason: req.reason } : {}),
      ...(req.confirmName ? { typed: req.confirmName } : {}),
      rehearsed: rehearsalOf(ctx.savedId, normalized),
      devTwin: dev?.label ?? null,
      confirm: env.confirm,
      rehearsal: !!rehearsal,
    },
  );
  const changes = assessment.change;
  if (hooks.readsOnly && (kind.kind !== 'query' || changes)) {
    throw new BrokerError(
      kind.kind === 'query'
        ? 'This connection’s rules count this query as a change (it writes): assistants run reads only. Use propose_operation; the user runs it.'
        : `A ${kind.kind} is refused before anything is sent: assistants run queries only. Use propose_operation; the user runs it.`,
      'refused',
    );
  }
  if (changes && !allows(env.allow, 'change')) {
    throw new BrokerError(`Mutations are ${lockedMessage(environment?.name).replace(/^Locked/, 'locked')} Queries still run.`, 'refused');
  }
  if (assessment.verdict !== 'go') throw new BrokerError(gqlHeldBy(assessment) ?? 'The rules hold this operation back.', 'refused');

  const t0 = Date.now();
  let result: GraphqlRunResult;
  try {
    result = await api.run({ ...req, variables }, () => undefined, { settings: await settingsOf(key), ...(hooks.onPart ? { onPart: hooks.onPart } : {}) });
  } catch (err) {
    void remember(key, { kind: kind.kind, ...(kind.name ? { operationName: kind.name } : {}), query: req.query, ...(req.variables ? { variables: req.variables } : {}), error: (err as Error).message, ms: Date.now() - t0 }, undefined).catch(() => undefined);
    if (changes) {
      await addToJournal(key, journalLine(ctx, environment?.name, kind, rootFields, assessment.fields, req, assessment.how, { error: (err as Error).message, rehearsal: !!rehearsal, rehearsed: rehearsalOf(ctx.savedId, normalized) })).catch(() => undefined);
    }
    throw err;
  }
  const { outcome, verdict } = outcomeOf(result.text, result.status);
  void remember(key, { kind: kind.kind, ...(kind.name ? { operationName: kind.name } : {}), query: req.query, ...(req.variables ? { variables: req.variables } : {}), status: result.status, verdict, ms: result.timing.totalMs }, result.text).catch(() => undefined);
  if (rehearsal && normalized && verdict !== 'failed') rehearsals.set(rehearsalKey(rehearsal, normalized), { connection: ctx.label, at: Date.now() });
  // The coverage ticket (4A): what came back punches it; a mutation never on PROD.
  if (verdict !== 'failed' && schema && parsed.ok && (kind.kind !== 'mutation' || environment?.id !== PROD_ENVIRONMENT_ID)) {
    const p = punchesOf(schema, parsed.doc, req.operationName || undefined);
    if (p) void punchCoverage(key, p).catch(() => undefined);
  }
  if (!changes) return result;
  const rehearsed = rehearsalOf(ctx.savedId, normalized);
  const line = await addToJournal(
    key,
    journalLine(ctx, environment?.name, kind, rootFields, assessment.fields, req, assessment.how, { status: result.status, verdict, outcome, rehearsal: !!rehearsal, rehearsed }),
  );
  const receipt: GraphqlReceipt = {
    stamp: verdict === 'failed' ? 'failed' : rehearsal ? 'rehearsed' : 'done',
    connection: ctx.label,
    ...(environment?.name ? { environment: environment.name } : {}),
    how: assessment.how,
    ...(req.reason?.trim() ? { reason: req.reason.trim() } : {}),
    journal: { id: line.id, number: line.number },
    ...(rehearsed ? { rehearsed } : {}),
  };
  return { ...result, receipt };
}

function journalLine(
  ctx: RunContext,
  environment: string | undefined,
  kind: { kind: 'query' | 'mutation' | 'subscription'; name?: string },
  rootFields: string[],
  fields: string[],
  req: GraphqlRunRequest,
  how: string,
  extra: { status?: number; verdict?: GraphqlJournalEntry['verdict']; outcome?: string; error?: string; rehearsal: boolean; rehearsed: { connection: string; at: number } | null },
): Omit<GraphqlJournalEntry, 'id' | 'at' | 'number'> {
  return {
    connection: ctx.label,
    ...(ctx.savedId ? { savedId: ctx.savedId } : {}),
    ...(environment ? { environment } : {}),
    ...(kind.name ? { operationName: kind.name } : {}),
    fields: fields.length ? fields : rootFields,
    kind: kind.kind === 'mutation' ? 'mutation' : 'query',
    query: req.query,
    ...(req.variables?.trim() ? { variables: req.variables } : {}),
    ...(req.reason?.trim() ? { reason: req.reason.trim() } : {}),
    how,
    ...(extra.status !== undefined ? { status: extra.status } : {}),
    ...(extra.verdict ? { verdict: extra.verdict } : {}),
    outcome: extra.error ? `not sent or no answer: ${extra.error}` : (extra.outcome ?? ''),
    ...(extra.error ? { error: extra.error } : {}),
    ...(extra.rehearsal ? { rehearsal: true } : {}),
    ...(extra.rehearsed ? { rehearsed: extra.rehearsed } : {}),
  };
}

// ─── The twins' services (19A) ──────────────────────────────────────────────────────────────

interface PoolEntry {
  ready: Promise<GraphqlService>;
  users: number;
  timer: NodeJS.Timeout | null;
}

const pool = new Map<string, PoolEntry>();

function closeEntry(id: string, entry: PoolEntry): void {
  if (pool.get(id) !== entry) return;
  pool.delete(id);
  if (entry.timer) clearTimeout(entry.timer);
  void entry.ready.then((s) => s.dispose()).catch(() => undefined);
}

/** `work` on a saved GraphQL connection's own service (its token, its schema), opened if it isn't. */
export async function withTwin<T>(savedId: string, work: (api: GraphqlService) => Promise<T>): Promise<T> {
  let entry = pool.get(savedId);
  if (!entry) {
    const ready = (async () => {
      const secret = await connectionsStore.secretFor(savedId);
      if (secret.broker !== 'graphql') throw new BrokerError('This connection isn’t a GraphQL API.', 'refused');
      const api = new GraphqlService(secret);
      api.setRegistryLoader(registryManifestLoader(savedId));
      try {
        await api.connect();
        // Its schema, for its own cost ceiling; an API that hides it still runs.
        await api.schema().catch(() => undefined);
      } catch (err) {
        await api.dispose().catch(() => undefined);
        throw err;
      }
      return api;
    })();
    entry = { ready, users: 0, timer: null };
    pool.set(savedId, entry);
    const created = entry;
    ready.catch(() => closeEntry(savedId, created));
  }
  const current = entry;
  current.users += 1;
  if (current.timer) {
    clearTimeout(current.timer);
    current.timer = null;
  }
  try {
    return await work(await current.ready);
  } finally {
    current.users -= 1;
    if (current.users === 0 && pool.get(savedId) === current) current.timer = setTimeout(() => closeEntry(savedId, current), IDLE_MS);
  }
}

/** A saved connection changed or went: its twin service is opened again next time. */
export function dropTwin(savedId: string): void {
  const e = pool.get(savedId);
  if (e) closeEntry(savedId, e);
}

/**
 * A subscription under the rules (12A): its kind read by graphql-js, the environment's rules
 * (assessGql takes kind subscription: never a change, no cost ceiling), {{vName}} filled. It listens
 * on its own connection; when it ends, the history has it with the events it received.
 */
export async function liveUnderRules(api: GraphqlService, ctx: RunContext, req: GraphqlLiveRequest, push: (u: GraphqlLiveUpdate) => void): Promise<GraphqlLivePlan> {
  if (!req || typeof req.query !== 'string' || typeof req.liveId !== 'string') throw new BrokerError('No subscription given.', 'bug');
  const kind = operationKindOf(req.query, req.operationName || undefined);
  if ('error' in kind) throw new BrokerError(kind.error, 'refused');
  if (kind.kind !== 'subscription') throw new BrokerError('Live listens to subscriptions: run a query or a mutation at the counter.', 'refused');
  const key = libraryKey(ctx, api);
  const library = await libraryOf(key);
  let variables = req.variables ?? '';
  if (variables.trim()) {
    const filled = fillValues(variables, library.values);
    if ('error' in filled) throw new BrokerError(filled.error, 'refused');
    variables = filled.text;
  }
  const parsed = parseDocument(req.query);
  const rootFields = parsed.ok ? rootFieldsOf(parsed.doc, req.operationName || undefined) : [];
  const assessment = assessGql(
    connectionsStore.gqlRulesFor(ctx.savedId),
    { kind: 'subscription', rootFields, nodes: null, unbounded: 0, ...(ctx.savedId ? { connection: ctx.savedId } : {}), ...(kind.name ? { operationName: kind.name } : {}) },
    { rehearsed: null, devTwin: null, confirm: connectionsStore.rulesFor(ctx.savedId).rules.confirm, rehearsal: false },
  );
  if (assessment.verdict !== 'go') throw new BrokerError(gqlHeldBy(assessment) ?? 'The rules hold this subscription back.', 'refused');
  const settings = await settingsOf(key);
  const plan = await api.livePlan(settings);
  const t0 = Date.now();
  // Listened to at least once: the subscription is punched.
  const schema = api.schemaForCost();
  const punched = schema && parsed.ok ? punchesOf(schema, parsed.doc, req.operationName || undefined) : null;
  if (punched) void punchCoverage(key, punched).catch(() => undefined);
  api.liveStart({ ...req, variables }, settings, push, (events) => {
    void remember(key, { kind: 'subscription', ...(kind.name ? { operationName: kind.name } : {}), query: req.query, ...(req.variables ? { variables: req.variables } : {}), ms: Date.now() - t0, events }, undefined).catch(() => undefined);
  });
  return plan;
}
