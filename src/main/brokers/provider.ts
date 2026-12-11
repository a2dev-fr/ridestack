// What every broker provider implements. One provider instance is one
// connection: the session creates it on connect and disposes it on
// disconnect, reload or the next connect. Entities cross the IPC boundary as
// EntityIds that only the provider builds and reads.
import type {
  BindingInfo,
  BrokerInfo,
  BrokerKind,
  ConfigExport,
  ConnectionSecret,
  DateRange,
  EntityConfig,
  EntityId,
  EntityKind,
  EntityNode,
  EntityProperty,
  EntityRates,
  ImportReport,
  MessageActionRequest,
  MessageActionResult,
  MessagePage,
  MessageStreamOptions,
  PeekOptions,
  PurgeProgressUpdate,
  PurgeResult,
  RuleInfo,
  SendMessageRequest,
  SendMessagesResult,
} from '../../shared/types';
import type { MessageSource } from './engine/messageStream';

export type { ConnectionSecret };

/** Progress and cancellation of a long-running operation. */
export interface OperationContext {
  onProgress: (progress: PurgeProgressUpdate) => void;
  signal: AbortSignal;
}

export interface BrokerProvider {
  readonly kind: BrokerKind;
  connect(secret: ConnectionSecret): Promise<void>;
  /** Display name of what is connected (the namespace), if any. */
  displayName(): string | null;
  info(): BrokerInfo;
  dispose(): Promise<void>;

  /** Top-level entities of one sidebar section, in batches. */
  streamEntities(section: EntityKind): AsyncGenerator<EntityNode[]>;
  listChildren(parent: EntityId): Promise<EntityNode[]>;
  getEntity(id: EntityId): Promise<EntityNode | null>;
  resolveEntity(kind: EntityKind, name: string): EntityId;
  getEntityProperties(id: EntityId): Promise<EntityProperty[]>;

  peekMessages(target: EntityId, count: number, opts?: PeekOptions): Promise<MessagePage>;
  /**
   * Opens what the first read of an entity's messages goes through (the
   * pointer rests on it), so that read starts at once. Only where reading
   * leaves messages untouched; a failure is left to the read.
   */
  warmEntity?(id: EntityId): Promise<void>;
  /** Reads for the stream engine (live tail, load-all, timeline). */
  messageSource(target: EntityId, opts: MessageStreamOptions): MessageSource;

  sendMessage(req: SendMessageRequest): Promise<void>;
  /** Where capabilities.schedule: enqueued at `at`; resolves with what cancelScheduled takes (Service Bus: its sequence number; the JMS brokers: its key). */
  scheduleMessage?(req: SendMessageRequest, at: Date): Promise<string>;
  sendMessages(
    destination: EntityId,
    messages: Omit<SendMessageRequest, 'destination'>[],
  ): Promise<SendMessagesResult>;
  runMessageAction(req: MessageActionRequest, op: OperationContext): Promise<MessageActionResult>;
  /** `transfer`: with `deadLetter`, the transfer dead-letter queue (only where capabilities.transferDeadLetter). */
  purge(
    target: EntityId,
    deadLetter: boolean,
    range: DateRange | undefined,
    op: OperationContext,
    transfer?: boolean,
  ): Promise<PurgeResult>;

  getEntityConfig(id: EntityId): Promise<EntityConfig>;
  createEntity(config: EntityConfig): Promise<EntityNode>;
  /** Where queues are named rather than listed: changes them; the nodes and the names kept. */
  changePinnedQueues?(change: { add?: string; remove?: EntityId }): Promise<{ nodes: EntityNode[]; entries: string[] }>;
  /** A queue's recent traffic, by the broker's counts (capabilities.rates). */
  getRates?(id: EntityId, periodSeconds: number): Promise<EntityRates>;
  updateEntity(config: EntityConfig): Promise<void>;
  deleteEntity(id: EntityId): Promise<void>;
  listRules(subscription: EntityId): Promise<RuleInfo[]>;
  createRule(subscription: EntityId, rule: RuleInfo): Promise<void>;
  /** Replaces the filter and action of the rule named `rule.name`. */
  updateRule(subscription: EntityId, rule: RuleInfo): Promise<void>;
  deleteRule(subscription: EntityId, ruleName: string): Promise<void>;
  listBindings(entity: EntityId): Promise<BindingInfo[]>;
  createBinding(binding: Omit<BindingInfo, 'key'>): Promise<void>;
  deleteBinding(binding: BindingInfo): Promise<void>;
  /** The configuration (capabilities.configExport), in the broker's shape: Ridestack's own for Service Bus, RabbitMQ's definitions. */
  exportNamespace(): Promise<ConfigExport>;
  importNamespace(data: ConfigExport): Promise<ImportReport>;
}
