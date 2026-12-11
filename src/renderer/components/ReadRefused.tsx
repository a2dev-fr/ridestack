import { makeStyles, tokens } from '@fluentui/react-components';
import { CheckmarkCircle16Regular, ErrorCircle24Regular, Lightbulb16Regular } from '@fluentui/react-icons';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: '32px 16px' },
  card: { maxWidth: '640px', display: 'flex', flexDirection: 'column', gap: '12px' },
  head: { display: 'flex', alignItems: 'center', gap: '10px', color: tokens.colorPaletteDarkOrangeForeground1 },
  title: { margin: 0, fontSize: tokens.fontSizeBase500, lineHeight: tokens.lineHeightBase500, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1 },
  body: { margin: 0, color: tokens.colorNeutralForeground2 },
  box: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '12px 14px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  line: { display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2, '& svg': { flexShrink: 0, marginTop: '1px' } },
  ok: { color: tokens.colorPaletteGreenForeground1 },
});

interface Props {
  entity: string;
  /** Why it isn't read, as the broker's provider says it. */
  reason: string;
}

/** Instead of the list, where the broker can't let Ridestack read safely (design D15). */
export function ReadRefused({ entity, reason }: Props) {
  const styles = useStyles();
  return (
    <div className={styles.root}>
      <section className={styles.card} aria-labelledby="refused-title">
        <div className={styles.head}>
          <ErrorCircle24Regular />
          <h2 id="refused-title" className={styles.title}>
            Ridestack doesn’t read {entity} here
          </h2>
        </div>
        <p className={styles.body}>{reason}</p>
        <div className={styles.box}>
          <span className={styles.line}>
            <CheckmarkCircle16Regular className={styles.ok} />
            Still works: its counts, sending to it, purging it, its bindings and its dead letters.
          </span>
          <span className={styles.line}>
            <Lightbulb16Regular />
            To read its messages, upgrade RabbitMQ to 4.3 or later.
          </span>
        </div>
      </section>
    </div>
  );
}
