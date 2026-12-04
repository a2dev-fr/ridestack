import {
  ServiceBusClient,
  ServiceBusAdministrationClient,
  type PeekMessagesOptions,
  type ServiceBusMessage,
  type ServiceBusReceivedMessage,
  type ServiceBusReceiver,
  type ServiceBusSessionReceiver,
  type ServiceBusSender,
} from '@azure/service-bus';
import Long from 'long';
import { randomUUID } from 'node:crypto';
import type {
  BindingInfo,
  BrokerCapabilities,
  BrokerInfo,
  EntityCounts,
  EntityId,
  EntityKind,
  EntityNode,
  MessageDto,
  MessagePage,
  PeekOptions,
  SendMessageRequest,
  EntityProperty,
  MessageStreamOptions,
  SendMessagesResult,
  DateRange,
  PurgeResult,
  MessageActionRequest,
  MessageActionResult,
  MessageEdit,
  EntityConfig,
  ServiceBusEntityConfig,
  ServiceBusEntraSecret,
  RoleAccess,
  RuleInfo,
  NamespaceExport,
  ImportReport,
} from '../../../shared/types';
import * as admin from './entityAdmin';
import { emulatorVersion } from '../local/paths';
import { entraCredential } from '../../azure/entra';
import { ArmNamespaceReader, namespaceAccess } from '../../azure/arm';
import { armEntityProperties } from './armProperties';
import { BrokerError } from '../engine/errors';
import { SERVICE_BUS_SCOPE } from '../../../shared/entra';
import { ENTRA_LATER } from '../../../shared/connections';
import { FEATURE_ENTRA } from '../../../shared/features';
import { appFlavor } from '../../flavor';
import {
  dateRangeBounds,
  hasDateRange,
  isWithinBounds,
  type DateBounds,
} from '../../../shared/dateRange';
import { decodeUtf8Exact } from '../../../shared/messageBody';
import { applyEdits, checkEdits, type EditableMessage } from '../../../shared/messageEdits';
import { fromAmqpProperties, toAmqpProperties } from '../amqp10/amqpProperties';
import type { MessageSource } from '../engine/messageStream';
import { releaseAll, settleInOrder, type OrderedReceiver, type SettleStop } from '../engine/orderedSettle';
import type { BrokerProvider, ConnectionSecret, OperationContext } from '../provider';
import {
  parseSbEntityId,
  peekTargetOf,
  queueNode,
  sbEntityId,
  sbEntityIdOf,
  sbNode,
  sendTargetOf,
  subscriptionNode,
  topicNode,
  type PeekTarget,
} from './ids';
import { isUnsupportedAdminError, listPages } from './listPages';

/** Lock duration assumed when the admin API can't tell us (emulator). Real default is 60 s. */
const DEFAULT_LOCK_MS = 30_000;
const PURGE_SCAN_BATCH = 250;
/** How long to wait for another session before deciding there are none left. */
const SESSION_WAIT_MS = 5_000;

const GENERAL = 'General';
const HANDLING = 'Message handling';
const FORWARDING = 'Forwarding';
const COUNTS = 'Message counts';

