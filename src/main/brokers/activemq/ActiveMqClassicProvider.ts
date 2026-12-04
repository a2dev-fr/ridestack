// ActiveMQ Classic: queues and topics, addressed over AMQP as queue://name
// and topic://name. Jolokia lists them with their counts and administers
// them; without it, the connection names the queues to show.
//
// Dead letters go to ActiveMQ.DLQ.Queue.<name> with an individual
// dead-letter strategy, else to the shared ActiveMQ.DLQ, where only Jolokia
// tells which queue each one came from.
import type {
  ActiveMqDestinationConfig,
  BrokerCapabilities,
  EntityCapabilities,
  EntityConfig,
  EntityId,
  EntityKind,
  EntityNode,
  EntityProperty,
  EntitySection,
} from '../../../shared/types';
import rhea from 'rhea';
import { queueNames } from '../../../shared/connections';
import { ActiveMqBase, propertyText, type MessageLocation, type SendTarget } from './base';
import { type Jolokia } from './jolokia';

const SHARED_DLQ = 'ActiveMQ.DLQ';
const INDIVIDUAL_DLQ_PREFIX = 'ActiveMQ.DLQ.Queue.';
/** Queue sizes are reused this long. */
const CACHE_MS = 15_000;
/** Who each shared dead letter belongs to is reused this long (new ones appear after it). */
const ATTRIBUTION_MS = 5_000;

interface DestinationAttributes {
  Name?: string;
  QueueSize?: number;
  EnqueueCount?: number;
  DequeueCount?: number;
  ConsumerCount?: number;
  ProducerCount?: number;
}

/** Attributes listed per destination. */
const LIST_ATTRIBUTES = ['Name', 'QueueSize', 'ConsumerCount', 'EnqueueCount', 'DequeueCount'];

type ClassicRef = { kind: 'queue' | 'topic'; name: string };

function parseId(id: EntityId): ClassicRef {
  if (id.startsWith('q:')) return { kind: 'queue', name: id.slice(2) };
  if (id.startsWith('t:')) return { kind: 'topic', name: id.slice(2) };
  throw new Error(`Not an ActiveMQ Classic entity: ${id}`);
}

const queueId = (name: string): EntityId => `q:${name}`;
const topicId = (name: string): EntityId => `t:${name}`;

function isDeadLetterQueue(name: string): boolean {
  return name === SHARED_DLQ || name.startsWith(`${SHARED_DLQ}.`);
}

const NO_DEAD_LETTERS: EntityCapabilities = {
  deadLetter: 'none',
  actions: { delete: true, deadLetter: false, resubmit: false, cancelScheduled: false, move: true },
};

export class ActiveMqClassicProvider extends ActiveMqBase {
  readonly kind = 'activemq' as const;
  protected readonly product = 'ActiveMQ';
  protected readonly tailBy = 'time' as const;
  private brokerName = 'localhost';
  /** The broker holds messages for later (schedulerSupport): its MBean names a job scheduler. */
  private schedulerOn = false;
  /** MBean names of known destinations, by kind and name (as Jolokia listed them). */
  private mbeans = new Map<string, string>();
  private sizes: { at: number; queues: Map<string, number> } | null = null;
  private attributions: { at: number; byQueue: Map<string, Set<string>> } | null = null;

  protected async connectJolokia(jolokia: Jolokia): Promise<void> {
    const brokers = await jolokia.search('org.apache.activemq:type=Broker,brokerName=*');
    const name = brokers.map((b) => /brokerName=([^,]+)/.exec(b)?.[1]).find(Boolean);
    if (!name) {
      const artemis = await jolokia.search('org.apache.activemq.artemis:broker=*').catch(() => []);
      throw new Error(
        artemis.length > 0
          ? 'This console is an Apache Artemis broker’s: add the connection as Apache Artemis.'
          : `No ActiveMQ Classic broker answers at ${jolokia.url}.`,
      );
    }
    this.brokerName = name;
    // Off by default: a delivery delay would then be ignored and the message enqueued at once.
    const broker = await jolokia.read<{ JMSJobScheduler?: unknown }>(this.brokerMbean, ['JMSJobScheduler']).catch(() => null);
    this.schedulerOn = !!broker?.JMSJobScheduler;
  }

