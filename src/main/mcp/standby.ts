// The assistant on standby (decisions 15A–18A): Ridestack's one queue of requests, what reaches
// the assistant, and Claude Code's permission prompts relayed to the window.
//
// A request is added only from a click in the window (ipc/sql.ts: Send to Claude Code); its
// text is Ridestack's. The next one is pushed to a Claude Code session through its channel
// (notifications/claude/channel, the session started with the development channels flag), or
// handed to a wait_for_request that waits (clients without push). The assistant takes it with
// start_request, follows it with report_progress and ends it with finish_request
// (standbyTools.ts). Cancel stops it at the assistant's next call (any tool, through
// standbyCallCheck in tools.ts' run()); Stop standby, Pause and Stop all AI access refuse its
// tools. Its changes still wait for the user's approval in Ridestack (changes.ts).
//
// server.ts links the sessions (setStandbyLink): this module never imports the server.
import { CANCELLED_BY_USER, IDLE_END_MS, PERMISSION_ID, PUSH_TAKEN_MS, STOPPED, StandbyQueue, attemptLabel, isEnded, oneLine, standbyState, type NewRequest, type QueueAnswer } from '../../shared/standby';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { StandbyClient, StandbyPermission, StandbyRequest, StandbyStatus } from '../../shared/types';
import { addActivity } from './activity';
import { mcpDataDir } from './endpoint';
import { notifyMcp } from './events';
import { setStandbyOptions as saveOptions, setStandbyStoppedSetting, standbyOptions, standbyStoppedSetting } from './settings';

/** What a client without push is asked at start: wait_for_request in a loop. */
const WAIT_PROMPT = '"Start Ridestack’s standby: call wait_for_request, do exactly what it returns, then wait again."';

/** Antigravity CLI's settings for the standby's session only (agy --settings): Ridestack's tools allowed. */
export const AGY_STANDBY_SETTINGS = { permissions: { allow: ['mcp(ridestack/*)'] } };
const AGY_SETTINGS_FILE = 'agy-standby.json';

