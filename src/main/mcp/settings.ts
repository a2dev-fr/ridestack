// AI assistants' settings, kept in main (mcp.json in the data folder) so the
// server starts with the app, before any window: on/off, the pause, what the
// user chose for each environment and each saved connection, and the
// Production options.
import Store from 'electron-store';
import type { McpAccessChoice, McpEnvironmentAccess, McpOptions, StandbyOptions } from '../../shared/types';

type SavedChoice = 'read' | 'change' | 'none';

interface Schema {
  enabled: boolean;
  /** Saved connection id → the user's choice; absent: "auto" (its environment's policy). */
  access: Record<string, SavedChoice>;
  /** Environment id (or "untagged") → the user's policy; absent: the default (decide.ts). */
  environments?: Record<string, McpEnvironmentAccess>;
  /** Paused until then (ms); kept, so a restart doesn't end a pause. */
  pausedUntil?: number;
  options?: Partial<McpOptions>;
  /** The assistant on standby: its options, and Stop standby (kept until started again). */
  standby?: Partial<StandbyOptions>;
  standbyStopped?: boolean;
}

const store = new Store<Schema>({ name: 'mcp', defaults: { enabled: false, access: {} } });

const isChoice = (value: unknown): value is SavedChoice => value === 'read' || value === 'change' || value === 'none';
const isPolicy = (value: unknown): value is McpEnvironmentAccess =>
  value === 'locked' || value === 'read' || value === 'change' || value === 'none';

export function mcpEnabled(): boolean {
  return store.get('enabled') === true;
}

export function setMcpEnabledSetting(enabled: boolean): void {
  store.set('enabled', enabled);
}

function choices(): Record<string, SavedChoice> {
  const raw: unknown = store.get('access');
  return raw && typeof raw === 'object' ? (raw as Record<string, SavedChoice>) : {};
}

export function accessChoice(connectionId: string): McpAccessChoice {
  const value = choices()[connectionId];
  return isChoice(value) ? value : 'auto';
}

/** Records a choice; `known` are the saved connections' ids (choices of deleted ones are dropped). */
export function setAccessChoice(connectionId: string, choice: McpAccessChoice, known: string[]): void {
  const next: Record<string, SavedChoice> = {};
  for (const [id, value] of Object.entries(choices())) {
    if (known.includes(id) && isChoice(value)) next[id] = value;
  }
  if (choice === 'auto') delete next[connectionId];
  else next[connectionId] = choice;
  store.set('access', next);
}

function policies(): Record<string, McpEnvironmentAccess> {
  const raw: unknown = store.get('environments');
  return raw && typeof raw === 'object' ? (raw as Record<string, McpEnvironmentAccess>) : {};
}

/** The policy the user chose for an environment (or "untagged"), if any. */
export function environmentPolicy(environmentId: string): McpEnvironmentAccess | undefined {
  const value = policies()[environmentId];
  return isPolicy(value) ? value : undefined;
}

/** Records a policy (undefined: back to the default); `known` are the environments' ids and "untagged". */
export function setEnvironmentPolicy(environmentId: string, access: McpEnvironmentAccess | undefined, known: string[]): void {
  const next: Record<string, McpEnvironmentAccess> = {};
  for (const [id, value] of Object.entries(policies())) {
    if (known.includes(id) && isPolicy(value)) next[id] = value;
  }
  if (access === undefined) delete next[environmentId];
  else next[environmentId] = access;
  store.set('environments', next);
}

/** Paused until then, or undefined (a pause that ended is forgotten). */
export function pausedUntil(): number | undefined {
  const until: unknown = store.get('pausedUntil');
  if (typeof until !== 'number' || until <= Date.now()) return undefined;
  return until;
}

export function setPausedUntil(until: number | undefined): void {
  if (until === undefined) store.delete('pausedUntil');
  else store.set('pausedUntil', until);
}

const DEFAULT_OPTIONS: McpOptions = { unlockDefault: 60, relockOnScreenLock: true, accessRequests: true };

export function mcpOptions(): McpOptions {
  const raw = (store.get('options') ?? {}) as Partial<McpOptions>;
  return {
    unlockDefault: raw.unlockDefault === 15 || raw.unlockDefault === 60 || raw.unlockDefault === null ? raw.unlockDefault : DEFAULT_OPTIONS.unlockDefault,
    relockOnScreenLock: typeof raw.relockOnScreenLock === 'boolean' ? raw.relockOnScreenLock : DEFAULT_OPTIONS.relockOnScreenLock,
    accessRequests: typeof raw.accessRequests === 'boolean' ? raw.accessRequests : DEFAULT_OPTIONS.accessRequests,
  };
}

/** Changes the options given; anything else in `patch` is refused. */
export function setMcpOptions(patch: unknown): McpOptions {
  if (!patch || typeof patch !== 'object') throw new Error('Unknown options.');
  const p = patch as Record<string, unknown>;
  const next = mcpOptions();
  for (const [key, value] of Object.entries(p)) {
    if (key === 'unlockDefault' && (value === 15 || value === 60 || value === null)) next.unlockDefault = value;
    else if (key === 'relockOnScreenLock' && typeof value === 'boolean') next.relockOnScreenLock = value;
    else if (key === 'accessRequests' && typeof value === 'boolean') next.accessRequests = value;
    else throw new Error(`Unknown option: ${key}.`);
  }
  store.set('options', next);
  return next;
}

const DEFAULT_STANDBY: StandbyOptions = { relayPermissions: true, idleEnd: true, retryFailed: true };

export function standbyOptions(): StandbyOptions {
  const raw = (store.get('standby') ?? {}) as Partial<StandbyOptions>;
  return {
    relayPermissions: typeof raw.relayPermissions === 'boolean' ? raw.relayPermissions : DEFAULT_STANDBY.relayPermissions,
    idleEnd: typeof raw.idleEnd === 'boolean' ? raw.idleEnd : DEFAULT_STANDBY.idleEnd,
    retryFailed: typeof raw.retryFailed === 'boolean' ? raw.retryFailed : DEFAULT_STANDBY.retryFailed,
    ...(typeof raw.folder === 'string' && raw.folder ? { folder: raw.folder } : {}),
  };
}

/** Changes the standby's options given (the folder is checked by the caller); anything else is refused. */
export function setStandbyOptions(patch: unknown): StandbyOptions {
  if (!patch || typeof patch !== 'object') throw new Error('Unknown options.');
  const next = standbyOptions();
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if ((key === 'relayPermissions' || key === 'idleEnd' || key === 'retryFailed') && typeof value === 'boolean') next[key] = value;
    else if (key === 'folder' && (typeof value === 'string' || value === null)) {
      if (value) next.folder = value;
      else delete next.folder;
    } else throw new Error(`Unknown option: ${key}.`);
  }
  store.set('standby', next);
  return next;
}

export function standbyStoppedSetting(): boolean {
  return store.get('standbyStopped') === true;
}

export function setStandbyStoppedSetting(stopped: boolean): void {
  store.set('standbyStopped', stopped);
}
