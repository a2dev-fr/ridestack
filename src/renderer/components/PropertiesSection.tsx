import { useCallback, useMemo } from 'react';
import { Button, Spinner, makeStyles, tokens } from '@fluentui/react-components';
import { Edit16Regular } from '@fluentui/react-icons';
import type { BrokerState } from '../hooks/useBroker';
import type { Selection } from '../App';
import type { EntityProperty } from '../../shared/types';
import { friendlyUtc } from '../../shared/dateRange';
import { useLoad } from '../hooks/useLoad';
import { LoadError } from './LoadError';
import { LockedButton } from './Locked';
import { useAllowed } from '../hooks/useTabEnvironment';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '20px' },
  page: { maxWidth: '760px', display: 'flex', flexDirection: 'column', gap: '16px' },
  actions: { display: 'flex', justifyContent: 'flex-end' },
  title: {
    margin: '0 0 4px',
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    fontWeight: tokens.fontWeightSemibold,
  },
  list: { margin: 0 },
  row: {
    display: 'grid',
    gridTemplateColumns: 'minmax(110px, 160px) minmax(0, 1fr)',
    columnGap: '12px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  key: {
    margin: 0,
    padding: '7px 0',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  value: {
    margin: 0,
    padding: '7px 0',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground1,
    overflowWrap: 'anywhere',
  },
});

const DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/;

/** "PT1M" → "1 min", "P14D" → "14 days"; the largest value Service Bus allows → "Never". */
function formatDuration(iso: string): string {
  const m = DURATION.exec(iso);
  if (!m) return iso;
  const [days, hours, minutes] = [m[1], m[2], m[3]].map((v) => Number(v ?? 0));
  const seconds = Number(m[4] ?? 0);
  // TimeSpan.MaxValue (P10675199DT2H48M5.4775807S): no limit.
  if (days >= 10_675_199) return 'Never';
  const parts: string[] = [];
  if (days) parts.push(`${days} day${days === 1 ? '' : 's'}`);
  if (hours) parts.push(`${hours} h`);
  if (minutes) parts.push(`${minutes} min`);
  if (seconds) parts.push(`${Math.round(seconds * 10) / 10} s`);
  return parts.join(' ') || '0 s';
}

/** 1536 → "1.5 KB", 1073741824 → "1 GB". */
function formatBytes(value: string): string {
  const n = Number(value);
  if (value === '' || !Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} byte${n === 1 ? '' : 's'}`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`;
}

function formatValue(p: EntityProperty): string {
  switch (p.format) {
    case 'date': {
      const ms = Date.parse(p.value);
      // Never accessed: the broker answers with year 1.
      if (Number.isNaN(ms) || new Date(ms).getUTCFullYear() < 2000) return 'Never';
      return `${friendlyUtc(ms, false)} UTC`;
    }
    case 'duration':
      return formatDuration(p.value);
    case 'bool':
      return p.value === 'true' ? 'Yes' : 'No';
    case 'bytes':
      return formatBytes(p.value);
    case 'count':
      return p.value === '' ? '—' : Number(p.value).toLocaleString('en-US');
    default:
      return p.value;
  }
}

interface Props {
  selection: Exclude<Selection, null>;
  /** From useBroker (stable): components don't call the broker on electronAPI. */
  load: BrokerState['getEntityProperties'];
  /** Opens the entity editor; absent where the broker can't edit this kind. Greyed when the environment locks it. */
  onEdit?: () => void;
}

/** The Properties tab: settings and figures of the entity, as its broker gives them. */
export function PropertiesSection({ selection, load, onEdit }: Props) {
  const styles = useStyles();
  const editLock = useAllowed().locked('manage');
  const read = useCallback(() => load(selection.id), [load, selection.id]);
  const {
    data: properties,
    error,
    retrying,
    failures,
    reload,
  } = useLoad<EntityProperty[]>(read, { message: `Couldn’t read the properties of "${selection.name}"` });

  const groups = useMemo(() => {
    const map = new Map<string, EntityProperty[]>();
    for (const p of properties ?? []) {
      const cat = p.category ?? 'Other';
      const list = map.get(cat);
      if (list) list.push(p);
      else map.set(cat, [p]);
    }
    return [...map.entries()];
  }, [properties]);

  return (
    <div className={styles.root}>
      <div className={styles.page}>
        {onEdit && (
          <div className={styles.actions}>
            {editLock ? (
              <LockedButton icon={<Edit16Regular />} reason={editLock}>
                Edit {selection.kind}…
              </LockedButton>
            ) : (
              <Button icon={<Edit16Regular />} onClick={onEdit}>
                Edit {selection.kind}…
              </Button>
            )}
          </div>
        )}
        {error ? (
          <LoadError error={error} title="Couldn’t read the properties" onRetry={reload} retrying={retrying} failures={failures} />
        ) : properties === null ? (
          <Spinner size="tiny" label="Loading properties…" labelPosition="after" style={{ justifyContent: 'flex-start' }} />
        ) : (
          groups.map(([title, items]) => (
            <section key={title}>
              <h2 className={styles.title}>{title}</h2>
              <dl className={styles.list}>
                {items.map((p) => (
                  <div key={p.label} className={styles.row}>
                    <dt className={styles.key}>{p.label}</dt>
                    <dd className={styles.value} data-copy-value={formatValue(p)} data-copy-what={`Property · ${p.label}`}>
                      {formatValue(p)}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
