import { useEffect, useMemo, useRef, useState } from 'react';
import { makeStyles, tokens, Button, Link, Tooltip } from '@fluentui/react-components';
import {
  Delete16Regular,
  ChevronDown16Regular,
} from '@fluentui/react-icons';
import { List, type ListImperativeAPI, type RowComponentProps } from 'react-window';
import type { LogEntry, LogLevel } from '../hooks/useLogger';
import { useErrorDetails } from '../hooks/useErrorDetails';
import { AppError } from '../../shared/errors';

const ROW_HEIGHT = 24;

const useStyles = makeStyles({
  root: {
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: tokens.colorNeutralBackground1,
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: tokens.colorNeutralStroke2,
    minHeight: 0,
  },
  resizer: {
    height: '4px',
    cursor: 'row-resize',
    backgroundColor: 'transparent',
    flexShrink: 0,
    ':hover': { backgroundColor: tokens.colorBrandBackground },
  },
  resizerActive: { backgroundColor: tokens.colorBrandBackground },
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '4px 12px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke2,
    backgroundColor: tokens.colorNeutralBackground2,
    flexShrink: 0,
  },
  title: {
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  count: {
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
  },
  spacer: { flex: 1 },
  body: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
    fontFamily: 'Consolas, "Cascadia Code", "Courier New", monospace',
  },
  empty: {
    padding: '12px',
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    fontStyle: 'italic',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    height: `${ROW_HEIGHT}px`,
    padding: '0 12px',
    fontSize: '11px',
    color: tokens.colorNeutralForeground2,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  ts: {
    color: tokens.colorNeutralForeground4,
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
  },
  level: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: '52px',
    height: '14px',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusSmall,
    fontSize: '10px',
    fontWeight: tokens.fontWeightSemibold,
    textTransform: 'uppercase',
    flexShrink: 0,
  },
  levelInfo: {
    backgroundColor: tokens.colorPaletteBlueBackground2,
    color: tokens.colorPaletteBlueForeground2,
  },
  levelSuccess: {
    backgroundColor: tokens.colorPaletteGreenBackground2,
    color: tokens.colorPaletteGreenForeground2,
  },
  levelWarn: {
    backgroundColor: tokens.colorPaletteYellowBackground2,
    color: tokens.colorPaletteYellowForeground2,
  },
  levelError: {
    backgroundColor: tokens.colorPaletteRedBackground2,
    color: tokens.colorPaletteRedForeground2,
  },
  source: {
    color: tokens.colorBrandForeground2,
    flexShrink: 0,
  },
  msg: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    minWidth: 0,
  },
  detail: {
    backgroundColor: tokens.colorNeutralBackground2,
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: tokens.colorNeutralStroke2,
    padding: '8px 12px',
    fontSize: '11px',
    whiteSpace: 'pre-wrap',
    color: tokens.colorNeutralForeground2,
    maxHeight: '160px',
    overflow: 'auto',
  },
  detailsLink: { fontSize: '11px', fontFamily: tokens.fontFamilyBase },
  // An error's code, operation and ID, under its text: what support asks for.
  errorMeta: {
    display: 'block',
    marginTop: '4px',
    color: tokens.colorNeutralForeground3,
    fontFamily: tokens.fontFamilyMonospace,
  },
});

const HEIGHT_KEY = 'ridestack.consoleHeight';
const HEIGHT_MIN = 120;
const HEIGHT_MAX = 600;
const HEIGHT_DEFAULT = 220;

