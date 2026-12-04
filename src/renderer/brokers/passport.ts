// What a broker can and can't do, in words (design D5): the overview's
// "passport", and the reason a command is greyed out where it is looked for.
import type { BrokerCapabilities, BrokerKind } from '../../shared/types';

export type CapabilityKey =
  | 'read'
  | 'send'
  | 'purge'
  | 'purgePeriod'
  | 'deadLetter'
  | 'resubmit'
  | 'delete'
  /** Moving a message to the dead letters (not in the passport: a command's reason only). */
  | 'deadLetterAction'
  | 'live'
  | 'paging'
  | 'scheduled'
  | 'sessions';

export interface PassportItem {
  key: CapabilityKey;
  label: string;
  /** 'part': only on some entities (RabbitMQ streams follow Live). */
  state: 'ok' | 'part' | 'no';
  /** A few words after the label ("snapshot", "streams only"). */
  note?: string;
  /** What it means here, in a sentence. */
  text: string;
}

type Says = Partial<Record<CapabilityKey, { note?: string; text: string; state?: PassportItem['state'] }>>;

const LABELS: Record<CapabilityKey, string> = {
  read: 'Read',
  send: 'Send',
  purge: 'Purge',
  purgePeriod: 'Purge a period',
  deadLetter: 'Dead-letter',
  resubmit: 'Move and resubmit',
  delete: 'Delete messages',
  deadLetterAction: 'Move to dead-letter',
  live: 'Live',
  paging: 'Load page by page',
  scheduled: 'Scheduled messages',
  sessions: 'Sessions',
};

/** What each broker says of a capability, beyond yes or no. */
function says(broker: BrokerKind, caps: BrokerCapabilities): Says {
  switch (broker) {
    case 'rabbitmq':
      return {
        read: {
          state: 'part',
          note: 'snapshot',
          text: 'Classic and quorum queues can’t be peeked: Ridestack takes the first messages (how many: Settings › Loading messages) and hands them all back at once. Streams are read in place.',
        },
        live: {
          state: 'part',
          note: 'streams only',
          text: 'Ridestack can follow a stream without taking anything. A classic or quorum queue is read as a snapshot: read it again to see new messages.',
        },
        paging: { text: 'A snapshot reads its messages at once (up to 1,000): there is no next page. Read again for a new one.' },
        purgePeriod: { text: 'RabbitMQ doesn’t record when a message arrived: a queue is purged as a whole.' },
        deadLetter: {
          note: 'via the dead-letter exchange',
          text: 'A queue’s dead letters go where its dead-letter exchange routes them; Ridestack shows them in the queue’s Dead-letter tab.',
        },
        delete: { text: 'Messages of a stream can’t be deleted or moved: a stream is an append-only log.' },
        // Streams read with positions; other queues lack only a dead-letter exchange.
        deadLetterAction: caps.positions
          ? { text: 'Messages of a stream can’t be deleted or moved: a stream is an append-only log.' }
          : {
              text: 'This queue has no dead-letter exchange: a message moved to its dead letters would be dropped. Give it one with a policy (a queue’s arguments can’t change).',
            },
        scheduled: { text: 'RabbitMQ has no scheduled messages.' },
        sessions: { text: 'RabbitMQ has no sessions; a single active consumer keeps a queue in order.' },
      };
    case 'activemq':
    case 'artemis': {
      const console = caps.deadLetter !== 'none';
      return {
        read: { note: 'browse', text: 'Messages are browsed over AMQP: nothing is taken.' },
        live:
          broker === 'artemis'
            ? { text: 'New messages show as they arrive: the reading stays open on the queue, and nothing is taken.' }
            : {
                note: 'read again',
                text: 'Every few seconds, Ridestack browses again what the broker received since (by JMSTimestamp): a message sent with an older time, a resubmitted one, may not show.',
              },
        purgePeriod: {
          note: 'by JMSTimestamp',
          text: 'A period is read from the time the sender gave each message (JMSTimestamp): messages sent without one are in no period.',
        },
        deadLetter: console
          ? {
              note: broker === 'artemis' ? 'DLQ address' : 'ActiveMQ.DLQ',
              text:
                broker === 'artemis'
                  ? 'Dead letters go to the dead-letter address of the address settings; Ridestack shows each queue its own.'
                  : 'Dead letters go to ActiveMQ.DLQ, shared by every queue; the console tells Ridestack which ones are each queue’s.',
            }
          : { text: 'Without the console, Ridestack can’t tell which dead letters belong to which queue.' },
        resubmit: console ? { text: '' } : { text: 'Resubmitting needs the console (Jolokia): add its URL to this connection.' },
        // Sent scheduled (New message › Schedule…), where the broker can; never listed: a browse doesn't see them.
        scheduled: caps.schedule
          ? {
              state: 'part',
              note: 'send only',
              text: `New message › Schedule… has the broker hold a message until a time${
                caps.actions.cancelScheduled ? ', and its receipt takes it back' : '; only the console takes it back'
              }. The list doesn’t show held messages.`,
            }
          : {
              text:
                broker === 'activemq'
                  ? 'This broker’s scheduler is off, or Ridestack can’t tell without the console (schedulerSupport in activemq.xml).'
                  : 'Scheduling a message needs the console (Jolokia) here.',
            },
        sessions: { text: 'Related messages share a group (JMSXGroupID), shown on each message.' },
      };
    }
    default:
      return {};
  }
}

/** Whether the capability is there, from the broker's capabilities. */
function has(key: CapabilityKey, caps: BrokerCapabilities): boolean {
  switch (key) {
    case 'read':
    case 'send':
      return true;
    case 'purge':
      return caps.purge.full;
    case 'purgePeriod':
      return caps.purge.byDate;
    case 'deadLetter':
      return caps.deadLetter !== 'none';
    case 'resubmit':
      return caps.actions.resubmit;
    case 'delete':
      return caps.actions.delete;
    case 'deadLetterAction':
      return caps.actions.deadLetter;
    case 'live':
      return caps.liveTail;
    case 'paging':
      return caps.paging;
    case 'scheduled':
      return caps.scheduledMessages;
    case 'sessions':
      return caps.sessions;
  }
}

const ORDER: CapabilityKey[] = ['read', 'send', 'purge', 'resubmit', 'deadLetter', 'live', 'paging', 'purgePeriod', 'scheduled', 'sessions'];

/** The broker's passport: what works, partly works, or doesn't, with a sentence each. */
export function passport(broker: BrokerKind, caps: BrokerCapabilities): PassportItem[] {
  const said = says(broker, caps);
  return ORDER.map((key) => {
    const s = said[key];
    const state = s?.state ?? (has(key, caps) ? 'ok' : 'no');
    return {
      key,
      label: LABELS[key],
      state,
      note: s?.note,
      text: s?.text || (state === 'no' ? 'Not on this broker.' : ''),
    };
  });
}

/** Why a command is greyed out, in a sentence; undefined when it isn't. */
export function whyNot(broker: BrokerKind | undefined, key: CapabilityKey, caps: BrokerCapabilities): string | undefined {
  if (!broker || has(key, caps)) return undefined;
  return says(broker, caps)[key]?.text || 'Not on this broker.';
}
