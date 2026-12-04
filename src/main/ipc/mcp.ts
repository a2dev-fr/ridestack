import { BrowserWindow, dialog, type WebContents } from 'electron';
import { FEATURE_STANDBY } from '../../shared/features';
import { STANDBY_CLIENTS, type StandbyClient } from '../../shared/types';
import { handle } from './handle';
import {
  connectionAccessList,
  environmentPolicies,
  isLockedByDefault,
  setConnectionAccess,
  setEnvironmentAccess,
} from '../mcp/access';
import { notifyMcp } from '../mcp/events';
import { testRelay } from '../mcp/selfTest';
import { setMcpOptions } from '../mcp/settings';
import { clearActivity, listActivity, onActivity } from '../mcp/activity';
import { answerChange, forgetStanding } from '../mcp/changes';
import { addToClient, clientConfig, isConfigClient } from '../mcp/clientConfigs';
import { clearRequests, dismissRequest } from '../mcp/requests';
import { lock, unlock } from '../mcp/unlocks';
import { mcpStatus, onMcpStatus, pauseMcp, relayCommand, setMcpEnabled, stopAllMcp } from '../mcp/server';
import {
  answerStandbyPermission,
  cancelStandbyRequest,
  sendStandbyRequestAgain,
  setStandbyOptions,
  startStandby,
  stopStandby,
} from '../mcp/standby';
import { addToClaudeCode, checkFolder, openStandbyTerminal, standbyFolder } from '../mcp/standbyLaunch';

/**
 * The window that shows the app. Status and activity name connections and
 * assistants: they go to it only, never to another web contents.
 */
let appContents: WebContents | null = null;

export function setMcpWindow(contents: WebContents): void {
  appContents = contents;
  contents.once('destroyed', () => {
    if (appContents === contents) appContents = null;
  });
}

function send(channel: string, payload: unknown): void {
  if (appContents && !appContents.isDestroyed()) appContents.send(channel, payload);
}

/** Only the app's window may ask: any other web contents is refused. */
function fromApp(sender: WebContents): void {
  if (sender !== appContents) throw new Error('Not allowed from this window');
}

function relay(): { command: string; args: string[] } {
  const { path, args } = relayCommand();
  return { command: path, args };
}

export function registerMcpIpc(): void {
  handle('mcp:status', (e) => {
    fromApp(e.sender);
    return mcpStatus();
  });
  handle('mcp:setEnabled', (e, enabled: unknown) => {
    fromApp(e.sender);
    return setMcpEnabled(enabled === true);
  });
  handle('mcp:access', (e) => {
    fromApp(e.sender);
    return connectionAccessList();
  });
  handle('mcp:setAccess', (e, id: unknown, choice: unknown) => {
    fromApp(e.sender);
    // Allowed "until Ridestack closes" was given for the access as it was.
    forgetStanding();
    return setConnectionAccess(id, choice);
  });
  handle('mcp:activity', (e) => {
    fromApp(e.sender);
    return listActivity();
  });
  handle('mcp:clearActivity', (e) => {
    fromApp(e.sender);
    return clearActivity();
  });
  handle('mcp:unlock', (e, id: unknown, minutes: unknown, content: unknown) => {
    fromApp(e.sender);
    if (typeof id !== 'string' || !isLockedByDefault(id)) throw new Error('Only a locked connection can be unlocked.');
    if (minutes !== null && typeof minutes !== 'number') throw new Error('Unknown duration.');
    unlock(id, minutes, content === true);
    clearRequests(id);
    return mcpStatus();
  });
  handle('mcp:lock', (e, id: unknown) => {
    fromApp(e.sender);
    if (typeof id === 'string') lock(id);
    return mcpStatus();
  });
  handle('mcp:dismissRequest', (e, id: unknown) => {
    fromApp(e.sender);
    if (typeof id === 'string') dismissRequest(id);
    return mcpStatus();
  });
  handle('mcp:answerChange', (e, id: unknown, answer: unknown) => {
    fromApp(e.sender);
    const a = (answer ?? {}) as { allow?: unknown; typedName?: unknown; standing?: unknown };
    if (typeof id !== 'string') throw new Error('Unknown change.');
    answerChange(id, {
      allow: a.allow === true,
      typedName: typeof a.typedName === 'string' ? a.typedName : undefined,
      standing: a.standing === true,
    });
    return mcpStatus();
  });
  handle('mcp:pause', (e, minutes: unknown) => {
    fromApp(e.sender);
    if (minutes !== null && typeof minutes !== 'number') throw new Error('Unknown pause.');
    return pauseMcp(minutes);
  });
  handle('mcp:stop', (e) => {
    fromApp(e.sender);
    return stopAllMcp();
  });
  handle('mcp:environmentAccess', (e) => {
    fromApp(e.sender);
    return environmentPolicies();
  });
  handle('mcp:setEnvironmentAccess', (e, id: unknown, access: unknown) => {
    fromApp(e.sender);
    // Allowed "until Ridestack closes" was given for the access as it was.
    forgetStanding();
    const policies = setEnvironmentAccess(id, access);
    notifyMcp();
    return policies;
  });
  handle('mcp:setOptions', (e, options: unknown) => {
    fromApp(e.sender);
    setMcpOptions(options);
    notifyMcp();
    return mcpStatus();
  });
  handle('mcp:test', (e) => {
    fromApp(e.sender);
    const status = mcpStatus();
    return testRelay(status.command, !!status.commandMissing);
  });
  handle('mcp:clientConfig', (e, client: unknown) => {
    fromApp(e.sender);
    if (!isConfigClient(client)) throw new Error('Unknown assistant.');
    return clientConfig(client, relay());
  });
  handle('mcp:addToClient', (e, client: unknown) => {
    fromApp(e.sender);
    if (!isConfigClient(client)) throw new Error('Unknown assistant.');
    return addToClient(client, relay());
  });
  if (FEATURE_STANDBY) registerStandbyIpc();
  onMcpStatus((status) => send('mcp:status', status));
  onActivity((entry) => send('mcp:activity', entry));
}

