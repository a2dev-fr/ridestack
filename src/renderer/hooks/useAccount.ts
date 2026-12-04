import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { AccountPage, AccountState } from '../../shared/types';
import { FEATURE_ACCOUNTS } from '../../shared/features';
import { track } from '../telemetry';
// Strips the IPC wrapper from main's messages; nothing specific to feedback.
import { feedbackErrorMessage } from './useFeedback';
import { electronAPI } from '../electronApi';

/** The Pro features the interface opens the Pro dialog for. */
export type ProFeature = 'ai' | 'resendElsewhere';

/** Where an account action started, for statistics only. */
export type AccountFrom = 'titlebar' | 'settings' | 'pro_dialog';

export interface AccountApi {
  /** Null until main answered (and always in a build without accounts). */
  state: AccountState | null;
  /** The last action that failed (sign-in not started, offline…). */
  error: string | null;
  signIn: (thenStartTrial: boolean, from: AccountFrom) => Promise<void>;
  cancelSignIn: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Reads the plan again (main does it at most once a minute). */
  refresh: () => void;
  startTrial: (from: AccountFrom) => Promise<void>;
  openPage: (page: AccountPage) => void;
  /** The Pro dialog: which feature it is open for. */
  proFeature: ProFeature | null;
  showPro: (feature: ProFeature) => void;
  closePro: () => void;
}

/**
 * This computer's account and plan (src/main/account/account.ts), followed as main changes
 * it. Mounted once by App; components read it with useAccount() and usePro().
 */
export function useAccountState(): AccountApi {
  const [state, setState] = useState<AccountState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [proFeature, setProFeature] = useState<ProFeature | null>(null);

  useEffect(() => {
    // A build without accounts registers none of their calls.
    if (!FEATURE_ACCOUNTS) return;
    let alive = true;
    const off = electronAPI.onAccountState((next) => {
      if (alive) setState(next);
    });
    electronAPI.getAccount().then(
      (next) => alive && setState(next),
      () => undefined,
    );
    return () => {
      alive = false;
      off();
    };
  }, []);

  const run = useCallback(async (action: () => Promise<AccountState>) => {
    setError(null);
    try {
      setState(await action());
    } catch (e) {
      setError(feedbackErrorMessage(e));
    }
  }, []);

  const signIn = useCallback(
    async (thenStartTrial: boolean, from: AccountFrom) => {
      track('account_sign_in', { from, trial: thenStartTrial ? 1 : 0 });
      await run(() => electronAPI.signIn(thenStartTrial));
    },
    [run],
  );
  const cancelSignIn = useCallback(() => run(() => electronAPI.cancelSignIn()), [run]);
  const signOut = useCallback(async () => {
    track('account_signed_out');
    await run(() => electronAPI.signOut());
  }, [run]);
  const refresh = useCallback(() => {
    electronAPI.refreshAccount().then(setState, () => undefined);
  }, []);
  const startTrial = useCallback(
    async (from: AccountFrom) => {
      track('pro_trial_started', { from });
      await run(() => electronAPI.startTrial());
    },
    [run],
  );
  const openPage = useCallback((page: AccountPage) => {
    setError(null);
    electronAPI.openAccountPage(page).catch((e: unknown) => setError(feedbackErrorMessage(e)));
  }, []);
  const showPro = useCallback((feature: ProFeature) => {
    track('pro_dialog_shown', { feature });
    setProFeature(feature);
  }, []);
  const closePro = useCallback(() => setProFeature(null), []);

  // Signed in from the Pro dialog: once Pro is open, the dialog has done its job.
  useEffect(() => {
    if (state?.pro) setProFeature(null);
  }, [state?.pro]);

  return useMemo(
    () => ({ state, error, signIn, cancelSignIn, signOut, refresh, startTrial, openPage, proFeature, showPro, closePro }),
    [state, error, signIn, cancelSignIn, signOut, refresh, startTrial, openPage, proFeature, showPro, closePro],
  );
}

const NO_ACCOUNT: AccountApi = {
  state: null,
  error: null,
  signIn: async () => undefined,
  cancelSignIn: async () => undefined,
  signOut: async () => undefined,
  refresh: () => undefined,
  startTrial: async () => undefined,
  openPage: () => undefined,
  proFeature: null,
  showPro: () => undefined,
  closePro: () => undefined,
};

export const AccountContext = createContext<AccountApi>(NO_ACCOUNT);

export function useAccount(): AccountApi {
  return useContext(AccountContext);
}

/** Pro features are open: always in a build without accounts. */
export function usePro(): boolean {
  const { state } = useAccount();
  return !FEATURE_ACCOUNTS || state?.pro === true;
}

/** "Julie Moreau" → "JM"; "bob@example.com" → "B". */
export function initialsOf(user: { email: string; name: string | null }): string {
  const words = (user.name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (user.email[0] ?? '?').toUpperCase();
}

/** "25 January" (with the year when it isn't this one). */
export function dayLabel(iso: string | number): string {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** Whole days from now to `iso`, never below 0. */
export function daysLeft(iso: string): number {
  return Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / (24 * 60 * 60 * 1000)));
}
