// A result set of the SQL console as a grid: a sticky header, the row numbers, numbers to the
// right, a long value's text in its tooltip. Only the rows in view are drawn (react-window, the
// console's scroller scrolling them: several result sets share it), and, past 40 columns, only the
// columns in view (the left ones are one blank stretch). The grid is memoized on its result set, so
// typing in the editor or dragging the grip never draws it again. A column's width is a CSS variable of
// the grid: dragging a header's edge changes the variable, and nothing draws again until it is released.
import { memo, useCallback, useMemo, useRef, useState, type CSSProperties } from 'react';
import { List, type RowComponentProps } from 'react-window';
import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ArrowDown12Regular, ArrowUp12Regular, Dismiss12Regular } from '@fluentui/react-icons';
import type { SqlResultColumn, SqlResultSet, SqlSessionApi, SqlValue } from '../../../shared/types';
import { isJsonValue } from '../../../shared/sqlExport';
import { looksLikeJsonDocument } from '../../../shared/sqlJson';
import { cellContent, isNumeric, useNullClass } from './SqlParts';
import { columnLabels, useJoinLabels, useValueMaps, type ColumnLabels } from './valueMaps';
import { LabeledValue, LabelTag } from './SqlDataGrid';
import { mapsForResult } from '../../../shared/sqlValueMap';
import { cellTip } from './cellDisplay';
import { ColumnResizer, useColumnWidths } from './columnResize';
import { fitColumns, GRID_FONT_SIZE, labelsExtraWidth, MAX_PAYLOAD_COLUMN_WIDTH, type ColumnHead } from './columnSizing';
import { ColumnDropMarker, useColumnDragStyles, useColumnReorder } from './columnDrag';
import { ColumnFilterPopover } from './ColumnFilterPopover';
import { COLUMN_WINDOW_MIN, columnOffsets, columnRange } from './gridWindow';
import type { GridColumnFilter, GridSort } from './resultFilter';
import { useResultColumnFits, useResultRowOrder } from './useResultGrid';
import { useScrollSpan } from './useScrollSpan';
import { useCopySource } from '../../copy/copyTargets';

const ROW_HEIGHT = 26;
const HEAD_HEIGHT = 28;
const EMPTY_FILTERS: Record<number, GridColumnFilter> = {};
/** Pixels of columns drawn beyond those in view, on each side. */
const COLUMN_MARGIN = 400;
/** What the scroller's position is rounded to: the grid draws again only when it crosses one. */
const SCROLL_STEP = 100;
/** Columns drawn before the scroller is measured. */
const FIRST_COLUMNS = 24;
const LIST_STYLE: CSSProperties = { width: 'var(--gw)' };