/** "SendDisabled" → "Send disabled". */
function words(value: string): string {
  const s = value.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function generalProperties(
  status: string | undefined,
  availability: string | undefined,
  rt: { createdAt: Date; modifiedAt: Date; accessedAt: Date },
): EntityProperty[] {
  const list: EntityProperty[] = [{ label: 'Status', value: words(status ?? 'Unknown'), category: GENERAL }];
  // Only worth a line when the namespace is not serving the entity normally.
  if (availability && availability !== 'Available') {
    list.push({ label: 'Availability', value: words(availability), category: GENERAL });
  }
  list.push(
    { label: 'Created', value: rt.createdAt.toISOString(), format: 'date', category: GENERAL },
    { label: 'Updated', value: rt.modifiedAt.toISOString(), format: 'date', category: GENERAL },
    { label: 'Last accessed', value: rt.accessedAt.toISOString(), format: 'date', category: GENERAL },
  );
  return list;
}

/** The description kept on the entity (its user metadata), when it has one. */
function description(text: string | undefined): EntityProperty[] {
  return text ? [{ label: 'Description', value: text, category: GENERAL }] : [];
}

function duplicateDetection(on: boolean, window: string): EntityProperty[] {
  return on
    ? [{ label: 'Duplicate detection', value: window, format: 'duration', category: HANDLING }]
    : [{ label: 'Duplicate detection', value: 'Off', category: HANDLING }];
}

function maxMessageSize(kilobytes: number | undefined): EntityProperty[] {
  return kilobytes != null
    ? [{ label: 'Max message size', value: String(kilobytes * 1024), format: 'bytes', category: HANDLING }]
    : [];
}

function forwarding(to: string | undefined, deadLettersTo: string | undefined): EntityProperty[] {
  return [
    { label: 'Forward messages to', value: admin.forwardTarget(to) ?? 'None', category: FORWARDING },
    { label: 'Forward dead-letters to', value: admin.forwardTarget(deadLettersTo) ?? 'None', category: FORWARDING },
  ];
}

/** What a peek keeps: everything, every property but the body, or only position and time. */
type PeekMode = 'full' | 'properties' | 'metadata';

/** One connection to a namespace. Tabs get one each (brokers/session.ts); AI assistants have their own (main/mcp/pool.ts). */
export class ServiceBusProvider implements BrokerProvider {
  readonly kind = 'servicebus' as const;
  private client: ServiceBusClient | null = null;
  private admin: ServiceBusAdministrationClient | null = null;
  private senders = new Map<string, ServiceBusSender>();
  private receivers = new Map<string, ServiceBusReceiver>();
  private namespace: string | undefined;
  private keyName: string | undefined;
  /** A local broker: the Ridestack emulator Ridestack runs. */
  private localEmulator = false;
  /** An emulator, Ridestack's or Microsoft's (UseDevelopmentEmulator=true). */
  private devEmulator = false;
  /** The namespace's tier, read once connected; unknown on the emulators or without the Manage right. */
  private tier: BrokerCapabilities['tier'];
  /** An Entra ID connection: which account, and what its roles allow when they could be read. */
  private entra: ServiceBusEntraSecret | null = null;
  private access: RoleAccess | undefined;
  /**
   * Set when the namespace is listed through Azure Resource Manager: the account's roles don't
   * let Service Bus's admin API list it (Reader, the data roles).
   */
  private arm: ArmNamespaceReader | null = null;

  async connect(secret: ConnectionSecret): Promise<void> {
    if (secret.broker !== 'servicebus') throw new Error('Not a Service Bus connection.');
    if (secret.auth === 'entra') {
      if (!FEATURE_ENTRA) throw new Error(ENTRA_LATER);
      // A Microsoft Entra ID account: its token for the namespace's directory, no key.
      const credential = entraCredential(secret.accountId, secret.tenantId);
      // Asked first, so an account that has to sign in again says so before anything is opened.
      await credential.getToken(SERVICE_BUS_SCOPE);
      this.client = new ServiceBusClient(secret.namespace, credential);
      this.admin = new ServiceBusAdministrationClient(secret.namespace, credential);
      this.namespace = secret.namespace;
      this.keyName = secret.username;
      this.localEmulator = false;
      this.devEmulator = false;
      this.entra = secret;
      this.arm = null;
      openAmqpConnection(this.client);
      // With its resource ID, what the roles allow decides where the list comes from.
      this.access = secret.resourceId
        ? await namespaceAccess(secret.accountId, secret.tenantId, secret.resourceId).catch(() => undefined)
        : undefined;
      if (secret.resourceId && this.access?.listing === 'resourceManager') {
        this.arm = new ArmNamespaceReader(secret.accountId, secret.tenantId, secret.resourceId);
      }
      this.tier = TIER_TEST ?? (this.arm ? await this.arm.tier() : await readTier(this.admin));
      return;
    }
    this.entra = null;
    this.access = undefined;
    this.arm = null;
    const { connectionString } = secret;
    this.client = new ServiceBusClient(connectionString);
    this.namespace = /Endpoint=sb:\/\/([^/;]+)/i.exec(connectionString)?.[1];
    this.keyName = /SharedAccessKeyName\s*=\s*([^;]+)/i.exec(connectionString)?.[1]?.trim();
    this.admin = new ServiceBusAdministrationClient(connectionString);
    this.localEmulator = secret.localEmulator === true;
    this.devEmulator = /UseDevelopmentEmulator\s*=\s*true/i.test(connectionString);
    if (this.devEmulator) {
      // The Ridestack emulator answers on its AMQP port; Microsoft's on 5300.
      const port = this.localEmulator ? this.namespace?.split(':')[1] : undefined;
      this.admin.pipeline.addPolicy(emulatorAdminPolicy(this.namespace, port ?? EMULATOR_ADMIN_PORT));
    }
    // Opened first, so the connection comes up during the tier's round trip.
    openAmqpConnection(this.client);
    this.tier = TIER_TEST ?? (this.devEmulator ? undefined : await readTier(this.admin));
  }

  displayName(): string | null {
    return this.namespace?.replace(/\.servicebus\.windows\.net$/i, '') ?? null;
  }

  info(): BrokerInfo {
    return {
      broker: 'servicebus',
      sections: [
        { kind: 'queue', label: 'Queues' },
        { kind: 'topic', label: 'Topics' },
      ],
      capabilities: {
        browse: 'peek',
        paging: true,
        liveTail: true,
        positions: true,
        enqueuedTime: 'broker',
        deadLetter: 'subqueue',
        // Ridestack's emulator has no transfer dead-letter queue (reading it
        // fails "not found") and Microsoft's isn't known to: no tab that
        // can only fail on an emulator.
        transferDeadLetter: !this.localEmulator && !this.devEmulator,
        scheduledMessages: true,
        sessions: true,
        deliveryCount: true,
        actions: { delete: true, deadLetter: true, resubmit: true, cancelScheduled: true, move: true },
        resubmitEdits: true,
        schedule: true,
        purge: { full: true, byDate: true },
        manage: {
          create: ['queue', 'topic', 'subscription'],
          edit: ['queue', 'topic', 'subscription'],
          delete: ['queue', 'topic', 'subscription'],
        },
        routing: { tab: 'rules', kinds: ['subscription'] },
        configExport: true,
        sendFields: [
          'messageId',
          'sessionId',
          'subject',
          'contentType',
          'correlationId',
          'replyTo',
          'to',
          'partitionKey',
          'timeToLive',
        ],
        typedProperties: true,
        // Subscriptions as soon as the topics are listed, 8 lists at a time:
        // half the wait of 4 on a distant namespace, and still far below the
        // Standard tier's management throttling (about 100 operations a
        // second, shared with the namespace's own applications).
        childListing: { concurrent: 8, waitFor: 'section' },
        tier: this.tier,
        access: ROLES_TEST ?? (this.access && { ...this.access, listing: this.arm ? 'resourceManager' : this.access.listing }),
      },
      about: {
        version: this.localEmulator ? `emulator ${emulatorVersion() ?? ''}`.trim() : undefined,
        user: this.keyName,
        endpoints: this.namespace ? [{ label: 'Namespace', value: this.namespace }] : [],
      },
    };
  }

  // --- Entities ---

  async *streamEntities(section: EntityKind): AsyncGenerator<EntityNode[]> {
    if (section !== 'queue' && section !== 'topic') return;
    if (!this.arm) {
      const stream = section === 'queue' ? this.streamQueues() : this.streamTopics();
      let yielded = false;
      try {
        for await (const batch of stream) {
          yielded = true;
          yield batch;
        }
        return;
      } catch (err) {
        // An Entra ID account Service Bus won't list for: Resource Manager, when it can.
        if (yielded || !this.switchToArm(err)) throw err;
      }
    }
    const arm = this.arm;
    if (!arm) return;
    for await (const page of section === 'queue' ? arm.queues() : arm.topics()) {
      if (this.arm !== arm) return;
      yield page.map((e) => (section === 'queue' ? queueNode(e.name, e.counts) : topicNode(e.name)));
    }
  }

  /**
   * After Service Bus's admin API refused an Entra ID account: lists through Resource Manager
   * from now on when the namespace's resource ID is known (true); otherwise throws why, and how
   * to give it.
   */
  private switchToArm(err: unknown): boolean {
    const entra = this.entra;
    if (!entra || !isRefusal(err)) return false;
    if (!entra.resourceId) {
      throw new BrokerError(
        `Service Bus doesn’t let ${entra.username} list ${this.displayName() ?? 'this namespace'}: that takes Azure Service Bus Data Owner. Edit the connection and paste the namespace’s page from the Azure portal: Ridestack then lists it through Azure Resource Manager, where Reader is enough.`,
        'auth',
        { cause: err },
      );
    }
    this.arm = new ArmNamespaceReader(entra.accountId, entra.tenantId, entra.resourceId);
    return true;
  }

  /** A read through the admin API, or Resource Manager once listing goes there (or once the admin API refuses). */
  private async viaAdminOrArm<T>(viaAdmin: () => Promise<T>, viaArm: (arm: ArmNamespaceReader) => Promise<T>): Promise<T> {
    if (this.arm) return viaArm(this.arm);
    try {
      return await viaAdmin();
    } catch (err) {
      if (!this.switchToArm(err) || !this.arm) throw err;
      return viaArm(this.arm);
    }
  }

  async listChildren(parent: EntityId): Promise<EntityNode[]> {
    const ref = parseSbEntityId(parent);
    if (ref.kind !== 'topic') return [];
    return this.viaAdminOrArm(
      () => this.listSubscriptionsByAdmin(ref.name),
      async (arm) => (await arm.subscriptions(ref.name)).map((s) => subscriptionNode(ref.name, s.name, s.counts)),
    );
  }

  private async listSubscriptionsByAdmin(topic: string): Promise<EntityNode[]> {
    const ref = { name: topic };
    const admin = this.requireAdmin();
    const result: EntityNode[] = [];
    for await (const page of listPages(() => admin.listSubscriptionsRuntimeProperties(ref.name))) {
      for (const s of page) {
        result.push(
          subscriptionNode(ref.name, s.subscriptionName, {
            active: s.activeMessageCount,
            deadLetter: s.deadLetterMessageCount,
            transferDeadLetter: s.transferDeadLetterMessageCount,
          }),
        );
      }
    }
    return result;
  }

  /** One entity with fresh counts; null when the admin API can't tell (emulator queues). */
  async getEntity(id: EntityId): Promise<EntityNode | null> {
    const ref = parseSbEntityId(id);
    if (ref.kind === 'topic') return topicNode(ref.name);
    if (this.arm) {
      const arm = this.arm;
      return ref.kind === 'queue'
        ? queueNode(ref.name, (await arm.queue(ref.name)).counts)
        : subscriptionNode(ref.topic, ref.name, (await arm.subscription(ref.topic, ref.name)).counts);
    }
    const admin = this.requireAdmin();
    try {
      if (ref.kind === 'queue') {
        const q = await admin.getQueueRuntimeProperties(ref.name);
        return queueNode(ref.name, queueCounts(q));
      }
      const s = await admin.getSubscriptionRuntimeProperties(ref.topic, ref.name);
      return subscriptionNode(ref.topic, ref.name, {
        active: s.activeMessageCount,
        deadLetter: s.deadLetterMessageCount,
        transferDeadLetter: s.transferDeadLetterMessageCount,
      });
    } catch (err) {
      if (isUnsupportedAdminError(err)) return null;
      throw err;
    }
  }

  resolveEntity(kind: EntityKind, name: string): EntityId {
    return sbEntityIdOf(kind, name);
  }

  getEntityProperties(id: EntityId): Promise<EntityProperty[]> {
    const ref = parseSbEntityId(id);
    if (this.arm) {
      const arm = this.arm;
      if (ref.kind === 'queue') return arm.queue(ref.name).then((e) => armEntityProperties('queue', e));
      if (ref.kind === 'topic') return arm.topic(ref.name).then((e) => armEntityProperties('topic', e));
      return arm.subscription(ref.topic, ref.name).then((e) => armEntityProperties('subscription', e));
    }
    if (ref.kind === 'queue') return this.getQueueProperties(ref.name);
    if (ref.kind === 'topic') return this.getTopicProperties(ref.name);
    return this.getSubscriptionProperties(ref.topic, ref.name);
  }

  // --- Entity & rule administration (see entityAdmin.ts) ---

  getEntityConfig(id: EntityId): Promise<EntityConfig> {
    return admin.getEntityConfig(this.requireAdmin(), parseSbEntityId(id));
  }

  async createEntity(input: EntityConfig): Promise<EntityNode> {
    const config = serviceBusConfig(input);
    await admin.createEntity(this.requireAdmin(), config);
    const ref =
      config.kind === 'subscription'
        ? { kind: 'subscription' as const, topic: config.topicName ?? '', name: config.name }
        : { kind: config.kind, name: config.name };
    return (await this.getEntity(sbEntityId(ref)).catch(() => null)) ?? sbNode(ref);
  }

  updateEntity(config: EntityConfig): Promise<void> {
    return admin.updateEntity(this.requireAdmin(), serviceBusConfig(config));
  }

  async deleteEntity(id: EntityId): Promise<void> {
    const ref = parseSbEntityId(id);
    await admin.deleteEntity(this.requireAdmin(), ref);
    // Cached links to a deleted entity are dead weight.
    const prefix =
      ref.kind === 'queue' ? `q:${ref.name}|` : ref.kind === 'subscription' ? `t:${ref.topic}/${ref.name}|` : `t:${ref.name}/`;
    for (const [key, r] of this.receivers) {
      if (key.startsWith(prefix)) {
        this.receivers.delete(key);
        await r.close().catch(() => undefined);
      }
    }
  }

  listRules(subscription: EntityId): Promise<RuleInfo[]> {
    const { topic, subscription: name } = this.subscriptionOf(subscription);
    return admin.listRules(this.requireAdmin(), topic, name);
  }

  createRule(subscription: EntityId, rule: RuleInfo): Promise<void> {
    const { topic, subscription: name } = this.subscriptionOf(subscription);
    return admin.createRule(this.requireAdmin(), topic, name, rule);
  }

  updateRule(subscription: EntityId, rule: RuleInfo): Promise<void> {
    const { topic, subscription: name } = this.subscriptionOf(subscription);
    return admin.updateRule(this.requireAdmin(), topic, name, rule);
  }

  deleteRule(subscription: EntityId, ruleName: string): Promise<void> {
    const { topic, subscription: name } = this.subscriptionOf(subscription);
    return admin.deleteRule(this.requireAdmin(), topic, name, ruleName);
  }

  listBindings(): Promise<BindingInfo[]> {
    return Promise.reject(new Error('Service Bus routes with subscription rules, not bindings.'));
  }

  createBinding(): Promise<void> {
    return this.listBindings().then(() => undefined);
  }

  deleteBinding(): Promise<void> {
    return this.listBindings().then(() => undefined);
  }

  exportNamespace(): Promise<NamespaceExport> {
    return admin.exportNamespace(this.requireAdmin(), this.namespace);
  }

  importNamespace(data: NamespaceExport, onProgress?: admin.ImportProgress): Promise<ImportReport> {
    return admin.importNamespace(this.requireAdmin(), data, onProgress);
  }

  /**
   * Copies the active messages of queues (peeked, up to `max` each: they stay
   * here) to the same queues of another namespace, bodies and property types
   * as they are. A queue that can't be read that way (sessions) is skipped.
   */
  async copyQueueMessagesTo(
    target: ServiceBusProvider,
    queues: string[],
    max: number,
    onProgress: (done: number, queue: string) => void,
  ): Promise<number> {
    const client = this.requireClient();
    const targetClient = target.requireClient();
    let copied = 0;
    for (const [i, name] of queues.entries()) {
      onProgress(i, name);
      const receiver = client.createReceiver(name, { skipParsingBodyAsJson: true, skipConvertingDate: true });
      try {
        const peeked = await receiver.peekMessages(max, peekOptions(1, false));
        const copies = peeked.filter((m) => m.state === 'active').map(messageCopy);
        if (copies.length > 0) {
          const sender = targetClient.createSender(name);
          try {
            let batch = await sender.createMessageBatch();
            for (const m of copies) {
              if (batch.tryAddMessage(m)) continue;
              await sender.sendMessages(batch);
              batch = await sender.createMessageBatch();
              if (!batch.tryAddMessage(m)) throw new Error(`A message of ${name} is too large to copy.`);
            }
            if (batch.count > 0) await sender.sendMessages(batch);
          } finally {
            await sender.close();
          }
          copied += copies.length;
        }
      } catch {
        // Not readable without a session, or refused: the queue starts empty.
      } finally {
        await receiver.close();
      }
    }
    onProgress(queues.length, '');
    return copied;
  }

  private subscriptionOf(id: EntityId): { topic: string; subscription: string } {
    const target = peekTargetOf(id);
    if ('queue' in target) throw new Error('Rules belong to a subscription.');
    return target;
  }

  private async *streamQueues(batchSize = 25): AsyncGenerator<EntityNode[]> {
    const admin = this.requireAdmin();
    let listed = 0;
    for await (const page of listPages(() => admin.listQueuesRuntimeProperties())) {
      // The admin client outlives dispose(): stop once another connection
      // (or none) replaced it, rather than keep listing the old namespace.
      if (this.admin !== admin) return;
      listed += page.length;
      const items = page.map((q) => queueNode(q.name, queueCounts(q)));
      for (let i = 0; i < items.length; i += batchSize) yield items.slice(i, i + batchSize);
    }
    if (listed === 0) {
      // The emulator's queue descriptions lack runtime counts: list the
      // names alone rather than nothing.
      for await (const page of listPages(() => admin.listQueues())) {
        if (this.admin !== admin) return;
        const items = page.map((q) => queueNode(q.name));
        for (let i = 0; i < items.length; i += batchSize) yield items.slice(i, i + batchSize);
      }
    }
  }

  private async *streamTopics(batchSize = 25): AsyncGenerator<EntityNode[]> {
    const admin = this.requireAdmin();
    for await (const page of listPages(() => admin.listTopics())) {
      if (this.admin !== admin) return; // replaced: see streamQueues
      const items = page.map((t) => topicNode(t.name));
      for (let i = 0; i < items.length; i += batchSize) yield items.slice(i, i + batchSize);
    }
  }

  peekMessages(target: EntityId, count: number, opts: PeekOptions = {}): Promise<MessagePage> {
    const sub = subQueueOf(opts.deadLetter, opts.transfer);
    return this.peekPage(peekTargetOf(target), count, sub, opts.from, opts.withoutBody ? 'properties' : 'full');
  }

  /**
   * Peeks from a cursor, the sequence number to start at as text: the next
   * page starts right after the last message of this one.
   * @param mode 'metadata' only fills `key`, `sequenceNumber` and
   * `enqueuedTimeUtc` (for counting, not displaying); 'properties' keeps
   * every property but the body. Both ask the service to leave bodies out.
   */
  private async peekPage(
    target: PeekTarget,
    count: number,
    sub: SubQueue,
    from: string | undefined,
    mode: PeekMode,
  ): Promise<MessagePage> {
    const items = await this.peek(target, count, sub, cursorSeq(from), mode);
    const lastSeq = items[items.length - 1]?.sequenceNumber;
    return { items, next: typeof lastSeq === 'number' ? String(lastSeq + 1) : undefined };
  }

  private async peek(
    target: PeekTarget,
    count: number,
    sub: SubQueue,
    fromSequenceNumber: number,
    mode: PeekMode = 'full',
  ): Promise<MessageDto[]> {
    const receiver = this.peekReceiver(target, sub);
    const messages = await receiver.peekMessages(count, peekOptions(fromSequenceNumber, mode !== 'full'));
    if (mode === 'properties') return messages.map((m) => ({ ...toMessageDto(m), body: undefined }));
    if (mode === 'metadata') {
      return messages.map((m) => {
        const sequenceNumber = toSeqNumber(m.sequenceNumber);
        return {
          key: messageKey(sequenceNumber),
          sequenceNumber,
          enqueuedTimeUtc: m.enqueuedTimeUtc?.toISOString(),
          body: undefined,
        };
      });
    }
    return messages.map(toMessageDto);
  }

  /**
   * Opens the link an entity's first page is peeked through (its claim, its
   * management link: a few round trips) with a peek of one message without
   * its body. The receiver stays cached, so the page that follows takes one
   * round trip.
   */
  async warmEntity(id: EntityId): Promise<void> {
    await this.peekReceiver(peekTargetOf(id), undefined).peekMessages(1, peekOptions(0, true));
  }

  /** Pages for the stream engine, with the same cursors as peekMessages. */
  messageSource(id: EntityId, opts: MessageStreamOptions): MessageSource {
    const target = peekTargetOf(id);
    const sub = subQueueOf(opts.deadLetter, opts.transfer);
    return {
      read: (from, max) => this.peekPage(target, max, sub, from, opts.metadataOnly ? 'metadata' : 'full'),
      counts: () => this.getEntity(id),
    };
  }

  // Grouped as on the Properties tab: General, Message handling, Forwarding, Message counts.

  private async getQueueProperties(name: string): Promise<EntityProperty[]> {
    const admin = this.requireAdmin();
    const [q, rt] = await Promise.all([
      admin.getQueue(name),
      admin.getQueueRuntimeProperties(name),
    ]);
    return [
      ...generalProperties(q.status, q.availabilityStatus, rt),
      ...description(q.userMetadata),
      { label: 'Size', value: String(rt.sizeInBytes ?? ''), format: 'bytes', category: GENERAL },
      { label: 'Max size', value: String(q.maxSizeInMegabytes * 1024 * 1024), format: 'bytes', category: GENERAL },
      { label: 'Partitioning', value: String(q.enablePartitioning), format: 'bool', category: GENERAL },
      { label: 'Max delivery count', value: String(q.maxDeliveryCount), format: 'count', category: HANDLING },
      { label: 'Lock duration', value: q.lockDuration, format: 'duration', category: HANDLING },
      { label: 'Default time to live', value: q.defaultMessageTimeToLive, format: 'duration', category: HANDLING },
      { label: 'Dead-letter on expiration', value: String(q.deadLetteringOnMessageExpiration), format: 'bool', category: HANDLING },
      { label: 'Requires session', value: String(q.requiresSession), format: 'bool', category: HANDLING },
      ...duplicateDetection(q.requiresDuplicateDetection, q.duplicateDetectionHistoryTimeWindow),
      { label: 'Delete when idle for', value: q.autoDeleteOnIdle, format: 'duration', category: HANDLING },
      ...maxMessageSize(q.maxMessageSizeInKilobytes),
      { label: 'Batched operations', value: String(q.enableBatchedOperations), format: 'bool', category: HANDLING },
      ...forwarding(q.forwardTo, q.forwardDeadLetteredMessagesTo),
      { label: 'Active', value: String(rt.activeMessageCount), format: 'count', category: COUNTS },
      { label: 'Dead-letter', value: String(rt.deadLetterMessageCount), format: 'count', category: COUNTS },
      { label: 'Scheduled', value: String(rt.scheduledMessageCount), format: 'count', category: COUNTS },
      { label: 'Transfer', value: String(rt.transferMessageCount), format: 'count', category: COUNTS },
      { label: 'Transfer dead-letter', value: String(rt.transferDeadLetterMessageCount), format: 'count', category: COUNTS },
    ];
  }

  private async getTopicProperties(name: string): Promise<EntityProperty[]> {
    const admin = this.requireAdmin();
    const [t, rt] = await Promise.all([
      admin.getTopic(name),
      admin.getTopicRuntimeProperties(name),
    ]);
    return [
      ...generalProperties(t.status, t.availabilityStatus, rt),
      ...description(t.userMetadata),
      { label: 'Size', value: String(rt.sizeInBytes ?? ''), format: 'bytes', category: GENERAL },
      { label: 'Max size', value: String(t.maxSizeInMegabytes * 1024 * 1024), format: 'bytes', category: GENERAL },
      { label: 'Partitioning', value: String(t.enablePartitioning), format: 'bool', category: GENERAL },
      { label: 'Subscriptions', value: String(rt.subscriptionCount ?? ''), format: 'count', category: GENERAL },
      { label: 'Default time to live', value: t.defaultMessageTimeToLive, format: 'duration', category: HANDLING },
      { label: 'Support ordering', value: String(t.supportOrdering), format: 'bool', category: HANDLING },
      ...duplicateDetection(t.requiresDuplicateDetection, t.duplicateDetectionHistoryTimeWindow),
      { label: 'Delete when idle for', value: t.autoDeleteOnIdle, format: 'duration', category: HANDLING },
      ...maxMessageSize(t.maxMessageSizeInKilobytes),
      { label: 'Batched operations', value: String(t.enableBatchedOperations), format: 'bool', category: HANDLING },
      { label: 'Scheduled', value: String(rt.scheduledMessageCount), format: 'count', category: COUNTS },
    ];
  }

  private async getSubscriptionProperties(topicName: string, subscriptionName: string): Promise<EntityProperty[]> {
    const admin = this.requireAdmin();
    const [s, rt] = await Promise.all([
      admin.getSubscription(topicName, subscriptionName),
      admin.getSubscriptionRuntimeProperties(topicName, subscriptionName),
    ]);
    return [
      ...generalProperties(s.status, s.availabilityStatus, rt),
      ...description(s.userMetadata),
      { label: 'Max delivery count', value: String(s.maxDeliveryCount), format: 'count', category: HANDLING },
      { label: 'Lock duration', value: s.lockDuration, format: 'duration', category: HANDLING },
      { label: 'Default time to live', value: s.defaultMessageTimeToLive, format: 'duration', category: HANDLING },
      { label: 'Dead-letter on expiration', value: String(s.deadLetteringOnMessageExpiration), format: 'bool', category: HANDLING },
      { label: 'Dead-letter on filter errors', value: String(s.deadLetteringOnFilterEvaluationExceptions), format: 'bool', category: HANDLING },
      { label: 'Requires session', value: String(s.requiresSession), format: 'bool', category: HANDLING },
      { label: 'Delete when idle for', value: s.autoDeleteOnIdle, format: 'duration', category: HANDLING },
      { label: 'Batched operations', value: String(s.enableBatchedOperations), format: 'bool', category: HANDLING },
      ...forwarding(s.forwardTo, s.forwardDeadLetteredMessagesTo),
      { label: 'Active', value: String(rt.activeMessageCount), format: 'count', category: COUNTS },
      { label: 'Dead-letter', value: String(rt.deadLetterMessageCount), format: 'count', category: COUNTS },
      { label: 'Transfer', value: String(rt.transferMessageCount), format: 'count', category: COUNTS },
      { label: 'Transfer dead-letter', value: String(rt.transferDeadLetterMessageCount), format: 'count', category: COUNTS },
    ];
  }

  private getSender(destination: string): ServiceBusSender {
    let sender = this.senders.get(destination);
    if (!sender) {
      sender = this.requireClient().createSender(destination);
      this.senders.set(destination, sender);
    }
    return sender;
  }

  async sendMessage(req: SendMessageRequest): Promise<void> {
    await this.getSender(sendTargetOf(req.destination)).sendMessages(toServiceBusMessage(req));
  }

  /** Service Bus keeps the message, then enqueues it at `at`; its sequence number cancels it. */
  async scheduleMessage(req: SendMessageRequest, at: Date): Promise<string> {
    const [sequenceNumber] = await this.getSender(sendTargetOf(req.destination)).scheduleMessages(toServiceBusMessage(req), at);
    return sequenceNumber.toString();
  }

  /**
   * Sends to one queue/topic in as few batches as the size limit allows, in
   * order. A failure stops the run and is returned with the number already
   * sent (messages 1..sent went out), so a retry can resume after them
   * instead of sending them twice.
   */
  async sendMessages(
    destination: EntityId,
    list: Omit<SendMessageRequest, 'destination'>[],
  ): Promise<SendMessagesResult> {
    let sent = 0;
    let index = 0;
    try {
      const sender = this.getSender(sendTargetOf(destination));
      let batch = await sender.createMessageBatch();
      const tooLarge = (): Error =>
        new Error(`Message ${index + 1} is larger than the maximum batch size`);
      for (; index < list.length; index++) {
        let msg: ServiceBusMessage;
        try {
          msg = toServiceBusMessage(list[index]);
        } catch (err) {
          // e.g. a property value that doesn't fit its type
          throw new Error(`Message ${index + 1}: ${(err as Error)?.message ?? String(err)}`);
        }
        if (batch.tryAddMessage(msg)) continue;
        if (batch.count === 0) throw tooLarge();
        await sender.sendMessages(batch);
        sent += batch.count;
        batch = await sender.createMessageBatch();
        if (!batch.tryAddMessage(msg)) throw tooLarge();
      }
      if (batch.count > 0) {
        await sender.sendMessages(batch);
        sent += batch.count;
      }
      return { sent };
    } catch (err) {
      return { sent, error: (err as Error)?.message ?? String(err) };
    }
  }

  /**
   * Deletes, dead-letters or resubmits specific messages, or cancels scheduled
   * ones. Service Bus has no "act on sequence number N" for active messages,
   * so this reuses the filtered-purge approach: peek to locate the targets,
   * receive in peek-lock up to the last one, act on the targets and release
   * the rest (their delivery count goes up by one). Deferred messages are
   * fetched directly by sequence number.
   */
  async runMessageAction(req: MessageActionRequest, op: OperationContext): Promise<MessageActionResult> {
    const { onProgress, signal } = op;
    const { deadLetter, action } = req;
    const sub = subQueueOf(deadLetter, req.transfer);
    const target = peekTargetOf(req.target);
    const requested = req.items.length;
    // A message's key is its sequence number. Past 2^53 a JS number would
    // round it, and a deferred or scheduled message (fetched or cancelled by
    // number) could be confused with its neighbour: refuse rather than guess.
    const items = req.items.map((i) => ({ sequenceNumber: Number(i.key), state: i.state }));
    const unsafe = items.find((i) => !Number.isSafeInteger(i.sequenceNumber));
    if (unsafe) {
      throw new Error(`Message ${unsafe.sequenceNumber} can't be targeted precisely`);
    }
    const entityName = 'queue' in target ? target.queue : target.topic;
    let done = 0;
    const report = (): void => onProgress({ deleted: done, phase: 'delete', matched: requested });

    // Scheduled messages aren't receivable; they can only be cancelled, which
    // is also what deleting one means. They live on the queue/topic sender.
    const scheduled = items.filter((i) => i.state === 'scheduled');
    if (action === 'cancelScheduled' || (action === 'delete' && scheduled.length > 0)) {
      if (scheduled.length > 0) {
        await this.getSender(entityName).cancelScheduledMessages(
          scheduled.map((i) => Long.fromNumber(i.sequenceNumber)),
        );
        done += scheduled.length;
        report();
      }
      if (action === 'cancelScheduled') return { done, requested, cancelled: false };
    }
    if (action === 'deadLetter' && deadLetter) {
      throw new Error('These messages are already in the dead-letter queue');
    }
    if (action === 'resubmit' && !deadLetter) {
      throw new Error('Only dead-letter messages can be resubmitted');
    }
    if (action === 'move' && (deadLetter || !req.destination)) {
      throw new Error(deadLetter ? 'Dead letters are resubmitted, not moved' : 'Moving messages needs a destination');
    }
    // Resubmit and move send a copy of each message, then complete it.
    const copying = action === 'resubmit' || action === 'move';

    const info = await this.entityLockInfo(target);
    if (!deadLetter && info.requiresSession) {
      throw new Error('Message actions on session-enabled entities are not supported yet');
    }
    const budgetMs = info.lockDurationMs - Math.max(2000, info.lockDurationMs * 0.15);
    // Asked for, or forced where the destination drops repeated ids.
    const edits = copying ? checkEdits(req.resubmit?.edits) : [];
    const keepMessageId = !copying
      ? true
      : !req.resubmit?.newMessageIds &&
        !(action === 'move' && req.destination
          ? await this.sendDestinationDeduplicates(req.destination)
          : await this.destinationDeduplicates(target));

    const options = {
      receiveMode: 'peekLock' as const,
      subQueueType: sub,
      maxAutoLockRenewalDurationInMs: 0,
      // A copy carries the exact bytes that were received, and keeps
      // timestamp properties as timestamps.
      skipParsingBodyAsJson: copying,
      skipConvertingDate: copying,
    };
    const client = this.requireClient();
    const receiver =
      'queue' in target
        ? client.createReceiver(target.queue, options)
        : client.createReceiver(target.topic, target.subscription, options);
    const sender =
      action === 'resubmit'
        ? this.getSender(entityName)
        : action === 'move' && req.destination
          ? this.getSender(sendTargetOf(req.destination))
          : null;
    let copies = 0;
    const apply = async (m: ServiceBusReceivedMessage): Promise<void> => {
      if (action === 'deadLetter') {
        await receiver.deadLetterMessage(m, {
          deadLetterReason: 'MovedByRidestack',
          deadLetterErrorDescription: 'Moved to the dead-letter queue from Ridestack',
        });
      } else {
        // Send the copy before removing the original: a failure can leave a
        // duplicate, never a loss.
        // A moved message keeps its time to live; a resubmitted dead letter gets the entity's.
        // Each copy has its number, in the order received: what {{$n}} gives.
        if (sender) await sender.sendMessages(resubmitCopy(m, keepMessageId, edits, action === 'move', (copies += 1)));
        await receiver.completeMessage(m);
      }
    };

    const held: ServiceBusReceivedMessage[] = [];
    try {
      const deferred = items
        .filter((i) => i.state === 'deferred')
        .map((i) => Long.fromNumber(i.sequenceNumber));
      if (deferred.length > 0) {
        for (const m of await receiver.receiveDeferredMessages(deferred)) {
          await apply(m);
          done += 1;
        }
        report();
      }

      const wanted = new Set(
        items
          .filter((i) => i.state !== 'deferred' && i.state !== 'scheduled')
          .map((i) => String(i.sequenceNumber)),
      );
      if (wanted.size === 0) return { done, requested, cancelled: false };
      const isWanted = (m: ServiceBusReceivedMessage): boolean =>
        wanted.has(m.sequenceNumber?.toString() ?? '');
      const scan = await scanForRange(receiver, isWanted, signal, (scanned, matched) =>
        onProgress({ deleted: done, phase: 'scan', scanned, matched }),
      );
      if (!scan) return { done, requested, cancelled: true };
      if (scan.targets.size === 0) return { done, requested, cancelled: false };
      report();
      const stop = await settleInOrder(orderedReceiver(receiver), isWanted, held, {
        targets: scan.targets,
        pending: scan.pending,
        deadline: Date.now() + budgetMs,
        signal,
        apply,
        onSettled: (n) => {
          done += n;
          report();
        },
      });
      return { done, requested, cancelled: stop === 'cancelled', incomplete: stop === 'timeout' };
    } finally {
      await abandonAll(receiver, held);
      await receiver.close().catch(() => undefined);
    }
  }

  /** Whether a queue or topic (an EntityId sends go to) drops repeated message ids. */
  private async sendDestinationDeduplicates(id: EntityId): Promise<boolean> {
    const name = sendTargetOf(id);
    const kind = parseSbEntityId(id).kind;
    return this.destinationDeduplicates(kind === 'topic' ? { topic: name, subscription: '' } : { queue: name });
  }

  /** Whether the entity a resubmit sends to drops repeated message ids. */
  private async destinationDeduplicates(target: PeekTarget): Promise<boolean> {
    const admin = this.requireAdmin();
    try {
      const entity =
        'queue' in target ? await admin.getQueue(target.queue) : await admin.getTopic(target.topic);
      return entity.requiresDuplicateDetection === true;
    } catch (err) {
      // Unknown (emulator): assume it does, so ids are never reused.
      if (isUnsupportedAdminError(err)) return true;
      throw err;
    }
  }

  /**
   * Deletes the messages of a queue/subscription (or its dead-letter or
   * transfer dead-letter subqueue). With a date range, only messages enqueued
   * within it are deleted; see `purgeInRange`.
   */
  async purge(
    id: EntityId,
    deadLetter: boolean,
    range: DateRange | undefined,
    op: OperationContext,
    transfer?: boolean,
  ): Promise<PurgeResult> {
    const { onProgress, signal } = op;
    const target = peekTargetOf(id);
    const sub = subQueueOf(deadLetter, transfer);
    if (hasDateRange(range)) {
      return this.purgeInRange(target, sub, dateRangeBounds(range), op);
    }
    const client = this.requireClient();

    // Session-enabled entities require a session receiver for the active
    // subqueue. The dead-letter subqueues are never sessionful, so we only
    // need to consider sessions when draining active messages.
    const requiresSession = !deadLetter && (await this.entityLockInfo(target)).requiresSession;

    let runningTotal = 0;
    const drain = async (receiver: ServiceBusReceiver): Promise<{ n: number; cancelled: boolean }> => {
      let n = 0;
      try {
        for (;;) {
          if (signal.aborted) return { n, cancelled: true };
          const batch = await receiver.receiveMessages(200, { maxWaitTimeInMs: 2000 });
          if (batch.length === 0) break;
          n += batch.length;
          runningTotal += batch.length;
          onProgress({ deleted: runningTotal });
        }
      } finally {
        await receiver.close().catch(() => undefined);
      }
      return { n, cancelled: false };
    };

    if (!requiresSession) {
      const receiver =
        'queue' in target
          ? client.createReceiver(target.queue, {
              receiveMode: 'receiveAndDelete',
              subQueueType: sub,
            })
          : client.createReceiver(target.topic, target.subscription, {
              receiveMode: 'receiveAndDelete',
              subQueueType: sub,
            });
      const result = await drain(receiver);
      if (result.cancelled) return { deleted: result.n, cancelled: true };
      return this.purgeOutcome(target, sub, result.n);
    }

    // Session-enabled: accept next available session repeatedly until none
    // are returned within the timeout, draining each one.
    let total = 0;
    for (;;) {
      if (signal.aborted) return { deleted: total, cancelled: true };
      let sessionReceiver;
      try {
        sessionReceiver =
          'queue' in target
            ? await client.acceptNextSession(target.queue, {
                receiveMode: 'receiveAndDelete',
              })
            : await client.acceptNextSession(target.topic, target.subscription, {
                receiveMode: 'receiveAndDelete',
              });
      } catch (err) {
        // The SDK reports "no session left" and a lost connection with the
        // same code, so this may stop early: purgeOutcome checks.
        if (isNoSessionAvailableError(err)) break;
        throw err;
      }
      const result = await drain(sessionReceiver);
      total += result.n;
      if (result.cancelled) return { deleted: total, cancelled: true };
    }
    return this.purgeOutcome(target, sub, total);
  }

  /**
   * Result of a full purge that ran to its end, checked with a peek: a drain
   * also ends on an empty receive or an unanswered session request, which
   * doesn't prove the entity is empty. Peek is exact (runtime counts lag).
   */
  private async purgeOutcome(target: PeekTarget, sub: SubQueue, deleted: number): Promise<PurgeResult> {
    try {
      const receiver = this.peekReceiver(target, sub);
      let from = 0;
      // Deferred and scheduled messages can't be purged by receiving, so
      // look past them (a few batches) for one that could.
      for (let i = 0; i < 5; i++) {
        const batch = await receiver.peekMessages(100, peekOptions(from, true));
        if (batch.length === 0) break;
        if (batch.some((m) => m.state === 'active')) return { deleted, cancelled: false, leftover: true };
        const last = toSeqNumber(batch[batch.length - 1].sequenceNumber);
        if (last === undefined) break;
        from = last + 1;
      }
    } catch {
      // Best effort: the purge itself went through.
    }
    return { deleted, cancelled: false };
  }

  /**
   * Date-filtered purge. Service Bus can't delete by enqueued time (and has no
   * delete-by-sequence-number for active messages), so this:
   *  1. peeks the whole entity (no locks, no side effects) to find the
   *     in-range messages and how far into the delivery order the last one is;
   *  2. receives in peek-lock only up to that point, completing in-range
   *     messages and holding the others;
   *  3. abandons the held messages at the end. Abandon bumps their delivery
   *     count by one, so only messages that precede the range are affected.
   * Held locks are deliberately not renewed (renewing thousands of locks is
   * costly), so a pass stops before the entity's lock duration elapses and
   * reports itself `incomplete`; running it again continues.
   */
  private async purgeInRange(
    target: PeekTarget,
    sub: SubQueue,
    bounds: DateBounds,
    op: OperationContext,
  ): Promise<PurgeResult> {
    const { onProgress, signal } = op;
    const client = this.requireClient();
    const info = await this.entityLockInfo(target);
    const budgetMs = info.lockDurationMs - Math.max(2000, info.lockDurationMs * 0.15);
    const inRange = (m: ServiceBusReceivedMessage): boolean =>
      m.enqueuedTimeUtc != null && isWithinBounds(m.enqueuedTimeUtc.getTime(), bounds);

    if (sub === undefined && info.requiresSession) {
      return this.purgeSessionsInRange(target, inRange, budgetMs, op);
    }

    const options = {
      receiveMode: 'peekLock' as const,
      subQueueType: sub,
      maxAutoLockRenewalDurationInMs: 0,
    };
    const receiver =
      'queue' in target
        ? client.createReceiver(target.queue, options)
        : client.createReceiver(target.topic, target.subscription, options);
    const held: ServiceBusReceivedMessage[] = [];
    try {
      const scan = await scanForRange(receiver, inRange, signal, (scanned, matched) =>
        onProgress({ deleted: 0, phase: 'scan', scanned, matched }),
      );
      if (!scan) return { deleted: 0, cancelled: true };
      const matched = scan.targets.size;
      if (matched === 0) return { deleted: 0, cancelled: false };

      let deleted = 0;
      onProgress({ deleted, phase: 'delete', matched });
      const stop = await settleInOrder(orderedReceiver(receiver), inRange, held, {
        targets: scan.targets,
        pending: scan.pending,
        deadline: Date.now() + budgetMs,
        signal,
        apply: (m) => receiver.completeMessage(m),
        onSettled: (n) => {
          deleted += n;
          onProgress({ deleted, phase: 'delete', matched });
        },
      });
      return { deleted, cancelled: stop === 'cancelled', incomplete: stop === 'timeout' };
    } finally {
      await abandonAll(receiver, held);
      await receiver.close().catch(() => undefined);
    }
  }

  /**
   * Session-enabled variant: sessions can't be peeked without accepting them,
   * so each session is received in full (in-range completed, rest held). Each
   * processed session stays open, and therefore locked, until the end so that
   * acceptNextSession can't hand it back.
   */
  private async purgeSessionsInRange(
    target: PeekTarget,
    inRange: (m: ServiceBusReceivedMessage) => boolean,
    budgetMs: number,
    op: OperationContext,
  ): Promise<PurgeResult> {
    const { onProgress, signal } = op;
    const deadline = Date.now() + budgetMs;
    const opened: { receiver: ServiceBusSessionReceiver; held: ServiceBusReceivedMessage[] }[] =
      [];
    const sessionIds = new Set<string>();
    let deleted = 0;
    try {
      for (;;) {
        if (signal.aborted) return { deleted, cancelled: true };
        const remaining = deadline - Date.now();
        if (remaining <= 0) return { deleted, cancelled: false, incomplete: true };
        const receiver = await this.acceptNextSessionOrNull(
          target,
          Math.min(SESSION_WAIT_MS, remaining),
          signal,
        );
        if (!receiver) {
          if (signal.aborted) return { deleted, cancelled: true };
          if (Date.now() >= deadline) return { deleted, cancelled: false, incomplete: true };
          return { deleted, cancelled: false };
        }
        const entry = { receiver, held: [] as ServiceBusReceivedMessage[] };
        opened.push(entry);
        // A session we already processed came back: its lock lapsed, so
        // everything reachable has been seen.
        if (sessionIds.has(receiver.sessionId)) return { deleted, cancelled: false };
        sessionIds.add(receiver.sessionId);
        const stop: SettleStop = await settleInOrder(orderedReceiver(receiver), inRange, entry.held, {
          deadline,
          signal,
          apply: (m) => receiver.completeMessage(m),
          onSettled: (n) => {
            deleted += n;
            onProgress({ deleted, phase: 'delete' });
          },
        });
        if (stop === 'cancelled') return { deleted, cancelled: true };
        if (stop === 'timeout') return { deleted, cancelled: false, incomplete: true };
      }
    } finally {
      for (const { receiver, held } of opened) {
        await abandonAll(receiver, held);
        await receiver.close().catch(() => undefined);
      }
    }
  }

  /** Next available session in peek-lock, or null when none shows up within `waitMs`. */
  private async acceptNextSessionOrNull(
    target: PeekTarget,
    waitMs: number,
    signal: AbortSignal,
  ): Promise<ServiceBusSessionReceiver | null> {
    const client = this.requireClient();
    const wait = new AbortController();
    const timer = setTimeout(() => wait.abort(), waitMs);
    const onAbort = (): void => wait.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    const options = {
      receiveMode: 'peekLock' as const,
      maxAutoLockRenewalDurationInMs: 0,
      abortSignal: wait.signal,
    };
    try {
      return 'queue' in target
        ? await client.acceptNextSession(target.queue, options)
        : await client.acceptNextSession(target.topic, target.subscription, options);
    } catch (err) {
      if (wait.signal.aborted || isNoSessionAvailableError(err)) return null;
      throw err;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }

  private async entityLockInfo(
    target: PeekTarget,
  ): Promise<{ requiresSession: boolean; lockDurationMs: number }> {
    const admin = this.requireAdmin();
    try {
      const entity =
        'queue' in target
          ? await admin.getQueue(target.queue)
          : await admin.getSubscription(target.topic, target.subscription);
      return {
        requiresSession: entity.requiresSession === true,
        lockDurationMs: parseIsoDurationMs(entity.lockDuration) ?? DEFAULT_LOCK_MS,
      };
    } catch (err) {
      if (isUnsupportedAdminError(err))
        return { requiresSession: false, lockDurationMs: DEFAULT_LOCK_MS };
      throw err;
    }
  }

  async dispose(): Promise<void> {
    // The session aborts message streams before calling this, so in-flight
    // peeks resolve as cancellations instead of closed-receiver errors.
    for (const s of this.senders.values()) await s.close().catch(() => undefined);
    this.senders.clear();
    for (const r of this.receivers.values())
      await r.close().catch(() => undefined);
    this.receivers.clear();
    if (this.client) {
      await this.client.close().catch(() => undefined);
      this.client = null;
    }
    this.admin = null;
    this.namespace = undefined;
  }

  private requireClient(): ServiceBusClient {
    if (!this.client) throw new Error('Not connected to a Service Bus namespace');
    return this.client;
  }

  private requireAdmin(): ServiceBusAdministrationClient {
    if (!this.admin) throw new Error('Not connected to a Service Bus namespace');
    return this.admin;
  }

  /** The cached receiver peeks go through, one per entity and subqueue. */
  private peekReceiver(target: PeekTarget, sub: SubQueue): ServiceBusReceiver {
    const key = `${this.targetKey(target)}|${sub ?? 'main'}`;
    let receiver = this.receivers.get(key);
    if (!receiver) {
      const client = this.requireClient();
      const options = {
        receiveMode: 'peekLock' as const,
        subQueueType: sub,
        // Raw bytes: the SDK's JSON.parse would round big numbers and lose
        // the original text (see receivedBody).
        skipParsingBodyAsJson: true,
        // Timestamp properties stay Dates, so they can be told from numbers.
        skipConvertingDate: true,
      };
      receiver =
        'queue' in target
          ? client.createReceiver(target.queue, options)
          : client.createReceiver(target.topic, target.subscription, options);
      this.receivers.set(key, receiver);
    }
    return receiver;
  }

  private targetKey(target: PeekTarget): string {
    return 'queue' in target
      ? `q:${target.queue}`
      : `t:${target.topic}/${target.subscription}`;
  }
}

/**
 * Opens the client's AMQP connection and its claims link at once, while the
 * entities are listed over HTTP: the SDK opens them on the first message
 * read, which then waits for TCP, TLS, AMQP and SASL (several round trips).
 * Best effort, through the SDK's connection context, which isn't public:
 * nothing happens if it changes, and a failure is left to the first read.
 */
function openAmqpConnection(client: ServiceBusClient): void {
  const context = (client as unknown as { _connectionContext?: { cbsSession?: { init?: () => Promise<void> } } })
    ._connectionContext;
  const cbs = context?.cbsSession;
  if (typeof cbs?.init !== 'function') return;
  cbs.init().catch(() => undefined);
}

/** An entity config from the renderer, as Service Bus settings. */
function serviceBusConfig(config: EntityConfig): ServiceBusEntityConfig {
  if ('broker' in config) throw new Error('These are not Service Bus settings.');
  return config;
}

/** A refusal of the admin API: 401 or 403 (the account's roles), as the SDK's RestError says it. */
function isRefusal(err: unknown): boolean {
  const e = err as { statusCode?: unknown; code?: unknown; message?: unknown } | null;
  if (e?.statusCode === 401 || e?.statusCode === 403) return true;
  if (e?.code === 'UnauthorizedAccess' || e?.code === 'UnauthorizedRequestError') return true;
  return typeof e?.message === 'string' && /\b(401|403)\b|unauthori[sz]ed/i.test(e.message);
}

/**
 * The namespace's tier (what can be created depends on it), or undefined when
 * it can't be read quickly: no Manage right, a slow answer. Never fails the connection.
 */
async function readTier(admin: ServiceBusAdministrationClient): Promise<BrokerCapabilities['tier']> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 4000);
  try {
    return (await admin.getNamespaceProperties({ abortSignal: abort.signal })).messagingSku;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Counters of a queue's runtime properties. */
function queueCounts(q: {
  activeMessageCount: number;
  deadLetterMessageCount: number;
  transferDeadLetterMessageCount: number;
  scheduledMessageCount: number;
}): EntityCounts {
  return {
    active: q.activeMessageCount,
    deadLetter: q.deadLetterMessageCount,
    transferDeadLetter: q.transferDeadLetterMessageCount,
    scheduled: q.scheduledMessageCount,
  };
}

/** What a receiver reads: the entity's messages (undefined), its dead letters, or the messages it failed to forward. */
type SubQueue = 'deadLetter' | 'transferDeadLetter' | undefined;

/** The subqueue a request names: `transfer` only counts with `deadLetter`. */
function subQueueOf(deadLetter: boolean | undefined, transfer: boolean | undefined): SubQueue {
  if (!deadLetter) return undefined;
  return transfer ? 'transferDeadLetter' : 'deadLetter';
}

/**
 * Peek options with an explicit start. Without one, the SDK resumes after the
 * last message peeked on this entity by *any* receiver of the connection (the
 * cursor lives in a shared management client), so a refresh or a second
 * receiver would silently skip everything already seen.
 */
function peekOptions(fromSequenceNumber: number, omitMessageBody: boolean): PeekMessagesOptions {
  // `omitMessageBody` is implemented by the SDK but hidden from its public
  // types in 7.9; the service then leaves bodies out of the response.
  const options = {
    fromSequenceNumber: Long.fromNumber(fromSequenceNumber),
    ...(omitMessageBody ? { omitMessageBody: true } : {}),
  };
  return options as PeekMessagesOptions;
}

/**
 * Wire bytes for a body from the renderer. Handing the SDK anything but bytes
 * makes it JSON.stringify the body, so text "<a/>" would go out as "\"<a/>\"".
 */
function outgoingBody(body: unknown): Buffer {
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  throw new Error('A message body must be text or bytes');
}

/** A data-section body as its exact UTF-8 text, or as bytes when it isn't valid UTF-8. */
function receivedBody(body: unknown): unknown {
  if (body instanceof Uint8Array) return decodeUtf8Exact(body) ?? body;
  return body;
}

function toServiceBusMessage(req: Omit<SendMessageRequest, 'destination'>): ServiceBusMessage {
  return {
    body: outgoingBody(req.body),
    applicationProperties: toAmqpProperties(req.applicationProperties, req.applicationPropertyTypes),
    messageId: req.messageId,
    sessionId: req.sessionId,
    subject: req.subject,
    contentType: req.contentType,
    correlationId: req.correlationId,
    timeToLive: req.timeToLive,
    replyTo: req.replyTo,
    to: req.to,
    partitionKey: req.partitionKey,
  };
}

/**
 * Copy of a dead-lettered message for resubmission, minus the dead-letter
 * markers. With duplicate detection on, the original id would make the
 * service drop the copy, so it gets a fresh one (original kept as a property).
 * `edits` are the changes asked for in the Resubmit dialog, made on every copy;
 * `n` is the copy's number among those of the action (the variable {{$n}}).
 */
function resubmitCopy(
  m: ServiceBusReceivedMessage,
  keepMessageId: boolean,
  edits: MessageEdit[],
  keepTimeToLive = false,
  n = 1,
): ServiceBusMessage {
  const props: Record<string, unknown> = { ...(m.applicationProperties ?? {}) };
  delete props.DeadLetterReason;
  delete props.DeadLetterErrorDescription;
  if (!keepMessageId && m.messageId != null) props.OriginalMessageId = String(m.messageId);
  const copy: ServiceBusMessage = {
    body: m.body,
    contentType: m.contentType,
    correlationId: m.correlationId,
    subject: m.subject,
    messageId: keepMessageId ? m.messageId : randomUUID(),
    sessionId: m.sessionId,
    replyToSessionId: m.replyToSessionId,
    partitionKey: m.partitionKey,
    replyTo: m.replyTo,
    to: m.to,
    timeToLive: keepTimeToLive ? m.timeToLive : undefined,
    // Integers keep a signed type (int/long) instead of rhea's default uint.
    applicationProperties: toAmqpProperties(props, undefined),
  };
  if (edits.length === 0) return copy;

  // The body as text where a field of it changes (its exact bytes otherwise).
  const bodyText =
    m.body instanceof Uint8Array && edits.some((e) => e.scope === 'body') ? decodeUtf8Exact(m.body) : null;
  const before: EditableMessage = {
    body: bodyText ?? (m.body instanceof Uint8Array ? m.body : new Uint8Array()),
    properties: props,
    propertyTypes: {},
    subject: m.subject,
    contentType: m.contentType,
    correlationId: m.correlationId == null ? undefined : String(m.correlationId),
    sessionId: m.sessionId,
    partitionKey: m.partitionKey,
    to: m.to,
    replyTo: m.replyTo,
    // A resubmitted dead letter doesn't carry it over unless asked: the entity's default applies.
    timeToLive: keepTimeToLive ? m.timeToLive : undefined,
  };
  const after = applyEdits(before, edits, { n });
  return {
    ...copy,
    body: bodyText !== null && typeof after.body === 'string' ? Buffer.from(after.body, 'utf8') : m.body,
    subject: after.subject,
    contentType: after.contentType,
    correlationId: after.correlationId,
    sessionId: after.sessionId,
    partitionKey: after.partitionKey,
    to: after.to,
    replyTo: after.replyTo,
    timeToLive: after.timeToLive,
    applicationProperties: toAmqpProperties(after.properties, after.propertyTypes),
  };
}

/** A message as it was, to send to another namespace (its id kept). */
function messageCopy(m: ServiceBusReceivedMessage): ServiceBusMessage {
  return {
    body: m.body,
    contentType: m.contentType,
    correlationId: m.correlationId,
    subject: m.subject,
    messageId: m.messageId,
    sessionId: m.sessionId,
    replyToSessionId: m.replyToSessionId,
    partitionKey: m.partitionKey,
    replyTo: m.replyTo,
    to: m.to,
    timeToLive: m.timeToLive,
    applicationProperties: toAmqpProperties({ ...(m.applicationProperties ?? {}) }, undefined),
  };
}

/** A peek cursor as the sequence number to start at (0: the start). */
function cursorSeq(from: string | undefined): number {
  const n = from === undefined ? 0 : Number(from);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}

/** A message's key: its sequence number, which runMessageAction reads back. */
function messageKey(sequenceNumber: number | undefined): string {
  return sequenceNumber !== undefined ? String(sequenceNumber) : `unknown-${randomUUID()}`;
}

function toMessageDto(m: ServiceBusReceivedMessage): MessageDto {
  const ttl = m.timeToLive;
  const sequenceNumber = toSeqNumber(m.sequenceNumber);
  return {
    key: messageKey(sequenceNumber),
    messageId: m.messageId?.toString(),
    sessionId: m.sessionId ?? undefined,
    sequenceNumber,
    subject: m.subject ?? undefined,
    body: receivedBody(m.body),
    ...fromAmqpProperties(m.applicationProperties),
    enqueuedTimeUtc: m.enqueuedTimeUtc?.toISOString(),
    state: m.state,
    correlationId: m.correlationId?.toString(),
    contentType: m.contentType ?? undefined,
    replyTo: m.replyTo ?? undefined,
    to: m.to ?? undefined,
    partitionKey: m.partitionKey ?? undefined,
    deliveryCount: m.deliveryCount,
    // The SDK reports "never expires" as a huge TTL; only keep real ones.
    timeToLiveMs: ttl != null && ttl < 10 * 365 * 24 * 3600 * 1000 ? ttl : undefined,
    expiresAtUtc: validIso(m.expiresAtUtc),
    scheduledEnqueueTimeUtc: validIso(m.scheduledEnqueueTimeUtc),
    deadLetterReason: m.deadLetterReason ?? undefined,
    deadLetterErrorDescription: m.deadLetterErrorDescription ?? undefined,
    deadLetterSource: m.deadLetterSource ?? undefined,
  };
}

/** ISO string for a real date; the SDK uses max-date sentinels for "none". */
function validIso(d: Date | undefined): string | undefined {
  if (!d || Number.isNaN(d.getTime()) || d.getUTCFullYear() >= 9999) return undefined;
  return d.toISOString();
}

/**
 * Sequence number as a JS number. Exact in practice: even partitioned
 * entities (partition id in the top 16 bits, at most 15) stay below 2^53.
 * Actions refuse any that isn't (see runMessageAction).
 */
function toSeqNumber(seq: Long | number | undefined | null): number | undefined {
  if (seq == null) return undefined;
  return typeof seq === 'number' ? seq : Long.fromValue(seq).toNumber();
}

type InRange = (m: ServiceBusReceivedMessage) => boolean;

/**
 * Peeks the whole entity to find the in-range messages. Returns the target
 * sequence numbers, plus every receivable message up to the last target in
 * delivery order (what the receive pass must get through), or null if
 * cancelled.
 */
async function scanForRange(
  receiver: ServiceBusReceiver,
  inRange: InRange,
  signal: AbortSignal | undefined,
  onScan: (scanned: number, matched: number) => void,
): Promise<{ targets: Set<string>; pending: Set<string> } | null> {
  const targets = new Set<string>();
  const order: string[] = [];
  let lastTarget = -1;
  let scanned = 0;
  let fromSequenceNumber = 0;
  for (;;) {
    if (signal?.aborted) return null;
    const batch = await receiver.peekMessages(
      PURGE_SCAN_BATCH,
      peekOptions(fromSequenceNumber, true),
    );
    if (batch.length === 0) break;
    for (const m of batch) {
      const key = m.sequenceNumber?.toString();
      // Deferred and scheduled messages are never handed out by a receive.
      if (key === undefined || m.state !== 'active') continue;
      order.push(key);
      if (inRange(m)) {
        targets.add(key);
        lastTarget = order.length - 1;
      }
    }
    scanned += batch.length;
    onScan(scanned, targets.size);
    const lastSeq = toSeqNumber(batch[batch.length - 1].sequenceNumber);
    if (lastSeq === undefined) break;
    fromSequenceNumber = lastSeq + 1;
  }
  return { targets, pending: new Set(order.slice(0, lastTarget + 1)) };
}

/** Peek-lock receives for the ordered settle pass, keyed by sequence number. */
function orderedReceiver(receiver: ServiceBusReceiver): OrderedReceiver<ServiceBusReceivedMessage> {
  return {
    receive: (max) => receiver.receiveMessages(max, { maxWaitTimeInMs: 2000 }),
    key: (m) => m.sequenceNumber?.toString() ?? '',
  };
}

/** Releases held messages so they're immediately available again. */
function abandonAll(receiver: ServiceBusReceiver, held: ServiceBusReceivedMessage[]): Promise<void> {
  return releaseAll(held, (m) => receiver.abandonMessage(m));
}

// Service Bus throws OperationTimeout / ServiceTimeout when acceptNextSession
// finds no session to lock: that means "no more sessions". The SDK also uses
// ServiceTimeout for lost connections, so callers that stop on it must check
// what is left (see purgeOutcome). Matching on the message text ("timeout")
// caught unrelated errors too.
function isNoSessionAvailableError(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  return code === 'ServiceTimeout' || code === 'OperationTimeoutError';
}

/** ISO-8601 duration such as "PT1M" or "PT30.5S" → milliseconds. */
function parseIsoDurationMs(value: string | undefined): number | undefined {
  const m = value?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);
  if (!m) return undefined;
  const [, d, h, min, s] = m;
  const ms =
    ((Number(d ?? 0) * 24 + Number(h ?? 0)) * 60 + Number(min ?? 0)) * 60_000 +
    Number(s ?? 0) * 1000;
  return ms > 0 ? ms : undefined;
}

type AdminPipelinePolicy = Parameters<ServiceBusAdministrationClient['pipeline']['addPolicy']>[0];

/**
 * Management port of the Service Bus emulator (its EMULATOR_HTTP_PORT default).
 * A dev build's test run gives the port of its own Ridestack emulator
 * (RIDESTACK_EMULATOR_ADMIN_PORT, set by the run-ridestack skill), so runs side
 * by side never list another run's entities.
 */
const EMULATOR_ADMIN_PORT = (appFlavor === 'dev' && process.env.RIDESTACK_EMULATOR_ADMIN_PORT) || '5300';

/** A dev build can act as a namespace of another tier (RIDESTACK_TIER_TEST=Basic|Standard|Premium), to see what each greys. */
const TIER_TEST: BrokerCapabilities['tier'] = (() => {
  const v = appFlavor === 'dev' ? process.env.RIDESTACK_TIER_TEST : undefined;
  return v === 'Basic' || v === 'Standard' || v === 'Premium' ? v : undefined;
})();

/**
 * A dev build can act as an Entra ID account with these Azure roles on every Service Bus
 * connection (RIDESTACK_ROLES_TEST=owner|receiver|sender|reader), to see what each greys.
 */
const ROLES_TEST: RoleAccess | undefined = (() => {
  const v = appFlavor === 'dev' ? process.env.RIDESTACK_ROLES_TEST : undefined;
  if (v === 'owner') return { receive: true, send: true, manage: true, listing: 'serviceBus' };
  if (v === 'receiver') return { receive: true, send: false, manage: false, listing: 'resourceManager' };
  if (v === 'sender') return { receive: false, send: true, manage: false, listing: 'resourceManager' };
  if (v === 'reader') return { receive: false, send: false, manage: false, listing: 'resourceManager' };
  return undefined;
})();

/**
 * The emulator serves its management API over plain HTTP (Microsoft's on its
 * own port, the Ridestack emulator on its AMQP port), while the SDK always
 * calls https on the namespace host: redirect the admin client's requests
 * there. "localhost" becomes 127.0.0.1, as Docker publishes the port on IPv4
 * and the Ridestack emulator listens there.
 */
function emulatorAdminPolicy(host: string | undefined, port: string): AdminPipelinePolicy {
  const hostname = !host || /^localhost$/i.test(host.split(':')[0]) ? '127.0.0.1' : host.split(':')[0];
  return {
    name: 'ridestackEmulatorAdmin',
    sendRequest: (request, next) => {
      const url = new URL(request.url);
      url.protocol = 'http:';
      url.hostname = hostname;
      url.port = port;
      request.url = url.toString();
      request.allowInsecureConnection = true;
      return next(request);
    },
  };
}
