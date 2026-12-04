// Apache Artemis: addresses route messages to their queues (anycast: one
// queue gets each message; multicast: every queue gets a copy). Queues are
// read and taken by their fully qualified name "address::queue"; Jolokia
// lists and administers them.
//
// Dead letters go to the address's dead-letter address (DLQ by default),
// marked with the queue they came from (_AMQ_ORIG_QUEUE), which a selector
// picks out.
import rhea, { type Message } from 'rhea';
import type {
  ArtemisAddressConfig,
  ArtemisQueueConfig,
  ArtemisRoutingType,
  BrokerCapabilities,
  EntityCapabilities,
  EntityConfig,
  EntityId,
  EntityKind,
  EntityNode,
  EntityProperty,
  EntitySection,
  SendMessageRequest,
} from '../../../shared/types';
import { queueNames } from '../../../shared/connections';
import { selectorLiteral } from '../amqp10/messages';
import { ActiveMqBase, propertyText, type MessageLocation, type SendTarget } from './base';
import { type Jolokia, quoteMbeanValue } from './jolokia';

/** Address settings are reused this long. */
const SETTINGS_MS = 30_000;

interface QueueAttributes {
  Name?: string;
  Address?: string;
  RoutingType?: string;
  MessageCount?: number;
  ConsumerCount?: number;
  Temporary?: boolean;
  InternalQueue?: boolean;
  Filter?: string | null;
  Durable?: boolean;
  MaxConsumers?: number;
}

interface AddressAttributes {
  Address?: string;
  RoutingTypes?: string[];
  QueueNames?: string[];
  Internal?: boolean;
  Temporary?: boolean;
}

interface AddressSettings {
  deadLetterAddress?: string;
  expiryAddress?: string;
  autoCreateDeadLetterResources?: boolean;
  deadLetterQueuePrefix?: string;
  deadLetterQueueSuffix?: string;
}

const QUEUE_ATTRIBUTES = ['Name', 'Address', 'RoutingType', 'MessageCount', 'ConsumerCount', 'Temporary', 'InternalQueue', 'Filter', 'Durable', 'MaxConsumers'];
const ADDRESS_ATTRIBUTES = ['Address', 'RoutingTypes', 'QueueNames', 'Internal', 'Temporary'];

type ArtemisRef = { kind: 'queue'; name: string; address: string } | { kind: 'address'; name: string };

function parseId(id: EntityId): ArtemisRef {
  if (id.startsWith('q:')) {
    const fqqn = id.slice(2);
    const sep = fqqn.indexOf('::');
    return sep < 0 ? { kind: 'queue', name: fqqn, address: fqqn } : { kind: 'queue', name: fqqn.slice(sep + 2), address: fqqn.slice(0, sep) };
  }
  if (id.startsWith('a:')) return { kind: 'address', name: id.slice(2) };
  throw new Error(`Not an Artemis entity: ${id}`);
}

const queueId = (address: string, name: string): EntityId => `q:${address}::${name}`;
const addressId = (name: string): EntityId => `a:${name}`;

/** Addresses the broker uses for itself. */
function isSystemAddress(name: string): boolean {
  return name.startsWith('$sys.') || name.startsWith('activemq.management') || name === 'activemq.notifications';
}

function routing(value: string | undefined): ArtemisRoutingType {
  return value?.toLowerCase() === 'multicast' ? 'multicast' : 'anycast';
}

const NO_DEAD_LETTERS: EntityCapabilities = {
  deadLetter: 'none',
  actions: { delete: true, deadLetter: false, resubmit: false, cancelScheduled: false, move: true },
};

export class ArtemisProvider extends ActiveMqBase {
  readonly kind = 'artemis' as const;
  protected readonly product = 'Artemis';
  protected readonly tailBy = 'link' as const;
  private brokerMbean = 'org.apache.activemq.artemis:broker="0.0.0.0"';
  private settings = new Map<string, { at: number; value: AddressSettings }>();
  /** Queues as last listed, by name (for their address and MBean). */
  private queues = new Map<string, { mbean: string; attrs: QueueAttributes }>();

