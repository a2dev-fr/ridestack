import type { BrokerSessionApi } from '../../shared/types';
import { electronAPI } from '../electronApi';

/**
 * The broker calls of one connection tab, its session id filled in:
 * `sessionApi(id).getEntity(entity)` is `electronAPI.getEntity(id, entity)`.
 */
export function sessionApi(sessionId: string): BrokerSessionApi {
  const api = electronAPI as unknown as Record<string, unknown>;
  return new Proxy({} as BrokerSessionApi, {
    get: (_target, method) => {
      const fn = typeof method === 'string' ? api[method] : undefined;
      // Only the API's own methods: anything else (e.g. `then`) stays undefined.
      if (typeof fn !== 'function') return undefined;
      return (...args: unknown[]) => (fn as (...a: unknown[]) => unknown)(sessionId, ...args);
    },
  });
}

/** A new connection tab's session id. */
export function newSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
