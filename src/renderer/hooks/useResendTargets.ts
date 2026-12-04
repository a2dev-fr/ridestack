import { createContext, useCallback, useContext, useMemo } from 'react';
import type {
  ConnectionEnvironment,
  EntityKind,
  EnvironmentRules,
  OtherDestinations,
  SavedConnection,
  SendMessageRequest,
  SendMessagesResult,
} from '../../shared/types';
import { electronAPI } from '../electronApi';
import { allows } from '../../shared/environmentRules';
import { useOptionalLogger } from './useLogger';

/** Where a tab's Resend can send copies besides its own connection (Pro). */
export interface ResendTargets {
  /** The other saved connections whose environment allows sending (Settings › Environments). */
  connections: SavedConnection[];
  environments: ConnectionEnvironment[];
  listDestinations: (connectionId: string) => Promise<OtherDestinations>;
  send: (
    connectionId: string,
    kind: EntityKind,
    name: string,
    messages: Omit<SendMessageRequest, 'destination'>[],
  ) => Promise<SendMessagesResult>;
}

/** Provided by each ConnectionWorkspace; null outside a tab. */
export const ResendTargetsContext = createContext<ResendTargets | null>(null);

export function useResendTargets(): ResendTargets | null {
  return useContext(ResendTargetsContext);
}

/**
 * A tab's targets: every saved connection but its own, less those whose
 * environment (or "No environment", `untagged`) locks sending; main refuses
 * them too.
 */
export function useResendTargetsOf(
  connections: SavedConnection[],
  environments: ConnectionEnvironment[],
  ownId: string | null | undefined,
  untagged: EnvironmentRules,
): ResendTargets {
  const { log } = useOptionalLogger();
  const listDestinations = useCallback((id: string) => electronAPI.listOtherDestinations(id), []);
  const send = useCallback<ResendTargets['send']>(
    async (id, kind, name, messages) => {
      const label = connections.find((c) => c.id === id)?.label ?? 'another connection';
      const result = await electronAPI.sendToConnection(id, kind, name, messages);
      log({
        level: result.error ? 'error' : 'success',
        source: 'broker',
        message: result.error
          ? `Sent ${result.sent} of ${messages.length} copies to "${name}" on ${label}, then failed`
          : `Sent ${result.sent === 1 ? '1 copy' : `${result.sent} copies`} to "${name}" on ${label}`,
        detail: result.error,
      });
      return result;
    },
    [connections, log],
  );
  return useMemo(
    () => ({
      connections: connections.filter((c) => {
        if (c.id === ownId || c.unreadable) return false;
        const env = environments.find((e) => e.id === c.environment);
        return allows((env ?? untagged).allow, 'send');
      }),
      environments,
      listDestinations,
      send,
    }),
    [connections, environments, ownId, untagged, listDestinations, send],
  );
}
