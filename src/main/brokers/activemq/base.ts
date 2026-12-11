// What ActiveMQ Classic and Artemis share: AMQP 1.0 reads (browse, with a
// kept-open link as cursor), sends, and actions on chosen messages through
// JMS selectors (by message id), and Jolokia for listing and administration.
// The subclasses say where an entity's messages and dead letters are.
import type { Message } from 'rhea';
import type {
  ActiveMqSecret,
  BindingInfo,
  BrokerCapabilities,
  BrokerAbout,
  BrokerInfo,
  DateRange,
  EntityConfig,
  EntityId,
  EntityKind,
  EntityNode,
  EntityProperty,
  EntitySection,
  ImportReport,
  MessageActionRequest,
  MessageActionResult,
  MessageDto,
  MessagePage,
  MessageStreamOptions,
  NamespaceExport,
  PeekOptions,
  PurgeResult,
  RuleInfo,
  SendMessageRequest,
  SendMessagesResult,
} from '../../../shared/types';
import { dateRangeBounds, hasDateRange } from '../../../shared/dateRange';
import { AmqpClient } from '../amqp10/client';
import { Browsers } from '../amqp10/browse';
import { consume } from '../amqp10/consume';
import { checkEdits } from '../../../shared/messageEdits';
import {
  andSelectors,
  copyOf,
  type CopyOptions,
  idSelector,
  jmsIdOfKey,
  outgoingMessage,
  timeSelector,
  toMessageDto,
} from '../amqp10/messages';
import type { MessageSource } from '../engine/messageStream';
import { errorMessage } from '../engine/util';
import { queueNames } from '../../../shared/connections';
import type { BrokerProvider, ConnectionSecret, OperationContext } from '../provider';
import { Jolokia } from './jolokia';

/** Ids per selector in one go (a selector is a single string the broker parses). */
const IDS_PER_SELECTOR = 100;

/**
 * Live tail by time (ActiveMQ Classic): each poll browses again from this
 * long before the last one began, for clocks that differ a little (the
 * broker stamps messages, the senders often do).
 */
const TAIL_SLACK_MS = 15_000;
/** Messages read per page, and at most per poll, by a tail by time. */
const TAIL_PAGE = 250;
const TAIL_MAX_READ = 2_000;
/** Keys of messages shown that a tail by time remembers, the oldest forgotten first. */
const TAIL_KEYS_KEPT = 20_000;

/** A set that forgets its oldest keys past `max`. */
class KeySet {
  private keys = new Set<string>();

  constructor(private readonly max: number) {}

  has(key: string): boolean {
    return this.keys.has(key);
  }

  add(key: string): void {
    this.keys.add(key);
    if (this.keys.size > this.max) {
      const oldest = this.keys.values().next();
      if (!oldest.done) this.keys.delete(oldest.value);
    }
  }
}

/** Where an entity's messages (or its dead letters) are read and taken from. */
export interface MessageLocation {
  /** AMQP address of the queue. */
  address: string;
  /** Narrows it to this entity's messages (Artemis: a dead-letter queue shared by several queues). */
  selector?: string;
  /** Narrows it to these JMS ids (ActiveMQ Classic: the shared dead-letter queue, as Jolokia attributes it). */
  onlyIds?: Set<string>;
  /** Fields the broker gives outside the message (where a dead letter came from). */
  extra?: (m: Message) => Partial<MessageDto>;
  /** There is nothing to read (no dead-letter queue yet): reading it over AMQP would create it. */
  empty?: boolean;
}

/** Where messages sent to an entity go. */
export interface SendTarget {
  address: string;
  /** Target capabilities ("queue", "topic"): how Artemis routes to an address it creates. */
  capabilities?: string[];
}

export abstract class ActiveMqBase implements BrokerProvider {
  abstract readonly kind: 'activemq' | 'artemis';
  /** The broker's name in messages. */
  protected abstract readonly product: string;
  /**
   * How a live tail sees new messages: on the browse link that reached the
   * end (Artemis delivers them there), or by browsing again what arrived
   * since (ActiveMQ Classic ends a browse once it reaches the end).
   */
  protected abstract readonly tailBy: 'link' | 'time';
  protected secret: ActiveMqSecret | null = null;
  protected amqpClient: AmqpClient | null = null;
  protected jolokiaClient: Jolokia | null = null;
  private browsersCache: Browsers | null = null;