  protected async connectJolokia(jolokia: Jolokia): Promise<void> {
    const found = await jolokia.search('org.apache.activemq.artemis:broker=*');
    // The broker's own MBean has no other key than broker=.
    const broker = found.find((n) => /^org\.apache\.activemq\.artemis:broker=("(?:[^"\\]|\\.)*"|[^,]*)$/.test(n));
    if (!broker) {
      const classic = await jolokia.search('org.apache.activemq:type=Broker,*').catch(() => []);
      throw new Error(
        classic.length > 0
          ? 'This console is an ActiveMQ Classic broker’s: add the connection as ActiveMQ Classic.'
          : `No Artemis broker answers at ${jolokia.url}.`,
      );
    }
    this.brokerMbean = broker;
  }

  protected checkProduct(props: Record<string, unknown>): void {
    const product = typeof props.product === 'string' ? props.product : '';
    if (product === 'ActiveMQ') throw new Error('This is an ActiveMQ Classic broker: add the connection as ActiveMQ Classic.');
  }

  protected sections(): EntitySection[] {
    // By address, as Artemis routes (design D8): an address and its queues,
    // like a topic and its subscriptions.
    return this.jolokiaClient ? [{ kind: 'address', label: 'Addresses' }] : [{ kind: 'queue', label: 'Pinned queues' }];
  }

  protected manage(): BrokerCapabilities['manage'] {
    return this.jolokiaClient
      ? { create: ['queue', 'address'], edit: ['queue', 'address'], delete: ['queue', 'address'] }
      : { create: [], edit: [], delete: [] };
  }

  protected numericJmsId(id: string): string {
    return `ID:${id}`;
  }

  // --- MBeans ---

  private addressMbean(name: string): string {
    return `${this.brokerMbean},component=addresses,address=${quoteMbeanValue(name)}`;
  }

  private queueMbean(ref: { name: string; address: string }, routingType?: string): string {
    const known = this.queues.get(ref.name);
    if (known) return known.mbean;
    const rt = (routingType ?? 'anycast').toLowerCase();
    return `${this.addressMbean(ref.address)},subcomponent=queues,routing-type=${quoteMbeanValue(rt)},queue=${quoteMbeanValue(ref.name)}`;
  }

  private async listQueues(address?: string): Promise<{ mbean: string; attrs: QueueAttributes }[]> {
    const jolokia = this.requireJolokia('Listing');
    const pattern = `${this.brokerMbean},component=addresses,address=${address !== undefined ? quoteMbeanValue(address) : '*'},subcomponent=queues,routing-type=*,queue=*`;
    const found = await jolokia.readAll<QueueAttributes>(pattern, QUEUE_ATTRIBUTES);
    const list = Object.entries(found)
      .map(([mbean, attrs]) => ({ mbean, attrs }))
      .filter(({ attrs }) => attrs.Name && !attrs.Temporary && !attrs.InternalQueue && !isSystemAddress(attrs.Address ?? ''))
      .sort((a, b) => (a.attrs.Name ?? '').localeCompare(b.attrs.Name ?? ''));
    for (const q of list) this.queues.set(q.attrs.Name ?? '', q);
    return list;
  }

  private async addressSettings(address: string): Promise<AddressSettings> {
    const cached = this.settings.get(address);
    if (cached && Date.now() - cached.at < SETTINGS_MS) return cached.value;
    const jolokia = this.requireJolokia('Reading address settings');
    const json = await jolokia.exec<string>(this.brokerMbean, 'getAddressSettingsAsJSON(java.lang.String)', [address]);
    let value: AddressSettings = {};
    try {
      value = JSON.parse(json) as AddressSettings;
    } catch {
      // Unreadable settings: no dead-letter address known.
    }
    this.settings.set(address, { at: Date.now(), value });
    return value;
  }

  /** Every address some queue dead-letters or expires to, by the settings of these addresses. */
  private async specialAddresses(addresses: string[]): Promise<Set<string>> {
    const jolokia = this.requireJolokia('Reading address settings');
    const missing = [...new Set(addresses)].filter((a) => {
      const c = this.settings.get(a);
      return !c || Date.now() - c.at >= SETTINGS_MS;
    });
    const answers = await jolokia.bulk<string>(
      missing.map((a) => ({ type: 'exec', mbean: this.brokerMbean, operation: 'getAddressSettingsAsJSON(java.lang.String)', arguments: [a] })),
    );
    answers.forEach((r, i) => {
      if (!('value' in r)) return;
      try {
        this.settings.set(missing[i], { at: Date.now(), value: JSON.parse(r.value) as AddressSettings });
      } catch {
        // Ignored: treated as having no dead-letter address.
      }
    });
    const out = new Set<string>();
    for (const a of addresses) {
      const s = this.settings.get(a)?.value;
      if (s?.deadLetterAddress) out.add(s.deadLetterAddress);
      if (s?.expiryAddress) out.add(s.expiryAddress);
    }
    return out;
  }

