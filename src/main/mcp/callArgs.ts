// What an assistant asked with, for the activity's "Asked with": the tool's
// arguments as JSON, with message content left out (bodies replaced by their
// length, application property values by "…"). Kept for the time of the call
// (AsyncLocalStorage), so tools.ts and changes.ts log them without every tool
// passing them along.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const current = new AsyncLocalStorage<unknown>();

/** Longest arguments kept in the log. */
const ARGS_MAX = 2_000;

/** Every tool registered on `server` from now on keeps its arguments for the time of its call. */
export function keepArgs(server: McpServer): void {
  const register = server.registerTool.bind(server) as (...a: unknown[]) => unknown;
  (server as unknown as { registerTool: (...a: unknown[]) => unknown }).registerTool = (...a: unknown[]) => {
    const handler = a[a.length - 1] as (...h: unknown[]) => unknown;
    // The handler gets (args, extra), or (extra) alone for a tool without arguments.
    const kept = (...h: unknown[]): unknown => current.run(h.length > 1 ? h[0] : undefined, () => handler(...h));
    return register(...a.slice(0, -1), kept);
  };
}

/** Message content out of a value: bodies by their length, property values hidden. */
function withoutContent(value: unknown, key?: string): unknown {
  if (typeof value === 'string' && (key === 'body' || key === 'bodyBase64')) {
    return `(${value.length.toLocaleString('en')} character${value.length === 1 ? '' : 's'})`;
  }
  if (key === 'applicationProperties' && value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).map((k) => [k, '…']));
  }
  if (Array.isArray(value)) return value.map((v) => withoutContent(v));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutContent(v, k)]));
  }
  return value;
}

/** The current call's arguments, as the activity keeps them; undefined outside a call or without arguments. */
export function loggedArgs(): string | undefined {
  const args = current.getStore();
  if (args === undefined || (typeof args === 'object' && args !== null && Object.keys(args).length === 0)) return undefined;
  let text: string;
  try {
    text = JSON.stringify(withoutContent(args), null, 2);
  } catch {
    return undefined;
  }
  return text.length > ARGS_MAX ? `${text.slice(0, ARGS_MAX)}\n…` : text;
}
