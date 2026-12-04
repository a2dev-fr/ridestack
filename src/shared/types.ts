import type { AppErrorDto } from './errors';
import type { SqlChartSpec } from './sqlChart';
import type { SchemaDiff } from './gqlSchemaDiff';
import type { CoverageData } from './gqlTour';
import type { SqlJoinLabels, SqlJoinMap, SqlValueMap, SqlValueMapEntry, SqlValueMapTarget } from './sqlValueMap';

/** The kind of broker (or storage explorer, or database server) a connection talks to. */
export type BrokerKind = 'servicebus' | 'rabbitmq' | 'activemq' | 'artemis' | 'queuestorage' | 'storage' | SqlEngine | 'graphql';

/** A database server Ridestack explores (feature sql): SQL Server (Azure SQL too) or PostgreSQL. */
export type SqlEngine = 'sqlserver' | 'postgres';

/** Azure Service Bus: a connection string with its SAS key. */
export interface ServiceBusKeySecret {
  broker: 'servicebus';
  auth?: undefined;
  connectionString: string;
  /**
   * A local broker: the Ridestack emulator, which serves its admin API on its
   * AMQP port (Microsoft's emulator uses 5300). Set by main only: checkSecret
   * drops it from what the renderer sends.
   */
  localEmulator?: true;
}

/**
 * Azure Service Bus with a Microsoft Entra ID account (feature `entra`): no key. The account's
 * sign-in stays in main (src/main/azure/entra.ts); this only says which one, and where.
 */
export interface ServiceBusEntraSecret {
  broker: 'servicebus';
  auth: 'entra';
  /** "contoso.servicebus.windows.net" */
  namespace: string;
  /** The namespace's directory, where its tokens come from: an ID or a domain. */
  tenantId: string;
  /** The signed-in account (MSAL's home account ID). */
  accountId: string;
  /** Its user name, shown with the connection ("sam@contoso.com"). */
  username: string;
  /**
   * The namespace's Azure resource ID, when known (picked from the account's list, or its portal
   * page pasted): Ridestack then reads the account's permissions there, and lists through Azure
   * Resource Manager when Service Bus refuses (Reader, the data roles).
   */
  resourceId?: string;
}

/**
 * What an Entra ID account's Azure roles allow on a namespace: commands they don't allow stay,
 * greyed with the role to ask for.
 */
export interface RoleAccess {
  /**
   * Read, purge, move to dead-letter, delete messages: Azure Service Bus Data Receiver. Azure
   * Queue Storage: receive and delete them (Storage Queue Data Message Processor).
   */
  receive: boolean;
  /** Send, resend, resubmit: Azure Service Bus Data Sender (Storage Queue Data Message Sender). */
  send: boolean;
  /** Create, edit and delete entities: Azure Service Bus Data Owner (Storage Queue Data Contributor). */
  manage: boolean;
  /**
   * Where the sidebar and the counts come from: 'serviceBus' is the service's own API (Queue
   * Storage's too), 'resourceManager' Azure Resource Manager.
   */
  listing: 'serviceBus' | 'resourceManager' | 'none';
  /** Queue Storage: emptying a queue (Clear Messages), only Storage Queue Data Contributor. Absent: as `receive`. */
  purge?: boolean;
  /**
   * Queue Storage: making a message received visible again at once (Update Message), only
   * Storage Queue Data Contributor. Without it, read messages come back by themselves.
   */
  giveBack?: boolean;
  /** Queue Storage: the role names to ask for, and what they are on (else Service Bus's). */
  roles?: { receive: string; send: string; manage: string; purge: string; on: string; /** These are a SAS's rights, not an account's roles. */ sas?: boolean };
  /**
   * Azure Storage: Ridestack opens the account with its key, which the roles let it read while no
   * data role covers what it does there (`storageKeyWanted`): everything is allowed.
   */
  viaKey?: boolean;
}

/** A namespace an Entra ID account can see in Azure Resource Manager (the start page's list). */
export interface AzureNamespace {
  name: string;
  fqdn: string;
  resourceId: string;
  location: string;
  sku?: string;
}

/** A storage account with a queue (or blob/table) endpoint, as an Entra ID account sees it. */
export interface AzureStorageAccount {
  name: string;
  /** "https://contosofn.queue.core.windows.net" */
  queueEndpoint: string;
  /** "https://contosofn.blob.core.windows.net" */
  blobEndpoint?: string;
  /** "https://contosofn.table.core.windows.net" */
  tableEndpoint?: string;
  resourceId: string;
  location: string;
  kind?: string;
}

/** An Azure SQL logical server or an Azure Database for PostgreSQL flexible server, and its databases (SQL explorer). */
export interface AzureSqlServer {
  engine: 'sqlserver' | 'postgres';
  name: string;
  /** "contoso.database.windows.net", "contoso.postgres.database.azure.com". */
  fqdn: string;
  resourceId: string;
  location: string;
  /** Its databases, without the system ones (master; azure_maintenance, azure_sys). Undefined: not readable. */
  databases?: string[];
  /** Microsoft Entra ID sign-in: its admin's name, and whether only Entra ID may sign in. */
  entraAdmin?: string;
  entraOnly?: boolean;
  /** false: the server takes no Entra ID sign-in (PostgreSQL's password-only servers). */
  entra?: boolean;
  version?: string;
}

/** A subscription and its Service Bus namespaces (and storage accounts, with Queue Storage; SQL servers, with the SQL explorer). */
export interface AzureSubscription {
  id: string;
  name: string;
  namespaces: AzureNamespace[];
  storageAccounts?: AzureStorageAccount[];
  sqlServers?: AzureSqlServer[];
  /** Why its namespaces couldn't be listed. */
  error?: string;
}

/** A directory the account belongs to, as member or guest. */
export interface AzureDirectory {
  tenantId: string;
  name: string;
  domain?: string;
  subscriptions: AzureSubscription[];
  /** Why it couldn't be read (MFA asked for it, access rules…). */
  error?: string;
  /** Signing in to this directory again would let Ridestack read it (a guest directory asking for MFA). */
  signInNeeded?: boolean;
}

export type ServiceBusSecret = ServiceBusKeySecret | ServiceBusEntraSecret;

/** Whether a secret signs in to Service Bus with Entra ID rather than a key. */
export function isEntraSecret(secret: ConnectionSecret | null | undefined): secret is ServiceBusEntraSecret {
  return secret?.broker === 'servicebus' && secret.auth === 'entra';
}

/**
 * Azure Queue Storage (feature queueStorage): a storage account's connection string (its
 * account key, or a SharedAccessSignature), a SAS URL of its queues, or
 * UseDevelopmentStorage=true (Azurite). See shared/queueStorageConnection.ts.
 */
export interface QueueStorageKeySecret {
  broker: 'queuestorage';
  auth?: undefined;
  connectionString: string;
}

/** Azure Queue Storage with a Microsoft Entra ID account (features entra and queueStorage): no key. */
export interface QueueStorageEntraSecret {
  broker: 'queuestorage';
  auth: 'entra';
  /** "contosofn" */
  account: string;
  /** "https://contosofn.queue.core.windows.net" */
  queueEndpoint: string;
  /** The account's directory, where its tokens come from. */
  tenantId: string;
  /** The signed-in account (MSAL's home account ID). */
  accountId: string;
  /** Its user name ("sam@contoso.com"). */
  username: string;
  /** The storage account's Azure resource ID, when known: Ridestack then reads the roles there. */
  resourceId?: string;
}

export type QueueStorageSecret = QueueStorageKeySecret | QueueStorageEntraSecret;

/**
 * Azure Storage (Blobs & Tables, feature storageExplorer): a storage account's connection
 * string (account key or SAS), a blob/account SAS URL, or UseDevelopmentStorage=true (Azurite).
 */
export interface StorageKeySecret {
  broker: 'storage';
  auth?: undefined;
  connectionString: string;
}

/** Azure Storage (Blobs & Tables) with a Microsoft Entra ID account: no key. */
export interface StorageEntraSecret {
  broker: 'storage';
  auth: 'entra';
  account: string;
  /** "https://contosofn.blob.core.windows.net" */
  blobEndpoint: string;
  /** "https://contosofn.table.core.windows.net" */
  tableEndpoint?: string;
  tenantId: string;
  accountId: string;
  username: string;
  resourceId?: string;
}

export type StorageSecret = StorageKeySecret | StorageEntraSecret;

/** Whether a secret signs in with Entra ID (Service Bus, Queue Storage or Azure Storage): its account, no key. */
export function usesEntra(
  secret: ConnectionSecret | null | undefined,
): secret is ServiceBusEntraSecret | QueueStorageEntraSecret | StorageEntraSecret {
  return (
    (secret?.broker === 'servicebus' || secret?.broker === 'queuestorage' || secret?.broker === 'storage') &&
    secret.auth === 'entra'
  );
}

/** RabbitMQ: the management HTTP API (listing, counts, administration) and AMQP 0-9-1 (messages). */
export interface RabbitMqSecret {
  broker: 'rabbitmq';
  /** e.g. "http://localhost:15672" (https for TLS). */
  managementUrl: string;
  /** e.g. "amqp://localhost:5672" or "amqps://host:5671"; credentials go in the fields below. */
  amqpUrl: string;
  /** Virtual host, "/" by default. */
  vhost: string;
  username: string;
  password: string;
}

/**
 * ActiveMQ Classic ('activemq') or Apache Artemis ('artemis'): AMQP 1.0 for
 * messages, Jolokia (the web console's JMX over HTTP) for listing, counts
 * and administration. Without Jolokia, the queues to show are named here.
 */
export interface ActiveMqSecret {
  broker: 'activemq' | 'artemis';
  /** e.g. "amqp://localhost:5672" or "amqps://host:5671"; credentials go in the fields below. */
  amqpUrl: string;
  username: string;
  password: string;
  /** e.g. "http://localhost:8161/api/jolokia" (Classic) or ".../console/jolokia" (Artemis); empty: AMQP only. */
  jolokiaUrl: string;
  /** The console's own user, when it isn't the AMQP one (empty: the same). */
  jolokiaUsername?: string;
  jolokiaPassword?: string;
  /** AMQP only: the queues to show, one per line or separated by commas. */
  queues?: string;
}

/**
 * What a connection needs, secrets included. It goes from the renderer to
 * main when a connection is saved or used once, and never comes back.
 */
export type ConnectionSecret =
  | ServiceBusSecret
  | RabbitMqSecret
  | ActiveMqSecret
  | QueueStorageSecret
  | StorageSecret
  | SqlServerSecret
  | PostgresSecret
  | GraphqlSecret;

/**
 * The parts of a saved connection's secret that may be shown again to edit
 * it (URLs, user name), never a key or password. Null for a Service Bus or
 * storage connection string, which holds its key; all of an Entra ID one, which holds none.
 */
export type ConnectionDetails =
  | Omit<RabbitMqSecret, 'password'>
  | Omit<ActiveMqSecret, 'password' | 'jolokiaPassword'>
  | ServiceBusEntraSecret
  | QueueStorageEntraSecret
  | StorageEntraSecret
  | Omit<SqlServerSecret, 'password'>
  | Omit<PostgresSecret, 'password' | 'sslKey' | 'sslKeyPassword'>
  | GraphqlDetails
  | null;

/**
 * Identifies an entity of the connected broker. Built and read by the
 * provider in main only: the renderer passes it back as it came.
 */
export type EntityId = string;

/** What an entity can be, for icons, wording and the actions it offers. */
export const ENTITY_KINDS = ['queue', 'topic', 'subscription', 'exchange', 'address'] as const;
export type EntityKind = (typeof ENTITY_KINDS)[number];

/** Message counters of an entity, when the broker gives them. */
export interface EntityCounts {
  active?: number;
  deadLetter?: number;
  /** Service Bus: messages the entity failed to forward (its transfer dead-letter queue). */
  transferDeadLetter?: number;
  scheduled?: number;
}

/** The entity another one belongs to (a subscription's topic). */
export interface EntityParentRef {
  id: EntityId;
  kind: EntityKind;
  name: string;
}

/** An entity as selected, remembered for "Reopen" and shown in titles. */
export interface EntityRef {
  id: EntityId;
  kind: EntityKind;
  name: string;
  parent?: EntityParentRef;
  /** Its messages can be read (Messages tab, purge). */
  browsable: boolean;
  /** Messages can be sent to it. */
  sendable: boolean;
  /** It holds entities of this kind, listed on demand (a topic's subscriptions). */
  childKind?: EntityKind;
  /** Where this entity differs from the broker's capabilities (a RabbitMQ stream reads like a log). */
  capabilities?: EntityCapabilities;
  /** A short description shown next to the name (a RabbitMQ queue type, an exchange type). */
  detail?: string;
  /**
   * Where other entities' failed ('dead-letter') or expired ('expiry')
   * messages go: a RabbitMQ dead-letter exchange's queue, ActiveMQ.DLQ, an
   * Artemis dead-letter address. Its messages count as dead letters.
   */
  role?: 'dead-letter' | 'expiry';
  /** Made by the broker itself (RabbitMQ's amq.* exchanges): folded away in the sidebar. */
  builtIn?: boolean;
  /** What a log keeps ("7 days or 1 GB"), from its retention settings (a RabbitMQ stream). */
  retention?: string;
}

/** An entity as the sidebar lists it. */
export interface EntityNode extends EntityRef {
  counts?: EntityCounts;
}

/** A group of top-level entities in the sidebar, all of one kind. */
export interface EntitySection {
  kind: EntityKind;
  label: string;
}

/** Fields of the send form besides the body and the application properties. */
export type SendField =
  | 'messageId'
  | 'sessionId'
  | 'subject'
  | 'contentType'
  | 'correlationId'
  | 'replyTo'
  | 'to'
  | 'partitionKey'
  | 'timeToLive'
  /** Azure Queue Storage: the body stored in Base64 (Azure Functions) or as text (SendMessageRequest.encoding). */
  | 'encoding';

/**
 * What the connected broker can do. The interface hides or disables the rest;
 * this is combined with the user's interface settings, never stored with them.
 */
export interface BrokerCapabilities {
  /**
   * How messages are read: 'peek' leaves them untouched; 'snapshot' takes the
   * first ones and hands them back at once (consumers miss them meanwhile and
   * get them back marked redelivered), so the interface warns first.
   */
  browse: 'peek' | 'snapshot';
  /** Reading goes on past the first page ("Load more", "Load all"). */
  paging: boolean;
  liveTail: boolean;
  /** Messages carry a broker position (the # column). */
  positions: boolean;
  /** Where enqueued times come from; 'none' hides the timeline and the date filter. */
  enqueuedTime: 'broker' | 'sender' | 'none';
  /** Each entity has a dead-letter queue of its own (a Dead-letter tab), or none. */
  deadLetter: 'subqueue' | 'none';
  /**
   * Each entity also has a transfer dead-letter queue (Service Bus): where it
   * puts the messages it failed to forward. Read with `deadLetter` and
   * `transfer` (the Transfer dead-letter tab); it is a dead-letter queue too.
   * Counted in `EntityCounts.transferDeadLetter`, a column and a health tile
   * of the sidebar.
   */
  transferDeadLetter?: boolean;
  /** Scheduled and deferred messages: their count, the State column, "Cancel scheduled". */
  scheduledMessages: boolean;
  sessions: boolean;
  /** Deliveries are counted (Deliveries column). */
  deliveryCount: boolean;
  actions: {
    delete: boolean;
    deadLetter: boolean;
    resubmit: boolean;
    cancelScheduled: boolean;
    /** Active messages can be moved: sent to an entity, then taken out (MessageActionRequest.destination). */
    move?: boolean;
  };
  /**
   * A resubmit can change what it sends (MessageActionRequest.resubmit): the
   * same edits on every copy, new message ids. Elsewhere it sends the dead
   * letters as they are, and only copies (sendMessages) can be changed.
   */
  resubmitEdits?: boolean;
  /** A message can be sent to be enqueued at a given time (scheduleMessage), then cancelled (Service Bus). */
  schedule?: boolean;
  purge: { full: boolean; byDate: boolean };
  /** Kinds of entity that can be created, edited and deleted. */
  manage: { create: EntityKind[]; edit: EntityKind[]; delete: EntityKind[] };
  /**
   * A tab listing what routes messages to entities of these kinds: Service
   * Bus subscription rules, or RabbitMQ bindings.
   */
  routing: { tab: 'rules' | 'bindings'; kinds: EntityKind[] } | null;
  /** The configuration (entities, settings, rules) can be exported and imported. */
  configExport: boolean;
  sendFields: SendField[];
  /** Application properties keep their int / long / double / timestamp types. */
  typedProperties: boolean;
  /**
   * The Service Bus namespace's tier, when it could be read (not on the
   * emulators, nor without the Manage right): what can be created depends on it.
   */
  tier?: 'Basic' | 'Standard' | 'Premium';
  /**
   * An Entra ID connection: what the account's Azure roles allow, when they could be read.
   * Commands they don't allow are greyed with the role to ask for (useAllowed).
   */
  access?: RoleAccess;
  /**
   * The queues shown are the ones the user named (ActiveMQ or Artemis
   * without its console): "Pin a queue" and "Unpin" (changePinnedQueues).
   */
  pinQueues?: boolean;
  /**
   * The entity's messages aren't read, and why (a RabbitMQ quorum queue
   * before 4.3): the list shows the reason instead.
   */
  readRefused?: string;
  /**
   * The reading starts where asked: the first or the latest messages, a time
   * or an offset (a RabbitMQ stream). See StreamStart.
   */
  readFrom?: boolean;
  /**
   * The broker counts what is published to and consumed from a queue: where
   * messages carry no arrival time, Activity shows these rates (getRates).
   */
  rates?: boolean;
  /**
   * The broker shows only this many messages without taking them (Azure Queue Storage: the
   * first 32 visible, with no way further): the list ends there and says why.
   */
  peekLimit?: number;
  /**
   * Past `peekLimit`, the rest is read by receiving the messages and giving them back, `max` at
   * most (PeekOptions.rest): each one is hidden from its consumers meanwhile and counts one more
   * delivery, so the window asks first, as for a snapshot.
   */
  readRest?: { max: number };
  /** False: messages carry no application properties or headers (Queue Storage); their tabs and fields go. */
  applicationProperties?: false;
  /** False: no Activity tab, though messages have an arrival time (a scan would stop at `peekLimit`). */
  timeline?: false;
  /**
   * How the window lists every parent's children in the background (a
   * topic's subscriptions, which the totals, health tiles and filter need):
   * `concurrent` lists at a time, once the parent's own section is listed
   * ('section') or the whole listing ('all'). Without it: 4 at a time, after
   * the whole listing.
   */
  childListing?: { concurrent: number; waitFor: 'section' | 'all' };
}

/**
 * A queue's traffic as the broker counts it (RabbitMQ's management API), for
 * the Activity tab where messages carry no arrival time.
 */
export interface EntityRates {
  /** Seconds per step. */
  step: number;
  /** One per step, oldest first: messages published to it and consumed from it during the step ending at `at` (ms). */
  samples: { at: number; published: number; consumed: number }[];
  /** Messages per second now. */
  publishRate: number;
  consumeRate: number;
  waiting?: number;
  consumers?: number;
  /** False when the broker gave no counts for it (statistics off, or nothing ever moved): the samples are all 0. */
  counted: boolean;
}

/** Where the reading of a log starts (BrokerCapabilities.readFrom). */
export type StreamStart =
  | { from: 'first' }
  | { from: 'last' }
  | { from: 'time'; at: number }
  | { from: 'offset'; offset: number };

/** The capabilities an entity can override. */
export type EntityCapabilities = Partial<
  Pick<
    BrokerCapabilities,
    'browse' | 'paging' | 'liveTail' | 'positions' | 'enqueuedTime' | 'deadLetter' | 'actions' | 'purge' | 'readRefused' | 'readFrom'
  >
>;

/** What the renderer needs to know about the connected broker. */
export interface BrokerInfo {
  broker: BrokerKind;
  /** Top-level sections of the sidebar, in order. */
  sections: EntitySection[];
  capabilities: BrokerCapabilities;
  /** What the broker says of itself, for the tab's card and the status bar. */
  about?: BrokerAbout;
}

/** The connected broker, as the tab's card describes it. No secret. */
export interface BrokerAbout {
  /** "4.4.1"; absent when the broker doesn't say (Service Bus). */
  version?: string;
  /** The user name, or the key name, the connection signs in with. */
  user?: string;
  /** Where it connects ("Messages", "amqp://localhost:5672"). */
  endpoints: { label: string; value: string }[];
  /** The broker's own web console ("management UI"), opened from the broker menu. */
  console?: { label: string; url: string };
}

export type MessageState = 'active' | 'deferred' | 'scheduled';

/**
 * AMQP type an application property is sent as. JavaScript has one number
 * type, so without it every positive integer would go out as an unsigned int
 * and a .NET consumer's `(int)props["x"]` would throw. 'datetime' values are
 * ISO-8601 strings and go out as AMQP timestamps.
 */
export type PropertyType = 'string' | 'int' | 'long' | 'double' | 'boolean' | 'datetime' | 'null';

export interface MessageDto {
  /**
   * Identifies the message within its entity, as the provider tells it apart
   * (a Service Bus sequence number, a broker message id…): the row id in
   * lists, and how bulk actions name their targets.
   */
  key: string;
  messageId?: string;
  sessionId?: string;
  /** Position the broker gives the message (Service Bus sequence number, stream offset), if any. */
  sequenceNumber?: number;
  subject?: string;
  /**
   * The body exactly as stored: its UTF-8 text when the bytes are valid UTF-8
   * (JSON included, unparsed), a Uint8Array when they aren't, or the value of
   * an AMQP value/sequence body. See shared/messageBody.ts.
   */
  body: unknown;
  /** Application properties; timestamps are ISO-8601 strings (see propertyTypes). */
  properties?: Record<string, unknown>;
  /** AMQP type of each application property, as far as it can be told (see shared/properties.ts). */
  propertyTypes?: Record<string, PropertyType>;
  enqueuedTimeUtc?: string;
  // System properties (broker-set or sender-set), shown on demand.
  state?: MessageState;
  correlationId?: string;
  contentType?: string;
  replyTo?: string;
  to?: string;
  partitionKey?: string;
  deliveryCount?: number;
  timeToLiveMs?: number;
  expiresAtUtc?: string;
  scheduledEnqueueTimeUtc?: string;
  deadLetterReason?: string;
  deadLetterErrorDescription?: string;
  deadLetterSource?: string;
  /** Delivered before and handed back (the broker says so, without a count). */
  redelivered?: boolean;
  /** Further broker-specific properties, shown as they are (routing key, x-death…). */
  system?: Record<string, string | number | boolean>;
  /** Its JMS headers (ActiveMQ, Artemis); the rest of them are the fields above. */
  jms?: JmsHeaders;
  /**
   * Azure Queue Storage: the body was stored in Base64 and is shown decoded; `stored` is the
   * text as Azure keeps it ("Show as stored"). A copy is sent in the same encoding.
   */
  storedAs?: 'base64' | 'text';
  stored?: string;
}

export type JmsDestinationKind = 'queue' | 'topic' | 'temporary queue' | 'temporary topic';

/**
 * The JMS headers of a message, as a JMS client maps them from AMQP 1.0
 * (design D18). JMSMessageID, JMSCorrelationID, JMSType (the subject),
 * JMSDestination (to), JMSReplyTo, JMSTimestamp (creation time) and
 * JMSExpiration are the message's own fields.
 */