  /** Checks Jolokia answers and finds the broker's MBeans. */
  protected abstract connectJolokia(jolokia: Jolokia): Promise<void>;
  /** Refuses the other ActiveMQ ("product" of the AMQP open frame). */
  protected abstract checkProduct(serverProperties: Record<string, unknown>): void;
  protected abstract sections(): EntitySection[];
  protected abstract manage(): BrokerCapabilities['manage'];
  /** The JMS id of a message id that isn't text (ActiveMQ and Artemis write numbers differently). */
  protected abstract numericJmsId(id: string): string;
  protected abstract location(id: EntityId, deadLetter: boolean): Promise<MessageLocation>;
  protected abstract sendTarget(id: EntityId, routingType?: SendMessageRequest['routingType']): SendTarget;
  /** Empties a queue through Jolokia; the number of messages removed. */
  protected abstract jolokiaPurge(id: EntityId): Promise<number>;

  abstract streamEntities(section: EntityKind): AsyncGenerator<EntityNode[]>;
  abstract listChildren(parent: EntityId): Promise<EntityNode[]>;
  abstract getEntity(id: EntityId): Promise<EntityNode | null>;
  abstract resolveEntity(kind: EntityKind, name: string): EntityId;
  abstract getEntityProperties(id: EntityId): Promise<EntityProperty[]>;
  abstract getEntityConfig(id: EntityId): Promise<EntityConfig>;
  abstract createEntity(config: EntityConfig): Promise<EntityNode>;
  abstract deleteEntity(id: EntityId): Promise<void>;

  async connect(secret: ConnectionSecret): Promise<void> {
    if (secret.broker !== this.kind) throw new Error(`Not an ${this.product} connection.`);
    this.secret = secret;
    this.amqpClient = new AmqpClient({ url: secret.amqpUrl, username: secret.username, password: secret.password }, this.product);
    if (secret.jolokiaUrl) {
      const user = secret.jolokiaUsername || secret.username;
      const pass = secret.jolokiaUsername ? (secret.jolokiaPassword ?? '') : secret.password;
      this.jolokiaClient = new Jolokia(secret.jolokiaUrl, user, pass, this.product);
    }
    // Both checked now: a wrong URL or password fails the connection, not a later click.
    // AMQP says more about a wrong password (Jolokia often answers 403 to it), so its error comes first.
    const [amqp, jolokia] = await Promise.allSettled([
      this.amqpClient.connection(),
      this.jolokiaClient ? this.connectJolokia(this.jolokiaClient) : undefined,
    ]);
    if (amqp.status === 'rejected') throw amqp.reason;
    if (jolokia.status === 'rejected') throw jolokia.reason;
    this.checkProduct(this.amqpClient.serverProperties);
    this.browsersCache = new Browsers(this.amqpClient, (m) => this.jmsIdOf(m));
  }

  protected get amqp(): AmqpClient {
    if (!this.amqpClient) throw new Error(`Not connected to ${this.product}.`);
    return this.amqpClient;
  }

  private get browsers(): Browsers {
    if (!this.browsersCache) throw new Error(`Not connected to ${this.product}.`);
    return this.browsersCache;
  }

  /** Jolokia, or an error saying what needs it. */
  protected requireJolokia(what: string): Jolokia {
    if (!this.jolokiaClient) {
      throw new Error(`${what} needs the ${this.product} console (Jolokia): add its URL to this connection.`);
    }
    return this.jolokiaClient;
  }

  displayName(): string | null {
    if (!this.secret) return null;
    try {
      return new URL(this.secret.amqpUrl).hostname;
    } catch {
      return this.secret.amqpUrl;
    }
  }

