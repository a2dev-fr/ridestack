// "Add to <assistant>": Ridestack's entry written in an assistant's MCP configuration file (Claude
// Desktop, Cursor, OpenCode, Antigravity and its CLI), after the user confirmed in the window.
// Only that entry changes; the rest of the file is kept (clientConfigFile.ts).
import { app } from 'electron';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { McpClientConfig, McpConfigClient } from '../../shared/types';
import { appFlavor } from '../flavor';
import { inspectConfig, withRidestack, type ConfigShape, type RelayCommand } from './clientConfigFile';

export const CONFIG_CLIENTS: readonly McpConfigClient[] = ['claudeDesktop', 'cursor', 'opencode', 'antigravity'];

const NAMES: Record<McpConfigClient, string> = {
  claudeDesktop: 'Claude Desktop',
  cursor: 'Cursor',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
};

const home = (): string => os.homedir();

/** Claude Desktop's folder: its Store package's when it has one, else the usual one. */
function claudeDesktopPath(): string {
  const FILE = 'claude_desktop_config.json';
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? path.join(home(), 'AppData', 'Local');
    try {
      for (const name of readdirSync(path.join(local, 'Packages'))) {
        if (!/^Claude_/i.test(name)) continue;
        const dir = path.join(local, 'Packages', name, 'LocalCache', 'Roaming', 'Claude');
        if (existsSync(dir)) return path.join(dir, FILE);
      }
    } catch {
      // No Packages folder: not a Store install.
    }
    return path.join(app.getPath('appData'), 'Claude', FILE);
  }
  if (process.platform === 'darwin') return path.join(home(), 'Library', 'Application Support', 'Claude', FILE);
  return path.join(app.getPath('appData'), 'Claude', FILE);
}

/** OpenCode's global configuration: ~/.config/opencode on every system (XDG_CONFIG_HOME when set), .json or .jsonc. */
function openCodePath(): string {
  const dir = path.join(process.env.XDG_CONFIG_HOME || path.join(home(), '.config'), 'opencode');
  for (const name of ['opencode.json', 'opencode.jsonc']) {
    if (existsSync(path.join(dir, name))) return path.join(dir, name);
  }
  return path.join(dir, 'opencode.json');
}

/**
 * Antigravity's MCP servers: ~/.gemini/config/mcp_config.json, which its CLI (agy) reads too;
 * an older Antigravity keeps them in ~/.gemini/antigravity/mcp_config.json.
 */
function antigravityPath(): string {
  const current = path.join(home(), '.gemini', 'config', 'mcp_config.json');
  const older = path.join(home(), '.gemini', 'antigravity', 'mcp_config.json');
  return !existsSync(current) && existsSync(older) ? older : current;
}

interface ClientFile {
  path: string;
  shape: ConfigShape;
  /** Ridestack may create the file (and its folder) when the assistant hasn't yet. */
  create: boolean;
  /** Said when the file isn't there and can't be created. */
  missing: string;
}

function fileOf(client: McpConfigClient): ClientFile {
  switch (client) {
    case 'claudeDesktop': {
      const file = claudeDesktopPath();
      return {
        path: file,
        shape: 'mcpServers',
        // Ridestack from the Store can change a file of another app's folder, not create one there.
        create: appFlavor !== 'store' && existsSync(path.dirname(file)),
        missing: 'Claude Desktop’s configuration isn’t there yet: open Claude Desktop’s Settings › Developer › Edit Config once, then try again.',
      };
    }
    case 'cursor': {
      const dir = path.join(home(), '.cursor');
      return { path: path.join(dir, 'mcp.json'), shape: 'mcpServers', create: existsSync(dir), missing: 'Cursor isn’t set up on this computer yet: open Cursor once, then try again.' };
    }
    case 'opencode':
      return { path: openCodePath(), shape: 'opencode', create: true, missing: '' };
    case 'antigravity': {
      const dir = path.join(home(), '.gemini');
      return { path: antigravityPath(), shape: 'mcpServers', create: existsSync(dir), missing: 'Antigravity isn’t set up on this computer yet: open Antigravity once, then try again.' };
    }
  }
}

function read(file: string): string | undefined {
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
}

export function isConfigClient(value: unknown): value is McpConfigClient {
  return typeof value === 'string' && (CONFIG_CLIENTS as readonly string[]).includes(value);
}

export function clientConfig(client: McpConfigClient, command: RelayCommand): McpClientConfig {
  const f = fileOf(client);
  const text = read(f.path);
  return { client, path: f.path, exists: text !== undefined, ...inspectConfig(text, command, f.shape) };
}

export function addToClient(client: McpConfigClient, command: RelayCommand): McpClientConfig {
  const f = fileOf(client);
  const text = read(f.path);
  if (text === undefined && !f.create) throw new Error(f.missing);
  let next: string;
  try {
    next = withRidestack(text, command, f.shape);
  } catch (err) {
    throw new Error(`${NAMES[client]}’s configuration can’t be changed, so it was left as it is: ${(err as Error).message}`);
  }
  if (text === undefined) mkdirSync(path.dirname(f.path), { recursive: true });
  // Written in place: the file keeps its identity (a link stays a link; a Store build's stays where Claude reads it).
  writeFileSync(f.path, next, 'utf8');
  return clientConfig(client, command);
}
