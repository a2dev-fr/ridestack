import { type WebContents } from 'electron';
import { handle, listen } from './handle';
import {
  cancelSessionOperation,
  cancelSessionStream,
  closeAllSessions,
  closeSession,
  sessionKind,
  sessionOf,
  type BrokerSession,
} from '../brokers/session';
import { errorMessage } from '../brokers/engine/util';
import { BrokerError, toMainError } from '../brokers/engine/errors';
import { connectionsStore } from '../services/ConnectionsStore';
import { allows, lockedMessage, type WriteAction } from '../../shared/environmentRules';
import type { OperationContext } from '../brokers/provider';
import type {
  BindingInfo,
  ConfigExport,
  EntityId,
  EntityKind,
  PeekOptions,
  SendMessageRequest,
  PurgeProgress,
  PurgeResult,
  DateRange,
  MessageStreamOptions,
  MessageActionRequest,
  MessageActionResult,
  EntityConfig,
  RuleInfo,
} from '../../shared/types';

// Every broker:* channel takes the connection tab's session id first: each
// tab has its own connection (see brokers/session.ts).

/** Stops whatever the previous page left running, in every tab; see closeAllSessions. */
export function resetBroker(): Promise<void> {
  return closeAllSessions();
}

const provider = (sessionId: string) => sessionOf(sessionId).require();

/** A transfer dead-letter queue is read only where the broker has one (Service Bus). */
function checkTransfer(sessionId: string, transfer: boolean | undefined): void {
  if (transfer && !provider(sessionId).info().capabilities.transferDeadLetter) {
    throw new Error('This broker has no transfer dead-letter queue.');
  }
}

/**
 * The tab's provider for a change its environment allows (Settings ›
 * Environments). The window greys what is locked; this is in case it didn't.
 * The rules are read at each call: a change in Settings applies at once.
 */
function writer(sessionId: string, action: WriteAction) {
  const session = sessionOf(sessionId);
  const p = session.require();
  const { rules, environment } = connectionsStore.rulesFor(session.savedId);
  if (!allows(rules.allow, action)) throw new BrokerError(lockedMessage(environment?.name), 'refused');
  return p;
}

/**
 * Runs a purge or bulk action in the tab's operation slot, pushing its
 * progress on `broker:operation:progress` (tagged with the tab's session id)
 * and a final `done` update.
 */
async function runOperation<R>(
  wc: WebContents,
  sessionId: string,
  run: (session: BrokerSession, op: OperationContext) => Promise<R>,
  doneCount: (result: R) => { deleted: number; cancelled: boolean },
): Promise<R> {
  const session = sessionOf(sessionId);
  session.require();
  const abort = session.operation.start();
  const send = (progress: PurgeProgress): void => {
    if (!wc.isDestroyed()) wc.send('broker:operation:progress', { sessionId, progress });
  };
  let runningTotal = 0;
  try {
    const result = await run(session, {
      onProgress: (progress) => {
        runningTotal = progress.deleted;
        send({ ...progress, done: false });
      },
      signal: abort.signal,
    });
    send({ ...doneCount(result), done: true });
    return result;
  } catch (err) {
    send({ deleted: runningTotal, done: true, error: errorMessage(err) });
    throw err;
  } finally {
    session.operation.end(abort);
  }
}

/**
 * Streams the batches of an async listing to the renderer under `requestId`; a
 * failure ends it with the error's text and the error itself, classified.
 */
async function streamListing<T>(
  wc: WebContents,
  sessionId: string,
  requestId: string,
  channel: string,
  op: string,
  listing: () => AsyncGenerator<T[]>,
): Promise<void> {
  try {
    for await (const batch of listing()) {
      if (wc.isDestroyed()) return;
      wc.send(`${channel}:batch`, { requestId, items: batch });
    }
    if (!wc.isDestroyed()) wc.send(`${channel}:end`, { requestId });
  } catch (err) {
    const failure = toMainError(err, op, sessionKind(sessionId)).toDto();
    if (!wc.isDestroyed()) wc.send(`${channel}:end`, { requestId, error: failure.message, failure });
  }
}

