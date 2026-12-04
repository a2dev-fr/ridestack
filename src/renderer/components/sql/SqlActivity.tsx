// The server's activity (lot 5, decision 7A): the traffic jam first (the session that blocks,
// then the ones waiting behind it, as cards in a row), the departures board of every session
// (who, which database, its state in split-flap letters, what it waits on, for how long, what it
// does), the waits of the moment, and the guarded cancel and kill: what it would undo read just
// before, refused for a system session or Ridestack's own, the session's id typed and the rules
// of the environment on PROD (SqlProdPanel, the journal). Read every 5 s while it shows, paused
// otherwise or on Pause. Main reads it on a connection of its own (sql/activity.ts).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  Select,
  Skeleton,
  SkeletonItem,
  Spinner,
  Tooltip,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { ArrowClockwise16Regular, Dismiss16Regular, DismissCircle16Regular, HourglassHalf16Regular, LockClosed16Regular, Pause16Regular, Play16Regular, Stop16Regular } from '@fluentui/react-icons';
import type { SqlActivity, SqlActivitySession, SqlAssessment, SqlConsent, SqlEngine, SqlKillAction, SqlKillPreview, SqlSessionState } from '../../../shared/types';
import { ACTIVITY_REFRESH_MS, duration, rightsMissing, sessionWord, waitSummary, waitWords } from '../../../shared/sqlActivity';
import { asAppError, useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { useAllowed } from '../../hooks/useTabEnvironment';
import type { AppError } from '../../../shared/errors';
import { LoadError } from '../LoadError';
import { LockedButton } from '../Locked';
import { useNameConfirmation } from '../NameConfirmation';
import { Pips } from './SqlParts';
import { activityShape, sameSessionRow } from './sqlActivityReading';
import { SqlProdPanel } from './SqlProdPanel';
import { isSqlCancelled, useSqlTab, type SqlActivityFocus } from './useSql';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  head: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '12px 18px 8px' },
  title: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  attn: { fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteMarigoldForeground1, fontWeight: tokens.fontWeightSemibold },
  spacer: { flex: 1 },
  body: { flex: 1, minHeight: 0, display: 'flex' },
  scroll: { flex: 1, minWidth: 0, overflowY: 'auto', padding: '0 18px 18px', display: 'flex', flexDirection: 'column', gap: '14px' },
  jam: {
    border: `1px solid ${tokens.colorPaletteMarigoldBorder2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorPaletteMarigoldBackground1,
    padding: '12px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  jamTitle: { fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase400 },
  chain: { display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '2px' },
  session: {
    flexShrink: 0,
    width: '190px',
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    textAlign: 'left',
    cursor: 'pointer',
    font: 'inherit',
    color: 'inherit',
  },
  head1: { ...shorthands.borderColor(tokens.colorPaletteRedBorder2), ...shorthands.borderWidth('2px') },
  sessionTop: { display: 'flex', alignItems: 'center', gap: '6px', fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: 'tabular-nums' },
  sessionAge: { marginLeft: 'auto', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  sessionWhat: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  actions: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' },
  section: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, textTransform: 'uppercase', letterSpacing: '0.02em', color: tokens.colorNeutralForeground3 },
  board: { width: '100%', borderCollapse: 'collapse', fontSize: tokens.fontSizeBase200 },
  th: { textAlign: 'left', fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground3, padding: '4px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, whiteSpace: 'nowrap' },
  td: { padding: '4px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, whiteSpace: 'nowrap', verticalAlign: 'middle' },
  row: { cursor: 'pointer', ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover } },
  rowOpen: { backgroundColor: tokens.colorSubtleBackgroundSelected },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontVariantNumeric: 'tabular-nums' },
  doing: { fontFamily: tokens.fontFamilyMonospace, maxWidth: '420px', overflow: 'hidden', textOverflow: 'ellipsis' },
  dim: { color: tokens.colorNeutralForeground3 },
  flaps: { display: 'inline-flex', gap: '1px' },
  flap: {
    display: 'inline-block',
    width: '11px',
    textAlign: 'center',
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '11px',
    lineHeight: '17px',
    borderRadius: '2px',
    backgroundColor: tokens.colorNeutralBackground5,
    color: tokens.colorNeutralForeground1,
  },
  stRun: { color: tokens.colorPaletteGreenForeground1 },
  stBlk: { color: tokens.colorPaletteRedForeground1, backgroundColor: tokens.colorPaletteRedBackground1 },
  stIdl: { color: tokens.colorPaletteMarigoldForeground1 },
  stSlp: { color: tokens.colorNeutralForeground3 },
  waits: { display: 'flex', flexDirection: 'column', gap: '6px', maxWidth: '640px' },
  wait: { display: 'grid', gridTemplateColumns: '180px 1fr 60px', alignItems: 'center', gap: '10px', fontSize: tokens.fontSizeBase200 },
  bar: { height: '8px', borderRadius: tokens.borderRadiusCircular, backgroundColor: tokens.colorNeutralBackground4, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: tokens.colorBrandBackground },
  panel: {
    width: '360px',
    flexShrink: 0,
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
    padding: '12px 14px',
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    backgroundColor: tokens.colorNeutralBackground2,
  },
  sql: {
    margin: 0,
    padding: '8px 10px',
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '11.5px',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    maxHeight: '260px',
    overflowY: 'auto',
  },
  facts: { display: 'grid', gridTemplateColumns: '100px 1fr', gap: '4px 10px', fontSize: tokens.fontSizeBase200 },
  effects: { margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '4px' },
  danger: {
    backgroundColor: tokens.colorPaletteRedBackground3,
    color: tokens.colorNeutralForegroundOnBrand,
    ':hover': { backgroundColor: tokens.colorPaletteRedForeground1, color: tokens.colorNeutralForegroundOnBrand },
  },
  refused: { padding: '8px 10px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3 },
});

const STATE_WORDS: Record<SqlEngine, Record<SqlSessionState, string>> = {
  sqlserver: { running: 'RUNNING', blocked: 'BLOCKED', idleInTx: 'OPEN TX', sleeping: 'SLEEPING' },
  postgres: { running: 'ACTIVE', blocked: 'BLOCKED', idleInTx: 'IDLE TX', sleeping: 'IDLE' },
};

const Flaps = memo(function Flaps({ engine, state }: { engine: SqlEngine; state: SqlSessionState }) {
  const styles = useStyles();
  const cls = state === 'running' ? styles.stRun : state === 'blocked' ? styles.stBlk : state === 'idleInTx' ? styles.stIdl : styles.stSlp;
  const word = STATE_WORDS[engine][state];
  return (
    <span className={styles.flaps} aria-label={word}>
      {[...word.padEnd(8, ' ')].map((c, i) => (
        <span key={i} className={mergeClasses(styles.flap, cls)} aria-hidden="true">
          {c}
        </span>
      ))}
    </span>
  );
});

/** What a session waits on, with what that means: a tooltip drawn again only when the wait changes. */
const WaitCell = memo(function WaitCell({ wait, tip }: { wait: string; tip: string }) {
  const styles = useStyles();
  return (
    <Tooltip relationship="description" content={tip}>
      <span className={styles.mono}>{wait}</span>
    </Tooltip>
  );
});

const firstLine = (sql: string | undefined): string => (sql ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);

const clock = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

const waitingCount = (a: SqlActivity): number => a.jams.reduce((s, j) => s + j.waiting.length, 0);

const who = (s: SqlActivitySession | undefined): string => (s ? [s.login, s.application].filter(Boolean).join(' · ') || '—' : 'not listed');

interface RowProps {
  s: SqlActivitySession;
  engine: SqlEngine;
  open: boolean;
  /** The login sees every session's statement: a row without one says "—", else "hidden". */
  seeAll: boolean;
  onToggle: (id: number) => void;
}

/** A session's row of the departures board: drawn again only when what it shows changes. */
const SessionRow = memo(
  function SessionRow({ s, engine, open, seeAll, onToggle }: RowProps) {
    const styles = useStyles();
    return (
      <tr
        className={mergeClasses(styles.row, open && styles.rowOpen)}
        onClick={() => onToggle(s.id)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onToggle(s.id);
        }}
        aria-selected={open}
      >
        <td className={mergeClasses(styles.td, styles.mono)}>{s.id}</td>
        <td className={styles.td}>
          {who(s)}
          {s.own ? <span className={styles.dim}> · yours</span> : s.system ? <span className={styles.dim}> · system</span> : null}
        </td>
        <td className={styles.td}>{s.database || '—'}</td>
        <td className={styles.td}>
          <Flaps engine={engine} state={s.state} />
        </td>
        <td className={styles.td}>
          {s.wait ? (
            <WaitCell wait={s.wait} tip={s.blockedBy.length ? `Waiting for ${s.blockedBy.map((b) => sessionWord(engine, b)).join(', ')}` : waitWords(engine, s.wait)} />
          ) : (
            <span className={styles.dim}>—</span>
          )}
        </td>
        <td className={mergeClasses(styles.td, styles.mono)}>{duration(s.seconds)}</td>
        <td className={mergeClasses(styles.td, styles.doing)}>{s.sql ? firstLine(s.sql) : <span className={styles.dim}>{seeAll ? '—' : 'hidden'}</span>}</td>
      </tr>
    );
  },
  (a, b) => a.engine === b.engine && a.open === b.open && a.seeAll === b.seeAll && a.onToggle === b.onToggle && sameSessionRow(a.s, b.s, duration),
);

interface Props {
  engine: SqlEngine;
  /** The view is on screen: it reads every 5 s. */
  shown: boolean;
  focus?: SqlActivityFocus;
}

function SqlActivityViewImpl({ engine, shown, focus }: Props) {
  const styles = useStyles();
  const { api, runOp } = useSqlTab();
  const { report } = useErrors();
  const notify = useNotify();
  const allowed = useAllowed();
  const [activity, setActivity] = useState<SqlActivity | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [failures, setFailures] = useState(0);
  const [live, setLive] = useState(true);
  const [open, setOpen] = useState<number | null>(focus?.id ?? null);
  const [databaseFilter, setDatabaseFilter] = useState(focus?.database ?? '');
  const [applicationFilter, setApplicationFilter] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const scope = focus?.database;
  const [ask, setAsk] = useState<{ id: number; action: SqlKillAction } | null>(null);
  const reading = useRef(false);
  // The time of the last read that worked, which the board says where it is paused or stale: a poll that found the board
  // as it was keeps the reading (and its time), so the time is kept apart.
  const [readAt, setReadAt] = useState(0);
  // What the board draws of the reading kept (activityShape): a poll that finds the same keeps it.
  const shape = useRef<string | null>(null);

  const read = useCallback(
    (quiet = false) => {
      if (reading.current) return Promise.resolve(null);
      reading.current = true;
      const p = quiet ? api.sqlActivity(scope) : runOp({ verb: 'Reading activity', label: scope ?? 'server' }, (opApi) => opApi.sqlActivity(scope));
      return p
        .then(
          (a) => {
            setReadAt(a.at);
            // A poll that finds the board as it was changes nothing; a read asked for (Refresh, after a kill) always shows.
            const now = activityShape(a, duration);
            if (!quiet || now !== shape.current) {
              shape.current = now;
              setActivity(a);
            }
            setError(null);
            setFailures(0);
            return a;
          },
          (err: unknown) => {
            if (isSqlCancelled(err)) {
              setError(asAppError(err, 'sqlActivity'));
              return null;
            }
            setError(report(err, { source: 'sql', message: 'Couldn’t read the server’s activity' }));
            setFailures((f) => f + 1);
            return null;
          },
        )
        .finally(() => {
          reading.current = false;
        });
    },
    [api, runOp, report, scope],
  );

  // Every 5 s while shown and live (not while the window is hidden: once more when it shows again); once when shown again.
  useEffect(() => {
    if (!shown) return;
    void read(false);
    if (!live) return;
    const poll = (): void => {
      if (!document.hidden) void read(true);
    };
    const t = setInterval(poll, ACTIVITY_REFRESH_MS);
    document.addEventListener('visibilitychange', poll);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [shown, live, read]);

  // The session asked for decides the database, once it is read: a jam lies where its head is, and a
  // query may have changed its database (USE), so the one named by Health or the console can differ.
  const [settled, setSettled] = useState(false);
  if (!settled && activity && focus?.id !== undefined) {
    setSettled(true);
    const where = activity.sessions.find((s) => s.id === focus.id)?.database;
    if (where) setDatabaseFilter(where);
  }

  const onDone = useCallback(
    (text: string, before: number) => {
      setAsk(null);
      void read().then((a) => {
        const after = a ? waitingCount(a) : null;
        notify.done(text, before > 0 && after !== null ? `Sessions waiting ${before} → ${after}` : undefined);
      });
    },
    [read, notify],
  );

  const focusId = focus?.id;
  // What the filters keep of the reading: worked out when the reading or a filter changes, not at each render.
  const board = useMemo(() => {
    if (!activity) return null;
    const byId = new Map(activity.sessions.map((s) => [s.id, s]));
    const applicationQuery = applicationFilter.trim().toLowerCase();
    const databases = [...new Set([databaseFilter, ...activity.sessions.map((s) => s.database)])].filter(Boolean).sort();
    const blockers = new Set(activity.jams.map((j) => j.head));
    const priority = (s: SqlActivitySession): number => s.id === focusId ? 0 : blockers.has(s.id) ? 1 : s.state === 'blocked' ? 2 : 3;
    const filtered = activity.sessions.filter((s) =>
      (!databaseFilter || s.database === databaseFilter || s.id === focusId && !s.database) &&
      (!applicationQuery || s.application.toLowerCase().includes(applicationQuery)) &&
      (!stateFilter || s.state === stateFilter),
    ).sort((a, b) => priority(a) - priority(b));
    const visible = new Set(filtered.map((s) => s.id));
    const matchesFocus = (j: SqlActivity['jams'][number]): boolean => j.head === focusId || j.waiting.some((s) => s.id === focusId);
    const jams = activity.jams
      .filter((j) => visible.has(j.head) || j.waiting.some((s) => visible.has(s.id)))
      .sort((a, b) => Number(matchesFocus(b)) - Number(matchesFocus(a)));
    const waits = waitSummary(filtered);
    return {
      byId,
      databases,
      filtered,
      jams,
      waits,
      filtering: !!databaseFilter || !!applicationQuery || !!stateFilter,
      // The count follows the filters; Ridestack's monitoring connection is never in it (main leaves it out).
      running: filtered.filter((s) => s.state === 'running').length,
      waiting: waitingCount(activity),
      jamsHidden: activity.jams.length - jams.length,
      maxWait: Math.max(1, ...waits.map((w) => w.sessions)),
    };
  }, [activity, databaseFilter, applicationFilter, stateFilter, focusId]);

  const toggleOpen = useCallback((id: number): void => setOpen((o) => (o === id ? null : id)), []);

  if (!activity || !board) {
    if (error) return <LoadError size="page" title="Couldn’t read the server’s activity" error={error} failures={failures} onRetry={() => void read()} />;
    return (
      <div className={styles.root} aria-busy="true">
        <div className={styles.head}>
          <span className={styles.title}>Activity</span>
        </div>
        <Skeleton aria-label="Reading the sessions" style={{ padding: '0 18px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <SkeletonItem size={72} />
          {[1, 2, 3, 4, 5].map((i) => (
            <SkeletonItem key={i} size={20} />
          ))}
        </Skeleton>
      </div>
    );
  }

  const { byId, databases, filtered, jams, waits, filtering, running, waiting, jamsHidden, maxWait } = board;
  const clearFilters = (): void => {
    setDatabaseFilter('');
    setApplicationFilter('');
    setStateFilter('');
  };
  const opened = open !== null ? byId.get(open) : undefined;
  const killLock = allowed.locked('change');

  const killButtons = (s: SqlActivitySession) => {
    const canCancel = engine === 'postgres' && (s.state === 'running' || s.state === 'blocked');
    const cancelTip = engine === 'sqlserver' ? 'SQL Server can’t cancel another session’s statement: only KILL ends it' : canCancel ? 'pg_cancel_backend: stops its query, the session stays' : 'It runs nothing: there is nothing to cancel';
    const killWord = engine === 'postgres' ? `Terminate PID ${s.id}…` : `Kill session ${s.id}…`;
    if (killLock) {
      return (
        <>
          {engine === 'postgres' && <LockedButton reason={killLock} icon={<DismissCircle16Regular />}>Cancel its query</LockedButton>}
          <LockedButton reason={killLock} icon={<Stop16Regular />}>
            {killWord}
          </LockedButton>
        </>
      );
    }
    const refuse = s.system ? 'The server’s own session: Ridestack never stops it' : s.own ? 'Ridestack’s own connection: close its tab instead' : null;
    return (
      <>
        <Tooltip relationship="description" content={refuse ?? cancelTip}>
          <Button icon={<DismissCircle16Regular />} disabledFocusable={!canCancel || !!refuse} onClick={() => setAsk({ id: s.id, action: 'cancel' })}>
            {engine === 'postgres' ? 'Cancel its query' : 'Cancel its statement'}
          </Button>
        </Tooltip>
        <Tooltip relationship="description" content={refuse ?? `${engine === 'postgres' ? 'pg_terminate_backend' : 'KILL'}: what it undoes shows first`}>
          <Button icon={<Stop16Regular />} disabledFocusable={!!refuse} onClick={() => setAsk({ id: s.id, action: 'kill' })}>
            {killWord}
          </Button>
        </Tooltip>
      </>
    );
  };

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <span className={styles.title}>Activity</span>
        <Tooltip relationship="description" content="Ridestack’s own monitoring connection is left out of these counts">
          <span className={styles.note}>
            {filtered.length < activity.sessions.length ? `${filtered.length} of ${activity.sessions.length}` : activity.sessions.length} session{activity.sessions.length === 1 ? '' : 's'} · {running} running
          </span>
        </Tooltip>
        {activity.jams.length > 0 && (
          <span className={styles.attn}>
            {activity.jams.length} traffic jam{activity.jams.length === 1 ? '' : 's'} · {waiting} waiting
            {jamsHidden > 0 ? ` · ${jamsHidden} hidden by the filters` : ''}
          </span>
        )}
        <Pips
          label="What the login may see and do"
          pips={[
            { label: 'Every session', on: activity.rights.seeAll, tip: activity.rights.seeAll ? 'Sees every session and its statement' : `Sees only its own: ask for ${activity.rights.seeRight}` },
            { label: 'Cancel · kill', on: activity.rights.signal, tip: activity.rights.signal ? 'May cancel and kill other sessions' : `Can’t stop other sessions: ask for ${activity.rights.signalRight}` },
          ]}
        />
        <span className={styles.spacer} />
        <span className={error ? styles.attn : styles.note}>
          {error ? `Stale · read at ${clock(readAt)}` : live ? 'Live · every 5 s' : `Paused · read at ${clock(readAt)}`}
        </span>
        <Button appearance="subtle" icon={live ? <Pause16Regular /> : <Play16Regular />} onClick={() => setLive((l) => !l)}>
          {live ? 'Pause' : 'Go live'}
        </Button>
        <Button appearance="subtle" icon={<ArrowClockwise16Regular />} onClick={() => void read()}>
          Refresh
        </Button>
      </div>
      <div className={styles.body}>
        <div className={styles.scroll}>
          {error && (
            <LoadError size="section" title={`Couldn’t refresh the activity: this is the read of ${clock(readAt)}`} error={error} failures={failures} autoRetry={false} onRetry={() => void read()} />
          )}
          {(activity.partial || rightsMissing(activity.rights).length > 0) && (
            <span className={styles.note}>{activity.partial ?? rightsMissing(activity.rights).join(' ')}</span>
          )}
          {focus?.id !== undefined && !byId.has(focus.id) && (
            <span className={styles.note}>{sessionWord(engine, focus.id)} is no longer active or is hidden by the login’s permissions.</span>
          )}
          <div className={styles.actions} role="group" aria-label="Filter activity">
            <Select size="small" aria-label="Filter by database" value={databaseFilter} onChange={(_, d) => setDatabaseFilter(d.value)}>
              <option value="">All databases</option>
              {databases.map((name) => <option key={name} value={name}>{name}</option>)}
            </Select>
            <Input size="small" aria-label="Filter by application" placeholder="Filter by application" value={applicationFilter} onChange={(_, d) => setApplicationFilter(d.value)} />
            <Select size="small" aria-label="Filter by state" value={stateFilter} onChange={(_, d) => setStateFilter(d.value)}>
              <option value="">All states</option>
              {Object.entries(STATE_WORDS[engine]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
            {filtering && (
              <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} onClick={clearFilters}>
                Clear the filters
              </Button>
            )}
          </div>
          {jams.map((jam) => {
            const head = byId.get(jam.head);
            const runsNothing = head && (head.state === 'idleInTx' || head.state === 'sleeping');
            return (
              <section key={jam.head} className={styles.jam} aria-label={`Traffic jam behind ${sessionWord(engine, jam.head)}`}>
                <div>
                  <div className={styles.jamTitle}>
                    {sessionWord(engine, jam.head)} holds {jam.waiting.length} other{jam.waiting.length === 1 ? '' : 's'}
                    {jam.circle ? ' (they wait for each other)' : ''}
                  </div>
                  <div className={styles.note}>
                    {!head
                      ? 'It isn’t listed: the login may not see it.'
                      : runsNothing
                        ? `it has kept a transaction open for ${duration(head.txSeconds ?? head.seconds)} and runs nothing: the ones behind wait for its locks`
                        : `it has been running for ${duration(head.seconds)}${head.wait ? `, waiting on ${head.wait}` : ''}: the ones behind wait for its locks`}
                  </div>
                </div>
                <div className={styles.chain}>
                  {[{ id: jam.head, depth: 0, blockedBy: 0 }, ...jam.waiting].slice(0, 12).map((w) => {
                    const s = byId.get(w.id);
                    return (
                      <button key={w.id} type="button" className={mergeClasses(styles.session, w.depth === 0 && styles.head1)} onClick={() => setOpen(w.id)}>
                        <span className={styles.sessionTop}>
                          {w.depth === 0 ? <LockClosed16Regular aria-hidden="true" /> : <HourglassHalf16Regular aria-hidden="true" />}
                          {sessionWord(engine, w.id)}
                          <span className={styles.sessionAge}>{s ? duration(w.depth === 0 ? (s.txSeconds ?? s.seconds) : s.seconds) : ''}</span>
                        </span>
                        <span className={styles.sessionWhat}>{who(s)}</span>
                        <span className={styles.sessionWhat}>
                          {w.depth === 0 ? (s ? `${STATE_WORDS[engine][s.state].toLowerCase()}${s.locks ? ` · holds ${s.locks} lock${s.locks === 1 ? '' : 's'}` : ''}` : '') : `waits for ${w.blockedBy}${s?.wait ? ` · ${s.wait}` : ''}`}
                        </span>
                      </button>
                    );
                  })}
                  {jam.waiting.length > 11 && <span className={styles.note}>and {jam.waiting.length - 11} more</span>}
                </div>
                {head && (
                  <div className={styles.actions}>
                    <Button appearance="secondary" onClick={() => setOpen(jam.head)}>
                      Show its last statement
                    </Button>
                    {killButtons(head)}
                  </div>
                )}
              </section>
            );
          })}

          <div className={styles.section}>Departures · who is on the server, what they wait on, for how long</div>
          <table className={styles.board}>
            <thead>
              <tr>
                <th className={styles.th}>{engine === 'postgres' ? 'PID' : 'Session'}</th>
                <th className={styles.th}>Who</th>
                <th className={styles.th}>Database</th>
                <th className={styles.th}>State</th>
                <th className={styles.th}>Waiting on</th>
                <th className={styles.th}>For</th>
                <th className={styles.th}>Doing</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td className={styles.td} colSpan={7}>
                    {filtering ? 'No sessions match the filters.' : 'No other sessions on the server.'}{' '}
                    {filtering && (
                      <Button size="small" appearance="transparent" onClick={clearFilters}>
                        Clear the filters
                      </Button>
                    )}
                  </td>
                </tr>
              )}
              {filtered.map((s) => (
                <SessionRow key={s.id} s={s} engine={engine} open={open === s.id} seeAll={activity.rights.seeAll} onToggle={toggleOpen} />
              ))}
            </tbody>
          </table>

          <div className={styles.section}>What the sessions wait on · now</div>
          {waits.length === 0 ? (
            <span className={styles.note}>No waits in the sessions shown.</span>
          ) : (
            <div className={styles.waits}>
              {waits.slice(0, 8).map((w) => (
                <div key={w.name} className={styles.wait}>
                  <Tooltip relationship="description" content={waitWords(engine, w.name)}>
                    <span className={styles.mono}>{w.name}</span>
                  </Tooltip>
                  <div className={styles.bar} aria-hidden="true">
                    <div className={styles.barFill} style={{ width: `${Math.round((w.sessions / maxWait) * 100)}%` }} />
                  </div>
                  <span className={styles.note}>
                    {w.sessions} session{w.sessions === 1 ? '' : 's'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {opened && (
          <aside className={styles.panel} aria-label={`${sessionWord(engine, opened.id)}`}>
            <div className={styles.actions}>
              <span className={styles.jamTitle}>
                {sessionWord(engine, opened.id)} · {who(opened)}
              </span>
              <span className={styles.spacer} />
              <Button appearance="subtle" icon={<Dismiss16Regular />} aria-label="Close" onClick={() => setOpen(null)} />
            </div>
            <pre className={styles.sql}>{opened.sql ?? (activity.rights.seeAll ? 'No statement yet.' : `Hidden: the login needs ${activity.rights.seeRight}.`)}</pre>
            <div className={styles.facts}>
              <span className={styles.dim}>State</span>
              <span>
                {STATE_WORDS[engine][opened.state].toLowerCase()}
                {opened.wait ? ` · ${opened.wait}` : ''}
              </span>
              <span className={styles.dim}>For</span>
              <span>{duration(opened.seconds)}</span>
              <span className={styles.dim}>Database</span>
              <span>{opened.database || '—'}</span>
              {opened.host && (
                <>
                  <span className={styles.dim}>From</span>
                  <span>{opened.host}</span>
                </>
              )}
              <span className={styles.dim}>Transaction</span>
              <span>
                {opened.txSeconds !== undefined
                  ? `open for ${duration(opened.txSeconds)}${opened.wrote ? ', it wrote' : ', read only so far'}${opened.locks ? ` · ${opened.locks} lock${opened.locks === 1 ? '' : 's'}` : ''}`
                  : 'none'}
              </span>
              {opened.blockedBy.length > 0 && (
                <>
                  <span className={styles.dim}>Waits for</span>
                  <span>{opened.blockedBy.map((b) => sessionWord(engine, b)).join(', ')}</span>
                </>
              )}
            </div>
            <div className={styles.actions}>{killButtons(opened)}</div>
          </aside>
        )}
      </div>
      {ask && <KillDialog engine={engine} id={ask.id} action={ask.action} waitingBefore={waiting} onClose={() => setAsk(null)} onDone={onDone} />}
    </div>
  );
}

/** The guarded cancel or kill: what it undoes, read now; the id typed and the rules where the environment has them. */
function KillDialog({
  engine,
  id,
  action,
  waitingBefore,
  onClose,
  onDone,
}: {
  engine: SqlEngine;
  id: number;
  action: SqlKillAction;
  waitingBefore: number;
  onClose: () => void;
  onDone: (text: string, before: number) => void;
}) {
  const styles = useStyles();
  const { runOp } = useSqlTab();
  const { report } = useErrors();
  const [preview, setPreview] = useState<SqlKillPreview | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [consent, setConsent] = useState<SqlConsent>({});
  const [rules, setRules] = useState<SqlAssessment | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const confirm = useNameConfirmation(preview?.askName ? preview.name : undefined, true);

  useEffect(() => {
    let live = true;
    runOp({ verb: 'Reading session', label: sessionWord(engine, id) }, (opApi) => opApi.sqlKillPreview(id, action)).then(
      (p) => live && setPreview(p),
      (err: unknown) => {
        if (!live) return;
        setError(isSqlCancelled(err) ? asAppError(err, 'sqlKillPreview') : report(err, { source: 'sql', message: 'Couldn’t read the session' }));
      },
    );
    return () => {
      live = false;
    };
  }, [runOp, engine, id, action, report]);

  const who = sessionWord(engine, id);
  const verb = action === 'cancel' ? (engine === 'postgres' ? 'Cancel its query' : 'Cancel its statement') : engine === 'postgres' ? `Terminate PID ${id}` : `Kill session ${id}`;
  const rulesOn = rules?.on === true;
  const ready = !!preview && !preview.refused && !preview.locked && (rulesOn ? rules?.verdict === 'go' : confirm.satisfied);

  const go = (): void => {
    if (!preview) return;
    setBusy(true);
    setFailed(null);
    runOp(
      { verb: action === 'cancel' ? 'Cancelling session' : 'Killing session', label: who },
      (opApi) => opApi.sqlKill(id, action, { ...consent, ...(confirm.required ? { typedName: preview.name } : {}) }),
    ).then(
      (r) => {
        setBusy(false);
        onDone(r.text, waitingBefore);
      },
      (err: unknown) => {
        setBusy(false);
        if (isSqlCancelled(err)) {
          setFailed('Stopped.');
          return;
        }
        const e = report(err, { source: 'sql', message: `Couldn’t ${action === 'cancel' ? 'cancel' : 'end'} ${who}` });
        setFailed(e.message);
      },
    );
  };

  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()} modalType="alert">
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{verb}?</DialogTitle>
          <DialogContent>
            {confirm.bar}
            {error ? (
              <LoadError size="section" title={`Couldn’t read ${who}`} error={error} />
            ) : !preview ? (
              <Spinner size="small" label={`Reading what ${who} holds…`} />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {preview.refused ? (
                  <div className={styles.refused}>{preview.refused}</div>
                ) : (
                  <>
                    <ul className={styles.effects}>
                      {preview.effects.map((e) => (
                        <li key={e}>{e}</li>
                      ))}
                    </ul>
                    <span className={styles.note}>
                      Runs <span className={styles.mono}>{preview.statement}</span> · needs {preview.right}
                      {preview.hasRight ? ' (granted to this login)' : ' — this login may lack it: the server would refuse'}.
                    </span>
                    {preview.locked && <div className={styles.refused}>{preview.locked}</div>}
                    {!preview.locked && <SqlProdPanel req={{ kind: 'kill', id, action }} consent={consent} onConsent={setConsent} onAssessment={setRules} refresh={0} />}
                    {!preview.locked && !rulesOn && confirm.field}
                  </>
                )}
                {failed && <div className={styles.refused}>{failed}</div>}
              </div>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{preview?.refused ? 'Close' : 'Cancel'}</Button>
            {preview && !preview.refused && (
              <Button appearance="primary" className={action === 'kill' && ready && !busy ? styles.danger : undefined} disabled={!ready || busy} onClick={go}>
                {busy ? 'Working…' : verb}
              </Button>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export const SqlActivityView = memo(SqlActivityViewImpl);
