import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Link,
  Select,
  Tab,
  TabList,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowDownload20Regular,
  ArrowLeft20Regular,
  Checkmark16Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  Clock16Regular,
  Delete20Regular,
  Dismiss16Regular,
  History20Regular,
  LockClosed16Regular,
} from '@fluentui/react-icons';
import type { ConnectionEnvironment, McpActivityEntry } from '../../../shared/types';
import { useMcpState } from '../../hooks/useMcp';
import { useSaveFile } from '../../hooks/useSaveFile';
import { EnvironmentBadge } from '../EnvironmentBadge';
import { SettingCard, useSettingsStyles } from './parts';

const useStyles = makeStyles({
  page: { display: 'flex', flexDirection: 'column', gap: '16px' },
  head: { display: 'flex', flexDirection: 'column', gap: '2px' },
  crumb: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold },
  crumbSep: { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  toolbar: { display: 'flex', alignItems: 'center', gap: '8px 12px', flexWrap: 'wrap' },
  spacer: { flex: '1 1 auto' },
  clients: { minWidth: '160px' },
  tableBox: {
    overflowX: 'auto',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderRadius: tokens.borderRadiusMedium,
  },
  table: { width: '100%', minWidth: '820px', borderCollapse: 'collapse', fontSize: tokens.fontSizeBase200 },
  th: {
    textAlign: 'left',
    padding: '8px 10px',
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground3,
    backgroundColor: tokens.colorNeutralBackground2,
    whiteSpace: 'nowrap',
  },
  td: { padding: '8px 10px', borderTop: `1px solid ${tokens.colorNeutralStroke3}`, verticalAlign: 'top' },
  expand: {
    display: 'inline-flex',
    alignItems: 'flex-start',
    gap: '4px',
    padding: 0,
    border: 'none',
    background: 'none',
    color: 'inherit',
    font: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    '& svg': { flexShrink: 0, marginTop: '2px', color: tokens.colorNeutralForeground3 },
  },
  open: { backgroundColor: tokens.colorSubtleBackgroundSelected },
  details: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: '12px 16px' },
  subhead: { margin: '0 0 4px', fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2 },
  code: {
    margin: 0,
    maxHeight: '220px',
    overflow: 'auto',
    padding: '8px 10px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke3),
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  time: { whiteSpace: 'nowrap', color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  where: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' },
  muted: { color: tokens.colorNeutralForeground3 },
  result: { display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' },
  done: { color: tokens.colorPaletteGreenForeground1 },
  locked: { color: tokens.colorPaletteDarkOrangeForeground1 },
  failed: { color: tokens.colorPaletteRedForeground1 },
  detail: { display: 'block', marginTop: '2px', color: tokens.colorNeutralForeground3, overflowWrap: 'anywhere' },
  foot: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});

export function formatTime(at: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${time}`;
}

/** How a request ended, in words: Done, Allowed by you, Refused, Denied by you, Not answered, Failed. */
export function ResultCell({ entry, withDetail = true }: { entry: McpActivityEntry; withDetail?: boolean }) {
  const styles = useStyles();
  const look =
    entry.result === 'done'
      ? {
          className: styles.done,
          icon: <Checkmark16Regular />,
          label: entry.approval === 'you' ? 'Allowed by you' : entry.approval === 'standing' ? 'Allowed until closed' : 'Done',
        }
      : entry.result === 'locked'
        ? { className: styles.locked, icon: <LockClosed16Regular />, label: 'Refused' }
        : entry.result === 'denied'
          ? { className: styles.failed, icon: <Dismiss16Regular />, label: 'Denied by you' }
          : entry.result === 'expired'
            ? { className: styles.locked, icon: <Clock16Regular />, label: 'Not answered' }
            : entry.result === 'withdrawn'
              ? { className: styles.locked, icon: <Dismiss16Regular />, label: 'Withdrawn' }
            : { className: styles.failed, icon: <Dismiss16Regular />, label: 'Failed' };
  return (
    <>
      <span className={mergeClasses(styles.result, look.className)}>
        {look.icon}
        {look.label}
      </span>
      {withDetail && entry.detail && <span className={styles.detail}>{entry.detail}</span>}
    </>
  );
}

type Filter = 'all' | 'changes' | 'refused';

function shownIn(e: McpActivityEntry, filter: Filter): boolean {
  if (filter === 'changes') return !!e.change;
  if (filter === 'refused') return e.result === 'locked' || e.result === 'denied' || e.result === 'expired' || e.result === 'withdrawn';
  return true;
}

const PAGE = 50;

/** Settings › AI assistants: what the log holds, and the way to it. */
export function ActivityCard({ onOpen }: { onOpen: () => void }) {
  const s = useSettingsStyles();
  const { activity } = useMcpState();
  const today = new Date().toDateString();
  const todays = activity.filter((e) => new Date(e.at).toDateString() === today).length;
  const last = activity.find((e) => !e.byUser);
  return (
    <SettingCard
      icon={<History20Regular />}
      title="Activity"
      description="Every request of an assistant and every unlock, kept 30 days on this computer, without message content. Usage statistics only count which tools are used, when they are on in Privacy."
      control={<Button onClick={onOpen}>Open activity</Button>}
    >
      <p className={s.hint}>
        {activity.length === 0
          ? 'No request yet.'
          : `${todays === 1 ? '1 request' : `${todays} requests`} today${last ? ` · last: ${last.client}, ${last.summary}, ${formatTime(last.at)}` : ''}`}
      </p>
    </SettingCard>
  );
}

/** Settings › AI assistants › Activity: the whole log, filtered, each request with what it asked and what it got. */
export function ActivityPage({ environments, onBack }: { environments: ConnectionEnvironment[]; onBack: () => void }) {
  const s = useSettingsStyles();
  const styles = useStyles();
  const { activity, allActivity, clearActivity } = useMcpState();
  const saveFile = useSaveFile();
  const [kept, setKept] = useState<McpActivityEntry[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [client, setClient] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    allActivity().then(
      (list) => alive && setKept(list),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [allActivity]);

  // Main's whole log, with what came since it was read (newest first).
  const entries = useMemo(() => {
    const known = new Set(kept.map((e) => e.id));
    return [...activity.filter((e) => !known.has(e.id)), ...kept].sort((a, b) => b.at - a.at);
  }, [activity, kept]);
  const clients = useMemo(() => [...new Set(entries.map((e) => e.client))].sort(), [entries]);
  const byClient = entries.filter((e) => !client || e.client === client);
  const filtered = byClient.filter((e) => shownIn(e, filter));
  const envByName = (name: string | undefined) => environments.find((e) => e.name === name);

  const exportLog = (): void => {
    const day = new Date().toISOString().slice(0, 10);
    void saveFile(`ridestack-ai-activity-${day}.json`, JSON.stringify(filtered, null, 2), 'the AI assistants’ activity');
  };

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <span className={styles.crumb}>
          <Button appearance="subtle" icon={<ArrowLeft20Regular />} aria-label="Back to AI assistants" onClick={onBack} />
          <Link as="button" onClick={onBack}>
            AI assistants
          </Link>
          <span className={styles.crumbSep} aria-hidden="true">
            ›
          </span>
          Activity
        </span>
        <p className={s.hint}>
          Every request and every unlock, newest first. Kept 30 days on this computer; message content is never written here.
        </p>
      </div>

      <div className={styles.toolbar}>
        <TabList size="small" selectedValue={filter} onTabSelect={(_, d) => setFilter(d.value as Filter)} aria-label="Show">
          <Tab value="all">All ({byClient.length})</Tab>
          <Tab value="changes">Changes ({byClient.filter((e) => shownIn(e, 'changes')).length})</Tab>
          <Tab value="refused">Refused ({byClient.filter((e) => shownIn(e, 'refused')).length})</Tab>
        </TabList>
        <Select className={styles.clients} size="small" aria-label="Client" value={client} onChange={(_, d) => setClient(d.value)}>
          <option value="">All clients</option>
          {clients.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
        <span className={styles.spacer} />
        <Button icon={<ArrowDownload20Regular />} disabled={filtered.length === 0} onClick={exportLog}>
          Export…
        </Button>
        <Button
          icon={<Delete20Regular />}
          disabled={entries.length === 0}
          onClick={() => {
            void clearActivity().then(() => setKept([]));
          }}
        >
          Clear
        </Button>
      </div>

      {filtered.length === 0 ? (
        <p className={s.hint}>Nothing here.</p>
      ) : (
        <div className={styles.tableBox}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.th}>Time</th>
                <th className={styles.th}>Client</th>
                <th className={styles.th}>Request</th>
                <th className={styles.th}>Connection</th>
                <th className={styles.th}>Result</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, shown).map((e) => {
                const env = envByName(e.connection?.environment);
                const isOpen = open === e.id;
                return (
                  <Fragment key={e.id}>
                    <tr className={isOpen ? styles.open : undefined}>
                      <td className={mergeClasses(styles.td, styles.time)}>{formatTime(e.at)}</td>
                      <td className={mergeClasses(styles.td, e.byUser && styles.muted)}>{e.client}</td>
                      <td className={styles.td}>
                        <button
                          type="button"
                          className={styles.expand}
                          aria-expanded={isOpen}
                          onClick={() => setOpen(isOpen ? null : e.id)}
                        >
                          {isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                          {e.summary}
                        </button>
                      </td>
                      <td className={styles.td}>
                        {e.connection ? (
                          <span className={styles.where}>
                            {env && <EnvironmentBadge environment={env} />}
                            {e.connection.label}
                          </span>
                        ) : (
                          <span className={styles.muted}>—</span>
                        )}
                      </td>
                      <td className={styles.td}>
                        <ResultCell entry={e} withDetail={false} />
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className={styles.open}>
                        <td className={styles.td} colSpan={5}>
                          <div className={styles.details}>
                            <div>
                              <p className={styles.subhead}>Asked with</p>
                              <pre className={styles.code}>
                                {e.byUser ? 'Your own action in Ridestack.' : e.args ? `${e.tool} ${e.args}` : `${e.tool} (no arguments)`}
                              </pre>
                            </div>
                            <div>
                              <p className={styles.subhead}>Answered</p>
                              <pre className={styles.code}>
                                {[e.detail ?? (e.result === 'done' ? 'Done.' : ''), e.durationMs !== undefined ? `(${e.durationMs.toLocaleString()} ms)` : '']
                                  .filter(Boolean)
                                  .join('\n')}
                              </pre>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > 0 && (
        <div className={styles.foot}>
          Showing {Math.min(shown, filtered.length)} of {filtered.length}
          {shown < filtered.length && (
            <Link as="button" onClick={() => setShown((n) => n + PAGE)}>
              Load earlier
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