  info(): BrokerInfo {
    const jolokia = !!this.jolokiaClient;
    const scheduling = this.scheduling();
    return {
      broker: this.kind,
      sections: this.sections(),
      capabilities: {
        browse: 'peek',
        paging: true,
        liveTail: true,
        positions: false,
        enqueuedTime: 'sender',
        // Without Jolokia, which dead letters belong to which queue can't be told.
        deadLetter: jolokia ? 'subqueue' : 'none',
        scheduledMessages: false,
        sessions: false,
        deliveryCount: false,
        actions: { delete: true, deadLetter: true, resubmit: jolokia, cancelScheduled: scheduling.cancel, move: true },
        // Resubmitted and moved copies can be changed (copyOf).
        resubmitEdits: true,
        schedule: !!scheduling.annotation,
        purge: { full: true, byDate: true },
        manage: this.manage(),
        routing: null,
        configExport: false,
        sendFields: ['messageId', 'subject', 'contentType', 'correlationId', 'replyTo', 'timeToLive'],
        typedProperties: true,
        pinQueues: !jolokia,
      },
      about: this.secret ? this.about(this.secret) : undefined,
    };
  }

  /** Without the console, the queues are the ones named: pins one, or unpins one (design D10). */
  async changePinnedQueues(change: { add?: string; remove?: EntityId }): Promise<{ nodes: EntityNode[]; entries: string[] }> {
    if (this.jolokiaClient || !this.secret) throw new Error('With the console, Ridestack lists the queues itself.');
    let entries = queueNames(this.secret.queues);
    if (change.add !== undefined) {
      const name = change.add.trim();
      if (!name) throw new Error('Give the queue’s name.');
      if (!entries.includes(name)) entries = [...entries, name];
    }
    if (change.remove !== undefined) {
      // The listing follows the names' order: the node to remove gives its name.
      const nodes: EntityNode[] = [];
      for await (const batch of this.streamEntities('queue')) nodes.push(...batch);
      const index = nodes.findIndex((n) => n.id === change.remove);
      if (index >= 0) entries = entries.filter((_, i) => i !== index);
      if (entries.length === 0) throw new Error('Keep one queue at least: without the console, the pinned queues are all Ridestack shows.');
    }
    this.secret = { ...this.secret, queues: entries.join('\n') };
    const nodes: EntityNode[] = [];
    for await (const batch of this.streamEntities('queue')) nodes.push(...batch);
    return { nodes, entries };
  }

  /** Version (as the broker gave it when the AMQP connection opened), user and endpoints. */
  private about(secret: ActiveMqSecret): BrokerAbout {
    const version = this.amqpClient?.serverProperties.version;
    const endpoints = [{ label: 'Messages', value: secret.amqpUrl }];
    if (secret.jolokiaUrl) endpoints.push({ label: 'Console', value: secret.jolokiaUrl });
    // The web console the Jolokia URL belongs to: /admin (Classic) or /console (Artemis).
    const console = secret.jolokiaUrl
      ? {
          label: 'Open the console',
          url: secret.jolokiaUrl.replace(/\/api\/jolokia\/?$/, '/admin').replace(/\/console\/jolokia\/?$/, '/console'),
        }
      : undefined;
    return {
      version: typeof version === 'string' && version ? version : undefined,
      user: secret.username || undefined,
      endpoints,
      console,
    };
  }

  async dispose(): Promise<void> {
    this.browsersCache?.closeAll();
    this.browsersCache = null;
    const client = this.amqpClient;
    this.amqpClient = null;
    this.jolokiaClient = null;
    await client?.dispose();
  }

  /** The JMS id selectors match a message by, when it has one. */
  protected jmsIdOf(m: Message): string | undefined {
    const id: unknown = m.message_id;
    if (typeof id === 'string') return id.startsWith('ID:') ? id : `ID:${id}`;
    if (typeof id === 'number' || typeof id === 'bigint') return this.numericJmsId(String(id));
    // UUID and binary ids: no selector known to match them on both brokers.
    return undefined;
  }

  // --- Reading ---

