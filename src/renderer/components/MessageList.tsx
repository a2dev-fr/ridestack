import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { List, useListRef, type RowComponentProps } from 'react-window';
import { Checkbox, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  ArrowSortDownLines16Regular,
  ArrowSortUpLines16Regular,
} from '@fluentui/react-icons';
import { Highlight } from './Highlight';
import { MESSAGE_COLUMNS, type MessageColumnId, useLook, useMessageTimeZone, useUi } from '../hooks/useSettings';
import { rowHeight } from '../theme/look';
import { appTokens } from '../theme/appTokens';
import { formatMessageTime, friendlyMessageTime, timeZoneLabel, type MessageTimeZone } from '../../shared/dateRange';
import { useBrokerUi, useCapabilities } from '../hooks/useBrokerInfo';
import type { BrokerCapabilities, MessageDto } from '../../shared/types';
import { cellsWhat, useCopySource } from '../copy/copyTargets';

export interface MessageRow extends MessageDto {
  /** Stable row id: `key:<message key>`, or `idx:<n>` for a message without one. */
  __id: string;
  /** Precomputed lowercase haystack of the small fields (ids, subject, reasons, properties). */
  __search: string;
  /** The body as text, searched case-insensitively; the same string as `body` when it is text. */
  __bodyText: string;
  /** Enqueued time in epoch ms (NaN when unknown), for the date-range filter. */
  __enqueuedMs: number;
}

export interface RowClickModifiers {
  /** Ctrl/Cmd: toggle this row in the selection. */
  toggle: boolean;
  /** Shift: extend the selection from the anchor row. */
  range: boolean;
}

const CHECK_WIDTH = 32;

type SortDirection = 'ascending' | 'descending';

interface SortState {
  columnId: MessageColumnId;
  direction: SortDirection;
}

const text = (v: string | undefined): string => v ?? '';
const num = (v: number | undefined): number => v ?? -1;
/**
 * The subject column's text: the subject, or, for a broker whose messages have none (Azure Queue
 * Storage, whose rows carry `storedAs`), the body on one line.
 */
function subjectText(r: MessageDto): string {
  if (r.subject !== undefined || r.storedAs === undefined) return text(r.subject);
  return typeof r.body === 'string' ? r.body.slice(0, 300).replace(/\s+/g, ' ').trim() : '';
}

/** "Today 14:02:11" in the cell, the full time with its offset in the tooltip. */
const when = (iso: string | undefined, zone: MessageTimeZone): string => iso ? friendlyMessageTime(iso, zone) : '';

/** Whether the broker gives what a column shows. */
function columnApplies(id: MessageColumnId, caps: BrokerCapabilities): boolean {
  switch (id) {
    case 'seq':
      return caps.positions;
    case 'state':
      return caps.scheduledMessages;
    case 'deliveryCount':
      return caps.deliveryCount;
    case 'sessionId':
      return caps.sessions;
    case 'enqueued':
      return caps.enqueuedTime !== 'none';
    case 'deadLetterReason':
      return caps.deadLetter !== 'none';
    default:
      return true;
  }
}

/** Display order: Label first among the texts, the reason beside it, Deliveries last (as on the design). */
const DISPLAY_ORDER: MessageColumnId[] = [
  'seq',
  'messageId',
  'subject',
  'deadLetterReason',
  'enqueued',
  'correlationId',
  'sessionId',
  'contentType',
  'expiresAt',
  'state',
  'deliveryCount',
];

/** Deliveries from which the count is shown in the attention colour. */
const HIGH_DELIVERIES = 5;

interface ColumnDef {
  label: string;
  minWidth: number;
  defaultWidth: number;
  mono?: boolean;
  compare: (a: MessageRow, b: MessageRow) => number;
  /** Plain value (also used as the cell tooltip). */
  value: (r: MessageRow, zone: MessageTimeZone) => string;
  /** Searchable columns highlight the needle. */
  highlight?: boolean;
  /** Full value for the tooltip when the cell shortens it. */
  tooltip?: (r: MessageRow, zone: MessageTimeZone) => string;
  /** A time column whose header includes the display time zone. */
  hasTimeZone?: boolean;
  /** Small secondary text (12 px), as numbers and times on the design. */
  small?: boolean;
  alignEnd?: boolean;
}

