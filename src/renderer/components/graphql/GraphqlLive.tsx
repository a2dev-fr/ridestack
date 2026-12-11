// Live (decision 12A, lot ③): subscriptions arrive like messages. On the left, the tab's
// subscriptions, each its own connection (up to 8): live, then ended. For the one shown: its
// address and protocol, the timeline of its connection (connected, ack, ping, the token renewed, a
// reconnection's gap, the close), the board of arrivals (newest first, the root field's scalars as
// columns, every event kept until the tab closes, up to 10,000), Pause (they wait, counted), Stop,
// a filter on this computer, Stop after N, Export as JSON Lines; an event opens as JSON. A close
// is explained (4401: Get a new token and reconnect). With reduced motion, nothing moves.
import { memo, useMemo, useState } from 'react';
import { Badge, Button, Input, MessageBar, MessageBarActions, MessageBarBody, MessageBarTitle, SpinButton, Tooltip, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { ArrowDownload16Regular, ArrowSync16Regular, Delete16Regular, Dismiss12Regular, Live16Regular, Pause16Regular, Play16Regular, Send16Regular, Stop16Regular, Flow16Regular } from '@fluentui/react-icons';
import { LIVE_MAX, PROTOCOL_LABEL, jsonLines, liveCell, liveColumns, matchesLive, gapNote, type LiveEventRow } from '../../../shared/gqlLive';
import { parseJsonText } from '../../../shared/jsonText';
import { JsonTree } from '../storage/JsonTree';
import { useSaveFile } from '../../hooks/useSaveFile';
import { isEnded, type LiveStore, type LiveSub } from './useLive';
import { TripPanel, useKept } from './GraphqlBridges';
import type { SavedConnection } from '../../../shared/types';

const useStyles = makeStyles({
  root: { display: 'flex', flex: 1, minHeight: 0, minWidth: 0 },
  list: { width: '220px', flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '2px', padding: '8px', borderRight: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2, overflowY: 'auto' },
  listHead: { fontSize: tokens.fontSizeBase100, textTransform: 'uppercase', letterSpacing: '0.06em', color: tokens.colorNeutralForeground3, margin: '8px 4px 4px' },
  item: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '5px 8px',
    border: 'none',
    borderRadius: tokens.borderRadiusMedium,
    background: 'transparent',
    textAlign: 'left',
    cursor: 'pointer',
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase200,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
  },
  itemOn: { backgroundColor: tokens.colorSubtleBackgroundSelected, fontWeight: tokens.fontWeightSemibold },
  itemName: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  dot: { width: '8px', height: '8px', borderRadius: '50%', flexShrink: 0, backgroundColor: tokens.colorNeutralStroke1 },
  dotLive: { backgroundColor: tokens.colorPaletteGreenBackground3, animationName: { '0%': { opacity: 1 }, '50%': { opacity: 0.35 }, '100%': { opacity: 1 } }, animationDuration: '1.6s', animationIterationCount: 'infinite', '@media (prefers-reduced-motion: reduce)': { animationName: 'none' } },
  dotWarn: { backgroundColor: tokens.colorPaletteMarigoldBackground3 },
  dotFail: { backgroundColor: tokens.colorPaletteRedBackground3 },
  note: { fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground3, padding: '6px 4px' },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  head: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '8px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  title: { fontFamily: tokens.fontFamilyMonospace, fontWeight: tokens.fontWeightSemibold, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '520px' },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  timeline: { display: 'flex', gap: '6px', flexWrap: 'wrap', padding: '6px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, maxHeight: '78px', overflowY: 'auto' },
  mark: { display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '1px 8px', borderRadius: '10px', fontSize: tokens.fontSizeBase100, border: `1px solid ${tokens.colorNeutralStroke2}`, color: tokens.colorNeutralForeground2, whiteSpace: 'nowrap' },
  markOk: { ...shorthands.borderColor(tokens.colorPaletteGreenBorder1), color: tokens.colorPaletteGreenForeground1 },
  markWarn: { ...shorthands.borderColor(tokens.colorPaletteMarigoldBorder1), color: tokens.colorPaletteMarigoldForeground1 },
  markFail: { ...shorthands.borderColor(tokens.colorPaletteRedBorder1), color: tokens.colorPaletteRedForeground1 },
  tools: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', padding: '6px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  stage: { flex: 1, minHeight: 0, display: 'flex' },
  board: { flex: 1, minWidth: 0, overflow: 'auto' },
  table: { borderCollapse: 'collapse', width: '100%', fontSize: tokens.fontSizeBase200, fontFamily: tokens.fontFamilyMonospace },
  th: { position: 'sticky', top: 0, textAlign: 'left', padding: '4px 10px', backgroundColor: tokens.colorNeutralBackground2, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, fontWeight: tokens.fontWeightSemibold, whiteSpace: 'nowrap' },
  td: { padding: '3px 10px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, whiteSpace: 'nowrap', maxWidth: '280px', overflow: 'hidden', textOverflow: 'ellipsis' },
  row: { cursor: 'pointer', ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover } },
  rowOn: { backgroundColor: tokens.colorSubtleBackgroundSelected },
  rowNew: { animationName: { from: { backgroundColor: tokens.colorPaletteGreenBackground1 }, to: { backgroundColor: 'transparent' } }, animationDuration: '1.2s', '@media (prefers-reduced-motion: reduce)': { animationName: 'none' } },
  gapRow: { color: tokens.colorPaletteMarigoldForeground1, fontStyle: 'italic' },
  err: { color: tokens.colorPaletteRedForeground1 },
  foot: { padding: '6px 12px', fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground3, borderTop: `1px solid ${tokens.colorNeutralStroke3}` },
  panel: { width: '38%', minWidth: '260px', maxWidth: '560px', borderLeft: `1px solid ${tokens.colorNeutralStroke2}`, display: 'flex', flexDirection: 'column', minHeight: 0 },
  panelHead: { padding: '8px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, display: 'flex', flexDirection: 'column', gap: '2px' },
  panelBody: { flex: 1, minHeight: 0, overflow: 'auto', padding: '8px 12px' },
  empty: { padding: '24px', color: tokens.colorNeutralForeground3, maxWidth: '560px', lineHeight: tokens.lineHeightBase300 },
  banner: { margin: '8px 12px 0' },
});

