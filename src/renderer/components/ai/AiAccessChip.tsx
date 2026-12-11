import { Tooltip, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { Eye12Regular, Edit12Regular, LockClosed12Regular, LockOpen12Regular, Pause12Regular } from '@fluentui/react-icons';
import { timeLeft, useMcpState } from '../../hooks/useMcp';

const useStyles = makeStyles({
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: '20px',
    padding: '0 6px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusMedium,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground2,
    fontFamily: 'inherit',
    fontSize: tokens.fontSizeBase100,
    lineHeight: '18px',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  button: { cursor: 'pointer', ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover } },
  change: { color: tokens.colorBrandForeground1, ...shorthands.borderColor(tokens.colorBrandStroke2) },
  locked: { color: tokens.colorNeutralForeground3 },
  open: { color: tokens.colorPaletteDarkOrangeForeground1, ...shorthands.borderColor(tokens.colorPaletteDarkOrangeBorder1) },
});

/**
 * What AI assistants may do with a saved connection, on the start page's
 * cards and rows while AI access is on. A locked one opens the unlock dialog;
 * an unlocked one locks again.
 */
export function AiAccessChip({ connectionId, label }: { connectionId: string; label: string }) {
  const styles = useStyles();
  const { status, access, showUnlock, lock } = useMcpState();
  const a = access[connectionId];
  if (!status?.enabled || !a || a.access === 'none') return null;
  if (status.pausedUntil !== undefined) {
    return (
      <span className={styles.chip}>
        <Pause12Regular />
        AI · Paused
      </span>
    );
  }
  if (a.unlocked) {
    return (
      <Tooltip content={`Unlocked for AI assistants, read-only: lock ${label} again now`} relationship="label">
        <button type="button" className={mergeClasses(styles.chip, styles.button, styles.open)} onClick={() => void lock(connectionId)}>
          <LockOpen12Regular />
          AI · Read, {timeLeft(a.unlocked.until)}
        </button>
      </Tooltip>
    );
  }
  if (a.access === 'locked') {
    return (
      <Tooltip content={`Locked for AI assistants: unlock ${label} read-only for a while`} relationship="label">
        <button type="button" className={mergeClasses(styles.chip, styles.button, styles.locked)} onClick={() => showUnlock({ connectionId })}>
          <LockClosed12Regular />
          AI · Locked
        </button>
      </Tooltip>
    );
  }
  return a.access === 'change' ? (
    <Tooltip content="AI assistants read it and ask for changes you approve in Ridestack" relationship="label">
      <span className={mergeClasses(styles.chip, styles.change)}>
        <Edit12Regular />
        AI · Read &amp; change
      </span>
    </Tooltip>
  ) : (
    <Tooltip content="AI assistants can read it" relationship="label">
      <span className={styles.chip}>
        <Eye12Regular />
        AI · Read
      </span>
    </Tooltip>
  );
}