  /**
   * Scheduled delivery, where the broker's scheduler is on (only Jolokia
   * tells): the x-opt-delivery-delay annotation (Classic ignores
   * x-opt-delivery-time). The scheduler's jobs aren't named by message id
   * over AMQP, so Ridestack can't take one back.
   */
  protected scheduling(): { annotation?: (at: Date) => Record<string, unknown>; cancel: boolean } {
    if (!this.jolokiaClient || !this.schedulerOn) return { cancel: false };
    return { annotation: (at) => ({ 'x-opt-delivery-delay': rhea.types.wrap_long(Math.max(0, at.getTime() - Date.now())) }), cancel: false };
  }

  protected checkProduct(props: Record<string, unknown>): void {
    const product = typeof props.product === 'string' ? props.product : '';
    if (/artemis/i.test(product)) throw new Error('This is an Apache Artemis broker: add the connection as Apache Artemis.');
  }

  protected sections(): EntitySection[] {
    return this.jolokiaClient
      ? [
          { kind: 'queue', label: 'Queues' },
          { kind: 'topic', label: 'Topics' },
        ]
      : [{ kind: 'queue', label: 'Pinned queues' }];
  }

  protected manage(): BrokerCapabilities['manage'] {
    return this.jolokiaClient
      ? { create: ['queue', 'topic'], edit: [], delete: ['queue', 'topic'] }
      : { create: [], edit: [], delete: [] };
  }

  protected numericJmsId(id: string): string {
    return `ID:AMQP_ULONG:${id}`;
  }

  // --- MBeans ---

  private get brokerMbean(): string {
    return `org.apache.activemq:type=Broker,brokerName=${this.brokerName}`;
  }

  private mbeanOf(ref: ClassicRef): string {
    return (
      this.mbeans.get(`${ref.kind}:${ref.name}`) ??
      `${this.brokerMbean},destinationType=${ref.kind === 'queue' ? 'Queue' : 'Topic'},destinationName=${ref.name}`
    );
  }