  // --- Entities ---

  private queueNode(attrs: QueueAttributes, special?: Set<string>): EntityNode {
    const name = attrs.Name ?? '';
    const address = attrs.Address ?? name;
    const rt = routing(attrs.RoutingType);
    let capabilities: EntityCapabilities | undefined;
    if (!this.jolokiaClient) capabilities = undefined;
    else if (special?.has(address)) capabilities = NO_DEAD_LETTERS;
    else if (special && !this.settings.get(address)?.value.deadLetterAddress) capabilities = NO_DEAD_LETTERS;
    return {
      id: queueId(address, name),
      kind: 'queue',
      name,
      browsable: true,
      sendable: true,
      // The usual case (an anycast queue on its own address) goes without saying.
      detail: address !== name ? `${rt} · ${address}` : rt === 'multicast' ? rt : undefined,
      counts: attrs.MessageCount !== undefined ? { active: attrs.MessageCount } : undefined,
      capabilities,
      role: special?.has(address) ? this.roleOf(address) : undefined,
    };
  }

  /** Whether an address is where some address dead-letters, or expires, to (by the settings read). */
  private roleOf(address: string): EntityNode['role'] {
    let expiry = false;
    for (const { value } of this.settings.values()) {
      if (value.deadLetterAddress === address) return 'dead-letter';
      if (value.expiryAddress === address) expiry = true;
    }
    return expiry ? 'expiry' : undefined;
  }

  private addressNode(attrs: AddressAttributes): EntityNode {
    const name = attrs.Address ?? '';
    return {
      id: addressId(name),
      kind: 'address',
      name,
      browsable: false,
      sendable: true,
      childKind: 'queue',
      detail: (attrs.RoutingTypes ?? []).map((t) => t.toLowerCase()).join(', ') || undefined,
    };
  }

  /** A queue named for an AMQP-only connection ("orders", or "events::audit"). */
  private namedQueue(entry: string): EntityNode {
    const ref = parseId(`q:${entry}`) as { name: string; address: string };
    return {
      id: queueId(ref.address, ref.name),
      kind: 'queue',
      name: ref.name,
      browsable: true,
      sendable: true,
      detail: ref.address === ref.name ? undefined : ref.address,
    };
  }

  async *streamEntities(section: EntityKind): AsyncGenerator<EntityNode[]> {
    if (!this.jolokiaClient) {
      if (section === 'queue') yield queueNames(this.secret?.queues).map((n) => this.namedQueue(n));
      return;
    }
    if (section === 'queue') {
      const list = await this.listQueues();
      const special = await this.specialAddresses(list.map((q) => q.attrs.Address ?? ''));
      for (let i = 0; i < list.length; i += 500) yield list.slice(i, i + 500).map((q) => this.queueNode(q.attrs, special));
    } else if (section === 'address') {
      const found = await this.jolokiaClient.readAll<AddressAttributes>(`${this.brokerMbean},component=addresses,address=*`, ADDRESS_ATTRIBUTES);
      const list = Object.values(found)
        .filter((a) => a.Address && !a.Internal && !a.Temporary && !isSystemAddress(a.Address))
        .sort((a, b) => (a.Address ?? '').localeCompare(b.Address ?? ''));
      // An anycast address holding one queue of its own name is that queue:
      // one row (the usual "queue"), not an address to open.
      const queues = await this.listQueues();
      const special = await this.specialAddresses(queues.map((q) => q.attrs.Address ?? ''));
      const byAddress = new Map<string, QueueAttributes[]>();
      for (const q of queues) {
        const a = q.attrs.Address ?? '';
        byAddress.set(a, [...(byAddress.get(a) ?? []), q.attrs]);
      }
      const nodes = list.map((a) => {
        const own = byAddress.get(a.Address ?? '') ?? [];
        const single = own.length === 1 && own[0].Name === a.Address && routing(own[0].RoutingType) === 'anycast';
        if (single) return this.queueNode(own[0], special);
        const node = this.addressNode(a);
        if (special.has(a.Address ?? '')) node.role = this.roleOf(a.Address ?? '');
        return node;
      });
      for (let i = 0; i < nodes.length; i += 500) yield nodes.slice(i, i + 500);
    }
  }

