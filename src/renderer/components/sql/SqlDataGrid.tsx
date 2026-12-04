// The table of a table's Data tab (SqlDataTab.tsx): a sticky header, row numbers that check their row, 28 px rows,
// numbers to the right. Only what the scroller shows is drawn: the rows in view and a few more on each side
// (spacer rows stand for the others), and, past 40 columns, the columns in view too (spacer cells span the rest).
// The cell being changed and its row are always drawn, wherever the scroller is, so what was typed is never lost.
// A grid draws again only when its own props change or the scroller crosses a step (`useScrollSpan`), and each row
// and header cell is memoized on its own props.
import { memo, useCallback, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type UIEvent } from 'react';
import { Spinner, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { ArrowDown12Regular, ArrowUp12Regular, Link12Regular, Tag16Regular } from '@fluentui/react-icons';
import type { SqlColumn, SqlCondition, SqlEdit, SqlEngine, SqlResultColumn, SqlRow, SqlSort, SqlValue } from '../../../shared/types';
import { opWords, opsFor } from '../../../shared/sqlPaging';
import { looksLikeJsonDocument } from '../../../shared/sqlJson';
import { ColumnResizer } from './columnResize';
import { GRID_FONT_SIZE, GRID_TYPE_FONT_SIZE, MAX_PAYLOAD_COLUMN_WIDTH } from './columnSizing';
import { ColumnDropMarker, useColumnDragStyles, type ColumnDragState } from './columnDrag';
import { ColumnFilterPopover } from './ColumnFilterPopover';
import { buildSqlConditionsFromChecklist, valueKey, type DistinctValueItem, type GridCondition, type GridFilterOp } from './resultFilter';
import { cellDisplay, cellTip } from './cellDisplay';
import { COLUMN_WINDOW_MIN, columnOffsets, columnRange, rowRange, runs, type Range, type Run } from './gridWindow';
import { cellContent, useNullClass } from './SqlParts';
import { useScrollSpan } from './useScrollSpan';
import type { ColumnLabels } from './valueMaps';
import { cellsWhat, useCopySource } from '../../copy/copyTargets';

const useStyles = makeStyles({
  scroller: { flex: 1, minHeight: 0, overflow: 'auto', position: 'relative', overflowAnchor: 'none' },
  table: { borderCollapse: 'separate', borderSpacing: 0, fontSize: `${GRID_FONT_SIZE}px`, fontFamily: tokens.fontFamilyBase, tableLayout: 'fixed', width: '100%' },
  th: {
    position: 'sticky',
    top: 0,
    zIndex: 1,
    height: '30px',
    padding: '0 6px 0 10px',
    textAlign: 'left',
    whiteSpace: 'nowrap',
    fontWeight: tokens.fontWeightSemibold,
    backgroundColor: tokens.colorNeutralBackground2,
    borderBottom: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRight: `1px solid ${tokens.colorNeutralStroke3}`,
    cursor: 'pointer',
    userSelect: 'none',
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' },
    ':hover [data-label-tag]': { opacity: 1 },
  },
  thHeadRow: { display: 'flex', alignItems: 'center', gap: '4px' },
  thInner: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  thFiller: {
    position: 'sticky',
    top: 0,
    zIndex: 1,
    padding: 0,
    width: 'auto',
    minWidth: 0,
    backgroundColor: tokens.colorNeutralBackground2,
    borderBottom: `1px solid ${tokens.colorNeutralStroke1}`,
  },
  tdFiller: {
    padding: 0,
    width: 'auto',
    minWidth: 0,
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  // What stands for the columns and rows that are not drawn.
  thGap: { position: 'sticky', top: 0, zIndex: 1, padding: 0, border: 'none' },
  tdGap: { padding: 0, border: 'none' },
  thType: { display: 'block', fontWeight: tokens.fontWeightRegular, fontSize: `${GRID_TYPE_FONT_SIZE}px`, color: tokens.colorNeutralForeground3, fontFamily: tokens.fontFamilyMonospace, overflow: 'hidden', textOverflow: 'ellipsis' },
  num: {
    position: 'sticky',
    left: 0,
    zIndex: 1,
    width: '44px',
    minWidth: '44px',
    padding: '0 8px',
    textAlign: 'right',
    color: tokens.colorNeutralForeground3,
    backgroundColor: tokens.colorNeutralBackground2,
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    fontVariantNumeric: 'tabular-nums',
    cursor: 'pointer',
    ':hover': { color: tokens.colorBrandForeground1 },
  },
  numHead: { zIndex: 2, cursor: 'default' },
  // A row's number turns into its check box under the pointer, and for every row once one is checked.
  numCheckable: {
    '& > [data-box]': { display: 'none', margin: 0, cursor: 'pointer' },
    ':hover > [data-box]': { display: 'inline-block' },
    ':hover > [data-num]': { display: 'none' },
  },
  numChecking: { '& > [data-box]': { display: 'inline-block' }, '& > [data-num]': { display: 'none' } },
  rowChecked: { backgroundColor: tokens.colorBrandBackground2 },
  pending: { backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteMarigoldBackground2} 70%, transparent)`, fontWeight: tokens.fontWeightSemibold },
  deleted: { textDecorationLine: 'line-through', color: tokens.colorNeutralForeground4, backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteRedBackground2} 50%, transparent)` },
  added: { backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteGreenBackground2} 60%, transparent)` },
  editing: { padding: 0, ...shorthands.outline('2px', 'solid', tokens.colorBrandStroke1), outlineOffset: '-2px' },
  editInput: {
    width: '100%',
    height: '26px',
    boxSizing: 'border-box',
    padding: '0 9px',
    border: 'none',
    outlineStyle: 'none',
    fontFamily: 'inherit',
    fontSize: 'inherit',
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
  },
  drop: { ...shorthands.outline('2px', 'dashed', tokens.colorBrandStroke1), outlineOffset: '-6px', backgroundColor: tokens.colorBrandBackground2 },
  td: {
    height: '28px',
    padding: '0 10px',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRight: `1px solid ${tokens.colorNeutralStroke3}`,
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  right: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  cut: { color: tokens.colorNeutralForeground3 },
  openRow: { backgroundColor: tokens.colorSubtleBackgroundSelected },
  // A value's label (value mappings): beside the value, never in its place.
  lbl: { marginLeft: '6px', color: tokens.colorNeutralForeground3 },
  lblJoin: { color: tokens.colorBrandForeground1 },
  lblUnknown: { color: tokens.colorPaletteMarigoldForeground1, fontWeight: tokens.fontWeightSemibold },
  lblOnly: { marginLeft: 0 },
  tag: {
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '20px',
    height: '20px',
    padding: 0,
    border: '1px solid transparent',
    borderRadius: tokens.borderRadiusSmall,
    backgroundColor: 'transparent',
    color: tokens.colorBrandForeground1,
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}` },
  },
  tagAvailable: { opacity: 0, ':focus-visible': { opacity: 1 } },
  tagSuggested: { color: tokens.colorNeutralForeground4, ...shorthands.borderStyle('dashed'), ...shorthands.borderColor(tokens.colorNeutralStroke1) },
  empty: { padding: '40px 18px', textAlign: 'center', color: tokens.colorNeutralForeground3 },
});

