import type { ReactElement, ReactNode } from 'react';
import { Button, Tooltip, makeStyles, tokens } from '@fluentui/react-components';
import { useUi } from '../hooks/useSettings';
import { FEATURE_ACCOUNTS } from '../../shared/features';
import { ProBadge } from './account/AccountParts';

/**
 * Whether a future feature says it will be Pro. Only once accounts and Pro are released: until
 * then (1.0, free) upcoming features say "Soon" and promise no plan.
 */
const SHOW_PRO = FEATURE_ACCOUNTS;

const useStyles = makeStyles({
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '16px',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground3,
    borderTopWidth: '1px',
    borderRightWidth: '1px',
    borderBottomWidth: '1px',
    borderLeftWidth: '1px',
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: tokens.colorNeutralStroke2,
    borderRightColor: tokens.colorNeutralStroke2,
    borderBottomColor: tokens.colorNeutralStroke2,
    borderLeftColor: tokens.colorNeutralStroke2,
    color: tokens.colorNeutralForeground2,
    fontSize: '10px',
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: '14px',
    letterSpacing: '0.3px',
    textTransform: 'uppercase',
    whiteSpace: 'nowrap',
  },
  button: { gap: '6px' },
  pair: { display: 'inline-flex', alignItems: 'center', gap: '4px' },
});

/**
 * Small "Soon" pill marking a feature planned for a later version. `pro`: the feature will be
 * part of Ridestack Pro (docs/pro-features.md), so the Pro badge comes first, in a build with
 * accounts (SHOW_PRO).
 */
export function SoonChip({ pro = false }: { pro?: boolean }) {
  const styles = useStyles();
  const chip = <span className={styles.chip}>Soon</span>;
  if (!pro || !SHOW_PRO) return chip;
  return (
    <span className={styles.pair}>
      <ProBadge size="small" />
      {chip}
    </span>
  );
}

interface SoonButtonProps {
  icon?: ReactElement;
  children: ReactNode;
  /** What the feature will do, shown on hover. */
  description: string;
  /** A future Pro feature: the Pro badge, and the tooltip says so (in a build with accounts). */
  pro?: boolean;
  size?: 'small' | 'medium';
  appearance?: 'subtle' | 'secondary' | 'outline';
}

/**
 * Disabled placeholder for an upcoming feature; hidden when the user turns
 * off "Show upcoming features" in Settings › Interface.
 */
export function SoonButton({
  icon,
  children,
  description,
  pro = false,
  size = 'small',
  appearance = 'subtle',
}: SoonButtonProps) {
  const styles = useStyles();
  const ui = useUi();
  if (!ui.showUpcoming) return null;
  const when = pro && SHOW_PRO ? 'Coming with Ridestack Pro in a future version.' : 'Coming in a future version.';
  return (
    <Tooltip content={`${description} ${when}`} relationship="description">
      <Button
        className={styles.button}
        size={size}
        appearance={appearance}
        icon={icon}
        disabledFocusable
      >
        {children}
        <SoonChip pro={pro} />
      </Button>
    </Tooltip>
  );
}
