// Settings › Account (builds with accounts only): sign in for Pro, the plan, this computer.
import { useEffect } from 'react';
import { Button, MessageBar, MessageBarBody, makeStyles, tokens } from '@fluentui/react-components';
import {
  Checkmark16Regular,
  Desktop20Regular,
  Open16Regular,
  Payment20Regular,
  Person20Regular,
  SignOut20Regular,
} from '@fluentui/react-icons';
import { useAccount } from '../../hooks/useAccount';
import { AccountAvatar, OfflineLine, PlanSummary, ProBadge, SignInWaiting } from '../account/AccountParts';
import { SettingCard, useSettingsStyles } from './parts';

const useStyles = makeStyles({
  list: { margin: 0, padding: 0, listStyleType: 'none', display: 'flex', flexDirection: 'column', gap: '6px' },
  item: { display: 'flex', alignItems: 'center', gap: '8px', color: tokens.colorNeutralForeground1 },
  check: { color: tokens.colorBrandForeground1, flexShrink: 0 },
  actions: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  who: { display: 'flex', alignItems: 'center', gap: '12px' },
});

/** What Pro adds in 0.2. */
const PRO_FEATURES = [
  'AI assistants that act for you, through MCP',
  'Local brokers, empty or copied from your namespaces',
  'Search a whole namespace',
  'A backup before every purge',
];

export function AccountSection() {
  const s = useSettingsStyles();
  const styles = useStyles();
  const account = useAccount();
  const { state, refresh } = account;

  // Showing the account is a good moment to read the plan again.
  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!state) return null;
  const user = state.user;

  return (
    <div className={s.stack}>
      {account.error && (
        <MessageBar intent="error">
          <MessageBarBody>{account.error}</MessageBarBody>
        </MessageBar>
      )}
      {state.notice && (
        <MessageBar intent="warning">
          <MessageBarBody>{state.notice}</MessageBarBody>
        </MessageBar>
      )}

      {state.signIn ? (
        <SettingCard icon={<Person20Regular />} title="Signing in">
          <SignInWaiting
            code={state.signIn.userCode}
            expiresAt={state.signIn.expiresAt}
            onOpenAgain={() => account.openPage('activate')}
            onCancel={() => void account.cancelSignIn()}
          />
        </SettingCard>
      ) : !state.signedIn ? (
        <SettingCard
          icon={<ProBadge size="small" />}
          title="Ridestack Pro, for when you’re on call"
          description={
            state.trial.available
              ? 'Launch offer: free for 3 months, no card. Then 2,99 € a month instead of 3,99 €, or 29 € a year.'
              : '3,99 € a month, or 39,90 € a year.'
          }
        >
          <ul className={styles.list}>
            {PRO_FEATURES.map((f) => (
              <li key={f} className={styles.item}>
                <Checkmark16Regular className={styles.check} />
                {f}
              </li>
            ))}
          </ul>
          <div className={styles.actions}>
            {state.trial.available && (
              <Button appearance="primary" onClick={() => void account.signIn(true, 'settings')}>
                Start 3 free months
              </Button>
            )}
            <Button onClick={() => void account.signIn(false, 'settings')}>Sign in</Button>
            <Button appearance="transparent" icon={<Open16Regular />} onClick={() => account.openPage('pricing')}>
              What Pro adds
            </Button>
          </div>
          <span className={styles.note}>
            Already subscribed? Sign in with the same account. Both open ridestack.dev in your browser: Ridestack never sees
            your password.
          </span>
        </SettingCard>
      ) : (
        <>
          <SettingCard
            icon={<AccountAvatar state={state} />}
            title={user?.name ?? user?.email ?? 'Signed in'}
            description={user?.name ? user.email : undefined}
            control={
              <Button icon={<SignOut20Regular />} onClick={() => void account.signOut()}>
                Sign out
              </Button>
            }
          />
          <SettingCard
            icon={<Payment20Regular />}
            title="Plan"
            control={
              <Button icon={<Open16Regular />} onClick={() => account.openPage(state.pro ? 'account' : 'pricing')}>
                {state.pro ? 'Manage subscription' : 'Choose a plan'}
              </Button>
            }
          >
            <PlanSummary state={state}>
              {!state.pro && state.trial.available && (
                <div className={styles.actions}>
                  <Button appearance="primary" disabled={state.busy} onClick={() => void account.startTrial('settings')}>
                    Try Pro free for 3 months
                  </Button>
                </div>
              )}
            </PlanSummary>
          </SettingCard>
          <SettingCard
            icon={<Desktop20Regular />}
            title="This computer"
            description="Up to 3 computers per account. Sign one out from your account on ridestack.dev."
            control={
              <Button icon={<Open16Regular />} onClick={() => account.openPage('account')}>
                Manage computers
              </Button>
            }
          >
            <OfflineLine state={state} />
          </SettingCard>
        </>
      )}
    </div>
  );
}
