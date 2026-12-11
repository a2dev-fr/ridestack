// Azure Queue Storage provider (feature queueStorage; design canvas « Ridestack — Azure Queue
// Storage », decided all A). A storage account's queues, read with @azure/storage-queue.
//
// Azure shows only the first 32 visible messages without taking them (Peek Messages, no
// cursor). Past them, a message must be received: hidden from its consumers for a while and
// counted one more delivery (its dequeue count, which Azure Functions gives up at, 5 by
// default). So the list stops at 32 and says why; "Read the rest…" (PeekOptions.rest) receives
// up to 1,000 and gives them back at once where the identity may (Update Message).
//
// Queue Storage has no dead-letter queue: Azure Functions copies a message it failed 5 times
// into a sister queue, "<queue>-poison" (QUEUE_DEAD_LETTER_SUFFIX). Ridestack shows that queue
// as its source's dead-letter queue, never under that word.
import {
  QueueClient,
  QueueServiceClient,
  StorageSharedKeyCredential,
  type DequeuedMessageItem,
  type PeekedMessageItem,
  type QueueItem,
} from '@azure/storage-queue';
import type {
  BindingInfo,
  BrokerInfo,
  ConfigExport,
  DateRange,
  EntityConfig,
  EntityCounts,
  EntityId,
  EntityKind,
  EntityNode,
  EntityProperty,
  ImportReport,
  MessageActionRequest,
  MessageActionResult,
  MessageDto,
  MessagePage,
  MessageStreamOptions,
  PeekOptions,
  PurgeResult,
  QueueStorageQueueConfig,
  RoleAccess,
  RuleInfo,
  SendMessageRequest,
  SendMessagesResult,
} from '../../../shared/types';
import { hasDateRange } from '../../../shared/dateRange';
import { applyEdits, checkEdits, type EditableMessage } from '../../../shared/messageEdits';
import { decodeQueueText, encodeQueueText, fitsQueueMessage, guessQueueEncoding } from '../../../shared/queueBody';
import { QUEUE_DEAD_LETTER_SUFFIX, checkQueueName, isHostQueue, pairDeadLetterQueues } from '../../../shared/queueNames';
import { parseStorageConnection, sasRights } from '../../../shared/queueStorageConnection';
import { FEATURE_ENTRA } from '../../../shared/features';
import { ENTRA_LATER } from '../../../shared/connections';
import { STORAGE_SCOPE } from '../../../shared/azure';
import { entraCredential } from '../../azure/entra';
import { storageKey, storageRoles, type StorageRoles } from '../../azure/arm';
import { messagesAhead, releaseAll, settleInOrder, type OrderedReceiver } from '../engine/orderedSettle';
import { BrokerError } from '../engine/errors';
import { errorMessage } from '../engine/util';
import type { MessageSource } from '../engine/messageStream';
import type { BrokerProvider, ConnectionSecret, OperationContext } from '../provider';
import { queueIdOf, queueNameOfId } from './ids';

/** What Azure shows without taking messages, and what a receive gives at most. */
export const PEEK_LIMIT = 32;
/** Messages "Read the rest…" receives at most. */
export const READ_REST_MAX = 1000;
/** How long a message received by Ridestack stays hidden, at most (given back sooner where it may). */
const HIDE_SECONDS = 30;
/** How long an ordered pass may run. */
const SETTLE_BUDGET_MS = 120_000;
/** Queues listed per batch, and their counts read this many at a time. */
const LIST_BATCH = 50;
const COUNT_CONCURRENCY = 8;
/** Azure's longest visibility timeout: a scheduled message is visible within 7 days. */
const MAX_VISIBILITY_SECONDS = 7 * 24 * 3600;
/** Azurite's well-known development account (public, the same for everyone). */
const AZURITE_ACCOUNT = 'devstoreaccount1';
const AZURITE_KEY = 'Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==';
/** A message that never expires: Azure says so with this date. */
const NEVER_YEAR = 9999;

const NO_RULES = 'Azure Queue Storage has no topics, rules or bindings: a queue is read by whoever reads it.';

