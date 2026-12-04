import type { ReactElement, ReactNode } from 'react';
import { Button, MenuItem, Tooltip, makeStyles, tokens, type ButtonProps } from '@fluentui/react-components';
import { LockClosed16Regular } from '@fluentui/react-icons';
import type { LockReason } from '../hooks/useTabEnvironment';

// A change the tab's environment locks (Settings › Environments): the command
// stays where it is, greyed, with a lock and the reason on hover, so the bar
// is the same in every tab.

const useStyles = makeStyles({
  tip: { maxWidth: '320px' },
  lock: { color: tokens.colorNeutralForegroundDisabled, flexShrink: 0 },
  item: { color: tokens.colorNeutralForegroundDisabled, '& svg': { color: tokens.colorNeutralForegroundDisabled } },
});

/** The tooltip's text: the title in bold, then the reason. */
export function LockedText({ reason }: { reason: LockReason }) {
  return (
    <span>
      <strong>{reason.title}.</strong> {reason.detail}
    </span>
  );
}

/** A tooltip with the reason around a locked control (which stays focusable). */
export function LockedTooltip({ reason, children }: { reason: LockReason; children: ReactElement }) {
  const styles = useStyles();
  return (
    <Tooltip content={{ children: <LockedText reason={reason} />, className: styles.tip }} relationship="description">
      {children}
    </Tooltip>
  );
}

/** The lock shown at the end of a locked command. */
export function LockMark({ className }: { className?: string }) {
  const styles = useStyles();
  return <LockClosed16Regular className={className ?? styles.lock} aria-hidden="true" />;
}

/** A button for a locked change: greyed but focusable, a lock at its end, the reason on hover. */
export function LockedButton({
  icon,
  reason,
  appearance,
  size,
  children,
}: {
  icon?: ReactElement;
  reason: LockReason;
  appearance?: ButtonProps['appearance'];
  size?: ButtonProps['size'];
  children?: ReactNode;
}) {
  return (
    <LockedTooltip reason={reason}>
      <Button icon={icon} appearance={appearance} size={size} disabledFocusable>
        {children}
        <LockMark />
      </Button>
    </LockedTooltip>
  );
}

/** A menu item for a locked change: greyed, a lock at its end, the reason on hover. */
export function LockedMenuItem({ icon, reason, children }: { icon?: ReactElement; reason: LockReason; children: ReactNode }) {
  const styles = useStyles();
  return (
    <LockedTooltip reason={reason}>
      <MenuItem icon={icon} className={styles.item} disabled secondaryContent={<LockMark />}>
        {children}
      </MenuItem>
    </LockedTooltip>
  );
}
