// Wording that depends on the broker: what its parts are called, and the
// warnings shown before operations that behave differently on it.
import type { BrokerKind } from '../../shared/types';

export interface BrokerUi {
  /** The broker's name in sentences ("Service Bus"). */
  product: string;
  /** Its support is new: a Beta badge wherever the broker is named (not on the tab). */
  beta: boolean;
  /** What one connection reaches ("Namespace"). */
  container: string;
  /** The subject field, in details and forms ("Label (subject)"). */
  subjectLabel: string;
  /** Header of the subject column ("Label"). */
  subjectColumn: string;
  /** The user properties of a message, in the editor ("Application properties", RabbitMQ's "Headers"). */
  propertiesLabel: string;
  /** Said next to them in the editor. */
  propertiesHint?: string;
  /** Before acting on specific active messages, when the broker gets them in order. */
  orderedActionNote?: string;
  /** Before a purge within a date range. */
  datePurgeNote?: string;
  /** Before the first read of an entity read by snapshot (see BrokerCapabilities.browse). */
  snapshotReadNote?: string;
  /** Before resubmitting through an entity that fans out ("every subscription whose rules match"). */
  fanOutNote?: (destination: string, from: string) => string;
  /** Deleting an entity also deletes its dead letters (a Service Bus sub-queue). */
  deadLettersGoWithEntity?: boolean;
  /** The reason a message moved to the dead-letter queue by hand is given. */
  movedReason?: string;
  /** What the delivery count is called ("Reads": Azure Queue Storage's dequeue count). */
  deliveriesLabel?: string;
  /** Before reading past the first messages (capabilities.readRest). */
  readRestNote?: string;
}

const SERVICE_BUS: BrokerUi = {
  product: 'Service Bus',
  beta: false,
  container: 'Namespace',
  subjectLabel: 'Label (subject)',
  subjectColumn: 'Label',
  propertiesLabel: 'Application properties',
  orderedActionNote:
    'Service Bus can’t act on a message by its number: messages ahead of the selection are briefly locked and released, which adds 1 to their delivery count. Any already at the max delivery count would move to the dead-letter queue.',
  datePurgeNote:
    'Service Bus can’t delete by date directly: messages ahead of the range are briefly locked and released, which adds 1 to their delivery count. Any already at the max delivery count would move to the dead-letter queue.',
  fanOutNote: (destination, from) =>
    `Sending to topic ${destination} delivers to every subscription whose rules match, not only ${from}.`,
  deadLettersGoWithEntity: true,
  movedReason: 'MovedByRidestack',
};

const RABBITMQ: BrokerUi = {
  product: 'RabbitMQ',
  beta: true,
  container: 'Broker',
  subjectLabel: 'Routing key',
  subjectColumn: 'Routing key',
  propertiesLabel: 'Headers',
  propertiesHint: 'Sent with their type, so a .NET or Java consumer reads an int as an int.',
  orderedActionNote:
    'RabbitMQ can’t reach a message by its position: the messages ahead of the selection are taken and handed back, marked redelivered. Consumers don’t get them meanwhile. A message without an id is recognized by its content: of identical copies, the first ones found are acted on.',
  snapshotReadNote:
    'RabbitMQ can’t show a queue without taking its messages: Ridestack takes the first ones (up to 1,000) and hands them all back at once. Meanwhile consumers don’t get them, and they come back marked redelivered. Streams are read without that.',
};

const ACTIVEMQ: BrokerUi = {
  product: 'ActiveMQ',
  beta: true,
  container: 'Broker',
  subjectLabel: 'Subject (JMSType)',
  subjectColumn: 'Subject',
  propertiesLabel: 'Properties',
  propertiesHint: 'JMS properties, sent with their type.',
  datePurgeNote:
    'ActiveMQ dates a message by the time its sender gave it (JMSTimestamp), not by its arrival: messages sent without one are in no range.',
};

const ARTEMIS: BrokerUi = {
  product: 'Artemis',
  beta: true,
  container: 'Broker',
  subjectLabel: 'Subject (JMSType)',
  subjectColumn: 'Subject',
  propertiesLabel: 'Properties',
  propertiesHint: 'JMS properties, sent with their type.',
  datePurgeNote:
    'Artemis dates a message here by the time its sender gave it (JMSTimestamp), not by its arrival: messages sent without one are in no range.',
};

const QUEUE_STORAGE: BrokerUi = {
  product: 'Azure Queue Storage',
  beta: true,
  container: 'Storage account',
  subjectLabel: 'Subject',
  // Messages have no subject: the column shows the body.
  subjectColumn: 'Body',
  propertiesLabel: 'Properties',
  orderedActionNote:
    'Azure Queue Storage can’t act on a message without receiving the ones ahead of it: they are hidden from their consumers for a few seconds and count one more read. Azure Functions gives up on a message after 5 reads, by default.',
  readRestNote:
    'Azure shows the first 32 visible messages without taking them. To read further, Ridestack receives them and gives them back: each one is hidden from its consumers meanwhile and counts one more read.',
  deliveriesLabel: 'Reads',
};

// A storage account's tab: its message views are its queues' (decision 2A).
const STORAGE: BrokerUi = {
  ...QUEUE_STORAGE,
  product: 'Azure Storage',
};

/** Before connecting, and for anything without wording of its own. */
/** A SQL tab's message tables (lot 6): NServiceBus's, MassTransit's and pgmq's headers and message types. */
const SQL_TABLES: BrokerUi = {
  product: 'the database',
  // The SQL explorer is new: Beta wherever SQL Server or PostgreSQL is named.
  beta: true,
  container: 'Server',
  subjectLabel: 'Message type',
  subjectColumn: 'Type',
  propertiesLabel: 'Headers',
  propertiesHint: 'The framework’s headers, kept as JSON in the table.',
  deliveriesLabel: 'Reads',
};

export const NEUTRAL_UI: BrokerUi = {
  product: 'the broker',
  beta: false,
  container: 'Connection',
  subjectLabel: 'Subject',
  subjectColumn: 'Subject',
  propertiesLabel: 'Application properties',
};

/** A GraphQL API (feature graphql): new, so Beta wherever it is named. */
const GRAPHQL_UI: BrokerUi = { ...NEUTRAL_UI, product: 'the API', beta: true, container: 'API' };

export function brokerUi(kind: BrokerKind | undefined): BrokerUi {
  switch (kind) {
    case 'servicebus':
      return SERVICE_BUS;
    case 'rabbitmq':
      return RABBITMQ;
    case 'activemq':
      return ACTIVEMQ;
    case 'artemis':
      return ARTEMIS;
    case 'queuestorage':
      return QUEUE_STORAGE;
    case 'storage':
      return STORAGE;
    case 'sqlserver':
    case 'postgres':
      return SQL_TABLES;
    case 'graphql':
      return GRAPHQL_UI;
    default:
      return NEUTRAL_UI;
  }
}