type Styles = ReturnType<typeof useStyles>;

/** The width of the row-number column. */
const NUM_COLUMN = 61;
/** A row's height and the header's, until the first of each is measured. */
const ROW_GUESS = 29;
const HEAD_GUESS = 31;
/** Rows drawn beyond those in view, on each side. */
const OVERSCAN_ROWS = 6;
/** Pixels of columns drawn beyond those in view, on each side. */
const COLUMN_MARGIN = 400;
/** What the scroller's position is rounded to: the grid draws again only when it crosses one. */
const SCROLL_STEP = 100;
/** The window's size until the scroller is measured. */
const FIRST_ROWS = 40;
const FIRST_COLUMNS = 24;
/** Rows added in the ticket that the grid shows. */
export const INSERT_ROWS_SHOWN = 200;

const keyIds = new WeakMap<SqlRow, string>();
export const keyId = (k: (string | null)[]): string => JSON.stringify(k);
/** A row's key as text, worked out once ('' for a row with no key). */
export function rowId(r: SqlRow): string {
  let id = keyIds.get(r);
  if (id === undefined) {
    id = r.key ? keyId(r.key) : '';
    keyIds.set(r, id);
  }
  return id;
}

export interface Editing {
  row: number;
  column: string;
  value: string;
  isNull: boolean;
  nullable: boolean;
}

/** The ticket's changes, by row key. */
export interface PendingEdits {
  updates: Map<string, Map<string, string | null>>;
  deletes: Set<string>;
  inserts: Extract<SqlEdit, { kind: 'insert' }>[];
}

export interface RowActions {
  toggle: (i: number) => void;
  open: (i: number) => void;
  cellClick: (i: number, name: string, v: SqlValue, alt: boolean, cut: boolean) => void;
  cellDoubleClick: (i: number, name: string) => void;
  /** The cell's text as typed (or NULL): the cell keeps it, the tab reads it on commit. */
  editChange: (value: string, isNull: boolean) => void;
  editKeys: (ev: KeyboardEvent<HTMLInputElement>) => void;
  editCommit: () => void;
}

