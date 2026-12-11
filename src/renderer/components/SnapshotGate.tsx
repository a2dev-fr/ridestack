import { useState, type ReactElement } from 'react';
import { Button, Checkbox, makeStyles, tokens } from '@fluentui/react-components';
import {
  ArrowClockwise20Regular,
  ArrowRight16Regular,
  Eye20Regular,
  Lightbulb16Regular,
  MailInbox20Regular,
  ShieldKeyhole16Regular,
} from '@fluentui/react-icons';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: '28px 16px' },
  gate: { maxWidth: '720px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px', textAlign: 'center' },
  steps: { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'stretch', gap: '8px' },
  step: {
    position: 'relative',
    width: '168px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '6px',
    padding: '18px 12px 14px',
    borderRadius: tokens.borderRadiusXLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  stepNumber: {
    position: 'absolute',
    top: '-10px',
    left: 'calc(50% - 10px)',
    width: '20px',
    height: '20px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: '20px',
  },
  stepIcon: {
    display: 'grid',
    placeItems: 'center',
    width: '40px',
    height: '40px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
  },
  stepTitle: { fontWeight: tokens.fontWeightSemibold },
  stepText: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200 },
  arrow: { alignSelf: 'center', color: tokens.colorNeutralForeground4 },
  title: { margin: 0, fontSize: tokens.fontSizeBase500, lineHeight: tokens.lineHeightBase500, fontWeight: tokens.fontWeightSemibold },
  body: { margin: 0, color: tokens.colorNeutralForeground2 },
  note: { display: 'flex', alignItems: 'center', gap: '6px', margin: 0, color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

interface Props {
  /** The queue's name. */
  entity: string;
  /** Messages in the queue, when its count is known. */
  count?: number;
  /** At most this many are taken. */
  size: number;
  prod: boolean;
  /** "Don't ask again for …" can be remembered for this connection. */
  canRemember: boolean;
  connectionLabel?: string;
  onRead: (remember: boolean) => void;
}

/** Before a RabbitMQ snapshot read (design D6): what happens, in three steps, then read. */
export function SnapshotGate({ entity, count, size, prod, canRemember, connectionLabel, onRead }: Props) {
  const styles = useStyles();
  const [remember, setRemember] = useState(false);
  const n = count !== undefined ? Math.min(count, size) : size;
  const all = count !== undefined && count <= size;
  const step = (num: number, icon: ReactElement, title: string, text: string) => (
    <div className={styles.step}>
      <span className={styles.stepNumber}>{num}</span>
      <span className={styles.stepIcon}>{icon}</span>
      <span className={styles.stepTitle}>{title}</span>
      <span className={styles.stepText}>{text}</span>
    </div>
  );
  const arrow = <ArrowRight16Regular className={styles.arrow} aria-hidden="true" />;

  return (
    <div className={styles.root}>
      <section className={styles.gate} aria-labelledby="snapshot-title">
        <div className={styles.steps} aria-label="How a snapshot read works">
          {step(1, <MailInbox20Regular />, 'Take', `Ridestack takes ${all ? `the ${n.toLocaleString('en-US')}` : `up to ${n.toLocaleString('en-US')}`} messages from ${entity}`)}
          {arrow}
          {step(2, <Eye20Regular />, 'Show', 'You read them here, as they were at that moment')}
          {arrow}
          {step(3, <ArrowClockwise20Regular />, 'Hand back', `They return to ${entity} within a second`)}
        </div>
        <h2 id="snapshot-title" className={styles.title}>
          RabbitMQ can’t peek: Ridestack reads a snapshot
        </h2>
        <p className={styles.body}>
          The messages come back marked redelivered, and their order can change. A consumer running right now could
          receive one of them in the meantime.
        </p>
        <Button appearance="primary" size="large" icon={<Eye20Regular />} onClick={() => onRead(remember)}>
          {all ? `Read ${n.toLocaleString('en-US')} message${n === 1 ? '' : 's'}` : `Read the first ${n.toLocaleString('en-US')} messages`}
        </Button>
        {canRemember && (
          <Checkbox
            checked={remember}
            onChange={(_, d) => setRemember(!!d.checked)}
            label={`Don’t ask again for ${connectionLabel ?? 'this connection'}`}
          />
        )}
        {prod && (
          <p className={styles.note}>
            <ShieldKeyhole16Regular />
            On a PROD connection, Ridestack always asks.
          </p>
        )}
        <p className={styles.note}>
          <Lightbulb16Regular />
          Streams are read in place, without taking anything.
        </p>
      </section>
    </div>
  );
}