export interface JmsHeaders {
  /** header.durable: PERSISTENT, else NON_PERSISTENT. */
  persistent: boolean;
  /** header.priority; absent: 4, the JMS default. */
  priority?: number;
  /** header.delivery-count, the earlier failed deliveries: JMSRedelivered when above 0, JMSXDeliveryCount is it + 1. */
  deliveryCount: number;
  /** x-opt-jms-dest and x-opt-jms-reply-to: what kind of destination `to` and `replyTo` name. */
  destinationKind?: JmsDestinationKind;
  replyToKind?: JmsDestinationKind;
  /** x-opt-jms-type, where older clients put JMSType (newer ones use the subject). */
  legacyType?: string;
  groupId?: string;
  groupSeq?: number;
  userId?: string;
  /** x-opt-jms-msg-type, as the JMS message class ("TextMessage"). */
  messageType?: string;
}

/**
 * What a bulk message operation does to each targeted message. 'move' sends
 * a copy of an active message to `destination`, then takes it out.
 */
export type MessageAction = 'delete' | 'deadLetter' | 'resubmit' | 'cancelScheduled' | 'move';

export interface MessageActionRequest {
  target: EntityId;
  deadLetter: boolean;
  /** With `deadLetter`: the transfer dead-letter queue (capabilities.transferDeadLetter). */
  transfer?: boolean;
  action: MessageAction;
  /** The messages to act on (by MessageDto.key), with their state as read. */
  items: { key: string; state?: MessageState }[];
  /** With 'resubmit' or 'move', where the broker can (capabilities.resubmitEdits): how the copies differ. */
  resubmit?: ResubmitOptions;
  /** With 'move': where the copies go (a sendable entity). */
  destination?: EntityId;
}

/** Where a change goes on each copy: a JSON field of the body, an application property, a system field. */
export type EditScope = 'body' | 'app' | 'system';

/** The sender-set fields a resend can change on every copy (the message id has its own choice). */
export type EditableSystemField =
  | 'subject'
  | 'contentType'
  | 'correlationId'
  | 'sessionId'
  | 'partitionKey'
  | 'to'
  | 'replyTo'
  | 'timeToLive';

/**
 * One change made to every copy a resend or a resubmit sends (see
 * shared/messageEdits.ts): a field of a JSON body, an application property or
 * a system field.
 */
export interface MessageEdit {
  scope: EditScope;
  /** The application property, or the system field (EditableSystemField); empty for the body. */
  name: string;
  /** Body: the member names leading to the field, from the top-level object. */
  path?: string[];
  op: 'set' | 'remove';
  /**
   * What to set. Body: a JSON value as written (`"PENDING"`, `0`, `true`),
   * replacing the old one's text. Application property: text read as `type`.
   * System field: its text; timeToLive in milliseconds.
   */
  value?: string;
  /** Application property: its AMQP type. */
  type?: PropertyType;
  /**
   * The copies that lack the field or property get it too. A body field is
   * added only where the object holding it exists.
   */
  addMissing?: boolean;
}

/** How a resubmit's copies differ from the dead letters (capabilities.resubmitEdits). */
export interface ResubmitOptions {
  edits?: MessageEdit[];
  /** Every copy gets a new message id; the original one is kept as OriginalMessageId. */
  newMessageIds?: boolean;
}

export interface MessageActionResult {
  done: number;
  requested: number;
  cancelled: boolean;
  /** Stopped before reaching every message (lock budget); running it again continues. */
  incomplete?: boolean;
}

export type EntityStatus = 'Active' | 'Disabled' | 'SendDisabled' | 'ReceiveDisabled';

export type ServiceBusEntityKind = 'queue' | 'topic' | 'subscription';

/**
 * Editable settings of a Service Bus queue, topic or subscription. Durations
 * are ISO-8601 (e.g. "PT1M", "P14D"). Fields that don't apply to a kind are
 * ignored.
 */
export interface ServiceBusEntityConfig {
  kind: ServiceBusEntityKind;
  name: string;
  /** Subscriptions only. */
  topicName?: string;
  status?: EntityStatus;
  lockDuration?: string;
  maxDeliveryCount?: number;
  defaultMessageTimeToLive?: string;
  autoDeleteOnIdle?: string;
  deadLetteringOnMessageExpiration?: boolean;
  deadLetteringOnFilterEvaluationExceptions?: boolean;
  /** Fixed at creation. */
  requiresSession?: boolean;
  /** Fixed at creation. */
  enablePartitioning?: boolean;
  /** Fixed at creation. */
  requiresDuplicateDetection?: boolean;
  duplicateDetectionHistoryTimeWindow?: string;
  maxSizeInMegabytes?: number;
  supportOrdering?: boolean;
  enableBatchedOperations?: boolean;
  forwardTo?: string;
  forwardDeadLetteredMessagesTo?: string;
  /** Free text kept on the entity (the service's user metadata, 1,024 bytes at most); "" clears it on an update. */
  userMetadata?: string;
  /**
   * Queues and topics: the largest message, in KB. Set on Premium (1,024 to
   * 102,400); absent or 256 on Basic and Standard. Left out of exports.
   */
  maxMessageSizeInKilobytes?: number;
  /** Queues and topics: messages kept in memory before being stored (not on Premium). */
  enableExpress?: boolean;
  /**
   * Subscriptions, at creation only: the rule it starts with, created in the
   * same call, in place of the catch-all $Default.
   */
  rule?: RuleInfo;
}

export type RabbitMqQueueType = 'classic' | 'quorum' | 'stream';

/** A RabbitMQ queue as created or shown (its arguments are fixed at creation). */
export interface RabbitMqQueueConfig {
  broker: 'rabbitmq';
  kind: 'queue';
  name: string;
  queueType: RabbitMqQueueType;
  durable: boolean;
  autoDelete?: boolean;
  /** x-dead-letter-exchange / x-dead-letter-routing-key. */
  deadLetterExchange?: string;
  deadLetterRoutingKey?: string;
  /** x-message-ttl, in ms. */
  messageTtlMs?: number;
  /** x-max-length. */
  maxLength?: number;
  /** x-delivery-limit (quorum queues). */
  deliveryLimit?: number;
}

/** A RabbitMQ exchange as created or shown. */
export interface RabbitMqExchangeConfig {
  broker: 'rabbitmq';
  kind: 'exchange';
  name: string;
  /** direct, fanout, topic, headers, or a plugin's type. */
  exchangeType: string;
  durable: boolean;
  autoDelete?: boolean;
  internal?: boolean;
}

/** An ActiveMQ Classic queue or topic: only a name. */
export interface ActiveMqDestinationConfig {
  broker: 'activemq';
  kind: 'queue' | 'topic';
  name: string;
}

export type ArtemisRoutingType = 'anycast' | 'multicast';

/** An Artemis queue, on its address (created with the queue when missing). */
export interface ArtemisQueueConfig {
  broker: 'artemis';
  kind: 'queue';
  name: string;
  address: string;
  routingType: ArtemisRoutingType;
  durable: boolean;
  /** Only messages matching this filter (a JMS selector) reach the queue. */
  filter?: string;
  /** -1: unlimited. */
  maxConsumers?: number;
}

/** An Artemis address: where messages are sent, routed to its queues. */
export interface ArtemisAddressConfig {
  broker: 'artemis';
  kind: 'address';
  name: string;
  routingTypes: ArtemisRoutingType[];
}

/** An Azure Queue Storage queue: a name, and the metadata Azure keeps with it. */
export interface QueueStorageQueueConfig {
  broker: 'queuestorage';
  kind: 'queue';
  name: string;
  metadata?: Record<string, string>;
}

/** Settings of an entity, in the shape of its broker. */
export type EntityConfig =
  | ServiceBusEntityConfig
  | RabbitMqQueueConfig
  | RabbitMqExchangeConfig
  | ActiveMqDestinationConfig
  | ArtemisQueueConfig
  | ArtemisAddressConfig
  | QueueStorageQueueConfig;

/** A RabbitMQ binding: messages published to `source` with a matching key reach `destination`. */
export interface BindingInfo {
  /** Exchange the messages are published to. */
  source: string;
  destination: string;
  destinationType: 'queue' | 'exchange';
  routingKey: string;
  /** Header arguments (headers exchanges), as given by the broker. */
  arguments?: Record<string, string | number | boolean>;
  /** Identifies the binding for deletion (the management API's properties key). */
  key: string;
}

export type RuleFilter =
  | {
      type: 'sql';
      sqlExpression: string;
      /** Values of the expression's parameters, keyed "@name". */
      sqlParameters?: Record<string, string | number | boolean>;
    }
  | {
      type: 'correlation';
      correlationId?: string;
      messageId?: string;
      to?: string;
      replyTo?: string;
      subject?: string;
      sessionId?: string;
      replyToSessionId?: string;
      contentType?: string;
      applicationProperties?: Record<string, string | number | boolean>;
    };

export interface RuleInfo {
  name: string;
  filter: RuleFilter;
  /** SQL action expression, if any (e.g. "SET priority = 'high'"). */
  action?: string;
  /** Values of the action's parameters, keyed "@name". */
  actionParameters?: Record<string, string | number | boolean>;
}

/** Namespace configuration as exported/imported (no messages, no secrets). */
export interface NamespaceExport {
  version: 1;
  exportedAt: string;
  namespace?: string;
  queues: ServiceBusEntityConfig[];
  topics: (ServiceBusEntityConfig & { subscriptions: (ServiceBusEntityConfig & { rules: RuleInfo[] })[] })[];
}

/**
 * A RabbitMQ virtual host's definitions, in the shape its management API
 * exports and imports them (/api/definitions/{vhost}): queues, exchanges,
 * bindings and policies. Ridestack leaves out the runtime parameters
 * (shovels, federation upstreams), whose URIs can hold passwords.
 */
export interface RabbitMqDefinitions {
  rabbitmq_version?: string;
  /** Ridestack's mark: when and from which virtual host (RabbitMQ ignores these keys). */
  exported_at?: string;
  vhost?: string;
  queues: { name: string; durable?: boolean; auto_delete?: boolean; arguments?: Record<string, unknown> }[];
  exchanges: { name: string; type: string; durable?: boolean; auto_delete?: boolean; internal?: boolean; arguments?: Record<string, unknown> }[];
  bindings: {
    source: string;
    destination: string;
    destination_type: 'queue' | 'exchange';
    routing_key: string;
    arguments?: Record<string, unknown>;
  }[];
  policies?: { name: string; pattern: string; 'apply-to'?: string; definition: Record<string, unknown>; priority?: number }[];
}

/** A broker's configuration as Ridestack exports and imports it (capabilities.configExport). */
export type ConfigExport = NamespaceExport | RabbitMqDefinitions;

export interface ImportReport {
  created: string[];
  skipped: string[];
  failed: { name: string; error: string }[];
}

export interface PeekOptions {
  deadLetter?: boolean;
  /** With `deadLetter`: the transfer dead-letter queue (capabilities.transferDeadLetter). */
  transfer?: boolean;
  /** Where to read from: a MessagePage.next as it came; absent = the start. */
  from?: string;
  /**
   * Properties only (AI assistants' scans: dead-letter reasons, counts). A
   * provider whose broker can leave bodies out asks it to (Service Bus);
   * the others may still send them.
   */
  withoutBody?: boolean;
  /**
   * Past capabilities.peekLimit: the first messages and the rest, received and given back
   * (capabilities.readRest). Only from the user's click, never for AI assistants.
   */
  rest?: { max: number };
}

/** Messages read in one go, and where the next read starts (absent: nowhere further). */
export interface MessagePage {
  items: MessageDto[];
  next?: string;
}

export interface MessageStreamOptions {
  deadLetter?: boolean;
  /** With `deadLetter`: the transfer dead-letter queue (capabilities.transferDeadLetter). */
  transfer?: boolean;
  /** Where to start reading: a MessagePage.next as it came; absent = the start. */
  from?: string;
  /** Per-peek batch size; main clamps to 10..250, default 100. */
  batchSize?: number;
  /** false = end when drained (load-all); true = keep tailing (live). */
  follow?: boolean;
  /** Idle poll interval while following; main clamps to 500..60000, default 2000. */
  intervalMs?: number;
  /** Entity-counts push throttle; main clamps to 2000..10000, default 3000. */
  countsIntervalMs?: number;
  /**
   * Items only carry `key`, `sequenceNumber` and `enqueuedTimeUtc` (bodies are
   * left out at the source): for counting messages, not displaying them.
   */
  metadataOnly?: boolean;
}

export type MessageStreamPhase = 'catchup' | 'tail';

export interface MessageStreamBatch {
  requestId: string;
  /** Empty exactly once per follow-stream: the catchup→tail transition marker. */
  items: MessageDto[];
  phase: MessageStreamPhase;
  /** Where reading continues after this batch (for a later page or stream). */
  next?: string;
}

export interface MessageStreamEnd {
  requestId: string;
  error?: string;
  /** The same error, classified. */
  failure?: AppErrorDto;
  cancelled?: boolean;
  /** follow=false stream exhausted the backlog. */
  drained?: boolean;
}

/** The streamed entity with fresh counts, pushed alongside its messages. */
export interface MessageStreamCounts {
  requestId: string;
  entity: EntityNode;
}

/**
 * One check of a connection being added or edited, run while typing:
 * 'login' (Service Bus namespace, RabbitMQ management API), 'messages' (the
 * AMQP connection), 'console' (ActiveMQ's Jolokia), 'inventory' (what it holds).
 */
export type ConnectionCheckStep = 'login' | 'messages' | 'console' | 'inventory';

export interface ConnectionCheck {
  step: ConnectionCheckStep;
  /** 'warn': works, with something to know (no console: AMQP only…). */
  state: 'ok' | 'fail' | 'warn';
  title: string;
  detail?: string;
  /** A field value that may fix it ("Try amqps://host:5671"). */
  fix?: { label: string; field: 'amqpUrl' | 'managementUrl' | 'jolokiaUrl'; value: string };
  /** A command to copy (rabbitmqctl…). */
  command?: string;
}

/** What a server said when asked which broker it is (an AMQP address pasted on the start page). */
export interface ProbeResult {
  /** Who answered; absent when it couldn't be told (an AMQP 1.0 broker that wants a login first). */
  broker?: BrokerKind;
  /** As the server names itself ("RabbitMQ", "apache-activemq-artemis"…). */
  product?: string;
  version?: string;
  protocol?: 'AMQP 0-9-1' | 'AMQP 1.0';
  /** RabbitMQ's management API, found where it usually is. */
  managementUrl?: string;
  /** ActiveMQ's or Artemis's console (Jolokia), found where it usually is. */
  consoleUrl?: string;
  /** Nothing usable answered: why, for the user. */
  error?: string;
}

export type ConnectResult =
  | {
      ok: true;
      /** e.g. "contoso" for contoso.servicebus.windows.net */
      namespace: string | null;
      info: BrokerInfo;
    }
  | { ok: false; error: string; failure?: AppErrorDto };

/** Fluent palette colours an environment can take (tag, and the top bar once connected). */
export const ENVIRONMENT_COLORS = [
  'red',
  'darkOrange',
  'marigold',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
  'brown',
  'platinum',
] as const;
export type EnvironmentColor = (typeof ENVIRONMENT_COLORS)[number];

/** The built-in environment: always there, only its colour changes. */
export const PROD_ENVIRONMENT_ID = 'prod';

/** Built in too: DEV, the usual tag of development namespaces, and of every local broker; no name to type by default. */
export const DEV_ENVIRONMENT_ID = 'dev';

/**
 * What Ridestack may change on an environment's connections (Settings ›
 * Environments). Browsing, peeking, searching and exporting are always
 * allowed. 'messages' adds sending and resending, the actions on selected
 * messages (resubmit, move to dead-letter, delete, cancel) and purges; 'all'
 * adds creating, editing and deleting entities, rules and bindings, and
 * importing a namespace. Main refuses what the level locks.
 */
export type AllowLevel = 'read' | 'messages' | 'all';

/** The rules of an environment, or of the connections without one. */
export interface EnvironmentRules {
  allow: AllowLevel;
  /**
   * Purges, deletes, moves to dead-letter and resubmits on its connections
   * ask to type the entity's name first. On for PROD unless turned off.
   */
  confirm: boolean;
}

/**
 * A tag for saved connections (PROD, or one the user created), so the
 * namespace's environment shows on the start page and in the top bar, and
 * its rules apply to their tabs.
 */
export interface ConnectionEnvironment extends EnvironmentRules {
  id: string;
  name: string;
  color: EnvironmentColor;
  /** How its tabs look once connected (Settings › Environments). Left out: the app's theme. */
  theme?: EnvironmentTheme;
}

/** An environment tab's mode: the app's, light, dark, or Windows' own. */
export type EnvironmentThemeMode = 'app' | 'light' | 'dark' | 'system';

/**
 * An environment's own theme (shared/environmentTheme.ts): its tabs, their
 * dialogs and toasts, and the status bar while one is shown; the title bar
 * and the start page keep the app's.
 */
export interface EnvironmentTheme {
  mode: EnvironmentThemeMode;
  /** 'app': the app's accent; 'environment': the environment's colour; else a colour "#rrggbb". */
  accent: string;
}

/** A new environment has no id; PROD keeps its name whatever is given. */
export type ConnectionEnvironmentInput = {
  id?: string;
  name: string;
  color: EnvironmentColor;
  /** Left out: kept as it is (off for a new environment). */
  confirm?: boolean;
  /** Left out: kept as it is ('all' for a new environment). */
  allow?: AllowLevel;
  /** Left out: kept as it is (the app's for a new environment). null: back to the app's. */
  theme?: EnvironmentTheme | null;
};

/** The entity last opened with a saved connection, reopened from the start page. */
export type LastEntity = EntityRef;

/**
 * A saved connection as the renderer sees it. The connection string holds the
 * SAS key, so it stays in main: the renderer connects by id.
 */
export interface SavedConnection {
  id: string;
  label: string;
  broker: BrokerKind;
  /** Where it connects, without secrets: "contoso.servicebus.windows.net", "rabbit.example.com:5671". */
  endpoint?: string;
  /** A SQL connection's database (none: the server's default), to tell a server's saved databases apart. */
  database?: string;
  /** Stored encrypted by another Windows user or machine: re-enter it. */
  unreadable?: boolean;
  /** Id of its environment. */
  environment?: string;
  /** Shown as a card at the top of the start page. */
  pinned?: boolean;
  /** Last successful connection, in ms since the epoch. */
  lastUsedAt?: number;
  lastEntity?: LastEntity;
  /** A local broker: Ridestack runs its emulator (Service Bus). */
  local?: LocalBrokerInfo;
  /** Signs in with this Microsoft Entra ID account (no key): its ID and user name. */
  account?: { id: string; username: string };
}

/** A Microsoft Entra ID account signed in to Ridestack (Settings › Azure accounts). */
export interface EntraAccount {
  /** MSAL's home account ID: what a connection names it by. */
  id: string;
  /** "sam@contoso.com" */
  username: string;
  name?: string;
  /** Its own directory's ID. */
  homeTenantId: string;
  /** Microsoft asked for a new sign-in (expired, MFA, password changed). */
  signInNeeded: boolean;
}

/** The accounts main holds, and whether a sign-in waits in the browser. */
export interface EntraState {
  /** False in a build whose app registration isn't set (ENTRA_CLIENT_ID empty). */
  configured: boolean;
  accounts: EntraAccount[];
  signingIn: boolean;
}

/** What a local broker does when Ridestack closes. */
export type LocalBrokerOnQuit = 'stop' | 'keep';

/** Who can connect: this computer only (127.0.0.1), or Docker containers and other computers too. */
export type LocalBrokerNetwork = 'local' | 'all';

export type LocalBrokerRight = 'Manage' | 'Send' | 'Listen';

/** An access key of a local broker, as the renderer sees it: never the key itself, except the public one. */
export interface LocalBrokerKey {
  name: string;
  rights: LocalBrokerRight[];
  /** RootManageSharedAccessKey, whose key (SAS_KEY_VALUE) is public. */
  builtIn?: boolean;
}

/** Where a local broker's queues and topics came from. */
export type LocalBrokerSource =
  | { kind: 'empty' }
  | { kind: 'copy'; connectionId: string; label: string; at: number }
  | { kind: 'file'; fileName: string; at: number };

/** The settings of a local broker that can change after it is created. */
export interface LocalBrokerSettings {
  port: number;
  onQuit: LocalBrokerOnQuit;
  startWithApp: boolean;
  network: LocalBrokerNetwork;
  /** Refuse wrong keys, as Azure does (off: any key works). */
  checkKeys: boolean;
  /** Create a queue the first time an app names it. */
  autoCreate: boolean;
  /** Also serve AMQPS, HTTPS and WSS, on tlsPort. */
  tls: boolean;
}

export interface LocalBrokerInfo extends LocalBrokerSettings {
  source: LocalBrokerSource;
  keys: LocalBrokerKey[];
  /** The broker's folder (messages, log, certificate). */
  dataDir: string;
  tlsPort: number;
  /** What a tab last counted on it, shown on its card even while it is stopped. */
  counts?: LocalBrokerCounts;
}

/** Queues, topics and messages a tab counted on a local broker, and when. */
export interface LocalBrokerCounts {
  queues: number;
  topics: number;
  messages: number;
  at: number;
}

export type LocalBrokerState = 'stopped' | 'starting' | 'running' | 'stopping' | 'failed';

export type LocalBrokerProblem =
  | { kind: 'portInUse'; port: number; suggestion?: number }
  | { kind: 'crashed'; at: number; lines: string[] }
  | { kind: 'missing' }
  | { kind: 'other'; message: string };

/** A local broker's process, as it is now. */
export interface LocalBrokerStatus {
  id: string;
  state: LocalBrokerState;
  /** When it started (ms), while it runs. */
  since?: number;
  /** Kept running while Ridestack was closed, found again at start. */
  adopted?: boolean;
  problem?: LocalBrokerProblem;
}

/** Whether this build carries the emulator. */
export interface LocalEmulatorInfo {
  available: boolean;
  /** "0.4.0" */
  version?: string;
}

export interface LocalBrokerCreateInput {
  label: string;
  source: 'empty' | 'copy' | 'file';
  /** Saved connection (Service Bus) to copy, for 'copy'. */
  copyFrom?: string;
  /** Also copy queue messages (peeked, up to LOCAL_COPY_MESSAGES each); refused from PROD. */
  copyMessages?: boolean;
  /** The definition file, for 'file' (a namespace export). */
  definition?: NamespaceExport;
  fileName?: string;
  port: number;
  onQuit: LocalBrokerOnQuit;
  autoCreate: boolean;
}

/** Messages copied per queue at most when a local broker copies a saved connection. */
export const LOCAL_COPY_MESSAGES = 100;

export type LocalSetupStep = 'start' | 'read' | 'create' | 'messages' | 'connect';

/** How the setting up of a new local broker goes, step by step. */
export interface LocalSetupProgress {
  id: string;
  step: LocalSetupStep;
  /** Steps finished, with how long each took (ms). */
  finished: Partial<Record<LocalSetupStep, number>>;
  /** Of the current step (entities created, queues copied). */
  done?: number;
  total?: number;
  /** What the current step is on ("topic orders-topic"). */
  detail?: string;
  /** What was read from the copied connection or the file. */
  read?: { queues: number; topics: number; subscriptions: number; rules: number };
  /** The setup failed: why. */
  error?: string;
}

/** What the tray icon's menu asks the window to do. */
export type TrayCommand =
  | { kind: 'open'; connectionId: string }
  | { kind: 'newLocalBroker' }
  | { kind: 'settings' };

export type SavedConnectionInput = {
  id?: string;
  label: string;
  /** Required for a new connection; left out when editing, the saved one is kept. */
  secret?: ConnectionSecret;
  /** Environment id. Left out: the saved value is kept. null: no environment. */
  environment?: string | null;
  /** Left out: the saved value is kept. */
  pinned?: boolean;
  /** A GraphQL API from the gate (feature graphql): main takes its secret from the draft it holds, never from the window. */
  graphqlDraft?: string;
};