/** What a header does, through stable functions: a header draws again only when its own props change. */
export interface HeaderActions {
  sortBy: (column: string) => void;
  setSort: (sort: SqlSort | undefined) => void;
  removeCondition: (condition: SqlCondition) => void;
  addCondition: (condition: SqlCondition) => void;
  replaceChecklist: (column: string, conditions: SqlCondition[]) => void;
  clearColumn: (column: string) => void;
  buildJson: (column: SqlResultColumn) => void;
  /** A column's values in the rows read: asked only when its filter opens. */
  valuesOf: (pageIndex: number) => readonly SqlValue[];
  /** Whether the click that ended a drag or a resize is to be ignored (and forgotten). */
  consumeClick: () => boolean;
  startReorder: (displayIdx: number, e: ReactPointerEvent<HTMLElement>) => void;
  startResize: (key: string, width: number, e: ReactPointerEvent<HTMLElement>, limit?: number, preview?: (width: number) => void) => void;
  resetWidth: (key: string) => void;
  /** Opens the column's labels (value mappings). */
  openLabels?: (column: string) => void;
}

/** What a header says of its column's value mapping: it has one (and of which kind), or one is proposed. */
export type LabelMark = 'mapped' | 'join' | 'suggestedEnum' | 'suggestedJoin' | 'available';

export interface GridColumn {
  col: SqlResultColumn;
  /** Its place in the rows' cells. */
  index: number;
}

export const isChecklistOp = (op: SqlCondition['op']): boolean => op === 'is' || op === 'isNot' || op === 'isNull' || op === 'isNotNull' || op === 'in';

/** The keys a column's checklist filter keeps, among its values, or undefined when it has none. */
function selectedKeysForColumn(values: readonly SqlValue[], colConditions: readonly SqlCondition[]): Set<string> | undefined {
  const setConds = colConditions.filter((c) => isChecklistOp(c.op));
  if (setConds.length === 0) return undefined;
  const keys = new Set<string>();
  for (const v of values) {
    const ok = setConds.every((c) => {
      if (c.op === 'isNull') return v === null;
      if (c.op === 'isNotNull') return v !== null;
      if (c.op === 'is') return v !== null && String(v) === c.value;
      if (c.op === 'isNot') return v === null || String(v) !== c.value;
      if (c.op === 'in') {
        const list = c.values ?? [];
        return v === null ? list.includes(null) : list.includes(String(v));
      }
      return true;
    });
    if (ok) keys.add(valueKey(v));
  }
  return keys;
}

const NO_CONDITIONS: readonly SqlCondition[] = [];

interface HeaderCellProps {
  displayIdx: number;
  /** Its place among the columns, when only some are drawn (for the aria-colindex). */
  aria: number | undefined;
  column: SqlResultColumn;
  pageIndex: number;
  numeric: boolean;
  meta: SqlColumn | undefined;
  engine: SqlEngine;
  sortDir: 'asc' | 'desc' | null;
  conditions: readonly SqlCondition[];
  dragging: boolean;
  dropLeft: boolean;
  dropRight: boolean;
  /** A payload column: its width stops at the payload limit. */
  payload: boolean;
  /** Its value mapping, or the one proposed. */
  mark: LabelMark | null;
  actions: HeaderActions;
  onResizeStart: (displayIdx: number, name: string, limit: number | undefined, e: ReactPointerEvent<HTMLElement>) => void;
  styles: Styles;
}