  private async readPage(
    id: EntityId,
    deadLetter: boolean,
    cursor: string | undefined,
    count: number,
    metadataOnly: boolean,
    opts: { keepAtEnd?: boolean; selector?: string } = {},
  ): Promise<MessagePage> {
    const loc = await this.location(id, deadLetter);
    if (loc.empty || (loc.onlyIds && loc.onlyIds.size === 0)) return { items: [] };
    const selector = andSelectors(loc.selector, opts.selector);
    const items: MessageDto[] = [];
    let next = cursor;
    for (;;) {
      const page = await this.browsers.page(loc.address, selector, next, count - items.length, opts.keepAtEnd);
      // No sequence number: a browse position isn't one (it shifts as messages go).
      for (const { received, key } of page.items) {
        const m = received.message;
        if (loc.onlyIds) {
          const jmsId = this.jmsIdOf(m);
          if (!jmsId || !loc.onlyIds.has(jmsId)) continue;
        }
        items.push(toMessageDto(m, key, { metadataOnly, extra: loc.extra?.(m) }));
      }
      next = page.next;
      // Filtered here: read on until the page is full or the queue ends (an
      // empty page, where the link is kept at the end).
      if (!next || !loc.onlyIds || items.length >= count || page.items.length === 0) break;
    }
    return { items, next };
  }

  peekMessages(target: EntityId, count: number, opts: PeekOptions = {}): Promise<MessagePage> {
    return this.readPage(target, !!opts.deadLetter, opts.from, count, false);
  }

  messageSource(id: EntityId, opts: MessageStreamOptions): MessageSource {
    const deadLetter = !!opts.deadLetter;
    const metadataOnly = !!opts.metadataOnly;
    const counts = (): Promise<EntityNode | null> => this.getEntity(id);
    if (!opts.follow) return { read: (from, max) => this.readPage(id, deadLetter, from, max, metadataOnly), counts };
    // Artemis goes on delivering to a browse link that reached the end: the
    // tail reads on from the same link.
    if (this.tailBy === 'link') {
      return { read: (from, max) => this.readPage(id, deadLetter, from, max, metadataOnly, { keepAtEnd: true }), counts };
    }
    // ActiveMQ Classic doesn't: once the backlog is read, each poll browses
    // again what the broker stamped since the last one (JMSTimestamp, the
    // broker's time when the sender gave none), minus what was shown.
    const seen = new KeySet(TAIL_KEYS_KEPT);
    let since = Date.now() - TAIL_SLACK_MS;
    let caughtUp = false;
    return {
      read: async (from, max) => {
        if (!caughtUp) {
          const page = await this.readPage(id, deadLetter, from, max, metadataOnly);
          for (const m of page.items) seen.add(m.key);
          if (page.next === undefined) caughtUp = true;
          return page;
        }
        const started = Date.now();
        const fresh: MessageDto[] = [];
        let next: string | undefined;
        let read = 0;
        do {
          const page = await this.readPage(id, deadLetter, next, TAIL_PAGE, metadataOnly, { selector: `JMSTimestamp >= ${Math.floor(since)}` });
          read += page.items.length;
          for (const m of page.items) {
            if (seen.has(m.key)) continue;
            seen.add(m.key);
            fresh.push(m);
          }
          next = page.next;
        } while (next !== undefined && read < TAIL_MAX_READ);
        since = started - TAIL_SLACK_MS;
        // No cursor: the engine keeps the catch-up's, and polls again.
        return { items: fresh };
      },
      counts,
    };
  }

  // --- Sending ---

  async sendMessages(destination: EntityId, messages: Omit<SendMessageRequest, 'destination'>[]): Promise<SendMessagesResult> {
    const target = this.sendTarget(destination, messages[0]?.routingType);
    const out: Message[] = [];
    for (let i = 0; i < messages.length; i++) {
      try {
        out.push(outgoingMessage(messages[i]));
      } catch (err) {
        // Nothing sent: the list is checked before the first message goes.
        return { sent: 0, error: `Message ${i + 1}: ${errorMessage(err)}` };
      }
    }
    return this.amqp.send(target.address, out, { capabilities: target.capabilities });
  }

  async sendMessage(req: SendMessageRequest): Promise<void> {
    const { destination, ...message } = req;
    const result = await this.sendMessages(destination, [message]);
    if (result.error) throw new Error(result.error);
  }

