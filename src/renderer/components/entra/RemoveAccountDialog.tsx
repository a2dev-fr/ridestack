import { Delete16Regular } from '@fluentui/react-icons';
import type { EntraAccount, SavedConnection } from '../../../shared/types';
import { ConfirmDialog } from '../ConfirmDialog';

interface Props {
  account: EntraAccount | null;
  connections: readonly SavedConnection[];
  onCancel: () => void;
  onConfirm: (account: EntraAccount) => Promise<void>;
}

/** Confirms removing a Microsoft Entra ID account and its tokens from this computer. */
export function RemoveAccountDialog({ account, connections, onCancel, onConfirm }: Props) {
  const used = account ? connections.filter((c) => c.account?.id === account.id).length : 0;
  return (
    <ConfirmDialog
      open={!!account}
      title={`Remove ${account?.username ?? 'this account'}?`}
      confirmLabel="Remove"
      confirmIcon={<Delete16Regular />}
      onCancel={onCancel}
      onConfirm={async () => {
        if (account) await onConfirm(account);
      }}
    >
      {account && (
        <>
          Sign-in tokens for <strong>{account.username}</strong> are removed from this computer.{' '}
          {used === 0
            ? 'Your Microsoft account itself is not affected.'
            : used === 1
              ? '1 saved connection uses it: it stays and will ask to sign in again.'
              : `${used} saved connections use it: they stay and will ask to sign in again.`}
        </>
      )}
    </ConfirmDialog>
  );
}