const clock = (t: number): string => {
  const d = new Date(t);
  return `${d.toLocaleTimeString('en-GB')}.${String(d.getMilliseconds()).padStart(3, '0')}`;
};

const stateLabel = (s: LiveSub): string =>
  s.state === 'connecting'
    ? 'Connecting…'
    : s.state === 'live'
      ? s.paused
        ? 'Paused · still connected'
        : 'Live'
      : s.state === 'reconnecting'
        ? 'Reconnecting…'
        : s.state === 'completed'
          ? 'Completed by the server'
          : s.state === 'stopped'
            ? 'Stopped'
            : s.state === 'closed'
              ? (s.close?.title ?? 'Closed')
              : 'Failed';

interface Props {
  store: LiveStore;
  version: number;
  shown: string | null;
  onShow: (liveId: string | null) => void;
  onCopy: (text: string, what: string) => void;
  onOpenInCounter: (sub: LiveSub) => void;
  /** Closes the Live tab. */
  onNew: () => void;
  /** Lot ⑤ (15A): the saved connections (a broker's, for an event's message and a trip). */
  connections: SavedConnection[];
  /** An event opened as a message: Resend… to a queue. */
  onResendEvent: (text: string) => void;
}

export const GraphqlLive = memo(function GraphqlLive({ store, version, shown, onShow, onCopy, onOpenInCounter, onNew, connections, onResendEvent }: Props) {
  const styles = useStyles();
  const subs = store.list();
  const running = subs.filter((s) => !isEnded(s));
  const ended = subs.filter(isEnded);
  const sub = (shown ? store.get(shown) : undefined) ?? subs[0];
  void version;

  return (
    <div className={styles.root}>
      <nav className={styles.list} aria-label="Subscriptions">
        <div className={styles.listHead}>Live {running.length}</div>
        {running.map((s) => (
          <SubItem key={s.liveId} sub={s} on={s === sub} onClick={() => onShow(s.liveId)} />
        ))}
        {!running.length && <div className={styles.note}>None listening.</div>}
        {ended.length > 0 && (
          <>
            <div className={styles.listHead}>Ended {ended.length}</div>
            {ended.map((s) => (
              <SubItem key={s.liveId} sub={s} on={s === sub} onClick={() => onShow(s.liveId)} />
            ))}
            <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => store.clearEnded()}>
              Clear ended
            </Button>
          </>
        )}
        <div className={styles.note}>Each one is its own connection · up to {LIVE_MAX}. Ctrl Enter on a subscription at the counter listens here.</div>
        <Button size="small" icon={<Live16Regular />} onClick={onNew}>
          New subscription
        </Button>
      </nav>
      {sub ? <SubView key={sub.liveId} sub={sub} store={store} version={sub.version} onCopy={onCopy} onOpenInCounter={onOpenInCounter} onShow={onShow} connections={connections} onResendEvent={onResendEvent} /> : <div className={styles.empty}>No subscription yet. Write one at the counter (a Subscriptions line of the sidebar), then Listen (Ctrl Enter): its events arrive here like messages.</div>}
    </div>
  );
});

