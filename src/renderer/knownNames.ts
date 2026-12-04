// The names the window knows (connections, endpoints, entities of the open tabs):
// what an error report masks before it leaves the computer (src/shared/redact.ts).
// Sources register a getter, read only when a report is made.
import type { KnownName } from '../shared/redact';

const sources = new Map<symbol, () => KnownName[]>();

/** Adds a source of names (a tab's entities, the saved connections); returns the way to remove it. */
export function registerNames(get: () => KnownName[]): () => void {
  const key = Symbol('names');
  sources.set(key, get);
  return () => {
    sources.delete(key);
  };
}

/** Every name the window knows now. */
export function knownNames(): KnownName[] {
  const out: KnownName[] = [];
  for (const get of sources.values()) {
    try {
      out.push(...get());
    } catch {
      // A source gone meanwhile: the others still count.
    }
  }
  return out;
}

/** The host of an endpoint: "acme.servicebus.windows.net" from "sb://acme.servicebus.windows.net/" or "rabbit.local:5671". */
export function hostOf(endpoint: string | undefined | null): string | undefined {
  if (!endpoint) return undefined;
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/\s]*@)?([^:/?#\s]+)/i.exec(endpoint.trim());
  return m?.[1] || undefined;
}