let agyWritten = false;
/** The file agy --settings reads, written once per run in Ridestack's MCP folder. */
function agySettingsFile(): string {
  const file = path.join(mcpDataDir(), AGY_SETTINGS_FILE);
  if (!agyWritten) {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(AGY_STANDBY_SETTINGS, null, 2)}\n`, 'utf8');
      agyWritten = true;
    } catch {
      // Tried again next time; agy then asks before Ridestack's tools.
    }
  }
  return file;
}

/**
 * The one command per client (17A). Claude Code's needs Ridestack added to it as "ridestack"
 * (push, channels); the others ask for wait_for_request in a loop, Ridestack being in their MCP
 * configuration (Settings › Connect an assistant).
 */
export function standbyCommands(): Record<StandbyClient, string> {
  return {
    claudeCode: 'claude --allowedTools "mcp__ridestack" --dangerously-load-development-channels server:ridestack',
    codex: `codex ${WAIT_PROMPT}`,
    // The Cursor CLI: --approve-mcps loads the servers of mcp.json without asking.
    cursor: `agent --approve-mcps ${WAIT_PROMPT}`,
    // OpenCode V2: mini is its interactive interface that takes a first prompt.
    opencode: `opencode mini --prompt ${WAIT_PROMPT}`,
    // -i: a first prompt, then the session goes on (-p would answer once and exit).
    antigravityCli: `agy --settings "${agySettingsFile()}" -i ${WAIT_PROMPT}`,
  };
}

/** A connected assistant, as server.ts sees it. */
export interface StandbySession {
  id: string;
  name: string;
  connectedAt: number;
}

export interface StandbyLink {
  sessions(): StandbySession[];
  /** Sends a channel message to that session (Claude Code ignores it unless started with channels). */
  push(session: string, content: string, meta: Record<string, string>): Promise<void>;
  /** Answers a relayed permission prompt. */
  answer(session: string, requestId: string, behavior: 'allow' | 'deny'): Promise<void>;
}

let made: StandbyQueue | null = null;

/** The queue, made at first use (a build without the standby never makes it): stopped if the user left it so. */
function q(): StandbyQueue {
  if (!made) {
    made = new StandbyQueue();
    if (standbyStoppedSetting()) made.stop();
  }
  return made;
}

let link: StandbyLink | null = null;
/** wait_for_request calls waiting, by session. */
const waiters = new Map<string, (r: StandbyRequest | 'stop' | null) => void>();
/** Sessions that took part in the standby (waited, took a request): Stop standby refuses their tools. */
const standbySessions = new Set<string>();
/** Each session's last wait_for_request, and when it last got a request (idle end). */
const lastWait = new Map<string, number>();
const lastGiven = new Map<string, number>();
let permissions: StandbyPermission[] = [];
let notTakenTimer: NodeJS.Timeout | null = null;

export function setStandbyLink(l: StandbyLink | null): void {
  link = l;
}

/** Claude Code is the client that can take a push (channels). */
const isClaudeCode = (s: StandbySession): boolean => s.name === 'Claude Code';

/** Sessions that would take a request now: Claude Code ones, and the ones waiting (or that waited in the last minute). */
function standbyAssistants(): StandbySession[] {
  const now = Date.now();
  return (link?.sessions() ?? []).filter((s) => isClaudeCode(s) || waiters.has(s.id) || now - (lastWait.get(s.id) ?? 0) < 60_000);
}

export function standbyStatus(): StandbyStatus {
  const assistants = standbyAssistants();
  const current = q().current();
  const client = current?.client ?? assistants.sort((a, b) => b.connectedAt - a.connectedAt)[0]?.name;
  return {
    state: standbyState(q(), { assistants: assistants.length, permissions: permissions.length }),
    ...(client ? { client } : {}),
    queue: q().list(),
    permissions: permissions.map((p) => ({ ...p })),
    options: standbyOptions(),
    commands: standbyCommands(),
  };
}

function changed(): void {
  notifyMcp();
}

/** The message pushed to Claude Code: short, the request itself comes with start_request. */
function channelText(r: StandbyRequest): string {
  const again = attemptLabel(r);
  return `Ridestack sends request ${r.id}: ${r.title} (${r.from})${again ? `, ${again}` : ''}. Call start_request with request_id "${r.id}" to take it, then do what it asks with Ridestack’s tools.`;
}

/** The next request goes to an assistant: a waiting wait_for_request first, else a Claude Code session. */
function dispatch(): void {
  const next = q().nextToTake();
  if (!next || next.pushedTo) return;
  const [waiting] = waiters.keys();
  if (waiting !== undefined) {
    const resolve = waiters.get(waiting);
    waiters.delete(waiting);
    q().markPushed(next.id, waiting);
    resolve?.(next);
    return;
  }
  if (!link) return;
  const target = (link.sessions() ?? []).filter(isClaudeCode).sort((a, b) => b.connectedAt - a.connectedAt)[0];
  if (!target) return;
  q().markPushed(next.id, target.id);
  void link.push(target.id, channelText(next), { request_id: next.id, kind: next.kind }).catch(() => {
    const r = q().get(next.id);
    if (r?.pushedTo === target.id) q().sessionClosed(target.id);
  });
  // The window learns when a push isn't taken (channels off, state 17).
  if (notTakenTimer) clearTimeout(notTakenTimer);
  notTakenTimer = setTimeout(() => {
    notTakenTimer = null;
    changed();
  }, PUSH_TAKEN_MS + 100);
}

// --- From the window ---

/** A request from a click in Ridestack. */
export function addStandbyRequest(input: NewRequest): StandbyRequest {
  const a = q().add(input);
  if (!a.ok) throw new Error(a.error);
  addActivity({ client: 'You', byUser: true, tool: 'send_request', summary: `Sent ${a.request.id}: ${a.request.title}`, result: 'done', ...(input.connectionId && input.connectionLabel ? { connection: { id: input.connectionId, label: input.connectionLabel } } : {}) });
  dispatch();
  changed();
  return { ...a.request };
}

export function cancelStandbyRequest(id: string): void {
  if (q().cancel(id)) {
    // An assistant waiting on a permission for it gets nothing more from Ridestack.
    dispatch();
    changed();
  }
}

export function sendStandbyRequestAgain(id: string): void {
  const a = q().again(id);
  if (!a.ok) throw new Error(a.error);
  dispatch();
  changed();
}

/** Stop standby: nothing more is sent, queued and running requests are cancelled, its tools refuse. */
export function stopStandby(): void {
  q().stop();
  setStandbyStoppedSetting(true);
  for (const resolve of waiters.values()) resolve('stop');
  waiters.clear();
  permissions = [];
  addActivity({ client: 'You', byUser: true, tool: 'standby', summary: 'Stopped the standby', result: 'done' });
  changed();
}

export function startStandby(): void {
  if (!q().stopped) return;
  q().resume();
  setStandbyStoppedSetting(false);
  addActivity({ client: 'You', byUser: true, tool: 'standby', summary: 'Started the standby', result: 'done' });
  dispatch();
  changed();
}

export function setStandbyOptions(patch: unknown): void {
  saveOptions(patch);
  if (!standbyOptions().relayPermissions) permissions = [];
  changed();
}

/** The user's answer to a relayed permission prompt; the first answer, here or in the terminal, wins. */
export async function answerStandbyPermission(id: string, allow: boolean): Promise<void> {
  const p = permissions.find((x) => x.id === id);
  if (!p || !link) throw new Error('This permission prompt was already answered, or its assistant left.');
  permissions = permissions.filter((x) => x !== p);
  changed();
  await link.answer(p.session, p.id, allow ? 'allow' : 'deny');
  addActivity({ client: 'You', byUser: true, tool: 'permission', summary: `${allow ? 'Allowed' : 'Denied'} ${p.client}: ${oneLine(p.description, 120)}`, result: 'done' });
}

// --- From server.ts ---

/** A session finished its initialize: a Claude Code one may take the next request. */
export function standbySessionReady(): void {
  dispatch();
  changed();
}

export function standbySessionGone(session: string): void {
  q().sessionClosed(session);
  waiters.get(session)?.('stop');
  waiters.delete(session);
  standbySessions.delete(session);
  lastWait.delete(session);
  lastGiven.delete(session);
  permissions = permissions.filter((p) => p.session !== session);
  dispatch();
  changed();
}

/** notifications/claude/channel/permission_request from a Claude Code session. */
export function standbyPermissionRequest(session: string, client: string, params: { request_id: string; tool_name: string; description: string; input_preview?: string }): void {
  if (!PERMISSION_ID.test(params.request_id) || !standbyOptions().relayPermissions || q().stopped) return;
  const current = q().current();
  permissions = [
    ...permissions.filter((p) => p.id !== params.request_id).slice(-9),
    {
      id: params.request_id,
      session,
      client,
      toolName: oneLine(params.tool_name, 80),
      description: oneLine(params.description, 600),
      inputPreview: params.input_preview ? params.input_preview.slice(0, 4_000) : '',
      at: Date.now(),
      ...(current && current.session === session ? { requestId: current.id } : {}),
    },
  ];
  changed();
}

/**
 * Before each tool call of a session: refused when the user stopped the standby (for the
 * sessions that took part in it), or answered "cancelled" once when the user cancelled its
 * request. A call also means its permission prompts were answered in the terminal.
 */
export function standbyCallCheck(session: string): string | null {
  if (permissions.some((p) => p.session === session)) {
    permissions = permissions.filter((p) => p.session !== session);
    changed();
  }
  if (q().stopped && standbySessions.has(session)) return STOPPED;
  const refusal = q().callCheck(session);
  if (refusal) {
    changed();
    dispatch();
  }
  return refusal;
}

// --- From the tools (standbyTools.ts) ---

function after(a: QueueAnswer): QueueAnswer {
  if (a.ok && isEnded(a.request.status)) dispatch();
  changed();
  return a;
}

export function standbyStart(id: string, session: string, client: string): QueueAnswer {
  standbySessions.add(session);
  const a = q().start(id, session, client);
  if (a.ok) lastGiven.set(session, Date.now());
  return after(a);
}

export function standbyProgress(id: string, session: string, line: string): QueueAnswer {
  return after(q().progress(id, session, line));
}

export function standbyFinish(id: string, session: string, status: Parameters<StandbyQueue['finish']>[2], summary: string | undefined, retry = false): QueueAnswer {
  const a = q().finish(id, session, status, summary);
  if (!a.ok && a.error === CANCELLED_BY_USER) dispatch();
  // Only when the assistant says another attempt could work: a refusal that would come again isn't asked twice.
  if (a.ok && a.request.status === 'failed' && retry && standbyOptions().retryFailed) q().retry(a.request.id);
  return after(a);
}

/** Did Ridestack queue another attempt for this failed request? */
export function standbyRetried(id: string): boolean {
  return q()
    .list()
    .some((r) => r.retryOf === id && r.attempt > 1);
}

export type WaitAnswer = { kind: 'request'; request: StandbyRequest } | { kind: 'nothing' } | { kind: 'stop'; why: string };

/** wait_for_request: the next request, within `seconds`; "stop" when the standby is stopped or idle too long. */
export function waitForRequest(session: string, seconds: number, signal: AbortSignal): Promise<WaitAnswer> {
  standbySessions.add(session);
  const now = Date.now();
  if (!lastWait.has(session)) lastGiven.set(session, now);
  lastWait.set(session, now);
  if (q().stopped) return Promise.resolve({ kind: 'stop', why: STOPPED });
  if (standbyOptions().idleEnd && now - (lastGiven.get(session) ?? now) >= IDLE_END_MS) {
    return Promise.resolve({ kind: 'stop', why: 'The standby ended: 30 minutes without a request. The user starts it again from Ridestack.' });
  }
  const running = q().current();
  if (running && running.session === session) {
    return Promise.resolve({ kind: 'request', request: running });
  }
  const next = q().nextToTake();
  if (next) {
    lastGiven.set(session, now);
    return Promise.resolve({ kind: 'request', request: next });
  }
  changed();
  return new Promise((resolve) => {
    const done = (r: StandbyRequest | 'stop' | null): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (waiters.get(session) === done) waiters.delete(session);
      if (r === 'stop') resolve({ kind: 'stop', why: STOPPED });
      else if (r) {
        lastGiven.set(session, Date.now());
        resolve({ kind: 'request', request: r });
      } else resolve({ kind: 'nothing' });
      changed();
    };
    const timer = setTimeout(() => done(null), seconds * 1000);
    const onAbort = (): void => done(null);
    signal.addEventListener('abort', onAbort, { once: true });
    // One wait per session: a second one replaces the first.
    waiters.get(session)?.(null);
    waiters.set(session, done);
  });
}

export function standbyRequest(id: string): StandbyRequest | undefined {
  const r = q().get(id);
  return r ? { ...r } : undefined;
}