  /** The queues of an address. */
  async listChildren(parent: EntityId): Promise<EntityNode[]> {
    const ref = parseId(parent);
    if (ref.kind !== 'address') return [];
    const list = await this.listQueues(ref.name);
    const special = await this.specialAddresses([ref.name]);
    const parentRef = { id: parent, kind: 'address' as const, name: ref.name };
    return list.map((q) => ({ ...this.queueNode(q.attrs, special), parent: parentRef }));
  }

  async getEntity(id: EntityId): Promise<EntityNode | null> {
    const ref = parseId(id);
    if (!this.jolokiaClient) return ref.kind === 'queue' ? this.namedQueue(`${ref.address}::${ref.name}`) : null;
    if (ref.kind === 'address') {
      return this.addressNode(await this.jolokiaClient.read<AddressAttributes>(this.addressMbean(ref.name), ADDRESS_ATTRIBUTES));
    }
    const list = await this.listQueues(ref.address);
    const q = list.find((x) => x.attrs.Name === ref.name);
    if (!q) return null;
    const special = await this.specialAddresses([ref.address]);
    const node = this.queueNode(q.attrs, special);
    if (!node.capabilities && node.counts) {
      const deadLetter = await this.countDeadLetters(ref).catch(() => undefined);
      if (deadLetter !== undefined) node.counts = { ...node.counts, deadLetter };
    }
    return node;
  }

  resolveEntity(kind: EntityKind, name: string): EntityId {
    if (kind === 'address') return addressId(name);
    if (kind !== 'queue') throw new Error(`Artemis has no ${kind}s.`);
    if (name.includes('::')) return `q:${name}`;
    return queueId(this.queues.get(name)?.attrs.Address ?? name, name);
  }

  async getEntityProperties(id: EntityId): Promise<EntityProperty[]> {
    const ref = parseId(id);
    if (ref.kind === 'address') {
      const props: EntityProperty[] = [{ label: 'Name', value: ref.name, category: 'General' }];
      if (!this.jolokiaClient) return props;
      const a = await this.jolokiaClient.read<Record<string, unknown>>(this.addressMbean(ref.name), [
        'RoutingTypes',
        'QueueNames',
        'MessageCount',
        'NumberOfMessages',
        'AddressSize',
        'Paused',
      ]);
      for (const [k, v] of Object.entries(a)) props.push({ label: k, value: propertyText(v), category: k === 'RoutingTypes' || k === 'QueueNames' ? 'General' : 'Runtime' });
      const s = await this.addressSettings(ref.name);
      props.push({ label: 'Dead-letter address', value: propertyText(s.deadLetterAddress), category: 'Settings' });
      props.push({ label: 'Expiry address', value: propertyText(s.expiryAddress), category: 'Settings' });
      return props;
    }
    const props: EntityProperty[] = [
      { label: 'Name', value: ref.name, category: 'General' },
      { label: 'Address', value: ref.address, category: 'General' },
      { label: 'AMQP address', value: `${ref.address}::${ref.name}`, category: 'General' },
    ];
    if (!this.jolokiaClient) return props;
    const general = ['RoutingType', 'Durable', 'Filter', 'MaxConsumers', 'Exclusive', 'LastValue', 'PurgeOnNoConsumers', 'Paused'];
    const runtime = ['MessageCount', 'DeliveringCount', 'ScheduledCount', 'MessagesAdded', 'MessagesAcknowledged', 'MessagesExpired', 'MessagesKilled', 'ConsumerCount'];
    const q = await this.jolokiaClient.read<Record<string, unknown>>(this.queueMbean(ref), [...general, ...runtime]);
    for (const k of general) if (k in q) props.push({ label: k, value: propertyText(q[k]), category: 'General' });
    for (const k of runtime) if (k in q) props.push({ label: k, value: propertyText(q[k]), category: 'Runtime' });
    const s = await this.addressSettings(ref.address);
    props.push({ label: 'Dead-letter address', value: propertyText(s.deadLetterAddress), category: 'Settings' });
    props.push({ label: 'Expiry address', value: propertyText(s.expiryAddress), category: 'Settings' });
    return props;
  }

  // --- Messages ---