/** Start-page details of a saved connection; fields left out are kept, null clears. */
export interface ConnectionMetaPatch {
  pinned?: boolean;
  /** Environment id; null: no environment. */
  environment?: string | null;
  lastEntity?: LastEntity | null;
}

export interface SendMessageRequest {
  /** A sendable entity (see EntityRef.sendable). */
  destination: EntityId;
  /** Text is sent as its UTF-8 bytes, exactly; a Uint8Array as raw bytes. Never JSON-encoded. */
  body: string | Uint8Array;
  applicationProperties?: Record<string, unknown>;
  /** Per-property AMQP type; a property without one is typed from its value. */
  applicationPropertyTypes?: Record<string, PropertyType>;
  messageId?: string;
  sessionId?: string;
  subject?: string;
  contentType?: string;
  correlationId?: string;
  timeToLive?: number;
  replyTo?: string;
  to?: string;
  partitionKey?: string;
  /** Artemis, an address with both routing types: a copy to each multicast queue, or one anycast queue. */
  routingType?: 'anycast' | 'multicast';
  /** Azure Queue Storage: the body stored in Base64 or as text; absent, as the destination's messages are. */
  encoding?: 'base64' | 'text';
}

/** Where copies can go on another saved connection: its sendable entities, by section. */
export interface OtherDestinations {
  broker: BrokerKind;
  groups: { kind: EntityKind; label: string; names: string[] }[];
}

/** Outcome of a batch send: messages 1..sent went out; `error` is why it stopped there. */
export interface SendMessagesResult {
  sent: number;
  error?: string;
}

/**
 * A message the Composer keeps for a connection: the last ones sent (Start
 * from › Recent) or a named template. Kept by main in the data folder,
 * encrypted where the OS can; never sent anywhere.
 */
export interface ComposerEntry {
  /** A template's id; absent for a recent message. */
  id?: string;
  /** A template's name. */
  name?: string;
  /** When it was sent or saved (ISO-8601). */
  at: string;
  /** Where it went, or goes. */
  kind: EntityKind;
  destination: string;
  message: MessageFile;
}

export interface ComposerLibrary {
  /** The last messages sent from this connection, newest first. */
  recent: ComposerEntry[];
  templates: ComposerEntry[];
}

/** The Composer's library of the tab's connection (recent messages, templates). */
export interface ComposerLibraryApi {
  composerLibrary(): Promise<ComposerLibrary>;
  /** Remembers a message just sent (the last ten are kept). */
  composerRecordSent(entry: Omit<ComposerEntry, 'id' | 'name' | 'at'>): Promise<void>;
  /** Saves a template; one with the same name is replaced. Resolves with the library. */
  composerSaveTemplate(entry: Omit<ComposerEntry, 'id' | 'at'> & { name: string }): Promise<ComposerLibrary>;
  composerDeleteTemplate(id: string): Promise<ComposerLibrary>;
}

/**
 * How a MessageFile stores its body: 'json' = a JSON value whose compact
 * serialization is the body; 'text' = the body text verbatim; 'base64' = the
 * body bytes. Absent (older or hand-written files): a string is the text,
 * anything else a JSON value.
 */
export type BodyEncoding = 'json' | 'text' | 'base64';

export interface MessageFile {
  version: 1;
  body: unknown;
  bodyEncoding?: BodyEncoding;
  applicationProperties?: Record<string, unknown>;
  /** Per-property AMQP type; absent (older files) means typed from the value. */
  applicationPropertyTypes?: Record<string, PropertyType>;
  messageId?: string;
  sessionId?: string;
  subject?: string;
  contentType?: string;
  correlationId?: string;
  timeToLive?: number;
  replyTo?: string;
  to?: string;
  partitionKey?: string;
}

/**
 * Bounds on a message's enqueued time, as ISO-8601 UTC strings. Both ends are
 * inclusive and optional; an empty range means "no date filter".
 */
export interface DateRange {
  from?: string;
  to?: string;
}

export interface PurgeProgress {
  deleted: number;
  /**
   * Date-filtered purge only: 'scan' while peeking to locate the range,
   * 'delete' once messages are being removed.
   */
  phase?: 'scan' | 'delete';
  /** Messages inspected so far during the 'scan' phase. */
  scanned?: number;
  /** Messages found in the range by the scan (the purge's target count). */
  matched?: number;
  done: boolean;
  cancelled?: boolean;
  error?: string;
}

export type PurgeProgressUpdate = Omit<PurgeProgress, 'done' | 'cancelled' | 'error'>;

export interface PurgeResult {
  deleted: number;
  cancelled: boolean;
  /**
   * Date-filtered purge stopped before covering the whole range, because the
   * locks on skipped messages were about to expire. Running it again continues.
   */
  incomplete?: boolean;
  /**
   * Full purge ended but receivable messages are still there (e.g. sessions
   * held by another receiver, the service stopped answering, or new messages
   * arrived meanwhile). Running it again continues.
   */
  leftover?: boolean;
}

/** Which build is running: development, Microsoft Store (MSIX) or the .exe installer. */
export type AppFlavor = 'dev' | 'store' | 'installer';

/** What stopped Ridestack or part of it (src/main/crashes.ts): offered as a report. */
export interface CrashRecord {
  /** main: an exception main didn't catch; render: the window's process died; window: the page couldn't render. */
  kind: 'main' | 'render' | 'window';
  error: AppErrorDto;
  /** Logged and counted, not shown (a promise nobody awaited). */
  quiet?: boolean;
}

export interface AppInfo {
  flavor: AppFlavor;
  version: string;
  /** "Windows 11": what an error report says of the system. */
  os: string;
  /** "x64" */
  arch: string;
}

// ---------- Required updates (src/main/updates.ts, ridestack.dev/updates/v1.json) ----------

/** Why a version is no longer allowed; the app words each reason itself. */
export type UpdateReason = 'security' | 'data' | 'compatibility';

/**
 * Whether this version may still be used, from the last rule received:
 * `ok`, `soon` (older than the minimum, allowed until `from`) or `required`
 * (older than the minimum since `from`).
 */
export interface UpdateStatus {
  state: 'ok' | 'soon' | 'required';
  /** This version. */
  version: string;
  /** Lowest version allowed (soon, required). */
  minimum?: string;
  /** From when older versions are refused, ms since the epoch (soon, required). */
  from?: number;
  reason?: UpdateReason;
  /** `store`: Ridestack can open its page in the Microsoft Store; `none`: nothing to open. */
  install: 'store' | 'none';
  /** When the rules were last read from ridestack.dev, ms since the epoch; null: never. */
  receivedAt: number | null;
  /** The last check couldn't reach ridestack.dev: the rule is the last one received. */
  offline: boolean;
}

// ---------- "Feedback & roadmap" (src/main/feedback.ts, Supabase functions in supabase/migrations) ----------

/** Icon keys of the poll options (drawn with @fluentui/react-icons). */
export type PollIcon =
  | 'person'
  | 'channel'
  | 'mail'
  | 'megaphone'
  | 'lightbulb'
  | 'settings'
  | 'plug'
  | 'sync'
  | 'filter'
  | 'clock';

export interface PollOption {
  id: string;
  title: string;
  description: string;
  icon: PollIcon;
}

/** The current poll as app_get_state / app_vote return it. */
export interface PublicPoll {
  id: string;
  title: string;
  status: 'open' | 'closed';
  /** Option id that won, once the poll is closed. */
  winner: string | null;
  options: PollOption[];
  /** Votes per option id (options without votes are absent). */
  counts: Record<string, number>;
  total: number;
}

export interface FeedbackState {
  poll: PublicPoll | null;
  /** Option this installation voted for in the current poll. */
  myVote: string | null;
}

/** What "Include app version and system" would send. */
export interface FeedbackContext {
  appVersion: string;
  os: string;
  channel: AppFlavor;
}

export type FeedbackKind = 'bug' | 'idea' | 'other';

export interface FeedbackSendInput {
  kind: FeedbackKind;
  summary: string;
  details: string;
  /** Only used to reply. */
  email: string | null;
  /** Adds the app version, system and channel. */
  includeSystem: boolean;
}

/** This installation's rating of a release (app_rate), as main keeps it on the computer. */
export interface VersionRating {
  /** 1 to 5. */
  stars: number;
  /** The optional one-line note ('' when none). */
  note: string;
  /** ISO date of the last change the service accepted. */
  updatedAt: string;
}

/** The rating of this build's release, read from the computer: showing it sends nothing. */
export interface VersionRatingState {
  /** The release this build belongs to, e.g. "1.1": its patches share the rating. */
  release: string;
  /** This installation's rating of it, null before the first one. */
  mine: VersionRating | null;
  /** Its rating of the last release it rated before this one ("You gave 1.0 4 stars"). */
  previous: { release: string; stars: number } | null;
  /**
   * The start page may ask for a rating: the release was used on 3 different days, isn't
   * rated, and its ask wasn't answered with Not now. The window adds its own conditions.
   */
  ask: boolean;
  /** After a rating, the link to the Microsoft Store's review page (Store build, once per release). */
  storeLink: boolean;
}

/** Website pages the app may open in the browser (allowlisted in main). */
export type WebsitePath = '/legal/privacy';

// ---------- Accounts and Pro (src/main/account, Supabase functions in supabase/migrations) ----------

export type AccountPlan = 'free' | 'pro';

/** Where Pro comes from: the launch offer's free months, a payment, or a grant. */
export type ProSource = 'trial' | 'paddle' | 'manual';

export interface AccountSubscription {
  source: ProSource;
  status: 'active' | 'past_due' | 'canceled';
  /** ISO date. */
  startsAt: string;
  /** Pro until then (ISO date); null: no end. */
  endsAt: string | null;
  /** It still gives Pro. */
  active: boolean;
}

/** The launch offer's free months. */
export interface AccountTrial {
  /** This account (anyone, signed out) can still start them. */
  available: boolean;
  days: number;
  /** Last day to start them (ISO date). */
  offerEndsAt: string;
}

/** A sign-in waiting for its approval in the browser. */
export interface AccountSignIn {
  /** "K7M2-QX4P", as ridestack.dev/activate shows it. */
  userCode: string;
  /** ms since the epoch. */
  expiresAt: number;
  /** The free months start right after (Start 3 free months). */
  thenStartTrial: boolean;
}

/** This computer's account, as main keeps it (src/main/account/account.ts). */
export interface AccountState {
  /** Signed in on this computer. */
  signedIn: boolean;
  /** Who, from the last licence read (null until one was read). */
  user: { email: string; name: string | null } | null;
  /** Pro features are open now. */
  pro: boolean;
  plan: AccountPlan;
  subscription: AccountSubscription | null;
  trial: AccountTrial;
  signIn: AccountSignIn | null;
  /** Until when Pro works without reaching ridestack.dev (ms since the epoch); null without a licence. */
  validUntil: number | null;
  /** The last check couldn't reach ridestack.dev. */
  offline: boolean;
  /** What happened last that the user should know (sign-in refused or expired, signed out from the account…). */
  notice: string | null;
  /** Signing in, starting the free months or reading the plan. */
  busy: boolean;
}

/** ridestack.dev pages about the account (allowlisted in main). */
export type AccountPage = 'account' | 'pricing' | 'activate';

export interface FileDialogResult {
  canceled: boolean;
  filePath?: string;
  content?: string;
}

export interface EntityProperty {
  label: string;
  value: string;
  category?: string;
  /**
   * How the window shows `value`: an ISO date (UTC), an ISO 8601 duration,
   * "true" / "false", a size in bytes or a count. Plain text otherwise.
   */
  format?: 'date' | 'duration' | 'bool' | 'bytes' | 'count';
}

/**
 * Broker calls of one connection tab. Each tab has its own connection in
 * main (its own provider), under a session id the renderer generates for the
 * tab; see WithSessionId for how they are exposed.
 */
export interface BrokerSessionApi {
  /** Closes the tab's connection; its running purge or bulk action is cancelled. */
  disconnect(): Promise<void>;
  /** Streams the top-level entities of one sidebar section (see BrokerInfo.sections). */
  streamEntities(
    requestId: string,
    section: EntityKind,
    onBatch: (items: EntityNode[]) => void,
    /** `error` is the text to show; `failure` the same error, classified. */
    onEnd: (error?: string, failure?: AppErrorDto) => void,
  ): () => void;
  /** The entities under one (a topic's subscriptions). */
  listChildren(parent: EntityId): Promise<EntityNode[]>;
  /** One entity with fresh counts; null when the broker can't tell. */
  getEntity(id: EntityId): Promise<EntityNode | null>;
  /** Id of an entity known by kind and name only (e.g. a destination typed by hand). */
  resolveEntity(kind: EntityKind, name: string): Promise<EntityId>;
  peekMessages(target: EntityId, count: number, opts?: PeekOptions): Promise<MessagePage>;
  /**
   * Gets ready to read an entity's messages (the pointer rests on it): opens
   * what its first read goes through, reads nothing kept. Best effort, never
   * fails; nothing where the broker has nothing to open.
   */
  warmEntity(id: EntityId): Promise<void>;
  streamMessages(
    requestId: string,
    target: EntityId,
    opts: MessageStreamOptions,
    handlers: {
      onBatch: (batch: { items: MessageDto[]; phase: MessageStreamPhase; next?: string }) => void;
      onCounts: (entity: EntityNode) => void;
      onEnd: (end: { error?: string; failure?: AppErrorDto; cancelled?: boolean; drained?: boolean }) => void;
    },
  ): () => void;
  /** Settings and runtime figures, for the Properties tab. */
  getEntityProperties(id: EntityId): Promise<EntityProperty[]>;
  sendMessage(req: SendMessageRequest): Promise<void>;
  /**
   * Sends a message the broker enqueues at `at` (ISO-8601, UTC), where it can
   * (capabilities.schedule). Resolves with its sequence number, which cancels it
   * (messageAction 'cancelScheduled').
   */
  scheduleMessage(req: SendMessageRequest, at: string): Promise<string>;
  /** Sends in order, in batches, to one entity; a failure resolves with how many went out. */
  sendMessages(
    destination: EntityId,
    messages: Omit<SendMessageRequest, 'destination'>[],
  ): Promise<SendMessagesResult>;
  /** Progress arrives through onPurgeProgress; cancel with cancelPurge. */
  messageAction(req: MessageActionRequest): Promise<MessageActionResult>;
  getEntityConfig(id: EntityId): Promise<EntityConfig>;
  /** Resolves with the new entity, as the sidebar lists it. */
  createEntity(config: EntityConfig): Promise<EntityNode>;
  /**
   * Pins a queue by its name ("orders", or "address::queue" on Artemis), or
   * unpins one, where the broker can't list them (capabilities.pinQueues).
   * Kept in the saved connection when given. The queues now shown.
   */
  changePinnedQueues(change: { add?: string; remove?: EntityId }, savedId?: string): Promise<EntityNode[]>;
  /** What was published to and consumed from a queue lately, by the broker's own counts (capabilities.rates). */
  getRates(id: EntityId, periodSeconds: number): Promise<EntityRates>;
  updateEntity(config: EntityConfig): Promise<void>;
  deleteEntity(id: EntityId): Promise<void>;
  listRules(subscription: EntityId): Promise<RuleInfo[]>;
  createRule(subscription: EntityId, rule: RuleInfo): Promise<void>;
  /** Replaces the filter and action of the rule named `rule.name`. */
  updateRule(subscription: EntityId, rule: RuleInfo): Promise<void>;
  deleteRule(subscription: EntityId, ruleName: string): Promise<void>;
  /** Bindings from an exchange, or to a queue. */
  listBindings(entity: EntityId): Promise<BindingInfo[]>;
  createBinding(binding: Omit<BindingInfo, 'key'>): Promise<void>;
  deleteBinding(binding: BindingInfo): Promise<void>;
  /** The configuration, in the broker's shape (Service Bus: Ridestack's own; RabbitMQ: its definitions). */
  exportNamespace(): Promise<ConfigExport>;
  importNamespace(data: ConfigExport): Promise<ImportReport>;
  /** `transfer`: with `deadLetter`, the transfer dead-letter queue (capabilities.transferDeadLetter). */
  purge(target: EntityId, deadLetter: boolean, range?: DateRange, transfer?: boolean): Promise<PurgeResult>;
  /** Progress of this tab's purge or bulk action. */
  onPurgeProgress(callback: (progress: PurgeProgress) => void): () => void;
  /** Cancels this tab's purge or bulk action. */
  cancelPurge(): void;
}

/**
 * What AI assistants may do with a saved connection (main/mcp/access.ts):
 * read it, read it and ask for changes (each one approved in Ridestack), or
 * nothing (PROD stays locked until the user unlocks it, read-only).
 */
export type McpAccess = 'read' | 'change' | 'locked';

/**
 * What the user chose for a connection; "auto" follows the rules (PROD and
 * production-looking untagged ones locked, the others read). "change" is
 * never offered for PROD.
 */
export type McpAccessChoice = 'auto' | 'read' | 'change' | 'none';

/** A locked connection the user opened to assistants for a while: read-only, its content kept out unless allowed. */
export interface McpUnlock {
  connectionId: string;
  /** When it locks again (ms); null: when Ridestack closes. It also locks when Windows locks. */
  until: number | null;
  /** Message bodies and application properties are sent too; otherwise metadata only. */
  content: boolean;
  at: number;
}

/** An assistant was refused a locked connection: Ridestack shows the request until the user answers it. */
export interface McpAccessRequest {
  id: string;
  connectionId: string;
  label: string;
  environment?: string;
  /** The assistant, as it names itself. */
  client: string;
  /** What it asked, in words built by Ridestack ("Peek messages · orders › dead-letter"), never the assistant's. */
  what: string;
  at: number;
}

/** What an assistant asks to change (each one approved in Ridestack). */
export type McpChangeKind =
  | 'send'
  | 'resubmit'
  | 'deadLetter'
  | 'delete'
  | 'purge'
  | 'saveEntity'
  | 'saveRule'
  | 'createBinding'
  | 'emptyLocal'
  | 'recopyLocal'
  | 'updateLocal'
  | 'move'
  | 'copy'
  | 'schedule'
  | 'cancelScheduled'
  | 'deleteRule'
  | 'deleteBinding'
  | 'importConfig'
  | 'pinQueues';

export type McpChangeState = 'waiting' | 'running' | 'done' | 'failed' | 'denied' | 'expired' | 'cancelled';

/**
 * A change an assistant asked for, as the approval shows it: built by
 * Ridestack from the request's arguments (structured facts), never from text
 * the assistant wrote to persuade.
 */
export interface McpChangeRequest {
  id: string;
  client: string;
  kind: McpChangeKind;
  /** "Claude Desktop wants to resubmit 132 messages". */
  title: string;
  connection: { id: string; label: string; environment?: string; endpoint?: string };
  /** The entity, as the confirmation and the receipt name it. */
  entity: string;
  /** What, where, how many: shown as a list of terms. */
  facts: { label: string; value: string }[];
  /** The messages picked (keys or sequence numbers), for "Show them". */
  items?: string[];
  /** A send: what will leave, exactly (the first message of a batch). */
  preview?: { body: string; bodyNote?: string; properties: { name: string; value: string; type?: string }[]; count: number };
  /** What else happens, as the window says it for the same action. */
  warning?: string;
  /** The environment asks to type the entity's name before this. */
  confirmName?: string;
  /** A send: the approval can allow the next sends to this entity until Ridestack closes. */
  standing?: { label: string };
  askedAt: number;
  expiresAt: number;
  state: McpChangeState;
  /** Running: messages handled so far. */
  progress?: number;
  /** Ended: what was done ("132 messages resubmitted"), or why not. */
  outcome?: string;
}

/**
 * Why a connection has its access: PROD, same namespace as a PROD connection,
 * looks like production, locked by its environment's policy, left out, or
 * shared.
 */
export type McpAccessReason = 'prod' | 'prodNamespace' | 'looksProd' | 'environment' | 'notShared' | 'shared';

/**
 * What AI assistants may do with an environment's connections (Settings › AI
 * assistants › Access by environment); a connection can differ. PROD: locked
 * or not shared; connections without an environment: never "change" (tag
 * them first).
 */
export type McpEnvironmentAccess = 'locked' | 'read' | 'change' | 'none';

/** Connections without an environment, as a key of the environments' policies. */
export const MCP_UNTAGGED = 'untagged';

/** An environment's policy, as Settings shows it. */
export interface McpEnvironmentPolicy {
  /** The environment's id, or MCP_UNTAGGED. */
  id: string;
  access: McpEnvironmentAccess;
  /** Chosen by the user; otherwise the default (PROD and production-looking environments locked, the others read). */
  set: boolean;
  /** What it can be set to. */
  choices: McpEnvironmentAccess[];
  /** Saved connections in it. */
  connections: number;
}

/** The Production options of Settings › AI assistants. */
export interface McpOptions {
  /** What the unlock dialog offers first (minutes; null: until Ridestack closes). */
  unlockDefault: 15 | 60 | null;
  /** Unlocks end when Windows locks (they always end when Ridestack closes). */
  relockOnScreenLock: boolean;
  /** A locked connection shows the assistant's request in Ridestack instead of a plain refusal. */
  accessRequests: boolean;
}

/** "Test the connection": what an assistant's configuration reaches. */
export interface McpTestResult {
  ok: boolean;
  /** What went wrong, or what answered. */
  message: string;
}

/** What makes a connection look like production: its label or namespace, or its environment. */
export type McpProductionHint = 'name' | 'environment';

/** A saved connection as Settings › AI assistants shows it. */
export interface McpConnectionAccess {
  id: string;
  /** Read, read and change, seen but locked, or not seen at all ("none"). */
  access: McpAccess | 'none';
  reason: McpAccessReason;
  choice: McpAccessChoice;
  /**
   * Looks like production ("prod", "prd" or "production" in its label or
   * namespace, or an environment asking to confirm destructive actions):
   * locked unless the user allows it. Absent for PROD connections.
   */
  looksProd?: McpProductionHint;
  /** Locked, but unlocked for a while (read-only): `access` is then 'read'. */
  unlocked?: McpUnlock;
}

/** The assistants Ridestack can add itself to, by writing their MCP configuration file. */
export type McpConfigClient = 'claudeDesktop' | 'cursor' | 'opencode' | 'antigravity';

/** An assistant's MCP configuration file, as "Add to <assistant>" finds it. */
export interface McpClientConfig {
  client: McpConfigClient;
  /** Where it is, or would be written. */
  path: string;
  exists: boolean;
  /** Ridestack is in it, with this build's command. */
  added: boolean;
  /** It holds a Ridestack entry with another command (an older build, another flavor). */
  otherCommand?: boolean;
  /** It can't be read as JSON: nothing is written. */
  unreadable?: string;
}

/** An AI assistant connected to Ridestack's MCP server, through the relay it started. */
export interface McpClientInfo {
  /** One per relay connection: a new one when the assistant restarts. */
  id: string;
  /** As the assistant names itself ("claude-ai" shows as "Claude Desktop"). */
  name: string;
  version?: string;
  connectedAt: number;
  lastRequestAt?: number;
  /** Requests being answered now. */
  busy: number;
}

/** Ridestack's MCP server (Settings › AI assistants). */
export interface McpStatus {
  enabled: boolean;
  /** Waiting for assistants; false while off, or with `error` when the pipe couldn't be opened. */
  listening: boolean;
  error?: string;
  clients: McpClientInfo[];
  /** What the assistant's configuration starts: the relay and its arguments. */
  command: { path: string; args: string[] };
  /** The relay isn't at `command.path` (a development build where it wasn't compiled). */
  commandMissing?: boolean;
  /** Paused until then (ms): assistants stay connected, every request is refused. */
  pausedUntil?: number;
  /** Locked connections unlocked for a while. */
  unlocks: McpUnlock[];
  /** Assistants refused a locked connection: shown until answered. */
  requests: McpAccessRequest[];
  /** The change waiting for the user, or running (one at a time). */
  change?: McpChangeRequest;
  options: McpOptions;
  /** The assistant on standby (feature `standby`); absent in a build without it. */
  standby?: StandbyStatus;
}

