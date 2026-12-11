import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AppErrorDto } from '../../shared/errors';

export type LogLevel = 'info' | 'success' | 'warn' | 'error';

export interface LogEntry {
  id: number;
  ts: number;
  level: LogLevel;
  source: string;
  message: string;
  detail?: string;
  /** The error behind an error line, classified (useErrors). */
  error?: AppErrorDto;
}

export interface LoggerApi {
  entries: LogEntry[];
  log: (entry: Omit<LogEntry, 'id' | 'ts'>) => void;
  clear: () => void;
}

const MAX_ENTRIES = 1000;

const LoggerContext = createContext<LoggerApi | null>(null);

export function LoggerProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const idRef = useRef(0);

  const log = useCallback((entry: Omit<LogEntry, 'id' | 'ts'>) => {
    const next: LogEntry = {
      ...entry,
      id: ++idRef.current,
      ts: Date.now(),
    };
    setEntries((prev) => {
      const arr = prev.length >= MAX_ENTRIES ? prev.slice(prev.length - MAX_ENTRIES + 1) : prev;
      return [...arr, next];
    });
  }, []);

  const clear = useCallback(() => {
    setEntries([]);
  }, []);

  const value = useMemo<LoggerApi>(() => ({ entries, log, clear }), [entries, log, clear]);

  return createElement(LoggerContext.Provider, { value }, children);
}

export function useLogger(): LoggerApi {
  const ctx = useContext(LoggerContext);
  if (!ctx) throw new Error('useLogger must be used inside <LoggerProvider>');
  return ctx;
}

// Stable no-op logger for hooks that may be used outside the provider during
// initialization. Returns the real logger when inside the provider.
export function useOptionalLogger(): Pick<LoggerApi, 'log'> {
  const ctx = useContext(LoggerContext);
  return ctx ?? { log: () => undefined };
}
