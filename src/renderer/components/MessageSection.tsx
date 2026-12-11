import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Button,
  Input,
  ProgressBar,
  Skeleton,
  SkeletonItem,
  Spinner,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  Clock16Regular,
  Dismiss16Regular,
  ErrorCircle24Regular,
  History16Regular,
  Info16Regular,
  Live16Regular,
  MailInbox24Regular,
  Search16Regular,
} from '@fluentui/react-icons';
import { MessageList, type MessageRow, type RowClickModifiers } from './MessageList';
import { DateRangeFilter } from './DateRangeFilter';
import { ConfirmDialog } from './ConfirmDialog';
import { ResendDialog, type ResendMode } from './ResendDialog';
import { entityLabel, sendableGroups, type BrokerState } from '../hooks/useBroker';
import { useUi } from '../hooks/useSettings';
import { roleLock, useAllowed } from '../hooks/useTabEnvironment';
import { useBrokerInfo, useBrokerUi, useCapabilities } from '../hooks/useBrokerInfo';
import { TOAST_RESERVE, useErrorToastOpen } from '../hooks/useNotify';
import type {
  DateRange,
  EntityId,
  EntityRef,
  MessageAction,
  MessageDto,
  MessageFile,
  ResubmitOptions,
  StreamStart,
} from '../../shared/types';
import { startCursor } from '../../shared/streamStart';
import { dateRangeBounds, hasDateRange, isWithinBounds } from '../../shared/dateRange';
import { toFileBody } from '../../shared/messageBody';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useSaveFile } from '../hooks/useSaveFile';
import { resubmitsToOrigin, type MessageListController } from '../commands';
import { useSnapshotGate } from '../hooks/useSnapshotGate';
import { SnapshotGate } from './SnapshotGate';
import { ReadRestBar, ReadRestDialog } from './ReadRest';
import { ReadRefused } from './ReadRefused';
import { LoadError } from './LoadError';
import { useReportLive } from '../tabActivity';
import { causeLine } from '../errorText';
import { asAppError } from '../hooks/useErrors';
import type { AppError } from '../../shared/errors';

/** Export format of one message: a MessageFile plus read-only system fields. */
export function toMessageFile(row: MessageDto): MessageFile & Record<string, unknown> {
  const file: MessageFile & Record<string, unknown> = { version: 1, ...toFileBody(row.body) };
  if (row.messageId) file.messageId = row.messageId;
  if (row.sessionId) file.sessionId = row.sessionId;
  if (row.subject) file.subject = row.subject;
  if (row.contentType) file.contentType = row.contentType;
  if (row.correlationId) file.correlationId = row.correlationId;
  if (row.replyTo) file.replyTo = row.replyTo;
  if (row.to) file.to = row.to;
  if (row.partitionKey) file.partitionKey = row.partitionKey;
  if (row.properties && Object.keys(row.properties).length > 0) {
    file.applicationProperties = row.properties;
    if (row.propertyTypes) file.applicationPropertyTypes = row.propertyTypes;
  }
  // Informational only: ignored when the file is sent again.
  file.systemProperties = {
    sequenceNumber: row.sequenceNumber,
    enqueuedTimeUtc: row.enqueuedTimeUtc,
    state: row.state,
    deliveryCount: row.deliveryCount,
    expiresAtUtc: row.expiresAtUtc,
    deadLetterReason: row.deadLetterReason,
    deadLetterErrorDescription: row.deadLetterErrorDescription,
  };
  return file;
}

export interface SelectedRowInfo {
  row: MessageRow;
  fromDeadLetter: boolean;
  /** Read from the transfer dead-letter queue (with `fromDeadLetter`). */
  fromTransfer?: boolean;
}

/** The message lists of an entity: its messages, its dead letters, its transfer dead letters (Service Bus). */
export type MessageListKey = 'active' | 'dead' | 'transfer';

export const listKeyOf = (deadLetter: boolean, transfer?: boolean): MessageListKey =>
  deadLetter ? (transfer ? 'transfer' : 'dead') : 'active';

/** The actions a confirmation starts; resubmit and move have their own dialog (ResendDialog). */
type ConfirmedAction = Exclude<MessageAction, 'resubmit' | 'move'>;

export function bodyPreview(body: unknown): string {
  if (body == null) return '';
  if (typeof body === 'string') return body;
  if (body instanceof Uint8Array) {
    try {
      return new TextDecoder().decode(body);
    } catch {
      return `[${body.byteLength} bytes]`;
    }
  }
  try {
    return JSON.stringify(body);
  } catch {
    return String(body);
  }
}

/**
 * Loading (load all, live tail, scrolling) stops at this many messages, or at
 * this much body text, so a large entity can't exhaust the window's memory.
 */
const MAX_LOADED_ROWS = 50_000;
const MAX_LOADED_CHARS = 100_000_000;

/** Above this many rows, the search waits for a pause in typing. */
const DEBOUNCE_SEARCH_ROWS = 5_000;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds the per-row search haystack of the small fields once at append
 * time, so filtering is a plain `includes`. The body is searched separately
 * (see __bodyText): a lowercased copy of every body would double the memory
 * a large list takes. Stringified properties cover both keys and values.
 */
function buildSearch(m: MessageDto): string {
  let props = '';
  if (m.properties) {
    try {
      props = JSON.stringify(m.properties);
    } catch {
      props = '';
    }
  }
  return [
    m.messageId ?? '',
    m.subject ?? '',
    m.sessionId ?? '',
    m.sequenceNumber !== undefined ? String(m.sequenceNumber) : '',
    m.correlationId ?? '',
    m.contentType ?? '',
    m.deadLetterReason ?? '',
    m.deadLetterErrorDescription ?? '',
    props,
  ]
    .join('\u0000')
    .toLowerCase();
}