const COLUMNS: Record<MessageColumnId, ColumnDef> = {
  seq: {
    label: '#',
    minWidth: 44,
    defaultWidth: 64,
    small: true,
    compare: (a, b) => num(a.sequenceNumber) - num(b.sequenceNumber),
    value: (r) => (r.sequenceNumber !== undefined ? String(r.sequenceNumber) : ''),
    highlight: true,
  },
  messageId: {
    label: 'Message ID',
    minWidth: 100,
    defaultWidth: 260,
    mono: true,
    compare: (a, b) => text(a.messageId).localeCompare(text(b.messageId)),
    value: (r) => text(r.messageId),
    highlight: true,
  },
  subject: {
    label: 'Label',
    minWidth: 80,
    defaultWidth: 200,
    compare: (a, b) => subjectText(a).localeCompare(subjectText(b)),
    value: (r) => subjectText(r),
    highlight: true,
  },
  enqueued: {
    label: 'Enqueued',
    hasTimeZone: true,
    minWidth: 100,
    defaultWidth: 150,
    small: true,
    compare: (a, b) => text(a.enqueuedTimeUtc).localeCompare(text(b.enqueuedTimeUtc)),
    value: (r, zone) => when(r.enqueuedTimeUtc, zone),
    tooltip: (r, zone) => r.enqueuedTimeUtc ? formatMessageTime(r.enqueuedTimeUtc, zone) : '',
  },
  state: {
    label: 'State',
    minWidth: 60,
    defaultWidth: 80,
    small: true,
    compare: (a, b) => text(a.state).localeCompare(text(b.state)),
    // Active is the norm: only call out scheduled and deferred messages.
    value: (r) => (r.state && r.state !== 'active' ? r.state : ''),
  },
  deliveryCount: {
    label: 'Deliveries',
    minWidth: 60,
    defaultWidth: 80,
    small: true,
    alignEnd: true,
    compare: (a, b) => num(a.deliveryCount) - num(b.deliveryCount),
    value: (r) => (r.deliveryCount !== undefined ? String(r.deliveryCount) : ''),
  },
  deadLetterReason: {
    label: 'Reason',
    minWidth: 100,
    defaultWidth: 200,
    small: true,
    compare: (a, b) => text(a.deadLetterReason).localeCompare(text(b.deadLetterReason)),
    value: (r) => text(r.deadLetterReason),
    highlight: true,
  },
  contentType: {
    label: 'Content type',
    minWidth: 80,
    defaultWidth: 140,
    compare: (a, b) => text(a.contentType).localeCompare(text(b.contentType)),
    value: (r) => text(r.contentType),
  },
  correlationId: {
    label: 'Correlation ID',
    minWidth: 100,
    defaultWidth: 220,
    mono: true,
    compare: (a, b) => text(a.correlationId).localeCompare(text(b.correlationId)),
    value: (r) => text(r.correlationId),
    highlight: true,
  },
  sessionId: {
    label: 'Session ID',
    minWidth: 80,
    defaultWidth: 160,
    mono: true,
    compare: (a, b) => text(a.sessionId).localeCompare(text(b.sessionId)),
    value: (r) => text(r.sessionId),
    highlight: true,
  },
  expiresAt: {
    label: 'Expires',
    hasTimeZone: true,
    minWidth: 100,
    defaultWidth: 150,
    small: true,
    compare: (a, b) => text(a.expiresAtUtc).localeCompare(text(b.expiresAtUtc)),
    value: (r, zone) => when(r.expiresAtUtc, zone),
    tooltip: (r, zone) => r.expiresAtUtc ? formatMessageTime(r.expiresAtUtc, zone) : '',
  },
};

type ColumnWidths = Partial<Record<MessageColumnId, number>>;
const WIDTHS_KEY = 'ridestack.messageColumns';

function loadWidths(): ColumnWidths {
  try {
    const parsed = JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? '') as Record<string, unknown>;
    const out: ColumnWidths = {};
    for (const id of MESSAGE_COLUMNS) {
      const v = parsed[id];
      if (typeof v === 'number' && Number.isFinite(v)) {
        out[id] = Math.max(COLUMNS[id].minWidth, Math.min(800, v));
      }
    }
    return out;
  } catch {
    return {};
  }
}