  /** The queue holding a queue's dead letters, if there is one yet. */
  private async deadLetterQueue(ref: { name: string; address: string }): Promise<{ address: string; name: string } | null> {
    const s = await this.addressSettings(ref.address);
    const dla = s.deadLetterAddress;
    if (!dla) throw new Error(`Address "${ref.address}" has no dead-letter address: messages its queues can’t deliver are dropped.`);
    if (dla === ref.address) throw new Error(`${ref.name} is on the dead-letter address itself.`);
    const onDla = await this.listQueues(dla);
    if (s.autoCreateDeadLetterResources) {
      const own = `${s.deadLetterQueuePrefix ?? 'DLQ.'}${ref.name}${s.deadLetterQueueSuffix ?? ''}`;
      if (onDla.some((q) => q.attrs.Name === own)) return { address: dla, name: own };
    }
    const first = onDla.find((q) => q.attrs.Name === dla) ?? onDla[0];
    return first?.attrs.Name ? { address: dla, name: first.attrs.Name } : null;
  }

  private originSelector(queue: string): string {
    return `_AMQ_ORIG_QUEUE = ${selectorLiteral(queue)}`;
  }

  private async countDeadLetters(ref: { name: string; address: string }): Promise<number | undefined> {
    const dlq = await this.deadLetterQueue(ref);
    if (!dlq || !this.jolokiaClient) return dlq ? undefined : 0;
    return this.jolokiaClient.exec<number>(this.queueMbean(dlq), 'countMessages(java.lang.String)', [this.originSelector(ref.name)]);
  }

  protected async location(id: EntityId, deadLetter: boolean): Promise<MessageLocation> {
    const ref = parseId(id);
    if (ref.kind !== 'queue') throw new Error('An address keeps no messages itself: read one of its queues.');
    if (!deadLetter) return { address: `${ref.address}::${ref.name}` };
    this.requireJolokia('Finding the dead-letter queue');
    const dlq = await this.deadLetterQueue(ref);
    if (!dlq) return { address: '', empty: true };
    return {
      address: `${dlq.address}::${dlq.name}`,
      selector: this.originSelector(ref.name),
      extra: (m: Message) => {
        const annotations = (m.message_annotations as Record<string, unknown> | undefined) ?? {};
        const origin = annotations['x-opt-ORIG-QUEUE'];
        return { deadLetterSource: typeof origin === 'string' ? origin : ref.name };
      },
    };
  }

  protected sendTarget(id: EntityId, routingType?: SendMessageRequest['routingType']): SendTarget {
    const ref = parseId(id);
    if (ref.kind === 'queue') return { address: `${ref.address}::${ref.name}` };
    // An address with both routing types: the target's capability picks one ("queue" is anycast).
    if (routingType) return { address: ref.name, capabilities: [routingType === 'anycast' ? 'queue' : 'topic'] };
    return { address: ref.name };
  }

  /**
   * Scheduled delivery: the x-opt-delivery-time annotation, a long (Artemis
   * ignores an AMQP timestamp there). Taken back through Jolokia, which
   * reaches the scheduled messages AMQP can't see.
   */
  protected scheduling(): { annotation: (at: Date) => Record<string, unknown>; cancel: boolean } {
    return { annotation: (at) => ({ 'x-opt-delivery-time': rhea.types.wrap_long(at.getTime()) }), cancel: !!this.jolokiaClient };
  }

  /** Removes them from the queue, or from each queue of the address, they were sent to. */
  protected async cancelScheduledMessages(id: EntityId, jmsIds: string[]): Promise<number> {
    const jolokia = this.requireJolokia('Taking back a scheduled message');
    const ref = parseId(id);
    const mbeans = ref.kind === 'queue' ? [this.queueMbean(ref)] : (await this.listQueues(ref.name)).map((q) => q.mbean);
    // Artemis files a JMS id as the message's user id (AMQUserID).
    const filter = jmsIds.length === 1 ? `AMQUserID = ${selectorLiteral(jmsIds[0])}` : `AMQUserID IN (${jmsIds.map(selectorLiteral).join(', ')})`;
    let removed = 0;
    for (const mbean of mbeans) removed += await jolokia.exec<number>(mbean, 'removeMessages(java.lang.String)', [filter]);
    return removed;
  }

  protected async jolokiaPurge(id: EntityId): Promise<number> {
    const ref = parseId(id);
    if (ref.kind !== 'queue') throw new Error('An address keeps no messages itself: purge one of its queues.');
    const jolokia = this.requireJolokia('Purging');
    return jolokia.exec<number>(this.queueMbean(ref), 'removeAllMessages()');
  }