/** Where a stream's reading started, in the bar above it. */
function describeStart(start: StreamStart): string {
  switch (start.from) {
    case 'first':
      return 'the first message kept';
    case 'last':
      return 'the latest messages';
    case 'time':
      return new Date(start.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    case 'offset':
      return `offset ${start.offset.toLocaleString('en-US')}`;
  }
}

const useStyles = makeStyles({
  // Above a list read by snapshot: when it was taken, and Read again.
  snapBar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '6px 10px',
    padding: '6px 12px 6px 16px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
  },
  snapStrong: { color: tokens.colorNeutralForeground1 },
  // Under a stream's bar: what it keeps, and what doesn't apply to it.
  streamNote: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    margin: '8px 16px 0',
    padding: '6px 12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
    '& > svg': { flexShrink: 0, marginTop: '1px' },
  },
  // Column: optional action bar, toolbar, list (fills), footer.
  section: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    flex: 1,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke2,
    overflow: 'hidden',
  },
  sectionHeader: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px',
    padding: '10px 16px',
    flexShrink: 0,
  },
  search: { flex: '1 1 220px', maxWidth: '380px' },
  searchStatus: {
    flex: '0 0 100%', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px',
  },
  hiddenSelection: {
    display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px', padding: '4px 16px',
    color: tokens.colorNeutralForeground2, backgroundColor: tokens.colorNeutralBackground3,
    fontSize: tokens.fontSizeBase200, flexShrink: 0,
  },
  count: {
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    fontVariantNumeric: 'tabular-nums',
  },
  spacer: { flex: 1 },
  listHost: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  dialogNote: {
    marginTop: '12px',
    marginBottom: 0,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
  },
  empty: {
    flex: '1 1 0',
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    padding: '32px',
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase300,
    textAlign: 'center',
  },
  noMatch: { gap: '4px' },
  emptyIcon: { fontSize: '40px', color: tokens.colorNeutralForeground4 },
  emptyTitle: {
    margin: 0,
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    fontWeight: tokens.fontWeightSemibold,
  },
  noMatchTitle: { fontSize: tokens.fontSizeBase300, lineHeight: tokens.lineHeightBase300 },
  emptyText: { margin: 0, maxWidth: '360px' },
  skeletonRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '6px 12px',
    height: '24px',
  },
  footer: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '4px 10px',
    minHeight: '40px',
    padding: '0 16px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
  },
  footerNote: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  linkBtn: { minWidth: 0, padding: '0 4px', height: '24px', fontSize: tokens.fontSizeBase200 },
  progress: { width: '120px' },
  loadError: { flex: '1 1 0', minHeight: 0 },
  footerError: { minWidth: 0, maxWidth: '100%' },
  notice: { padding: '16px' },
});

interface MessageSectionProps {
  /** The entity messages are read from; null when it has none (a topic). */
  entity: EntityRef | null;
  deadLetter: boolean;
  /** With `deadLetter`: the transfer dead-letter queue (Service Bus). */
  transfer?: boolean;
  selected: SelectedRowInfo | null;
  onSelect: (info: SelectedRowInfo | null) => void;
  brokerRef: React.MutableRefObject<BrokerState>;
  liveIntervalMs: number;
  pageBatchSize: number;
  bulkBatchSize: number;
  needle: string;
  onNeedleChange: (value: string) => void;
  /** Enqueued-date filter for this entity; Purge uses the same range. */
  dateRange: DateRange;
  onDateRangeChange: (range: DateRange) => void;
  /**
   * Gets this list's state and actions for the command bar (null once the
   * list unmounts: a purge or refresh mounts a fresh one).
   */
  onController?: (list: MessageListKey, controller: MessageListController | null) => void;
  /** Opens the message editor on one message: Resend… of a single message goes there, not to the dialog. */
  onEdit?: (info: SelectedRowInfo) => void;
  /** Messages in this subqueue according to the entity's counts, for "Load all N". */
  totalCount?: number;
  /**
   * The search is a message just sent (its id): when it isn't among the messages
   * loaded and more remain, they are all loaded (10,000 at most), once.
   */
  findSent?: boolean;
  /**
   * Where this list's first page is kept (BrokerState.pageCache): the list's
   * key, which a purge, a bulk action or a refresh changes.
   */
  cacheKey?: string;
}

/** Messages "find a message just sent" loads by itself, at most. */
const FIND_SENT_MAX = 10_000;

type StreamPhase = 'idle' | 'catchup' | 'tailing';