/** A column's header: its name and type, the sort, the filter, and the handle that resizes it. */
const HeaderCell = memo(function HeaderCell({ displayIdx, aria, column: c, pageIndex: j, numeric, meta, engine, sortDir, conditions, dragging, dropLeft, dropRight, payload, mark, actions, onResizeStart, styles }: HeaderCellProps) {
  const dragStyles = useColumnDragStyles();
  const ops = useMemo(() => (meta ? (opsFor(meta).filter((o): o is GridFilterOp => o !== 'in') as readonly GridFilterOp[]) : undefined), [meta]);
  const activeRules = useMemo(
    () =>
      conditions.map((cond, ci) => ({
        id: `${ci}:${cond.op}:${cond.value ?? cond.values?.join(',') ?? ''}`,
        text:
          cond.op === 'in'
            ? `${opWords('in', meta?.dataType)} (${(cond.values ?? []).map((v) => (v === null ? 'NULL' : v)).join(', ')})`
            : `${opWords(cond.op, meta?.dataType)}${cond.value !== undefined && cond.op !== 'isNull' && cond.op !== 'isNotNull' ? ` ${cond.value}` : ''}`,
        onRemove: () => actions.removeCondition(cond),
      })),
    [conditions, meta, actions],
  );
  return (
    <th
      data-col-header={displayIdx}
      tabIndex={0}
      className={mergeClasses(styles.th, dragging && dragStyles.dragging)}
      aria-colindex={aria}
      onPointerDown={(e) => actions.startReorder(displayIdx, e)}
      onClick={() => {
        if (actions.consumeClick()) return;
        actions.sortBy(c.name);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          actions.sortBy(c.name);
        }
      }}
      aria-sort={sortDir === 'desc' ? 'descending' : sortDir === 'asc' ? 'ascending' : 'none'}
    >
      <div className={styles.thHeadRow}>
        <div className={styles.thInner}>
          {c.name} {sortDir ? sortDir === 'desc' ? <ArrowDown12Regular /> : <ArrowUp12Regular /> : null}
          <span className={styles.thType}>{c.type}</span>
        </div>
        {mark && actions.openLabels && <LabelTag mark={mark} column={c.name} onOpen={actions.openLabels} styles={styles} />}
        <ColumnFilterPopover
          column={c.name}
          numeric={numeric}
          getValues={() => actions.valuesOf(j)}
          sortDir={sortDir}
          onSort={(dir) => actions.setSort(dir === null ? undefined : { column: c.name, ...(dir === 'desc' ? { desc: true } : {}) })}
          filtered={conditions.length > 0}
          getSelectedKeys={(values) => selectedKeysForColumn(values, conditions)}
          activeRules={activeRules}
          ops={ops}
          opLabel={(op) => opWords(op, meta?.dataType)}
          onApplyRule={(rule: GridCondition) => actions.addCondition({ column: c.name, ...rule })}
          onApplyValues={(allItems: readonly Pick<DistinctValueItem, 'key' | 'value'>[], checkedKeys) => actions.replaceChecklist(c.name, buildSqlConditionsFromChecklist(c.name, allItems, checkedKeys))}
          onClearFilter={() => actions.clearColumn(c.name)}
          onBuildJson={engine === 'sqlserver' ? () => actions.buildJson(c) : undefined}
          canBuildJson={(values) => meta?.dataType === 'json' || values.some(looksLikeJsonDocument)}
        />
      </div>
      {dropLeft && <ColumnDropMarker side="left" />}
      {dropRight && <ColumnDropMarker side="right" />}
      <ColumnResizer
        label={c.name}
        onStart={(e) => onResizeStart(displayIdx, c.name, payload ? MAX_PAYLOAD_COLUMN_WIDTH : undefined, e)}
        onReset={() => actions.resetWidth(c.name)}
      />
    </th>
  );
});

const MARK_TIPS: Record<LabelMark, string> = {
  mapped: 'Labels of this column: open them',
  join: 'Labels read from another table: open them',
  suggestedEnum: 'Looks like a code: give it labels',
  suggestedJoin: 'A key to another table: show its labels',
  available: 'Give this column labels',
};

/** The header's tag of a value mapping: a click opens the labels (never sorts). */
export function LabelTag({ mark, column, onOpen, styles }: { mark: LabelMark; column: string; onOpen: (column: string) => void; styles: { tag: string; tagSuggested: string; tagAvailable: string } }) {
  const suggested = mark === 'suggestedEnum' || mark === 'suggestedJoin' || mark === 'available';
  return (
    <button
      type="button"
      data-label-tag=""
      className={mergeClasses(styles.tag, suggested && styles.tagSuggested, mark === 'available' && styles.tagAvailable)}
      title={MARK_TIPS[mark]}
      aria-label={`${MARK_TIPS[mark]} (${column})`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(column);
      }}
    >
      {mark === 'join' || mark === 'suggestedJoin' ? <Link12Regular /> : <Tag16Regular style={{ width: 12, height: 12 }} />}
    </button>
  );
}

/** A cell's value and its label: `3 · Shipped` (the label alone where asked, the value on hover). */
export function LabeledValue({ value, labels, nullClass, styles }: { value: SqlValue; labels: ColumnLabels; nullClass: string; styles: { lbl: string; lblJoin: string; lblUnknown: string; lblOnly: string } }) {
  const l = labels.label(value);
  if (!l) return <>{cellContent(value, nullClass)}</>;
  const cls = mergeClasses(styles.lbl, labels.entry.map.kind === 'join' && styles.lblJoin, l.unknown && styles.lblUnknown);
  if (labels.only && !l.unknown) return <span className={mergeClasses(cls, styles.lblOnly)} title={String(value)}>{l.text}</span>;
  return (
    <>
      {cellContent(value, nullClass)}
      <span className={cls}>{l.text}</span>
    </>
  );
}

