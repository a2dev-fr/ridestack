// An assistant's MCP configuration as text: is Ridestack in it, and the text with Ridestack added.
// Pure (tests/clientConfig.test.mjs); clientConfigs.ts reads and writes the files.
//
// Two shapes: `mcpServers` (Claude Desktop, Cursor, Antigravity and its CLI: { command, args })
// and OpenCode's ({ type: 'local', command: [program, ...args] }: under mcp.servers in V2, right
// under mcp with `enabled` in V1). OpenCode's file may be JSONC: it is read with its comments,
// and written only when it has none (Ridestack would lose them).

export interface RelayCommand {
  command: string;
  args: string[];
}

export type ConfigShape = 'mcpServers' | 'opencode';

export interface ConfigState {
  added: boolean;
  otherCommand?: boolean;
  unreadable?: string;
}

const NAME = 'ridestack';

/** The name of the entry before the rename. */
const FORMER_NAME = 'busrider';

/** A file saved by Notepad may start with a byte order mark. */
function withoutBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** JSONC to JSON: comments and trailing commas out, strings kept as they are. */
export function stripJsonComments(text: string): { json: string; comments: boolean } {
  let out = '';
  let comments = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '/' && text[i + 1] === '/') {
      comments = true;
      while (i < text.length && text[i] !== '\n') i++;
    } else if (ch === '/' && text[i + 1] === '*') {
      comments = true;
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += ch;
      i++;
    }
  }
  // A comma before } or ] (outside strings: strings were copied whole above, so match carefully).
  return { json: removeTrailingCommas(out), comments };
}

function removeTrailingCommas(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === '}' || text[j] === ']') {
        i++;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

interface Parsed {
  config: Record<string, unknown>;
  comments: boolean;
}

function parse(text: string | undefined, shape: ConfigShape): Parsed {
  if (text === undefined || text.trim() === '') return { config: {}, comments: false };
  const raw = withoutBom(text);
  const { json, comments } = shape === 'opencode' ? stripJsonComments(raw) : { json: raw, comments: false };
  const value: unknown = JSON.parse(json);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('It doesn’t hold a JSON object.');
  return { config: value as Record<string, unknown>, comments };
}

const sameList = (a: unknown, b: string[]): boolean => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Where a file's servers are. OpenCode V2 keeps them under mcp.servers, V1 right under mcp (each
 * with a type): a file that already has servers says which; an empty one gets V2's, the current one.
 */
export type ServersPlace = 'mcpServers' | 'opencodeV1' | 'opencodeV2';

export function serversPlace(config: Record<string, unknown>, shape: ConfigShape): ServersPlace {
  if (shape === 'mcpServers') return 'mcpServers';
  const mcp = config.mcp;
  if (!isObject(mcp)) return 'opencodeV2';
  if (isObject(mcp.servers) && typeof mcp.servers.type !== 'string') return 'opencodeV2';
  return Object.values(mcp).some((v) => isObject(v) && typeof v.type === 'string') ? 'opencodeV1' : 'opencodeV2';
}

function serversOf(config: Record<string, unknown>, place: ServersPlace): Record<string, unknown> | undefined {
  if (place === 'mcpServers') return isObject(config.mcpServers) ? config.mcpServers : undefined;
  const mcp = config.mcp;
  if (!isObject(mcp)) return undefined;
  if (place === 'opencodeV1') return mcp;
  return isObject(mcp.servers) ? mcp.servers : undefined;
}

function same(entry: unknown, command: RelayCommand, place: ServersPlace): boolean {
  if (!isObject(entry)) return false;
  if (place === 'mcpServers') {
    return entry.command === command.command && sameList(entry.args ?? [], command.args) && entry.disabled !== true;
  }
  const on = place === 'opencodeV1' ? entry.enabled !== false : entry.disabled !== true;
  return entry.type === 'local' && on && sameList(entry.command, [command.command, ...command.args]);
}

/** Is Ridestack in the configuration, with this command (and on)? */
export function inspectConfig(text: string | undefined, command: RelayCommand, shape: ConfigShape = 'mcpServers'): ConfigState {
  let config: Record<string, unknown>;
  try {
    config = parse(text, shape).config;
  } catch (err) {
    return { added: false, unreadable: (err as Error).message };
  }
  const place = serversPlace(config, shape);
  const entry = serversOf(config, place)?.[NAME];
  if (entry === undefined) return { added: false };
  return same(entry, command, place) ? { added: true } : { added: false, otherCommand: true };
}

/**
 * An entry the app wrote under its former name: named busrider, its command the former relay
 * (busrider-mcp). That relay is gone, so the assistant could only report it failing. An entry that
 * has this name but another command is someone else's, and stays.
 */
function isFormerEntry(entry: unknown): boolean {
  if (!isObject(entry)) return false;
  const program = Array.isArray(entry.command) ? entry.command[0] : entry.command;
  return typeof program === 'string' && /(^|[\\/])busrider-mcp(\.exe)?$/i.test(program);
}

/** Ridestack's entry, as each place writes it. */
export function ridestackEntry(command: RelayCommand, place: ServersPlace): Record<string, unknown> {
  if (place === 'mcpServers') return { command: command.command, args: command.args };
  const entry = { type: 'local', command: [command.command, ...command.args] };
  return place === 'opencodeV1' ? { ...entry, enabled: true } : entry;
}

/**
 * The configuration with Ridestack's entry added or replaced; everything else is kept. Throws when
 * it isn't JSON, or holds comments Ridestack would lose.
 */
export function withRidestack(text: string | undefined, command: RelayCommand, shape: ConfigShape = 'mcpServers'): string {
  const { config, comments } = parse(text, shape);
  if (comments) throw new Error('It holds comments, which Ridestack would lose.');
  const place = serversPlace(config, shape);
  // The entry of the former name goes with the one that replaces it.
  const existing = serversOf(config, place) ?? {};
  const kept = isFormerEntry(existing[FORMER_NAME]) ? Object.fromEntries(Object.entries(existing).filter(([name]) => name !== FORMER_NAME)) : existing;
  const servers = { ...kept, [NAME]: ridestackEntry(command, place) };
  if (place === 'mcpServers') return `${JSON.stringify({ ...config, mcpServers: servers }, null, 2)}\n`;
  const base = config.$schema === undefined ? { $schema: 'https://opencode.ai/config.json' } : {};
  const mcp = place === 'opencodeV1' ? servers : { ...(isObject(config.mcp) ? config.mcp : {}), servers };
  return `${JSON.stringify({ ...base, ...config, mcp }, null, 2)}\n`;
}
