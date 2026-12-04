// Pieces of the account interface shared by the title bar's account panel (AccountButton),
// Settings › Account (AccountSection) and the Pro dialog (ProDialog).
import { useEffect, useState, type ReactNode } from 'react';
import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Open16Regular, Person16Regular } from '@fluentui/react-icons';
import type { AccountState } from '../../../shared/types';
import { dayLabel, daysLeft, initialsOf } from '../../hooks/useAccount';

/** The Pro gradient (Ridestack blue to violet), the same in both themes. */
const PRO_GRADIENT = 'linear-gradient(120deg, #0f6cbd 0%, #5b5fc7 55%, #8764b8 100%)';

/** A four-pointed sparkle, symmetric so it sits in the middle of the badge. */
const SPARKLE = 'M10 2Q11.2 8.8 18 10Q11.2 11.2 10 18Q8.8 11.2 2 10Q8.8 8.8 10 2Z';

const useStyles = makeStyles({
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '4px',
    flexShrink: 0,
    height: '20px',
    padding: '0 8px',
    borderRadius: '9999px',
    backgroundImage: PRO_GRADIENT,
    color: '#ffffff',
    fontFamily: tokens.fontFamilyBase,
    fontSize: '11px',
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: 1,
    whiteSpace: 'nowrap',
    '& svg': { display: 'block', width: '12px', height: '12px', flexShrink: 0, fill: 'currentColor' },
  },
  badgeSmall: {
    height: '16px',
    padding: '0 6px',
    gap: '3px',
    fontSize: '10px',
    '& svg': { width: '10px', height: '10px' },
  },
  avatar: {
    position: 'relative',
    display: 'grid',
    placeItems: 'center',
    flexShrink: 0,
    width: '24px',
    height: '24px',
    borderRadius: '50%',
    fontSize: '10px',
    fontWeight: tokens.fontWeightSemibold,
    backgroundColor: tokens.colorPaletteTealBackground2,
    color: tokens.colorPaletteTealForeground2,
  },
  avatarLarge: { width: '40px', height: '40px', fontSize: tokens.fontSizeBase300 },
  avatarNone: {
    backgroundColor: 'transparent',
    border: `1px dashed ${tokens.colorNeutralStroke1}`,
    color: tokens.colorNeutralForeground2,
    fontSize: '14px',
  },
  dot: {
    position: 'absolute',
    right: '-3px',
    bottom: '-3px',
    display: 'grid',
    placeItems: 'center',
    width: '12px',
    height: '12px',
    borderRadius: '50%',
    backgroundImage: PRO_GRADIENT,
    color: '#ffffff',
    boxShadow: `0 0 0 2px ${tokens.colorNeutralBackground2}`,
    '& svg': { display: 'block', width: '7px', height: '7px', fill: 'currentColor' },
  },
  plan: { display: 'flex', flexDirection: 'column', gap: '4px' },
  planTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  line: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  code: {
    alignSelf: 'flex-start',
    padding: '6px 12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '20px',
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '2px',
    color: tokens.colorNeutralForeground1,
    userSelect: 'all',
  },
  actions: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
  offer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '12px',
    borderRadius: tokens.borderRadiusLarge,
    border: '1px solid transparent',
    backgroundImage: `linear-gradient(${tokens.colorNeutralBackground1}, ${tokens.colorNeutralBackground1}), ${PRO_GRADIENT}`,
    backgroundOrigin: 'border-box',
    backgroundClip: 'padding-box, border-box',
  },
  struck: { textDecorationLine: 'line-through', color: tokens.colorNeutralForeground3 },
});

function Sparkle() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d={SPARKLE} />
    </svg>
  );
}

/** The Pro badge: a gradient pill with a sparkle. */
export function ProBadge({ size = 'medium', label = 'Pro' }: { size?: 'small' | 'medium'; label?: string }) {
  const styles = useStyles();
  return (
    <span className={mergeClasses(styles.badge, size === 'small' && styles.badgeSmall)}>
      <Sparkle />
      {label}
    </span>
  );
}

/** Initials of the signed-in user (a dashed person when signed out), with a Pro dot when Pro. */
export function AccountAvatar({ state, large }: { state: AccountState | null; large?: boolean }) {
  const styles = useStyles();
  const user = state?.user;
  return (
    <span className={mergeClasses(styles.avatar, large && styles.avatarLarge, !user && styles.avatarNone)} aria-hidden="true">
      {user ? initialsOf(user) : <Person16Regular />}
      {state?.pro && (
        <span className={styles.dot}>
          <Sparkle />
        </span>
      )}
    </span>
  );
}

