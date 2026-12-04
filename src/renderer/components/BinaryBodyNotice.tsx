import { Button, makeStyles, shorthands, tokens } from '@fluentui/react-components';
import { DocumentText16Regular } from '@fluentui/react-icons';

const useStyles = makeStyles({
  notice: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '10px 12px',
    borderRadius: tokens.borderRadiusMedium,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground2,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
  },
  text: { flex: 1 },
});

interface Props {
  byteLength: number;
  disabled?: boolean;
  /** Drops the bytes so a text body can be typed instead. */
  onReplaceWithText: () => void;
}

/** Stands in for the body editor when the body isn't UTF-8 text: it is sent byte for byte. */
export function BinaryBodyNotice({ byteLength, disabled, onReplaceWithText }: Props) {
  const styles = useStyles();
  return (
    <div className={styles.notice}>
      <span className={styles.text}>
        Binary body ({byteLength.toLocaleString()} bytes, not UTF-8 text). It is sent unchanged.
      </span>
      <Button
        size="small"
        appearance="subtle"
        icon={<DocumentText16Regular />}
        disabled={disabled}
        onClick={onReplaceWithText}
      >
        Replace with text
      </Button>
    </div>
  );
}