function levelClass(level: LogLevel, styles: ReturnType<typeof useStyles>): string {
  switch (level) {
    case 'info': return styles.levelInfo;
    case 'success': return styles.levelSuccess;
    case 'warn': return styles.levelWarn;
    case 'error': return styles.levelError;
  }
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

interface RowExtra {
  expandedId: number | null;
  onToggle: (id: number) => void;
  styles: ReturnType<typeof useStyles>;
}

interface Props {
  entries: LogEntry[];
  onClear: () => void;
  onClose: () => void;
}

export function LogConsole({ entries, onClear, onClose }: Props) {
  const styles = useStyles();
  const [height, setHeight] = useState<number>(() => {
    const stored = Number(localStorage.getItem(HEIGHT_KEY));
    return Number.isFinite(stored) && stored >= HEIGHT_MIN ? stored : HEIGHT_DEFAULT;
  });
  const [resizing, setResizing] = useState(false);
  const resizingRef = useRef(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const details = useErrorDetails();
  const listRef = useRef<ListImperativeAPI | null>(null);
  const lastLengthRef = useRef(0);

  // Newest first. The list virtualizer iterates by index, so we feed it the
  // reversed array and the row components index into the same.
  const reversed = useMemo(() => entries.slice().reverse(), [entries]);

  // On mount (panel just opened), snap to top so the newest entries are visible.
  useEffect(() => {
    listRef.current?.scrollToRow({ index: 0, align: 'start' });
  }, []);

  // When new entries arrive: if the user is at the top, follow the latest.
  // Otherwise preserve their visual position so they can keep reading history.
  useEffect(() => {
    const len = reversed.length;
    const newCount = len - lastLengthRef.current;
    lastLengthRef.current = len;
    if (newCount <= 0) return;
    const list = listRef.current;
    const el = list?.element;
    if (!list || !el) return;
    if (el.scrollTop <= ROW_HEIGHT * 2) {
      list.scrollToRow({ index: 0, align: 'start' });
    } else {
      el.scrollTop += newCount * ROW_HEIGHT;
    }
  }, [reversed.length]);

  useEffect(() => {
    localStorage.setItem(HEIGHT_KEY, String(height));
  }, [height]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      const next = Math.min(HEIGHT_MAX, Math.max(HEIGHT_MIN, window.innerHeight - e.clientY - 28));
      setHeight(next);
    };
    const onUp = () => {
      if (!resizingRef.current) return;
      resizingRef.current = false;
      setResizing(false);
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

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizingRef.current = true;
    setResizing(true);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
  };

  const dataRef = useRef({ entries: reversed, expandedId, onToggle: setExpandedId, styles });
  dataRef.current = { entries: reversed, expandedId, onToggle: setExpandedId, styles };

  const RowComponent = useMemo(
    () =>
      function LogRow({ index, style }: RowComponentProps<RowExtra>) {
        const { entries: es, styles: st, onToggle } = dataRef.current;
        const e = es[index];
        if (!e) return null;
        return (
          <div
            style={style}
            className={st.row}
            onClick={() => onToggle(dataRef.current.expandedId === e.id ? null : e.id)}
            title={e.detail ?? e.message}
          >
            <span className={st.ts}>{fmtTime(e.ts)}</span>
            <span className={`${st.level} ${levelClass(e.level, st)}`}>{e.level}</span>
            <span className={st.source}>{e.source}</span>
            <span className={st.msg}>{e.message}</span>
          </div>
        );
      },
    [],
  );

  const expanded = expandedId != null ? entries.find((e) => e.id === expandedId) : undefined;

  return (
    <div className={styles.root} style={{ height }}>
      <div
        className={resizing ? `${styles.resizer} ${styles.resizerActive}` : styles.resizer}
        onMouseDown={startResize}
        role="separator"
        aria-orientation="horizontal"
      />
      <div className={styles.header}>
        <span className={styles.title}>Activity log</span>
        <span className={styles.count}>({entries.length})</span>
        <div className={styles.spacer} />
        <Tooltip content="Clear logs" relationship="label">
          <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={onClear} />
        </Tooltip>
        <Tooltip content="Close console" relationship="label">
          <Button size="small" appearance="subtle" icon={<ChevronDown16Regular />} onClick={onClose} />
        </Tooltip>
      </div>
      <div className={styles.body}>
        {entries.length === 0 ? (
          <div className={styles.empty}>No log entries yet.</div>
        ) : (
          <List
            listRef={listRef}
            rowCount={reversed.length}
            rowHeight={ROW_HEIGHT}
            overscanCount={10}
            rowComponent={RowComponent}
            rowProps={{ expandedId, onToggle: setExpandedId, styles }}
          />
        )}
      </div>
      {expanded?.detail && (
        <div className={styles.detail}>
          {expanded.detail}
          {expanded.error && (
            <span className={styles.errorMeta}>
              {expanded.error.code} · {expanded.error.op} · {expanded.error.id}
              {details && (
                <>
                  {' · '}
                  <Link
                    as="button"
                    className={styles.detailsLink}
                    onClick={() => expanded.error && details.show(new AppError(expanded.error), { title: expanded.message })}
                  >
                    Details
                  </Link>
                </>
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
