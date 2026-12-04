// Changes AI assistants ask for (send, resubmit, purge, save an entity…):
// each one waits for the user's answer in Ridestack, one at a time, 2 minutes
// at most, then runs in main on the assistant's own connection (pool.ts).
// The approval shows facts Ridestack built from the request, never text the
// assistant wrote to persuade. The tool call waits a while for the answer;
// check_change waits again (assistants give up on a call after about 60 s).
import { randomUUID } from 'node:crypto';
import type { McpChangeKind, McpChangeRequest } from '../../shared/types';
import type { WriteAction } from '../../shared/environmentRules';
import type { BrokerProvider, OperationContext } from '../brokers/provider';
import { connectionsStore } from '../services/ConnectionsStore';
import { errorMessage } from '../brokers/engine/util';
import { addActivity } from './activity';
import { AccessRefused, changeableConnection, readableConnection, type McpConnection } from './access';
import { notifyMcp } from './events';
import { loggedArgs } from './callArgs';
import { withProvider } from './pool';
import { withinTime } from './timeLimit';

/** The user has this long to answer. */
const ANSWER_MS = 2 * 60_000;
/** An ended change is kept this long for check_change. */
const KEEP_MS = 10 * 60_000;
/** The window keeps showing an ended change this long (its receipt). */
const SHOW_ENDED_MS = 8_000;
const PROGRESS_EVERY_MS = 500;
/**
 * A change Ridestack makes itself (a local broker emptied, copied again, opened) is given up
 * after this: a stuck one would otherwise refuse every other change until Ridestack restarts.
 */
const DIRECT_MS = 5 * 60_000;
const DIRECT_LATE = `It didn’t end within ${DIRECT_MS / 60_000} minutes: Ridestack stopped waiting for it, so other changes can be asked. It may still end by itself; list_local_brokers says where the local broker stands.`;

/** What runs once the user allows it: the outcome in words, and what the assistant gets. */
export interface ChangeOutcome {
  outcome: string;
  data?: Record<string, unknown>;
}

/** A change as a tool builds it, before it is asked. */
export interface ChangeSpec {
  kind: McpChangeKind;
  action: WriteAction;
  /** The tool, for the activity log. */
  tool: string;
  /** The request in words, for the activity log ("Resubmit 12 messages · orders › dead-letter"). */
  summary: string;
  title: string;
  entity: string;
  facts: McpChangeRequest['facts'];
  items?: string[];
  preview?: McpChangeRequest['preview'];
  warning?: string;
  /** Destructive (purge, delete, move to dead-letter, resubmit): the environment may ask to type the name. */
  destructive?: boolean;
  /** A send: what "allow until Ridestack closes" covers (the connection and this key), and its label. */
  standing?: { key: string; label: string };
  run: (provider: BrokerProvider, op: OperationContext) => Promise<ChangeOutcome>;
  /**
   * Runs in place of `run`, without a provider: a change made on Ridestack's side, not through
   * the broker (emptying a local broker, whose emulator restarts meanwhile).
   */
  direct?: (op: OperationContext) => Promise<ChangeOutcome>;
}

interface Change {
  request: McpChangeRequest;
  spec: ChangeSpec;
  /** What the assistant asked with (the activity's "Asked with"). */
  args?: string;
  /** The assistant session that asked: only it can check on the change. */
  session: string;
  connection: McpConnection;
  approval?: 'you' | 'standing';
  result?: ChangeOutcome;
  abort: AbortController;
  /** Resolves once the change ends (done, failed, denied, expired, cancelled). */
  ended: Promise<void>;
  end: () => void;
  timer: NodeJS.Timeout | null;
  endedAt?: number;
}

const changes = new Map<string, Change>();
/** The change waiting for the user or running: one at a time. */
let current: Change | null = null;
/** The last one ended, shown a few seconds by the window. */
let shownEnded: Change | null = null;
let shownTimer: NodeJS.Timeout | null = null;
/** "Allow sends to … until Ridestack closes": connection id + standing key. */
const standing = new Set<string>();

function prune(): void {
  const since = Date.now() - KEEP_MS;
  for (const [id, c] of changes) if (c.endedAt !== undefined && c.endedAt < since) changes.delete(id);
}

