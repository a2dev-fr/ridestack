import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type {
  McpAccessChoice,
  McpClientConfig,
  McpConfigClient,
  McpAccessRequest,
  McpActivityEntry,
  ConnectionEnvironment,
  McpConnectionAccess,
  McpEnvironmentAccess,
  McpEnvironmentPolicy,
  McpOptions,
  McpStatus,
  McpTestResult,
  SavedConnection,
  StandbyAddResult,
} from '../../shared/types';
import { track } from '../telemetry';
import { FEATURE_AI } from '../../shared/features';
import { electronAPI } from '../electronApi';

/** Entries kept in the window; the full log stays in main (30 days). */
const ACTIVITY_SHOWN = 200;

/** The unlock dialog: which connection, and the request that led to it, if any. */
export interface UnlockTarget {
  connectionId: string;
  request?: McpAccessRequest;
}

export interface McpState {
  /** Null until main answered. */
  status: McpStatus | null;
  /** Newest first. */
  activity: McpActivityEntry[];
  setEnabled: (enabled: boolean) => Promise<void>;
  clearActivity: () => Promise<void>;
  /** Each saved connection's access, by connection id. */
  access: Record<string, McpConnectionAccess>;
  setAccess: (connectionId: string, choice: McpAccessChoice) => Promise<void>;
  /** The last failure of an action. */
  error: string | null;
  /** Opens a locked connection, read-only; `minutes` null: until Ridestack closes. */
  unlock: (connectionId: string, minutes: number | null, content: boolean) => Promise<void>;
  lock: (connectionId: string) => Promise<void>;
  dismissRequest: (requestId: string) => Promise<void>;
  /** Answers the change waiting; throws what main refused (a name mistyped). */
  answerChange: (changeId: string, answer: { allow: boolean; typedName?: string; standing?: boolean }) => Promise<void>;
  /** Pauses assistants for `minutes`; null resumes. */
  pause: (minutes: number | null) => Promise<void>;
  /** Stop all AI access (the setting goes Off). */
  stopAll: () => Promise<void>;
  clientConfig: (client: McpConfigClient) => Promise<McpClientConfig>;
  addToClient: (client: McpConfigClient) => Promise<McpClientConfig>;
  /** Each environment's policy, then the connections without one. */
  policies: McpEnvironmentPolicy[];
  /** Sets an environment's policy ('default': back to its default). */
  setEnvironmentAccess: (environmentId: string, access: McpEnvironmentAccess | 'default') => Promise<void>;
  setOptions: (options: Partial<McpOptions>) => Promise<void>;
  /** Starts the relay as an assistant would. */
  test: () => Promise<McpTestResult>;
  /** The whole log kept by main (30 days), newest first. */
  allActivity: () => Promise<McpActivityEntry[]>;
  /** The unlock dialog shown, if any. */
  unlocking: UnlockTarget | null;
  showUnlock: (target: UnlockTarget) => void;
  closeUnlock: () => void;
  /** The assistant on standby: an action that answers with the status (its failure kept in `error`). */
  standbyAct: (call: (api: typeof electronAPI) => Promise<McpStatus>) => Promise<void>;
  addToClaudeCode: () => Promise<StandbyAddResult>;
}

function byId(list: McpConnectionAccess[]): Record<string, McpConnectionAccess> {
  return Object.fromEntries(list.map((a) => [a.id, a]));
}

function messageOf(e: unknown): string {
  return (e as Error)?.message ?? String(e);
}

/**
 * Ridestack's MCP server for AI assistants: status, on/off, each connection's
 * access, unlocks, requests and changes waiting, and the activity log.
 * Mounted once by App with the saved connections (access follows their
 * environments); components read it with useMcpState().
 */
