import type { BrokerKind, EntityRef, MessageAction, StreamStart } from '../shared/types';
import type { MessageRow } from './components/MessageList';

/** These brokers can keep dead letters from multiple origins in one browsable entity. */
export function resubmitsToOrigin(broker: BrokerKind | undefined, entity: EntityRef | null): boolean {
  return entity?.role === 'dead-letter' && (broker === 'rabbitmq' || broker === 'sqlserver' || broker === 'postgres');
}

/**
 * What a message list (Messages, Dead-letter or Transfer dead-letter tab) lets the command bar
 * read and do. MessageSection keeps its rows; this only carries its state
 * and actions, rebuilt when the state changes.
 */
export interface MessageListController {
  deadLetter: boolean;
  /** With `deadLetter`: the transfer dead-letter queue. */
  transfer?: boolean;
  live: boolean;
  loadingAll: boolean;
  loading: boolean;
  /** Some messages are loaded and shown (filters applied). */
  hasRows: boolean;
  searching: boolean;
  filterPending: boolean;
  openedMessageHidden: boolean;
  checkedCount: number;
  hiddenCheckedCount: number;
  checkedMessage?: MessageRow;
  /** Checked rows that are scheduled messages (only those can be cancelled). */
  scheduledChecked: number;
  canLive: boolean;
  canLoadAll: boolean;
  /** Takes a new snapshot (RabbitMQ classic and quorum queues); absent where lists aren't read by snapshot. */
  readAgain?: () => void;
  /** Reads again from where asked (a RabbitMQ stream: first, latest, a time, an offset); absent elsewhere. */
  readFrom?: (start: StreamStart) => void;
  /** Offsets of the messages loaded, for "An offset…". */
  offsets?: { first: number; last: number };
  /** The last snapshot by subject (routing key), most first, and when it was taken: for Activity. */
  subjects?: { at: number; total: number; counts: { subject: string; count: number }[] };
  setLive: (on: boolean) => void;
  loadAll: () => void;
  cancelLoadAll: () => void;
  /** Saves the loaded (and shown) messages to a JSON file. */
  exportLoaded: () => void;
  /** Saves the checked messages to a JSON file. */
  exportChecked: () => void;
  /** Asks to confirm the action on `rows`, or on the checked rows when left out ('resubmit' opens its dialog). */
  requestAction: (action: MessageAction, rows?: MessageRow[]) => void;
  /**
   * Resends `rows`, or the checked rows: copies of active messages, or dead
   * letters resubmitted. One message opens the message editor, several the
   * Resend or Resubmit dialog.
   */
  requestResend: (rows?: MessageRow[]) => void;
  clearChecked: () => void;
}

/** The message opened in the details, and what can be done with it. */
export interface OpenedMessage {
  row: MessageRow;
  fromDeadLetter: boolean;
  /** Read from the transfer dead-letter queue (with `fromDeadLetter`). */
  fromTransfer?: boolean;
  resubmitInInspector: boolean;
  /** "Resend…", or "Resubmit…" for a dead letter: the message editor (the dialog where each goes back to its origin, RabbitMQ). */
  resend: () => void;
  /** Opens the message editor on a copy: "Edit and resend…" of a RabbitMQ dead-letter queue's message. */
  edit: () => void;
  save: () => void;
  copyBody: () => void;
  /** Asks to confirm the action on this message only. */
  act: (action: MessageAction) => void;
}

/** What the entity area reports to the command bar. */
export interface DetailCommands {
  /** List of the tab shown (Messages, Dead-letter, Transfer dead-letter); null on the other tabs. */
  list: MessageListController | null;
  message: OpenedMessage | null;
}
