import type { ReactElement, ReactNode } from 'react';
import { Button, Tooltip, makeStyles, tokens } from '@fluentui/react-components';
import { useUi } from '../hooks/useSettings';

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
});

/** Small "Soon" pill marking a feature planned for a later version. */
export function SoonChip() {
  const styles = useStyles();
  return <span className={styles.chip}>Soon</span>;
}

interface SoonButtonProps {
  icon?: ReactElement;
  children: ReactNode;
  /** What the feature will do, shown on hover. */
  description: string;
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
  size = 'small',
  appearance = 'subtle',
}: SoonButtonProps) {
  const styles = useStyles();
  const ui = useUi();
  if (!ui.showUpcoming) return null;
  return (
    <Tooltip content={`${description} Coming in a future version.`} relationship="description">
      <Button
        className={styles.button}
        size={size}
        appearance={appearance}
        icon={icon}
        disabledFocusable
      >
        {children}
        <SoonChip />
      </Button>
    </Tooltip>
  );
}