  private async listDestinations(kind: 'queue' | 'topic'): Promise<{ name: string; mbean: string; attrs: DestinationAttributes }[]> {
    const jolokia = this.requireJolokia('Listing');
    const found = await jolokia.readAll<DestinationAttributes>(
      `${this.brokerMbean},destinationType=${kind === 'queue' ? 'Queue' : 'Topic'},destinationName=*`,
      LIST_ATTRIBUTES,
    );
    const list = Object.entries(found)
      .map(([mbean, attrs]) => ({ name: attrs.Name ?? /destinationName=([^,]+)/.exec(mbean)?.[1] ?? '', mbean, attrs }))
      .filter((d) => d.name && !(kind === 'topic' && d.name.startsWith('ActiveMQ.Advisory.')))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const d of list) this.mbeans.set(`${kind}:${d.name}`, d.mbean);
    if (kind === 'queue') {
      this.sizes = { at: Date.now(), queues: new Map(list.map((d) => [d.name, d.attrs.QueueSize ?? 0])) };
    }
    return list;
  }

  /** Queue sizes by name, from a recent listing. */
  private async queueSizes(): Promise<Map<string, number>> {
    if (this.sizes && Date.now() - this.sizes.at < CACHE_MS) return this.sizes.queues;
    await this.listDestinations('queue');
    return this.sizes?.queues ?? new Map();
  }

  // --- Entities ---

  private queueNode(name: string, attrs?: DestinationAttributes, sizes?: Map<string, number>): EntityNode {
    const individual = sizes?.get(`${INDIVIDUAL_DLQ_PREFIX}${name}`);
    const counts =
      attrs?.QueueSize !== undefined ? { active: attrs.QueueSize, deadLetter: individual } : undefined;
    return {
      id: queueId(name),
      kind: 'queue',
      name,
      browsable: true,
      sendable: true,
      counts,
      capabilities: isDeadLetterQueue(name) ? NO_DEAD_LETTERS : undefined,
      role: isDeadLetterQueue(name) ? 'dead-letter' : undefined,
    };
  }

  private topicNode(name: string, attrs?: DestinationAttributes): EntityNode {
    return {
      id: topicId(name),
      kind: 'topic',
      name,
      browsable: false,
      sendable: true,
      detail: attrs?.ConsumerCount !== undefined ? `${attrs.ConsumerCount} consumer${attrs.ConsumerCount === 1 ? '' : 's'}` : undefined,
    };
  }

  async *streamEntities(section: EntityKind): AsyncGenerator<EntityNode[]> {
    if (!this.jolokiaClient) {
      if (section === 'queue') yield queueNames(this.secret?.queues).map((n) => this.queueNode(n));
      return;
    }
    if (section !== 'queue' && section !== 'topic') return;
    const list = await this.listDestinations(section);
    const sizes = section === 'queue' ? this.sizes?.queues : undefined;
    for (let i = 0; i < list.length; i += 500) {
      yield list
        .slice(i, i + 500)
        .map((d) => (section === 'queue' ? this.queueNode(d.name, d.attrs, sizes) : this.topicNode(d.name, d.attrs)));
    }
  }

  async listChildren(): Promise<EntityNode[]> {
    return [];
  }

  async getEntity(id: EntityId): Promise<EntityNode | null> {
    const ref = parseId(id);
    if (!this.jolokiaClient) return ref.kind === 'queue' ? this.queueNode(ref.name) : this.topicNode(ref.name);
    const attrs = await this.jolokiaClient.read<DestinationAttributes>(this.mbeanOf(ref), LIST_ATTRIBUTES);
    if (ref.kind === 'topic') return this.topicNode(ref.name, attrs);
    const sizes = new Map(await this.queueSizes());
    // The selected queue's dead letters, fresh.
    const dlq = `${INDIVIDUAL_DLQ_PREFIX}${ref.name}`;
    if (sizes.has(dlq)) {
      const d = await this.jolokiaClient.read<DestinationAttributes>(this.mbeanOf({ kind: 'queue', name: dlq }), ['QueueSize']).catch(() => null);
      if (d?.QueueSize !== undefined) sizes.set(dlq, d.QueueSize);
    }
    return this.queueNode(ref.name, attrs, sizes);
  }

  resolveEntity(kind: EntityKind, name: string): EntityId {
    if (kind === 'queue') return queueId(name);
    if (kind === 'topic') return topicId(name);
    throw new Error(`ActiveMQ Classic has no ${kind}s.`);
  }

  async getEntityProperties(id: EntityId): Promise<EntityProperty[]> {
    const ref = parseId(id);
    const props: EntityProperty[] = [
      { label: 'Name', value: ref.name, category: 'General' },
      { label: 'Type', value: ref.kind === 'queue' ? 'Queue' : 'Topic', category: 'General' },
      { label: 'AMQP address', value: `${ref.kind}://${ref.name}`, category: 'General' },
    ];
    if (!this.jolokiaClient) return props;
    const runtime = [
      'QueueSize',
      'EnqueueCount',
      'DequeueCount',
      'DispatchCount',
      'InFlightCount',
      'ExpiredCount',
      'ConsumerCount',
      'ProducerCount',
      'MemoryPercentUsage',
      'AverageEnqueueTime',
      'MaxEnqueueTime',
    ];
    const settings = ['DLQ', 'Paused', 'UseCache', 'PrioritizedMessages', 'MaxPageSize', 'MemoryLimit'];
    const attrs = await this.jolokiaClient.read<Record<string, unknown>>(this.mbeanOf(ref), [...runtime, ...settings]);
    for (const k of runtime) if (k in attrs) props.push({ label: k, value: propertyText(attrs[k]), category: 'Runtime' });
    for (const k of settings) if (k in attrs) props.push({ label: k, value: propertyText(attrs[k]), category: 'Settings' });
    if (ref.kind === 'queue' && !isDeadLetterQueue(ref.name)) {
      const sizes = await this.queueSizes();
      const individual = `${INDIVIDUAL_DLQ_PREFIX}${ref.name}`;
      props.push({ label: 'Dead-letter queue', value: sizes.has(individual) ? individual : SHARED_DLQ, category: 'General' });
    }
    return props;
  }

  // --- Messages ---

  /**
   * Which messages of the shared ActiveMQ.DLQ came from each queue, by JMS
   * id. Jolokia browses at most a page of the queue (400 by default):
   * dead letters beyond it are not attributed.
   */
  private async sharedDeadLetters(): Promise<Map<string, Set<string>>> {
    if (this.attributions && Date.now() - this.attributions.at < ATTRIBUTION_MS) return this.attributions.byQueue;
    const jolokia = this.requireJolokia('Reading dead letters');
    const byQueue = new Map<string, Set<string>>();
    const rows = await jolokia
      .exec<{ JMSMessageID?: string; OriginalDestination?: string | null }[]>(this.mbeanOf({ kind: 'queue', name: SHARED_DLQ }), 'browse()')
      .catch(() => []);
    for (const r of rows) {
      const origin = r.OriginalDestination?.replace(/^queue:\/\//, '');
      if (!r.JMSMessageID || !origin || r.OriginalDestination?.startsWith('topic://')) continue;
      const set = byQueue.get(origin) ?? new Set<string>();
      set.add(r.JMSMessageID);
      byQueue.set(origin, set);
    }
    this.attributions = { at: Date.now(), byQueue };
    return byQueue;
  }

  protected async location(id: EntityId, deadLetter: boolean): Promise<MessageLocation> {
    const ref = parseId(id);
    if (ref.kind !== 'queue') throw new Error('A topic keeps no messages to read: read the queues of its subscribers.');
    if (!deadLetter) return { address: `queue://${ref.name}` };
    if (isDeadLetterQueue(ref.name)) throw new Error(`${ref.name} is a dead-letter queue itself.`);
    this.requireJolokia('Telling which dead letters belong to which queue');
    const sizes = await this.queueSizes();
    const individual = `${INDIVIDUAL_DLQ_PREFIX}${ref.name}`;
    const origin = (): { deadLetterSource: string } => ({ deadLetterSource: ref.name });
    if (sizes.has(individual)) return { address: `queue://${individual}`, extra: origin };
    if (!sizes.has(SHARED_DLQ)) return { address: `queue://${SHARED_DLQ}`, empty: true };
    const ids = (await this.sharedDeadLetters()).get(ref.name) ?? new Set<string>();
    return { address: `queue://${SHARED_DLQ}`, onlyIds: ids, extra: origin };
  }

  protected sendTarget(id: EntityId): SendTarget {
    const ref = parseId(id);
    return { address: `${ref.kind}://${ref.name}` };
  }

  protected async jolokiaPurge(id: EntityId): Promise<number> {
    const ref = parseId(id);
    if (ref.kind !== 'queue') throw new Error('A topic keeps no messages to purge.');
    const jolokia = this.requireJolokia('Purging');
    const mbean = this.mbeanOf(ref);
    const before = await jolokia.read<DestinationAttributes>(mbean, ['QueueSize']).then(
      (v) => v.QueueSize ?? 0,
      () => 0,
    );
    await jolokia.exec(mbean, 'purge()');
    this.attributions = null;
    return before;
  }

  // --- Administration ---

  async getEntityConfig(id: EntityId): Promise<EntityConfig> {
    const ref = parseId(id);
    const config: ActiveMqDestinationConfig = { broker: 'activemq', kind: ref.kind, name: ref.name };
    return config;
  }

  async createEntity(config: EntityConfig): Promise<EntityNode> {
    if (!('broker' in config) || config.broker !== 'activemq') throw new Error('These are not ActiveMQ Classic settings.');
    const jolokia = this.requireJolokia('Creating a destination');
    const name = config.name.trim();
    if (!name) throw new Error('A name is required.');
    await jolokia.exec(this.brokerMbean, config.kind === 'queue' ? 'addQueue(java.lang.String)' : 'addTopic(java.lang.String)', [name]);
    this.sizes = null;
    return config.kind === 'queue' ? this.queueNode(name, { QueueSize: 0 }) : this.topicNode(name);
  }

  async deleteEntity(id: EntityId): Promise<void> {
    const ref = parseId(id);
    const jolokia = this.requireJolokia('Deleting a destination');
    await jolokia.exec(this.brokerMbean, ref.kind === 'queue' ? 'removeQueue(java.lang.String)' : 'removeTopic(java.lang.String)', [ref.name]);
    this.mbeans.delete(`${ref.kind}:${ref.name}`);
    this.sizes = null;
    this.attributions = null;
  }
}
