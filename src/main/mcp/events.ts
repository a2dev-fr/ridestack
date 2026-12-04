// Something the window shows about AI assistants changed (an unlock, a
// request, a change waiting for the user, the pause): server.ts sends the
// status again. Its own module so the others don't import the server.
const listeners = new Set<() => void>();

export function notifyMcp(): void {
  for (const listener of listeners) listener();
}

export function onMcpNotify(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