// ─── The assistant on standby (decisions 15A–18A) ──────────────────────────────────────────

/** What a request asks. Only Ridestack builds them, from a click; more kinds come with later lots. */
/** 'graphql': a GraphQL tab's request (lot ⑤, 17A). */
export type StandbyKind = 'chart' | 'graphql' | 'mapping';

/** A request's life: queued, taken (working), then ended one way or another. */
export type StandbyRequestStatus = 'queued' | 'working' | 'done' | 'failed' | 'declined' | 'cancelled' | 'interrupted' | 'expired';

/** A request Ridestack sends to the assistant on standby. */
export interface StandbyRequest {
  /** "r-41": what the assistant names it by. */
  id: string;
  kind: StandbyKind;
  /** One line, for the queue ("Chart: orders per day"). */
  title: string;
  /** Where it was sent from ("Console · Chart tab · sales-dev"). */
  from: string;
  connectionId?: string;
  connectionLabel?: string;
  /** What to do, built by Ridestack (never database content): what start_request gives. */
  text: string;
  status: StandbyRequestStatus;
  /** 1 for a request from a click; 2 and 3 when Ridestack tried a failed one again. */
  attempt: number;
  /** The request this one follows: the failed one it tries again, or the ended one sent again. */
  retryOf?: string;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  /** The assistant's session that took it, and its name. */
  session?: string;
  client?: string;
  /** Its report_progress lines, the last ones. */
  progress: string[];
  /** finish_request's summary, or why it ended. */
  summary?: string;
  /** Cancel asked while it runs: the assistant's next call stops it. */
  cancelAsked?: boolean;
  /** Pushed to this session (Claude Code channels), at that time, not taken yet. */
  pushedTo?: string;
  pushedAt?: number;
}

/** A Claude Code permission prompt relayed through its channel (claude/channel/permission). */
export interface StandbyPermission {
  /** Claude Code's five letters. */
  id: string;
  session: string;
  client: string;
  /** "Bash", "Write"… as Claude Code names it. */
  toolName: string;
  /** Claude Code's summary of the call, and its arguments as text: untrusted, shown as text. */
  description: string;
  inputPreview: string;
  at: number;
  /** The request it belongs to, when one runs. */
  requestId?: string;
}

/**
 * What the standby is doing, as the title bar's AI button and Settings say. 'stopped': Stop
 * standby; 'off': no assistant could take a request (none connected that waits or is Claude
 * Code); 'notTaking': a request was pushed to Claude Code and not taken (channels not on).
 */
export type StandbyState = 'stopped' | 'off' | 'waiting' | 'working' | 'needsYou' | 'notTaking';

export interface StandbyOptions {
  /** Claude Code's permission prompts are shown in Ridestack too. */
  relayPermissions: boolean;
  /** wait_for_request answers "stop" after 30 minutes without a request. */
  idleEnd: boolean;
  /** A request the assistant failed and asked to retry (the failure may pass) is sent again, up to 3 attempts in all. */
  retryFailed: boolean;
  /** Where Open in Windows Terminal starts the assistant (none: the user's folder). */
  folder?: string;
}

/** The assistants the standby has a command for: Claude Code by push, the others waiting (wait_for_request). */
export type StandbyClient = 'claudeCode' | 'codex' | 'cursor' | 'opencode' | 'antigravityCli';

export const STANDBY_CLIENTS: readonly StandbyClient[] = ['claudeCode', 'codex', 'cursor', 'opencode', 'antigravityCli'];

export interface StandbyStatus {
  state: StandbyState;
  /** The assistant on standby, by name ("Claude Code"), when one is. */
  client?: string;
  /** Newest first: queued, running, and the last ones ended. */
  queue: StandbyRequest[];
  permissions: StandbyPermission[];
  options: StandbyOptions;
  /** The one command per client, as shown and copied. */
  commands: Record<StandbyClient, string>;
}

/** What Add to Claude Code did. */
export interface StandbyAddResult {
  /** Added (or replaced) in Claude Code's user settings; else the command to run by hand. */
  added: boolean;
  command: string;
  message: string;
}

/**
 * How a request went. 'denied': a change the user refused; 'expired': one
 * left unanswered; 'locked': refused by the rules (locked, read-only, paused); 'withdrawn': a
 * change its assistant gave up, or that AI access stopped, before the user answered.
 */
export type McpActivityResult = 'done' | 'locked' | 'error' | 'denied' | 'expired' | 'withdrawn';

/** One request of an assistant, as the activity log keeps it (no message content). */
export interface McpActivityEntry {
  id: string;
  at: number;
  /** Display name of the assistant. */
  client: string;
  /** Tool called, e.g. "peek_messages". */
  tool: string;
  /** The request in words: "Peek 20 messages · orders › dead-letter". */
  summary: string;
  connection?: { id: string; label: string; environment?: string };
  result: McpActivityResult;
  /** "20 sent", or what went wrong. */
  detail?: string;
  durationMs?: number;
  /** A change: the user allowed it, or it was allowed by "until Ridestack closes". */
  approval?: 'you' | 'standing';
  /** A change (the activity's Changes filter). */
  change?: boolean;
  /** The user's own action (an unlock, a pause), not an assistant's request; `client` is then "You". */
  byUser?: boolean;
  /** What the assistant asked with: the tool's arguments as JSON, message content left out. */
  args?: string;
}

// --- Azure Storage Explorer (Blobs & Tables) ---

/** What an Entra ID account's roles allow on a storage account's blobs (Storage Blob Data …). */
export interface StorageRoleAccess {
  read: boolean;
  write: boolean;
  delete: boolean;
  list: boolean;
}

export interface StorageAccountInfo {
  accountName: string;
  blobEndpoint: string;
  tableEndpoint?: string;
  isEmulator: boolean;
  auth: 'key' | 'sas' | 'entra';
  /**
   * An Entra ID connection opened with the account's key: the account's roles let Ridestack read
   * it (through Resource Manager, at each connection, kept in memory only) while no data role
   * covers the account's blobs, tables and queues, as the Azure portal does.
   */
  viaKey?: boolean;
  /** A SAS can be made here: connected with the account key. */
  canGenerateSas: boolean;
  /** Restricted to a single container when opened via container SAS URL. */
  scopedContainer?: string;
  access?: StorageRoleAccess;
  /**
   * The account's queues in this tab (decision 2A): `open` (listed by the tab's broker calls),
   * `failed` (the same credentials couldn't open them), `none` (they don't give queues, or this
   * build has no Queue Storage).
   */
  queues: 'open' | 'failed' | 'none';
}

export interface StorageContainer {
  name: string;
  lastModified?: string;
  etag?: string;
  publicAccess?: 'container' | 'blob' | 'none';
  leaseState?: string;
  metadata?: Record<string, string>;
}

export interface StorageBlobItem {
  container: string;
  name: string;
  size: number;
  lastModified?: string;
  createdOn?: string;
  contentType?: string;
  etag?: string;
  blobType?: string;
  accessTier?: string;
  leaseState?: string;
  metadata?: Record<string, string>;
}

export interface StorageBlobHierarchyPage {
  prefixes: string[];
  items: StorageBlobItem[];
  continuationToken?: string;
}

export interface StorageBlobPreview {
  container: string;
  name: string;
  /** `pdf`: its bytes are in `bytes`, drawn page by page in the window (pdf.js). */
  kind: 'json' | 'text' | 'image' | 'pdf' | 'binary';
  size: number;
  contentType?: string;
  etag?: string;
  lastModified?: string;
  createdOn?: string;
  blobType?: string;
  accessTier?: string;
  leaseState?: string;
  truncated: boolean;
  text?: string;
  dataUrl?: string;
  /** A PDF's whole content (kind `pdf`). */
  bytes?: Uint8Array;
  hexPreview?: string;
  metadata: Record<string, string>;
  /**
   * The text can be edited and saved back as it was read: the whole blob, valid UTF-8, a block
   * blob not archived. Otherwise it shows read-only (a Latin-1 CSV, a PDF, a truncated log).
   */
  editable: boolean;
  /** Why it can't be edited, in a few words. */
  readOnlyReason?: string;
  /** Read from this snapshot, not the current version. */
  snapshot?: string;
}

export interface StorageSearchFilter {
  query: string;
  containers?: string[];
  prefix?: string;
  minSize?: number;
  maxSize?: number;
  modifiedAfter?: string;
  modifiedBefore?: string;
  contentType?: 'all' | 'json' | 'text' | 'image' | 'binary';
  includeMetadata?: boolean;
  /** At most this many blobs listed (main caps it too): the search stops there and says so. */
  budget?: number;
}

export interface StorageSearchProgress {
  requestId: string;
  scannedBlobs: number;
  scannedContainers: number;
  totalContainers: number;
  currentContainer?: string;
  matchedBlobs: number;
  done: boolean;
  cancelled?: boolean;
  /** Stopped at the budget: more blobs exist. */
  truncated?: boolean;
}

/** How a search stream ended: stopped, cut at its budget, or failed (classified, for LoadError). */
export interface StorageSearchEnd {
  cancelled?: boolean;
  truncated?: boolean;
  failure?: AppErrorDto;
}

export interface StorageContentSearchRequest {
  query: string;
  isRegex?: boolean;
  blobs: { container: string; name: string; size: number; contentType?: string }[];
  maxBlobBytes?: number;
}

export interface StorageContentMatch {
  container: string;
  name: string;
  matches: { line: number; preview: string }[];
  /** Not searched: too large, not text, couldn't be read, or the expression took too long on it. */
  skippedReason?: 'too_large' | 'binary' | 'unreadable' | 'slow_regex';
}

export interface StorageContentSearchProgress {
  requestId: string;
  checkedBlobs: number;
  totalBlobs: number;
  matchedBlobs: number;
  /** Bytes downloaded so far. */
  readBytes?: number;
  done: boolean;
  cancelled?: boolean;
}

/** A blob written from the editor (or a new one). */
export interface StorageSaveBlobInput {
  container: string;
  name: string;
  content: string;
  /**
   * The ETag the text was read with: the save is refused if the blob changed since. Left out:
   * a new blob, refused if one already has that name.
   */
  etag?: string;
  /** A snapshot of the version replaced, first (Versions › Restore brings it back). */
  keepVersion?: boolean;
  /** A new blob's content type (an existing blob keeps its own, and its other headers and metadata). */
  contentType?: string;
}

export interface StorageSaveBlobResult {
  item: StorageBlobItem;
  /** The snapshot kept of the version replaced. */
  snapshot?: string;
}

/** A version of a blob: the current one, a snapshot, or a version (accounts with versioning on). */
export interface StorageBlobVersion {
  current: boolean;
  snapshot?: string;
  versionId?: string;
  lastModified?: string;
  size: number;
  etag?: string;
}

export interface StorageUploadResult {
  uploaded: StorageBlobItem[];
  canceled: boolean;
  /** Names that exist already and weren't replaced (upload again with overwrite to replace them). */
  existing: string[];
}

export interface StorageUploadFile {
  /** The file's name only: no folder ("report.json"). */
  name: string;
  data: Uint8Array;
}

export interface StorageDeleteResult {
  deleted: number;
  failed: { name: string; message: string }[];
}

export interface StorageSasRequest {
  container: string;
  blobName?: string;
  permissions: string; // e.g. 'r', 'rl', 'rw', 'rwdl'
  expiresInHours: number;
}

export interface StorageSasResult {
  url: string;
  expiresOn: string;
  /** What main took out of the request, and why ("PROD is read-only: read and list only, 1 hour at most"). */
  restricted?: string;
}

export interface StorageTableInfo {
  name: string;
}

/** An entity property's Edm type, as Azure Tables stores it. */
export type StorageEdmType = 'String' | 'Int32' | 'Int64' | 'Double' | 'Boolean' | 'DateTime' | 'Guid' | 'Binary';

/** A property as stored: its type, and its value as text (Int64 exactly, DateTime ISO, Binary Base64). */
export interface StorageTableValue {
  type: StorageEdmType;
  value: string;
}

export interface StorageTableEntity {
  partitionKey: string;
  rowKey: string;
  timestamp?: string;
  etag?: string;
  properties: Record<string, StorageTableValue>;
}

export interface StorageTablePage {
  items: StorageTableEntity[];
  continuationToken?: string;
}

export interface StorageEntityInput {
  partitionKey: string;
  rowKey: string;
  properties: Record<string, StorageTableValue>;
}

export interface StorageSessionApi {
  storageAccountInfo(): Promise<StorageAccountInfo>;
  storageListContainers(): Promise<StorageContainer[]>;
  storageCreateContainer(name: string, publicAccess?: 'none' | 'blob' | 'container'): Promise<StorageContainer>;
  storageDeleteContainer(name: string): Promise<void>;
  storageListBlobsHierarchy(
    container: string,
    prefix: string,
    continuationToken?: string,
    maxResults?: number,
  ): Promise<StorageBlobHierarchyPage>;
  storageSearchBlobs(
    requestId: string,
    filter: StorageSearchFilter,
    handlers: {
      onBatch: (items: StorageBlobItem[]) => void;
      onProgress: (progress: StorageSearchProgress) => void;
      onEnd: (end: StorageSearchEnd) => void;
    },
  ): () => void;
  storageSearchContent(
    requestId: string,
    req: StorageContentSearchRequest,
    handlers: {
      onBatch: (items: StorageContentMatch[]) => void;
      onProgress: (progress: StorageContentSearchProgress) => void;
      onEnd: (end: StorageSearchEnd) => void;
    },
  ): () => void;
  storagePreviewBlob(container: string, name: string, snapshot?: string): Promise<StorageBlobPreview>;
  storageSaveBlob(input: StorageSaveBlobInput): Promise<StorageSaveBlobResult>;
  storageSetBlobMetadata(container: string, name: string, metadata: Record<string, string>, etag?: string): Promise<{ etag?: string }>;
  /** Files picked in main's own dialog (the window never names a path). */
  storagePickAndUpload(container: string, prefix: string, overwrite: boolean): Promise<StorageUploadResult>;
  /** Files dropped on the window, their bytes read there. */
  storageUploadData(container: string, prefix: string, files: StorageUploadFile[], overwrite: boolean): Promise<StorageUploadResult>;
  storageDownloadBlob(container: string, name: string, snapshot?: string): Promise<{ canceled: boolean; filePath?: string }>;
  storageDeleteBlobs(container: string, names: string[]): Promise<StorageDeleteResult>;
  storageListVersions(container: string, name: string): Promise<StorageBlobVersion[]>;
  /** Copies a snapshot over the current version, keeping that one as a snapshot first. */
  storageRestoreVersion(container: string, name: string, snapshot: string, etag: string): Promise<StorageSaveBlobResult>;
  storageGenerateSas(req: StorageSasRequest): Promise<StorageSasResult>;
  storageListTables(): Promise<{ tables: StorageTableInfo[]; error?: string }>;
  storageCreateTable(name: string): Promise<void>;
  storageDeleteTable(name: string): Promise<void>;
  storageQueryTable(
    table: string,
    filter?: string,
    continuationToken?: string,
    pageSize?: number,
  ): Promise<StorageTablePage>;
  /** Refused when an entity has these keys already. */
  storageCreateTableEntity(table: string, entity: StorageEntityInput): Promise<{ etag?: string }>;
  /** Replaces the entity read with `etag`: refused if it changed since. */
  storageUpdateTableEntity(table: string, entity: StorageEntityInput, etag: string): Promise<{ etag?: string }>;
  storageDeleteTableEntity(table: string, partitionKey: string, rowKey: string, etag?: string): Promise<void>;
}

// ─── SQL Server and PostgreSQL (feature sql) ────────────────────────────────────────────────

/**
 * How Ridestack signs in to SQL Server: a SQL login, a Windows account by NTLM, Microsoft Entra ID
 * (MFA in the browser), and SSMS's others: an app's service principal, the managed identity of the
 * Azure machine Ridestack runs on, the default chain (environment, managed identity, Azure CLI,
 * Azure Developer CLI, Azure PowerShell), an Entra user's password, Windows Authentication
 * (Kerberos, through the system: `windows`), and Entra Integrated (the account Windows is signed
 * in with, through its Web Account Manager).
 */
export type SqlServerAuth = 'sql' | 'ntlm' | 'entra' | 'entra-sp' | 'entra-mi' | 'entra-default' | 'entra-password' | 'windows' | 'entra-integrated';

/** The SQL Server authentications that sign in with an Entra ID token Ridestack gets in main (all but MFA's account). */
export const SQLSERVER_TOKEN_AUTHS: readonly SqlServerAuth[] = ['entra-sp', 'entra-mi', 'entra-default', 'entra-password', 'entra-integrated'];

/** SQL Server's Encrypt: Mandatory (TLS after the login packet), Strict (TDS 8, TLS first) or Optional. */
export type SqlServerEncrypt = 'mandatory' | 'strict' | 'optional';

/** SSMS's Connection properties and Additional connection parameters (the Options » panel). */
export interface SqlServerOptions {
  applicationName?: string;
  /** Seconds to wait for the connection (15 by default). */
  connectTimeout?: number;
  /** Seconds a statement may run (0: no limit; 30 by default). */
  commandTimeout?: number;
  /** Network packet size in bytes (4096 by default). */
  packetSize?: number;
  /** ApplicationIntent=ReadOnly: an availability group's readable secondary. */
  readOnlyIntent?: boolean;
  multiSubnetFailover?: boolean;
  /** The name the server's certificate must carry, when it isn't the server's address. */
  hostNameInCertificate?: string;
  /** Accept any certificate (a local server's self-signed one). */
  trustServerCertificate?: boolean;
  /** More connection parameters, one Key=Value per line, each checked (shared/sqlConnection.ts). */
  additional?: string;
}

/** A SQL Server or Azure SQL connection. */
export interface SqlServerSecret {
  broker: 'sqlserver';
  auth: SqlServerAuth;
  /** "contoso.database.windows.net", "localhost", "db01". */
  server: string;
  /** 1433 by default. */
  port?: number;
  /** A named instance ("SQLEXPRESS"), reached through the Browser service when no port is given. */
  instance?: string;
  /** The database to open first. Empty means the login's default unless a scope specifies otherwise. */
  database?: string;
  /** Entra MFA browsing scope. Absent on older connections and other sign-in methods. */
  databaseScope?: 'server' | string[];
  encrypt: SqlServerEncrypt;
  /** SQL login or Windows account (auth sql, ntlm). */
  user?: string;
  password?: string;
  /** Windows domain (auth ntlm). */
  domain?: string;
  /** Entra ID: the directory, the signed-in account (MSAL's home account ID) and its user name. */
  tenantId?: string;
  accountId?: string;
  username?: string;
  /** Entra Service Principal: the app's (client) ID; Managed Identity: a user-assigned identity's client ID (empty: the system-assigned one). */
  clientId?: string;
  /** Entra Service Principal: a client secret, or a certificate (PEM, with its private key). */
  clientSecret?: string;
  clientCertificate?: string;
  /** Windows Authentication: the server's principal name, when it isn't MSSQLSvc/<server>:<port>. */
  spn?: string;
  /** The Azure resource (a pasted portal page): the firewall's page links there. */
  resourceId?: string;
  options?: SqlServerOptions;
}

/** libpq's sslmode. */
export type PostgresSslMode = 'disable' | 'prefer' | 'require' | 'verify-ca' | 'verify-full';

/** How Ridestack signs in to PostgreSQL: a password (SCRAM or MD5), a client certificate, or Entra ID (its token as the password). */
export type PostgresAuth = 'password' | 'cert' | 'entra';

/** pgAdmin's Parameters and Advanced tabs, libpq's names. */
export interface PostgresOptions {
  applicationName?: string;
  /** Seconds to wait for the connection (10 by default). */
  connectTimeout?: number;
  /** Seconds a statement may run (0: no limit; 30 by default). */
  statementTimeout?: number;
  /** SET ROLE after signing in. */
  role?: string;
  /** search_path. */
  searchPath?: string;
  targetSessionAttrs?: 'any' | 'read-write' | 'read-only' | 'primary' | 'standby' | 'prefer-standby';
  /** pgAdmin's DB restriction: the databases the tree shows, separated by commas (empty: all). */
  dbRestriction?: string;
}

/** A PostgreSQL connection (Azure Database for PostgreSQL too). */
export interface PostgresSecret {
  broker: 'postgres';
  auth: PostgresAuth;
  host: string;
  /** 5432 by default. */
  port?: number;
  /** The database to open first ("postgres" by default). */
  database?: string;
  /** The role to sign in as (with Entra ID: the user's name or the group's). */
  user: string;
  password?: string;
  sslmode: PostgresSslMode;
  /** PEM: the certificate authority (verify-ca, verify-full), the client's certificate and key (auth cert). */
  sslRootCert?: string;
  sslCert?: string;
  sslKey?: string;
  sslKeyPassword?: string;
  tenantId?: string;
  accountId?: string;
  username?: string;
  resourceId?: string;
  options?: PostgresOptions;
}

export type SqlSecret = SqlServerSecret | PostgresSecret;

/** Whether a broker kind is a database server. */
export function isSqlEngine(kind: BrokerKind | null | undefined): kind is SqlEngine {
  return kind === 'sqlserver' || kind === 'postgres';
}

/** The login's rights in the database, as pips (decision 6A ②): Read · Write · DDL · Admin. */
export interface SqlRights {
  read: boolean;
  write: boolean;
  ddl: boolean;
  admin: boolean;
  /** SQL Server's SHOWPLAN (the gauge stays quiet without it); always true on PostgreSQL. */
  showplan: boolean;
}

/** The connected server, as the tab's overview shows it. */
export interface SqlServerInfo {
  engine: SqlEngine;
  /** "SQL Server 2022 (16.0.4175.1)", "PostgreSQL 17.2". */
  product: string;
  /** "Developer Edition", "Azure SQL Database"… */
  edition?: string;
  azure: boolean;
  /** "localhost,1433", "contoso.database.windows.net". */
  server: string;
  /** The database the connection opened. */
  database: string;
  /** Who Ridestack is there ("sa", "sam@contoso.com"). */
  user: string;
  rights: SqlRights;
  /** TLS in use, and its version when the server says. */
  tls: { on: boolean; version?: string };
}

export interface SqlDatabase {
  name: string;
  /** The connection's own database. */
  current?: boolean;
  /** Built in (master, model, msdb, tempdb; template0, template1). */
  system?: boolean;
  sizeMb?: number;
  /** "ONLINE", "OFFLINE"… when it isn't online. */
  state?: string;
}

export type SqlObjectKind = 'table' | 'view' | 'procedure' | 'function';

export interface SqlObject {
  kind: SqlObjectKind;
  schema: string;
  name: string;
  /** Tables: rows, from the catalog's statistics (an estimate on PostgreSQL). */
  rows?: number;
  sizeKb?: number;
  /** Tables reached by outgoing foreign keys. */
  references?: { schema: string; name: string }[];
}

export interface SqlColumn {
  name: string;
  /** As the engine writes it: "nvarchar(200)", "numeric(12,2)", "timestamp with time zone". */
  type: string;
  /** The base type, lower case: "nvarchar", "numeric", "timestamptz". */
  dataType: string;
  nullable: boolean;
  default?: string;
  identity?: boolean;
  /** Its expression, when computed (generated). */
  computed?: string;
  /** Its place in the primary key (1, 2…). */
  primaryKey?: number;
  /** Large: nvarchar(max), text, xml, jsonb, bytea… cut to 200 characters in the table (3A). */
  heavy?: boolean;
  /** SQL Server's rowversion, read to change a row without overwriting another's change. */
  rowVersion?: boolean;
  comment?: string;
}