  /**
   * Where capabilities.schedule: the message goes now with the annotation
   * that has the broker hold it until `at`. Resolves with its key (its JMS
   * id, given by outgoingMessage when it had none), which cancelScheduled takes.
   */
  async scheduleMessage(req: SendMessageRequest, at: Date): Promise<string> {
    const annotations = this.scheduling().annotation?.(at);
    if (!annotations) throw new Error(`This ${this.product} broker doesn’t schedule messages.`);
    const { destination, ...message } = req;
    const target = this.sendTarget(destination, message.routingType);
    const m = outgoingMessage(message);
    m.message_annotations = { ...((m.message_annotations as Record<string, unknown> | undefined) ?? {}), ...annotations };
    const sent = await this.amqp.send(target.address, [m], { capabilities: target.capabilities });
    if (sent.error) throw new Error(sent.error);
    const jmsId = this.jmsIdOf(m);
    if (!jmsId) throw new Error('The message was scheduled, but its id can’t be read back.');
    return `id:${jmsId}`;
  }

  /**
   * Whether this broker holds a message until a time (`annotation`, the
   * AMQP message annotations that say so) and can take one back before it
   * goes (`cancel`).
   */
  protected abstract scheduling(): { annotation?: (at: Date) => Record<string, unknown>; cancel: boolean };

  /** Takes scheduled messages back before they are enqueued (where scheduling().cancel); how many were. */
  protected cancelScheduledMessages?(id: EntityId, jmsIds: string[]): Promise<number>;

  // --- Acting on messages ---

  async runMessageAction(req: MessageActionRequest, op: OperationContext): Promise<MessageActionResult> {
    const requested = req.items.length;
    if (req.action === 'cancelScheduled') {
      if (!this.scheduling().cancel || !this.cancelScheduledMessages) {
        throw new Error(`${this.product} can’t take back a scheduled message: remove it in the broker’s console.`);
      }
      const ids = req.items.map((i) => jmsIdOfKey(i.key)).filter((id): id is string => !!id);
      if (ids.length === 0) throw new Error('These messages have no message id.');
      const done = await this.cancelScheduledMessages(req.target, ids);
      op.onProgress({ deleted: done, phase: 'delete', matched: requested });
      return { done, requested, cancelled: false };
    }
    if (req.action === 'deadLetter' && req.deadLetter) throw new Error('These messages are already dead letters.');
    if (req.action === 'resubmit' && !req.deadLetter) throw new Error('Only dead letters can be resubmitted.');
    if (req.action === 'move') {
      if (req.deadLetter) throw new Error('Dead letters are resubmitted, not moved.');
      if (!req.destination) throw new Error('Moving messages needs a destination.');
      if (req.destination === req.target) throw new Error('These messages are already there.');
    }
    const loc = await this.location(req.target, req.deadLetter);

    // How many of each id were asked for (repeated ids: the first ones go).
    const wanted = new Map<string, number>();
    for (const item of req.items) {
      const jmsId = jmsIdOfKey(item.key);
      if (jmsId && (!loc.onlyIds || loc.onlyIds.has(jmsId))) wanted.set(jmsId, (wanted.get(jmsId) ?? 0) + 1);
    }
    if (wanted.size === 0) {
      throw new Error(`These messages have no message id: ${this.product} can only delete or move a message it can select by its id.`);
    }
    // A resubmit sends each dead letter back to its queue, a move to the destination.
    const resend =
      req.action === 'resubmit'
        ? this.sendTarget(req.target)
        : req.action === 'move' && req.destination
          ? this.sendTarget(req.destination)
          : null;
    const copyOptions: CopyOptions = {
      edits: checkEdits(req.resubmit?.edits),
      newMessageId: !!req.resubmit?.newMessageIds,
      keepTimeToLive: req.action === 'move',
    };
    // Each copy's number, in the order sent: what {{$n}} gives.
    let copies = 0;
    let done = 0;
    op.onProgress({ deleted: 0, phase: 'delete', matched: requested });
    const ids = [...wanted.keys()];
    for (let i = 0; i < ids.length; i += IDS_PER_SELECTOR) {
      if (op.signal.aborted) return { done, requested, cancelled: true };
      const chunk = ids.slice(i, i + IDS_PER_SELECTOR);
      const before = done;
      const result = await consume(this.amqp, {
        address: loc.address,
        selector: andSelectors(idSelector(chunk), loc.selector),
        limit: chunk.reduce((n, id) => n + (wanted.get(id) ?? 0), 0),
        signal: op.signal,
        onProgress: (n) => op.onProgress({ deleted: before + n, phase: 'delete', matched: requested }),
        handle: async (r) => {
          if (req.action === 'delete') return 'accept';
          // Rejected: the broker moves it to its dead-letter queue.
          if (req.action === 'deadLetter') return 'reject';
          if (!resend) return 'release';
          // The copy is sent first, then the original taken out: a failure
          // can leave a duplicate, never a loss.
          const sent = await this.amqp.send(resend.address, [copyOf(r.message, { ...copyOptions, n: (copies += 1) })], { capabilities: resend.capabilities });
          if (sent.error) throw new Error(`${req.action === 'move' ? 'Moving' : 'Resubmitting'} failed: ${sent.error}`);
          return 'accept';
        },
      });
      done += result.done;
      if (result.cancelled) return { done, requested, cancelled: true };
    }
    return { done, requested, cancelled: false };
  }

