import { useCallback, useEffect, useState } from 'react';
import type {
  ConnectionDetails,
  ConnectionEnvironment,
  ConnectionEnvironmentInput,
  ConnectionMetaPatch,
  EnvironmentRules,
  SavedConnection,
  SavedConnectionInput,
} from '../../shared/types';
import { electronAPI } from '../electronApi';
import { DEFAULT_RULES } from '../../shared/environmentRules';

export interface SavedConnectionsState {
  connections: SavedConnection[];
  /** PROD first, then the environments the user created. */
  environments: ConnectionEnvironment[];
  /** The rules of saved connections without an environment, and of connections used once. */
  untagged: EnvironmentRules;
  loading: boolean;
  /** Reading the saved connections failed (the list is then empty, not "no connections"). */
  error: string | null;
  refresh: () => Promise<void>;
  save: (input: SavedConnectionInput) => Promise<SavedConnection>;
  /** Pin, tag or last entity: shown at once, then saved (a failure reloads the list). */
  updateMeta: (id: string, patch: ConnectionMetaPatch) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** What can be shown of a saved connection's secret, to edit it (no key, no password). */
  details: (id: string) => Promise<ConnectionDetails>;
  saveEnvironment: (input: ConnectionEnvironmentInput) => Promise<ConnectionEnvironment>;
  /** Connections tagged with it lose the tag. */
  removeEnvironment: (id: string) => Promise<void>;
  saveUntagged: (rules: EnvironmentRules) => Promise<void>;
}

const details = (id: string): Promise<ConnectionDetails> => electronAPI.getConnectionDetails(id);

export function useSavedConnections(): SavedConnectionsState {
  const [connections, setConnections] = useState<SavedConnection[]>([]);
  const [environments, setEnvironments] = useState<ConnectionEnvironment[]>([]);
  const [untagged, setUntagged] = useState<EnvironmentRules>(DEFAULT_RULES);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [list, envs, rules] = await Promise.all([
        electronAPI.listConnections(),
        electronAPI.listEnvironments(),
        electronAPI.getUntaggedRules(),
      ]);
      setConnections(list);
      setEnvironments(envs);
      setUntagged(rules);
      setError(null);
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = useCallback(
    async (input: SavedConnectionInput) => {
      const created = await electronAPI.saveConnection(input);
      await refresh();
      return created;
    },
    [refresh],
  );

  const updateMeta = useCallback(
    async (id: string, patch: ConnectionMetaPatch) => {
      setConnections((list) =>
        list.map((c) => {
          if (c.id !== id) return c;
          const next = { ...c };
          if (patch.pinned !== undefined) next.pinned = patch.pinned;
          if (patch.environment !== undefined) next.environment = patch.environment ?? undefined;
          if (patch.lastEntity !== undefined) next.lastEntity = patch.lastEntity ?? undefined;
          return next;
        }),
      );
      try {
        await electronAPI.updateConnectionMeta(id, patch);
      } catch (e) {
        await refresh();
        throw e;
      }
    },
    [refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      await electronAPI.deleteConnection(id);
      await refresh();
    },
    [refresh],
  );

  const saveEnvironment = useCallback(
    async (input: ConnectionEnvironmentInput) => {
      const saved = await electronAPI.saveEnvironment(input);
      setEnvironments(await electronAPI.listEnvironments());
      return saved;
    },
    [],
  );

  const removeEnvironment = useCallback(
    async (id: string) => {
      await electronAPI.deleteEnvironment(id);
      await refresh();
    },
    [refresh],
  );

  const saveUntagged = useCallback(async (rules: EnvironmentRules) => {
    setUntagged(await electronAPI.saveUntaggedRules(rules));
  }, []);

  return {
    connections,
    environments,
    untagged,
    loading,
    error,
    refresh,
    save,
    updateMeta,
    remove,
    details,
    saveEnvironment,
    removeEnvironment,
    saveUntagged,
  };
}