/** "9:41" until `expiresAt`, updated every second. */
function useCountdown(expiresAt: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.round((expiresAt - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Signing in: the code to check in the browser, and how long it lasts. */
export function SignInWaiting({
  code,
  expiresAt,
  onOpenAgain,
  onCancel,
}: {
  code: string;
  expiresAt: number;
  onOpenAgain: () => void;
  onCancel: () => void;
}) {
  const styles = useStyles();
  const left = useCountdown(expiresAt);
  return (
    <div className={styles.plan}>
      <span className={styles.planTitle}>Finish signing in in your browser</span>
      <span className={styles.line}>
        Ridestack opened ridestack.dev/activate. Check that the page shows this code, then confirm.
      </span>
      <span className={styles.code}>{code}</span>
      <span className={styles.note}>Waiting for your browser · the code expires in {left}</span>
      <div className={styles.actions}>
        <Button size="small" icon={<Open16Regular />} onClick={onOpenAgain}>
          Open the page again
        </Button>
        <Button size="small" appearance="subtle" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** The launch offer, or the plain price once it is over. */
export function LaunchOffer({ state, children }: { state: AccountState | null; children?: ReactNode }) {
  const styles = useStyles();
  const launch = !state || Date.now() < Date.parse(state.trial.offerEndsAt);
  return (
    <div className={styles.offer}>
      <span className={styles.planTitle}>
        <ProBadge />
        {launch ? 'Free for 3 months, launch offer' : 'Ridestack Pro'}
      </span>
      <span className={styles.line}>
        AI assistants that act for you, a backup before every purge.{' '}
        {launch ? (
          <>
            No card, then 2,99 € a month instead of <span className={styles.struck}>3,99 €</span>.
          </>
        ) : (
          '3,99 € a month, or 39,90 € a year.'
        )}
      </span>
      {children}
    </div>
  );
}

/** What the signed-in account has: Pro (paid, granted), the free months, or Free. */
export function PlanSummary({ state, children }: { state: AccountState; children?: ReactNode }) {
  const styles = useStyles();
  const sub = state.subscription;
  if (!state.user) {
    return (
      <div className={styles.plan}>
        <span className={styles.planTitle}>Signed in</span>
        <span className={styles.line}>
          {state.offline
            ? 'Ridestack couldn’t reach ridestack.dev to read your plan. It tries again on its own.'
            : 'Ridestack is reading your plan…'}
        </span>
        {children}
      </div>
    );
  }
  if (state.pro && sub?.source === 'trial' && sub.endsAt) {
    const days = daysLeft(sub.endsAt);
    return (
      <div className={styles.plan}>
        <span className={styles.planTitle}>
          <ProBadge label="Pro trial" />
        </span>
        <span className={styles.line}>
          {days === 1 ? '1 day left' : `${days} days left`} · ends on {dayLabel(sub.endsAt)}
        </span>
        <span className={styles.note}>No card on file: then Ridestack goes back to Free, nothing is lost.</span>
        {children}
      </div>
    );
  }
  if (state.pro) {
    return (
      <div className={styles.plan}>
        <span className={styles.planTitle}>
          <ProBadge />
        </span>
        <span className={styles.line}>
          {!sub?.endsAt
            ? 'Pro, with no end date'
            : sub.source === 'paddle'
              ? `Renews on ${dayLabel(sub.endsAt)}`
              : `Until ${dayLabel(sub.endsAt)}`}
        </span>
        {children}
      </div>
    );
  }
  return (
    <div className={styles.plan}>
      <span className={styles.planTitle}>Free</span>
      <span className={styles.line}>Everything Ridestack does today, on every broker.</span>
      {sub && !sub.active && sub.endsAt && (
        <span className={styles.note}>
          {sub.source === 'trial' ? 'Your free months' : 'Your Pro subscription'} ended on {dayLabel(sub.endsAt)}.
        </span>
      )}
      {state.plan === 'pro' && !state.pro && (
        <span className={styles.note}>
          Pro is paused: Ridestack hasn’t reached ridestack.dev for 14 days. Connect to the internet to check your plan.
        </span>
      )}
      {children}
    </div>
  );
}

/** "This computer works offline until 10 November." */
export function OfflineLine({ state }: { state: AccountState }) {
  const styles = useStyles();
  if (!state.pro || state.validUntil === null) return null;
  return (
    <span className={styles.note}>
      {state.offline ? 'Offline: your plan is the last one read. ' : ''}This computer works offline until{' '}
      {dayLabel(state.validUntil)}.
    </span>
  );
}