/** The change the window shows: waiting, running, or ended a moment ago. */
export function shownChange(): McpChangeRequest | undefined {
  return (current ?? shownEnded)?.request;
}

const FINAL: McpChangeRequest['state'][] = ['done', 'failed', 'denied', 'expired', 'cancelled'];

function finish(c: Change, state: McpChangeRequest['state'], outcome: string): void {
  if (FINAL.includes(c.request.state)) return;
  if (c.timer) clearTimeout(c.timer);
  c.timer = null;
  c.request = { ...c.request, state, outcome };
  c.endedAt = Date.now();
  if (current === c) current = null;
  // The user's own answers (denied) need no receipt; the others show a moment.
  if (state !== 'cancelled') {
    shownEnded = c;
    if (shownTimer) clearTimeout(shownTimer);
    shownTimer = setTimeout(() => {
      if (shownEnded === c) shownEnded = null;
      notifyMcp();
    }, SHOW_ENDED_MS);
  }
  const environment = c.connection.environment?.name;
  addActivity({
    at: c.request.askedAt,
    client: c.request.client,
    tool: c.spec.tool,
    summary: c.spec.summary,
    connection: { id: c.connection.id, label: c.connection.label, environment },
    result: state === 'done' ? 'done' : state === 'denied' ? 'denied' : state === 'expired' ? 'expired' : state === 'cancelled' ? 'withdrawn' : 'error',
    detail: outcome,
    durationMs: Date.now() - c.request.askedAt,
    approval: c.approval,
    change: true,
    args: c.args,
  });
  c.end();
  notifyMcp();
}

async function execute(c: Change): Promise<void> {
  c.request = { ...c.request, state: 'running', progress: 0 };
  notifyMcp();
  let last = 0;
  const op: OperationContext = {
    signal: c.abort.signal,
    onProgress: (p) => {
      c.request = { ...c.request, progress: p.deleted };
      if (Date.now() - last >= PROGRESS_EVERY_MS) {
        last = Date.now();
        notifyMcp();
      }
    },
  };
  try {
    const direct = c.spec.direct;
    const result = direct ? await withinTime(direct(op), DIRECT_MS, c.abort, DIRECT_LATE) : await withProvider(c.connection.id, (p) => c.spec.run(p, op));
    c.result = result;
    finish(c, 'done', result.outcome);
  } catch (err) {
    const reason: unknown = c.abort.signal.reason;
    finish(
      c,
      'failed',
      c.abort.signal.aborted ? (reason instanceof Error ? reason.message : 'Stopped: AI access was stopped.') : errorMessage(err),
    );
  }
}

/**
 * Asks the user for a change, or runs it at once where "until Ridestack
 * closes" allows it. Refuses while another change waits or runs.
 */
export function askChange(spec: ChangeSpec, connection: McpConnection, client: string, session: string): Change {
  prune();
  if (current) {
    throw new AccessRefused(
      current.request.state === 'running'
        ? 'Another change is running in Ridestack: try again once it ends.'
        : 'Another change is waiting for the user’s answer in Ridestack: one at a time. Try again once it is answered.',
    );
  }
  const now = Date.now();
  const { rules } = connectionsStore.rulesFor(connection.id);
  let end: () => void = () => undefined;
  const ended = new Promise<void>((resolve) => {
    end = resolve;
  });
  const request: McpChangeRequest = {
    id: randomUUID(),
    client,
    kind: spec.kind,
    title: spec.title,
    connection: { id: connection.id, label: connection.label, environment: connection.environment?.name, endpoint: connection.endpoint },
    entity: spec.entity,
    facts: spec.facts,
    items: spec.items,
    preview: spec.preview,
    warning: spec.warning,
    confirmName: spec.destructive && rules.confirm ? spec.entity : undefined,
    standing: spec.standing ? { label: spec.standing.label } : undefined,
    askedAt: now,
    expiresAt: now + ANSWER_MS,
    state: 'waiting',
  };
  const c: Change = { request, spec, session, connection, args: loggedArgs(), abort: new AbortController(), ended, end, timer: null };
  changes.set(request.id, c);
  current = c;
  const standingKey = spec.standing ? `${connection.id}\u0000${spec.standing.key}` : undefined;
  if (standingKey && standing.has(standingKey)) {
    c.approval = 'standing';
    void execute(c);
    return c;
  }
  c.timer = setTimeout(() => finish(c, 'expired', 'Nobody answered in Ridestack within 2 minutes: nothing was changed.'), ANSWER_MS);
  notifyMcp();
  return c;
}