export interface SqlIndex {
  name: string;
  columns: string[];
  /** SQL Server's INCLUDE columns. */
  include?: string[];
  unique: boolean;
  primary: boolean;
  /** "clustered", "nonclustered", "btree", "gin"… */
  kind?: string;
  /** A filtered (partial) index's WHERE. */
  filter?: string;
}

export interface SqlForeignKey {
  name: string;
  /** The table that holds the key. */
  schema: string;
  table: string;
  columns: string[];
  refSchema: string;
  refTable: string;
  refColumns: string[];
  onDelete?: string;
  onUpdate?: string;
  /** An index starts with its columns (on the table that holds the key): a join from the other side seeks. */
  indexed: boolean;
}

export interface SqlTableDetails {
  kind: 'table' | 'view';
  schema: string;
  name: string;
  columns: SqlColumn[];
  indexes: SqlIndex[];
  /** Keys this table holds. */
  foreignKeys: SqlForeignKey[];
  /** Keys of other tables pointing at this one. */
  referencedBy: SqlForeignKey[];
  /** What the table is read by, page after page: its primary key, else a unique index of columns without NULL. Absent: it can't be paged by key. */
  key?: string[];
  /** Read beside the rows to change them later without overwriting: a rowversion column, PostgreSQL's xmin. */
  versionColumn?: string;
  rows?: number;
  sizeKb?: number;
  comment?: string;
}

/** A condition of the sentence query (3A). */
export type SqlConditionOp = 'is' | 'isNot' | 'in' | 'contains' | 'startsWith' | 'gt' | 'gte' | 'lt' | 'lte' | 'isNull' | 'isNotNull';

export interface SqlCondition {
  column: string;
  op: SqlConditionOp;
  /** The value as typed or clicked (sent as a parameter, cast to the column's type). */
  value?: string;
  /** Multiple values for `in` (used by the Excel-style column filter checklist). */
  values?: (string | null)[];
}

export interface SqlSort {
  column: string;
  desc?: boolean;
}

/** A value of a row, as the window shows it: numbers too large for JavaScript, dates and binary come as text. */
export type SqlValue = string | number | boolean | null;

/** A page of a table's rows, read by key (3A). */
export interface SqlPageRequest {
  database: string;
  schema: string;
  table: string;
  /** The columns shown, in order; absent: all of them. A hidden column isn't read. */
  columns?: string[];
  conditions: SqlCondition[];
  sort?: SqlSort;
  /** The last row's cursor (SqlRow.cursor): the page starts after it. */
  after?: (string | null)[];
  /** 50 by default. */
  pageSize?: number;
}

/** A part of the SQL line, highlighted where Ridestack rewrote what was asked. */
export interface SqlPart {
  text: string;
  /** Why it was rewritten ("named columns: hidden ones aren't read"). */
  rewritten?: string;
}

export interface SqlResultColumn {
  name: string;
  type?: string;
  /** A large value whose grid column uses a bounded preview. */
  heavy?: boolean;
}

export interface SqlRow {
  cells: SqlValue[];
  /** The cells cut to 200 characters (their index in cells): read in full when the row opens. */
  cut?: number[];
  /** Where this row stands in the reading (its sort values, then its key), as text (null: NULL): the next page starts after it. */
  cursor: (string | null)[];
  /** Its key as text, in the table's key order (SqlTableDetails.key): what an edit names it by. */
  key?: (string | null)[];
  /** Its version as read (rowversion in hexadecimal, xmin): an edit changes it only if it is still the same. */
  version?: string | null;
}

export interface SqlPage {
  columns: SqlResultColumn[];
  rows: SqlRow[];
  /** More rows follow: ask with the last row's cursor. */
  more: boolean;
  /** No key to page by: the reading stopped at 1,000 rows. */
  stoppedAt?: number;
  /** What was sent, its parameters shown in place. */
  sql: string;
  /** The same, in parts, the rewritten ones marked. */
  parts: SqlPart[];
  /** What was asked: SELECT * FROM … WHERE … ORDER BY …. */
  asked: string;
  ms: number;
}

/** How the estimated plan reaches the rows (the gauge of 3A). */
export interface SqlPlanGauge {
  /** By the key (a seek on equality), a range of an index, the whole table, or unknown. */
  access: 'key' | 'range' | 'full' | 'unknown';
  /** Rows the plan expects to read. */
  rows?: number;
  /** The index it uses. */
  index?: string;
  /** The plan's total cost, in the engine's units. */
  cost?: number;
  /** The plan couldn't be read: no SHOWPLAN right… */
  quiet?: string;
}

/** A rule of Ridestack's on a query's estimated plan (Optimize, lot ①: shared/sqlTune.ts). */
export type SqlTuneRule =
  | 'nonSargable'
  | 'implicitConvert'
  | 'wideScan'
  | 'missingIndex'
  | 'fkNoIndex'
  | 'staleStats'
  | 'spill'
  | 'selectStar'
  | 'estimateOff'
  | 'noJoinPredicate'
  | 'keyLookup'
  | 'bigSort';

/** A stop of the plan's route: an operator, from where rows are read to what the query gives. */
export interface SqlTuneOperator {
  /** "Index Scan", "Seq Scan", "Hash Match". */
  name: string;
  /** What it reads or does: an index, a table, "Inner Join", a condition. */
  on: string;
  /** Rows it hands on, every execution together (estimated). */
  rows: number;
  /** Rows it reads, for a read of a table or an index (estimated). */
  read?: number;
  /** Its own part of the plan's cost, 0 to 1. */
  share: number;
}

/** An index a rule proposes: a change for the Model's migration ticket (8A), never run from Optimize. */
export interface SqlTuneIndex {
  /** addIndex, after a dropIndex where it widens an index that exists. */
  changes: SqlModelChange[];
  /** "dbo.OrderLines". */
  table: string;
  /** Its estimated size on disk. */
  sizeKb?: number;
  /** Rows the table takes in (inserts, updates, deletes) a day: each one writes the index too. */
  writesPerDay?: number;
  /** An index that already leads with the same columns: widen it rather than add one. */
  overlaps?: string;
}

/** What one of Ridestack's rules found in the plan. */
export interface SqlTuneFinding {
  rule: SqlTuneRule;
  severity: 'hot' | 'worth' | 'minor';
  title: string;
  text: string;
  /** What the plan says, as the engine wrote it. */
  evidence: string;
  /** The operator it points at, in `operators`. */
  operator?: number;
  /** The table it is about ("dbo.Orders"): a rule is muted per query, rule and table. */
  table?: string;
  /** A statement to open in a console (UPDATE STATISTICS, ANALYZE). */
  sql?: string;
  index?: SqlTuneIndex;
}

/** What Ridestack reads beside the plan (main, sql/tune.ts): the tables, their statistics, the server. */
export interface SqlTuneTableFacts {
  schema: string;
  name: string;
  rows?: number;
  columns: { name: string; type: string; dataType: string; heavy?: boolean; primaryKey?: number }[];
  indexes: SqlIndex[];
  foreignKeys: SqlForeignKey[];
  /** Its statistics (pg_stat_user_tables; SQL Server's come in the plan, sys.dm_db_stats_properties where they don't). */
  stats?: { name: string; updated?: string; modified: number; rows?: number }[];
  writesPerDay?: number;
}

export interface SqlTuneFacts {
  tables: SqlTuneTableFacts[];
  /** Database where the plan was read. Its ticket can only change local tables. */
  database?: string;
  /** PostgreSQL's work_mem, in KB. */
  workMemKb?: number;
  /** Now, as an ISO date (the age of statistics). */
  now: string;
}

/** Optimize: a query's estimated plan read by Ridestack's rules (lot ①, decisions 2A and 5A). Nothing is sent anywhere. */
export interface SqlTuneRequest {
  database: string;
  text: string;
  /** What its last run gave, where it ran: its time and rows. */
  ran?: { ms: number; rows: number; atLeast?: boolean };
}

export interface SqlTuneReview {
  engine: SqlEngine;
  database: string;
  /** The query's fingerprint (literals aside): what a rule is muted for. */
  fingerprint: string;
  /** The plan couldn't be read: why, and the grant that would let Ridestack read it. Only the text was checked. */
  quiet?: { text: string; grant?: string };
  /** The plan's cost, in the engine's units. */
  cost?: number;
  operators: SqlTuneOperator[];
  findings: SqlTuneFinding[];
  /** Findings of rules muted for this query on this connection. */
  muted: { rule: SqlTuneRule; table?: string; title: string }[];
  /** Rows the plan reads from tables and indexes, every read together. */
  rowsRead: number;
  /** Rows the plan expects to give. */
  rowsOut?: number;
  /** Tables it reads. */
  tables: number;
  /** How long Ridestack took to read the plan and run its rules. */
  ms: number;
}

/** A name found by the search. */
export interface SqlSearchHit {
  database: string;
  kind: SqlObjectKind | 'column';
  schema: string;
  /** The table, view or routine. */
  name: string;
  /** The column found, for kind column. */
  column?: string;
  type?: string;
}

/** What the console runs. */
export interface SqlRunRequest {
  database: string;
  text: string;
  /** Chosen by the window, to stop it (sqlCancel). */
  runId: string;
  /** At most this many rows per result (1,000 by default, 10,000 at most). */
  maxRows?: number;
  /**
   * Run it as a change (lot 2), where the environment lets the tab change: in a transaction
   * kept only once the seat belt and the rules let it through. Absent: reads only, as in lot 1.
   */
  write?: boolean;
  /** A change tried and rolled back, its rows counted. */
  dryRun?: boolean;
  consent?: SqlConsent;
  /**
   * The text is a migration file of an open workspace (lot 4): main reads the file itself and
   * counts it as "from a migration" only when the text is the file's; a Flyway version gets its
   * line in flyway_schema_history in the same transaction.
   */
  migration?: { workspaceId: string; path: string };
}

export interface SqlResultSet {
  columns: SqlResultColumn[];
  rows: SqlValue[][];
  /** Rows the statement returned, beyond those kept. */
  rowCount: number;
  truncated: boolean;
  /** Why rows were left out: the run's maxRows, or the run's budget of values (about 64 MB for all its result sets). */
  truncatedBy?: 'rows' | 'budget';
  /** The server was asked to stop once nothing more could be kept: rowCount is "at least" this many. */
  rowCountAtLeast?: boolean;
  /** Cells cut to 64 KB of text (a binary value to 32 KB of bytes, before hexadecimal), as [row, column] indexes in rows. */
  cut?: [number, number][];
}

export interface SqlRunMessage {
  kind: 'info' | 'error';
  text: string;
  /** The line of the text it is about (1-based). */
  line?: number;
  column?: number;
}

export interface SqlQueryDraft {
  id: number;
  title: string;
  database: string;
  text: string;
  dirty?: boolean;
}

export interface SqlQueryDrafts {
  queries: SqlQueryDraft[];
  activeId: number;
}

export interface SqlRunResult {
  results: SqlResultSet[];
  messages: SqlRunMessage[];
  ms: number;
  /** How reads only were kept: PostgreSQL's READ ONLY transaction, or Ridestack's classification (SQL Server). */
  guard: 'readOnlyTransaction' | 'classified';
  /** Stopped with Stop. */
  cancelled?: boolean;
  /** Refused before sending, and why (a write where the tab reads only). */
  refused?: string;
  /** A change (write): what it did, or why it was rolled back. */
  change?: SqlChangeResult;
}

/** What IntelliSense knows of a database (13A), read once. */
export interface SqlCatalog {
  objects: { schema: string; name: string; kind: SqlObjectKind; columns: { name: string; type: string; nullable: boolean }[] }[];
  foreignKeys: { schema: string; table: string; columns: string[]; refSchema: string; refTable: string; refColumns: string[] }[];
  routines: { schema: string; name: string; kind: 'procedure' | 'function'; params: { name: string; type: string }[] }[];
}

/** The server's word on a statement, without running it (sp_describe_first_result_set, PREPARE). */
export interface SqlDescribeResult {
  ok: boolean;
  message?: string;
  /** Where the error is, 1-based. */
  line?: number;
  column?: number;
}

/** One check of a connection being made (the Verify step of 14A). */
export interface SqlCheckStep {
  id: 'reach' | 'tls' | 'firewall' | 'login' | 'database' | 'rights';
  status: 'ok' | 'warn' | 'fail' | 'skip';
  title: string;
  detail?: string;
  /** What fixes it: a script to give the database's admin, or a page to open. */
  fix?: { kind: 'script'; label: string; text: string } | { kind: 'link'; label: string; url: string };
}

export interface SqlCheckReport {
  steps: SqlCheckStep[];
  /** The server, when Ridestack got in. */
  info?: SqlServerInfo;
  /** User databases discovered on the server (via TDS sys.databases/pg_database, or ARM for Entra ID). */
  databases?: string[];
  /** How `databases` were listed: directly from the SQL server ('tds') or Azure Resource Manager ('arm'). */
  databaseSource?: 'tds' | 'arm';
  /**
   * True when an Entra ID sign-in reached the server and passed the firewall, but `master`/`postgres`
   * refused the principal (SQL error 4060 / 42501): the user is a contained database user and must pick a database.
   */
  needsDatabase?: boolean;
}

// ─── Changes (lot 2): the ticket, the console's writes, object versions ─────────────────────

/** The kinds of statement a change is made of (decision 17A: one rule each). */
export type SqlChangeKind = 'insert' | 'update' | 'delete' | 'merge' | 'truncate' | 'create' | 'alter' | 'drop' | 'exec' | 'grant' | 'kill' | 'other';

/** A cell's new value, as text cast to the column's type (null: NULL). */
export interface SqlCellChange {
  column: string;
  value: string | null;
}

/** One change of a ticket (decision 4A): a row changed, deleted or added. */
export type SqlEdit =
  | {
      kind: 'update';
      /** The row's key as text, in the table's key order. */
      key: (string | null)[];
      /** Its version as read: the row is changed only if it is still the same. */
      version?: string | null;
      /** The values the window showed of the changed cells, checked when the table has no version. */
      expected?: Record<string, SqlValue>;
      set: SqlCellChange[];
      /** Values as Ridestack read them (a return ticket's): cast exactly, not as typed. */
      exact?: boolean;
    }
  | { kind: 'delete'; key: (string | null)[]; version?: string | null; expected?: Record<string, SqlValue> }
  | {
      kind: 'insert';
      values: SqlCellChange[];
      exact?: boolean;
      /** The identity column's value is given (a deleted row put back). */
      withIdentity?: boolean;
    };

/** The changes waiting on one table, reviewed, tried and applied together. */
export interface SqlTicket {
  database: string;
  schema: string;
  table: string;
  edits: SqlEdit[];
  /** The opposite of an applied ticket (its return ticket). */
  undo?: boolean;
}

/** What the user did before a change, which the environment's rules may ask for. */
export interface SqlConsent {
  /** The table's or object's name, typed where the environment asks. */
  typedName?: string;
  /** Why, for the journal (decision 17A). */
  reason?: string;
  /** The dry run that came first (SqlChangeResult.dryRunId). */
  dryRunId?: string;
  /** "Asks" alone: the second reading started (sqlAsk). */
  askId?: string;
  /** The seat belt was read and the change goes on (no WHERE, more rows than it lets through). */
  beltOverride?: boolean;
  /** The seat belt stopped at this many rows: let this many through. */
  allowRows?: number;
}

/** Why a change was stopped before it was kept (5A's seat belt, 17A's rules). */
export interface SqlStop {
  kind: 'noWhere' | 'rows' | 'rule' | 'conflict' | 'locked';
  text: string;
  /** Rows it would have changed. */
  rows?: number;
  /** The belt lets it through when asked again with beltOverride or allowRows. */
  overridable?: boolean;
}

/** A ticket or a change of the console, tried (rolled back) or applied (one transaction). */
export interface SqlChangeResult {
  mode: 'dryRun' | 'applied' | 'stopped';
  /** Rows changed, or that would change. */
  rows: number;
  /** Edits of a ticket whose row changed since it was read, or is gone (the ticket wasn't applied). */
  conflicts: { edit: number; reason: string }[];
  ms: number;
  /** A dry run's id, for the consent of the change that follows. */
  dryRunId?: string;
  /** An applied ticket's opposite: one click undoes it while nobody changed those rows. */
  returnTicket?: SqlTicket;
  stop?: SqlStop;
  /** The journal's entry (an environment that keeps one). */
  journalId?: string;
}

/** A view's or routine's definition kept by Ridestack (Versions), on this computer. */
export interface SqlObjectVersion {
  id: string;
  at: number;
  definition: string;
  /** "Before Apply", "Kept", "Restored". */
  note: string;
}

export interface SqlDefinitionChange {
  database: string;
  schema: string;
  name: string;
  kind: SqlObjectKind;
  /** The definition as edited (CREATE … or ALTER …). */
  text: string;
  dryRun: boolean;
  /** Keep the current version first (on by default). */
  keep: boolean;
  consent?: SqlConsent;
}

/** Rows read again by key, in full, for Export and Copy as INSERT. */
export interface SqlRowsByKey {
  columns: SqlResultColumn[];
  rows: SqlValue[][];
  /** The same values as exact text (CONVERT … 126, ::text), for INSERT scripts. */
  texts: (string | null)[][];
}

// ─── Changes on PROD (lot 2b, decision 17A) ─────────────────────────────────────────────────

/** What a kind of statement may do on an environment: never, after a second look (asks), or yes. */
export type SqlAllow = 'never' | 'asks' | 'yes';

/** What a statement needs before it runs. */
export type SqlNeed = 'where' | 'reason' | 'dryRun' | 'copyBefore' | 'online' | 'migration';

export interface SqlKindRule {
  allow: SqlAllow;
  /** Rows a statement may change: checked by the plan before, by the transaction while it runs. Null: no limit. */
  maxRows?: number | null;
  needs: SqlNeed[];
  /** Only in the change window (or with the glass broken). */
  inWindow: boolean;
}

/** An object's own rule, stronger than the kinds' in both directions. */
export interface SqlRuleException {
  /** "dbo.AuditLog", "public.products", or a name alone (any schema). */
  object: string;
  /** The kinds it is about; absent: every kind. */
  kinds?: SqlChangeKind[];
  allow?: SqlAllow;
  maxRows?: number;
  note?: string;
}

/** The change window, in this computer's time. */
export interface SqlChangeWindow {
  /** 0 Sunday … 6 Saturday. */
  days: number[];
  /** "07:00". */
  from: string;
  /** "19:00". */
  to: string;
}

/** A freeze: only the glass lets a change through. Dates as YYYY-MM-DD, both included. */
export interface SqlFreeze {
  from: string;
  to: string;
  label: string;
}

/** An environment's rules for database changes (Settings › Environments › Database changes). */
export interface SqlRules {
  on: boolean;
  kinds: Record<SqlChangeKind, SqlKindRule>;
  exceptions: SqlRuleException[];
  window: SqlChangeWindow | null;
  freezes: SqlFreeze[];
  /** The tab reads with the saved login; changes go with a write login asked once per tab. */
  writeLogin: boolean;
}

/** One light of the verdict: what the rules say of a change. */
export interface SqlCheck {
  light: 'go' | 'wait' | 'stop' | 'info';
  title: string;
  text: string;
  /** What lifts a wait: a reason, a dry run, the second look, the name, the window (or the glass), a write login. */
  need?: 'reason' | 'dryRun' | 'ask' | 'name' | 'window' | 'writeLogin';
}

/** What the rules say of a change before it runs (Try a statement, the PROD panel). */
export interface SqlAssessment {
  /** No rules on this environment: the tab's level and the seat belt decide (lot 2a). */
  on: boolean;
  verdict: 'go' | 'wait' | 'stop';
  checks: SqlCheck[];
  /** Rows by the plan (a statement) or counted (a ticket); null: unknown. */
  rows: number | null;
  maxRows: number | null;
  needs: { reason: boolean; dryRun: boolean; ask: boolean; name: string | null; writeLogin: boolean; copyBefore: boolean };
  /** The write login is open for this tab. */
  writeLoginReady?: boolean;
  glass?: SqlGlass | null;
  /** How it goes through, for the journal: "rule: Yes", "a second look", "the glass", "exception: dbo.Products". */
  how?: string;
}

/** The glass broken for an incident: the window and the second look stand aside until `until`. */
export interface SqlGlass {
  until: number;
  reason: string;
}

/** A line of the journal of an environment with rules: every change, who, why, how it went through. */
export interface SqlJournalEntry {
  id: string;
  at: number;
  /** The connection's label. */
  connection: string;
  database: string;
  statement: string;
  kinds: SqlChangeKind[];
  rows: number | null;
  reason?: string;
  /** "rule: Yes", "a second look", "the glass", "exception: dbo.Products". */
  how: string;
  /** The rows before, kept 30 days on this computer: Restore. */
  copyId?: string;
  copyRows?: number;
  /** The copy is gone (older than 30 days). */
  copyGone?: boolean;
  /** What it was about, for Restore. */
  table?: { schema: string; name: string };
}

/** What the window asks the rules about. */
export type SqlAssessRequest =
  | { kind: 'console'; database: string; text: string; migration?: { workspaceId: string; path: string } }
  | { kind: 'ticket'; ticket: SqlTicket }
  | { kind: 'definition'; change: SqlDefinitionChange }
  /** The Model's migration ticket (lot 4). */
  | { kind: 'migration'; database: string; changes: SqlModelChange[] }
  /** A session cancelled or killed from Activity (lot 5): the rule of its kind, its id typed. */
  | { kind: 'kill'; id: number; action: SqlKillAction };

/**
 * A chart or the Statistics an AI assistant asked for (lot 3, MCP `chart` and `profile`): the
 * read and the spec, never the rows (the console runs the read again). Kept in main until the
 * connection's tab takes it; a reading the assistant writes after (`show_reading`) comes with
 * the same id.
 */
export interface SqlAssistantItem {
  id: string;
  /** A migration (lot 4, MCP propose_migration): changes for the Model's ticket, never applied by the assistant. */
  kind: 'chart' | 'profile' | 'migration' | 'mapping';
  /** The saved connection it is for. */
  connectionId: string;
  database: string;
  sql: string;
  spec?: SqlChartSpec;
  title?: string;
  /** The assistant, as Ridestack names it ("Claude Desktop"). */
  client: string;
  /** The user's request, in the assistant's words. */
  request?: string;
  /** What the assistant reads in it. */
  reading?: string;
  /** Sent to the assistant as aggregates only (a locked connection). */
  aggregatesOnly: boolean;
  /** A migration's changes (kind migration). */
  changes?: SqlModelChange[];
  /** A value mapping proposed for a column (kind mapping, MCP propose_value_mapping): never kept before the user accepts it. */
  mapping?: { target: SqlValueMapTarget; map: SqlValueMap; why?: string };
  at: number;
}

/** Told to the window when an assistant's chart, statistics or reading arrives. */
export interface SqlAssistantEvent {
  connectionId: string;
  label: string;
  kind: 'chart' | 'profile' | 'reading' | 'migration' | 'mapping';
  client: string;
  /** A tab is open on the connection: it takes the item; otherwise a toast offers to open it. */
  open: boolean;
}

/** A chart pinned to the connection's board (lot 3): its read and spec, never data. */
export interface SqlPinnedChart {
  id: string;
  title: string;
  database: string;
  sql: string;
  spec: SqlChartSpec;
  /** Made by an assistant (its name), or by the user. */
  by?: string;
  request?: string;
  at: number;
}

/** What Ask Claude asks the assistant: the request and the chart, never its rows. */
export interface SqlAskRequest {
  request: string;
  database: string;
  sql: string;
  spec: SqlChartSpec;
  columns: { name: string; type?: string }[];
  /** The assistant's chart being changed: its session is asked first. */
  itemId?: string;
}