function SubItem({ sub, on, onClick }: { sub: LiveSub; on: boolean; onClick: () => void }) {
  const styles = useStyles();
  const dot = sub.state === 'live' && !sub.paused ? styles.dotLive : sub.state === 'reconnecting' || sub.state === 'connecting' || sub.paused ? styles.dotWarn : sub.state === 'failed' || sub.state === 'closed' ? styles.dotFail : undefined;
  return (
    <button type="button" className={mergeClasses(styles.item, on && styles.itemOn)} onClick={onClick} aria-current={on || undefined} title={stateLabel(sub)}>
      <span className={mergeClasses(styles.dot, dot)} />
      <span className={styles.itemName}>{sub.name}</span>
      <Badge size="small" appearance="tint" color={isEnded(sub) ? 'informative' : 'success'}>
        {sub.count.toLocaleString()}
      </Badge>
    </button>
  );
}

type BoardRow = { kind: 'event'; e: LiveEventRow; isNew: boolean } | { kind: 'gap'; key: string; text: string; at: number };

const SubView = memo(function SubView({ sub, store, version, onCopy, onOpenInCounter, onShow, connections, onResendEvent }: { sub: LiveSub; store: LiveStore; version: number; onCopy: (t: string, w: string) => void; onOpenInCounter: (s: LiveSub) => void; onShow: (liveId: string) => void; connections: SavedConnection[]; onResendEvent: (text: string) => void }) {
  const [tripOpen, setTripOpen] = useKept(sub.liveId, 'open', false);
  const styles = useStyles();
  const saveFile = useSaveFile();
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<number | null>(null);
  const ended = isEnded(sub);

  // Columns from the first events; payloads parsed once per event.
  const firstPayloads = useMemo(() => sub.events.slice(0, 20).map((e) => safeJson(e.text)), [sub.events.length > 0 ? sub.events[0].seq : 0]); // eslint-disable-line react-hooks/exhaustive-deps -- the first events only change when the oldest go
  const columns = useMemo(() => liveColumns(firstPayloads), [firstPayloads]);
  const lastSeq = sub.events.length ? sub.events[sub.events.length - 1].seq : 0;
  const rows = useMemo<BoardRow[]>(() => {
    const out: BoardRow[] = [];
    const gaps = [...sub.gaps];
    for (let i = sub.events.length - 1; i >= 0 && out.length < 500; i--) {
      const e = sub.events[i];
      while (gaps.length && gaps[gaps.length - 1].afterSeq >= e.seq) {
        const g = gaps.pop()!;
        out.push({ kind: 'gap', key: `gap-${g.at}`, text: gapNote(g.ms), at: g.at });
      }
      if (!matchesLive(e.text, filter)) continue;
      out.push({ kind: 'event', e, isNew: lastSeq - e.seq < 3 });
    }
    return out;
  }, [sub.events, sub.gaps, filter, lastSeq]);
  const pickedEvent = picked !== null ? sub.events.find((e) => e.seq === picked) : undefined;
  const pickedRoot = useMemo(() => (pickedEvent ? parseJsonText(pickedEvent.text) : null), [pickedEvent]);
  void version;

  const exportLines = (): void => {
    void saveFile(`${sub.name}-${new Date(sub.startedAt).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.jsonl`, jsonLines([...sub.events, ...sub.waiting]), 'the events as JSON Lines');
  };

  return (
    <div className={styles.main}>
      <div className={styles.head}>
        <Badge appearance="filled" color={sub.state === 'live' ? (sub.paused ? 'warning' : 'success') : sub.state === 'failed' || sub.state === 'closed' ? 'danger' : 'informative'}>
          {stateLabel(sub)}
        </Badge>
        <span className={styles.title} title={sub.query}>
          S {sub.name}
        </span>
        {sub.protocol && (
          <Badge appearance="outline" color={sub.protocol === 'sse' ? 'warning' : 'brand'}>
            {PROTOCOL_LABEL[sub.protocol]}
          </Badge>
        )}
        {sub.plan && <span className={styles.muted}>{sub.plan.url}</span>}
        <span className={styles.muted}>
          · {sub.count.toLocaleString()} event{sub.count === 1 ? '' : 's'}
          {sub.renewsAt ? ` · the token renews ${new Date(sub.renewsAt).toLocaleTimeString('en-GB')}` : ''}
        </span>
      </div>
      {sub.marks.length > 0 && (
        <div className={styles.timeline} aria-label="The connection’s timeline">
          {sub.marks.slice(-12).map((m, i) => (
            <span key={`${m.at}-${i}`} className={mergeClasses(styles.mark, m.tone === 'ok' && styles.markOk, m.tone === 'warn' && styles.markWarn, m.tone === 'fail' && styles.markFail)} title={new Date(m.at).toLocaleTimeString('en-GB')}>
              {m.label}
            </span>
          ))}
        </div>
      )}
      {ended && (sub.close || sub.error) && sub.state !== 'stopped' && (
        <MessageBar className={styles.banner} intent={sub.state === 'completed' ? 'info' : 'error'} layout="multiline">
          <MessageBarBody>
            <MessageBarTitle>{sub.close ? 'The subscription stopped' : 'The subscription failed'}</MessageBarTitle>
            {sub.close ? `${sub.close.title}. ${sub.close.detail}` : sub.error} The {sub.count.toLocaleString()} events received stay here.
          </MessageBarBody>
          <MessageBarActions>
            <Button size="small" icon={<ArrowSync16Regular />} onClick={() => void store.restart(sub.liveId)?.then(onShow, () => undefined)}>
              {sub.close?.renew ? 'Get a new token and reconnect' : 'Start again'}
            </Button>
            <Button size="small" onClick={() => onOpenInCounter(sub)}>
              Open at the counter
            </Button>
          </MessageBarActions>
        </MessageBar>
      )}
      <div className={styles.tools}>
        {!ended && (
          <>
            <Button size="small" icon={sub.paused ? <Play16Regular /> : <Pause16Regular />} onClick={() => store.setPaused(sub.liveId, !sub.paused)}>
              {sub.paused ? `Resume${sub.waiting.length ? ` (${sub.waiting.length.toLocaleString()} waiting)` : ''}` : 'Pause'}
            </Button>
            <Button size="small" icon={<Stop16Regular />} onClick={() => store.stop(sub.liveId)}>
              Stop
            </Button>
          </>
        )}
        {ended && (
          <Button size="small" icon={<ArrowSync16Regular />} onClick={() => void store.restart(sub.liveId)?.then(onShow, () => undefined)}>
            Listen again
          </Button>
        )}
        <Input size="small" placeholder="Filter (on this computer)" value={filter} onChange={(_, d) => setFilter(d.value)} contentAfter={filter ? <Dismiss12Regular onClick={() => setFilter('')} /> : undefined} style={{ width: '200px' }} />
        <Tooltip content="Stops the subscription once this many events have come (empty: never)." relationship="description">
          <span className={styles.muted} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            Stop after
            <SpinButton size="small" min={1} max={1000000} step={100} value={sub.stopAfter} displayValue={sub.stopAfter === null ? '' : undefined} onChange={(_, d) => store.setStopAfter(sub.liveId, d.value ?? (d.displayValue ? Number(d.displayValue) : null))} style={{ width: '96px' }} disabled={ended} />
          </span>
        </Tooltip>
        <Button size="small" appearance="subtle" icon={<ArrowDownload16Regular />} disabled={!sub.events.length && !sub.waiting.length} onClick={exportLines}>
          Export
        </Button>
        <Button size="small" appearance="subtle" onClick={() => onOpenInCounter(sub)}>
          Open at the counter
        </Button>
        <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => store.remove(sub.liveId)}>
          {ended ? 'Remove' : 'Stop and remove'}
        </Button>
        <Button size="small" appearance={tripOpen ? 'primary' : 'subtle'} icon={<Flow16Regular />} onClick={() => setTripOpen(!tripOpen)} aria-pressed={tripOpen}>
          Trace from a broker
        </Button>
      </div>
      {tripOpen && <TripPanel sub={sub} connections={connections} onClose={() => setTripOpen(false)} />}
      <div className={styles.stage}>
        <div className={styles.board}>
          {sub.events.length === 0 ? (
            <div className={styles.empty}>{ended ? 'No event came.' : sub.paused && sub.waiting.length ? `${sub.waiting.length} waiting · shown on Resume.` : 'Waiting for the first event…'}</div>
          ) : (
            <table className={styles.table} aria-label="Arrivals">
              <thead>
                <tr>
                  <th className={styles.th}>Arrived</th>
                  {columns.map((c) => (
                    <th key={c.name} className={styles.th}>
                      {c.name}
                    </th>
                  ))}
                  <th className={styles.th}>Size</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) =>
                  r.kind === 'gap' ? (
                    <tr key={r.key} className={styles.gapRow}>
                      <td className={styles.td}>{clock(r.at)}</td>
                      <td className={styles.td} colSpan={columns.length + 1}>
                        — reconnected — {r.text}
                      </td>
                    </tr>
                  ) : (
                    <EventRow key={r.e.seq} e={r.e} isNew={r.isNew} columns={columns} on={picked === r.e.seq} onPick={() => setPicked(r.e.seq)} />
                  ),
                )}
              </tbody>
            </table>
          )}
        </div>
        {pickedEvent && (
          <aside className={styles.panel} aria-label="The event">
            <div className={styles.panelHead}>
              <b>Event #{pickedEvent.seq}</b>
              <span className={styles.muted}>
                arrived {clock(pickedEvent.at)} · {sub.name} · {pickedEvent.bytes.toLocaleString()} B{pickedEvent.errors ? ` · ${pickedEvent.errors} error${pickedEvent.errors === 1 ? '' : 's'}` : ''}
              </span>
              <span>
                <Button size="small" appearance="subtle" onClick={() => onCopy(pickedEvent.text, 'the event')}>
                  Copy
                </Button>
                <Button size="small" appearance="subtle" icon={<Send16Regular />} onClick={() => onResendEvent(pickedEvent.text)}>
                  Resend… to a queue
                </Button>
                <Button size="small" appearance="subtle" onClick={() => setPicked(null)}>
                  Close
                </Button>
              </span>
            </div>
            <div className={styles.panelBody}>{pickedRoot ? <JsonTree root={pickedRoot} text={pickedEvent.text} onCopy={onCopy} /> : <pre>{pickedEvent.text}</pre>}</div>
          </aside>
        )}
      </div>
      <div className={styles.foot}>
        {filter ? 'Filtered on this computer: the subscription still receives every event. ' : 'Newest first · the last 500 drawn, every event kept until you close the tab (up to 10,000) · Export as JSON Lines. '}
        {sub.paused && sub.waiting.length ? `${sub.waiting.length.toLocaleString()} waiting · shown on Resume.` : ''}
      </div>
    </div>
  );
});

const EventRow = memo(function EventRow({ e, isNew, columns, on, onPick }: { e: LiveEventRow; isNew: boolean; columns: ReturnType<typeof liveColumns>; on: boolean; onPick: () => void }) {
  const styles = useStyles();
  const payload = useMemo(() => safeJson(e.text), [e.text]);
  return (
    <tr className={mergeClasses(styles.row, on && styles.rowOn, isNew && styles.rowNew)} onClick={onPick} aria-selected={on}>
      <td className={styles.td}>{clock(e.at)}</td>
      {columns.map((c) => (
        <td key={c.name} className={mergeClasses(styles.td, e.errors > 0 && styles.err)}>
          {liveCell(payload, c)}
        </td>
      ))}
      <td className={styles.td}>{e.bytes.toLocaleString()} B</td>
    </tr>
  );
});

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
