import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { LocalBrokerStatus, LocalEmulatorInfo, LocalSetupProgress } from '../../shared/types';
import { useOptionalLogger } from './useLogger';
import { useErrors } from './useErrors';
import { useNotify } from './useNotify';
import { track } from '../telemetry';
import { FEATURE_LOCAL_BROKERS } from '../../shared/features';
import { electronAPI } from '../electronApi';

export type LocalAction = 'start' | 'stop' | 'restart' | 'empty' | 'recopy';

/** Local brokers as the whole window sees them: statuses, setups, and the dialogs about them. */
export interface LocalBrokersState {
  /** Whether this build carries the emulator; null until known. */
  emulator: LocalEmulatorInfo | null;
  status: (id: string) => LocalBrokerStatus;
  /** How the setting up of a new broker goes, while it runs (and its error after). */
  setup: (id: string) => LocalSetupProgress | undefined;
  /** How many run now. */
  runningCount: number;
  /** Starts, stops, restarts, empties or copies again; logs the outcome, never throws. */
  act: (id: string, label: string, action: LocalAction) => Promise<boolean>;
  /**
   * Moves a broker to another port (its port was taken), then starts it unless `start`
   * is false (the caller connects, which starts it); logs a failure, never throws.
   */
  movePort: (id: string, label: string, port: number, options?: { start?: boolean }) => Promise<boolean>;
  /**
   * Calls `listener` each time a broker runs again after being stopped, crashed or
   * restarted: the tabs on it connect again. Not while it is emptied or copied again,
   * whose callers connect once its entities are back. Returns the unsubscribe.
   */
  onStarted: (listener: (id: string) => void) => () => void;
  copyConnectionString: (id: string, label: string, keyName?: string) => Promise<void>;
  /** The dialogs, opened from the start page, the + menu, a card or the Namespace menu. */
  createOpen: boolean;
  openCreate: () => void;
  closeCreate: () => void;
  settingsId: string | null;
  openSettings: (id: string) => void;
  closeSettings: () => void;
  logId: string | null;
  openLog: (id: string) => void;
  closeLog: () => void;
}

const STOPPED = (id: string): LocalBrokerStatus => ({ id, state: 'stopped' });

const DONE: Record<LocalAction, string> = {
  start: 'Started',
  stop: 'Stopped',
  restart: 'Restarted',
  empty: 'Emptied',
  recopy: 'Copied again',
};