const useStyles = makeStyles({
  lbl: { marginLeft: '6px', color: tokens.colorNeutralForeground3 },
  lblJoin: { color: tokens.colorBrandForeground1 },
  lblUnknown: { color: tokens.colorPaletteMarigoldForeground1, fontWeight: tokens.fontWeightSemibold },
  lblOnly: { marginLeft: 0 },
  tag: { display: 'inline-flex', alignItems: 'center', width: '18px', height: '18px', padding: 0, border: 'none', backgroundColor: 'transparent', color: tokens.colorBrandForeground1, cursor: 'default' },
  tagSuggested: {},
  tagAvailable: {},
  grid: { fontSize: `${GRID_FONT_SIZE}px`, fontFamily: tokens.fontFamilyBase, position: 'relative', width: 'var(--gw)' },
  filterBar: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '3px 10px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
    backgroundColor: tokens.colorNeutralBackground2,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  head: {
    position: 'sticky',
    top: 0,
    zIndex: 1,
    display: 'flex',
    height: `${HEAD_HEIGHT}px`,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  th: {
    position: 'relative',
    flexShrink: 0,
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    padding: '0 6px 0 10px',
    lineHeight: `${HEAD_HEIGHT - 1}px`,
    whiteSpace: 'nowrap',
    fontWeight: tokens.fontWeightSemibold,
    borderBottom: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRight: `1px solid ${tokens.colorNeutralStroke3}`,
    cursor: 'grab',
    userSelect: 'none',
  },
  thLabel: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  thSort: {
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
    color: tokens.colorBrandForeground1,
  },
  empty: {
    padding: '18px 14px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    fontStyle: 'italic',
  },
  row: { display: 'flex' },
  num: {
    flexShrink: 0,
    boxSizing: 'border-box',
    padding: '0 8px',
    lineHeight: `${ROW_HEIGHT - 1}px`,
    textAlign: 'right',
    color: tokens.colorNeutralForeground3,
    backgroundColor: tokens.colorNeutralBackground2,
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  // The columns before the first one drawn.
  pad: { flexShrink: 0 },
  td: {
    flexShrink: 0,
    boxSizing: 'border-box',
    padding: '0 10px',
    lineHeight: `${ROW_HEIGHT - 1}px`,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRight: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  right: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  cut: { marginLeft: '4px', color: tokens.colorNeutralForeground3, fontStyle: 'italic' },
  json: { cursor: 'zoom-in' },
});

type IsJson = (row: number, column: number, value: SqlValue) => boolean;

/** Which cells of a result hold a JSON document, as they are asked (the text of one is parsed once, not at every draw). */
const jsonCells = new WeakMap<SqlValue[][], Map<number, boolean>>();
/** The first row of each column that holds a JSON document (-1: none), as asked. */
const jsonRows = new WeakMap<SqlValue[][], Map<number, number>>();

interface RowProps {
  rows: SqlValue[][];
  rowIndices: number[];
  /** The cells cut by the server's budget, as `row * column count + column`. */
  cut: Set<number> | null;
  columnCount: number;
  numWidth: number;
  /** Columns whose type is a number: their cells line up to the right. */
  numeric: boolean[];
  /** The columns drawn, in the order they show, and the width of those before them. */
  visible: readonly number[];
  pad: number;
  /** Whether a cell is a JSON document that opens (absent: none does). */
  isJson: IsJson | null;
  /** A JSON cell double-clicked: opened whole. */
  onOpenJson?: (row: number, column: number) => void;
  nullClass: string;
  styles: ReturnType<typeof useStyles>;
  /** The columns' labels (value mappings), by column. */
  labels: readonly (ColumnLabels | null)[] | undefined;
  /** The cells' copy source (copy/copyTargets.ts): a right-click copies the whole value. */
  copySource: string;
}

function GridRow({ index, style, ariaAttributes, rows, rowIndices, cut, columnCount, numWidth, numeric, visible, pad, isJson, onOpenJson, nullClass, styles, labels, copySource }: RowComponentProps<RowProps>) {
  const origIdx = rowIndices[index];
  const r = rows[origIdx];
  return (
    <div className={styles.row} style={style} {...ariaAttributes}>
      <div className={styles.num} style={{ width: numWidth }}>
        {origIdx + 1}
      </div>
      {pad > 0 && <div className={styles.pad} style={{ width: pad }} aria-hidden="true" />}
      {visible.map((j) => {
        const v = r[j] ?? null;
        const isCut = !!cut?.has(origIdx * columnCount + j);
        const json = !isCut && !!isJson && isJson(origIdx, j, v);
        return (
          <div
            key={j}
            className={mergeClasses(styles.td, (typeof v === 'number' || numeric[j]) && styles.right, json && styles.json)}
            style={{ width: `var(--cw${j})` }}
            data-copy-source={copySource}
            data-copy-at={`${origIdx}:${j}`}
            onDoubleClick={json && onOpenJson ? () => onOpenJson(origIdx, j) : undefined}
            title={
              isCut
                ? 'Cut: the console keeps 64 KB of a text, 32 KB of a binary value. Select it alone to read more of it.'
                : json
                  ? 'Double-click: open as JSON'
                  : typeof v === 'string'
                    ? cellTip(v)
                    : undefined
            }
          >
            {labels?.[j] ? <LabeledValue value={v} labels={labels[j]!} nullClass={nullClass} styles={styles} /> : cellContent(v, nullClass)}
            {isCut && <span className={styles.cut}>… cut</span>}
          </div>
        );
      })}
    </div>
  );
}

interface Props {
  set: SqlResultSet;
  /** The element that scrolls the grid (the console's results), null until it has mounted. */
  scroller: HTMLElement | null;
  /** A JSON cell double-clicked (row and column indexes in the set). */
  onOpenJson?: (row: number, column: number, startInBuilder?: boolean) => void;
  jsonBuilder?: boolean;
  /** The columns' labels (value mappings), by column. */
  labels?: readonly (ColumnLabels | null)[];
}

const NO_OPEN = (): void => undefined;

/**
 * A result whose columns read from a mapped table column show its labels (11A): where each column comes from
 * is read from the query that ran (a readable SELECT's FROM and aliases); one result set only.
 */
export function MappedResultGrid({ api, database, sql, single, ...props }: Props & { api: SqlSessionApi; database: string; sql: string; single: boolean }) {
  const maps = useValueMaps(api, database);
  const entries = useMemo(() => (single && maps.length ? mapsForResult(sql, props.set.columns, maps, database) : []), [single, maps, sql, props.set.columns, database]);
  const rows = props.set.rows;
  const joined = useJoinLabels(api, database, entries, (i) => rows.map((r) => r[i] ?? null), rows);
  const labels = useMemo(() => (entries.some(Boolean) ? columnLabels(entries, joined) : undefined), [entries, joined]);
  return <SqlResultGrid {...props} labels={labels} />;
}

export const SqlResultGrid = memo(function SqlResultGrid({ set, scroller, onOpenJson, jsonBuilder, labels }: Props) {
  const styles = useStyles();
  const dragStyles = useColumnDragStyles();
  const nullClass = useNullClass();
  const headRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  // Widths dragged by hand, kept while this result shows.
  const { widths: given, start, reset } = useColumnWidths(set);
  const defaultOrder = useMemo(() => set.columns.map((_, i) => i), [set.columns]);
  const { order, drag, start: startReorder } = useColumnReorder(set, defaultOrder, headRef);
  const [filterState, setFilterState] = useState<{ key: SqlResultSet; filters: Record<number, GridColumnFilter>; sort: GridSort | null }>({
    key: set,
    filters: EMPTY_FILTERS,
    sort: null,
  });
  const activeFilters = filterState.key === set ? filterState.filters : EMPTY_FILTERS;
  const activeSort = filterState.key === set ? filterState.sort : null;

  const updateFilter = (colIdx: number, next: GridColumnFilter | undefined) => {
    setFilterState((s) => {
      const base = s.key === set ? s : { key: set, filters: EMPTY_FILTERS, sort: null };
      const filters = { ...base.filters };
      if (!next || (!next.included && !next.condition)) {
        delete filters[colIdx];
      } else {
        filters[colIdx] = next;
      }
      return { key: set, filters, sort: base.sort };
    });
  };

  const updateSort = (colIdx: number, dir: 'asc' | 'desc' | null) => {
    setFilterState((s) => {
      const base = s.key === set ? s : { key: set, filters: EMPTY_FILTERS, sort: null };
      return { key: set, filters: base.filters, sort: dir ? { column: colIdx, desc: dir === 'desc' } : null };
    });
  };

  const numeric = useMemo(() => set.columns.map((c) => isNumeric(c.type)), [set.columns]);
  // What the values ask of each column's width is worked out once for the result; a sort only changes the header's side of it.
  const heads = useMemo<ColumnHead[]>(() => {
    const cutColumns = new Set(set.cut?.map(([, column]) => column));
    return set.columns.map((c, j) => ({ name: c.name || `(column ${j + 1})`, payload: !!c.heavy || cutColumns.has(j) }));
  }, [set.columns, set.cut]);
  const valueFits = useResultColumnFits(heads, set.rows);
  const fitted = useMemo(() => fitColumns(heads.map((head, j) => ({ ...head, sorted: activeSort?.column === j })), valueFits), [heads, valueFits, activeSort?.column]);
  const widths = useMemo(
    () => fitted.map(({ width, payload }, j) => {
      // A labeled column (value mappings) is widened by its longest label among the first rows.
      const l = labels?.[j];
      const extra = l && given[j] === undefined ? labelsExtraWidth(new Set(set.rows.slice(0, 200).map((r) => l.label(r[j] ?? null)?.text ?? ''))) : 0;
      const actual = given[j] ?? width + extra;
      return payload ? Math.min(actual, MAX_PAYLOAD_COLUMN_WIDTH) : actual;
    }),
    [fitted, given, labels, set.rows],
  );
  const numWidth = Math.max(40, String(set.rows.length).length * 7 + 18);
  const total = numWidth + widths.reduce((a, b) => a + b, 0);
  // Every width is a variable of the grid, so that a drag can change one without the rows drawing again.
  const sizes = useMemo(() => {
    const vars: Record<string, string> = { '--gw': `${total}px` };
    widths.forEach((w, j) => {
      vars[`--cw${j}`] = `${w}px`;
    });
    return vars as CSSProperties;
  }, [widths, total]);

  // Columns: all of them, or only those the scroller shows (and a margin) when there are many.
  const windowed = order.length >= COLUMN_WINDOW_MIN;
  const span = useScrollSpan(windowed ? scroller : null, 'x', SCROLL_STEP);
  const offsets = useMemo(() => columnOffsets(order.map((j) => widths[j]), numWidth), [order, widths, numWidth]);
  const shown = !windowed
    ? { start: 0, end: order.length }
    : span.width > 0
      ? columnRange(offsets, span.left, span.width + SCROLL_STEP, COLUMN_MARGIN)
      : { start: 0, end: Math.min(order.length, FIRST_COLUMNS) };
  const { start: firstShown, end: endShown } = shown;
  const visible = useMemo(() => order.slice(firstShown, endShown), [order, firstShown, endShown]);
  const pad = offsets[firstShown] - numWidth;

  const { indices: filteredIndices, sorting } = useResultRowOrder(set.rows, activeFilters, activeSort, numeric);
  const hasFilterOrSort = Object.keys(activeFilters).length > 0 || activeSort !== null;
  const columnCount = set.columns.length;
  const cut = useMemo(() => (set.cut?.length ? new Set(set.cut.map(([r, c]) => r * columnCount + c)) : null), [set.cut, columnCount]);
  const isJson = useMemo<IsJson | null>(() => {
    if (!onOpenJson) return null;
    let known = jsonCells.get(set.rows);
    if (!known) {
      known = new Map();
      jsonCells.set(set.rows, known);
    }
    const cache = known;
    return (row, column, value) => {
      if (!looksLikeJsonDocument(value)) return false;
      const id = row * columnCount + column;
      let yes = cache.get(id);
      if (yes === undefined) {
        yes = isJsonValue(value);
        cache.set(id, yes);
      }
      return yes;
    };
  }, [onOpenJson, set.rows, columnCount]);
  // The first row of a column that holds a JSON document, asked when its filter opens and kept.
  const jsonRowOf = useCallback(
    (column: number): number => {
      let known = jsonRows.get(set.rows);
      if (!known) {
        known = new Map();
        jsonRows.set(set.rows, known);
      }
      let row = known.get(column);
      if (row === undefined) {
        row = set.rows.findIndex((r, i) => !cut?.has(i * columnCount + column) && looksLikeJsonDocument(r[column] ?? null) && isJsonValue(r[column] ?? null));
        known.set(column, row);
      }
      return row;
    },
    [set.rows, cut, columnCount],
  );
  // A right-click on a cell copies its whole value (NULL as nothing), with Copy as.
  const copySource = useCopySource((at) => {
    const [row, column] = at.split(':').map(Number);
    const v = set.rows[row]?.[column];
    if (v === undefined) return null;
    const name = set.columns[column]?.name || `column ${column + 1}`;
    return { what: `Cell · ${name}`, values: [v === null ? '' : String(v)], column: name };
  });
  const rowProps = useMemo<RowProps>(
    () => ({ rows: set.rows, rowIndices: filteredIndices, cut, columnCount, numWidth, numeric, visible, pad, isJson, onOpenJson, nullClass, styles, labels, copySource }),
    [set.rows, filteredIndices, cut, columnCount, numWidth, numeric, visible, pad, isJson, onOpenJson, nullClass, styles, labels, copySource],
  );
  return (
    <div className={styles.grid} ref={gridRef} style={sizes} aria-label="Result rows">
      {hasFilterOrSort && (
        <div className={styles.filterBar}>
          <span role="status">
            {filteredIndices.length} / {set.rows.length} rows
            {sorting ? ' · Sorting…' : activeSort ? ` · sorted by ${set.columns[activeSort.column]?.name || `column ${activeSort.column + 1}`} ${activeSort.desc ? '↓' : '↑'}` : ''}
          </span>
          <Button appearance="subtle" size="small" icon={<Dismiss12Regular />} onClick={() => setFilterState({ key: set, filters: EMPTY_FILTERS, sort: null })}>
            Clear filters
          </Button>
        </div>
      )}
      <div className={styles.head} ref={headRef}>
        <div className={mergeClasses(styles.th, styles.num)} style={{ width: numWidth, cursor: 'default' }} />
        {pad > 0 && <div className={styles.pad} style={{ width: pad }} aria-hidden="true" />}
        {visible.map((colIdx, shownIdx) => {
          const displayIdx = firstShown + shownIdx;
          const c: SqlResultColumn = set.columns[colIdx];
          const colName = c.name || `(column ${colIdx + 1})`;
          const colFilter = activeFilters[colIdx];
          const isSorted = activeSort?.column === colIdx;
          const sortDir: 'asc' | 'desc' | null = isSorted ? (activeSort.desc ? 'desc' : 'asc') : null;
          const isFiltered = !!(colFilter && (colFilter.included !== undefined || colFilter.condition !== undefined));
          const cond = colFilter?.condition;
          const activeRules = cond
            ? [
                {
                  id: `${cond.op}:${cond.value ?? ''}`,
                  text: cond.op === 'isNull' ? 'is NULL' : cond.op === 'isNotNull' ? 'is not NULL' : `${cond.op} ${cond.value ?? ''}`.trim(),
                  onRemove: () => updateFilter(colIdx, { ...colFilter, condition: undefined }),
                },
              ]
            : [];
          return (
            <div
              key={colIdx}
              data-col-header={displayIdx}
              className={mergeClasses(styles.th, drag?.from === displayIdx && dragStyles.dragging)}
              style={{ width: `var(--cw${colIdx})` }}
              title={c.type ? `${c.name} · ${c.type} (drag to reorder)` : `${c.name} (drag to reorder)`}
              onPointerDown={(e) => startReorder(displayIdx, e)}
            >
              <span className={styles.thLabel} data-copy-value={colName} data-copy-what="Column name">
                {colName}
              </span>
              {labels?.[colIdx] && (
                <span title={`Labels of ${labels[colIdx]!.entry.target.schema}.${labels[colIdx]!.entry.target.table}.${labels[colIdx]!.entry.target.column}`}>
                  <LabelTag mark={labels[colIdx]!.entry.map.kind === 'join' ? 'join' : 'mapped'} column={colName} onOpen={NO_OPEN} styles={styles} />
                </span>
              )}
              {isSorted && <span className={styles.thSort}>{activeSort.desc ? <ArrowDown12Regular /> : <ArrowUp12Regular />}</span>}
              <ColumnFilterPopover
                column={colName}
                numeric={numeric[colIdx]}
                getValues={() => set.rows.map((r) => r[colIdx] ?? null)}
                sortDir={sortDir}
                onSort={(dir) => updateSort(colIdx, dir)}
                filtered={isFiltered}
                getSelectedKeys={() => colFilter?.included}
                activeRules={activeRules}
                onApplyRule={(rule) => updateFilter(colIdx, { ...colFilter, condition: rule })}
                onApplyValues={(allItems, checkedKeys) => {
                  const nextKeys = checkedKeys.size >= allItems.length ? undefined : new Set(checkedKeys);
                  updateFilter(colIdx, nextKeys || colFilter?.condition ? { ...colFilter, included: nextKeys } : undefined);
                }}
                onClearFilter={() => updateFilter(colIdx, undefined)}
                onBuildJson={onOpenJson && jsonBuilder ? () => onOpenJson(jsonRowOf(colIdx), colIdx, true) : undefined}
                canBuildJson={() => jsonRowOf(colIdx) >= 0}
              />
              {drag && drag.to !== drag.from && drag.gap === displayIdx && <ColumnDropMarker side="left" />}
              {drag && drag.to !== drag.from && drag.gap === order.length && displayIdx === order.length - 1 && <ColumnDropMarker side="right" />}
              <ColumnResizer
                label={c.name || `column ${colIdx + 1}`}
                onStart={(e) =>
                  start(String(colIdx), widths[colIdx], e, fitted[colIdx].payload ? MAX_PAYLOAD_COLUMN_WIDTH : undefined, (w) => {
                    const grid = gridRef.current;
                    if (!grid) return;
                    grid.style.setProperty(`--cw${colIdx}`, `${w}px`);
                    grid.style.setProperty('--gw', `${total - widths[colIdx] + w}px`);
                  })
                }
                onReset={() => reset(String(colIdx))}
              />
            </div>
          );
        })}
      </div>
      {filteredIndices.length === 0 ? (
        <div className={styles.empty}>No rows match the active filters.</div>
      ) : (
        <List
          scrollElement={scroller}
          rowCount={filteredIndices.length}
          rowHeight={ROW_HEIGHT}
          overscanCount={12}
          rowComponent={GridRow}
          rowProps={rowProps}
          style={LIST_STYLE}
        />
      )}
    </div>
  );
});
