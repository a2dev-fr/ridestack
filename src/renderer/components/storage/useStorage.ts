// Storage Explorer's calls for one tab: the storage methods of electronAPI bound to the tab's
// session id, what the tab may change (its environment's rules, then the Entra ID roles read on
// the account), and the folder listings shared by the tree and the folder view.
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type {
  StorageAccountInfo,
  StorageBlobHierarchyPage,
  StorageBlobItem,
  StorageSessionApi,
} from '../../../shared/types';
import type { WriteAction } from '../../../shared/environmentRules';
import { AppError } from '../../../shared/errors';
import { electronAPI } from '../../electronApi';
import { useErrors } from '../../hooks/useErrors';
import { useAllowed, type LockReason } from '../../hooks/useTabEnvironment';

/** The storage API of one tab: each method without the session id. */
export type StorageApi = StorageSessionApi;

export function bindStorageApi(sessionId: string): StorageApi {
  const api = electronAPI as unknown as Record<string, (...args: unknown[]) => unknown>;
  return new Proxy({} as StorageApi, {
    get: (_t, key: string) => (...args: unknown[]) => api[key](sessionId, ...args),
  });
}

/** What a storage write needs: the tab's environment rule, then the account's Azure role. */
export type StorageAction = 'write' | 'delete' | 'manage';

const ENV_ACTION: Record<StorageAction, WriteAction> = { write: 'send', delete: 'change', manage: 'manage' };
const ROLE_FOR: Record<StorageAction, string> = {
  write: 'Storage Blob Data Contributor',
  delete: 'Storage Blob Data Contributor',
  manage: 'Storage Blob Data Contributor',
};

export interface StorageLocks {
  can: (action: StorageAction) => boolean;
  locked: (action: StorageAction) => LockReason | undefined;
  /**
   * The role an Entra ID account lacks to read blobs, when its roles say so (and no key opened
   * the account instead): what a refused listing names.
   */
  readRole?: string;
}

/** Locks of a storage tab: the environment first (PROD read-only…), then the roles read on the account. */
export function useStorageLocks(info: StorageAccountInfo | null): StorageLocks {
  const allowed = useAllowed();
  return useMemo(() => {
    const roleLock = (action: StorageAction): LockReason | undefined => {
      const access = info?.access;
      if (!access) return undefined;
      const ok = action === 'delete' ? access.delete : access.write;
      if (ok) return undefined;
      const role = ROLE_FOR[action];
      return { title: `Needs ${role}`, detail: `Your Azure account has no ${role} role on this storage account. Ask an Azure admin for it, or open it with a key.` };
    };
    const locked = (action: StorageAction): LockReason | undefined => allowed.locked(ENV_ACTION[action]) ?? roleLock(action);
    const readRole = info?.access && !info.access.read ? 'Storage Blob Data Reader' : undefined;
    return { locked, can: (action) => !locked(action), readRole };
  }, [allowed, info?.access]);
}

/** A folder's listing as the tree and the folder view share it. */
export interface FolderListing {
  state: 'reading' | 'read' | 'failed';
  prefixes: string[];
  items: StorageBlobItem[];
  continuationToken?: string;
  error?: AppError;
  /** Reading the next page. */
  more?: boolean;
}

const PAGE = 500;

/** Folder listings by "container/prefix", read once and on Refresh; one per key at a time. */
export function useFolders(api: StorageApi) {
  const { report } = useErrors();
  const cache = useRef(new Map<string, FolderListing>());
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const key = (container: string, prefix: string): string => `${container}/${prefix}`;

  const read = useCallback(
    async (container: string, prefix: string, more = false): Promise<void> => {
      const k = key(container, prefix);
      const before = cache.current.get(k);
      if (before && (before.state === 'reading' || before.more)) return;
      if (more && !before?.continuationToken) return;
      cache.current.set(k, more && before ? { ...before, more: true } : { state: 'reading', prefixes: [], items: [] });
      bump();
      try {
        const page: StorageBlobHierarchyPage = await api.storageListBlobsHierarchy(container, prefix, more ? before?.continuationToken : undefined, PAGE);
        const prev = more && before ? before : { prefixes: [], items: [] };
        cache.current.set(k, {
          state: 'read',
          prefixes: [...prev.prefixes, ...page.prefixes],
          items: [...prev.items, ...page.items],
          continuationToken: page.continuationToken,
        });
      } catch (err) {
        const error = report(err, { source: 'storage', message: `Couldn’t list ${container}/${prefix}` });
        cache.current.set(k, { state: 'failed', prefixes: [], items: [], error });
      }
      bump();
    },
    [api, bump, report],
  );

  const get = useCallback((container: string, prefix: string): FolderListing | undefined => cache.current.get(key(container, prefix)), []);

  /** Reads a folder unless it was read (or is being read). */
  const ensure = useCallback(
    (container: string, prefix: string): void => {
      if (!cache.current.has(key(container, prefix))) void read(container, prefix);
    },
    [read],
  );

  /** Forgets every listing of a container (after a change), or all of them. */
  const forget = useCallback(
    (container?: string): void => {
      for (const k of [...cache.current.keys()]) if (!container || k.startsWith(`${container}/`)) cache.current.delete(k);
      bump();
    },
    [bump],
  );

  // `version` changes the identity, so components that read the cache render again.
  return useMemo(() => ({ get, ensure, read, forget, version }), [get, ensure, read, forget, version]);
}

export type Folders = ReturnType<typeof useFolders>;

/** What the storage views need of their tab. */
export interface StorageTab {
  api: StorageApi;
  info: StorageAccountInfo;
  locks: StorageLocks;
  folders: Folders;
  /** The saved connection's name, or the account's. */
  label: string;
}

export const StorageTabContext = createContext<StorageTab | null>(null);

export function useStorageTab(): StorageTab {
  const tab = useContext(StorageTabContext);
  if (!tab) throw new Error('useStorageTab outside a storage tab');
  return tab;
}

/** A blob's name without its folder. */
export function baseName(name: string): string {
  const i = name.lastIndexOf('/', name.length - 2);
  return i >= 0 ? name.slice(i + 1) : name;
}

/** A folder's name: "2026/02/" → "02". */
export function folderName(prefix: string): string {
  return baseName(prefix).replace(/\/$/, '');
}