  // --- Administration ---

  async getEntityConfig(id: EntityId): Promise<EntityConfig> {
    const ref = parseId(id);
    if (ref.kind === 'address') {
      const jolokia = this.requireJolokia('Reading an address');
      const a = await jolokia.read<AddressAttributes>(this.addressMbean(ref.name), ADDRESS_ATTRIBUTES);
      const config: ArtemisAddressConfig = {
        broker: 'artemis',
        kind: 'address',
        name: ref.name,
        routingTypes: (a.RoutingTypes ?? []).map(routing),
      };
      return config;
    }
    const q = (await this.listQueues(ref.address)).find((x) => x.attrs.Name === ref.name)?.attrs;
    const config: ArtemisQueueConfig = {
      broker: 'artemis',
      kind: 'queue',
      name: ref.name,
      address: ref.address,
      routingType: routing(q?.RoutingType),
      durable: q?.Durable !== false,
      filter: q?.Filter || undefined,
      maxConsumers: q?.MaxConsumers,
    };
    return config;
  }

  async createEntity(config: EntityConfig): Promise<EntityNode> {
    if (!('broker' in config) || config.broker !== 'artemis') throw new Error('These are not Artemis settings.');
    const jolokia = this.requireJolokia('Creating');
    const name = config.name.trim();
    if (!name) throw new Error('A name is required.');
    if (config.kind === 'address') {
      const types = config.routingTypes.length > 0 ? config.routingTypes : ['anycast'];
      await jolokia.exec(this.brokerMbean, 'createAddress(java.lang.String,java.lang.String)', [name, types.map((t) => t.toUpperCase()).join(',')]);
      return this.addressNode({ Address: name, RoutingTypes: types.map((t) => t.toUpperCase()) });
    }
    const address = config.address.trim() || name;
    const queue: Record<string, unknown> = {
      name,
      address,
      'routing-type': config.routingType.toUpperCase(),
      durable: config.durable,
      'auto-create-address': true,
    };
    if (config.filter?.trim()) queue['filter-string'] = config.filter.trim();
    if (config.maxConsumers !== undefined) queue['max-consumers'] = config.maxConsumers;
    await jolokia.exec(this.brokerMbean, 'createQueue(java.lang.String,boolean)', [JSON.stringify(queue), false]);
    return (
      (await this.getEntity(queueId(address, name)).catch(() => null)) ??
      this.queueNode({ Name: name, Address: address, RoutingType: config.routingType, MessageCount: 0 })
    );
  }

  /**
   * What Artemis changes on what exists: a queue's filter and its most
   * consumers, an address's routing types. The rest (address, routing type,
   * durability) is fixed when it is created.
   */
  async updateEntity(config: EntityConfig): Promise<void> {
    if (!('broker' in config) || config.broker !== 'artemis') throw new Error('These are not Artemis settings.');
    const jolokia = this.requireJolokia('Changing settings');
    if (config.kind === 'address') {
      if (config.routingTypes.length === 0) throw new Error('An address routes in one way at least: anycast or multicast.');
      await jolokia.exec(this.brokerMbean, 'updateAddress(java.lang.String,java.lang.String)', [
        config.name,
        config.routingTypes.map((t) => t.toUpperCase()).join(','),
      ]);
      return;
    }
    // Absent keys stay as they are; an empty filter removes it, -1 lets any number of consumers in.
    const queue: Record<string, unknown> = {
      name: config.name,
      address: config.address,
      'routing-type': config.routingType.toUpperCase(),
      'filter-string': config.filter?.trim() ?? '',
      'max-consumers': config.maxConsumers ?? -1,
    };
    await jolokia.exec(this.brokerMbean, 'updateQueue(java.lang.String)', [JSON.stringify(queue)]);
    this.queues.delete(config.name);
  }

  async deleteEntity(id: EntityId): Promise<void> {
    const ref = parseId(id);
    const jolokia = this.requireJolokia('Deleting');
    if (ref.kind === 'address') {
      // Forced: its queues and their messages go with it.
      await jolokia.exec(this.brokerMbean, 'deleteAddress(java.lang.String,boolean)', [ref.name, true]);
    } else {
      await jolokia.exec(this.brokerMbean, 'destroyQueue(java.lang.String,boolean)', [ref.name, true]);
      this.queues.delete(ref.name);
    }
    this.settings.clear();
  }
}