export const MessageSection = memo(function MessageSection({
  entity,
  deadLetter,
  transfer: transferProp,
  selected,
  onSelect,
  brokerRef,
  liveIntervalMs,
  pageBatchSize,
  bulkBatchSize,
  needle,
  onNeedleChange,
  dateRange,
  onDateRangeChange,
  onController,
  onEdit,
  totalCount,
  findSent,
  cacheKey,
}: MessageSectionProps) {
  const styles = useStyles();
  const ui = useUi();
  const caps = useCapabilities();
  const brokerUi = useBrokerUi();
  const saveFile = useSaveFile();
  const target = entity?.id ?? null;
  const transfer = deadLetter && !!transferProp;
  const listKey = listKeyOf(deadLetter, transfer);
  // How this list's messages are named: "dead-letter messages", "transfer dead-letter messages".
  const dlqWord = transfer ? 'transfer dead-letter' : 'dead-letter';
  // A snapshot read takes messages from consumers for a moment: it waits for
  // the user to ask (see BrokerCapabilities.browse).
  const snapshot = caps.browse === 'snapshot';
  const gate = useSnapshotGate();
  const [readAsked, setReadAsked] = useState(false);
  // Not read at all where the broker can't safely (a quorum queue before RabbitMQ 4.3).
  const refused = caps.readRefused;
  // Asked once per tab (always on PROD), unless the settings say otherwise.
  const readArmed = !refused && (readAsked || !snapshot || !gate.ask);
  // A first page is kept for next time where reading takes nothing.
  const pageKey = cacheKey && !snapshot ? cacheKey : null;
  // When the last snapshot was taken, for the bar above the list.
  const [snapshotAt, setSnapshotAt] = useState<number | null>(null);
  // Past the first messages the broker shows without taking them (Queue Storage's 32): when
  // the rest was read, and the question before reading it.
  const peekLimit = caps.peekLimit;
  const [restAt, setRestAt] = useState<number | null>(null);
  const [restAsking, setRestAsking] = useState(false);
  const [rows, setRows] = useState<MessageRow[]>([]);
  // Rows checked for bulk actions (separate from the row shown in details).
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const anchorRef = useRef<string | null>(null);
  // Action waiting for confirmation, with the rows it applies to.
  const [pending, setPending] = useState<{ action: ConfirmedAction; rows: MessageRow[] } | null>(null);
  // Resend or Resubmit, its dialog open on these rows.
  const [resend, setResend] = useState<{ mode: ResendMode; rows: MessageRow[] } | null>(null);
  // A dead-letter exchange's queue (RabbitMQ): its messages are dead letters,
  // each resubmitted to the queue it came from.
  const info = useBrokerInfo();
  const toOrigins = !deadLetter && resubmitsToOrigin(info?.broker, entity);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  // The last read's failure (shown until a read succeeds, also while one runs again),
  // and how many in a row.
  const [error, setError] = useState<AppError | null>(null);
  // An open error toast lies over the bottom right: the footer's actions keep clear of it.
  const toastOpen = useErrorToastOpen();
  const [failures, setFailures] = useState(0);
  const fail = useCallback((err: unknown): void => {
    setError(asAppError(err, 'streamMessages'));
    setFailures((n) => n + 1);
  }, []);
  const succeed = useCallback((): void => {
    setError(null);
    setFailures(0);
  }, []);
  const [live, setLive] = useState(false);
  // A folded stack of tabs shows that one of its tabs is live (tabActivity.ts).
  useReportLive(useId(), live);
  const [loadingAll, setLoadingAll] = useState(false);
  const [newRowIds, setNewRowIds] = useState<Set<string>>(() => new Set());
  const [streamPhase, setStreamPhase] = useState<StreamPhase>('idle');
  // Set once MAX_LOADED_ROWS / MAX_LOADED_CHARS is reached: loading stops.
  const [capped, setCapped] = useState(false);
  const cappedRef = useRef(false);
  const loadedRef = useRef({ rows: 0, chars: 0 });

  const requestIdRef = useRef(0);
  // Where the next read starts: the broker's cursor from the last page or batch.
  const nextCursorRef = useRef<string | undefined>(undefined);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const idxCounterRef = useRef(0);
  const inFlightRef = useRef(false);
  const stopStreamRef = useRef<(() => void) | null>(null);
  // The reading's generation: a stream's batches count only while it is the current one.
  const streamGenRef = useRef(0);
  // Mirrors for synchronous reads from async callbacks (state closures go
  // stale across await boundaries).
  const hasMoreRef = useRef(true);
  const streamPhaseRef = useRef<StreamPhase>('idle');

  const setHasMoreSafe = useCallback((next: boolean): void => {
    hasMoreRef.current = next;
    setHasMore(next);
  }, []);

  const setPhase = useCallback((next: StreamPhase): void => {
    streamPhaseRef.current = next;
    setStreamPhase(next);
  }, []);

  // Single append pipeline shared by invoke-based paging and stream batches.
  // Dedupes on the messages' keys so a refresh or stream overlap can never
  // produce duplicate rows, and advances the shared cursor.
  const appendMessages = useCallback(
    (msgs: MessageDto[], next: string | undefined, opts?: { highlightAsNew?: boolean }): number => {
      if (next !== undefined) nextCursorRef.current = next;
      if (msgs.length === 0 || cappedRef.current) return 0;
      const fresh: MessageRow[] = [];
      const loaded = loadedRef.current;
      for (const m of msgs) {
        const id = m.key ? `key:${m.key}` : `idx:${idxCounterRef.current++}`;
        if (seenIdsRef.current.has(id)) continue;
        // The same string as the body when it is text: no copy.
        const bodyText = bodyPreview(m.body);
        if (loaded.rows >= MAX_LOADED_ROWS || loaded.chars + bodyText.length > MAX_LOADED_CHARS) {
          cappedRef.current = true;
          break;
        }
        loaded.rows += 1;
        loaded.chars += bodyText.length;
        seenIdsRef.current.add(id);
        fresh.push({
          ...m,
          __id: id,
          __search: buildSearch(m),
          __bodyText: bodyText,
          __enqueuedMs: m.enqueuedTimeUtc ? Date.parse(m.enqueuedTimeUtc) : NaN,
        });
      }
      if (cappedRef.current) {
        // Stop whatever is feeding the list (load all, live tail).
        setCapped(true);
        setLive(false);
        stopStreamRef.current?.();
      }
      if (fresh.length === 0) return 0;
      setRows((prev) => [...prev, ...fresh]);
      if (opts?.highlightAsNew) {
        const ids = fresh.map((r) => r.__id);
        setNewRowIds((prev) => {
          const n = new Set(prev);
          for (const id of ids) n.add(id);
          return n;
        });
        setTimeout(() => {
          setNewRowIds((prev) => {
            if (prev.size === 0) return prev;
            const n = new Set(prev);
            for (const id of ids) n.delete(id);
            return n;
          });
        }, 1600);
      }
      return fresh.length;
    },
    [],
  );

  // Invoke-based pagination for the initial page and infinite scroll. Streams
  // own the cursor while active, so this is gated to the idle phase.
  const loadMore = useCallback(async (): Promise<void> => {
    if (!target || cappedRef.current) return;
    if (!hasMoreRef.current || inFlightRef.current) return;
    if (streamPhaseRef.current !== 'idle') return;
    const reqId = ++requestIdRef.current;
    inFlightRef.current = true;
    setLoading(true);
    const from = nextCursorRef.current;
    try {
      // A snapshot reads at once what Settings › Loading messages says.
      const page = await brokerRef.current.peekMessages(target, snapshot ? gate.size : pageBatchSize, {
        deadLetter,
        transfer,
        from,
      });
      if (reqId !== requestIdRef.current) return;
      if (snapshot) setSnapshotAt(Date.now());
      if (from === undefined && pageKey) brokerRef.current.pageCache.set(pageKey, page);
      // Only mark end-of-stream on an empty page or one with no cursor after
      // it: a broker can return fewer messages than asked while more remain.
      appendMessages(page.items, page.next);
      if (page.items.length === 0 || page.next === undefined) setHasMoreSafe(false);
      succeed();
    } catch (err) {
      if (reqId === requestIdRef.current) {
        fail(err);
        setHasMoreSafe(false);
      }
    } finally {
      inFlightRef.current = false;
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [target, deadLetter, transfer, pageBatchSize, snapshot, gate.size, pageKey, appendMessages, setHasMoreSafe, brokerRef, fail, succeed]);

  // The first page again, in place of the one kept from last time (shown
  // meanwhile), unless the list moved on (Read from, Load all, Live).
  const refreshFirstPage = useCallback(async (): Promise<void> => {
    if (!target) return;
    const reqId = ++requestIdRef.current;
    inFlightRef.current = true;
    setLoading(true);
    try {
      const page = await brokerRef.current.peekMessages(target, pageBatchSize, { deadLetter, transfer });
      if (reqId !== requestIdRef.current || streamPhaseRef.current !== 'idle') return;
      seenIdsRef.current = new Set();
      idxCounterRef.current = 0;
      loadedRef.current = { rows: 0, chars: 0 };
      nextCursorRef.current = undefined;
      setRows([]);
      appendMessages(page.items, page.next);
      setHasMoreSafe(page.items.length > 0 && page.next !== undefined);
      if (pageKey) brokerRef.current.pageCache.set(pageKey, page);
      succeed();
    } catch (err) {
      // The page kept stays, under the error.
      if (reqId === requestIdRef.current) fail(err);
    } finally {
      inFlightRef.current = false;
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [target, deadLetter, transfer, pageBatchSize, pageKey, appendMessages, setHasMoreSafe, brokerRef, fail, succeed]);

  // A snapshot again, from the head of the queue: the list starts afresh.
  const readAgain = useCallback((): void => {
    requestIdRef.current++;
    inFlightRef.current = false;
    seenIdsRef.current = new Set();
    idxCounterRef.current = 0;
    nextCursorRef.current = undefined;
    loadedRef.current = { rows: 0, chars: 0 };
    cappedRef.current = false;
    setCapped(false);
    setRows([]);
    setChecked(new Set());
    setSnapshotAt(null);
    setRestAt(null);
    setHasMoreSafe(true);
    void loadMore();
  }, [loadMore, setHasMoreSafe]);

  // The rest, past the first messages: received and given back by main (PeekOptions.rest).
  const readRestMax = caps.readRest?.max ?? 0;
  const readRest = useCallback(async (): Promise<void> => {
    if (!target || readRestMax <= 0) return;
    const reqId = ++requestIdRef.current;
    inFlightRef.current = true;
    setLoading(true);
    try {
      const page = await brokerRef.current.peekMessages(target, readRestMax, { deadLetter, transfer, rest: { max: readRestMax } });
      if (reqId !== requestIdRef.current) return;
      seenIdsRef.current = new Set();
      idxCounterRef.current = 0;
      loadedRef.current = { rows: 0, chars: 0 };
      nextCursorRef.current = undefined;
      setRows([]);
      setChecked(new Set());
      appendMessages(page.items, undefined);
      setHasMoreSafe(false);
      setRestAt(Date.now());
      succeed();
    } catch (err) {
      if (reqId === requestIdRef.current) fail(err);
    } finally {
      inFlightRef.current = false;
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [target, readRestMax, deadLetter, transfer, appendMessages, setHasMoreSafe, brokerRef, fail, succeed]);

  // A stream (design D14): the reading starts again where asked, the list
  // afresh. Live, when on, goes on from there.
  const [startedFrom, setStartedFrom] = useState<StreamStart>({ from: 'first' });
  const [liveEpoch, setLiveEpoch] = useState(0);
  const readFrom = useCallback(
    (start: StreamStart): void => {
      // Batches still coming from the reading before are dropped.
      streamGenRef.current++;
      stopStreamRef.current?.();
      stopStreamRef.current = null;
      requestIdRef.current++;
      inFlightRef.current = false;
      seenIdsRef.current = new Set();
      idxCounterRef.current = 0;
      nextCursorRef.current = startCursor(start);
      loadedRef.current = { rows: 0, chars: 0 };
      cappedRef.current = false;
      setCapped(false);
      setRows([]);
      setChecked(new Set());
      succeed();
      setStartedFrom(start);
      setLoadingAll(false);
      setHasMoreSafe(true);
      if (live) {
        setLiveEpoch((n) => n + 1);
      } else {
        setPhase('idle');
        void loadMore();
      }
    },
    [live, loadMore, setHasMoreSafe, setPhase, succeed],
  );

  // Load all: a non-following stream drains the backlog in main-process
  // batches; progress arrives as push events, Cancel aborts the session.
  const loadAll = useCallback((): void => {
    if (!target || streamPhaseRef.current !== 'idle' || inFlightRef.current || cappedRef.current || !hasMoreRef.current) return;
    setLoadingAll(true);
    setPhase('catchup');
    const gen = streamGenRef.current;
    stopStreamRef.current = brokerRef.current.streamMessages(
      target,
      {
        deadLetter,
        transfer,
        from: nextCursorRef.current,
        batchSize: bulkBatchSize,
        follow: false,
      },
      {
        onBatch: ({ items, next }) => {
          if (gen !== streamGenRef.current) return;
          appendMessages(items, next);
        },
        onEnd: (end) => {
          if (gen !== streamGenRef.current) return;
          stopStreamRef.current = null;
          setLoadingAll(false);
          setPhase('idle');
          if (end.error) fail(end.failure ?? end.error);
          else if (!end.cancelled) succeed();
          if (end.drained) setHasMoreSafe(false);
        },
      },
    );
  }, [target, deadLetter, transfer, bulkBatchSize, appendMessages, setHasMoreSafe, setPhase, brokerRef, fail, succeed]);

  const cancelLoadAll = useCallback((): void => {
    stopStreamRef.current?.();
  }, []);

  // A message just sent, searched for by its id, is often past the first page
  // (pages start with the oldest): read the rest once, where it isn't too much.
  const foundSentRef = useRef(false);
  const findSentNow =
    !!findSent &&
    !foundSentRef.current &&
    !!needle.trim() &&
    !loading &&
    !live &&
    !loadingAll &&
    hasMore &&
    (totalCount === undefined || totalCount <= FIND_SENT_MAX) &&
    !rows.some((r) => r.messageId === needle.trim());
  useEffect(() => {
    if (!findSentNow) return;
    foundSentRef.current = true;
    loadAll();
  }, [findSentNow, loadAll]);

  // Live tail: a following stream catches up on the backlog, then main keeps
  // polling and pushes new messages (and entity counts) as they arrive.
  useEffect(() => {
    if (!live || !target) return;
    succeed();
    setPhase('catchup');
    const gen = streamGenRef.current;
    const stop = brokerRef.current.streamMessages(
      target,
      {
        deadLetter,
        transfer,
        from: nextCursorRef.current,
        batchSize: bulkBatchSize,
        follow: true,
        intervalMs: liveIntervalMs,
      },
      {
        onBatch: ({ items, phase, next }) => {
          // A batch of a reading since started again elsewhere (Read from).
          if (gen !== streamGenRef.current) return;
          if (phase === 'tail' && streamPhaseRef.current !== 'tailing') {
            setPhase('tailing');
            setHasMoreSafe(false);
          }
          appendMessages(items, next, { highlightAsNew: phase === 'tail' });
        },
        onEnd: (end) => {
          if (gen !== streamGenRef.current) return;
          stopStreamRef.current = null;
          setPhase('idle');
          if (end.error) {
            fail(end.failure ?? end.error);
            setLive(false);
          }
        },
      },
    );
    stopStreamRef.current = stop;
    return () => stop();
  }, [
    live,
    // Bumped by Read from: Live goes on from the new start.
    liveEpoch,
    target,
    deadLetter,
    transfer,
    liveIntervalMs,
    bulkBatchSize,
    appendMessages,
    setHasMoreSafe,
    setPhase,
    brokerRef,
    fail,
    succeed,
  ]);

  // Initial load. The section remounts (new key) when the selection, purge
  // version, or refresh nonce changes, so all state starts fresh here. An
  // entity opened again shows the first page it showed last time at once,
  // while that page is read again.
  useEffect(() => {
    if (!target || !readArmed) return;
    const kept = pageKey ? brokerRef.current.pageCache.get(pageKey) : undefined;
    if (!kept) {
      void loadMore();
      return;
    }
    appendMessages(kept.items, kept.next);
    if (kept.items.length === 0 || kept.next === undefined) setHasMoreSafe(false);
    void refreshFirstPage();
    // Once, on mount (see above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cancel whatever stream is still running on unmount. The live effect tears
  // its own stream down; this covers a load-all in flight when the section
  // unmounts (selection change, purge remount).
  useEffect(() => {
    return () => {
      stopStreamRef.current?.();
    };
  }, []);

  const lcNeedle = needle.trim().toLowerCase();
  // A filter pass scans every loaded body, which one render can't split: on
  // large lists, wait for a pause in typing, then filter at low priority.
  const deferredNeedle = useDeferredValue(
    useDebouncedValue(lcNeedle, rows.length > DEBOUNCE_SEARCH_ROWS ? 250 : 0),
  );

  const rangeActive = hasDateRange(dateRange);
  const bounds = useMemo(() => dateRangeBounds(dateRange), [dateRange]);
  const filterPending = lcNeedle !== deferredNeedle;
  const filtering = deferredNeedle.length > 0 || rangeActive;
  const searching = filtering || filterPending;

  const displayedRows = useMemo(() => {
    if (!deferredNeedle && !rangeActive) return rows;
    // Case-insensitive search of the body as is (no lowercased copy); the
    // needle is escaped, so it is matched literally.
    const inBody = deferredNeedle ? new RegExp(escapeRegExp(deferredNeedle), 'i') : null;
    return rows.filter(
      (r) =>
        (!inBody || r.__search.includes(deferredNeedle) || inBody.test(r.__bodyText)) &&
        (!rangeActive || isWithinBounds(r.__enqueuedMs, bounds)),
    );
  }, [rows, deferredNeedle, rangeActive, bounds]);

  const canLoadAll = !!target && caps.paging && readArmed && !live && hasMore && !capped && !loadingAll && !loading;

  // Footer sentence, as on the design.
  const fmtN = (n: number): string => n.toLocaleString('en-US');
  const known = startedFrom.from === 'first' && totalCount !== undefined && totalCount >= rows.length ? totalCount : undefined;
  const remaining = known !== undefined && known > rows.length ? known - rows.length : undefined;
  const scopeText = known !== undefined && known > rows.length
    ? `Search covers ${fmtN(rows.length)} of ${fmtN(known)} messages`
    : `Search covers ${fmtN(rows.length)} loaded ${rows.length === 1 ? 'message' : 'messages'}`;
  const footerText = filtering
    ? `${fmtN(displayedRows.length)} ${displayedRows.length === 1 ? 'match' : 'matches'} in loaded messages`
    : (error || capped) && rows.length > 0
      ? // A reading that stopped on an error didn't reach the end.
        `${fmtN(rows.length)} loaded${known !== undefined && known > rows.length ? ` of ${fmtN(known)}` : ''}`
      : !hasMore
      ? `All ${fmtN(rows.length)} ${deadLetter ? `${dlqWord} messages` : 'messages'} loaded`
      : loadingAll
        ? `Loading… ${fmtN(rows.length)}${known !== undefined ? ` of ${fmtN(known)}` : ''}`
        : known !== undefined
          ? `Showing ${fmtN(rows.length)} of ${fmtN(known)}`
          : `Showing ${fmtN(rows.length)}`;
  const searchRemaining = canLoadAll && !error && (
    <Button size="small" appearance="secondary" onClick={loadAll}>
      {remaining === undefined ? 'Search remaining messages' : `Search ${fmtN(remaining)} remaining ${remaining === 1 ? 'message' : 'messages'}`}
    </Button>
  );

  const isSelectedHere = !!selected && listKeyOf(selected.fromDeadLetter, selected.fromTransfer) === listKey;
  const selectedId = isSelectedHere ? selected?.row.__id ?? null : null;
  const openedMessageHidden = selectedId !== null && filtering && !displayedRows.some((row) => row.__id === selectedId);

  // --- Bulk selection: checkbox / Ctrl toggles, Shift extends from the anchor.
  // Always offered: a selection is exported too; what the environment locks is greyed in the command bar.
  const onRowClick = useCallback(
    (row: MessageRow, mods: RowClickModifiers, ordered: MessageRow[]) => {
      onSelect({ row, fromDeadLetter: deadLetter, fromTransfer: transfer || undefined });
      if (mods.range && anchorRef.current) {
        const a = ordered.findIndex((r) => r.__id === anchorRef.current);
        const b = ordered.findIndex((r) => r.__id === row.__id);
        if (a >= 0 && b >= 0) {
          const [lo, hi] = a < b ? [a, b] : [b, a];
          setChecked(new Set(ordered.slice(lo, hi + 1).map((r) => r.__id)));
          return;
        }
      }
      if (mods.toggle) {
        anchorRef.current = row.__id;
        setChecked((prev) => {
          const next = new Set(prev);
          if (next.has(row.__id)) next.delete(row.__id);
          else next.add(row.__id);
          return next;
        });
        return;
      }
      // A plain click only shows the message, like before.
      anchorRef.current = row.__id;
    },
    [onSelect, deadLetter, transfer],
  );

  const onCheckAll = useCallback((list: MessageRow[], value: boolean) => {
    setChecked((prev) => {
      const next = new Set(prev);
      for (const row of list) {
        if (value) next.add(row.__id);
        else next.delete(row.__id);
      }
      return next;
    });
  }, []);

  // Only rows still on screen count: a filter hides the others from actions.
  const checkedRows = useMemo(
    () => (checked.size === 0 ? [] : displayedRows.filter((r) => checked.has(r.__id))),
    [checked, displayedRows],
  );
  const scheduledChecked = checkedRows.filter((r) => r.state === 'scheduled').length;

  /**
   * Starts the action and closes its dialog at once: the bottom bar shows the
   * progress and the Cancel button, which a dialog kept open (and busy) for
   * the whole run would cover. The outcome goes to the log.
   */
  const runAction = async (
    action: MessageAction,
    rows: MessageRow[],
    resubmit?: ResubmitOptions,
    destination?: EntityId,
  ): Promise<void> => {
    if (!target) return;
    const taken = rows
      .filter((r) => action !== 'cancelScheduled' || r.state === 'scheduled')
      // Scheduled messages can't be received, so they can't be moved.
      .filter((r) => action !== 'move' || r.state !== 'scheduled');
    const items = taken.map((r) => ({ key: r.key, state: r.state }));
    // One to three messages: their ids on the receipt.
    const ids = taken.length <= 3 ? taken.map((r) => r.messageId).filter((id): id is string => !!id) : undefined;
    setPending(null);
    setResend(null);
    try {
      const result = await brokerRef.current.messageAction(
        {
          target,
          deadLetter,
          transfer: transfer || undefined,
          action,
          items,
          resubmit,
          destination,
        },
        { ids },
      );
      if (!result.cancelled) setChecked(new Set());
    } catch {
      // Logged by useBroker; the selection stays for another try.
    }
  };

  const exportMessages = async (list: MessageRow[]): Promise<void> => {
    if (list.length === 0) return;
    const base = entity ? entityLabel(entity).replace(/\//g, '-') : 'messages';
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const json = JSON.stringify(list.map(toMessageFile), null, 2);
    await saveFile(`${base}${deadLetter ? (transfer ? '-tdlq' : '-dlq') : ''}_${ts}.json`, json, `${list.length} message(s)`);
  };

  const onNearBottom = useCallback(() => {
    if (live || loadingAll) return;
    void loadMore();
  }, [live, loadingAll, loadMore]);

  const entityName = entity ? entityLabel(entity) : '';
  const pendingRows = pending?.rows ?? [];
  const n = pendingRows.length;
  const scheduledPending = pendingRows.filter((r) => r.state === 'scheduled').length;
  // How the broker reaches the targets, when it affects other messages.
  const lockNote = !deadLetter && brokerUi.orderedActionNote && (
    <p className={styles.dialogNote}>{brokerUi.orderedActionNote}</p>
  );
  const count = (k: number, word: string): string => `${k.toLocaleString('en-US')} ${word}${k === 1 ? '' : 's'}`;
  const actionDialog: Record<ConfirmedAction, { title: string; label: string; body: React.ReactNode }> = {
    delete: {
      title: `Delete ${count(n, 'message')}?`,
      label: 'Delete',
      body: (
        <>
          This permanently deletes the {n === 1 ? '' : `${n} `}selected {deadLetter ? `${dlqWord} ` : ''}message{n === 1 ? '' : 's'}{' '}
          from <strong>{entityName}</strong>
          {scheduledPending > 0 ? ` (${scheduledPending} scheduled ${scheduledPending === 1 ? 'one is' : 'ones are'} cancelled)` : ''}. This
          cannot be undone.
          {lockNote}
        </>
      ),
    },
    deadLetter: {
      title: `Move ${count(n, 'message')} to the dead-letter queue?`,
      label: 'Move',
      body: (
        <>
          The {n === 1 ? 'selected message' : `${n} selected messages`} of <strong>{entityName}</strong>{' '}
          {n === 1 ? 'is' : 'are'} moved to its dead-letter
          queue{brokerUi.movedReason ? <>, with the reason &ldquo;{brokerUi.movedReason}&rdquo;</> : null}.
          {lockNote}
        </>
      ),
    },
    cancelScheduled: {
      title: `Cancel ${count(scheduledPending, 'scheduled message')}?`,
      label: 'Cancel messages',
      body: (
        <>
          The selected scheduled message{scheduledPending === 1 ? '' : 's'} of <strong>{entityName}</strong>{' '}
          {scheduledPending === 1 ? 'is' : 'are'} cancelled and will never be enqueued.
        </>
      ),
    },
  };

  // The command bar drives this list through a controller: state values, and
  // actions that read the latest rows through a ref (so the controller only
  // changes with the state it shows).
  const allowed = useAllowed();
  const canChange = allowed.can('change');
  const canSend = allowed.can('send');
  const latest = useRef({ loadAll, cancelLoadAll, exportMessages, checkedRows, displayedRows, readAgain, readFrom, onEdit, canChange, canSend, filterPending });
  latest.current = { loadAll, cancelLoadAll, exportMessages, checkedRows, displayedRows, readAgain, readFrom, onEdit, canChange, canSend, filterPending };
  const hasRows = displayedRows.length > 0;
  const checkedCount = checkedRows.length;
  const hiddenCheckedCount = checked.size - checkedCount;
  const checkedMessage = checkedCount === 1 ? checkedRows[0] : undefined;
  const canReadFrom = !!caps.readFrom && readArmed && !!target;
  // The snapshot by routing key, for the Activity tab (design D17).
  const subjects = useMemo(() => {
    if (!snapshot || deadLetter || snapshotAt === null) return undefined;
    const counts = new Map<string, number>();
    for (const r of rows) {
      const s = r.subject ?? '';
      counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    return {
      at: snapshotAt,
      total: rows.length,
      counts: [...counts].map(([subject, count]) => ({ subject, count })).sort((a, b) => b.count - a.count),
    };
  }, [snapshot, deadLetter, snapshotAt, rows]);
  // The offsets loaded, for the stream bar and "An offset…".
  const firstOffset = canReadFrom ? rows.reduce<number | undefined>((m, r) => (r.sequenceNumber !== undefined && (m === undefined || r.sequenceNumber < m) ? r.sequenceNumber : m), undefined) : undefined;
  const lastOffset = canReadFrom ? rows.reduce<number | undefined>((m, r) => (r.sequenceNumber !== undefined && (m === undefined || r.sequenceNumber > m) ? r.sequenceNumber : m), undefined) : undefined;
  const controller = useMemo<MessageListController>(() => {
    // One message is resent or resubmitted from the message editor (its JSON body,
    // properties and headers); the dialog's changes in common are for several. A
    // RabbitMQ dead-letter queue's messages go back each to the queue it came from,
    // which only the dialog does.
    const openResend = (mode: ResendMode, list: MessageRow[]): void => {
      const edit = latest.current.onEdit;
      if (list.length === 1 && edit && !toOrigins) edit({ row: list[0], fromDeadLetter: deadLetter, fromTransfer: transfer || undefined });
      else setResend({ mode, rows: list });
    };
    return {
      deadLetter,
      transfer: transfer || undefined,
      live,
      loadingAll,
      loading,
      hasRows,
      searching,
      filterPending,
      openedMessageHidden,
      checkedCount,
      hiddenCheckedCount,
      checkedMessage,
      scheduledChecked,
      canLive: !!target && caps.liveTail && readArmed && !loadingAll && (!capped || live),
      canLoadAll,
      readAgain: snapshot && readArmed && !!target ? () => latest.current.readAgain() : undefined,
      readFrom: canReadFrom ? (start) => latest.current.readFrom(start) : undefined,
      offsets: firstOffset !== undefined && lastOffset !== undefined ? { first: firstOffset, last: lastOffset } : undefined,
      subjects,
      setLive,
      loadAll: () => latest.current.loadAll(),
      cancelLoadAll: () => latest.current.cancelLoadAll(),
      exportLoaded: () => void latest.current.exportMessages(latest.current.displayedRows),
      exportChecked: () => void latest.current.exportMessages(latest.current.checkedRows),
      requestAction: (action, rows) => {
        const list = rows ?? latest.current.checkedRows;
        // A command the environment locks is greyed; main refuses it too.
        if (latest.current.filterPending || list.length === 0 || !latest.current.canChange) return;
        if (action === 'resubmit') openResend('resubmit', list);
        else if (action === 'move') setResend({ mode: 'resend', rows: list });
        else setPending({ action, rows: list });
      },
      requestResend: (rows) => {
        const list = rows ?? latest.current.checkedRows;
        const mode: ResendMode = deadLetter || toOrigins ? 'resubmit' : 'resend';
        // Resubmitting changes the dead letters; sending copies only sends.
        const allowed = mode === 'resubmit' ? latest.current.canChange : latest.current.canSend;
        if (!latest.current.filterPending && list.length > 0 && allowed) openResend(mode, list);
      },
      clearChecked: () => setChecked(new Set()),
    };
  }, [
    deadLetter,
    transfer,
    toOrigins,
    live,
    loadingAll,
    loading,
    hasRows,
    searching,
    filterPending,
    openedMessageHidden,
    checkedCount,
    hiddenCheckedCount,
    checkedMessage,
    scheduledChecked,
    target,
    capped,
    canLoadAll,
    caps.liveTail,
    readArmed,
    snapshot,
    canReadFrom,
    firstOffset,
    lastOffset,
    subjects,
  ]);
  useEffect(() => {
    onController?.(listKey, controller);
  }, [onController, listKey, controller]);
  useEffect(() => () => onController?.(listKey, null), [onController, listKey]);

  return (
    <div className={styles.section}>
      <ConfirmDialog
        open={pending !== null}
        title={pending ? actionDialog[pending.action].title : ''}
        confirmLabel={pending ? actionDialog[pending.action].label : ''}
        onCancel={() => setPending(null)}
        confirmName={pending && pending.action !== 'cancelScheduled' && entity ? entity.name : undefined}
        // Not awaited: the dialog closes as the action starts (see runAction).
        onConfirm={() => {
          if (pending) void runAction(pending.action, pending.rows);
        }}
      >
        {pending ? actionDialog[pending.action].body : null}
      </ConfirmDialog>
      {resend && entity && (
        <ResendDialog
          mode={resend.mode}
          rows={resend.rows}
          entity={entity}
          deadLetter={deadLetter}
          transfer={transfer}
          toOrigins={toOrigins}
          destinations={sendableGroups(brokerRef.current)}
          resolveEntity={(kind, name) => brokerRef.current.resolveEntity(kind, name)}
          sendCopies={(destination, messages) => brokerRef.current.sendMessages(destination, messages)}
          // Not awaited: the dialog closes as the resubmit or the move starts (see runAction).
          resubmit={(options) => void runAction('resubmit', resend.rows, options)}
          move={(destination, options) => void runAction('move', resend.rows, options, destination)}
          // Where the broker routes by subscription rules (Service Bus), the dialog says who gets the copies.
          topicRoutes={caps.routing?.tab === 'rules' ? (topic) => brokerRef.current.topicRoutes(topic) : undefined}
          onCancel={() => setResend(null)}
          onCopiesSent={(destination, sent, elsewhere) => {
            setResend(null);
            setChecked(new Set());
            // Its receipt; the copies show in the lists (and counts) of where they went, on this connection.
            if (target) brokerRef.current.sentReceipt({ source: target, deadLetter, transfer, destination, elsewhere, sent, removed: false });
            else if (destination) brokerRef.current.refreshCounts(destination);
          }}
        />
      )}
      <div className={styles.sectionHeader}>
        {(ui.toolbar.search || needle) && (
          <Input
            className={styles.search}
            placeholder={
              deadLetter
                ? `Search ${dlqWord}s: ID, ${brokerUi.subjectColumn.toLowerCase()}, reason`
                : brokerUi.subjectColumn === 'Body'
                  ? 'Search messages: ID, body'
                  : `Search messages: ID, ${brokerUi.subjectColumn.toLowerCase()}, body`
            }
            aria-label="Search loaded messages"
            value={needle}
            onChange={(_, d) => onNeedleChange(d.value)}
            contentBefore={<Search16Regular />}
            contentAfter={
              needle ? (
                <Button
                  size="small"
                  appearance="transparent"
                  icon={<Dismiss16Regular />}
                  aria-label="Clear message search"
                  onClick={() => onNeedleChange('')}
                />
              ) : undefined
            }
          />
        )}
        {/* Kept visible while a range is set: it also bounds Purge. */}
        {(ui.toolbar.dateFilter || rangeActive) && caps.enqueuedTime !== 'none' && (
          <DateRangeFilter value={dateRange} onChange={onDateRangeChange} />
        )}
        <div className={styles.spacer} />
        {loading && !loadingAll && <Spinner size="extra-tiny" />}
        {rows.length > 0 && (ui.toolbar.search || searching) && (
          <div className={styles.searchStatus}>
            <span className={styles.count}>{scopeText}</span>
            {searching && displayedRows.length > 0 && !filterPending && searchRemaining}
            {loadingAll && searching && (
              <Button size="small" appearance="subtle" onClick={cancelLoadAll}>Cancel search</Button>
            )}
          </div>
        )}
      </div>
      {hiddenCheckedCount > 0 && !filterPending && (
        <div className={styles.hiddenSelection}>
          <span role="status">
            {fmtN(hiddenCheckedCount)} checked {hiddenCheckedCount === 1 ? 'message hidden' : 'messages hidden'} by the filter.
            {checkedCount > 0 ? ` Actions apply to ${fmtN(checkedCount)} visible ${checkedCount === 1 ? 'message' : 'messages'}.` : ''}
          </span>
          <Button size="small" appearance="subtle" onClick={controller.clearChecked}>Clear selection</Button>
        </div>
      )}
      {snapshot && readArmed && snapshotAt !== null && !error && (
        <div className={styles.snapBar}>
          <Clock16Regular />
          <span>
            <strong className={styles.snapStrong}>
              Snapshot of {new Date(snapshotAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </strong>{' '}
            · {rows.length.toLocaleString('en-US')} message{rows.length === 1 ? '' : 's'} read and handed back, now marked
            redelivered
          </span>
          <span className={styles.spacer} />
          <Button size="small" appearance="subtle" icon={<ArrowClockwise16Regular />} disabled={loading} onClick={readAgain}>
            Read again
          </Button>
        </div>
      )}
      {canReadFrom && !deadLetter && !error && (
        <>
          <div className={styles.snapBar}>
            {live ? <Live16Regular /> : <History16Regular />}
            <span>
              <strong className={styles.snapStrong}>{live ? 'Live, read in place' : 'Read in place'}</strong> from{' '}
              {describeStart(startedFrom)} · nothing is taken, consumers are not affected
            </span>
            <span className={styles.spacer} />
            {firstOffset !== undefined && lastOffset !== undefined && (
              <span>
                Offsets {firstOffset.toLocaleString('en-US')} – {lastOffset.toLocaleString('en-US')}
              </span>
            )}
          </div>
          <div className={styles.streamNote}>
            <Info16Regular />
            <span>
              A stream keeps what its retention allows{entity?.retention ? `: ${entity.retention}` : ''}. Purge, delete and
              dead-letter don’t apply to it.
            </span>
          </div>
        </>
      )}
      <div className={styles.listHost}>
        {refused ? (
          <ReadRefused entity={entity?.name ?? 'this queue'} reason={refused} />
        ) : !readArmed ? (
          <SnapshotGate
            entity={entity?.name ?? 'the queue'}
            count={totalCount}
            size={gate.size}
            prod={gate.prod}
            canRemember={gate.canRemember}
            connectionLabel={gate.connectionLabel}
            onRead={(remember) => {
              setReadAsked(true);
              gate.confirm(remember);
              void loadMore();
            }}
          />
        ) : rows.length === 0 && error ? (
          <LoadError
            size="page"
            className={styles.loadError}
            error={error}
            title={deadLetter ? `Couldn’t read the ${transfer ? 'transfer ' : ''}dead letters` : 'Couldn’t read the messages'}
            onRetry={readAgain}
            retrying={loading || streamPhase === 'catchup'}
            failures={failures}
          />
        ) : rows.length === 0 && (loading || streamPhase === 'catchup') ? (
          <SkeletonRows count={6} />
        ) : rows.length === 0 && peekLimit !== undefined && (totalCount ?? 0) > 0 ? (
          <div className={styles.empty}>
            <MailInbox24Regular className={styles.emptyIcon} />
            <p className={styles.emptyTitle}>No message is visible right now</p>
            <p className={styles.emptyText}>
              {entity?.name ?? 'This queue'} holds {(totalCount ?? 0).toLocaleString('en-US')} message{totalCount === 1 ? '' : 's'}, all hidden: being
              processed, or sent with a delay. Nobody can read them until they are visible again, Ridestack included.
            </p>
            <Button size="small" icon={<ArrowClockwise16Regular />} disabled={loading} onClick={readAgain}>
              Read again
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <div className={styles.empty}>
            {deadLetter ? (
              <ErrorCircle24Regular className={styles.emptyIcon} />
            ) : (
              <MailInbox24Regular className={styles.emptyIcon} />
            )}
            <p className={styles.emptyTitle}>{deadLetter ? `No ${dlqWord} messages` : 'No messages waiting'}</p>
            <p className={styles.emptyText}>
              {live
                ? 'Listening for new messages…'
                : transfer
                  ? 'Messages this entity couldn’t forward land here: its forwarding target is missing, disabled or full, or the chain is too long.'
                  : deadLetter
                  ? peekLimit !== undefined
                    ? 'Messages Azure Functions gave up on land here.'
                    : 'Messages that fail delivery or expire land here.'
                  : caps.liveTail
                    ? 'New messages show up here. Turn on Live to watch them arrive.'
                    : 'New messages show up here when the list is read again.'}
            </p>
          </div>
        ) : displayedRows.length === 0 ? (
          <div className={mergeClasses(styles.empty, styles.noMatch)}>
            <p className={mergeClasses(styles.emptyTitle, styles.noMatchTitle)} role="status">
              {loadingAll || filterPending ? 'Searching messages…' : deferredNeedle ? (
                <>
                  No loaded message matches &ldquo;{needle}&rdquo;{rangeActive ? ' in this period' : ''}
                </>
              ) : (
                'No loaded message in this period'
              )}
            </p>
            {!filterPending && searchRemaining}
          </div>
        ) : (
          <MessageList
            rows={displayedRows}
            deadLetter={deadLetter}
            focusedId={selectedId}
            checkedIds={checked}
            selectable
            newRowIds={newRowIds}
            needle={deferredNeedle}
            live={live}
            onRowClick={onRowClick}
            onCheckAll={onCheckAll}
            onNearBottom={onNearBottom}
          />
        )}
      </div>
      {peekLimit !== undefined && rows.length > 0 && !error && !refused && (
        <ReadRestBar
          limit={peekLimit}
          shown={rows.length}
          total={totalCount}
          restAt={restAt}
          max={readRestMax}
          givenBack={caps.access?.giveBack !== false}
          loading={loading}
          locked={readRestMax > 0 ? roleLock(caps.access, 'receive') : { title: 'Not here', detail: 'This broker can’t read further.' }}
          onReadRest={() => {
            if (gate.ask || gate.prod) setRestAsking(true);
            else void readRest();
          }}
          onReadAgain={readAgain}
        />
      )}
      {peekLimit !== undefined && (
        <ReadRestDialog
          open={restAsking}
          entity={entity?.name ?? 'the queue'}
          limit={peekLimit}
          max={readRestMax}
          nearLimit={rows.filter((r) => (r.deliveryCount ?? 0) >= 4).length}
          givesBack={caps.access?.giveBack !== false}
          prod={gate.prod}
          canRemember={gate.canRemember}
          connectionLabel={gate.connectionLabel}
          onCancel={() => setRestAsking(false)}
          onRead={(remember) => {
            setRestAsking(false);
            gate.confirm(remember);
            void readRest();
          }}
        />
      )}
      {rows.length > 0 && (
        <div className={styles.footer} style={toastOpen && error ? { justifyContent: 'flex-start', paddingRight: TOAST_RESERVE } : undefined}>
          <span>{footerText}</span>
          {loadingAll && totalCount !== undefined && totalCount > 0 && (
            <ProgressBar
              className={styles.progress}
              thickness="medium"
              value={Math.min(1, rows.length / totalCount)}
              aria-label="Loading every message"
            />
          )}
          {error && !live && !loadingAll ? (
            <LoadError
              size="inline"
              className={styles.footerError}
              error={error}
              title={`Stopped after ${rows.length.toLocaleString('en-US')} message${rows.length === 1 ? '' : 's'}. ${causeLine(error)}`}
              onRetry={() => {
                setHasMoreSafe(true);
                void loadMore();
              }}
              retrying={loading}
            />
          ) : loading && !loadingAll ? (
            <Spinner size="extra-tiny" aria-label="Loading more" />
          ) : live && streamPhase === 'catchup' ? (
            <>
              <Spinner size="extra-tiny" />
              <span>Catching up on backlog…</span>
            </>
          ) : capped ? (
            <span className={styles.footerNote}>
              Loading stopped at {rows.length.toLocaleString('en-US')} messages to keep the app
              responsive: search and the date filter only cover these.
            </span>
          ) : null}
          {!searching && ui.toolbar.loadAll && canLoadAll && (
            <Button className={styles.linkBtn} appearance="transparent" onClick={loadAll}>
              {totalCount !== undefined && totalCount > rows.length
                ? `Load all ${totalCount.toLocaleString('en-US')}`
                : 'Load all'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
});

function SkeletonRows({ count }: { count: number }) {
  const styles = useStyles();
  return (
    <Skeleton aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={styles.skeletonRow}>
          <SkeletonItem shape="rectangle" size={16} style={{ width: '40px' }} />
          <SkeletonItem shape="rectangle" size={16} style={{ width: '120px' }} />
          <SkeletonItem shape="rectangle" size={16} style={{ flex: 1 }} />
        </div>
      ))}
    </Skeleton>
  );
}