/** The assistant on standby (decisions 15A–18A): Settings › AI assistants › Assistant on standby. */
function registerStandbyIpc(): void {
  handle('mcp:standbyCancel', (e, id: unknown) => {
    fromApp(e.sender);
    if (typeof id === 'string') cancelStandbyRequest(id);
    return mcpStatus();
  });
  handle('mcp:standbyAgain', (e, id: unknown) => {
    fromApp(e.sender);
    if (typeof id !== 'string') throw new Error('Unknown request.');
    sendStandbyRequestAgain(id);
    return mcpStatus();
  });
  handle('mcp:standbyStop', (e) => {
    fromApp(e.sender);
    stopStandby();
    return mcpStatus();
  });
  handle('mcp:standbyStart', (e) => {
    fromApp(e.sender);
    startStandby();
    return mcpStatus();
  });
  handle('mcp:standbyPermission', async (e, id: unknown, allow: unknown) => {
    fromApp(e.sender);
    if (typeof id !== 'string') throw new Error('Unknown permission prompt.');
    await answerStandbyPermission(id, allow === true);
    return mcpStatus();
  });
  handle('mcp:standbyOptions', (e, patch: unknown) => {
    fromApp(e.sender);
    const p = (patch ?? {}) as Record<string, unknown>;
    if (typeof p.folder === 'string') checkFolder(p.folder);
    setStandbyOptions(patch);
    return mcpStatus();
  });
  handle('mcp:standbyPickFolder', async (e) => {
    fromApp(e.sender);
    const win = BrowserWindow.fromWebContents(e.sender);
    const options = { title: 'Where the assistant starts', defaultPath: standbyFolder(), properties: ['openDirectory' as const] };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (picked.canceled || !picked.filePaths[0]) return mcpStatus();
    setStandbyOptions({ folder: checkFolder(picked.filePaths[0]) });
    return mcpStatus();
  });
  handle('mcp:standbyOpenTerminal', async (e, client: unknown) => {
    fromApp(e.sender);
    if (!STANDBY_CLIENTS.includes(client as StandbyClient)) throw new Error('Unknown assistant.');
    // Opening it means the user wants the standby on.
    startStandby();
    await openStandbyTerminal(client as StandbyClient);
    return mcpStatus();
  });
  handle('mcp:standbyAddToClaudeCode', (e) => {
    fromApp(e.sender);
    return addToClaudeCode(relayCommand());
  });
}
