import { Button, makeStyles, tokens } from '@fluentui/react-components';
import { CheckmarkCircle20Regular, Copy16Regular, Dismiss16Regular, Send16Regular } from '@fluentui/react-icons';
import type { EntityRef } from '../../shared/types';

const useStyles = makeStyles({
  banner: {
    flexShrink: 0,
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px 12px',
    margin: '12px 16px 0',
    padding: '10px 10px 10px 14px',
    border: `1px solid ${tokens.colorPaletteGreenBorder1}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorPaletteGreenBackground1,
  },
  icon: { flexShrink: 0, color: tokens.colorPaletteGreenForeground1 },
  text: { flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column' },
  title: { fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1 },
  sub: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground2 },
  actions: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' },
});

interface Props {
  entity: EntityRef;
  /** What it is, in a line: "10 deliveries before dead-letter · messages never expire". */
  summary: string;
  /** Opens the editor to send to it (its topic, for a subscription); absent where sending is locked. */
  onCompose?: (destination: EntityRef) => void;
  onDismiss: () => void;
}

/** Over a new entity's tabs until its first message: it is ready, and what to do next. */
export function FreshEntityBanner({ entity, summary, onCompose, onDismiss }: Props) {
  const styles = useStyles();
  // A subscription takes its messages from its topic: the test message goes there.
  const target: EntityRef | null = entity.sendable
    ? entity
    : entity.parent
      ? { ...entity.parent, browsable: false, sendable: true }
      : null;
  return (
    <div className={styles.banner} role="status">
      <CheckmarkCircle20Regular className={styles.icon} />
      <div className={styles.text}>
        <span className={styles.title}>{entity.name} is ready</span>
        <span className={styles.sub}>{summary}</span>
      </div>
      <div className={styles.actions}>
        {onCompose && target && (
          <Button
            appearance="primary"
            size="small"
            icon={<Send16Regular />}
            title={target === entity ? undefined : `Sent to ${target.name}: ${entity.name} gets it if its rules take it`}
            onClick={() => onCompose(target)}
          >
            Send a test message
          </Button>
        )}
        <Button
          appearance="subtle"
          size="small"
          icon={<Copy16Regular />}
          onClick={() => void navigator.clipboard.writeText(entity.name).catch(() => undefined)}
        >
          Copy the name
        </Button>
        <Button appearance="subtle" size="small" icon={<Dismiss16Regular />} aria-label="Dismiss" onClick={onDismiss} />
      </div>
    </div>
  );
}