const useStyles = makeStyles({
  root: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  header: {
    display: 'grid',
    alignItems: 'stretch',
    height: '32px',
    flexShrink: 0,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke2,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground3,
  },
  headerCompact: { height: '28px' },
  headerCell: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    padding: '0 8px',
    cursor: 'pointer',
    userSelect: 'none',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  // "Enqueued UTC": the time zone, lighter than the column's name.
  headerUtc: { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  checkCell: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerEnd: { justifyContent: 'flex-end' },
  resizeHandle: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: '5px',
    height: '100%',
    cursor: 'col-resize',
    ':hover': { backgroundColor: tokens.colorBrandBackground },
  },
  listWrap: {
    flex: 1,
    minHeight: 0,
    overflowX: 'hidden',
  },
  row: {
    position: 'relative',
    display: 'grid',
    alignItems: 'center',
    cursor: 'pointer',
    fontSize: tokens.fontSizeBase300,
    color: tokens.colorNeutralForeground1,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke3,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    // Checkboxes show on hover, on checked rows, and while any row is checked.
    ':hover [data-check]': { opacity: 1 },
    ':focus-within [data-check]': { opacity: 1 },
  },
  rowChecked: {
    backgroundColor: tokens.colorNeutralBackground1Selected,
    '& [data-check]': { opacity: 1 },
  },
  // The message shown in the details: Fluent selection, a brand pill on the left.
  rowSel: {
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    color: tokens.colorNeutralForeground1,
    fontWeight: tokens.fontWeightSemibold,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundSelected },
    '::before': {
      content: '""',
      position: 'absolute',
      left: '2px',
      top: '50%',
      width: '3px',
      height: '16px',
      marginTop: '-8px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: tokens.colorCompoundBrandStroke,
    },
  },
  checkHidden: { opacity: 0 },
  labelPrefix: { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  newRow: {
    animationName: {
      from: { backgroundColor: tokens.colorBrandBackground2 },
      to: { backgroundColor: 'transparent' },
    },
    animationDuration: '1.5s',
    animationTimingFunction: 'ease-out',
  },
  cell: {
    padding: '0 8px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  cellSmall: {
    fontSize: tokens.fontSizeBase200,
    fontVariantNumeric: 'tabular-nums',
    color: tokens.colorNeutralForeground2,
  },
  // The sequence number stays light, also on the opened row.
  cellSeq: { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  cellEnd: { textAlign: 'right' },
  cellHigh: { color: appTokens.attnForeground, fontWeight: tokens.fontWeightSemibold },
  cellReason: { color: appTokens.attnForeground },
  cellMono: {
    fontFamily: 'Consolas, "Cascadia Code", monospace',
    fontSize: '11px',
  },
  stateBadge: {
    fontSize: '10px',
    fontWeight: tokens.fontWeightSemibold,
    textTransform: 'uppercase',
    letterSpacing: '0.3px',
    color: tokens.colorNeutralForeground2,
  },
});

interface RowData {
  styles: ReturnType<typeof useStyles>;
  onRowClick: (row: MessageRow, mods: RowClickModifiers) => void;
  onToggleRow: (row: MessageRow) => void;
  onNearBottom: () => void;
  rowCount: number;
  /** Identical messages without an id, by fingerprint: how many were read. */
  twins: Map<string, number>;
  /** The cells' copy source (copy/copyTargets.ts). */
  copySource: string;
}

/** A key built from a message's content ("<fingerprint>#<n>"): its fingerprint and occurrence. */
function fingerprintOf(key: string | undefined): { fp: string; n: number } | null {
  const m = key ? /^([A-Za-z0-9_-]{16,})#(\d+)$/.exec(key) : null;
  return m ? { fp: m[1], n: Number(m[2]) } : null;
}

/** In the Message ID column, for a message that has none: told apart by its content. */
function NoId({ messageKey, twins, className }: { messageKey?: string; twins: Map<string, number>; className?: string }) {
  const f = fingerprintOf(messageKey);
  if (!f) return <>—</>;
  const count = twins.get(f.fp) ?? 1;
  return (
    <span
      className={className}
      title={
        count > 1
          ? `No message id: Ridestack tells it by its content. ${count} identical messages were read; they are interchangeable.`
          : 'No message id: Ridestack tells it by its content.'
      }
    >
      No id · {f.fp.slice(0, 6)}
      {count > 1 && ` · ${f.n} of ${count}`}
    </span>
  );
}

interface MessageListProps {
  /** Already filtered; sorting happens here. */
  rows: MessageRow[];
  /** Dead-letter list: the only place the dead-letter reason column applies. */
  deadLetter: boolean;
  /** Row shown in the detail pane. */
  focusedId: string | null;
  /** Rows checked for bulk actions. */
  checkedIds: Set<string>;
  /** Show the checkbox column (message actions enabled). */
  selectable: boolean;
  newRowIds: Set<string>;
  /** Lowercased (and deferred) search needle, for highlighting only. */
  needle: string;
  /** Live tail active: new appends follow the bottom while the user is there. */
  live: boolean;
  /** `ordered` is the list as displayed, for Shift-range selection. */
  onRowClick: (row: MessageRow, mods: RowClickModifiers, ordered: MessageRow[]) => void;
  /** Header checkbox: check or uncheck every displayed row. */
  onCheckAll: (rows: MessageRow[], checked: boolean) => void;
  /** Fires when the rendered range nears the end; parent gates pagination. */
  onNearBottom: () => void;
}

export function MessageList({
  rows,
  deadLetter,
  focusedId,
  checkedIds,
  selectable,
  newRowIds,
  needle,
  live,
  onRowClick,
  onCheckAll,
  onNearBottom,
}: MessageListProps) {
  const styles = useStyles();
  const zone = useMessageTimeZone();
  const ui = useUi();
  const caps = useCapabilities();
  const brokerUi = useBrokerUi();
  // Settings › Theme & colors › Density.
  const rowSize = rowHeight(useLook());
  const listRef = useListRef(null);
  const [sort, setSort] = useState<SortState>({ columnId: 'seq', direction: 'ascending' });
  const [widths, setWidths] = useState<ColumnWidths>(loadWidths);
  // Follow the tail by default in live mode; disengage when the user scrolls
  // away from the bottom, re-engage when they come back.
  const stickRef = useRef(true);

  useEffect(() => {
    localStorage.setItem(WIDTHS_KEY, JSON.stringify(widths));
  }, [widths]);

  const columns = useMemo<MessageColumnId[]>(() => {
    const visible = DISPLAY_ORDER.filter(
      (id) => ui.columns[id] && (id !== 'deadLetterReason' || deadLetter) && columnApplies(id, caps),
    );
    return visible.length > 0 ? visible : ['messageId'];
  }, [ui.columns, deadLetter, caps]);
  // Label takes the width left over (the last column when Label is hidden).
  const flexColumn: MessageColumnId = columns.includes('subject') ? 'subject' : columns[columns.length - 1];

  // A hidden sort column falls back to the natural (sequence) order.
  const effectiveSort: SortState = columns.includes(sort.columnId)
    ? sort
    : { columnId: 'seq', direction: 'ascending' };
  const isDefaultSort = effectiveSort.columnId === 'seq' && effectiveSort.direction === 'ascending';

  const sortedRows = useMemo(() => {
    // Append order is already sequence order, so the default sort is free.
    if (isDefaultSort) return rows;
    const sorted = [...rows].sort(COLUMNS[effectiveSort.columnId].compare);
    if (effectiveSort.direction === 'descending') sorted.reverse();
    return sorted;
  }, [rows, effectiveSort.columnId, effectiveSort.direction, isDefaultSort]);

  const toggleSort = (columnId: MessageColumnId): void => {
    setSort((prev) =>
      prev.columnId === columnId
        ? { columnId, direction: prev.direction === 'ascending' ? 'descending' : 'ascending' }
        : { columnId, direction: 'ascending' },
    );
  };

  // Column resize via document-level drag, same approach as the detail-pane
  // height resizer in DetailPanel.
  const resizeRef = useRef<{ col: MessageColumnId; startX: number; startW: number } | null>(null);
  useEffect(() => {
    const onMove = (e: MouseEvent): void => {
      const r = resizeRef.current;
      if (!r) return;
      const next = Math.max(COLUMNS[r.col].minWidth, Math.min(800, r.startW + (e.clientX - r.startX)));
      setWidths((prev) => (prev[r.col] === next ? prev : { ...prev, [r.col]: next }));
    };
    const onUp = (): void => {
      if (!resizeRef.current) return;
      resizeRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const startResize = (col: MessageColumnId) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    resizeRef.current = { col, startX: e.clientX, startW: widths[col] ?? COLUMNS[col].defaultWidth };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  // Every column keeps its width except the flexible one, which takes the rest.
  const gridTemplate = [
    ...(selectable ? [`${CHECK_WIDTH}px`] : []),
    ...columns.map((id) =>
      id === flexColumn
        ? `minmax(${COLUMNS[id].minWidth}px, 1fr)`
        : `${widths[id] ?? COLUMNS[id].defaultWidth}px`,
    ),
  ].join(' ');

  const handleRowClick = useCallback(
    (row: MessageRow, mods: RowClickModifiers) => onRowClick(row, mods, sortedRows),
    [onRowClick, sortedRows],
  );
  const handleToggleRow = useCallback(
    (row: MessageRow) => onRowClick(row, { toggle: true, range: false }, sortedRows),
    [onRowClick, sortedRows],
  );

  // react-window re-renders rows when values inside `rowProps` change, so data
  // that affects row output goes there. Handlers/styles go through a ref to
  // keep the row component memoized.
  const dataRef = useRef<RowData>({
    styles,
    onRowClick: handleRowClick,
    onToggleRow: handleToggleRow,
    onNearBottom,
    rowCount: sortedRows.length,
    twins: new Map(),
    copySource: '',
  });
  // Messages without an id are told apart by their content (a fingerprint):
  // how many identical ones were read, to say "2 of 3" (design D16).
  const twins = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of sortedRows) {
      const f = fingerprintOf(r.key);
      if (f) m.set(f.fp, (m.get(f.fp) ?? 0) + 1);
    }
    return m;
  }, [sortedRows]);
  // A right-click on a cell copies it, or the same column of every checked message (Copy as, 7A).
  const copySource = useCopySource((at) => {
    const [rowId, id] = at.split('	') as [string, MessageColumnId];
    const def = COLUMNS[id];
    const row = sortedRows.find((r) => r.__id === rowId);
    if (!def || !row) return null;
    const valueOf = (r: MessageRow): string => (def.hasTimeZone && def.tooltip ? def.tooltip(r, zone) : def.value(r, zone));
    const many = checkedIds.has(rowId) ? sortedRows.filter((r) => checkedIds.has(r.__id)) : [row];
    return { what: cellsWhat(many.length, def.label), values: many.map(valueOf), column: def.label };
  });
  dataRef.current = {
    copySource,
    styles,
    onRowClick: handleRowClick,
    onToggleRow: handleToggleRow,
    onNearBottom,
    rowCount: sortedRows.length,
    twins,
  };

  const RowComponent = useMemo(
    () =>
      function VirtualRow({
        index,
        style,
        rows: rs,
        focusedId: focus,
        checkedIds: checked,
        newRowIds: newIds,
        needle: nd,
        gridTemplate: gt,
        columns: cols,
        selectable: sel,
        anyChecked,
      }: RowComponentProps<{
        rows: MessageRow[];
        focusedId: string | null;
        checkedIds: Set<string>;
        newRowIds: Set<string>;
        needle: string;
        gridTemplate: string;
        columns: MessageColumnId[];
        selectable: boolean;
        anyChecked: boolean;
      }>) {
        const zone = useMessageTimeZone();
        const { styles: st, onRowClick: click, onToggleRow: toggle, twins: tw, copySource: source } = dataRef.current;
        const row = rs[index];
        if (!row) return null;
        const isFocus = focus === row.__id;
        const isChecked = checked.has(row.__id);
        const isNew = !isFocus && newIds.has(row.__id);
        return (
          <div
            style={{ ...style, gridTemplateColumns: gt }}
            className={mergeClasses(
              st.row,
              isChecked && st.rowChecked,
              isFocus && st.rowSel,
              isNew && st.newRow,
            )}
            onClick={(e) =>
              click(row, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey })
            }
          >
            {sel && (
              <span
                className={mergeClasses(st.checkCell, !anyChecked && st.checkHidden)}
                data-check=""
                onClick={(e) => e.stopPropagation()}
              >
                <Checkbox
                  size="medium"
                  checked={isChecked}
                  aria-label={`Select message ${row.sequenceNumber ?? ''}`}
                  onChange={() => toggle(row)}
                />
              </span>
            )}
            {cols.map((id) => {
              const def = COLUMNS[id];
              const value = def.value(row, zone);
              return (
                <span
                  key={id}
                  data-copy-source={source}
                  data-copy-at={`${row.__id}	${id}`}
                  className={mergeClasses(
                    st.cell,
                    def.mono && st.cellMono,
                    def.small && st.cellSmall,
                    id === 'seq' && st.cellSeq,
                    def.alignEnd && st.cellEnd,
                    id === 'deadLetterReason' && st.cellReason,
                    id === 'deliveryCount' && (row.deliveryCount ?? 0) >= HIGH_DELIVERIES && st.cellHigh,
                  )}
                  title={
                    id === 'deadLetterReason' && row.deadLetterErrorDescription
                      ? `${value}\n${row.deadLetterErrorDescription}`
                      : id === 'state' && row.scheduledEnqueueTimeUtc
                        ? `Scheduled for ${formatMessageTime(row.scheduledEnqueueTimeUtc, zone)}`
                        : def.tooltip
                          ? def.tooltip(row, zone)
                          : value
                  }
                >
                  {id === 'state' ? (
                    <span className={st.stateBadge}>{value}</span>
                  ) : id === 'subject' && row.subject !== undefined && value.lastIndexOf('.') > 0 ? (
                    // "Contoso.Messages.CustomerUpdated": the namespace part is dimmed.
                    <>
                      <span className={st.labelPrefix}>
                        <Highlight text={value.slice(0, value.lastIndexOf('.') + 1)} needle={nd} />
                      </span>
                      <Highlight text={value.slice(value.lastIndexOf('.') + 1)} needle={nd} />
                    </>
                  ) : value && def.highlight ? (
                    <Highlight text={value} needle={nd} />
                  ) : id === 'messageId' && !value ? (
                    <NoId messageKey={row.key} twins={tw} className={st.labelPrefix} />
                  ) : (
                    value
                  )}
                </span>
              );
            })}
          </div>
        );
      },
    [],
  );

  const onScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  }, []);

  const onRowsRendered = useCallback(
    (_visible: { startIndex: number; stopIndex: number }, all: { startIndex: number; stopIndex: number }) => {
      if (all.stopIndex >= dataRef.current.rowCount - 8) dataRef.current.onNearBottom();
    },
    [],
  );

  // Stick to the bottom as live messages append (only meaningful in append
  // order — a custom sort inserts rows anywhere, so don't fight the user).
  useEffect(() => {
    if (!live || !isDefaultSort || !stickRef.current) return;
    if (sortedRows.length === 0) return;
    listRef.current?.scrollToRow({ index: sortedRows.length - 1, align: 'end' });
  }, [live, isDefaultSort, sortedRows.length, listRef]);

  const checkedShown = selectable ? sortedRows.filter((r) => checkedIds.has(r.__id)).length : 0;
  const allChecked: boolean | 'mixed' =
    checkedShown === 0 ? false : checkedShown === sortedRows.length ? true : 'mixed';

  return (
    <div className={styles.root}>
      <div
        className={mergeClasses(styles.header, rowSize < 36 && styles.headerCompact)}
        style={{ gridTemplateColumns: gridTemplate }}
        role="row"
      >
        {selectable && (
          <div className={styles.checkCell}>
            <Checkbox
              checked={allChecked}
              aria-label="Select all displayed messages"
              onChange={() => onCheckAll(sortedRows, allChecked !== true)}
            />
          </div>
        )}
        {columns.map((id) => (
          <div
            key={id}
            className={mergeClasses(styles.headerCell, COLUMNS[id].alignEnd && styles.headerEnd)}
            role="columnheader"
            onClick={() => toggleSort(id)}
          >
            <span>
              {id === 'subject'
                ? brokerUi.subjectColumn
                : id === 'enqueued' && caps.enqueuedTime === 'sender'
                  ? 'Sent'
                  : id === 'deliveryCount' && brokerUi.deliveriesLabel
                    ? brokerUi.deliveriesLabel
                    : COLUMNS[id].label}
              {COLUMNS[id].hasTimeZone && <span className={styles.headerUtc}> {timeZoneLabel(zone)}</span>}
            </span>
            {effectiveSort.columnId === id &&
              (effectiveSort.direction === 'ascending' ? (
                <ArrowSortUpLines16Regular />
              ) : (
                <ArrowSortDownLines16Regular />
              ))}
            {id !== flexColumn && (
              <div
                className={styles.resizeHandle}
                onMouseDown={startResize(id)}
                onClick={(e) => e.stopPropagation()}
              />
            )}
          </div>
        ))}
      </div>
      <div className={styles.listWrap}>
        <List
          aria-label="Messages"
          rowCount={sortedRows.length}
          rowHeight={rowSize}
          overscanCount={12}
          rowComponent={RowComponent}
          rowProps={{
            rows: sortedRows,
            focusedId,
            checkedIds,
            newRowIds,
            needle,
            gridTemplate,
            columns,
            selectable,
            anyChecked: checkedIds.size > 0,
          }}
          listRef={listRef}
          onRowsRendered={onRowsRendered}
          onScroll={onScroll}
        />
      </div>
    </div>
  );
}
