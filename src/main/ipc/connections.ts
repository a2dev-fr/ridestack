import { shell } from 'electron';
import { handle } from './handle';
import { connectionsStore } from '../services/ConnectionsStore';
import { connectSession, sessionOf } from '../brokers/session';
import { checkSecret, LOCAL_BROKERS_LATER, requireBrokerAvailable } from '../../shared/connections';
import { FEATURE_GRAPHQL, FEATURE_LOCAL_BROKERS, FEATURE_OTHER_BROKERS, FEATURE_SQL } from '../../shared/features';
import { draftSecret, forgetGraphqlConnection } from '../graphql/GraphqlService';
import { probeAmqp } from '../brokers/probe';
import { runCheck } from '../brokers/checks';
import { localBrokers } from '../brokers/local/LocalBrokers';
import { removeLocalBroker } from './local';
import { toMainError } from '../brokers/engine/errors';
import { isAllowLevel } from '../../shared/environmentRules';
import { composerStore } from '../services/ComposerStore';
import { forgetQueryDrafts } from '../sql/queryDrafts';
import type {
  ConnectionCheck,
  ConnectionCheckStep,
  ConnectionEnvironmentInput,
  ConnectionMetaPatch,
  ConnectionSecret,
  ConnectResult,
  EnvironmentRules,
  SavedConnectionInput,
} from '../../shared/types';

/** A tab that couldn't connect: the error's text, and the error itself, classified. */
function connectFailure(err: unknown): ConnectResult {
  const failure = toMainError(err, 'conn:connect').toDto();
  return { ok: false, error: failure.message, failure };
}

/** Connects a tab with a secret and says what the renderer needs to know. */
async function connectWith(sessionId: string, secret: ConnectionSecret, savedId?: string): Promise<ConnectResult> {
  const provider = await connectSession(sessionId, secret, savedId);
  return { ok: true, namespace: provider.displayName(), info: provider.info() };
}

export function registerConnectionsIpc(): void {
  handle('conn:list', () => connectionsStore.list());
  handle('conn:isEncrypted', () => connectionsStore.isEncrypted());
  handle('conn:details', (_e, id: string) => connectionsStore.details(id));
  handle('conn:save', (_e, input: SavedConnectionInput) => {
    // A GraphQL API from the gate: its secret is the draft main holds, never one from the window.
    if (FEATURE_GRAPHQL && typeof input?.graphqlDraft === 'string') {
      const { graphqlDraft, ...rest } = input;
      return connectionsStore.save({ ...rest, secret: draftSecret(graphqlDraft) });
    }
    if (input?.secret?.broker === 'graphql') throw new Error('A GraphQL API is saved from its gate.');
    return connectionsStore.save(input);
  });
  handle('conn:updateMeta', (_e, id: string, patch: ConnectionMetaPatch) => {
    connectionsStore.updateMeta(id, patch ?? {});
  });
  handle('conn:delete', async (_e, id: string) => {
    await removeLocalBroker(id);
    const gqlSecret = FEATURE_GRAPHQL ? await connectionsStore.secretFor(id).catch(() => null) : null;
    connectionsStore.delete(id);
    // Its recent messages and templates go with it.
    await composerStore.forget(`saved:${id}`).catch(() => undefined);
    if (FEATURE_SQL) await forgetQueryDrafts(id).catch(() => undefined);
    if (FEATURE_GRAPHQL) await forgetGraphqlConnection(id, gqlSecret?.broker === 'graphql' ? gqlSecret : undefined).catch(() => undefined);
  });
  handle('conn:listEnvironments', () => connectionsStore.environments());
  handle('conn:saveEnvironment', (_e, input: ConnectionEnvironmentInput) =>
    connectionsStore.saveEnvironment(input),
  );
  handle('conn:deleteEnvironment', (_e, id: string) => {
    connectionsStore.deleteEnvironment(id);
  });
  handle('conn:untaggedRules', () => connectionsStore.untaggedRules());
  handle('conn:saveUntaggedRules', (_e, rules: EnvironmentRules) => connectionsStore.saveUntaggedRules(rules));
  handle('conn:migrateLegacySafety', (_e, level: unknown) => {
    if (isAllowLevel(level)) connectionsStore.lowerAllLevels(level);
  });
  // Connects a tab (sessionId) by saved-connection id: secrets (SAS keys,
  // passwords) never reach the renderer, which only knows labels and
  // endpoints. Other tabs keep their own connections.
  handle('conn:connect', async (_e, id: string, sessionId: string): Promise<ConnectResult> => {
    try {
      // A local broker that isn't running starts first (in a build that has them).
      if (connectionsStore.localBroker(id)) {
        if (!FEATURE_LOCAL_BROKERS) throw new Error(LOCAL_BROKERS_LATER);
        await localBrokers.start(id);
      }
      const result = await connectWith(sessionId, await connectionsStore.secretFor(id), id);
      try {
        connectionsStore.markUsed(id);
      } catch {
        // Deleted meanwhile: the connection itself worked.
      }
      return result;
    } catch (err) {
      return connectFailure(err);
    }
  });
  // The tab's broker console, by the address its provider gives: never a URL from the page.
  handle('conn:openConsole', async (_e, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return;
    const url = sessionOf(sessionId).requireTarget().info().about?.console?.url;
    if (url && /^https?:\/\//i.test(url)) await shell.openExternal(url);
  });
  // Which broker answers at an AMQP address (start page): handshakes only.
  handle('conn:probe', (_e, amqpUrl: unknown) => {
    if (!FEATURE_OTHER_BROKERS) return { error: 'RabbitMQ, ActiveMQ and Artemis come in a later version of Ridestack.' };
    return typeof amqpUrl === 'string' ? probeAmqp(amqpUrl) : { error: 'No address given.' };
  });
  // One check of a connection being added or edited, before it is saved.
  handle('conn:check', async (_e, step: unknown, secret: unknown, savedId: unknown): Promise<ConnectionCheck> => {
    const valid: ConnectionCheckStep[] = ['login', 'messages', 'console', 'inventory'];
    const s = valid.find((x) => x === step) ?? 'login';
    try {
      const id = typeof savedId === 'string' ? savedId : undefined;
      const checked =
        secret == null && id ? await connectionsStore.secretFor(id) : await connectionsStore.secretWithSaved(id, checkSecret(secret));
      requireBrokerAvailable(checked.broker);
      return await runCheck(s, checked);
    } catch (err) {
      return { step: s, state: 'fail', title: 'Not checked yet', detail: (err as Error).message };
    }
  });
  // A tab's connection used once (e.g. a pasted connection string): kept by
  // the provider for this connection only, never written to disk.
  handle('conn:connectOnce', async (_e, secret: unknown, sessionId: string): Promise<ConnectResult> => {
    try {
      return await connectWith(sessionId, checkSecret(secret));
    } catch (err) {
      return connectFailure(err);
    }
  });
}
