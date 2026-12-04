import { Button, Slider, Switch, makeStyles, tokens } from '@fluentui/react-components';
import { Eye20Regular, History20Regular, ShieldCheckmark20Regular } from '@fluentui/react-icons';
import { SNAPSHOT_SIZES, type AppSettings } from '../../hooks/useSettings';
import { PROD_ENVIRONMENT_ID, type ConnectionEnvironment, type SavedConnection } from '../../../shared/types';
import { BetaBadge, BrokerLogo } from '../../brokers/BrokerIdentity';
import { EnvironmentBadge } from '../EnvironmentBadge';
import { SettingCard, useSettingsStyles } from './parts';
import { FEATURE_OTHER_BROKERS, FEATURE_QUEUE_STORAGE } from '../../../shared/features';

const useStyles = makeStyles({
  head: { display: 'flex', alignItems: 'center', gap: '8px' },
  intro: { margin: '0 0 6px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  row: { display: 'flex', alignItems: 'center', gap: '16px' },
  slider: { width: '100%' },
  value: { flexShrink: 0, minWidth: '150px', textAlign: 'right', fontWeight: tokens.fontWeightSemibold },
  ticks: {
    display: 'flex',
    justifyContent: 'space-between',
    marginTop: '-6px',
    paddingRight: '166px',
    fontSize: tokens.fontSizeBase100,
    color: tokens.colorNeutralForeground3,
  },
  envRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '6px 0',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    ':last-child': { borderBottom: 'none' },
  },
  grow: { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: '8px' },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

interface Props {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  environments: ConnectionEnvironment[];
  connections: SavedConnection[];
}

/**
 * Settings › Loading messages › reads that take the messages and hand them back: RabbitMQ
 * snapshot reads (design D6, D24) and “Read the rest…” of an Azure Storage queue, which asks
 * the same question with the same settings. A build with Queue Storage only words it for that
 * and has no read size (Azure sets it).
 */
export function SnapshotSettings({ settings, onSave, environments, connections }: Props) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const rabbit = FEATURE_OTHER_BROKERS;
  const snap = settings.snapshot;
  const save = (next: Partial<AppSettings['snapshot']>): void => onSave({ ...settings, snapshot: { ...snap, ...next } });
  const index = Math.max(0, SNAPSHOT_SIZES.findIndex((n) => n >= snap.size));
  const asks = (id: string): boolean => snap.ask[id] !== false;
  const skipped = snap.skip
    .map((id) => connections.find((c) => c.id === id))
    .filter((c): c is SavedConnection => !!c);

  return (
    <div className={s.stack} style={{ marginTop: 20 }}>
      <div className={styles.head}>
        <BrokerLogo broker={rabbit ? 'rabbitmq' : 'queuestorage'} />
        <h2 className={s.groupTitle} style={{ margin: 0 }}>
          {rabbit ? 'RabbitMQ snapshot reads' : 'Reading past the first messages'}
        </h2>
        <BetaBadge broker={rabbit ? 'rabbitmq' : 'queuestorage'} size="small" />
      </div>
      <p className={styles.intro}>
        {rabbit
          ? 'Classic and quorum queues can’t be peeked: Ridestack takes the messages and hands them all back. Streams are read in place and are not concerned.'
          : 'Azure shows the first 32 messages of a storage queue without taking them. To read further (Read the rest…), Ridestack receives the messages and gives them back: each one counts one more read.'}
        {rabbit && FEATURE_QUEUE_STORAGE ? ' Read the rest… of an Azure Storage queue asks the same question.' : ''}
      </p>

      {rabbit && (
      <SettingCard
        icon={<Eye20Regular />}
        title="Messages per snapshot read"
        description="Fewer means a shorter hold on the queue. Ridestack never takes more than 1,000 at a time."
      >
        <div className={styles.row}>
          <Slider
            className={styles.slider}
            min={0}
            max={SNAPSHOT_SIZES.length - 1}
            step={1}
            value={index}
            aria-label="Messages per snapshot read"
            aria-valuetext={`${SNAPSHOT_SIZES[index]} messages`}
            onChange={(_, d) => save({ size: SNAPSHOT_SIZES[d.value] })}
          />
          <span className={styles.value}>{SNAPSHOT_SIZES[index].toLocaleString('en-US')} messages</span>
        </div>
        <div className={styles.ticks} aria-hidden="true">
          {SNAPSHOT_SIZES.map((v) => (
            <span key={v}>{v.toLocaleString('en-US')}</span>
          ))}
        </div>
      </SettingCard>
      )}

      <SettingCard
        icon={<ShieldCheckmark20Regular />}
        title={rabbit ? 'Ask before a snapshot read' : 'Ask before reading the rest'}
        description={
          rabbit
            ? 'Asked once per connection tab, before its first read. PROD always asks.'
            : 'Asked once per connection tab, before it first reads past the messages Azure shows. PROD always asks.'
        }
      >
        {environments.map((env) => {
          const prod = env.id === PROD_ENVIRONMENT_ID;
          return (
            <div key={env.id} className={styles.envRow}>
              <span className={styles.grow}>
                <EnvironmentBadge environment={env} />
                {prod && <span className={styles.muted}>always</span>}
              </span>
              <Switch
                checked={prod || asks(env.id)}
                disabled={prod}
                aria-label={`Ask on ${env.name}`}
                onChange={(_, d) => save({ ask: { ...snap.ask, [env.id]: d.checked } })}
              />
            </div>
          );
        })}
        <div className={styles.envRow}>
          <span className={styles.grow}>No environment</span>
          <Switch
            checked={asks('none')}
            aria-label="Ask on connections without an environment"
            onChange={(_, d) => save({ ask: { ...snap.ask, none: d.checked } })}
          />
        </div>
      </SettingCard>

      {skipped.length > 0 && (
        <SettingCard icon={<History20Regular />} title="Connections that no longer ask" description="You chose “Don’t ask again” on these.">
          {skipped.map((c) => {
            const env = environments.find((e) => e.id === c.environment);
            return (
            <div key={c.id} className={styles.envRow}>
              <span className={styles.grow}>
                <BrokerLogo broker={c.broker} />
                {c.label}
                {env && <EnvironmentBadge environment={env} />}
              </span>
              <Button size="small" onClick={() => save({ skip: snap.skip.filter((id) => id !== c.id) })}>
                Ask again
              </Button>
            </div>
            );
          })}
        </SettingCard>
      )}
    </div>
  );
}
