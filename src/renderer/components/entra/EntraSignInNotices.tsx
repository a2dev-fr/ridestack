import { useEffect, useRef } from 'react';
import type { SavedConnection } from '../../../shared/types';
import { useEntra } from '../../hooks/useEntra';
import { useNotify } from '../../hooks/useNotify';

/**
 * Tells when Microsoft asks an Entra ID account to sign in again, wherever it happened: a tab in
 * the background, a live tail, an AI assistant's call. Ridestack never opens the browser by
 * itself: the toast's Sign in does, after a click. Once per account, until it signs in.
 */
export function EntraSignInNotices({ connections }: { connections: SavedConnection[] }) {
  const { state, signIn } = useEntra();
  const { notice } = useNotify();
  const shown = useRef(new Set<string>());

  useEffect(() => {
    if (!state) return;
    const flagged = new Set(state.accounts.filter((a) => a.signInNeeded).map((a) => a.id));
    // Signed in again: a later expiry tells again.
    for (const id of shown.current) if (!flagged.has(id)) shown.current.delete(id);
    for (const account of state.accounts) {
      if (!account.signInNeeded || shown.current.has(account.id)) continue;
      shown.current.add(account.id);
      const used = connections.filter((c) => c.account?.id === account.id).map((c) => c.label);
      notice(
        `entra-${account.id}`,
        `Sign in again as ${account.username}`,
        used.length > 0
          ? `Microsoft asks for it before Ridestack or an AI assistant can read ${used.slice(0, 3).join(', ')}${used.length > 3 ? '…' : ''} again.`
          : 'Microsoft asks for it before its connections can be read again.',
        [{ label: 'Sign in', onClick: () => void signIn(account.username) }],
      );
    }
  }, [state, connections, notice, signIn]);

  return null;
}
