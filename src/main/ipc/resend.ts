// Copies sent to another saved connection than the tab's (Resend…, "Another
// connection": a production case reproduced on a local broker, say). Pro, in
// builds with accounts. The connection is opened for the call and closed
// after; its secret stays here.
import { handle } from './handle';
import { connectionsStore } from '../services/ConnectionsStore';
import { createProvider } from '../brokers/registry';
import { messagingSecretOf } from '../storage/accountQueues';
import type { BrokerProvider } from '../brokers/provider';
import { localBrokers } from '../brokers/local/LocalBrokers';
import { requirePro } from '../account/account';
import { FEATURE_LOCAL_BROKERS } from '../../shared/features';
import { allows, lockedMessage } from '../../shared/environmentRules';
import { BrokerError } from '../brokers/engine/errors';
import type { EntityKind, OtherDestinations, SendMessageRequest, SendMessagesResult } from '../../shared/types';

const FEATURE = 'Copies to another connection';
/** Listed at most, per section: the rest can be typed. */
const MAX_LISTED = 2000;
const MAX_MESSAGES = 10_000;

/** A saved broker connection opened for one call, then closed (Resend…, and GraphQL's bridges). */
export async function withConnection<T>(id: string, work: (provider: BrokerProvider) => Promise<T>): Promise<T> {
  const local = FEATURE_LOCAL_BROKERS ? connectionsStore.localBroker(id) : null;
  if (local && !localBrokers.isRunning(id)) {
    throw new Error(`"${local.label}" is a local broker that isn't running: start it first.`);
  }
  // A storage account's copies go to its queues (decision 2A).
  const secret = messagingSecretOf(await connectionsStore.secretFor(id));
  const provider = createProvider(secret.broker);
  try {
    await provider.connect(secret);
    return await work(provider);
  } finally {
    await provider.dispose().catch(() => undefined);
  }
}

function connectionId(id: unknown): string {
  if (typeof id !== 'string' || id === '') throw new Error('Invalid connection.');
  return id;
}

/** A connection's sendable entities, by section. */
export async function destinationsOf(provider: BrokerProvider): Promise<OtherDestinations> {
  const info = provider.info();
  const groups: OtherDestinations['groups'] = [];
  for (const section of info.sections) {
    const names: string[] = [];
    for await (const batch of provider.streamEntities(section.kind)) {
      for (const node of batch) if (node.sendable && names.length < MAX_LISTED) names.push(node.name);
    }
    groups.push({ kind: section.kind, label: section.label, names });
  }
  return { broker: provider.kind, groups };
}

export function registerResendIpc(): void {
  handle('resend:destinations', async (_e, id: unknown): Promise<OtherDestinations> => {
    requirePro(FEATURE);
    return withConnection(connectionId(id), destinationsOf);
  });

  handle(
    'resend:send',
    async (_e, id: unknown, kind: unknown, name: unknown, messages: unknown): Promise<SendMessagesResult> => {
      requirePro(FEATURE);
      if (typeof kind !== 'string' || typeof name !== 'string' || name.trim() === '') throw new Error('Invalid destination.');
      if (!Array.isArray(messages) || messages.length > MAX_MESSAGES) throw new Error('Invalid messages.');
      // The destination connection's environment decides, not the tab's (Settings › Environments).
      const target = connectionId(id);
      const { rules, environment } = connectionsStore.rulesFor(target);
      if (!allows(rules.allow, 'send')) throw new BrokerError(lockedMessage(environment?.name), 'refused');
      return withConnection(target, async (provider) => {
        const destination = provider.resolveEntity(kind as EntityKind, name.trim());
        return provider.sendMessages(destination, messages as Omit<SendMessageRequest, 'destination'>[]);
      });
    },
  );
}
