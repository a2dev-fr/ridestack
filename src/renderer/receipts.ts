// What the receipt of a purge or a bulk action says (components/ReceiptToast.tsx):
// its title, and the counts it reads again with what they should read if nothing else
// changed meanwhile. Pure: useBroker builds the receipt from these, tests/receipts.test.mjs
// checks them.
import type { ConnectionEnvironment, EntityCounts, EntityId, EntityRef, MessageAction } from '../shared/types';

/** One of an entity's counts. */
export type CountField = 'active' | 'deadLetter' | 'transferDeadLetter' | 'scheduled';

/** The part of the entity an action reads or empties. */
export function subqueueField(deadLetter?: boolean, transfer?: boolean): CountField {
  return deadLetter ? (transfer ? 'transferDeadLetter' : 'deadLetter') : 'active';
}

/** The part's name after the entity's: "orders · Dead-letter". */
export const SUBQUEUE_NAMES: Record<CountField, string> = {
  active: 'Active',
  deadLetter: 'Dead-letter',
  transferDeadLetter: 'Transfer dead-letter',
  scheduled: 'Scheduled',
};

/** A count's label on the receipt's board. */
export const COUNT_LABELS: Record<CountField, string> = {
  active: 'Active messages',
  deadLetter: 'Dead-letter',
  transferDeadLetter: 'Transfer dead-letter',
  scheduled: 'Scheduled',
};

/** "1 message", "1,243 messages". */
export function messages(n: number, what = 'message'): string {
  return `${n.toLocaleString()} ${what}${n === 1 ? '' : 's'}`;
}

/** A count the receipt reads again: of which entity, what it read before, what it should read now. */
export interface PlannedCount {
  entity: EntityId;
  field: CountField;
  label: string;
  before: number;
  expected: number;
}

/** A purge: the part it emptied, down to 0 (or by what it deleted: a date range, a stopped purge). */
export function purgeCounts(
  target: EntityId,
  field: CountField,
  before: EntityCounts | undefined,
  deleted: number,
  emptied: boolean,
): PlannedCount[] {
  const known = before?.[field];
  if (known === undefined) return [];
  // A count read a while ago may be behind: it held at least what was deleted.
  const was = Math.max(known, deleted);
  return [{ entity: target, field, label: COUNT_LABELS[field], before: was, expected: emptied ? 0 : was - deleted }];
}

export interface ActionCountsInput {
  action: MessageAction;
  target: EntityId;
  /** The part the messages were taken from. */
  field: CountField;
  before: EntityCounts | undefined;
  /** Where moved messages went, with its counts before. */
  destination?: { id: EntityId; label: string; before: EntityCounts | undefined };
  done: number;
  /**
   * The target is itself where failed or expired messages go (a RabbitMQ
   * dead-letter queue): its messages are counted as such, not as "Active".
   */
  role?: 'dead-letter' | 'expiry';
}

/** The label of a role queue's own messages on the receipt's board. */
const ROLE_LABELS: Record<'dead-letter' | 'expiry', string> = { 'dead-letter': 'Dead letters', expiry: 'Expired messages' };

/**
 * The counts a bulk action changes: the part the messages left, and where they went when
 * Ridestack can count it. A count the broker didn't give before is left out.
 */
export function actionCounts({ action, target, field, before, destination, done, role }: ActionCountsInput): PlannedCount[] {
  const out: PlannedCount[] = [];
  const labelOf = (entity: EntityId, f: CountField): string =>
    role && entity === target && f === 'active' ? ROLE_LABELS[role] : COUNT_LABELS[f];
  const add = (entity: EntityId, f: CountField, counts: EntityCounts | undefined, delta: number, label = labelOf(entity, f)): void => {
    const known = counts?.[f];
    if (known === undefined) return;
    // A count read a while ago may be behind: what messages left, it held at least.
    const was = delta < 0 ? Math.max(known, -delta) : known;
    out.push({ entity, field: f, label, before: was, expected: Math.max(0, was + delta) });
  };
  switch (action) {
    case 'delete':
      add(target, field, before, -done);
      break;
    case 'deadLetter':
      add(target, field, before, -done);
      add(target, 'deadLetter', before, done);
      break;
    case 'resubmit':
      add(target, field, before, -done);
      // Sent back to the entity they were dead-lettered from (a subscription: through its topic).
      if (field !== 'active') add(target, 'active', before, done);
      break;
    case 'move':
      add(target, field, before, -done);
      if (destination && destination.id !== target) add(destination.id, 'active', destination.before, done, `${destination.label} · Active`);
      break;
    case 'cancelScheduled':
      add(target, 'scheduled', before, -done);
      break;
  }
  return out;
}