export function useMcp(connections: SavedConnection[], environments: ConnectionEnvironment[]): McpState {
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [activity, setActivity] = useState<McpActivityEntry[]>([]);
  const [access, setAccessState] = useState<Record<string, McpConnectionAccess>>({});
  const [error, setError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState<UnlockTarget | null>(null);
  const [policies, setPolicies] = useState<McpEnvironmentPolicy[]>([]);
  // Bumped when an environment's policy changes: every connection that follows it changes too.
  const [policyVersion, setPolicyVersion] = useState(0);

  // Unlocks change what a connection allows: read access again when they do.
  const unlockKey = (status?.unlocks ?? []).map((u) => `${u.connectionId}:${u.until}:${u.content}`).join('|');

  // Access depends on the connections' environments and names: read it again when they change.
  useEffect(() => {
    // A build without AI assistants registers none of their calls.
    if (!FEATURE_AI) return;
    let alive = true;
    electronAPI.listMcpAccess().then(
      (list) => alive && setAccessState(byId(list)),
      () => undefined,
    );
    electronAPI.listMcpEnvironmentAccess().then(
      (list) => alive && setPolicies(list),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [connections, environments, unlockKey, policyVersion]);

  const setEnvironmentAccess = useCallback(async (environmentId: string, value: McpEnvironmentAccess | 'default') => {
    setError(null);
    try {
      setPolicies(await electronAPI.setMcpEnvironmentAccess(environmentId, value));
      setPolicyVersion((v) => v + 1);
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  const setAccess = useCallback(async (connectionId: string, choice: McpAccessChoice) => {
    setError(null);
    try {
      setAccessState(byId(await electronAPI.setMcpAccess(connectionId, choice)));
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  useEffect(() => {
    if (!FEATURE_AI) return;
    let alive = true;
    const offStatus = electronAPI.onMcpStatus((s) => setStatus(s));
    const offActivity = electronAPI.onMcpActivity((entry) => {
      setActivity((prev) => [entry, ...prev].slice(0, ACTIVITY_SHOWN));
      // An assistant's request, by its kind only: never names or content (the user's own unlocks and pauses aren't counted).
      if (!entry.byUser) track('ai_tool_called', { tool: entry.tool, result: entry.result });
    });
    electronAPI.getMcpStatus().then(
      (s) => alive && setStatus(s),
      (e: unknown) => alive && setError(messageOf(e)),
    );
    electronAPI.listMcpActivity().then(
      (list) => alive && setActivity(list.slice(0, ACTIVITY_SHOWN)),
      () => undefined,
    );
    return () => {
      alive = false;
      offStatus();
      offActivity();
    };
  }, []);

  /** Runs an action that answers with the status; its failure is kept in `error`. */
  const act = useCallback(async (call: () => Promise<McpStatus>): Promise<void> => {
    setError(null);
    try {
      setStatus(await call());
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      await act(() => electronAPI.setMcpEnabled(enabled));
      track('ai_access_changed', { enabled: enabled ? 'on' : 'off' });
    },
    [act],
  );

  const clearActivity = useCallback(async () => {
    setError(null);
    try {
      await electronAPI.clearMcpActivity();
      setActivity([]);
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  const unlock = useCallback(
    (connectionId: string, minutes: number | null, content: boolean) => act(() => electronAPI.unlockMcp(connectionId, minutes, content)),
    [act],
  );
  const lock = useCallback((connectionId: string) => act(() => electronAPI.lockMcp(connectionId)), [act]);
  const dismissRequest = useCallback((requestId: string) => act(() => electronAPI.dismissMcpRequest(requestId)), [act]);
  // The dialog shows a refusal itself (a name mistyped): it is thrown, not kept.
  const answerChange = useCallback(
    async (changeId: string, answer: { allow: boolean; typedName?: string; standing?: boolean }) => {
      setStatus(await electronAPI.answerMcpChange(changeId, answer));
    },
    [],
  );
  const pause = useCallback((minutes: number | null) => act(() => electronAPI.pauseMcp(minutes)), [act]);
  const stopAll = useCallback(async () => {
    await act(() => electronAPI.stopMcp());
    track('ai_access_changed', { enabled: 'off' });
  }, [act]);
  const setOptions = useCallback((options: Partial<McpOptions>) => act(() => electronAPI.setMcpOptions(options)), [act]);
  const test = useCallback(() => electronAPI.testMcp(), []);
  const allActivity = useCallback(() => electronAPI.listMcpActivity(), []);
  const clientConfig = useCallback((client: McpConfigClient) => electronAPI.mcpClientConfig(client), []);
  const addToClient = useCallback((client: McpConfigClient) => electronAPI.addToMcpClient(client), []);
  const showUnlock = useCallback((target: UnlockTarget) => setUnlocking(target), []);
  const closeUnlock = useCallback(() => setUnlocking(null), []);
  const standbyAct = useCallback((call: (api: typeof electronAPI) => Promise<McpStatus>) => act(() => call(electronAPI)), [act]);
  const addToClaudeCode = useCallback(() => electronAPI.addToClaudeCode(), []);

  return useMemo(
    () => ({
      status,
      activity,
      setEnabled,
      clearActivity,
      access,
      setAccess,
      error,
      unlock,
      lock,
      dismissRequest,
      answerChange,
      pause,
      stopAll,
      clientConfig,
      addToClient,
      policies,
      setEnvironmentAccess,
      setOptions,
      test,
      allActivity,
      unlocking,
      showUnlock,
      closeUnlock,
      standbyAct,
      addToClaudeCode,
    }),
    [
      status,
      activity,
      setEnabled,
      clearActivity,
      access,
      setAccess,
      error,
      unlock,
      lock,
      dismissRequest,
      answerChange,
      pause,
      stopAll,
      clientConfig,
      addToClient,
      policies,
      setEnvironmentAccess,
      setOptions,
      test,
      allActivity,
      unlocking,
      showUnlock,
      closeUnlock,
      standbyAct,
      addToClaudeCode,
    ],
  );
}

const NO_MCP: McpState = {
  status: null,
  activity: [],
  setEnabled: async () => undefined,
  clearActivity: async () => undefined,
  access: {},
  setAccess: async () => undefined,
  error: null,
  unlock: async () => undefined,
  lock: async () => undefined,
  dismissRequest: async () => undefined,
  answerChange: async () => undefined,
  pause: async () => undefined,
  stopAll: async () => undefined,
  clientConfig: () => Promise.reject(new Error('AI assistants are not in this build.')),
  addToClient: () => Promise.reject(new Error('AI assistants are not in this build.')),
  policies: [],
  setEnvironmentAccess: async () => undefined,
  setOptions: async () => undefined,
  test: async () => ({ ok: false, message: 'AI assistants are not in this build.' }),
  allActivity: async () => [],
  unlocking: null,
  showUnlock: () => undefined,
  closeUnlock: () => undefined,
  standbyAct: async () => undefined,
  addToClaudeCode: () => Promise.reject(new Error('AI assistants are not in this build.')),
};

export const McpContext = createContext<McpState>(NO_MCP);

export function useMcpState(): McpState {
  return useContext(McpContext);
}

/** "Claude Desktop is working", "2 assistants connected", "No assistant connected". */
export function describeClients(status: McpStatus | null): string {
  const clients = status?.clients ?? [];
  const busy = clients.find((c) => c.busy > 0);
  if (busy) return `${busy.name} is working`;
  if (clients.length === 0) return 'No assistant connected';
  if (clients.length === 1) return `${clients[0].name} connected`;
  return `${clients.length} assistants connected`;
}

/** "52 min", "until closed". */
export function timeLeft(until: number | null, now = Date.now()): string {
  if (until === null) return 'until closed';
  const min = Math.max(1, Math.ceil((until - now) / 60_000));
  return min > 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`;
}

/** The time of day a pause or an unlock ends. */
export function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
