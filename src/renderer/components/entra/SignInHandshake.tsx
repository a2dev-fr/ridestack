import { useEffect, useState } from 'react';
import { Button, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { Key24Regular, PersonKey20Regular } from '@fluentui/react-icons';
import { SIGN_IN_TIMEOUT_MS } from '../../../shared/entra';
import logo from '../../assets/ridestack.png';

const useStyles = makeStyles({
  card: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '24px 32px',
    padding: '28px',
    borderRadius: tokens.borderRadiusXLarge,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow4,
  },
  waiting: { flexDirection: 'column', textAlign: 'center', padding: '40px 28px' },
  text: { flexGrow: 1, flexBasis: '360px', display: 'flex', flexDirection: 'column', gap: '6px' },
  waitingText: { flexGrow: 0, flexBasis: 'auto', maxWidth: '520px', alignItems: 'center' },
  title: { margin: 0, fontSize: tokens.fontSizeBase500, lineHeight: tokens.lineHeightBase500, fontWeight: tokens.fontWeightSemibold },
  body: { margin: 0, color: tokens.colorNeutralForeground2 },
  hands: { display: 'flex', alignItems: 'center' },
  node: {
    width: '56px',
    height: '56px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '14px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorPaletteMarigoldForeground1,
  },
  logo: { width: '30px', height: '30px' },
  wire: { width: '64px', height: '2px', backgroundColor: tokens.colorNeutralStroke1 },
  // Ridestack and Microsoft talking: a dashed line running between them.
  wireLive: {
    width: '120px',
    backgroundColor: 'transparent',
    backgroundImage: `linear-gradient(90deg, ${tokens.colorBrandStroke1} 50%, transparent 50%)`,
    backgroundSize: '12px 2px',
    animationName: { to: { backgroundPosition: '12px 0' } },
    animationDuration: '600ms',
    animationTimingFunction: 'linear',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  row: { display: 'flex', alignItems: 'center', gap: '12px' },
  ring: {
    width: '44px',
    height: '44px',
    borderRadius: '50%',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringInner: {
    width: '36px',
    height: '36px',
    borderRadius: '50%',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.colorNeutralBackground1,
    fontSize: tokens.fontSizeBase100,
    fontFamily: tokens.fontFamilyMonospace,
    fontVariantNumeric: 'tabular-nums',
  },
});

function Hands({ live }: { live: boolean }) {
  const styles = useStyles();
  return (
    <span className={styles.hands} aria-hidden>
      <span className={styles.node}>
        <img src={logo} alt="" className={styles.logo} />
      </span>
      <span className={mergeClasses(styles.wire, live && styles.wireLive)} />
      <span className={styles.node}>
        <Key24Regular />
      </span>
    </span>
  );
}

/** Before any account: what signing in gives, and the button. */
export function SignInIntro({ disabled, onSignIn }: { disabled: boolean; onSignIn: () => void }) {
  const styles = useStyles();
  return (
    <section className={styles.card} aria-labelledby="entra-intro-title">
      <Hands live={false} />
      <div className={styles.text}>
        <h2 id="entra-intro-title" className={styles.title}>
          Your Azure, without keys
        </h2>
        <p className={styles.body}>
          Sign in with Microsoft Entra ID: Ridestack finds the Service Bus namespaces and storage accounts your account sees, and shows
          what your Azure roles let you do on each before you open it. No key is stored, and Ridestack never sees your password.
        </p>
      </div>
      <Button appearance="primary" size="large" icon={<PersonKey20Regular />} disabled={disabled} onClick={onSignIn}>
        Sign in with Microsoft Entra ID
      </Button>
    </section>
  );
}

/** While Microsoft's page is open in the browser: the handshake, the time left, Cancel. */
export function SignInWaiting({ onCancel, directory }: { onCancel: () => void; directory?: string }) {
  const styles = useStyles();
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, SIGN_IN_TIMEOUT_MS - (now - start));
  const share = Math.round((left / SIGN_IN_TIMEOUT_MS) * 100);
  const minutes = Math.floor(left / 60_000);
  const seconds = Math.floor((left % 60_000) / 1000);
  return (
    <section className={mergeClasses(styles.card, styles.waiting)} aria-labelledby="entra-waiting-title">
      <Hands live />
      <div className={mergeClasses(styles.text, styles.waitingText)}>
        <h2 id="entra-waiting-title" className={styles.title} role="status">
          Continue in your browser
        </h2>
        <p className={styles.body}>
          Ridestack opened Microsoft’s sign-in page{directory ? ` for ${directory}` : ''} in your default browser. Sign in there: this page
          carries on by itself.
        </p>
      </div>
      <div className={styles.row}>
        <span
          className={styles.ring}
          style={{ background: `conic-gradient(${tokens.colorBrandStroke1} 0 ${share}%, ${tokens.colorNeutralStroke2} ${share}% 100%)` }}
          title="Time left to sign in"
        >
          <span className={styles.ringInner}>
            {minutes}:{String(seconds).padStart(2, '0')}
          </span>
        </span>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </section>
  );
}