  async purge(id: EntityId, deadLetter: boolean, range: DateRange | undefined, op: OperationContext): Promise<PurgeResult> {
    const byDate = hasDateRange(range);
    if (!deadLetter && !byDate && this.jolokiaClient) {
      const deleted = await this.jolokiaPurge(id);
      op.onProgress({ deleted });
      return { deleted, cancelled: false };
    }
    const loc = await this.location(id, deadLetter);
    if (loc.empty) return { deleted: 0, cancelled: false };
    const bounds = dateRangeBounds(range);
    const when = byDate ? timeSelector(bounds.from, bounds.to) : undefined;
    const selectors = loc.onlyIds
      ? chunks([...loc.onlyIds], IDS_PER_SELECTOR).map((ids) => andSelectors(idSelector(ids), when))
      : [andSelectors(loc.selector, when)];
    let deleted = 0;
    for (const selector of selectors) {
      const before = deleted;
      const result = await consume(this.amqp, {
        address: loc.address,
        selector,
        signal: op.signal,
        onProgress: (n) => op.onProgress({ deleted: before + n, phase: 'delete' }),
        handle: () => 'accept',
      });
      deleted += result.done;
      if (result.cancelled) return { deleted, cancelled: true };
    }
    return { deleted, cancelled: false };
  }

  // --- Not on these brokers ---

  /** ActiveMQ Classic destinations have no settings; Artemis changes some (its override). */
  async updateEntity(config: EntityConfig): Promise<void> {
    throw new Error(`${this.product} ${config.kind}s have no settings Ridestack can change.`);
  }

  listRules(): Promise<RuleInfo[]> {
    return Promise.reject(new Error(`${this.product} has no subscription rules.`));
  }

  createRule(): Promise<void> {
    return Promise.reject(new Error(`${this.product} has no subscription rules.`));
  }

  updateRule(): Promise<void> {
    return Promise.reject(new Error(`${this.product} has no subscription rules.`));
  }

  deleteRule(): Promise<void> {
    return Promise.reject(new Error(`${this.product} has no subscription rules.`));
  }

  listBindings(): Promise<BindingInfo[]> {
    return Promise.reject(new Error(`${this.product} has no bindings.`));
  }

  createBinding(): Promise<void> {
    return Promise.reject(new Error(`${this.product} has no bindings.`));
  }

  deleteBinding(): Promise<void> {
    return Promise.reject(new Error(`${this.product} has no bindings.`));
  }

  exportNamespace(): Promise<NamespaceExport> {
    return Promise.reject(new Error(`Not available for ${this.product} yet.`));
  }

  importNamespace(): Promise<ImportReport> {
    return Promise.reject(new Error(`Not available for ${this.product} yet.`));
  }
}

export function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** "—" for what isn't there, JSON for structures. */
export function propertyText(v: unknown): string {
  if (v === undefined || v === null || v === '') return '—';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}