/** A message received by Ridestack, with what deleting or giving it back takes. */
interface Received {
  item: DequeuedMessageItem;
  key: string;
}

const iso = (d: Date | undefined): string | undefined => (d && !Number.isNaN(d.getTime()) ? d.toISOString() : undefined);

/** Runs at most `limit` of the tasks at once, in order of the results. */
async function inTurns<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const worker = async (): Promise<void> => {
    while (i < items.length) {
      const at = i++;
      out[at] = await run(items[at]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** A RestError's code from Azure Storage ("QueueNotFound"), when the error has one. */
function storageCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown })?.code;
  return typeof code === 'string' ? code : undefined;
}

export class QueueStorageProvider implements BrokerProvider {
  readonly kind = 'queuestorage' as const;
  private service: QueueServiceClient | null = null;
  /** A SAS made for one queue: only that queue is shown (it can't list the account's). */
  private singleQueue: QueueClient | null = null;
  private accountName = '';
  private queueEndpoint = '';
  /** Who connects, for the tab's card: "account key", "SAS", or the Entra ID user. */
  private who = '';
  private emulator = false;
  /** A SAS's rights (letters of sp=), or null when the identity isn't a SAS. */
  private sas: ReturnType<typeof sasRights> | null = null;
  /** An Entra ID connection: what its roles allow on the account, when they could be read. */
  private access: RoleAccess | undefined;
  /** The dead-letter queue of each queue that has one (source → its failed queue), from the last listing. */
  private deadLetterOf = new Map<string, string>();
  /** The encoding the messages of each queue read last use: what a send without one follows. */
  private encodings = new Map<string, 'base64' | 'text'>();

