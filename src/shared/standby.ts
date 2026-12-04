// The assistant on standby (« Optimiser une requête SQL avec l’assistant », decisions 15A–18A):
// the queue of requests Ridestack sends to it, one at a time. Pure, so it is tested
// (tests/standby.test.mjs); main keeps the one instance (src/main/mcp/standby.ts), pushes the
// next request to Claude Code or hands it to wait_for_request, and the tools call these methods.
//
// A request is born only from a click in Ridestack (18A): its text is built by Ridestack, never
// from a database's content. It is queued, taken by start_request (working), followed by
// report_progress, and ended by finish_request (done, failed, declined, cancelled), by Cancel
// (at the assistant's next call), by its assistant leaving (interrupted) or by waiting too long
// (expired).
import type { StandbyKind, StandbyRequest, StandbyRequestStatus, StandbyState } from './types';

/** A queued request leaves the queue after this. */
export const QUEUED_FOR_MS = 2 * 60 * 60_000;
/** Ended requests kept for the queue's view. */
export const KEEP_ENDED = 20;
/** Queued at most (a click can't fill memory). */
export const MAX_QUEUED = 20;
/** A request the assistant failed and asked to retry is sent again until it has had this many attempts. */
export const MAX_ATTEMPTS = 3;
/** A request pushed to Claude Code and not taken within this: its channels may be off (state 17). */
export const PUSH_TAKEN_MS = 30_000;
/** wait_for_request answers "stop" after this without a request (option idleEnd). */
export const IDLE_END_MS = 30 * 60_000;
/** wait_for_request waits at most this long. */
export const WAIT_MAX_S = 45;
/** report_progress lines kept per request. */
export const PROGRESS_KEPT = 8;
/** Longest progress line and summary. */
export const PROGRESS_MAX = 300;
export const SUMMARY_MAX = 1_000;

/** How the assistant may end a request. */
export const FINISH_STATUSES = ['done', 'failed', 'declined', 'cancelled'] as const;
export type FinishStatus = (typeof FINISH_STATUSES)[number];

const ENDED: readonly StandbyRequestStatus[] = ['done', 'failed', 'declined', 'cancelled', 'interrupted', 'expired'];

export const isEnded = (s: StandbyRequestStatus): boolean => ENDED.includes(s);

/** What a tool call on the queue gives: the request, or why not (in words for the assistant). */
export type QueueAnswer = { ok: true; request: StandbyRequest } | { ok: false; error: string };

export const CANCELLED_BY_USER = 'Cancelled by the user in Ridestack: stop working on it, change nothing more for it, and wait for the next request.';
export const STOPPED = 'The user stopped the standby in Ridestack: no request is sent, and these tools refuse until the user starts it again. Stay idle.';

export interface NewRequest {
  kind: StandbyKind;
  title: string;
  from: string;
  connectionId?: string;
  connectionLabel?: string;
  text: string;
  /** The ended request this one follows (tried again, or sent again). */
  retryOf?: string;
  attempt?: number;
}

/** "attempt 2 of 3, after r-1": a plain fact for the channel message, which carries no instruction. */
export function attemptLabel(r: Pick<StandbyRequest, 'attempt' | 'retryOf'>): string | null {
  if (r.attempt <= 1 || !r.retryOf) return null;
  return `attempt ${r.attempt} of ${MAX_ATTEMPTS}, after ${r.retryOf}`;
}

/**
 * What start_request tells the assistant when a request is another attempt (where Ridestack's
 * instructions already are: a channel message stays a plain notice, or Claude Code treats it
 * as an outside voice and declines it). Ridestack's words only: the assistant's session still
 * holds why the earlier one failed, and nothing it wrote (which could quote the database)
 * goes back into a request.
 */
export function attemptNote(r: Pick<StandbyRequest, 'attempt' | 'retryOf'>): string | null {
  if (r.attempt <= 1 || !r.retryOf) return null;
  return `This is attempt ${r.attempt} of ${MAX_ATTEMPTS}: you ended ${r.retryOf} as failed and asked for another go. Do it again; if you know why it failed, take that into account. If it fails again, end it as failed (add retry: true only if it may still pass). Change nothing else.`;
}