export type SqlAskResult =
  /** The assistant answered through MCP sampling: the new spec, and what it said. */
  | { mode: 'sampled'; spec: SqlChartSpec; client: string; said?: string }
  /** No assistant connected lets Ridestack ask (sampling): the request, ready to paste. */
  | { mode: 'copy'; text: string; reason: string };

// ─── Modelling, migrations, workspaces (lot 4, decisions 12A and 15A) ───────────────────────

/** A column of the model: as the engine writes its type ("nvarchar(120)", "timestamptz"). */
export interface SqlModelColumn {
  name: string;
  type: string;
  nullable: boolean;
  /** Its default as SQL ("0", "sysutcdatetime()", "'new'"). */
  default?: string;
  identity?: boolean;
  /** A computed (generated) column: its expression. The model shows it, never changes it. */
  computed?: string;
}

/** An index of the model other than the primary key. */
export interface SqlModelIndex {
  name: string;
  columns: string[];
  include?: string[];
  unique: boolean;
  /** A filtered (partial) index's WHERE. */
  filter?: string;
}

export interface SqlModelForeignKey {
  name: string;
  columns: string[];
  refSchema: string;
  refTable: string;
  refColumns: string[];
  onDelete?: string;
  onUpdate?: string;
}

export interface SqlModelTable {
  schema: string;
  name: string;
  columns: SqlModelColumn[];
  primaryKey?: { name: string; columns: string[] };
  indexes: SqlModelIndex[];
  foreignKeys: SqlModelForeignKey[];
  /** Rows, from the catalog's statistics (the risk of a change); absent for a new table. */
  rows?: number;
}

/** A schema as the Model shows it: read from a database, started empty, or imported from a .sql file. */
export interface SqlModel {
  engine: SqlEngine;
  tables: SqlModelTable[];
  /** Tables the reading left out (a database with more than the Model reads). */
  more?: number;
}

/** One change of a migration ticket (12A): what the Model scripts, engine by engine. */
export type SqlModelChange =
  | { kind: 'addTable'; table: SqlModelTable }
  | { kind: 'dropTable'; schema: string; table: string }
  | { kind: 'addColumn'; schema: string; table: string; column: SqlModelColumn }
  | { kind: 'dropColumn'; schema: string; table: string; column: string }
  | { kind: 'alterColumn'; schema: string; table: string; from: SqlModelColumn; to: SqlModelColumn }
  | { kind: 'addIndex'; schema: string; table: string; index: SqlModelIndex }
  | { kind: 'dropIndex'; schema: string; table: string; index: string }
  | { kind: 'addForeignKey'; schema: string; table: string; key: SqlModelForeignKey }
  | { kind: 'dropForeignKey'; schema: string; table: string; key: string };

/** What a change does to the database while it runs (12A): instant, online, a rewrite or a lock, a loss, a failure. */
export type SqlRisk = 'instant' | 'online' | 'rewrite' | 'loss' | 'fail';

/** What Ridestack reads of the database before it scripts a ticket (the risks). */
export interface SqlMigrationFacts {
  /** Rows by "schema.table". */
  rows: Record<string, number>;
  /** NULLs by "schema.table.column", for the columns becoming NOT NULL. */
  nulls: Record<string, number>;
  /** Indexes can be built ONLINE (SQL Server Enterprise, Developer, Azure SQL); PostgreSQL always builds CONCURRENTLY. */
  online: boolean;
  /** Adding a NOT NULL column with a constant default is metadata only (SQL Server Enterprise, Azure SQL; PostgreSQL 11+). */
  metadataDefaults: boolean;
}

/** A migration tool's history in a database: EF Core's __EFMigrationsHistory or Flyway's flyway_schema_history. */
export interface SqlMigrationHistory {
  tool: 'ef' | 'flyway';
  /** "dbo.__EFMigrationsHistory", "public.flyway_schema_history". */
  table: string;
  entries: { id: string; description?: string; script?: string; checksum?: number | null; success: boolean; at?: string }[];
}

/** A migration ticket tried or applied (12A): its statements in a transaction, the online ones after it. */
export interface SqlMigrationRequest {
  database: string;
  changes: SqlModelChange[];
  dryRun: boolean;
  consent?: SqlConsent;
}

export interface SqlMigrationResult {
  mode: 'dryRun' | 'applied' | 'stopped';
  /** Statements run (kept or rolled back). */
  statements: number;
  /** The statement that failed (0-based in the script's order) and the server's words. */
  failed?: { index: number; statement: string; message: string };
  /** A dry run tries the transaction only: what runs after it (ONLINE, CONCURRENTLY) isn't tried. */
  notTried?: number;
  ms: number;
  dryRunId?: string;
  journalId?: string;
}

/** A SQL connection compared with the Model (12A's DEV ↔ PROD). */
export interface SqlCompareResult {
  /** The other side's schema, read now. */
  model: SqlModel;
  label: string;
  facts: SqlMigrationFacts;
}

/** A connection a workspace names (.ridestack/workspace.json): by name and environment, never a secret. */
export interface SqlWorkspaceConnection {
  name: string;
  engine: SqlEngine;
  environment?: string;
  database?: string;
  /** How a teammate signs in ("entra", "sql", "password"): a hint, never the secret. */
  signIn?: string;
}

/** .ridestack/workspace.json, checked. */
export interface SqlWorkspaceConfig {
  ridestack: 1;
  name: string;
  connections: SqlWorkspaceConnection[];
  /** Where the queries are ("queries/"). */
  queries?: string;
  migrations?: { tool: 'ef-core' | 'flyway' | 'liquibase' | 'sql'; path: string };
}

/** A password or a key found in a workspace's file: masked, its line, what it looked like. */
export interface SqlFoundSecret {
  line: number;
  /** "a password in a connection string", "a password in a URL"… */
  what: string;
  /** The value's place in the file's text. */
  start: number;
  end: number;
  /** The connection string around it can be saved as a Ridestack connection (Move to Ridestack). */
  movable: boolean;
}

export type SqlWorkspaceFileKind = 'query' | 'migration' | 'config' | 'doc' | 'other';

export interface SqlWorkspaceFile {
  /** Relative to the folder, with / ("queries/best-sellers.sql"). */
  path: string;
  kind: SqlWorkspaceFileKind;
  size: number;
  /** Passwords found in it (signalled in the tree). */
  secrets: number;
}

/** A migration file of the folder and its state in each database the workspace names. */
export interface SqlMigrationFileState {
  path: string;
  tool: 'ef' | 'flyway';
  /** EF's MigrationId, Flyway's version. */
  id: string;
  description: string;
  /** Flyway's checksum of the file, as Flyway computes it. */
  checksum?: number;
  /** By connection name. */
  states: Record<string, { state: 'applied' | 'pending' | 'checksum' | 'failed' | 'unknown'; at?: string }>;
}

/** A workspace's migrations, per connection it names (read with their history). */
export interface SqlWorkspaceMigrations {
  tool: 'ef' | 'flyway' | null;
  /** The connections read, by name: their saved connection, or why they weren't read. */
  connections: { name: string; savedId?: string; environment?: string; error?: string; history: boolean }[];
  files: SqlMigrationFileState[];
  /** In a database's history but not in the folder. */
  missing: { connection: string; id: string }[];
}

/** An open workspace as the window shows it. */
export interface SqlWorkspaceView {
  id: string;
  name: string;
  path: string;
  /** The git branch, from .git/HEAD. */
  branch?: string;
  files: SqlWorkspaceFile[];
  config: SqlWorkspaceConfig | null;
  /** workspace.json couldn't be read, and why. */
  configError?: string;
  /** The migrations tool the folder shows (workspace.json, or its files). */
  migrations: { tool: 'ef' | 'flyway' | 'liquibase' | 'sql'; path: string } | null;
  /** More files than Ridestack lists. */
  truncated?: boolean;
  /** What the window last showed (a closed workspace comes back as it was). */
  lastFile?: string;
}

export interface SqlWorkspaceFileText {
  path: string;
  /** Line endings as "\n"; the file's own come back on save. Secrets masked. */
  text: string;
  eol: '\n' | '\r\n';
  secrets: SqlFoundSecret[];
  /** Holds a secret: read only until it is moved to Ridestack. */
  readOnly: boolean;
  /** A migration file's tool and id. */
  migration?: { tool: 'ef' | 'flyway'; id: string };
}

export interface SqlRecentWorkspace {
  path: string;
  name: string;
  branch?: string;
  at: number;
  pinned: boolean;
}

export interface SqlWorkspacesState {
  open: { id: string; name: string; path: string }[];
  recents: SqlRecentWorkspace[];
}

/** A migration made by the Model, saved in a workspace's folder (never over an existing file). */
export interface SqlSaveMigration {
  workspaceId: string;
  files: { path: string; text: string }[];
}

/** The SQL explorer's calls, bound to a connection tab. */
// ─── Activity and health (lot 5, decision 7A) ──────────────────────────────────────────────

/** What a session is doing, as the departures board says it. */
export type SqlSessionState = 'running' | 'blocked' | 'idleInTx' | 'sleeping';

/** One session on the server (sys.dm_exec_sessions and requests, pg_stat_activity). */
export interface SqlActivitySession {
  /** SQL Server's session_id, PostgreSQL's pid. */
  id: number;
  login: string;
  application: string;
  host?: string;
  database: string;
  state: SqlSessionState;
  /** What it waits on: LCK_M_U, "Lock: transactionid", "IO: DataFileRead". */
  wait?: string;
  /** The sessions it waits for (blocking_session_id, pg_blocking_pids). */
  blockedBy: number[];
  /** Seconds of its statement (running, blocked), else of its transaction, else since its last statement. */
  seconds: number;
  /** Seconds its open transaction has lasted. */
  txSeconds?: number;
  /** Its statement (running) or its last one; absent when the login can't read it or an assistant is served a locked connection. */
  sql?: string;
  /** Locks it holds. */
  locks?: number;
  /** It has written in its transaction (SQL Server: log records; PostgreSQL: a transaction id). */
  wrote?: boolean;
  /** Log records its transaction wrote (SQL Server), about the rows it changed. */
  logRecords?: number;
  /** Bytes of log its transaction wrote (SQL Server): what a rollback undoes. */
  logBytes?: number;
  /** A system session (SQL Server's is_user_process = 0, PostgreSQL's background workers). */
  system: boolean;
  /** Ridestack's own connection (this computer, this login, its application name): never killed from here. */
  own: boolean;
}

/** What the login may see and do on the activity, as pips. */
export interface SqlActivityRights {
  /** Every session, and their statements (VIEW SERVER STATE, pg_monitor or pg_read_all_stats). */
  seeAll: boolean;
  /** Cancel and kill other sessions (ALTER ANY CONNECTION, pg_signal_backend). */
  signal: boolean;
  /** The right to ask for each, in the engine's words. */
  seeRight: string;
  signalRight: string;
}

/** One traffic jam: the session that blocks, and the ones that wait behind it, nearest first. */
export interface SqlJam {
  head: number;
  /** Every session waiting behind the head, directly or through another, breadth first. */
  waiting: { id: number; depth: number; blockedBy: number }[];
  /** The sessions block each other in a circle (a deadlock the server hasn't broken yet): `head` is the circle's lowest id. */
  circle?: boolean;
}

/** The activity board, read every 5 s while it shows. */
export interface SqlActivity {
  at: number;
  sessions: SqlActivitySession[];
  jams: SqlJam[];
  /** What the sessions wait on now, the largest first. */
  waits: { name: string; sessions: number }[];
  rights: SqlActivityRights;
  /** Other users' sessions aren't listed (the login sees only its own). */
  partial?: string;
}

export type SqlKillAction = 'cancel' | 'kill';

/** What a cancel or a kill would undo, read just before it is asked. */
export interface SqlKillPreview {
  action: SqlKillAction;
  session: SqlActivitySession;
  /** Refused at once (a system session, this tab's own, cancel on SQL Server…): why. */
  refused?: string;
  /** The statement Ridestack will run (KILL 69, SELECT pg_terminate_backend(51877)). */
  statement: string;
  /** What it undoes, in sentences. */
  effects: string[];
  /** The right it needs, and whether the login has it. */
  right: string;
  hasRight: boolean;
  /** Sessions waiting behind it, freed when it ends. */
  freed: number;
  /** The name to type: the session's id, where the environment asks it. */
  name: string;
  /** The environment asks to type it (without rules for database changes; with them, SqlProdPanel says). */
  askName?: boolean;
  /** The environment lets this tab only read: why. */
  locked?: string;
}

export interface SqlKillResult {
  done: boolean;
  /** "Session 69 killed · its transaction rolled back". */
  text: string;
  journalId?: string;
}

export type SqlHealthLevel = 'act' | 'look' | 'ok' | 'locked' | 'partial';

/** One sticker of the health check: what was seen, why it matters, what to do. */
export interface SqlHealthCheck {
  id: string;
  level: SqlHealthLevel;
  title: string;
  why: string;
  /** What to do, in words ("Review CREATE INDEX…"). */
  action?: string;
  /** The remedy as SQL to review in the console, never run by itself. */
  fix?: string;
  /** The remedy changes the schema (CREATE, DROP, ALTER INDEX). */
  ddl?: boolean;
  /** It is about the activity: the button opens the traffic jam. */
  activity?: boolean;
  activitySession?: number;
  /** Locked: the right to ask. */
  right?: string;
}

export interface SqlHealth {
  at: number;
  database: string;
  checks: SqlHealthCheck[];
}

/** A database's message tables (lot 6), as the tree lists them. */
export interface SqlMessageTables {
  database: string;
  queues: SqlMessageQueue[];
  /** pgmq's version, when the extension is installed. */
  pgmq?: string;
}

export interface SqlMessageQueue {
  /** What the tab's broker views read (its id is the provider's). */
  node: EntityNode;
  /** The framework, as the card says it: "NServiceBus queue", "MassTransit queue", "pgmq archive". */
  kind: string;
  /** Where its messages are: "dbo.OrdersEndpoint", "transport.message_delivery". */
  table: string;
  /** The columns that made Ridestack recognize it. */
  columns: string[];
  /** Its error queue, its archive, its origin: names of other queues of the list. */
  related?: { label: string; name: string }[];
}

export interface SqlSessionApi {
  /**
   * The message tables of a database (lot 6, 10A), found by their columns: NServiceBus's,
   * MassTransit's, pgmq's. Each opens as a queue of the tab (its node goes to the broker views).
   */
  /** `generation`: the tree's refresh counter, so the catalogs are read once per Refresh. */
  sqlMessageTables(database: string, generation?: number): Promise<SqlMessageTables>;
  /** The departures board: sessions, traffic jams, waits (lot 5). */
  sqlActivity(database?: string): Promise<SqlActivity>;
  /** What cancelling or killing a session would undo, read now. */
  sqlKillPreview(id: number, action: SqlKillAction): Promise<SqlKillPreview>;
  /** Cancels or kills a session, through the environment's rules (the id typed, the journal). */
  sqlKill(id: number, action: SqlKillAction, consent?: SqlConsent): Promise<SqlKillResult>;
  /** The health check of a database and its server: stickers, each with what to do. */
  sqlHealth(database: string): Promise<SqlHealth>;
  sqlInfo(): Promise<SqlServerInfo>;
  sqlDatabases(): Promise<SqlDatabase[]>;
  sqlObjects(database: string): Promise<SqlObject[]>;
  sqlTable(database: string, schema: string, name: string): Promise<SqlTableDetails>;
  /** CREATE TABLE …, CREATE VIEW …, a routine's definition, from the catalog. */
  sqlDdl(database: string, schema: string, name: string, kind: SqlObjectKind): Promise<string>;
  sqlPage(req: SqlPageRequest): Promise<SqlPage>;
  /** One row in full, its heavy columns too, by its cursor (SqlRow.cursor). */
  sqlRow(req: SqlPageRequest, cursor: (string | null)[]): Promise<{ columns: SqlResultColumn[]; cells: SqlValue[] } | null>;
  sqlPlan(req: SqlPageRequest): Promise<SqlPlanGauge>;
  sqlCount(req: SqlPageRequest): Promise<number>;
  sqlSearch(database: string, text: string): Promise<SqlSearchHit[]>;
  sqlRun(req: SqlRunRequest): Promise<SqlRunResult>;
  sqlRunningSession(runId: string): Promise<number | null>;
  sqlCancel(runId: string): Promise<void>;
  /** Invokes a cancellable SQL session call bound to `opId` for Stop in the status bar. */
  sqlOp(opId: string, method: string, args: unknown[]): Promise<unknown>;
  sqlCatalog(database: string): Promise<SqlCatalog>;
  sqlDescribe(database: string, text: string): Promise<SqlDescribeResult>;
  /** Optimize (lot ①): the query's estimated plan read by Ridestack's rules; nothing runs, nothing is sent. */
  sqlTune(req: SqlTuneRequest): Promise<SqlTuneReview>;
  /** « Mute this rule here »: a rule muted (or not) for this query and table on this connection. */
  sqlTuneMute(fingerprint: string, rule: SqlTuneRule, table: string | undefined, muted: boolean): Promise<void>;
  /** The value mappings of a database's integer columns (shared between its twins). */
  sqlValueMaps(database: string): Promise<SqlValueMapEntry[]>;
  sqlSaveValueMap(target: SqlValueMapTarget, map: Omit<SqlValueMap, 'at'>): Promise<SqlValueMapEntry>;
  sqlDeleteValueMap(target: SqlValueMapTarget): Promise<void>;
  /** A join mapping's labels for the values shown, read by key. */
  sqlJoinLabels(database: string, join: SqlJoinMap, values: string[]): Promise<SqlJoinLabels>;
  /** « Find the enum with Claude Code »: a request to the assistant on standby, built by Ridestack (no values). */
  sqlMappingToStandby(target: SqlValueMapTarget, type?: string): Promise<StandbyRequest>;
  /** A ticket tried in a transaction rolled back, or applied in one, each row checked by its version. */
  sqlApplyTicket(ticket: SqlTicket, dryRun: boolean, consent?: SqlConsent): Promise<SqlChangeResult>;
  /** Rows read again by key in full (checked rows: Export, Copy as INSERT). */
  sqlRowsByKey(database: string, schema: string, table: string, keys: (string | null)[][]): Promise<SqlRowsByKey>;
  /** The versions of a view or routine Ridestack kept, newest first. */
  sqlVersions(database: string, schema: string, name: string): Promise<SqlObjectVersion[]>;
  /** Keeps the object's current definition as a version. */
  sqlKeepVersion(database: string, schema: string, name: string, kind: SqlObjectKind): Promise<SqlObjectVersion>;
  /** A view's or routine's new definition, tried or applied (ALTER, CREATE OR REPLACE). */
  sqlApplyDefinition(change: SqlDefinitionChange): Promise<SqlChangeResult>;
  /** What the environment's rules say of a change (17A), before it runs. */
  sqlAssess(req: SqlAssessRequest, consent?: SqlConsent): Promise<SqlAssessment>;
  /** "Asks" alone: starts the second look; the change may run 30 s later, with the name. */
  sqlAsk(): Promise<{ askId: string; readyAt: number }>;
  /** The login that writes, asked once for the tab (kept in memory, never saved), checked by signing in. */
  sqlWriteLogin(user: string, password: string): Promise<void>;
  /** Breaks the glass for an incident: the window and the second look stand aside for `minutes`. */
  sqlBreakGlass(minutes: number, reason: string): Promise<SqlGlass>;
  sqlEndGlass(): Promise<void>;
  /** The journal of the connection's environment, newest first. */
  sqlJournal(): Promise<SqlJournalEntry[]>;
  /** A ticket that puts back the rows a journal line copied before it changed them. */
  sqlRestoreTicket(journalId: string): Promise<SqlTicket>;
  /** The charts and statistics assistants sent for this tab's saved connection, taken once. */
  sqlAssistantTake(): Promise<SqlAssistantItem[]>;
  /** Ask Claude: the assistant changes the chart's spec through MCP sampling, or the request is made ready to paste. */
  sqlAskAssistant(req: SqlAskRequest): Promise<SqlAskResult>;
  /** Send to Claude Code (the assistant on standby): the same request, queued for it; its chart comes to the console. */
  sqlSendToStandby(req: SqlAskRequest): Promise<StandbyRequest>;
  /** The charts pinned to the connection's board (none for a connection used once). */
  sqlBoard(): Promise<SqlPinnedChart[]>;
  sqlPin(chart: Omit<SqlPinnedChart, 'id' | 'at'>): Promise<SqlPinnedChart[]>;
  sqlUnpin(id: string): Promise<SqlPinnedChart[]>;
  /** The database's schema for the Model (lot 4). */
  sqlModel(database: string): Promise<SqlModel>;
  /** What the risks of these changes are read from: rows, NULLs, what the server builds ONLINE. */
  sqlMigrationFacts(database: string, changes: SqlModelChange[]): Promise<SqlMigrationFacts>;
  /** EF Core's or Flyway's history in the database; null when neither manages it. */
  sqlMigrationHistory(database: string): Promise<SqlMigrationHistory | null>;
  /** The Model's ticket tried (rolled back) or applied, through the environment's rules. */
  sqlApplyMigration(req: SqlMigrationRequest): Promise<SqlMigrationResult>;
  /** Another saved SQL connection's schema, to compare with the Model (DEV ↔ PROD); reads only. */
  sqlCompare(savedId: string, database: string): Promise<SqlCompareResult>;
}

/** The workspaces (lot 4, decision 15A): folders opened beside the databases. */
export interface SqlWorkspacesApi {
  wsState(): Promise<SqlWorkspacesState>;
  /** Asks for a folder and opens it; null when cancelled. */
  wsOpenFolder(): Promise<SqlWorkspaceView | null>;
  /** Opens a recent folder again. */
  wsOpen(path: string): Promise<SqlWorkspaceView>;
  wsClose(id: string): Promise<SqlWorkspacesState>;
  wsPin(path: string, pinned: boolean): Promise<SqlWorkspacesState>;
  wsForget(path: string): Promise<SqlWorkspacesState>;
  /** The folder read again: its files, workspace.json, its migrations' tool. */
  wsView(id: string): Promise<SqlWorkspaceView>;
  wsReadFile(id: string, path: string): Promise<SqlWorkspaceFileText>;
  /** Saves a file as the editor holds it, with the file's own line endings. */
  wsSaveFile(id: string, path: string, text: string): Promise<SqlWorkspaceFileText>;
  /** Writes new files (a migration saved by the Model, a new query), never over an existing one. */
  wsCreateFiles(save: SqlSaveMigration): Promise<SqlWorkspaceView>;
  /** Writes .ridestack/workspace.json (checked: no secret). */
  wsSaveConfig(id: string, config: SqlWorkspaceConfig): Promise<SqlWorkspaceView>;
  /** The migrations' state in each database the workspace names. */
  wsMigrations(id: string): Promise<SqlWorkspaceMigrations>;
  /** Saves the connection string around a found password as a Ridestack connection, and takes the password out of the file. */
  wsMoveSecret(id: string, path: string, index: number, label: string): Promise<{ connection: SavedConnection; file: SqlWorkspaceFileText }>;
  /** Remembers the file shown (a workspace comes back as it was left). */
  wsSetLastFile(id: string, path: string): Promise<void>;
  /** Asks for a .sql file and reads it (the Model's import). */
  sqlOpenSqlFile(): Promise<{ name: string; text: string } | null>;
}

// ─── GraphQL APIs (feature graphql) ─────────────────────────────────────────────────────────

/**
 * Where a GraphQL API's token comes from (decision 5A): none, pasted, Basic, Microsoft Entra ID
 * (lot ①), OAuth 2.0 client credentials and OAuth 2.0 in the browser, code and PKCE (lot ②). Never
 * the implicit flow nor the password grant: OAuth 2.1 drops them.
 */
