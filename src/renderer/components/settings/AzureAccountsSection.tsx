import { useState } from 'react';
import { Avatar, Button, MessageBar, MessageBarBody, Spinner, Text, makeStyles, tokens } from '@fluentui/react-components';
import { Add20Regular, Delete16Regular, PersonKey20Regular, ShieldLock20Regular } from '@fluentui/react-icons';
import { entraCause } from '../../../shared/entra';
import type { EntraAccount, SavedConnection } from '../../../shared/types';
import { useEntra } from '../../hooks/useEntra';
import { RemoveAccountDialog } from '../entra/RemoveAccountDialog';
import { SettingCard } from './parts';

const useStyles = makeStyles({
  stack: { display: 'flex', flexDirection: 'column', gap: '8px' },
  warn: { color: tokens.colorPaletteDarkOrangeForeground1 },
  actions: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
});

interface Props {
  /** The saved connections, to say how many each account opens. */
  connections: SavedConnection[];
}

/** Settings › Azure accounts: the Microsoft Entra ID accounts signed in, and removing them. */
export function AzureAccountsSection({ connections }: Props) {
  const styles = useStyles();
  const entra = useEntra();
  const [removing, setRemoving] = useState<EntraAccount | null>(null);
  const state = entra.state;

  if (!state) return <Spinner size="small" label="Reading the accounts…" />;

  const failure = entra.error ? (entraCause(entra.error.message)?.lead ?? entra.error.message) : null;

  return (
    <div className={styles.stack}>
      {!state.configured && (
        <MessageBar intent="warning">
          <MessageBarBody>Microsoft Entra ID isn’t set up in this build of Ridestack yet.</MessageBarBody>
        </MessageBar>
      )}
      {failure && (
        <MessageBar intent="error">
          <MessageBarBody>{failure}</MessageBarBody>
        </MessageBar>
      )}
      {state.accounts.map((a) => {
        const used = connections.filter((c) => c.account?.id === a.id).length;
        return (
          <SettingCard
            key={a.id}
            icon={<Avatar name={a.name ?? a.username} size={32} />}
            title={a.name ? `${a.name} · ${a.username}` : a.username}
            description={
              <>
                {used === 0 ? 'No saved connection' : used === 1 ? 'Used by 1 connection' : `Used by ${used} connections`}
                {a.signInNeeded && <span className={styles.warn}> · Microsoft asks to sign in again</span>}
              </>
            }
            control={
              <span className={styles.actions}>
                {a.signInNeeded && (
                  <Button disabled={state.signingIn} onClick={() => void entra.signIn(a.username)}>
                    Sign in
                  </Button>
                )}
                <Button
                  appearance={a.signInNeeded ? 'subtle' : 'secondary'}
                  icon={<Delete16Regular />}
                  disabled={state.signingIn}
                  onClick={() => setRemoving(a)}
                >
                  Remove
                </Button>
              </span>
            }
          />
        );
      })}
      {state.accounts.length === 0 && (
        <SettingCard
          icon={<PersonKey20Regular />}
          title="No account signed in"
          description="Sign in to open Service Bus namespaces with your Azure roles, without any key."
        />
      )}
      <div className={styles.actions}>
        {state.signingIn ? (
          <>
            <Spinner size="tiny" label="Continue in your browser…" />
            <Button onClick={entra.cancel}>Cancel</Button>
          </>
        ) : (
          <Button icon={<Add20Regular />} disabled={!state.configured} onClick={() => void entra.signIn()}>
            Add an account
          </Button>
        )}
      </div>
      <SettingCard
        icon={<ShieldLock20Regular />}
        title="Where the sign-ins are kept"
        description={
          <Text size={200}>
            Encrypted with your Windows account, like the keys, on this computer only. Ridestack never sees your
            password. Removing an account deletes its sign-in from this computer; its connections stay and ask to sign in again.
          </Text>
        }
      />
      <RemoveAccountDialog
        account={removing}
        connections={connections}
        onCancel={() => setRemoving(null)}
        onConfirm={async (target) => {
          await entra.signOut(target.id);
          setRemoving(null);
        }}
      />
    </div>
  );
}