/** The cell being changed: it keeps what is typed, so a keystroke draws this input alone, not the table. */
function EditCell({ name, editing, actions, className, options }: { name: string; editing: Editing; actions: RowActions; className: string; options?: Record<string, string> }) {
  const [text, setText] = useState(editing.value);
  const [isNull, setIsNull] = useState(editing.isNull);
  // A mapped column (12A): its labels to pick from, the number still typed as it is.
  const listId = options ? `labels-${name.replace(/[^A-Za-z0-9_-]/g, '_')}` : undefined;
  const typed = text.trim();
  const said = options && !isNull && typed ? (options[typed] !== undefined ? ` · ${options[typed]}` : ' · this value has no label') : '';
  return (
    <>
    {options && (
      <datalist id={listId}>
        {Object.entries(options).map(([v, l]) => (
          <option key={v} value={v} label={l} />
        ))}
      </datalist>
    )}
    <input
      list={listId}
      autoFocus
      className={className}
      value={isNull ? '' : text}
      placeholder={isNull ? 'NULL' : ''}
      aria-label={`New value of ${name}`}
      title={`Enter: into the ticket · Esc: as it was${editing.nullable ? ' · Ctrl Delete: NULL' : ''}${said}`}
      onChange={(e) => {
        setText(e.target.value);
        setIsNull(false);
        actions.editChange(e.target.value, false);
      }}
      onKeyDown={(ev) => {
        if (ev.key === 'Delete' && ev.ctrlKey && editing.nullable) {
          setText('');
          setIsNull(true);
          actions.editChange('', true);
          ev.preventDefault();
          return;
        }
        actions.editKeys(ev);
      }}
      onBlur={actions.editCommit}
    />
    </>
  );
}

/** What a row draws for the columns: a cell for each of those in a drawn stretch, one spanning cell for a stretch left out. */
function cellsOf(colRuns: readonly Run[], cell: (k: number) => ReactNode, gap: (run: Run) => ReactNode): ReactNode[] {
  const out: ReactNode[] = [];
  for (const run of colRuns) {
    if (run.skip) out.push(gap(run));
    else for (let k = run.from; k < run.to; k++) out.push(cell(k));
  }
  return out;
}

interface DataRowProps {
  row: SqlRow;
  index: number;
  columns: readonly GridColumn[];
  /** The columns drawn. */
  colRuns: readonly Run[];
  /** Only some of the columns are drawn: each cell says its place (aria-colindex). */
  windowed: boolean;
  numeric: boolean[];
  editable: boolean;
  /** A row is checked: every row's number shows its check box. */
  checking: boolean;
  isChecked: boolean;
  isOpen: boolean;
  gone: boolean;
  /** The ticket's changes to this row. */
  changes: Map<string, string | null> | undefined;
  /** The cell being changed, when it is in this row. */
  editing: Editing | null;
  actions: RowActions;
  styles: Styles;
  nullClass: string;
  /** The columns' labels (value mappings), by their place in the cells. */
  labels: readonly (ColumnLabels | null)[] | undefined;
  /** Measures the row's height (given to the first row drawn only). */
  rowRef?: (el: HTMLTableRowElement | null) => void;
  /** The cells' copy source (copy/copyTargets.ts). */
  copySource: string;
}

/** A row read: drawn again only when its own props change (a keystroke in a cell draws its row alone). */
const DataRow = memo(function DataRow({ row: r, index: i, columns, colRuns, windowed, numeric, editable, checking, isChecked, isOpen, gone, changes, editing, actions, styles, nullClass, labels, rowRef, copySource }: DataRowProps) {
  return (
    <tr ref={rowRef} aria-rowindex={i + 2} className={mergeClasses(isOpen && styles.openRow, isChecked && styles.rowChecked, gone && styles.deleted)}>
      <td
        className={mergeClasses(styles.num, editable && styles.numCheckable, editable && checking && styles.numChecking)}
        onClick={() => (editable ? actions.toggle(i) : actions.open(i))}
        onDoubleClick={() => editable && actions.open(i)}
        title={editable ? 'Click: check the row · Double-click: open it' : 'Open the row'}
      >
        <span data-num="">{i + 1}</span>
        {editable && <input data-box="" type="checkbox" tabIndex={-1} readOnly checked={isChecked} aria-label={`Check row ${i + 1}`} />}
      </td>
      {cellsOf(
        colRuns,
        (k) => {
          const { col, index: j } = columns[k];
          const v = r.cells[j];
          const name = col.name;
          const cut = r.cut?.includes(j) ?? false;
          if (editing && editing.column === name) {
            return (
              <td key={name} aria-colindex={windowed ? k + 2 : undefined} className={mergeClasses(styles.td, styles.editing)}>
                <EditCell name={name} editing={editing} actions={actions} className={styles.editInput} options={labels?.[j]?.entry.map.values} />
              </td>
            );
          }
          const changed = changes?.has(name) ? changes.get(name)! : undefined;
          const isChanged = changes?.has(name) ?? false;
          return (
            <td
              key={name}
              aria-colindex={windowed ? k + 2 : undefined}
              className={mergeClasses(styles.td, numeric[j] && styles.right, isChanged && styles.pending)}
              data-copy-source={copySource}
              data-copy-at={`${i}:${j}`}
              onClick={(e) => actions.cellClick(i, name, v, e.altKey, cut)}
              onDoubleClick={() => actions.cellDoubleClick(i, name)}
              title={
                isChanged
                  ? `Was ${v === null ? 'NULL' : cellDisplay(String(v))} · in the ticket`
                  : cut
                    ? 'Cut to 200 characters: click to read it whole'
                    : typeof v === 'string'
                      ? cellTip(v)
                      : undefined
              }
            >
              {labels?.[j] ? (
                <LabeledValue value={isChanged ? (changed ?? null) : v} labels={labels[j]!} nullClass={nullClass} styles={styles} />
              ) : (
                cellContent(isChanged ? (changed ?? null) : v, nullClass)
              )}
              {cut && !isChanged && <span className={styles.cut}>…</span>}
            </td>
          );
        },
        (run) => <td key={`\u0000gap${run.from}`} colSpan={run.to - run.from} className={styles.tdGap} aria-hidden="true" />,
      )}
      <td className={styles.tdFiller} aria-hidden="true" />
    </tr>
  );
});

