// The account at the top right of the title bar (builds with accounts only): an avatar,
// with a Pro dot when Pro, that opens the account panel.
import { useState } from 'react';
import {
  Button,
  Divider,
  MessageBar,
  MessageBarBody,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { Open16Regular, Payment20Regular, Settings20Regular, SignOut20Regular } from '@fluentui/react-icons';
import { useAccount } from '../../hooks/useAccount';
import { AccountAvatar, LaunchOffer, OfflineLine, PlanSummary, SignInWaiting } from './AccountParts';

const useStyles = makeStyles({
  button: {
    minWidth: '36px',
    width: '36px',
    height: '32px',
    padding: 0,
  },
  surface: {
    width: '320px',
    padding: '16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  head: { display: 'flex', alignItems: 'center', gap: '12px' },
  who: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  name: {
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  email: {
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  title: { fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1 },
  text: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  actions: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
  menu: { display: 'flex', flexDirection: 'column', margin: '0 -8px' },
  menuItem: { justifyContent: 'flex-start', fontWeight: tokens.fontWeightRegular },
});

interface Props {
  className?: string;
  onOpenSettings: () => void;
}

export function AccountButton({ className, onOpenSettings }: Props) {
  const styles = useStyles();
  const account = useAccount();
  const { state } = account;
  const [open, setOpen] = useState(false);
  if (!state) return null;

  const user = state.user;
  const label = !state.signedIn
    ? 'Account: not signed in'
    : user
      ? `Account: ${user.name ?? user.email}, ${state.pro ? 'Pro' : 'Free'}`
      : 'Account';
  const close = () => setOpen(false);

  return (
    <Popover
      open={open}
      onOpenChange={(_, d) => {
        setOpen(d.open);
        // Opening the panel is a good moment to read the plan again.
        if (d.open) account.refresh();
      }}
      positioning="below-end"
      withArrow
    >
      <PopoverTrigger disableButtonEnhancement>
        <Tooltip content={label} relationship="label">
          <Button
            className={mergeClasses(styles.button, className)}
            appearance="subtle"
            icon={<AccountAvatar state={state} />}
            aria-expanded={open}
          />
        </Tooltip>
      </PopoverTrigger>
      <PopoverSurface className={styles.surface} aria-label="Account">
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
          <SignInWaiting
            code={state.signIn.userCode}
            expiresAt={state.signIn.expiresAt}
            onOpenAgain={() => account.openPage('activate')}
            onCancel={() => void account.cancelSignIn()}
          />
        ) : !state.signedIn ? (
          <>
            <div className={styles.who}>
              <span className={styles.title}>Not signed in</span>
              <span className={styles.text}>Everything Ridestack does for free works without an account.</span>
            </div>
            <LaunchOffer state={state}>
              <div className={styles.actions}>
                {state.trial.available ? (
                  <Button appearance="primary" size="small" onClick={() => void account.signIn(true, 'titlebar')}>
                    Start 3 free months
                  </Button>
                ) : (
                  <Button appearance="primary" size="small" onClick={() => account.openPage('pricing')}>
                    See Pro
                  </Button>
                )}
                <Button size="small" onClick={() => void account.signIn(false, 'titlebar')}>
                  Sign in
                </Button>
                <Button size="small" appearance="transparent" icon={<Open16Regular />} onClick={() => account.openPage('pricing')}>
                  What Pro adds
                </Button>
              </div>
            </LaunchOffer>
          </>
        ) : (
          <>
            <div className={styles.head}>
              <AccountAvatar state={state} large />
              <div className={styles.who}>
                <span className={styles.name}>{user?.name ?? user?.email ?? 'Signed in'}</span>
                {user?.name && <span className={styles.email}>{user.email}</span>}
              </div>
            </div>
            <PlanSummary state={state}>
              {!state.pro && state.trial.available && (
                <div className={styles.actions}>
                  <Button
                    appearance="primary"
                    size="small"
                    disabled={state.busy}
                    onClick={() => void account.startTrial('titlebar')}
                  >
                    Try Pro free for 3 months
                  </Button>
                </div>
              )}
            </PlanSummary>
            <OfflineLine state={state} />
            <Divider />
            <div className={styles.menu}>
              <Button
                className={styles.menuItem}
                appearance="subtle"
                icon={<Settings20Regular />}
                onClick={() => {
                  close();
                  onOpenSettings();
                }}
              >
                Account settings
              </Button>
              <Button
                className={styles.menuItem}
                appearance="subtle"
                icon={<Payment20Regular />}
                onClick={() => account.openPage(state.pro ? 'account' : 'pricing')}
              >
                {state.pro ? 'Manage subscription' : 'Plans and pricing'}
              </Button>
              <Button
                className={styles.menuItem}
                appearance="subtle"
                icon={<SignOut20Regular />}
                onClick={() => void account.signOut()}
              >
                Sign out
              </Button>
            </div>
          </>
        )}
      </PopoverSurface>
    </Popover>
  );
}
