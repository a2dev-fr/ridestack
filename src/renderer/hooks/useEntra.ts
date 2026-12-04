import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AzureDirectory, EntraAccount, EntraState, RoleAccess } from '../../shared/types';
import { FEATURE_ENTRA } from '../../shared/features';
import { electronAPI } from '../electronApi';
import { track } from '../telemetry';
import { clearAccountDiscovery } from '../components/entra/discovery';

export interface EntraControls {
  /** Null until main answered (and always in a build without Entra ID). */
  state: EntraState | null;
  /**
   * Opens Microsoft's sign-in page in the default browser and waits for it. Resolves with the
   * account, or null when cancelled; a failure is kept in `error`. `tenantId`: a directory to
   * sign in to (a guest directory asking for MFA).
   */
  signIn: (loginHint?: string, tenantId?: string, resource?: 'sqlserver') => Promise<EntraAccount | null>;
  cancel: () => void;
  signOut: (accountId: string) => Promise<void>;
  /** Why the last sign-in failed (Microsoft's words). */
  error: Error | null;
  clearError: () => void;
  /** The directories an account belongs to, without their subscriptions (Azure Resource Manager). */
  listDirectories: (accountId: string) => Promise<AzureDirectory[]>;
  /** A directory's subscriptions, namespaces and storage accounts, as the account sees them. */
  readDirectory: (accountId: string, tenantId: string) => Promise<AzureDirectory>;
  /** What the account's roles allow on a namespace. */
  access: (accountId: string, tenantId: string, resourceId: string) => Promise<RoleAccess>;
}

const listDirectories = (accountId: string): Promise<AzureDirectory[]> => electronAPI.entraDirectories(accountId);
const readDirectory = (accountId: string, tenantId: string): Promise<AzureDirectory> => electronAPI.entraDirectory(accountId, tenantId);
const access = (accountId: string, tenantId: string, resourceId: string): Promise<RoleAccess> =>
  electronAPI.entraAccess(accountId, tenantId, resourceId);

/**
 * The Microsoft Entra ID accounts main holds (src/main/azure/entra.ts), followed as they
 * change. Ridestack opens the browser only from here, after a click: never by itself.
 */
export function useEntra(): EntraControls {
  const [state, setState] = useState<EntraState | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!FEATURE_ENTRA) return;
    let alive = true;
    const off = electronAPI.onEntraState((next) => {
      if (alive) setState(next);
    });
    electronAPI.getEntraState().then(
      (next) => alive && setState(next),
      () => undefined,
    );
    return () => {
      alive = false;
      off();
    };
  }, []);

  const signIn = useCallback(async (loginHint?: string, tenantId?: string, resource?: 'sqlserver'): Promise<EntraAccount | null> => {
    setError(null);
    try {
      const account = await electronAPI.entraSignIn(loginHint, tenantId, resource);
      track('entra_signed_in');
      return account;
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      if (err.message !== 'Cancelled') setError(err);
      return null;
    }
  }, []);

  const cancel = useCallback(() => {
    void electronAPI.cancelEntraSignIn().catch(() => undefined);
  }, []);

  const signOut = useCallback(async (accountId: string) => {
    await electronAPI.entraSignOut(accountId);
    clearAccountDiscovery(accountId);
    track('entra_signed_out');
  }, []);

  const clearError = useCallback(() => setError(null), []);

  // One object while nothing changes: the picker's cards and readings key on it.
  return useMemo(
    () => ({ state, signIn, cancel, signOut, error, clearError, listDirectories, readDirectory, access }),
    [state, signIn, cancel, signOut, error, clearError],
  );
}