interface InsertRowProps {
  edit: Extract<SqlEdit, { kind: 'insert' }>;
  columns: readonly GridColumn[];
  colRuns: readonly Run[];
  windowed: boolean;
  numeric: boolean[];
  styles: Styles;
  nullClass: string;
  rowRef?: (el: HTMLTableRowElement | null) => void;
}

/** A row added in the ticket: the values it was given, the others `default`. */
const InsertRow = memo(function InsertRow({ edit, columns, colRuns, windowed, numeric, styles, nullClass, rowRef }: InsertRowProps) {
  const given = useMemo(() => new Map(edit.values.map((v) => [v.column, v.value])), [edit]);
  return (
    <tr ref={rowRef} className={styles.added}>
      <td className={styles.num} title="Added in the ticket">
        +
      </td>
      {cellsOf(
        colRuns,
        (k) => {
          const { col: c, index: j } = columns[k];
          return (
            <td key={c.name} aria-colindex={windowed ? k + 2 : undefined} className={mergeClasses(styles.td, numeric[j] && styles.right)}>
              {given.has(c.name) ? cellContent(given.get(c.name) ?? null, nullClass) : <span className={styles.cut}>default</span>}
            </td>
          );
        },
        (run) => <td key={`\u0000gap${run.from}`} colSpan={run.to - run.from} className={styles.tdGap} aria-hidden="true" />,
      )}
      <td className={styles.tdFiller} aria-hidden="true" />
    </tr>
  );
});

const indexRange = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);

export interface DataGridProps {
  tableName: string;
  engine: SqlEngine;
  /** The table's columns by name (the ones its header filters ask what they are). */
  columnMeta: ReadonlyMap<string, SqlColumn>;
  /** The rows read; null before the first page. */
  rows: readonly SqlRow[] | null;
  /** The columns shown, in their order, and how each lines up and how wide it is (the width with the dragged one applied). */
  columns: readonly GridColumn[];
  numeric: boolean[];
  widths: readonly number[];
  payloads: readonly boolean[];
  editable: boolean;
  checked: ReadonlySet<number>;
  onCheckAll: (all: boolean) => void;
  openIndex: number | null;
  pending: PendingEdits;
  editing: Editing | null;
  actions: RowActions;
  sort: SqlSort | undefined;
  conditions: readonly SqlCondition[];
  headerActions: HeaderActions;
  drag: ColumnDragState | null;
  headRowRef: RefObject<HTMLTableRowElement | null>;
  onNearEnd: () => void;
  onFile: (file: File) => void;
  /** What shows under the rows: that none matched, that the rows kept are the limit, that more are being read. */
  emptyText?: string;
  cappedText?: string;
  readingLabel?: string;
  /** The columns' labels (value mappings) and their header marks, by their place in the cells. */
  labels?: readonly (ColumnLabels | null)[];
  marks?: readonly (LabelMark | null)[];
}