export function registerBrokerIpc(): void {
  // Connecting goes through conn:connect (by saved-connection id), so the
  // renderer never handles secrets.
  handle('broker:disconnect', (_e, sessionId: string) => closeSession(sessionId));

  handle('broker:streamEntities', (e, sessionId: string, requestId: string, section: EntityKind) =>
    streamListing(e.sender, sessionId, requestId, 'broker:entities', 'streamEntities', () =>
      provider(sessionId).streamEntities(section),
    ),
  );
  handle('broker:listChildren', (_e, sessionId: string, parent: EntityId) =>
    provider(sessionId).listChildren(parent),
  );
  handle('broker:getEntity', (_e, sessionId: string, id: EntityId) => provider(sessionId).getEntity(id));
  // Best effort: the read that follows reports what fails.
  handle('broker:warmEntity', async (_e, sessionId: string, id: EntityId) => {
    await provider(sessionId).warmEntity?.(id).catch(() => undefined);
  });
  handle('broker:resolveEntity', (_e, sessionId: string, kind: EntityKind, name: string) =>
    provider(sessionId).resolveEntity(kind, name),
  );
  handle('broker:getEntityProperties', (_e, sessionId: string, id: EntityId) =>
    provider(sessionId).getEntityProperties(id),
  );
  handle(
    'broker:peekMessages',
    (_e, sessionId: string, target: EntityId, count: number, opts?: PeekOptions) => {
      checkTransfer(sessionId, opts?.transfer);
      return provider(sessionId).peekMessages(target, count, opts);
    },
  );

  handle(
    'broker:streamMessages',
    async (e, sessionId: string, requestId: string, target: EntityId, opts: MessageStreamOptions) => {
      const wc = e.sender;
      const session = sessionOf(sessionId);
      const cancelOnDestroy = (): void => session.streams.cancel(requestId);
      wc.once('destroyed', cancelOnDestroy);
      try {
        checkTransfer(sessionId, opts.transfer);
        const source = session.require().messageSource(target, opts);
        const result = await session.streams.run(requestId, source, opts.from, opts, {
          onBatch: (items, phase, next) => {
            if (!wc.isDestroyed()) wc.send('broker:messages:batch', { requestId, items, phase, next });
          },
          onCounts: (entity) => {
            if (!wc.isDestroyed()) wc.send('broker:messages:counts', { requestId, entity });
          },
        });
        if (!wc.isDestroyed())
          wc.send('broker:messages:end', {
            requestId,
            cancelled: result.cancelled,
            drained: result.drained,
          });
      } catch (err) {
        const failure = toMainError(err, 'streamMessages', session.currentKind() ?? undefined).toDto();
        if (!wc.isDestroyed()) wc.send('broker:messages:end', { requestId, error: failure.message, failure });
      } finally {
        wc.removeListener('destroyed', cancelOnDestroy);
      }
    },
  );

  listen('broker:messages:cancel', (_e, sessionId: string, requestId: string) => {
    cancelSessionStream(sessionId, requestId);
  });

  handle(
    'broker:purge',
    (e, sessionId: string, target: EntityId, deadLetter: boolean, range?: DateRange, transfer?: boolean): Promise<PurgeResult> => {
      checkTransfer(sessionId, transfer);
      // Refused before the operation starts: no progress to show.
      const p = writer(sessionId, 'purge');
      return runOperation(
        e.sender,
        sessionId,
        (_session, op) => p.purge(target, deadLetter, range, op, deadLetter && transfer === true),
        (r) => ({ deleted: r.deleted, cancelled: r.cancelled }),
      );
    },
  );

  // Bulk message actions share the purge's progress stream and cancel switch:
  // the status bar shows one long-running operation per tab at a time.
  handle(
    'broker:messageAction',
    (e, sessionId: string, req: MessageActionRequest): Promise<MessageActionResult> => {
      checkTransfer(sessionId, req.transfer);
      // Every action changes messages (a move sends copies, then deletes): one rule.
      const p = writer(sessionId, 'change');
      const caps = p.info().capabilities;
      if (req.action === 'move' && (!caps.actions.move || !req.destination)) {
        throw new Error(req.destination ? 'This broker can’t move messages: send copies, then delete them.' : 'Moving messages needs a destination.');
      }
      // Changes a broker can't make are refused, never dropped.
      const changes = req.resubmit && (req.resubmit.newMessageIds || (req.resubmit.edits?.length ?? 0) > 0);
      if (changes && ((req.action !== 'resubmit' && req.action !== 'move') || !caps.resubmitEdits)) {
        throw new Error('This broker resubmits dead letters as they are: send copies to change them.');
      }
      return runOperation(
        e.sender,
        sessionId,
        (_session, op) => p.runMessageAction(req, op),
        (r) => ({ deleted: r.done, cancelled: r.cancelled }),
      );
    },
  );

  listen('broker:operation:cancel', (_e, sessionId: string) => {
    cancelSessionOperation(sessionId);
  });

  handle('broker:sendMessage', (_e, sessionId: string, req: SendMessageRequest) =>
    writer(sessionId, 'send').sendMessage(req),
  );
  handle('broker:scheduleMessage', (_e, sessionId: string, req: SendMessageRequest, at: unknown) => {
    const p = writer(sessionId, 'send');
    if (!p.info().capabilities.schedule || !p.scheduleMessage) throw new BrokerError('This broker can’t schedule a message.', 'refused');
    const when = typeof at === 'string' ? new Date(at) : new Date(NaN);
    if (Number.isNaN(when.getTime())) throw new Error('Invalid scheduled time.');
    return p.scheduleMessage(req, when);
  });
  handle(
    'broker:sendMessages',
    (_e, sessionId: string, destination: EntityId, messages: Omit<SendMessageRequest, 'destination'>[]) =>
      writer(sessionId, 'send').sendMessages(destination, messages),
  );

  handle('broker:getEntityConfig', (_e, sessionId: string, id: EntityId) =>
    provider(sessionId).getEntityConfig(id),
  );
  handle('broker:createEntity', (_e, sessionId: string, config: EntityConfig) =>
    writer(sessionId, 'manage').createEntity(config),
  );
  handle('broker:updateEntity', (_e, sessionId: string, config: EntityConfig) =>
    writer(sessionId, 'manage').updateEntity(config),
  );
  handle(
    'broker:changePinnedQueues',
    async (_e, sessionId: string, change: { add?: unknown; remove?: unknown }, savedId: unknown) => {
      const p = provider(sessionId);
      if (!p.changePinnedQueues) throw new Error('This connection lists its queues itself.');
      const { nodes, entries } = await p.changePinnedQueues({
        add: typeof change?.add === 'string' ? change.add : undefined,
        remove: typeof change?.remove === 'string' ? change.remove : undefined,
      });
      // Kept with the saved connection: the next connection shows them too.
      if (typeof savedId === 'string') await connectionsStore.updatePinnedQueues(savedId, entries);
      return nodes;
    },
  );
  handle('broker:getRates', (_e, sessionId: string, id: EntityId, periodSeconds: unknown) => {
    const p = provider(sessionId);
    if (!p.getRates) throw new Error('This broker doesn’t count its traffic per queue.');
    // Ten minutes to a day.
    const period = typeof periodSeconds === 'number' && Number.isFinite(periodSeconds) ? Math.min(86_400, Math.max(600, periodSeconds)) : 600;
    return p.getRates(id, period);
  });
  handle('broker:deleteEntity', (_e, sessionId: string, id: EntityId) =>
    writer(sessionId, 'manage').deleteEntity(id),
  );
  handle('broker:listRules', (_e, sessionId: string, subscription: EntityId) =>
    provider(sessionId).listRules(subscription),
  );
  handle('broker:createRule', (_e, sessionId: string, subscription: EntityId, rule: RuleInfo) =>
    writer(sessionId, 'manage').createRule(subscription, rule),
  );
  handle('broker:updateRule', (_e, sessionId: string, subscription: EntityId, rule: RuleInfo) =>
    writer(sessionId, 'manage').updateRule(subscription, rule),
  );
  handle('broker:deleteRule', (_e, sessionId: string, subscription: EntityId, ruleName: string) =>
    writer(sessionId, 'manage').deleteRule(subscription, ruleName),
  );
  handle('broker:listBindings', (_e, sessionId: string, entity: EntityId) =>
    provider(sessionId).listBindings(entity),
  );
  handle('broker:createBinding', (_e, sessionId: string, binding: Omit<BindingInfo, 'key'>) =>
    writer(sessionId, 'manage').createBinding(binding),
  );
  handle('broker:deleteBinding', (_e, sessionId: string, binding: BindingInfo) =>
    writer(sessionId, 'manage').deleteBinding(binding),
  );
  handle('broker:exportNamespace', (_e, sessionId: string) => provider(sessionId).exportNamespace());
  handle('broker:importNamespace', (_e, sessionId: string, data: ConfigExport) =>
    writer(sessionId, 'manage').importNamespace(data),
  );
}