/** "Deleted 3 messages", "Moved 12 messages to payments"; `of`: "Deleted 9 of 12 messages". */
export function actionTitle(action: MessageAction, done: number, destination?: string, of?: number): string {
  const n = (what?: string): string => (of === undefined ? messages(done, what) : `${done.toLocaleString()} of ${messages(of, what)}`);
  switch (action) {
    case 'delete':
      return `Deleted ${n()}`;
    case 'deadLetter':
      return `Moved ${n()} to dead-letter`;
    case 'resubmit':
      return `Resubmitted ${n()}`;
    case 'move':
      return destination ? `Moved ${n()} to ${destination}` : `Moved ${n()}`;
    case 'cancelScheduled':
      return `Cancelled ${n('scheduled message')}`;
  }
}

/** The title of a bulk action stopped with Cancel. */
export const STOPPED_TITLES: Record<MessageAction, string> = {
  delete: 'Delete stopped',
  deadLetter: 'Move to dead-letter stopped',
  resubmit: 'Resubmit stopped',
  move: 'Move stopped',
  cancelScheduled: 'Cancelling stopped',
};

/**
 * Where an action ended, said after the entity: "orders · Active → payments".
 * A role queue (a RabbitMQ dead-letter queue) is named alone: its messages aren't "Active".
 */
export function actionWhere(entity: string, field: CountField, action: MessageAction, destination?: string, role?: 'dead-letter' | 'expiry'): string {
  const from = role && field === 'active' ? entity : `${entity} · ${SUBQUEUE_NAMES[field]}`;
  if (action === 'move' && destination) return `${from} → ${destination}`;
  if (action === 'deadLetter') return `${from} → ${SUBQUEUE_NAMES.deadLetter}`;
  return from;
}

export interface SendCountsInput {
  /** The entity the messages were read from, and its part. */
  source: EntityId;
  field: CountField;
  sourceBefore: EntityCounts | undefined;
  /** Where they went on this connection (none: another connection). */
  destination?: { id: EntityId; label: string; before: EntityCounts | undefined };
  sent: number;
  /** Taken out of the source once sent (a resubmit or a move from the editor). */
  removed: boolean;
}

/**
 * The counts messages sent from Resend… or the message editor change: the destination's
 * active messages, and the source's part they were taken out of. One count changed both
 * ways (sent back where they were) shows once, with its net change.
 */
export function sendCounts({ source, field, sourceBefore, destination, sent, removed }: SendCountsInput): PlannedCount[] {
  const changes = new Map<string, { entity: EntityId; field: CountField; counts: EntityCounts | undefined; delta: number; label: string }>();
  const change = (entity: EntityId, f: CountField, counts: EntityCounts | undefined, delta: number, label: string): void => {
    const key = `${entity}\n${f}`;
    const known = changes.get(key);
    if (known) known.delta += delta;
    else changes.set(key, { entity, field: f, counts, delta, label });
  };
  if (removed) change(source, field, sourceBefore, -sent, COUNT_LABELS[field]);
  if (destination) {
    const same = destination.id === source;
    change(destination.id, 'active', same ? sourceBefore : destination.before, sent, same ? COUNT_LABELS.active : `${destination.label} · Active`);
  }
  const out: PlannedCount[] = [];
  for (const c of changes.values()) {
    const known = c.counts?.[c.field];
    if (known === undefined) continue;
    const was = c.delta < 0 ? Math.max(known, -c.delta) : known;
    out.push({ entity: c.entity, field: c.field, label: c.label, before: was, expected: Math.max(0, was + c.delta) });
  }
  return out;
}

/** "1 copy", "12 copies". */
export function copies(n: number): string {
  return `${n.toLocaleString()} ${n === 1 ? 'copy' : 'copies'}`;
}

/** "Resubmitted 1 message", "Moved 1 message to payments", "Sent 12 copies to payments". */
export function sendTitle(sent: number, field: CountField, removed: boolean, destination: string): string {
  if (removed) return field === 'active' ? `Moved ${messages(sent)} to ${destination}` : `Resubmitted ${messages(sent)}`;
  return `Sent ${copies(sent)} to ${destination}`;
}

/** What a receipt needs from the tab its action ran in (ConnectionWorkspace keeps it current). */
export interface ReceiptTab {
  /** The tab's name: said when it isn't the tab shown. */
  name: string;
  environment?: ConnectionEnvironment;
  /** The tab is the one shown. */
  shown: boolean;
  /** The entity open in the tab. */
  openId: EntityId | null;
  /** What the counts are read again from, when it isn't the broker's product name (a local broker). */
  brokerName?: string;
  /** Brings the tab to the front and opens the entity, on its dead letters if asked ("Show"). */
  show: (entity: EntityRef, deadLetter?: boolean) => void;
  /** Opens the purge dialog again ("Purge again…"). */
  purge: (entity: EntityRef, deadLetter: boolean, transfer?: boolean) => void;
}