export const DataGrid = memo(function DataGrid({
  tableName,
  engine,
  columnMeta,
  rows,
  columns,
  numeric,
  widths,
  payloads,
  editable,
  checked,
  onCheckAll,
  openIndex,
  pending,
  editing,
  actions,
  sort,
  conditions,
  headerActions,
  drag,
  headRowRef,
  onNearEnd,
  onFile,
  emptyText,
  cappedText,
  readingLabel,
  labels,
  marks,
}: DataGridProps) {
  const styles = useStyles();
  const nullClass = useNullClass();
  // A right-click on a cell copies it, or the same column of every checked row (Copy as, 7A);
  // a heavy value cut to 200 characters says so, its whole text is read by a click.
  const copySource = useCopySource((at) => {
    const [i, j] = at.split(':').map(Number);
    const name = rows?.[i] ? (columns.find((c) => c.index === j)?.col.name ?? `column ${j + 1}`) : null;
    if (!rows || name === null) return null;
    const many = checked.has(i) && checked.size > 1 ? [...checked].sort((a, b) => a - b).filter((k) => rows[k]) : [i];
    const text = (k: number): string => {
      const v = rows[k].cells[j];
      return v === null || v === undefined ? '' : String(v);
    };
    const cut = many.some((k) => rows[k].cut?.includes(j));
    return {
      what: `${cellsWhat(many.length, name)}${cut ? ' · first 200 characters' : ''}`,
      values: many.map(text),
      column: name,
      dialect: engine,
    };
  });
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const span = useScrollSpan(scroller, 'both', SCROLL_STEP);
  const [rowHeight, setRowHeight] = useState(ROW_GUESS);
  const [headHeight, setHeadHeight] = useState(HEAD_GUESS);
  const [dropping, setDropping] = useState(false);
  const colgroup = useRef<HTMLTableColElement | null>(null);

  // Measured where the elements are attached, before anything is shown: the guesses may be a pixel off.
  const measureRow = useCallback((el: HTMLTableRowElement | null) => {
    if (!el) return;
    const h = el.getBoundingClientRect().height;
    if (h > 0) setRowHeight((prev) => (Math.abs(prev - h) < 0.05 ? prev : h));
  }, []);
  const measureHead = useCallback((el: HTMLTableSectionElement | null) => {
    if (!el) return;
    const h = el.getBoundingClientRect().height;
    if (h > 0) setHeadHeight((prev) => (Math.abs(prev - h) < 0.05 ? prev : h));
  }, []);

  const inserts = pending.inserts.length > INSERT_ROWS_SHOWN ? pending.inserts.slice(0, INSERT_ROWS_SHOWN) : pending.inserts;
  const insertCount = inserts.length;
  const rowCount = rows?.length ?? 0;
  const total = insertCount + rowCount;
  const columnCount = columns.length;

  const windowedColumns = columnCount >= COLUMN_WINDOW_MIN;
  const offsets = useMemo(() => columnOffsets(widths, NUM_COLUMN), [widths]);
  const known = span.width > 0;
  const visibleRows = rowRange(span.top - headHeight, known ? span.height + SCROLL_STEP : FIRST_ROWS * rowHeight, rowHeight, total, OVERSCAN_ROWS);
  const visibleColumns: Range = !windowedColumns
    ? { start: 0, end: columnCount }
    : known
      ? columnRange(offsets, span.left, span.width + SCROLL_STEP, COLUMN_MARGIN)
      : { start: 0, end: Math.min(columnCount, FIRST_COLUMNS) };

  // The cell being changed stays drawn where it is: its row, its column.
  const editColumn = editing ? columns.findIndex((c) => c.col.name === editing.column) : -1;
  const editRow = editing ? insertCount + editing.row : -1;
  const { start: rowStart, end: rowEnd } = visibleRows;
  const { start: colStart, end: colEnd } = visibleColumns;
  const rowRuns = useMemo(() => runs(total, { start: rowStart, end: rowEnd }, editRow >= 0 ? [editRow] : []), [total, rowStart, rowEnd, editRow]);
  const colRuns = useMemo(() => runs(columnCount, { start: colStart, end: colEnd }, editColumn >= 0 ? [editColumn] : []), [columnCount, colStart, colEnd, editColumn]);
  const headRuns = useMemo(() => runs(columnCount, { start: colStart, end: colEnd }), [columnCount, colStart, colEnd]);

  const conditionsByColumn = useMemo(() => {
    const byColumn = new Map<string, SqlCondition[]>();
    for (const c of conditions) {
      const list = byColumn.get(c.column);
      if (list) list.push(c);
      else byColumn.set(c.column, [c]);
    }
    return byColumn;
  }, [conditions]);

  const { startResize } = headerActions;
  const onResizeStart = useCallback(
    (displayIdx: number, name: string, limit: number | undefined, e: ReactPointerEvent<HTMLElement>) => {
      // The column's own <col> is changed while the handle moves: no row or header draws again until the width is kept.
      const col = colgroup.current?.children[displayIdx + 1] as HTMLElement | undefined;
      startResize(name, (e.currentTarget.parentElement as HTMLElement).offsetWidth, e, limit, (w) => {
        if (col) col.style.width = `${w}px`;
      });
    },
    [startResize],
  );

  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 200) onNearEnd();
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>): void => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    if (!dropping) setDropping(true);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setDropping(false);
    const f = e.dataTransfer.files[0];
    if (f) onFile(f);
  };

  const gapRow = (run: Run, key: string): ReactNode => (
    <tr key={key} aria-hidden="true" style={{ height: (run.to - run.from) * rowHeight }}>
      <td colSpan={columnCount + 2} className={styles.tdGap} />
    </tr>
  );
  const body: ReactNode[] = [];
  let first = true;
  let gaps = 0;
  for (const run of rowRuns) {
    if (run.skip) {
      body.push(gapRow(run, `gap${gaps++}`));
      continue;
    }
    for (let v = run.from; v < run.to; v++) {
      const rowRef = first ? measureRow : undefined;
      first = false;
      if (v < insertCount) {
        body.push(<InsertRow key={`new${v}`} edit={inserts[v]} columns={columns} colRuns={colRuns} windowed={windowedColumns} numeric={numeric} styles={styles} nullClass={nullClass} rowRef={rowRef} />);
        continue;
      }
      const i = v - insertCount;
      const r = rows![i];
      const id = rowId(r);
      body.push(
        <DataRow
          key={i}
          row={r}
          index={i}
          columns={columns}
          colRuns={colRuns}
          windowed={windowedColumns}
          numeric={numeric}
          editable={editable}
          checking={checked.size > 0}
          isChecked={checked.has(i)}
          isOpen={openIndex === i}
          gone={!!r.key && pending.deletes.has(id)}
          changes={r.key ? pending.updates.get(id) : undefined}
          editing={editing?.row === i ? editing : null}
          actions={actions}
          styles={styles}
          nullClass={nullClass}
          labels={labels}
          rowRef={rowRef}
          copySource={copySource}
        />,
      );
    }
  }

  return (
    <div
      ref={setScroller}
      className={mergeClasses(styles.scroller, dropping && styles.drop)}
      onScroll={onScroll}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={onDrop}
    >
      {rows && (
        <table className={styles.table} aria-label={`Rows of ${tableName}`} aria-rowcount={rowCount + 1} aria-colcount={windowedColumns ? columnCount + 1 : undefined}>
          <colgroup ref={colgroup}>
            <col style={{ width: NUM_COLUMN }} />
            {columns.map(({ col }, k) => (
              <col key={col.name} style={{ width: widths[k] }} />
            ))}
            <col />
          </colgroup>
          <thead ref={measureHead}>
            <tr ref={headRowRef}>
              <th className={mergeClasses(styles.th, styles.num, styles.numHead)} aria-label="Row">
                {editable && rowCount > 0 && (
                  <input type="checkbox" aria-label="Check every row read" checked={checked.size > 0 && checked.size === rowCount} onChange={(e) => onCheckAll(e.target.checked)} />
                )}
              </th>
              {headRuns.flatMap((run) =>
                run.skip
                  ? [<th key={`\u0000gap${run.from}`} colSpan={run.to - run.from} className={styles.thGap} aria-hidden="true" />]
                  : indexRange(run.from, run.to).map((k) => {
                      const { col, index: j } = columns[k];
                      return (
                        <HeaderCell
                          key={col.name}
                          displayIdx={k}
                          aria={windowedColumns ? k + 2 : undefined}
                          column={col}
                          pageIndex={j}
                          numeric={!!numeric[j]}
                          meta={columnMeta.get(col.name)}
                          engine={engine}
                          sortDir={sort?.column === col.name ? (sort.desc ? 'desc' : 'asc') : null}
                          conditions={conditionsByColumn.get(col.name) ?? NO_CONDITIONS}
                          dragging={drag?.from === k}
                          dropLeft={!!drag && drag.to !== drag.from && drag.gap === k}
                          dropRight={!!drag && drag.to !== drag.from && drag.gap === columnCount && k === columnCount - 1}
                          payload={!!payloads[k]}
                          mark={marks?.[j] ?? null}
                          actions={headerActions}
                          onResizeStart={onResizeStart}
                          styles={styles}
                        />
                      );
                    }),
              )}
              <th className={styles.thFiller} aria-hidden="true" />
            </tr>
          </thead>
          <tbody>{body}</tbody>
        </table>
      )}
      {emptyText && <div className={styles.empty}>{emptyText}</div>}
      {cappedText && <div className={styles.empty}>{cappedText}</div>}
      {readingLabel && (
        <div className={styles.empty}>
          <Spinner size="tiny" label={readingLabel} />
        </div>
      )}
    </div>
  );
});