export function useLocalBrokersState(): LocalBrokersState {
  const { log } = useOptionalLogger();
  const { report } = useErrors();
  const { resolved, done } = useNotify();
  // A build without local brokers has no emulator, and registers none of their calls.
  const [emulator, setEmulator] = useState<LocalEmulatorInfo | null>(FEATURE_LOCAL_BROKERS ? null : { available: false });
  const [statuses, setStatuses] = useState<Record<string, LocalBrokerStatus>>({});
  const [setups, setSetups] = useState<Record<string, LocalSetupProgress>>({});
  const [createOpen, setCreateOpen] = useState(false);
  const [settingsId, setSettingsId] = useState<string | null>(null);
  const [logId, setLogId] = useState<string | null>(null);
  // The last state seen of each broker, to tell when one runs again.
  const lastStates = useRef(new Map<string, LocalBrokerStatus['state']>());
  // Emptied or copied again right now: it restarts before its entities are back.
  const rebuilding = useRef(new Set<string>());
  const startedListeners = useRef(new Set<(id: string) => void>());

  useEffect(() => {
    if (!FEATURE_LOCAL_BROKERS) return;
    void electronAPI.getLocalEmulator().then(setEmulator, () => setEmulator({ available: false }));
    void electronAPI.listLocalStatuses().then(
      (list) => {
        for (const s of list) if (!lastStates.current.has(s.id)) lastStates.current.set(s.id, s.state);
        setStatuses((prev) => ({ ...Object.fromEntries(list.map((s) => [s.id, s])), ...prev }));
      },
      () => undefined,
    );
    const offStatus = electronAPI.onLocalStatus((s) => {
      setStatuses((prev) => ({ ...prev, [s.id]: s }));
      if (s.state === 'failed' && s.problem) track('local_broker_failed', { problem: s.problem.kind });
      const last = lastStates.current.get(s.id);
      lastStates.current.set(s.id, s.state);
      if (s.state === 'running' && last !== undefined && last !== 'running' && !rebuilding.current.has(s.id)) {
        for (const listener of startedListeners.current) listener(s.id);
      }
    });
    const offSetup = electronAPI.onLocalSetup((p) => setSetups((prev) => ({ ...prev, [p.id]: p })));
    return () => {
      offStatus();
      offSetup();
    };
  }, []);

  const status = useCallback((id: string) => statuses[id] ?? STOPPED(id), [statuses]);
  const setup = useCallback((id: string) => setups[id], [setups]);

  const act = useCallback(
    async (id: string, label: string, action: LocalAction): Promise<boolean> => {
      const call = {
        start: electronAPI.startLocalBroker,
        stop: electronAPI.stopLocalBroker,
        restart: electronAPI.restartLocalBroker,
        empty: electronAPI.emptyLocalBroker,
        recopy: electronAPI.recopyLocalBroker,
      }[action];
      const rebuild = action === 'empty' || action === 'recopy';
      if (rebuild) rebuilding.current.add(id);
      try {
        await call(id);
        // It worked this time: the toast of an earlier failure would still say it didn't.
        resolved(`Couldn’t ${action} ${label}`);
        // Emptied or copied again: its tabs read the new contents (their restart was passed over).
        if (rebuild) for (const listener of startedListeners.current) listener(id);
        log({ level: 'success', source: 'local', message: `${DONE[action]} ${label}` });
        track('local_broker_action', { action });
        return true;
      } catch (e) {
        // Starting, stopping or restarting again is safe; emptying or copying again is asked for.
        const again = action === 'start' || action === 'stop' || action === 'restart';
        report(e, {
          source: 'local',
          message: `${label}: ${action} failed`,
          toast: { title: `Couldn’t ${action} ${label}`, retry: again ? () => void actRef.current(id, label, action) : undefined },
        });
        return false;
      } finally {
        if (rebuild) rebuilding.current.delete(id);
      }
    },
    [log, report, resolved],
  );
  const actRef = useRef(act);
  actRef.current = act;

  const movePort = useCallback(
    async (id: string, label: string, port: number, options?: { start?: boolean }): Promise<boolean> => {
      try {
        // Main tells the window its list changed: cards and tabs show the new port.
        await electronAPI.updateLocalBroker(id, { port });
      } catch (e) {
        report(e, { source: 'local', message: `${label}: moving to port ${port} failed`, toast: { title: `Couldn’t move ${label} to port ${port}` } });
        return false;
      }
      return options?.start === false ? true : act(id, label, 'start');
    },
    [act, report],
  );

  const onStarted = useCallback((listener: (id: string) => void) => {
    startedListeners.current.add(listener);
    return () => {
      startedListeners.current.delete(listener);
    };
  }, []);

  const copyConnectionString = useCallback(
    async (id: string, label: string, keyName?: string) => {
      try {
        await electronAPI.copyLocalConnectionString(id, keyName);
        log({ level: 'success', source: 'local', message: `Copied the connection string of ${label}${keyName ? ` (${keyName})` : ''}` });
        done('Connection string copied', `${label}${keyName ? `, key ${keyName}` : ''}`);
      } catch (e) {
        report(e, { source: 'local', message: 'Could not copy the connection string', toast: { title: 'Couldn’t copy the connection string' } });
      }
    },
    [log, report, done],
  );

  const runningCount = Object.values(statuses).filter((s) => s.state === 'running').length;
  // Stable, so effects can close the settings page.
  const closeSettings = useCallback(() => setSettingsId(null), []);

  return useMemo(
    () => ({
      emulator,
      status,
      setup,
      runningCount,
      act,
      movePort,
      onStarted,
      copyConnectionString,
      createOpen,
      openCreate: () => setCreateOpen(true),
      closeCreate: () => setCreateOpen(false),
      settingsId,
      openSettings: setSettingsId,
      closeSettings,
      logId,
      openLog: setLogId,
      closeLog: () => setLogId(null),
    }),
    [emulator, status, setup, runningCount, act, movePort, onStarted, copyConnectionString, createOpen, settingsId, closeSettings, logId],
  );
}

export const LocalBrokersContext = createContext<LocalBrokersState | null>(null);

export function useLocalBrokers(): LocalBrokersState {
  const value = useContext(LocalBrokersContext);
  if (!value) throw new Error('useLocalBrokers needs LocalBrokersContext');
  return value;
}