/** The user's answer, from the window. */
export function answerChange(id: string, answer: { allow: boolean; typedName?: string; standing?: boolean }): void {
  const c = changes.get(id);
  if (!c || c.request.state !== 'waiting') throw new Error('This change is no longer waiting for an answer.');
  if (!answer.allow) {
    finish(c, 'denied', 'The user denied this change in Ridestack: nothing was changed.');
    return;
  }
  if (c.request.confirmName !== undefined && answer.typedName !== c.request.confirmName) {
    throw new Error(`Type ${c.request.confirmName} to confirm.`);
  }
  // The rules may have changed since it was asked (access, environment).
  try {
    // A change Ridestack makes itself (emptying a local broker) needs the connection readable,
    // not "change": its tools run on local brokers an assistant may read.
    c.connection = c.spec.direct ? readableConnection(c.connection.id) : changeableConnection(c.connection.id, c.spec.action);
  } catch (err) {
    finish(c, 'failed', (err as Error).message);
    return;
  }
  if (c.timer) clearTimeout(c.timer);
  c.timer = null;
  c.approval = 'you';
  if (answer.standing && c.spec.standing) standing.add(`${c.connection.id}\u0000${c.spec.standing.key}`);
  void execute(c);
}

/** The assistant cancelled its call while the change waited: it is withdrawn. */
function withdraw(c: Change): void {
  if (c.request.state === 'waiting') finish(c, 'cancelled', 'Withdrawn by the assistant.');
}

/** AI access stopped, or paused: waiting changes are withdrawn, running ones stopped, standing permissions forgotten. */
export function cancelChanges(why: string): void {
  standing.clear();
  if (!current) return;
  const c = current;
  if (c.request.state === 'waiting') finish(c, 'cancelled', why);
  else c.abort.abort(new Error(why));
}

/** Forgets the standing permissions (access changed in Settings). */
export function forgetStanding(): void {
  standing.clear();
}

/** What the assistant gets about a change: its end, or that it still waits or runs. */
export interface ChangeAnswer {
  isError?: boolean;
  data: Record<string, unknown>;
}

function answerOf(c: Change): ChangeAnswer {
  const r = c.request;
  switch (r.state) {
    case 'done':
      return {
        data: {
          status: 'done',
          outcome: r.outcome,
          ...(c.approval === 'standing' ? { approval: 'allowed until Ridestack closes' } : { approval: 'approved by the user' }),
          ...(c.result?.data ?? {}),
        },
      };
    case 'waiting':
    case 'running':
      return {
        data: {
          status: r.state,
          changeId: r.id,
          ...(r.state === 'running' && r.progress ? { progress: r.progress } : {}),
          ...(r.state === 'waiting' ? { answerBy: new Date(r.expiresAt).toISOString() } : {}),
          note:
            r.state === 'waiting'
              ? 'The user is asked in Ridestack. Call check_change with changeId to wait for the answer; do not ask again meanwhile.'
              : 'The user allowed it; it is running. Call check_change with changeId to get the outcome.',
        },
      };
    default:
      return { isError: true, data: { status: r.state, error: r.outcome } };
  }
}

/** Waits for the change to end, until `deadline`; the assistant cancelling withdraws a change still waiting. */
export async function waitForChange(c: Change, signal: AbortSignal, deadline: number): Promise<ChangeAnswer> {
  const left = deadline - Date.now();
  if (left > 0 && !FINAL.includes(c.request.state)) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, left);
      const onAbort = (): void => {
        withdraw(c);
        done();
      };
      function done(): void {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        resolve();
      }
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
      void c.ended.then(done);
    });
  }
  return answerOf(c);
}

/** A change this assistant session asked for (check_change). */
export function changeOf(id: string, session: string): Change {
  prune();
  const c = changes.get(id);
  if (!c || c.session !== session) throw new Error(`No change "${id}" asked in this session.`);
  return c;
}
