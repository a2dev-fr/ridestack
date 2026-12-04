import { makeStyles, tokens } from '@fluentui/react-components';
import { Server16Regular } from '@fluentui/react-icons';
import { useNamespace } from '../hooks/useNamespace';
import { useBrokerUi } from '../hooks/useBrokerInfo';

const useStyles = makeStyles({
  note: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    marginTop: '12px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
  },
  name: {
    color: tokens.colorNeutralForeground1,
    fontWeight: tokens.fontWeightSemibold,
  },
});

/** "Namespace: contoso-prod" line for confirmation dialogs; nothing when not connected. */
export function NamespaceNote({ label }: { label?: string }) {
  const styles = useStyles();
  const namespace = useNamespace();
  const container = useBrokerUi().container;
  if (!namespace) return null;
  return (
    <div className={styles.note}>
      <Server16Regular />
      {label ?? container}: <span className={styles.name}>{namespace}</span>
    </div>
  );
}