  async connect(secret: ConnectionSecret): Promise<void> {
    if (secret.broker !== 'queuestorage') throw new Error('Not an Azure Queue Storage connection.');
    this.access = undefined;
    this.sas = null;
    this.singleQueue = null;
    if (secret.auth === 'entra') {
      if (!FEATURE_ENTRA) throw new Error(ENTRA_LATER);
      // A Microsoft Entra ID account: its token for the account's directory, no key.
      const credential = entraCredential(secret.accountId, secret.tenantId);
      // Asked first, so an account that has to sign in again says so before anything is opened.
      await credential.getToken(STORAGE_SCOPE);
      this.service = new QueueServiceClient(secret.queueEndpoint, credential);
      this.accountName = secret.account;
      this.queueEndpoint = secret.queueEndpoint;
      this.who = secret.username;
      this.emulator = false;
      const roles: StorageRoles | undefined = secret.resourceId
        ? await storageRoles(secret.accountId, secret.tenantId, secret.resourceId).catch(() => undefined)
        : undefined;
      this.access = roles?.queues;
      if (roles?.viaKey && secret.resourceId) {
        // No data role covers the account, but the roles give its key: opened with it, as the
        // Azure portal does (everything allowed); should it be refused, the account's token.
        const key = await storageKey(secret.accountId, secret.tenantId, secret.resourceId).catch(() => null);
        if (key) {
          const byKey = new QueueServiceClient(secret.queueEndpoint, new StorageSharedKeyCredential(secret.account.toLowerCase(), key));
          try {
            await byKey.getProperties();
            this.service = byKey;
            this.access = undefined;
            this.who = `${secret.username} · account key`;
          } catch {
            // The token, then.
          }
        }
      }
    } else {
      const parsed = parseStorageConnection(secret.connectionString);
      if (!parsed || parsed.kind === 'host' || parsed.kind === 'noQueue') {
        throw new Error('This is not a storage account’s connection string, nor a SAS URL of its queues.');
      }
      this.accountName = parsed.accountName;
      this.queueEndpoint = parsed.queueEndpoint.replace(/\/+$/, '');
      this.emulator = parsed.kind === 'connectionString' && parsed.emulator;
      if (parsed.kind === 'sasUrl') {
        // Azure answers an expired SAS with a bare 403: said here, in words.
        const expires = parsed.expiresOn ? Date.parse(parsed.expiresOn) : NaN;
        if (!Number.isNaN(expires) && expires < Date.now()) {
          throw new BrokerError(`This SAS expired on ${parsed.expiresOn?.slice(0, 10)}: ask for a new one.`, 'auth');
        }
        this.sas = sasRights(parsed.permissions);
        this.who = 'SAS';
        if (parsed.queueName) {
          // A queue's own SAS: that queue only.
          this.singleQueue = new QueueClient(secret.connectionString.trim());
          this.service = null;
        } else {
          this.service = new QueueServiceClient(secret.connectionString.trim());
        }
      } else {
        this.who = parsed.auth === 'sas' ? 'SAS' : this.emulator ? 'Azurite’s account key' : 'account key';
        // Built from the parsed endpoint: the SDK's own parser wants its keys' exact case and an EndpointSuffix.
        const value = (name: string): string =>
          new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*([^;]*)`, 'i').exec(secret.connectionString)?.[1]?.trim() ?? '';
        if (parsed.auth === 'sas') {
          const sig = value('SharedAccessSignature').replace(/^\?/, '');
          this.sas = sasRights(/(?:^|&)sp=([^&]*)/.exec(sig)?.[1] ?? '');
          this.service = new QueueServiceClient(`${this.queueEndpoint}?${sig}`);
        } else {
          const key = this.emulator && !value('AccountKey') ? AZURITE_KEY : value('AccountKey');
          const account = this.emulator && !value('AccountName') ? AZURITE_ACCOUNT : parsed.accountName;
          this.service = new QueueServiceClient(this.queueEndpoint, new StorageSharedKeyCredential(account, key));
        }
      }
    }
    // A first call, so a refused key or an unknown account says so now.
    if (this.service) await this.service.getProperties();
    else await this.singleQueue?.getProperties();
  }

  displayName(): string | null {
    return this.accountName || null;
  }

  /** What the identity allows, as RoleAccess: an Entra ID account's roles, or a SAS's rights. */
  private rights(): RoleAccess | undefined {
    if (this.access) return this.access;
    if (!this.sas) return undefined;
    return {
      receive: this.sas.process,
      send: this.sas.add,
      manage: this.sas.create && this.sas.delete,
      listing: this.singleQueue || this.sas.list ? 'serviceBus' : 'none',
      purge: this.sas.delete,
      giveBack: this.sas.update,
      roles: {
        receive: 'a SAS with the process right (p)',
        send: 'a SAS with the add right (a)',
        manage: 'an account SAS with the create and delete rights',
        purge: 'an account SAS with the delete right (d)',
        on: 'storage account',
        sas: true,
      },
    };
  }

  info(): BrokerInfo {
    return {
      broker: 'queuestorage',
      sections: [{ kind: 'queue', label: 'Queues' }],
      capabilities: {
        browse: 'peek',
        paging: false,
        liveTail: false,
        positions: false,
        enqueuedTime: 'broker',
        deadLetter: 'subqueue',
        scheduledMessages: false,
        sessions: false,
        deliveryCount: true,
        actions: { delete: true, deadLetter: false, resubmit: true, cancelScheduled: true, move: true },
        // Ridestack sends every copy itself: the edits apply to resubmitted and moved ones.
        resubmitEdits: true,
        schedule: true,
        purge: { full: true, byDate: false },
        manage: { create: ['queue'], edit: [], delete: ['queue'] },
        routing: null,
        configExport: false,
        sendFields: ['timeToLive', 'encoding'],
        typedProperties: false,
        peekLimit: PEEK_LIMIT,
        readRest: { max: READ_REST_MAX },
        applicationProperties: false,
        timeline: false,
        access: this.rights(),
      },
      about: {
        user: this.who,
        endpoints: [{ label: 'Queues', value: this.queueEndpoint }],
      },
    };
  }

  async dispose(): Promise<void> {
    this.service = null;
    this.singleQueue = null;
  }

  // --- Entities ---

  private queue(name: string): QueueClient {
    if (this.singleQueue) {
      if (this.singleQueue.name !== name) throw new BrokerError(`This SAS was made for the queue ${this.singleQueue.name} only.`, 'auth');
      return this.singleQueue;
    }
    if (!this.service) throw new Error('Not connected to the storage account.');
    return this.service.getQueueClient(name);
  }

  /** The approximate count of a queue, undefined when it can't be read. */
  private async countOf(name: string): Promise<number | undefined> {
    try {
      return (await this.queue(name).getProperties()).approximateMessagesCount;
    } catch {
      return undefined;
    }
  }

  private async node(name: string): Promise<EntityNode> {
    const dl = this.deadLetterOf.get(name);
    const [active, deadLetter] = await Promise.all([this.countOf(name), dl ? this.countOf(dl) : Promise.resolve(0)]);
    const counts: EntityCounts = {};
    if (active !== undefined) counts.active = active;
    if (deadLetter !== undefined) counts.deadLetter = deadLetter;
    return {
      id: queueIdOf(name),
      kind: 'queue',
      name,
      browsable: true,
      sendable: true,
      counts,
      // Azure Functions' own host queues: shown, after the others.
      detail: isHostQueue(name) ? 'Azure Functions' : undefined,
      builtIn: isHostQueue(name) || undefined,
    };
  }

  /** Every queue name of the account (or the SAS's one). */
  private async queueNames(): Promise<string[]> {
    if (this.singleQueue) return [this.singleQueue.name];
    if (!this.service) throw new Error('Not connected to the storage account.');
    const names: string[] = [];
    for await (const page of this.service.listQueues().byPage({ maxPageSize: 5000 })) {
      for (const q of (page.queueItems ?? []) as QueueItem[]) names.push(q.name);
    }
    return names;
  }

  async *streamEntities(section: EntityKind): AsyncGenerator<EntityNode[]> {
    if (section !== 'queue') return;
    const { queues, deadLetterOf } = pairDeadLetterQueues(await this.queueNames());
    this.deadLetterOf = new Map(Object.entries(deadLetterOf));
    const ordered = [...queues.filter((n: string) => !isHostQueue(n)), ...queues.filter(isHostQueue)];
    for (let i = 0; i < ordered.length; i += LIST_BATCH) {
      yield await inTurns(ordered.slice(i, i + LIST_BATCH), COUNT_CONCURRENCY, (n) => this.node(n));
    }
  }

  async listChildren(): Promise<EntityNode[]> {
    return [];
  }

  async getEntity(id: EntityId): Promise<EntityNode | null> {
    const name = queueNameOfId(id);
    try {
      await this.queue(name).getProperties();
    } catch (err) {
      if (storageCode(err) === 'QueueNotFound') return null;
      throw err;
    }
    // Its dead-letter queue may have appeared since the listing (Azure Functions' first failure).
    if (!this.deadLetterOf.has(name) && !this.singleQueue) {
      const failed = `${name}${QUEUE_DEAD_LETTER_SUFFIX}`;
      if ((await this.countOf(failed)) !== undefined) this.deadLetterOf.set(name, failed);
    }
    return this.node(name);
  }

  resolveEntity(kind: EntityKind, name: string): EntityId {
    if (kind !== 'queue') throw new Error('Azure Queue Storage has queues only.');
    return queueIdOf(name);
  }

  async getEntityProperties(id: EntityId): Promise<EntityProperty[]> {
    const name = queueNameOfId(id);
    const props = await this.queue(name).getProperties();
    const out: EntityProperty[] = [
      { label: 'Messages', value: String(props.approximateMessagesCount ?? 0), format: 'count', category: 'Queue' },
      { label: 'Address', value: `${this.queueEndpoint}/${name}`, category: 'Queue' },
    ];
    const dl = this.deadLetterOf.get(name);
    if (dl) {
      out.push({ label: 'Dead letters', value: String((await this.countOf(dl)) ?? 0), format: 'count', category: 'Dead letters' });
      out.push({ label: 'Its dead-letter queue in Azure', value: dl, category: 'Dead letters' });
    }
    for (const [k, v] of Object.entries(props.metadata ?? {})) out.push({ label: k, value: v, category: 'Metadata' });
    return out;
  }

  // --- Reading ---

  /** Where a queue's messages, or its dead letters, are: the queue's name in Azure. */
  private sourceOf(name: string, deadLetter: boolean): string | null {
    if (!deadLetter) return name;
    return this.deadLetterOf.get(name) ?? null;
  }

  private toDto(m: PeekedMessageItem | DequeuedMessageItem, deadLetterSource?: string): MessageDto {
    const text = m.messageText ?? '';
    const decoded = decodeQueueText(text);
    const expires = m.expiresOn && m.expiresOn.getUTCFullYear() < NEVER_YEAR ? iso(m.expiresOn) : undefined;
    const dto: MessageDto = {
      key: m.messageId,
      messageId: m.messageId,
      body: decoded.body,
      enqueuedTimeUtc: iso(m.insertedOn),
      expiresAtUtc: expires,
      deliveryCount: m.dequeueCount,
      storedAs: decoded.encoding,
    };
    if (decoded.encoding === 'base64') dto.stored = text;
    if (!expires) dto.system = { Expires: 'Never' };
    if (deadLetterSource) {
      dto.deadLetterSource = deadLetterSource;
      // Azure Functions' failure queue: it copies a message there once it gives up on it.
      dto.deadLetterReason = 'Moved by Azure Functions';
    }
    return dto;
  }

  private remember(queue: string, items: MessageDto[]): void {
    const guess = guessQueueEncoding(items.map((m) => m.storedAs ?? 'text'));
    if (guess) this.encodings.set(queue, guess);
  }

  /** Receives up to `max` messages from the front of a queue, then gives them back (where it may). */
  private async readRest(queue: string, max: number, signal?: AbortSignal): Promise<DequeuedMessageItem[]> {
    const qc = this.queue(queue);
    const seen = new Map<string, DequeuedMessageItem>();
    try {
      while (seen.size < max && !signal?.aborted) {
        const want = Math.min(PEEK_LIMIT, max - seen.size);
        const res = await qc.receiveMessages({ numberOfMessages: want, visibilityTimeout: HIDE_SECONDS });
        const items = res.receivedMessageItems ?? [];
        if (items.length === 0) break;
        let fresh = 0;
        for (const m of items) {
          // The pop receipt changes at each receive: the last one gives it back.
          if (!seen.has(m.messageId)) fresh += 1;
          seen.set(m.messageId, m);
        }
        if (fresh === 0) break;
      }
      return [...seen.values()];
    } finally {
      await this.giveBack(qc, [...seen.values()]);
    }
  }

  /** Makes received messages visible again at once; where the identity may not, they come back by themselves. */
  private async giveBack(qc: QueueClient, items: DequeuedMessageItem[]): Promise<void> {
    if (items.length === 0 || this.rights()?.giveBack === false) return;
    let refused = false;
    await releaseAll(items, async (m) => {
      if (refused) return;
      try {
        await qc.updateMessage(m.messageId, m.popReceipt, undefined, 0);
      } catch (err) {
        // Refused (a role or SAS without update): the others would be refused too.
        if (/Authoriz/i.test(storageCode(err) ?? '')) refused = true;
      }
    }, 16);
  }

  async peekMessages(target: EntityId, count: number, opts: PeekOptions = {}): Promise<MessagePage> {
    const name = queueNameOfId(target);
    if (opts.deadLetter && !this.deadLetterOf.has(name)) await this.getEntity(target).catch(() => null);
    const source = this.sourceOf(name, !!opts.deadLetter);
    if (!source) return { items: [] };
    const from = opts.deadLetter ? name : undefined;
    if (opts.rest) {
      const max = Math.min(READ_REST_MAX, Math.max(1, opts.rest.max));
      const items = (await this.readRest(source, max)).map((m) => this.toDto(m, from));
      this.remember(source, items);
      return { items };
    }
    // Nothing follows the first page: a cursor would only show the same messages again.
    if (opts.from) return { items: [] };
    const res = await this.queue(source).peekMessages({ numberOfMessages: Math.min(PEEK_LIMIT, Math.max(1, count)) });
    const items = (res.peekedMessageItems ?? []).map((m) => this.toDto(m, from));
    this.remember(source, items);
    // No cursor: Azure shows nothing past the first 32 without taking them.
    return { items };
  }

  messageSource(target: EntityId, opts: MessageStreamOptions): MessageSource {
    return {
      // One page, the first 32: a stream ends there (no live tail, no load all).
      read: async (from) => (from ? { items: [] } : this.peekMessages(target, PEEK_LIMIT, { deadLetter: opts.deadLetter })),
      counts: () => this.getEntity(target),
    };
  }

  // --- Sending ---

  /** The encoding a send to `queue` uses when none is given: its messages', else Base64 where Azure Functions reads it. */
  private async encodingFor(queue: string): Promise<'base64' | 'text'> {
    const known = this.encodings.get(queue);
    if (known) return known;
    try {
      const res = await this.queue(queue).peekMessages({ numberOfMessages: PEEK_LIMIT });
      const guess = guessQueueEncoding((res.peekedMessageItems ?? []).map((m) => decodeQueueText(m.messageText ?? '').encoding));
      if (guess) {
        this.encodings.set(queue, guess);
        return guess;
      }
    } catch {
      // Unknown: decided below.
    }
    return this.deadLetterOf.has(queue) ? 'base64' : 'text';
  }

  /** The text Azure stores for a body: as given, or in Base64. */
  private storedText(body: string | Uint8Array, encoding: 'base64' | 'text'): string {
    if (typeof body !== 'string') {
      // Bytes: only Base64 carries them in a queue message.
      let bin = '';
      for (const b of body) bin += String.fromCharCode(b);
      return btoa(bin);
    }
    return encodeQueueText(body, encoding);
  }

  private async put(
    queue: string,
    m: Omit<SendMessageRequest, 'destination'>,
    visibilitySeconds?: number,
  ): Promise<{ messageId: string; popReceipt: string }> {
    const encoding = m.encoding ?? (await this.encodingFor(queue));
    if (typeof m.body === 'string' && !fitsQueueMessage(m.body, encoding)) {
      throw new BrokerError(
        `Too large for Azure Queue Storage: a message holds 64 KiB at most${encoding === 'base64' ? ' (about 48 KiB of text in Base64)' : ''}.`,
        'refused',
      );
    }
    const ttlSeconds = m.timeToLive !== undefined ? Math.max(1, Math.ceil(m.timeToLive / 1000)) : undefined;
    const res = await this.queue(queue).sendMessage(this.storedText(m.body, encoding), {
      messageTimeToLive: ttlSeconds,
      visibilityTimeout: visibilitySeconds,
    });
    return { messageId: res.messageId, popReceipt: res.popReceipt };
  }

  async sendMessage(req: SendMessageRequest): Promise<void> {
    const { destination, ...message } = req;
    await this.put(queueNameOfId(destination), message);
  }

  async scheduleMessage(req: SendMessageRequest, at: Date): Promise<string> {
    const seconds = Math.ceil((at.getTime() - Date.now()) / 1000);
    if (seconds > MAX_VISIBILITY_SECONDS) throw new BrokerError('Azure Queue Storage makes a message visible within 7 days at most.', 'refused');
    const { destination, ...message } = req;
    const sent = await this.put(queueNameOfId(destination), message, Math.max(1, seconds));
    // What Cancel takes: the message and the receipt that deletes it, while it is still hidden.
    return `${sent.messageId}\n${sent.popReceipt}`;
  }

  async sendMessages(destination: EntityId, messages: Omit<SendMessageRequest, 'destination'>[]): Promise<SendMessagesResult> {
    const queue = queueNameOfId(destination);
    let sent = 0;
    try {
      // One request per message (Azure has no batch send), in order.
      for (const m of messages) {
        await this.put(queue, m);
        sent += 1;
      }
      return { sent };
    } catch (err) {
      return { sent, error: `Message ${sent + 1}: ${errorMessage(err)}` };
    }
  }

  // --- Acting on messages ---

  /**
   * The messages a pass has to receive to reach its targets: those a peek shows up to the last
   * target (a peek counts no read). Empty when a target isn't among them (read further with
   * Read the rest…) or the peek is refused: the pass then receives as many as Azure gives.
   */
  private async ahead(qc: QueueClient, targets: Set<string> | undefined): Promise<Set<string>> {
    if (!targets || targets.size === 0) return new Set();
    try {
      const res = await qc.peekMessages({ numberOfMessages: PEEK_LIMIT });
      return new Set(messagesAhead((res.peekedMessageItems ?? []).map((m) => m.messageId), targets));
    } catch {
      return new Set();
    }
  }

  /** Receives from the front of `source` in order, applies `apply` to the targets, gives the others back. */
  private async settle(
    source: string,
    matches: (r: Received) => boolean,
    apply: (r: Received) => Promise<void>,
    targets: Set<string> | undefined,
    op: OperationContext,
    onSettled: (n: number) => void,
  ): Promise<'done' | 'cancelled' | 'timeout'> {
    const qc = this.queue(source);
    const held: Received[] = [];
    // No more than what's left before the last target: the messages after it keep their read count.
    const ahead = await this.ahead(qc, targets);
    const receiver: OrderedReceiver<Received> = {
      receive: async (max) => {
        const want = ahead.size > 0 ? ahead.size : max;
        const res = await qc.receiveMessages({ numberOfMessages: Math.min(PEEK_LIMIT, Math.max(1, want)), visibilityTimeout: HIDE_SECONDS });
        const items = res.receivedMessageItems ?? [];
        for (const item of items) ahead.delete(item.messageId);
        return items.map((item) => ({ item, key: item.messageId }));
      },
      key: (r) => r.key,
    };
    try {
      return await settleInOrder(receiver, matches, held, {
        targets,
        deadline: Date.now() + SETTLE_BUDGET_MS,
        signal: op.signal,
        apply,
        onSettled,
      });
    } finally {
      await this.giveBack(qc, held.map((r) => r.item));
      held.length = 0;
    }
  }

  async runMessageAction(req: MessageActionRequest, op: OperationContext): Promise<MessageActionResult> {
    const name = queueNameOfId(req.target);
    const requested = req.items.length;
    if (req.action === 'deadLetter') throw new Error('Azure Queue Storage has no dead-letter queue to move messages to.');
    if (req.action === 'cancelScheduled') {
      // Keys are what scheduleMessage gave: the message and its pop receipt.
      let done = 0;
      for (const { key } of req.items) {
        const [id, pop] = key.split('\n');
        if (!id || !pop) continue;
        try {
          await this.queue(name).deleteMessage(id, pop);
          done += 1;
        } catch (err) {
          if (storageCode(err) === 'MessageNotFound' || storageCode(err) === 'PopReceiptMismatch') {
            throw new BrokerError('This message is already visible: its consumers may have taken it. It can’t be cancelled any more.', 'notFound');
          }
          throw err;
        }
      }
      return { done, requested, cancelled: false };
    }
    if (req.action === 'move') {
      if (req.deadLetter) throw new Error('Dead letters are resubmitted, not moved.');
      if (!req.destination) throw new Error('Moving messages needs a destination.');
      if (req.destination === req.target) throw new Error('These messages are already there.');
    }
    if (req.action === 'resubmit' && !req.deadLetter) throw new Error('Only dead letters can be resubmitted.');
    const source = this.sourceOf(name, req.deadLetter);
    if (!source) throw new BrokerError(`${name} has no dead-letter queue.`, 'notFound');
    const edits = checkEdits(req.resubmit?.edits);
    const copyTo = req.action === 'move' && req.destination ? queueNameOfId(req.destination) : req.action === 'resubmit' ? name : null;
    const targets = new Set(req.items.map((i) => i.key));
    let done = 0;
    let copies = 0;
    const qc = this.queue(source);
    const stop = await this.settle(
      source,
      (r) => targets.has(r.key),
      async (r) => {
        if (copyTo) {
          // The copy first, in the original's encoding; then the original goes: at worst a duplicate, never a loss.
          const decoded = decodeQueueText(r.item.messageText ?? '');
          copies += 1;
          const original: EditableMessage = { body: decoded.body, properties: {}, propertyTypes: {} };
          const edited = edits.length > 0 ? applyEdits(original, edits, { n: copies }) : null;
          await this.put(copyTo, {
            body: edited ? (edited.body as string) : decoded.body,
            encoding: decoded.encoding,
            timeToLive: edited?.timeToLive,
          });
        }
        await qc.deleteMessage(r.item.messageId, r.item.popReceipt);
      },
      targets,
      op,
      (n) => {
        done += n;
        op.onProgress({ deleted: done, phase: 'delete', matched: requested });
      },
    );
    return { done, requested, cancelled: stop === 'cancelled', incomplete: stop === 'timeout' };
  }

  async purge(id: EntityId, deadLetter: boolean, range: DateRange | undefined, op: OperationContext): Promise<PurgeResult> {
    if (hasDateRange(range)) throw new Error('Azure Queue Storage empties a whole queue: it can’t purge by date.');
    const name = queueNameOfId(id);
    const source = this.sourceOf(name, deadLetter);
    if (!source) return { deleted: 0, cancelled: false };
    const before = (await this.countOf(source)) ?? 0;
    const qc = this.queue(source);
    // A large queue may stop part way (OperationTimedOut): cleared again until empty.
    for (let attempt = 0; ; attempt++) {
      if (op.signal.aborted) return { deleted: before - ((await this.countOf(source)) ?? 0), cancelled: true };
      try {
        await qc.clearMessages({ abortSignal: op.signal });
        break;
      } catch (err) {
        if (storageCode(err) !== 'OperationTimedOut' || attempt >= 50) throw err;
        op.onProgress({ deleted: Math.max(0, before - ((await this.countOf(source)) ?? before)) });
      }
    }
    op.onProgress({ deleted: before });
    return { deleted: before, cancelled: false };
  }

  // --- Administration ---

  async getEntityConfig(id: EntityId): Promise<EntityConfig> {
    const name = queueNameOfId(id);
    const props = await this.queue(name).getProperties();
    const config: QueueStorageQueueConfig = { broker: 'queuestorage', kind: 'queue', name, metadata: props.metadata };
    return config;
  }

  async createEntity(config: EntityConfig): Promise<EntityNode> {
    if (!('broker' in config) || config.broker !== 'queuestorage') throw new Error('These are not Azure Queue Storage settings.');
    const name = config.name.trim();
    const problem = checkQueueName(name);
    if (problem) throw new BrokerError(problem, 'refused');
    try {
      await this.queue(name).create({ metadata: config.metadata });
    } catch (err) {
      if (storageCode(err) === 'QueueAlreadyExists') throw new BrokerError(`The queue ${name} already exists.`, 'refused');
      if (storageCode(err) === 'QueueBeingDeleted') {
        throw new BrokerError(`The queue ${name} was just deleted: Azure needs about 30 seconds before the name can be used again.`, 'busy');
      }
      throw err;
    }
    return this.node(name);
  }

  async updateEntity(): Promise<void> {
    throw new Error('An Azure Queue Storage queue has no settings to change.');
  }

  async deleteEntity(id: EntityId): Promise<void> {
    const name = queueNameOfId(id);
    await this.queue(name).delete();
    this.deadLetterOf.delete(name);
    this.encodings.delete(name);
  }

  listRules(): Promise<RuleInfo[]> {
    return Promise.reject(new Error(NO_RULES));
  }

  createRule(): Promise<void> {
    return Promise.reject(new Error(NO_RULES));
  }

  updateRule(): Promise<void> {
    return Promise.reject(new Error(NO_RULES));
  }

  deleteRule(): Promise<void> {
    return Promise.reject(new Error(NO_RULES));
  }

  listBindings(): Promise<BindingInfo[]> {
    return Promise.reject(new Error(NO_RULES));
  }

  createBinding(): Promise<void> {
    return Promise.reject(new Error(NO_RULES));
  }

  deleteBinding(): Promise<void> {
    return Promise.reject(new Error(NO_RULES));
  }

  exportNamespace(): Promise<ConfigExport> {
    return Promise.reject(new Error('Exporting a storage account’s queues isn’t available.'));
  }

  importNamespace(): Promise<ImportReport> {
    return Promise.reject(new Error('Importing queues into a storage account isn’t available.'));
  }
}