export type GraphqlAuth = 'none' | 'bearer' | 'basic' | 'entra' | 'oauth-client' | 'oauth-browser';

/** OAuth 2.0 (decision 5A): the provider found by OpenID Connect, or its endpoints given. */
export interface GraphqlOAuth {
  /** The issuer ("https://login.contoso.com"): its /.well-known/openid-configuration names the endpoints. */
  issuer?: string;
  tokenUrl?: string;
  /** The browser's flow. */
  authorizeUrl?: string;
  clientId: string;
  /** Client credentials: a secret… */
  clientSecret?: string;
  /** …or a certificate: its PEM (the private key, and the certificate for its thumbprint), signed client assertion. */
  certificate?: string;
  scope?: string;
  /** RFC 8707's resource, for providers that ask for one. */
  resource?: string;
  /** The key of its tokens in Ridestack's sealed store (the refresh token of the browser's flow). */
  key: string;
}

/** A header sent with every request; a secret one is sealed and never shown again. */
export interface GraphqlHeaderEntry {
  name: string;
  value: string;
  secret?: boolean;
}

/** A GraphQL API (an endpoint over HTTP), sealed by safeStorage like every secret. */
export interface GraphqlSecret {
  broker: 'graphql';
  /** "https://orders-api.contoso.com/graphql". */
  url: string;
  auth: GraphqlAuth;
  /** A pasted Bearer token (auth bearer). */
  token?: string;
  /** Basic (auth basic). */
  user?: string;
  password?: string;
  /** Entra ID: the directory, the account signed in to Ridestack (MSAL's home account ID) and its user name, the scope asked. */
  tenantId?: string;
  accountId?: string;
  username?: string;
  scope?: string;
  /** The audience the API expects (the 401's resource_id), checked against a token's aud before it is sent. */
  audience?: string;
  headers?: GraphqlHeaderEntry[];
  /** Seconds a request may take (30 by default). */
  timeout?: number;
  /** An SDL to read when the API hides its schema (decision 7A). */
  schemaUrl?: string;
  /** OAuth 2.0 (auth oauth-client, oauth-browser). */
  oauth?: GraphqlOAuth;
}

/** What may be shown of a saved GraphQL API to edit it: its address and source, never a token, a password or a secret header's value. */
export interface GraphqlDetails {
  broker: 'graphql';
  url: string;
  auth: GraphqlAuth;
}

/** A check of a token's boarding pass (decision 6A): ok, a warning, a refusal, or can't tell. */
export interface GraphqlPassCheck {
  id: 'audience' | 'expiry' | 'notBefore' | 'opaque';
  state: 'ok' | 'warn' | 'fail' | 'unknown';
  title: string;
  detail: string;
}

/** A token as the window may see it: decoded on this computer, never the token itself. */
export interface GraphqlPass {
  kind: 'jwt' | 'opaque';
  /** "eyJ0eXAiOiJK…•••• (1,412 characters)". */
  mask: string;
  length: number;
  issuer?: string;
  issuerHost?: string;
  /** The Entra ID directory of an issuer of Microsoft's. */
  entraTenant?: string;
  audience: string[];
  /** upn, preferred_username, email, name or sub. */
  passenger?: string;
  scopes: string[];
  roles: string[];
  expiresAt?: number;
  notBefore?: number;
  issuedAt?: number;
  algorithm?: string;
  checks: GraphqlPassCheck[];
  /** A check failed: the token is not sent (another audience, expired, not valid yet). */
  blocked: boolean;
}

/** What the probe's 401 says (WWW-Authenticate): the source to suggest, Entra's directory and scope. */
export interface GraphqlProbeAdvice {
  status: number;
  challenges: string[];
  source?: 'bearer' | 'basic' | 'entra';
  tenant?: string;
  scope?: string;
  audience?: string;
  error?: string;
  errorDescription?: string;
  authorizationUri?: string;
  realm?: string;
}

/** The gate's draft, as the window sees it: the token masked, secret headers by name only. */
export interface GraphqlDraftView {
  draftId: string;
  /** What was pasted, when the draft came from a paste. */
  pasted?: 'url' | 'curl' | 'fetch' | 'powershell';
  url: string;
  address: { error: string } | { insecure: boolean; local: boolean; host: string };
  auth: GraphqlAuth;
  /** A pasted token's pass (auth bearer). */
  pass?: GraphqlPass;
  user?: string;
  hasPassword: boolean;
  tenantId?: string;
  accountId?: string;
  username?: string;
  scope?: string;
  audience?: string;
  headers: { name: string; secret: boolean; value?: string; mask?: string }[];
  /** The browser's headers left out (names), and whether a cookie was among them. */
  dropped: string[];
  cookie: boolean;
  /** The operation the paste carried: opened at the counter once connected. */
  operation?: { query: string; variables?: string; operationName?: string };
  timeout?: number;
  schemaUrl?: string;
  /** OAuth 2.0: what may be shown (never the secret, the certificate or a token), and whether a token is held. */
  oauth?: GraphqlOAuthView;
}

export interface GraphqlOAuthView {
  issuer?: string;
  tokenUrl?: string;
  authorizeUrl?: string;
  clientId: string;
  hasSecret: boolean;
  hasCertificate: boolean;
  scope?: string;
  resource?: string;
  /** The browser's flow: signed in (a refresh token sealed), when, as whom. */
  signedIn?: { at: number; user?: string };
}

/** A change to the gate's draft. A secret header without `value` keeps the value it has. */
export interface GraphqlDraftPatch {
  url?: string;
  auth?: GraphqlAuth;
  token?: string;
  user?: string;
  password?: string;
  tenantId?: string;
  accountId?: string;
  username?: string;
  scope?: string;
  audience?: string;
  headers?: { name: string; secret: boolean; value?: string }[];
  timeout?: number;
  schemaUrl?: string;
  /** OAuth 2.0: a secret or a certificate left empty keeps the one held. */
  oauth?: { issuer?: string; tokenUrl?: string; authorizeUrl?: string; clientId?: string; clientSecret?: string; certificate?: string; scope?: string; resource?: string };
}

/** One check of the gate (decision 5A's probe, the parcours's checks). */
export interface GraphqlCheckStep {
  id: 'reach' | 'probe' | 'auth' | 'transport' | 'introspection' | 'rateLimit' | 'server';
  state: 'ok' | 'warn' | 'fail' | 'skip';
  title: string;
  detail: string;
}

export interface GraphqlProbeReport {
  steps: GraphqlCheckStep[];
  /** What the request without a token was told (a 401's WWW-Authenticate). */
  advice?: GraphqlProbeAdvice;
  /** The token sent (Entra ID's, read now; a pasted one). */
  pass?: GraphqlPass;
  /** Counted from the introspection. */
  counts?: { types: number; queries: number; mutations: number; subscriptions: number };
  /** Hot Chocolate (Nitro served on GET), when recognized. */
  server?: string;
  /** Entra ID wants the user: Sign in (a click). */
  signInNeeded?: { accountId: string; username?: string };
  ms: number;
}

/** What a tab shows of its API (gql:info). */
export interface GraphqlApiInfo {
  url: string;
  host: string;
  auth: GraphqlAuth;
  /** The token's pass, read again now (Entra ID's renewed when needed). */
  pass?: GraphqlPass;
  username?: string;
  /** A simple header's value; a secret one's never. */
  headers: { name: string; secret: boolean; value?: string }[];
  schemaUrl?: string;
  /** OAuth in the browser: the refresh token is gone or refused, Sign in again (a click). */
  oauthSignInNeeded?: boolean;
  timeout: number;
}

/** A schema read (decision 7A): the introspection's `__schema` (full, or the older servers' query), or an SDL. */
export interface GraphqlSchemaRead {
  /** Lot ⑤: 'registry', the stage's schema read in the connection's registry (22A). */
  source: 'introspection' | 'introspection-legacy' | 'sdl-url' | 'sdl-file' | 'registry';
  /** The introspection's data ({ __schema: … }). */
  introspection?: unknown;
  sdl?: string;
  /** A file's name, an SDL's address. */
  origin?: string;
  ms: number;
  readAt: number;
  /** Lot ④: borrowed from a twin (PROD hiding its introspection): the twin's label. */
  borrowedFrom?: string;
}

/** An operation to send (gql:run). */
export interface GraphqlRunRequest {
  /** Chosen by the window, to stop it (gqlCancel). */
  runId: string;
  query: string;
  /** JSON text of an object, or empty. */
  variables?: string;
  operationName?: string;
  /** A page of Load all pages: logged as such. */
  purpose?: 'run' | 'page';
  /** A mutation where the environment asks for names: the operation's name (else the API's) typed. */
  confirmName?: string;
  /** A change under the environment's rules (10A): the reason, kept in the journal. */
  reason?: string;
  /** This run rehearses the operation on a DEV twin (10A): main notes it for the twin it rehearses. */
  rehearsalFor?: string;
  /** Run on a twin: send the tab's variables, not the twin's own for this operation. */
  ownVariables?: boolean;
  /** Files attached (lot ③, the multipart spec): where each goes, and the file main holds for it (gqlPickFile). */
  files?: { path: string; fileId: string }[];
}

/** What a run that changed something leaves (10A): the stamp, the journal's line. GraphQL has no undo. */
export interface GraphqlReceipt {
  stamp: 'done' | 'rehearsed' | 'failed';
  connection: string;
  environment?: string;
  /** "rule: Yes", "cancel*: Asks", "exception: markRead". */
  how: string;
  reason?: string;
  journal?: { id: string; number: number };
  /** The DEV twin it was rehearsed on first, and when. */
  rehearsed?: { connection: string; at: number };
}

/** Server-Timing's entries (W3C): name, duration, description. */
export interface GraphqlServerTiming {
  name: string;
  dur?: number;
  desc?: string;
}

/** What came back, as received: the HTTP status and headers apart from the GraphQL answer. */
export interface GraphqlRunResult {
  exchangeId: string;
  operationKind: 'query' | 'mutation' | 'subscription';
  status: number;
  statusText: string;
  contentType: string;
  /** Response headers, as received (set-cookie masked). */
  headers: [string, string][];
  /** Request headers as sent, secrets masked. */
  requestHeaders: [string, string][];
  /** The body, exact (big numbers kept). */
  text: string;
  bytes: number;
  /** Cut at the limit (a body over 20 MB). */
  truncated?: boolean;
  timing: { startedAt: number; headersMs: number; totalMs: number; serverTiming: GraphqlServerTiming[] };
  /** A mutation (or a change by exception): its receipt, once the journal has it. */
  receipt?: GraphqlReceipt;
  /** Run on a twin (19A): which connection answered. */
  on?: { savedId: string; connection: string; environment?: string; variables: 'twin' | 'tab' };
  /** @defer / @stream (lot ③): the parts as they came, the first at index 0. `text` is then the answer merged. */
  parts?: GraphqlPart[];
  /** The traceparent it left with (21A). */
  trace?: { traceId: string; spanId: string };
  /** APQ or a trusted document (13A): how the operation went out. */
  persisted?: { mode: 'apq' | 'trusted'; hashFirst?: boolean; textAfter?: boolean; id?: string; name?: string };
  /** Files sent with it (multipart). */
  uploads?: { path: string; name: string; bytes: number }[];
}

/** A part of an incremental answer (@defer, @stream), as it arrived. */
export interface GraphqlPart {
  index: number;
  /** Since the request left. */
  ms: number;
  bytes: number;
  text: string;
}

// ─── GraphQL's live view, trace and persisted documents (lot ③) ────────────────────────────

export type GraphqlLiveProtocol = 'graphql-transport-ws' | 'graphql-ws' | 'sse';
/** Where connection_init carries the credential (servers differ). */
export type GraphqlInitTemplate = 'authorization' | 'headers' | 'authToken' | 'none';
export type GraphqlTrustedFormat = 'apollo' | 'relay' | 'hasura';
/** How a trusted document goes out: its hash (APQ's extension), "id", "documentId", or its text. */
export type GraphqlTrustedSend = 'hash' | 'id' | 'documentId' | 'text';

/** A connection's settings for subscriptions, the trace and persisted queries: nothing secret, kept in its library. */
export interface GraphqlConnectionSettings {
  /** Auto: graphql-transport-ws or the older protocol, as the server picks, then graphql-sse. */
  liveProtocol: 'auto' | GraphqlLiveProtocol;
  /** The subscriptions' address when it isn't the API's own (ws(s):// deduced). */
  subscriptionUrl?: string;
  initTemplate: GraphqlInitTemplate;
  /** A W3C traceparent with each request (on unless the connection refuses it). */
  traceparent: boolean;
  /** The trace tool's address, {traceId} and {spanId} filled. */
  traceUrl?: string;
  /** APQ when the server does it (auto), or never. */
  persisted: 'auto' | 'off';
  /** The trusted documents' manifest: its path (read again at each opening), whether the API takes only them, how they go. */
  trusted?: { file: string; required: boolean; send: GraphqlTrustedSend };
  /** Lot ④ (20A): ask a federated gateway for its plan (Apollo Router, Fusion), off unless set. */
  gatewayPlan?: boolean;
  /** Lot ⑤ (15A): the saved SQL connection of the database behind the API (declared by hand), for Open the table. */
  sqlLink?: { connectionId: string; database?: string };
}

export interface GraphqlTrustedOperation {
  id: string;
  name?: string;
  kind?: 'query' | 'mutation' | 'subscription';
  body: string;
}

/** The trusted documents of a connection, as last read. */
export interface GraphqlTrustedView {
  /** The manifest's file name. */
  file: string;
  format?: GraphqlTrustedFormat;
  operations: GraphqlTrustedOperation[];
  required: boolean;
  send: GraphqlTrustedSend;
  readAt: number;
  /** The file couldn't be read again: the error. */
  error?: string;
}

/** A file picked for an upload: main holds its path, the window its name and size. */
export interface GraphqlFilePick {
  fileId: string;
  name: string;
  bytes: number;
  type: string;
}

/** A subscription to start (12A): its own connection, under the environment's rules. */
export interface GraphqlLiveRequest {
  liveId: string;
  query: string;
  variables?: string;
  operationName?: string;
}

/** How a subscription goes: where, by which protocol (Auto: decided once connected), connection_init masked. */
export interface GraphqlLivePlan {
  url: string;
  protocol: 'auto' | GraphqlLiveProtocol;
  initPreview: string;
}

export type GraphqlLiveState = 'connecting' | 'live' | 'reconnecting' | 'completed' | 'closed' | 'stopped' | 'failed';

/** A line of a subscription's timeline: connected, ack, ping, the token renewed, the fallback, the close. */
export interface GraphqlLiveMark {
  at: number;
  label: string;
  tone: 'ok' | 'warn' | 'fail' | 'info';
}

/** What main pushes for a subscription. */
export interface GraphqlLiveUpdate {
  liveId: string;
  state?: GraphqlLiveState;
  protocol?: GraphqlLiveProtocol;
  mark?: GraphqlLiveMark;
  /** Events, batched: their payload's text as received. */
  events?: { at: number; text: string; bytes: number; errors: number }[];
  /** A reconnection: how long it was without a connection. */
  gapMs?: number;
  close?: { code: number; reason: string; title: string; detail: string; renew?: boolean; retry?: boolean };
  /** When the token is renewed next. */
  renewsAt?: number;
  error?: string;
}

/** What main pushes to a GraphQL tab: a subscription's news, or a part of an incremental answer. */
export type GraphqlEvent = { sessionId: string } & ({ kind: 'live'; update: GraphqlLiveUpdate } | { kind: 'part'; runId: string; part: GraphqlPart });

// ─── GraphQL changes under rules (decisions 10A, 11A) ──────────────────────────────────────

export type GqlAllow = 'never' | 'asks' | 'yes';
/** What a change may need besides its rule: a reason (kept in the journal), a rehearsal on a DEV twin. */
export type GqlNeed = 'reason' | 'rehearse';

/** A rule by the root field's name: `delete*`, `cancel*`, `refundPayment`. */
export interface GqlNameRule {
  pattern: string;
  allow: GqlAllow;
  needs: GqlNeed[];
}

/** A connection's exception: a query that writes (sendReminder) is a change, a mutation that doesn't (markRead) a read. */
export interface GqlRuleException {
  /** The saved connection it is for; none: every connection of the environment. */
  connection?: string;
  /** A root field's name, or a pattern. */
  field: string;
  treat: 'read' | GqlAllow;
  note?: string;
}

/** GraphQL's rules on an environment (PROD on by default, the others off). */
export interface GqlRules {
  on: boolean;
  patterns: GqlNameRule[];
  /** Mutations no pattern names. */
  other: { allow: GqlAllow; needs: GqlNeed[] };
  /** The cost ceiling (11A): objects a request may ask for at worst; null: none. */
  maxNodes: number | null;
  overMax: 'refuse' | 'asks';
  exceptions: GqlRuleException[];
}

export interface GqlCheck {
  light: 'go' | 'wait' | 'stop' | 'info';
  title: string;
  text: string;
  need?: 'reason' | 'rehearse' | 'name' | 'twin';
}

/** What the rules say of an operation before it goes (the PROD panel; main decides with the same). */
export interface GqlAssessment {
  on: boolean;
  verdict: 'go' | 'wait' | 'stop';
  checks: GqlCheck[];
  /** It changes something: journaled, with a receipt. */
  change: boolean;
  /** The root fields that change. */
  fields: string[];
  needs: { reason: boolean; rehearse: boolean; name: string | null };
  how: string;
}

/** Another connection of the same API (19A): DEV, QA, PROD, each with its address, token and rules. */
export interface GraphqlTwin {
  savedId: string;
  label: string;
  endpoint?: string;
  environment?: { id: string; name: string; color?: string };
  /** Ridestack thinks so (the names look alike), not declared yet. */
  suggested?: boolean;
  /** Its own rules: what a run there asks (the window shows them, main decides with them). */
  rules: GqlRules;
  allow: AllowLevel;
  confirm: boolean;
  /** The operations it has variables of its own for (they follow the operation there). */
  variablesFor: string[];
}

/** The rules a GraphQL tab runs under, and its twins. */
export interface GraphqlTabRules {
  rules: GqlRules;
  /** The environment's own rules (lot ①): what it allows, whether it asks to type names. */
  allow: AllowLevel;
  confirm: boolean;
  environment?: { id: string; name: string; color?: string };
  /** The saved connection; none: used once. */
  savedId?: string;
  label: string;
  twins: GraphqlTwin[];
}

/** A line of the journal of GraphQL changes (10A): kept 30 days, encrypted on this computer. */
export interface GraphqlJournalEntry {
  id: string;
  at: number;
  /** Per connection, from 1. */
  number: number;
  connection: string;
  savedId?: string;
  environment?: string;
  operationName?: string;
  fields: string[];
  kind: 'query' | 'mutation';
  query: string;
  variables?: string;
  reason?: string;
  how: string;
  status?: number;
  verdict?: 'complete' | 'partial' | 'failed';
  /** What the answer said, read back (the payload's first values, the errors). */
  outcome: string;
  rehearsal?: boolean;
  rehearsed?: { connection: string; at: number };
  error?: string;
}

// ─── Saved operations and history (decision 14A) ───────────────────────────────────────────

export interface GraphqlSavedOperation {
  id: string;
  name: string;
  query: string;
  variables?: string;
  at: number;
  updatedAt: number;
}

export interface GraphqlHistoryEntry {
  id: string;
  at: number;
  operationName?: string;
  kind: 'query' | 'mutation' | 'subscription';
  query: string;
  variables?: string;
  status?: number;
  verdict?: 'complete' | 'partial' | 'failed';
  ms?: number;
  /** Run on a twin: its label. */
  on?: string;
  /** The answer, only where the connection keeps them (cut at 256 KB). */
  answer?: string;
  error?: string;
  /** A subscription: the events it received. */
  events?: number;
}

/** A connection's operations: saved (encrypted, like the Composer's templates), the history (30 days). */
export interface GraphqlLibrary {
  saved: GraphqlSavedOperation[];
  history: GraphqlHistoryEntry[];
  /** The history keeps the answers too (off by default). */
  keepAnswers: boolean;
  /** {{vName}}'s values: never a secret (a tenant, a region), filled into the variables at each send. */
  values: Record<string, string>;
  /** The variables last sent per operation name: they follow the operation to a twin (19A). */
  variablesByOperation: Record<string, string>;
}

/** One HTTP exchange of a tab (the exchange log): headers and bodies, the token masked. */
export interface GraphqlExchange {
  id: string;
  at: number;
  purpose: 'probe' | 'schema' | 'run' | 'page' | 'live';
  method: string;
  url: string;
  status?: number;
  ms?: number;
  requestHeaders: [string, string][];
  requestBody: string;
  responseHeaders: [string, string][];
  /** Cut at 256 KB. */
  responseBody: string;
  error?: string;
}

/** A GraphQL tab's calls (gql:*), each taking the tab's session id first. */
export interface GraphqlSessionApi {
  gqlInfo(): Promise<GraphqlApiInfo>;
  /** Reads the schema: the introspection (with its fallback for older servers), else the connection's SDL address. */
  gqlSchema(): Promise<GraphqlSchemaRead>;
  /** Asks for a .graphql, .graphqls or introspection .json file and reads it. Null: cancelled. */
  gqlSchemaFromFile(): Promise<GraphqlSchemaRead | null>;
  gqlSchemaFromUrl(url: string): Promise<GraphqlSchemaRead>;
  gqlRun(req: GraphqlRunRequest): Promise<GraphqlRunResult>;
  gqlCancel(runId: string): Promise<void>;
  gqlExchanges(): Promise<GraphqlExchange[]>;
  gqlClearExchanges(): Promise<void>;
  /** The rules the tab runs under (10A, 11A) and its twins (19A). */
  gqlTabRules(): Promise<GraphqlTabRules>;
  /** The same operation on a twin, under the twin's rules (19A; Rehearse on DEV, 10A). */
  gqlRunOn(twinId: string, req: GraphqlRunRequest): Promise<GraphqlRunResult>;
  /** Declares the twins of this API (the connection and these), or none. */
  gqlSetTwins(twinIds: string[]): Promise<GraphqlTabRules>;
  /** The journal of this connection's changes (30 days). */
  gqlJournal(): Promise<GraphqlJournalEntry[]>;
  gqlLibrary(): Promise<GraphqlLibrary>;
  gqlSaveOperation(op: { id?: string; name: string; query: string; variables?: string }): Promise<GraphqlLibrary>;
  gqlDeleteOperation(id: string): Promise<GraphqlLibrary>;
  gqlClearHistory(): Promise<GraphqlLibrary>;
  gqlKeepAnswers(on: boolean): Promise<GraphqlLibrary>;
  gqlSetValues(values: Record<string, string>): Promise<GraphqlLibrary>;
  /** OAuth in the browser (a click): signs in again when the refresh token is gone. */
  gqlOAuthSignIn(): Promise<GraphqlApiInfo>;
  // ── Lot ③ ──
  /** Starts a subscription (its own connection); its news come by onGqlEvent. */
  gqlLiveStart(req: GraphqlLiveRequest): Promise<GraphqlLivePlan>;
  gqlLiveStop(liveId: string): Promise<void>;
  /** Where a subscription would go, connection_init masked (Live settings). */
  gqlLivePlan(): Promise<GraphqlLivePlan>;
  gqlSettings(): Promise<GraphqlConnectionSettings>;
  gqlSaveSettings(settings: GraphqlConnectionSettings): Promise<GraphqlConnectionSettings>;
  /** A file for an upload, picked in main's dialog. Null: cancelled. */
  gqlPickFile(): Promise<GraphqlFilePick | null>;
  /** The trusted documents, the manifest read again. Null: none declared. */
  gqlTrusted(): Promise<GraphqlTrustedView | null>;
  /** Picks a manifest in main's dialog (a workspace's file, or any). Null: cancelled. */
  gqlLoadManifest(): Promise<GraphqlTrustedView | null>;
  gqlSetTrusted(patch: { required?: boolean; send?: GraphqlTrustedSend; drop?: boolean }): Promise<GraphqlTrustedView | null>;
  /** Opens the trace in the connection's tool (its address template). */
  gqlOpenTrace(trace: { traceId: string; spanId: string }): Promise<void>;
  // ── Lot ④ ──
  /** The coverage ticket of this connection and whether its tour is hidden. */
  gqlCoverage(): Promise<GraphqlCoverage>;
  gqlResetCoverage(): Promise<GraphqlCoverage>;
  gqlHideTour(hidden: boolean): Promise<GraphqlCoverage>;
  /** What changed since the reading before (the readings kept, ten per connection). */
  gqlSchemaChanges(): Promise<GraphqlSchemaChanges>;
  /** DEV ↔ PROD: the twin's schema read and compared with this tab's. */
  gqlCompareTwin(twinId: string): Promise<GraphqlTwinComparison>;
  /** The twin's schema, read for this tab (its API hides its own): marked borrowed. */
  gqlBorrowSchema(twinId: string): Promise<GraphqlSchemaRead>;
  // ── Lot ⑤ ──
  /** The connection's registry (22A), its key masked; null: none. */
  gqlRegistry(): Promise<GraphqlRegistryView | null>;
  /** Links the connection to its registry; the key sealed in main (kept when left empty). */
  gqlSetRegistry(input: GraphqlRegistryInput): Promise<GraphqlRegistryView>;
  gqlDropRegistry(): Promise<null>;
  /** The stage's schema, read in the registry and taken as the tab's. */
  gqlSchemaFromRegistry(): Promise<GraphqlSchemaRead>;
  /** The stage's last versions and what changed between the two newest. */
  gqlRegistryChanges(): Promise<GraphqlRegistryChanges>;
  /** A type's fields' requests in production over 7 days, from the registry. */
  gqlRegistryUsage(type: string, fields: string[]): Promise<Record<string, number>>;
  /** The published clients' operations as the trusted documents. */
  gqlUseRegistryClients(): Promise<GraphqlTrustedView | null>;
  /** The table behind a type, in the linked SQL connection (15A). */
  gqlTableFor(type: string): Promise<GraphqlTableFor>;
  /** Operations assistants proposed for this connection (17A), taken once. */
  gqlAssistantTake(): Promise<GraphqlAssistantItem[]>;
  /** Sends the tab's request to the assistant on standby (built by Ridestack: never the API's content). */
  gqlSendToStandby(req: { request: string; query?: string; operationName?: string }): Promise<StandbyRequest>;
}

