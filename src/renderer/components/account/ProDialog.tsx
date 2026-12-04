// What a Pro feature asked for without Pro shows (builds with accounts only): what it does,
// the launch offer, and a way to start the free months or sign in. Opened with
// useAccount().showPro(feature); it closes by itself once Pro is open.
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  DialogTrigger,
  MessageBar,
  MessageBarBody,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Dismiss24Regular, Open16Regular } from '@fluentui/react-icons';
import { useAccount, type ProFeature } from '../../hooks/useAccount';
import { ProBadge, SignInWaiting } from './AccountParts';

const FEATURES: Record<ProFeature, { title: string; text: string }> = {
  ai: {
    title: 'AI assistants',
    text: 'Let Claude, Codex, Antigravity and other MCP clients read your queues and messages through Ridestack, within the limits you set. PROD stays locked.',
  },
  resendElsewhere: {
    title: 'Copies to another connection',
    text: 'Send messages, changed or not, to a queue or topic of another saved connection: a production case reproduced on a local broker, say. Never into PROD without typing the destination’s name.',
  },
};

const useStyles = makeStyles({
  surface: { maxWidth: '640px' },
  nowrap: { whiteSpace: 'nowrap' },
  title: { display: 'flex', alignItems: 'center', gap: '8px' },
  body: { display: 'flex', flexDirection: 'column', gap: '12px' },
  text: { color: tokens.colorNeutralForeground2 },
  offer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    padding: '12px',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  offerTitle: { fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1 },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  struck: { textDecorationLine: 'line-through' },
});

export function ProDialog() {
  const styles = useStyles();
  const account = useAccount();
  const { state, proFeature } = account;
  if (!state || !proFeature) return null;
  const feature = FEATURES[proFeature];
  const launch = Date.now() < Date.parse(state.trial.offerEndsAt);

  return (
    <Dialog open onOpenChange={(_, d) => !d.open && account.closePro()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle
            action={
              <DialogTrigger action="close">
                <Button appearance="subtle" aria-label="Close" icon={<Dismiss24Regular />} />
              </DialogTrigger>
            }
          >
            <span className={styles.title}>
              {feature.title}
              <ProBadge />
            </span>
          </DialogTitle>
          <DialogContent className={styles.body}>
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
            ) : (
              <>
                <span>{feature.text}</span>
                <span className={styles.text}>
                  Part of Pro, with AI assistants that act for you and a backup before every purge.
                </span>
                {state.trial.available && (
                  <div className={styles.offer}>
                    <span className={styles.offerTitle}>Launch offer: free for 3 months, no card</span>
                    <span className={styles.note}>
                      Then 2,99 € a month instead of <span className={styles.struck}>3,99 €</span>, or 29 € a year. Stop at
                      any time.
                    </span>
                  </div>
                )}
                {!state.trial.available && !launch && (
                  <span className={styles.note}>3,99 € a month, or 39,90 € a year. Stop at any time.</span>
                )}
                {state.trial.available && !state.signedIn && (
                  <span className={styles.note}>
                    You sign in on ridestack.dev in your browser, and the free months start on this computer right after.
                  </span>
                )}
              </>
            )}
          </DialogContent>
          {!state.signIn && (
            <>
              <DialogActions position="start">
                {!state.signedIn && (
                  <Button
                    className={styles.nowrap}
                    appearance="transparent"
                    onClick={() => void account.signIn(false, 'pro_dialog')}
                  >
                    Already subscribed? Sign in
                  </Button>
                )}
              </DialogActions>
              <DialogActions>
                <Button className={styles.nowrap} icon={<Open16Regular />} onClick={() => account.openPage('pricing')}>
                  See what Pro adds
                </Button>
                {state.trial.available && (
                  <Button
                    className={styles.nowrap}
                    appearance="primary"
                    disabled={state.busy}
                    onClick={() =>
                      void (state.signedIn ? account.startTrial('pro_dialog') : account.signIn(true, 'pro_dialog'))
                    }
                  >
                    Start my 3 free months
                  </Button>
                )}
              </DialogActions>
            </>
          )}
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
