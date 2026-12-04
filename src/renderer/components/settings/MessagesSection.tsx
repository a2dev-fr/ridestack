import type { ReactElement } from 'react';
import { Badge, Button, Select, Slider, makeStyles, tokens } from '@fluentui/react-components';
import { Live20Regular, TextBulletListLtr20Regular, Timer20Regular } from '@fluentui/react-icons';
import { DEFAULT_SETTINGS, type AppSettings } from '../../hooks/useSettings';
import { SettingCard, useSettingsStyles } from './parts';

const useStyles = makeStyles({
  slider: { width: '100%' },
  row: { display: 'flex', alignItems: 'center', gap: '16px' },
  value: {
    flexShrink: 0,
    minWidth: '150px',
    textAlign: 'right',
    fontWeight: tokens.fontWeightSemibold,
    fontVariantNumeric: 'tabular-nums',
  },
  ticks: {
    display: 'flex',
    justifyContent: 'space-between',
    marginTop: '-6px',
    paddingRight: '166px',
    fontSize: tokens.fontSizeBase100,
    color: tokens.colorNeutralForeground3,
  },
});

type NumberKey = 'liveIntervalMs' | 'pageBatchSize' | 'bulkBatchSize';

const SIZES = [10, 25, 50, 100, 150, 250];

/** Each setting as a few worded steps rather than a free number. */
const SLIDERS: {
  key: NumberKey;
  title: string;
  desc: string;
  icon: ReactElement;
  steps: number[];
  text: (v: number) => string;
  tick: (v: number) => string;
}[] = [
  {
    key: 'pageBatchSize',
    title: 'Messages per page',
    desc: 'Read when you open an entity, then each time you reach the end of the list.',
    icon: <TextBulletListLtr20Regular />,
    steps: SIZES,
    text: (v) => `${v} messages`,
    tick: (v) => String(v),
  },
  {
    key: 'liveIntervalMs',
    title: 'Live refresh',
    desc: 'How often Live looks for new messages. More often means more requests to the broker.',
    icon: <Live20Regular />,
    steps: [500, 1000, 2000, 5000, 10_000, 30_000, 60_000],
    text: (v) =>
      v < 1000 ? 'Twice a second' : v === 1000 ? 'Every second' : v < 60_000 ? `Every ${v / 1000} seconds` : 'Every minute',
    tick: (v) => (v < 60_000 ? `${v / 1000} s` : '1 min'),
  },
  {
    key: 'bulkBatchSize',
    title: 'Load all, per request',
    desc: 'How many messages Load all and Live read at once. Bigger is faster but heavier.',
    icon: <Timer20Regular />,
    steps: SIZES,
    text: (v) => `${v} per request`,
    tick: (v) => String(v),
  },
];

/** The step closest to a stored value (older versions allowed any number). */
function nearestIndex(steps: number[], value: number): number {
  let best = 0;
  for (let i = 1; i < steps.length; i++) {
    if (Math.abs(steps[i] - value) < Math.abs(steps[best] - value)) best = i;
  }
  return best;
}

interface Props {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
}

/** Settings › Loading messages: page size, Live interval and batch size, as worded sliders. */
export function MessagesSection({ settings, onSave }: Props) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const atDefaults = settings.messageTimeZone === DEFAULT_SETTINGS.messageTimeZone &&
    SLIDERS.every((d) => settings[d.key] === DEFAULT_SETTINGS[d.key]);

  return (
    <>
      <div className={s.stack}>
        <SettingCard
          icon={<Timer20Regular />}
          title="Message time zone"
          description="Use the same time zone for message times, date filters, and purge periods."
        >
          <Select
            aria-label="Message time zone"
            value={settings.messageTimeZone}
            onChange={(_, data) => onSave({ ...settings, messageTimeZone: data.value === 'local' ? 'local' : 'utc' })}
          >
            <option value="utc">UTC</option>
            <option value="local">Local time</option>
          </Select>
        </SettingCard>
        {SLIDERS.map((d) => {
          const value = settings[d.key];
          const index = nearestIndex(d.steps, value);
          const isDefault = value === DEFAULT_SETTINGS[d.key];
          return (
            <SettingCard
              key={d.key}
              icon={d.icon}
              title={
                <>
                  {d.title}{' '}
                  {isDefault && (
                    <Badge appearance="tint" color="informative" size="small">
                      Default
                    </Badge>
                  )}
                </>
              }
              description={d.desc}
            >
              <div className={styles.row}>
                <Slider
                  className={styles.slider}
                  min={0}
                  max={d.steps.length - 1}
                  step={1}
                  value={index}
                  aria-label={d.title}
                  aria-valuetext={d.text(d.steps[index])}
                  onChange={(_, data) => onSave({ ...settings, [d.key]: d.steps[data.value] })}
                />
                <span className={styles.value}>{d.text(d.steps[index])}</span>
              </div>
              <div className={styles.ticks} aria-hidden="true">
                {d.steps.map((v) => (
                  <span key={v}>{d.tick(v)}</span>
                ))}
              </div>
            </SettingCard>
          );
        })}
      </div>
      <div style={{ marginTop: 12 }}>
        <Button
          appearance="transparent"
          disabled={atDefaults}
          onClick={() =>
            onSave({
              ...settings,
              liveIntervalMs: DEFAULT_SETTINGS.liveIntervalMs,
              pageBatchSize: DEFAULT_SETTINGS.pageBatchSize,
              bulkBatchSize: DEFAULT_SETTINGS.bulkBatchSize,
              messageTimeZone: DEFAULT_SETTINGS.messageTimeZone,
            })
          }
        >
          Restore the defaults of this page
        </Button>
      </div>
    </>
  );
}
