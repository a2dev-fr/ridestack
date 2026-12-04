// What the Entra ID picker reads in Azure, kept for the session: each account's directories (read
// one by one, so the cards come in as they are found), and what the account's roles allow on each
// namespace or storage account (read only for the cards shown, four at a time).
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { AzureDirectory, EntraAccount, RoleAccess } from '../../../shared/types';
import { itemByHost, pickerGroups, type PickerItem } from '../../../shared/azurePicker';
import { isSqlServerResourceId } from '../../../shared/azure';
import type { EntraControls } from '../../hooks/useEntra';

/** One directory of an account: being read, read, or not readable (and why). */
export interface DirectoryRead {
  tenantId: string;
  name: string;
  state: 'reading' | 'read' | 'failed';
  directory?: AzureDirectory;
  error?: string;
  /** Signing in to it again would let Ridestack read it (a guest directory asking for MFA). */
  signInNeeded?: boolean;
}

export interface Discovery {
  /** Reading the list of directories itself. */
  listing: boolean;
  /** The list of directories couldn't be read. */
  error: string | null;
  directories: DirectoryRead[];
  /** Every directory answered, read or not. */
  done: boolean;
  /** Reads one directory again (after a failure, or once signed in to it). */
  retry: (tenantId: string) => void;
  /** Reads everything again. */
  reload: () => void;
}

interface AccountDiscovery {
  listing: boolean;
  error: string | null;
  directories: DirectoryRead[];
}

const EMPTY: AccountDiscovery = { listing: true, error: null, directories: [] };
/** By account, for the session: reopening the picker shows what was found at once. */
const discoveries = new Map<string, AccountDiscovery>();
const discoveryListeners = new Set<() => void>();
const accountGenerations = new Map<string, number>();
const DIRECTORIES_AT_ONCE = 3;
let discoveryVersion = 0;

function nextGeneration(accountId: string): number {
  const next = (accountGenerations.get(accountId) ?? 0) + 1;
  accountGenerations.set(accountId, next);
  return next;
}

function setDiscovery(accountId: string, next: AccountDiscovery): void {
  discoveries.set(accountId, next);
  discoveryVersion++;
  for (const l of discoveryListeners) l();
}

function subscribeDiscovery(l: () => void): () => void {
  discoveryListeners.add(l);
  return () => discoveryListeners.delete(l);
}

/** The directories read so far, as the picker's model takes them (each under its directory's name). */
export function readDirectories(directories: readonly DirectoryRead[]): AzureDirectory[] {
  return directories.flatMap((d) => (d.directory ? [{ ...d.directory, name: d.name }] : []));
}

function patchDirectory(accountId: string, tenantId: string, patch: Partial<DirectoryRead>): void {
  const current = discoveries.get(accountId);
  if (!current) return;
  setDiscovery(accountId, {
    ...current,
    directories: current.directories.map((d) => (d.tenantId === tenantId ? { ...d, ...patch } : d)),
  });
}

const reading = new Set<string>();

async function readOne(entra: EntraControls, accountId: string, tenantId: string, gen = accountGenerations.get(accountId)): Promise<void> {
  const key = `${accountId}|${tenantId}`;
  if (reading.has(key)) return;
  reading.add(key);
  patchDirectory(accountId, tenantId, { state: 'reading', error: undefined, signInNeeded: undefined });
  try {
    const directory = await entra.readDirectory(accountId, tenantId);
    if (accountGenerations.get(accountId) !== gen) return;
    if (directory.error) {
      patchDirectory(accountId, tenantId, { state: 'failed', error: directory.error, signInNeeded: directory.signInNeeded });
    } else {
      patchDirectory(accountId, tenantId, { state: 'read', directory });
    }
  } catch (err) {
    if (accountGenerations.get(accountId) !== gen) return;
    patchDirectory(accountId, tenantId, { state: 'failed', error: err instanceof Error ? err.message : String(err) });
  } finally {
    reading.delete(key);
  }
}

async function discover(entra: EntraControls, accountId: string): Promise<void> {
  const gen = nextGeneration(accountId);
  setDiscovery(accountId, { listing: true, error: null, directories: [] });
  let tenants: AzureDirectory[];
  try {
    tenants = await entra.listDirectories(accountId);
  } catch (err) {
    if (accountGenerations.get(accountId) !== gen) return;
    setDiscovery(accountId, { listing: false, error: err instanceof Error ? err.message : String(err), directories: [] });
    return;
  }
  if (accountGenerations.get(accountId) !== gen) return;
  setDiscovery(accountId, {
    listing: false,
    error: null,
    directories: tenants.map((t) => ({ tenantId: t.tenantId, name: t.name, state: 'reading' })),
  });
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tenants.length && accountGenerations.get(accountId) === gen) {
      await readOne(entra, accountId, tenants[next++].tenantId, gen);
    }
  };
  await Promise.all(Array.from({ length: Math.min(DIRECTORIES_AT_ONCE, tenants.length) }, worker));
}