// ─── GraphQL lot ⑤: assistants, bridges, registries ─────────────────────────────────────────

/** A connection's registry (22A), as the window sees it: its key masked. */
export interface GraphqlRegistryView {
  kind: 'nitro' | 'graphos' | 'hive';
  endpoint?: string;
  api: string;
  stage: string;
  /** "••••ab12". */
  key: string;
}

export interface GraphqlRegistryInput {
  kind: 'nitro' | 'graphos' | 'hive';
  endpoint?: string;
  api: string;
  stage: string;
  /** Empty while editing: the key kept. */
  key?: string;
}

/** The registry's last versions of the stage, and what changed between the two newest. */
export interface GraphqlRegistryChanges {
  origin: string;
  versions: { version?: string; at?: number }[];
  since?: { version?: string; before?: string; at?: number; diff: SchemaDiff };
}

/** An operation an assistant proposed (propose_operation, 17A): it waits at the counter, never runs. */
export interface GraphqlAssistantItem {
  id: string;
  at: number;
  connectionId: string;
  /** "Claude Code". */
  client: string;
  kind: 'query' | 'mutation' | 'subscription';
  name?: string;
  query: string;
  variables?: string;
  /** Why, in the assistant's words: shown as such. */
  why?: string;
}

export interface GraphqlAssistantEvent {
  connectionId: string;
  label: string;
  client: string;
  name?: string;
  /** A tab on the connection is open: it takes the proposal itself. */
  open: boolean;
}

/** The table behind a type (15A): the linked SQL connection's, as Ridestack matched it. */
export interface GraphqlTableFor {
  connectionId: string;
  database?: string;
  table: { schema: string; name: string } | null;
  backend?: string;
  /** Why none was found. */
  note?: string;
}

/** A trip's test message, sent (15A): watch the event that carries its value. */
export interface GraphqlTripSent {
  tripId: string;
  sentAt: number;
  messageId?: string;
}

/** The coverage ticket of a connection (4A): root fields tried by kind, the types read. */
export interface GraphqlCoverage {
  coverage: CoverageData;
  tourHidden: boolean;
}

/** A schema that changes under you: the readings kept, and the last change between two of them. */
export interface GraphqlSchemaChanges {
  readings: { at: number; source: string }[];
  /** The newest reading against the one before it. */
  since?: { at: number; before: number; diff: SchemaDiff };
}

/** DEV ↔ PROD: the twin's schema against this tab's. */
export interface GraphqlTwinComparison {
  twin: string;
  environment?: string;
  readAt: number;
  counts: { here: { types: number; queries: number; mutations: number; subscriptions: number }; twin: { types: number; queries: number; mutations: number; subscriptions: number } };
  diff: SchemaDiff & { drift: number };
}

/** The gate's calls (no tab yet). */
export interface GraphqlGateApi {
  /** A draft from a paste (an address, a cURL, a fetch) or from a saved connection to edit. */
  gqlDraft(input: { paste?: string; savedId?: string }): Promise<GraphqlDraftView>;
  gqlDraftUpdate(draftId: string, patch: GraphqlDraftPatch): Promise<GraphqlDraftView>;
  /** Asks the API who it is, without and with the token: reads only. */
  gqlProbe(draftId: string): Promise<GraphqlProbeReport>;
  gqlDraftDrop(draftId: string): Promise<void>;
  /** Connects a tab with the draft, without saving it. */
  gqlConnectDraft(draftId: string, sessionId: string): Promise<ConnectResult>;
  /** OAuth 2.0 in the browser (code and PKCE on a loopback of this computer), from a click. */
  gqlDraftOAuthSignIn(draftId: string): Promise<GraphqlDraftView>;
  /** GraphQL's rules by environment id ('untagged': connections without one). */
  gqlRules(): Promise<Record<string, GqlRules>>;
  gqlSaveRules(environmentId: string, rules: GqlRules): Promise<GqlRules>;
  /** A GraphQL tab's news (lot ③): subscriptions and incremental parts. Returns a function that stops listening. */
  onGqlEvent(callback: (event: GraphqlEvent) => void): () => void;
  // ── Lot ⑤ (15A, 17A) ──
  /** The destinations of a saved broker connection, for an event's message or a trip. */
  gqlBridgeDestinations(connectionId: string): Promise<OtherDestinations>;
  /** A trip's test message (marked test: true; never on PROD) to a broker connection's destination. */
  gqlTripSend(connectionId: string, kind: EntityKind, name: string, body: string, confirmName?: string): Promise<GraphqlTripSent>;
  /** An assistant proposed an operation for a GraphQL connection. */
  onGqlAssistant(callback: (event: GraphqlAssistantEvent) => void): () => void;
}

/** The methods of T, each taking the connection tab's session id first (as preload exposes them). */
export type WithSessionId<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (sessionId: string, ...args: A) => R : never;
};

export interface IElectronAPI
  extends WithSessionId<BrokerSessionApi>,
    WithSessionId<ComposerLibraryApi>,
    WithSessionId<StorageSessionApi>,
    WithSessionId<SqlSessionApi>,
    WithSessionId<GraphqlSessionApi>,
    GraphqlGateApi,
    SqlWorkspacesApi {
  /**
   * The checks of the SQL connection being added or edited (feature sql): the server reached,
   * TLS, the firewall, the login, the user in the database, the rights. Never saves; reads only.
   */
  sqlCheck(secret: SqlSecret | null, savedId?: string): Promise<SqlCheckReport>;
  sqlDiscoverDatabases(secret: SqlServerSecret): Promise<SqlDatabase[]>;
  sqlQueryDrafts(savedId: string): Promise<SqlQueryDrafts | null>;
  sqlSaveQueryDrafts(savedId: string, drafts: SqlQueryDrafts): Promise<void>;
  /** The work accounts Windows knows, for SQL Server's Entra Integrated sign-in (none outside Windows). */
  sqlWindowsAccounts(): Promise<string[]>;
  /** Database changes' rules by environment id ('untagged': connections without one). */
  sqlRules(): Promise<Record<string, SqlRules>>;
  sqlSaveRules(environmentId: string, rules: SqlRules): Promise<SqlRules>;
  /** An assistant's chart, statistics or reading arrived for a saved connection (lot 3). */
  onSqlAssistant(callback: (event: SqlAssistantEvent) => void): () => void;
  /** A database's value mappings changed (saved here or accepted from an assistant). */
  onSqlValueMaps(callback: (event: { database: string }) => void): () => void;
  /** Settings › Privacy: forgets every connection's recent messages and templates (ComposerLibrary). */
  clearComposerLibrary(): Promise<void>;
  /** Connects a tab with a saved connection; its secret never leaves main. */
  connectSaved(id: string, sessionId: string): Promise<ConnectResult>;
  /** Connects a tab once (e.g. a pasted connection string), without saving. */
  connectOnce(secret: ConnectionSecret, sessionId: string): Promise<ConnectResult>;
  /** Opens the connected broker's web console (BrokerAbout.console) in the browser. */
  openBrokerConsole(sessionId: string): Promise<void>;
  /** Asks the server at an AMQP address which broker it is; reads and sends nothing. */
  probeConnection(amqpUrl: string): Promise<ProbeResult>;
  /**
   * One check of a connection being added (savedId undefined) or edited (its
   * empty passwords are the saved ones; a null secret: the saved one as is).
   * Never saves; reads nothing but lists.
   */
  checkConnection(step: ConnectionCheckStep, secret: ConnectionSecret | null, savedId?: string): Promise<ConnectionCheck>;
  showOpenDialog(): Promise<FileDialogResult>;
  showSaveDialog(defaultName: string, content: string): Promise<FileDialogResult>;
  getAppInfo(): Promise<AppInfo>;
  /** The licences of the open-source packages this build ships (THIRD-PARTY-NOTICES.txt); null in a development build without them. */
  getNotices(): Promise<string | null>;
  /** Opens Chromium's notices (LICENSES.chromium.html, next to Ridestack.exe) in the browser. */
  openChromiumNotices(): Promise<void>;
  /** Opens the email app on a message to Ridestack's support address (fixed in main), with this subject and body. */
  emailSupport(subject: string, body: string): Promise<void>;
  /** Puts text on the clipboard (from main: no need for the window to have the focus). */
  copyText(text: string): Promise<void>;
  /** What stopped Ridestack or part of it while no window could hear: given once. */
  takeCrashes(): Promise<CrashRecord[]>;
  /** Keeps the error of a page that couldn't render at all, for after the reload. */
  recordCrash(error: AppErrorDto): Promise<void>;
  /** An exception main didn't catch, told while the window is there. */
  onCrash(callback: (record: CrashRecord) => void): () => void;
  /** Whether this version is still allowed (the last rule received). */
  getUpdateStatus(): Promise<UpdateStatus>;
  /** Reads the rules from ridestack.dev again; resolves with the new status. */
  checkForUpdate(): Promise<UpdateStatus>;
  onUpdateStatus(callback: (status: UpdateStatus) => void): () => void;
  /** Opens Ridestack's page in the Microsoft Store (Store build only). */
  openStoreUpdate(): Promise<void>;
  /** The Microsoft Entra ID accounts signed in (feature `entra`). */
  getEntraState(): Promise<EntraState>;
  onEntraState(callback: (state: EntraState) => void): () => void;
  /**
   * Opens Microsoft's sign-in page in the default browser and waits for it (5 minutes at
   * most). `loginHint`: the account to sign in again; `tenantId`: a directory to sign in to (a
   * guest directory asking for MFA). Rejects "Cancelled" after cancelEntraSignIn.
   */
  entraSignIn(loginHint?: string, tenantId?: string, resource?: 'sqlserver'): Promise<EntraAccount>;
  cancelEntraSignIn(): Promise<void>;
  /** Forgets an account's sign-in on this computer; its connections stay and ask to sign in again. */
  entraSignOut(accountId: string): Promise<void>;
  /** The directories an account belongs to, without their subscriptions (read each with entraDirectory). */
  entraDirectories(accountId: string): Promise<AzureDirectory[]>;
  /** A directory's subscriptions, Service Bus namespaces and storage accounts, as the account sees them. */
  entraDirectory(accountId: string, tenantId: string): Promise<AzureDirectory>;
  /** What the account's roles allow on a namespace (its resource ID, in that directory). */
  entraAccess(accountId: string, tenantId: string, resourceId: string): Promise<RoleAccess>;
  /** Current feature poll, this installation's vote, and what "include system" would send. */
  getFeedbackState(): Promise<{ state: FeedbackState; context: FeedbackContext }>;
  /** One vote per installation and per poll, final. Resolves with the new state. */
  voteFeature(pollId: string, option: string): Promise<FeedbackState>;
  /** Resolves with the feedback id. */
  sendFeedback(input: FeedbackSendInput): Promise<string>;
  /** This installation's rating of the current release, read from the computer (nothing is sent). */
  getRating(): Promise<VersionRatingState>;
  /**
   * Rates the current release from 1 to 5 stars, as often as wanted; `note` null keeps
   * the note, '' removes it. Resolves with the new state.
   */
  rateVersion(stars: number, note: string | null): Promise<VersionRatingState>;
  /** The ask answered with Not now ('ask'), or the Store link closed ('store'): not again for this release. */
  ratingDone(kind: 'ask' | 'store'): Promise<VersionRatingState>;
  /** Opens the Microsoft Store's page to review Ridestack (Store build only). */
  openStoreReview(): Promise<VersionRatingState>;
  /** Opens an allowlisted page of ridestack.dev in the browser. */
  openWebsite(path: WebsitePath): Promise<void>;
  /** This computer's account and plan (builds with accounts only). */
  getAccount(): Promise<AccountState>;
  onAccountState(callback: (state: AccountState) => void): () => void;
  /** Starts a sign-in in the browser; with `thenStartTrial`, the free months start once signed in. */
  signIn(thenStartTrial: boolean): Promise<AccountState>;
  cancelSignIn(): Promise<AccountState>;
  signOut(): Promise<AccountState>;
  /** Reads the plan again (at most once a minute). */
  refreshAccount(): Promise<AccountState>;
  /** Starts the launch offer's free months (signed in). */
  startTrial(): Promise<AccountState>;
  openAccountPage(page: AccountPage): Promise<void>;
  /** A usage or error event (fire-and-forget); main drops anything malformed or not allowed. */
  trackEvent(name: string, props?: Record<string, string | number>): void;
  /** The two Settings › Privacy switches: main forwards no event of a kind that is off. */
  setTelemetryEnabled(usage: boolean, errors: boolean): void;
  listConnections(): Promise<SavedConnection[]>;
  /** Pro (builds with accounts): the entities of another saved connection copies can be sent to. */
  listOtherDestinations(connectionId: string): Promise<OtherDestinations>;
  /**
   * Pro (builds with accounts): sends copies, in order, to an entity of another
   * saved connection, opened for this and closed after.
   */
  sendToConnection(
    connectionId: string,
    kind: EntityKind,
    name: string,
    messages: Omit<SendMessageRequest, 'destination'>[],
  ): Promise<SendMessagesResult>;
  /** What can be shown of a saved connection's secret, to edit it. */
  getConnectionDetails(id: string): Promise<ConnectionDetails>;
  /** Whether saved connection strings are encrypted with the OS keystore. */
  isConnectionStorageEncrypted(): Promise<boolean>;
  saveConnection(input: SavedConnectionInput): Promise<SavedConnection>;
  /** Pinned state, environment tag or last entity of a saved connection. */
  updateConnectionMeta(id: string, patch: ConnectionMetaPatch): Promise<void>;
  /** PROD first, then the environments the user created. */
  listEnvironments(): Promise<ConnectionEnvironment[]>;
  saveEnvironment(input: ConnectionEnvironmentInput): Promise<ConnectionEnvironment>;
  /** Connections tagged with it lose the tag. PROD can't be deleted. */
  deleteEnvironment(id: string): Promise<void>;
  /** The rules of saved connections without an environment, and of connections used once. */
  getUntaggedRules(): Promise<EnvironmentRules>;
  saveUntaggedRules(rules: EnvironmentRules): Promise<EnvironmentRules>;
  /**
   * Once, from the switches Settings › Safety had: every environment, and the
   * connections without one, go down to `level` at most.
   */
  migrateLegacySafety(level: AllowLevel): Promise<void>;
  /** A local broker's emulator stops and its folder is deleted too. */
  deleteConnection(id: string): Promise<void>;
  // --- Local brokers (the Ridestack emulator) ---
  /** Whether this build carries the emulator, and its version. */
  getLocalEmulator(): Promise<LocalEmulatorInfo>;
  listLocalStatuses(): Promise<LocalBrokerStatus[]>;
  onLocalStatus(callback: (status: LocalBrokerStatus) => void): () => void;
  /** The first free port from 5680, after `after` when given. */
  suggestLocalPort(after?: number): Promise<number>;
  /** Saves a new local broker, tagged DEV; setUpLocalBroker then starts and fills it. */
  createLocalBroker(input: LocalBrokerCreateInput): Promise<SavedConnection>;
  /** Starts a new local broker, fills it (copy or file) and connects the tab. */
  setUpLocalBroker(id: string, sessionId: string): Promise<ConnectResult>;
  onLocalSetup(callback: (progress: LocalSetupProgress) => void): () => void;
  startLocalBroker(id: string): Promise<void>;
  stopLocalBroker(id: string): Promise<void>;
  restartLocalBroker(id: string): Promise<void>;
  /** Changes that the emulator reads at start restart it when it runs. */
  updateLocalBroker(id: string, patch: Partial<LocalBrokerSettings>): Promise<SavedConnection>;
  /** Deletes every message, keeps queues, topics, subscriptions and rules. */
  emptyLocalBroker(id: string): Promise<void>;
  /** Replaces the structure with the copied connection's current one; messages are deleted. */
  recopyLocalBroker(id: string): Promise<void>;
  /** Queues, topics, subscriptions and rules, as Namespace › Export configuration saves them. */
  exportLocalBroker(id: string): Promise<NamespaceExport>;
  addLocalKey(id: string, name: string, rights: LocalBrokerRight[]): Promise<SavedConnection>;
  removeLocalKey(id: string, name: string): Promise<SavedConnection>;
  /** Puts a key's connection string on the clipboard (from main: added keys are secret). */
  copyLocalConnectionString(id: string, keyName?: string): Promise<void>;
  /** The last lines of the emulator's log. */
  getLocalLog(id: string): Promise<string[]>;
  /** What a tab counted on a local broker, kept for its card. */
  recordLocalCounts(id: string, counts: Omit<LocalBrokerCounts, 'at'>): Promise<void>;
  /** Size of a local broker's folder, in bytes. */
  getLocalDataSize(id: string): Promise<number>;
  /**
   * The saved connections changed outside the window (an AI assistant created
   * or emptied a local broker); `reconnect`: tabs on it connect again.
   */
  onConnectionsChanged(callback: (change: { reconnect?: string }) => void): () => void;
  openLocalFolder(id: string): Promise<void>;
  /** Shows or hides Ridestack's icon in the Windows notification area. */
  setTrayIcon(enabled: boolean): void;
  /** What the tray icon's menu asks for (open a connection, new local broker, settings). */
  onTrayCommand(callback: (command: TrayCommand) => void): () => void;
  /** Windows' accent colour ("#rrggbb"), or null where there is none. */
  getAccentColor(): Promise<string | null>;
  /** Colour of the window buttons (minimize, maximize, close) drawn over the title bar, "#rrggbb". */
  setTitleBarSymbolColor(color: string): void;
  onAccentColorChanged(callback: (color: string | null) => void): () => void;
  /** Ridestack's MCP server for AI assistants. */
  getMcpStatus(): Promise<McpStatus>;
  setMcpEnabled(enabled: boolean): Promise<McpStatus>;
  /** Each saved connection's access for AI assistants. */
  listMcpAccess(): Promise<McpConnectionAccess[]>;
  setMcpAccess(connectionId: string, choice: McpAccessChoice): Promise<McpConnectionAccess[]>;
  onMcpStatus(callback: (status: McpStatus) => void): () => void;
  /** The assistants' requests, newest first. */
  listMcpActivity(): Promise<McpActivityEntry[]>;
  clearMcpActivity(): Promise<void>;
  onMcpActivity(callback: (entry: McpActivityEntry) => void): () => void;
  /** Opens a locked connection to assistants, read-only, for `minutes` (null: until Ridestack closes). */
  unlockMcp(connectionId: string, minutes: number | null, content: boolean): Promise<McpStatus>;
  /** Locks it again before its time. */
  lockMcp(connectionId: string): Promise<McpStatus>;
  /** Dismisses an access request without unlocking. */
  dismissMcpRequest(requestId: string): Promise<McpStatus>;
  /**
   * Answers the change waiting for the user. `typedName`: the entity's name,
   * where the environment asks for it; `standing`: allow the next sends to
   * the same entity until Ridestack closes.
   */
  answerMcpChange(changeId: string, answer: { allow: boolean; typedName?: string; standing?: boolean }): Promise<McpStatus>;
  /** Pauses assistants for `minutes`; null resumes. */
  pauseMcp(minutes: number | null): Promise<McpStatus>;
  /** Stop all AI access: the server stops, assistants are disconnected, unlocks end. */
  stopMcp(): Promise<McpStatus>;
  /** Each environment's policy for AI assistants (and the connections without one). */
  listMcpEnvironmentAccess(): Promise<McpEnvironmentPolicy[]>;
  setMcpEnvironmentAccess(environmentId: string, access: McpEnvironmentAccess | 'default'): Promise<McpEnvironmentPolicy[]>;
  setMcpOptions(options: Partial<McpOptions>): Promise<McpStatus>;
  /** Starts the relay as an assistant would and asks Ridestack who it is. */
  testMcp(): Promise<McpTestResult>;
  /** Where an assistant's MCP configuration is, and whether Ridestack is in it. */
  mcpClientConfig(client: McpConfigClient): Promise<McpClientConfig>;
  /** Adds Ridestack to an assistant's MCP configuration (the window asked first). */
  addToMcpClient(client: McpConfigClient): Promise<McpClientConfig>;
  // The assistant on standby (feature `standby`).
  /** Cancel: a queued request leaves the queue, a running one stops at the assistant's next call. */
  cancelStandbyRequest(id: string): Promise<McpStatus>;
  /** Sends an ended request again (a new id). */
  sendStandbyRequestAgain(id: string): Promise<McpStatus>;
  stopStandby(): Promise<McpStatus>;
  startStandby(): Promise<McpStatus>;
  /** Answers a Claude Code permission prompt relayed to Ridestack. */
  answerStandbyPermission(id: string, allow: boolean): Promise<McpStatus>;
  setStandbyOptions(options: Partial<{ relayPermissions: boolean; idleEnd: boolean; retryFailed: boolean; folder: string | null }>): Promise<McpStatus>;
  /** Chooses the folder the assistant starts in. */
  pickStandbyFolder(): Promise<McpStatus>;
  /** Starts the client's one command in Windows Terminal, in the chosen folder. */
  openStandbyTerminal(client: StandbyClient): Promise<McpStatus>;
  /** Registers Ridestack in Claude Code's user settings (claude mcp add). */
  addToClaudeCode(): Promise<StandbyAddResult>;
}

declare global {
  interface Window {
    electronAPI: IElectronAPI;
  }
}