/** One line of printable text, bounded. */
export function oneLine(text: string, max: number): string {
  const clean = [...text]
    .map((ch) => (ch < ' ' || ch === '\u007f' ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export class StandbyQueue {
  private items: StandbyRequest[] = [];
  private counter = 0;
  private stoppedFlag = false;

  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  get stopped(): boolean {
    return this.stoppedFlag;
  }

  /** Newest first, as copies. */
  list(): StandbyRequest[] {
    this.expire();
    return this.items
      .slice()
      .reverse()
      .map((r) => ({ ...r, progress: [...r.progress] }));
  }

  get(id: string): StandbyRequest | undefined {
    return this.items.find((r) => r.id === id);
  }

  /** The request being worked on, if any (one at a time). */
  current(): StandbyRequest | undefined {
    return this.items.find((r) => r.status === 'working');
  }

  /** The request to take next: the oldest queued, while none runs and the standby isn't stopped. */
  nextToTake(): StandbyRequest | undefined {
    this.expire();
    if (this.stoppedFlag || this.current()) return undefined;
    return this.items.find((r) => r.status === 'queued');
  }

  queuedCount(): number {
    return this.items.filter((r) => r.status === 'queued').length;
  }

  /** A new request, at the end of the queue. Refused while stopped or when the queue is full. */
  add(input: NewRequest): QueueAnswer {
    this.expire();
    if (this.stoppedFlag) return { ok: false, error: 'The standby is stopped: start it again in Settings › AI assistants.' };
    if (this.queuedCount() >= MAX_QUEUED) return { ok: false, error: `${MAX_QUEUED} requests already wait: cancel some first.` };
    this.counter += 1;
    const request: StandbyRequest = {
      id: `r-${this.counter}`,
      kind: input.kind,
      title: oneLine(input.title, 120),
      from: oneLine(input.from, 120),
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
      ...(input.connectionLabel ? { connectionLabel: oneLine(input.connectionLabel, 120) } : {}),
      text: input.text,
      status: 'queued',
      attempt: input.attempt ?? 1,
      ...(input.retryOf ? { retryOf: input.retryOf } : {}),
      createdAt: this.now(),
      progress: [],
    };
    this.items.push(request);
    this.prune();
    return { ok: true, request };
  }

  /** start_request: the session takes the request, in the queue's order, one at a time. */
  start(id: string, session: string, client: string): QueueAnswer {
    this.expire();
    if (this.stoppedFlag) return { ok: false, error: STOPPED };
    const r = this.get(id);
    if (!r) return { ok: false, error: `There is no request ${oneLine(id, 20)}: take the id from the request Ridestack sent (wait_for_request, or the request_id of its channel message).` };
    if (r.status === 'working') {
      return r.session === session ? { ok: true, request: r } : { ok: false, error: `${r.id} was taken by another assistant.` };
    }
    if (r.status !== 'queued') return { ok: false, error: endedText(r) };
    const running = this.current();
    if (running) return { ok: false, error: `One request at a time: ${running.id} runs; it must end first.` };
    const first = this.items.find((x) => x.status === 'queued');
    if (first && first.id !== r.id) return { ok: false, error: `${r.id} waits behind ${first.id}: take ${first.id} first.` };
    r.status = 'working';
    r.session = session;
    r.client = client;
    r.startedAt = this.now();
    delete r.pushedTo;
    delete r.pushedAt;
    return { ok: true, request: r };
  }

  /** The working request of this session with that id; a cancel asked ends it here. */
  private own(id: string, session: string): QueueAnswer {
    if (this.stoppedFlag) return { ok: false, error: STOPPED };
    const r = this.get(id);
    if (!r) return { ok: false, error: `There is no request ${oneLine(id, 20)}.` };
    if (r.status === 'queued') return { ok: false, error: `${r.id} isn’t taken yet: call start_request first.` };
    if (r.status !== 'working') return { ok: false, error: endedText(r) };
    if (r.session !== session) return { ok: false, error: `${r.id} was taken by another assistant.` };
    if (r.cancelAsked) {
      this.end(r, 'cancelled', 'Cancelled by the user in Ridestack.');
      return { ok: false, error: CANCELLED_BY_USER };
    }
    return { ok: true, request: r };
  }

  /** report_progress: one line in the queue. */
  progress(id: string, session: string, line: string): QueueAnswer {
    const a = this.own(id, session);
    if (!a.ok) return a;
    const text = oneLine(line, PROGRESS_MAX);
    if (text) {
      a.request.progress.push(text);
      if (a.request.progress.length > PROGRESS_KEPT) a.request.progress.splice(0, a.request.progress.length - PROGRESS_KEPT);
    }
    return a;
  }

  /** finish_request: how it ended, and a summary. */
  finish(id: string, session: string, status: FinishStatus, summary: string | undefined): QueueAnswer {
    if (!FINISH_STATUSES.includes(status)) return { ok: false, error: `A request ends as ${FINISH_STATUSES.join(', ')}.` };
    const r = this.get(id);
    // Finishing a request the user cancelled, as cancelled, is what was asked: no error.
    if (r && r.status === 'working' && r.session === session && r.cancelAsked && status === 'cancelled') {
      this.end(r, 'cancelled', summary ? oneLine(summary, SUMMARY_MAX) : 'Cancelled by the user in Ridestack.');
      return { ok: true, request: r };
    }
    const a = this.own(id, session);
    if (!a.ok) return a;
    this.end(a.request, status, summary ? oneLine(summary, SUMMARY_MAX) : undefined);
    return a;
  }

  /**
   * Before any call of this session's tools: a request of it the user cancelled ends now, and
   * the call is answered with why. Null: go on.
   */
  callCheck(session: string): string | null {
    const r = this.items.find((x) => x.status === 'working' && x.session === session && x.cancelAsked);
    if (!r) return null;
    this.end(r, 'cancelled', 'Cancelled by the user in Ridestack.');
    return CANCELLED_BY_USER;
  }

  /** Cancel in the queue: a queued one leaves it; a working one stops at its assistant's next call. */
  cancel(id: string): boolean {
    const r = this.get(id);
    if (!r) return false;
    if (r.status === 'queued') {
      this.end(r, 'cancelled', 'Cancelled before it was taken.');
      return true;
    }
    if (r.status === 'working') {
      r.cancelAsked = true;
      return true;
    }
    return false;
  }

  /** The assistant's session ended (terminal closed, Ridestack's AI access stopped). */
  sessionClosed(session: string): void {
    for (const r of this.items) {
      if (r.status === 'working' && r.session === session) this.end(r, 'interrupted', 'The assistant left before it ended.');
      if (r.pushedTo === session) {
        delete r.pushedTo;
        delete r.pushedAt;
      }
    }
  }

  /** Stop standby: nothing is sent, queued requests are cancelled, the running one too. */
  stop(): void {
    this.stoppedFlag = true;
    for (const r of this.items) {
      if (r.status === 'queued') this.end(r, 'cancelled', 'The standby was stopped.');
      if (r.status === 'working') this.end(r, 'cancelled', 'The standby was stopped.');
    }
  }

  resume(): void {
    this.stoppedFlag = false;
  }

  /** The request was pushed to that session (Claude Code channels). */
  markPushed(id: string, session: string): void {
    const r = this.get(id);
    if (r && r.status === 'queued') {
      r.pushedTo = session;
      r.pushedAt = this.now();
    }
  }

  /** A request pushed and not taken for PUSH_TAKEN_MS (channels off, or blocked by an organization). */
  notTaken(): StandbyRequest | undefined {
    const now = this.now();
    return this.items.find((r) => r.status === 'queued' && r.pushedAt !== undefined && now - r.pushedAt >= PUSH_TAKEN_MS);
  }

  /** Ended requests may be sent again by the user: a new request with the same words, its attempts counted afresh. */
  again(id: string): QueueAnswer {
    const r = this.get(id);
    if (!r || !isEnded(r.status)) return { ok: false, error: 'Only an ended request can be sent again.' };
    return this.add({ kind: r.kind, title: r.title, from: r.from, connectionId: r.connectionId, connectionLabel: r.connectionLabel, text: r.text, retryOf: r.id });
  }

  /**
   * A failed request the assistant asked to try again is sent again by Ridestack, at the end of
   * the queue, up to MAX_ATTEMPTS in all. Not when the user has sent anything newer for that
   * connection (they moved on: an old ask must not land over it).
   */
  retry(id: string): QueueAnswer {
    const r = this.get(id);
    if (!r || r.status !== 'failed') return { ok: false, error: 'Only a failed request is tried again.' };
    if (r.attempt >= MAX_ATTEMPTS) return { ok: false, error: `${r.id} was attempt ${r.attempt} of ${MAX_ATTEMPTS}.` };
    const later = this.items.slice(this.items.indexOf(r) + 1);
    if (later.some((x) => x.connectionId === r.connectionId)) return { ok: false, error: `Something newer was sent for this connection since ${r.id}.` };
    return this.add({ kind: r.kind, title: r.title, from: r.from, connectionId: r.connectionId, connectionLabel: r.connectionLabel, text: r.text, retryOf: r.id, attempt: r.attempt + 1 });
  }

  private end(r: StandbyRequest, status: StandbyRequestStatus, summary?: string): void {
    r.status = status;
    r.endedAt = this.now();
    delete r.cancelAsked;
    delete r.pushedTo;
    delete r.pushedAt;
    if (summary) r.summary = summary;
  }

  private expire(): void {
    const now = this.now();
    for (const r of this.items) {
      if (r.status === 'queued' && now - r.createdAt >= QUEUED_FOR_MS) this.end(r, 'expired', 'Nobody took it within 2 hours.');
    }
    this.prune();
  }

  private prune(): void {
    const ended = this.items.filter((r) => isEnded(r.status));
    if (ended.length <= KEEP_ENDED) return;
    const drop = new Set(ended.slice(0, ended.length - KEEP_ENDED));
    this.items = this.items.filter((r) => !drop.has(r));
  }
}

function endedText(r: StandbyRequest): string {
  const how: Record<StandbyRequestStatus, string> = {
    queued: 'is queued',
    working: 'runs',
    done: 'is done',
    failed: 'failed',
    declined: 'was declined',
    cancelled: 'was cancelled',
    interrupted: 'was interrupted',
    expired: 'expired',
  };
  return `${r.id} ${how[r.status]}: nothing more to do for it.`;
}

/** What the title bar's AI button and Settings say the standby is doing. */
export function standbyState(q: StandbyQueue, s: { assistants: number; permissions: number }): StandbyState {
  if (q.stopped) return 'stopped';
  if (q.current()) return s.permissions > 0 ? 'needsYou' : 'working';
  if (q.notTaken()) return 'notTaking';
  return s.assistants > 0 ? 'waiting' : 'off';
}

/** A Claude Code permission prompt's id: five lowercase letters, a to z without l. */
export const PERMISSION_ID = /^[a-km-z]{5}$/;

/** The words of the state, for the AI button and Settings. */
export function standbyStateText(state: StandbyState, client: string | undefined, current: StandbyRequest | undefined): string {
  const who = client ?? 'The assistant';
  switch (state) {
    case 'stopped':
      return 'Standby stopped';
    case 'off':
      return 'Not started';
    case 'waiting':
      return `${who} · waiting`;
    case 'working':
      return `${who} · on ${current?.id ?? '…'}`;
    case 'needsYou':
      return `${who} · on ${current?.id ?? '…'} · needs you`;
    case 'notTaking':
      return `${who} · not taking requests`;
  }
}