/** The account's directories, read once per session (Read again reads them anew). */
export function useDiscovery(entra: EntraControls, accountId: string | undefined): Discovery {
  const state = useSyncExternalStore(subscribeDiscovery, () => (accountId ? (discoveries.get(accountId) ?? EMPTY) : EMPTY));
  useEffect(() => {
    if (accountId && !discoveries.has(accountId)) void discover(entra, accountId);
  }, [entra, accountId]);
  const retry = useCallback(
    (tenantId: string) => {
      if (accountId) void readOne(entra, accountId, tenantId);
    },
    [entra, accountId],
  );
  const reload = useCallback(() => {
    if (accountId) void discover(entra, accountId);
  }, [entra, accountId]);
  return {
    ...state,
    done: !state.listing && state.directories.every((d) => d.state !== 'reading'),
    retry,
    reload,
  };
}

/**
 * The card of an address among what this session already found, whichever account found it.
 * Reads nothing: a pasted key's namespace is recognized only once a discovery ran (the start
 * page's Your Azure, or the picker).
 */
export function useKnownItem(
  accounts: readonly EntraAccount[],
  host: string | undefined,
): { account: EntraAccount; item: PickerItem } | undefined {
  useSyncExternalStore(subscribeDiscovery, () => discoveryVersion);
  return findKnownItem(accounts, host);
}

/** The same, read once (a start page handed a namespace from the command bar's box). */
export function findKnownItem(
  accounts: readonly EntraAccount[],
  host: string | undefined,
): { account: EntraAccount; item: PickerItem } | undefined {
  if (!host) return undefined;
  for (const account of accounts) {
    const found = discoveries.get(account.id);
    if (!found) continue;
    const item = itemByHost(pickerGroups(readDirectories(found.directories)), host);
    if (item) return { account, item };
  }
  return undefined;
}

// ─── Roles ──────────────────────────────────────────────────────────────────

export type AccessRead = { state: 'reading' } | { state: 'read'; access: RoleAccess } | { state: 'failed' };

const accesses = new Map<string, AccessRead>();
const accessListeners = new Set<() => void>();
const ACCESS_AT_ONCE = 4;
const accessQueue: { key: string; run: () => Promise<RoleAccess> }[] = [];
let accessRunning = 0;
let accessVersion = 0;

const accessKey = (accountId: string, resourceId: string): string => `${accountId}|${resourceId.toLowerCase()}`;

function setAccess(key: string, value: AccessRead): void {
  accesses.set(key, value);
  accessVersion++;
  for (const l of accessListeners) l();
}

function pump(): void {
  while (accessRunning < ACCESS_AT_ONCE && accessQueue.length > 0) {
    const job = accessQueue.shift()!;
    accessRunning++;
    job.run().then(
      (access) => setAccess(job.key, { state: 'read', access }),
      () => setAccess(job.key, { state: 'failed' }),
    ).finally(() => {
      accessRunning--;
      pump();
    });
  }
}

/** Asks for the roles on a namespace or storage account, once per session. */
export function wantAccess(entra: EntraControls, accountId: string, tenantId: string, resourceId: string): void {
  // A SQL server's access is the database's own (its users and roles), not Azure roles: nothing to read.
  if (isSqlServerResourceId(resourceId)) return;
  const key = accessKey(accountId, resourceId);
  const known = accesses.get(key);
  if (known && known.state !== 'failed') return;
  accesses.set(key, { state: 'reading' });
  accessQueue.push({ key, run: () => entra.access(accountId, tenantId, resourceId) });
  pump();
}

function subscribeAccess(l: () => void): () => void {
  accessListeners.add(l);
  return () => accessListeners.delete(l);
}

/** The roles read on one resource (undefined: not asked yet). */
export function useAccess(accountId: string | undefined, resourceId: string | undefined): AccessRead | undefined {
  return useSyncExternalStore(subscribeAccess, () =>
    accountId && resourceId ? accesses.get(accessKey(accountId, resourceId)) : undefined,
  );
}

/** Re-renders whenever some roles come back; `get` reads them. */
export function useAccesses(accountId: string | undefined): (resourceId: string) => AccessRead | undefined {
  useSyncExternalStore(subscribeAccess, () => accessVersion);
  return (resourceId: string) => (accountId ? accesses.get(accessKey(accountId, resourceId)) : undefined);
}

/** Drops cached directories and role accesses for an account that was removed. */
export function clearAccountDiscovery(accountId: string): void {
  nextGeneration(accountId);
  if (discoveries.delete(accountId)) {
    discoveryVersion++;
    for (const l of discoveryListeners) l();
  }
  const prefix = `${accountId}|`;
  let accessRemoved = false;
  for (const key of [...accesses.keys()]) {
    if (key.startsWith(prefix)) {
      accesses.delete(key);
      accessRemoved = true;
    }
  }
  if (accessRemoved) {
    accessVersion++;
    for (const l of accessListeners) l();
  }
}

/** Calls `onSeen` once the element comes into view (or at once without IntersectionObserver). */
export function useOnSeen(onSeen: () => void): (el: HTMLElement | null) => void {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      onSeen();
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        onSeen();
        observer.disconnect();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [el, onSeen]);
  return setEl;
}
