// A table's Data tab (decision 3A): three compact lines above a real table. The sentence
// ("Show Orders where Status is Shipped, newest first") with the gauge of the estimated plan;
// the values seen in the rows read, to click, and the Columns menu; the SQL line as it is sent,
// its rewritten parts marked, "You asked" beside. The table: 28 px rows, gridlines, a sticky
// header and row numbers, numbers to the right, NULL in italics, 50 rows at a time by key as it
// scrolls. Only the rows (and, past 40 columns, the columns) in view are drawn: SqlDataGrid.tsx. What
// the rows read ask of the columns' widths and the values seen are kept as pages come, only the new
// rows added. A click on a cell filters on it (Alt: excludes it). Where the environment lets the tab
// change rows (lot 2), a double-click changes a cell into the ticket (4A: SqlTicket.tsx), a row
// number checks its row (Delete, Export, Copy as INSERT), and a CSV or JSON file dropped on the
// table adds its rows to the ticket. Nothing is sent before the ticket is reviewed and applied.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Button,
  Checkbox,
  Dropdown,
  Input,
  Menu,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Option,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Spinner,
  Tooltip,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  Add12Regular,
  ArrowDown12Regular,
  ArrowUp12Regular,
  Braces16Regular,
  ChevronDown12Regular,
  Dismiss12Regular,
  Dismiss16Regular,
  Gauge16Regular,
  ColumnTriple20Regular,
  Delete16Regular,
  ArrowDownload16Regular,
  Copy16Regular,
  ArrowUpload16Regular,
} from '@fluentui/react-icons';
import type { SqlChangeResult, SqlCondition, SqlEdit, SqlPage, SqlPageRequest, SqlPlanGauge, SqlResultColumn, SqlRow, SqlSort, SqlTableDetails, SqlTicket, SqlValue } from '../../../shared/types';
import { AppError } from '../../../shared/errors';
import { insertScript, notEditable, opWords, opsFor, qualified, quoteIdent, sentenceOf, sortWords, TICKET_LIMIT, withCellChange, withDeletes } from '../../../shared/sqlPaging';
import { parseRecords, planImport, toCsv, type ImportPlan } from '../../../shared/sqlImport';
import { gaugeWords } from '../../../shared/sqlPlan';
import { isJsonValue } from '../../../shared/sqlExport';
import { JSON_SAMPLE_LIMIT, looksLikeJsonDocument, type JsonSample } from '../../../shared/sqlJson';
import { JsonCellDialog } from './JsonCellDialog';
import { useColumnWidths } from './columnResize';
import { addRowsToFits, addValuesToColumnFit, fitColumns, labelsExtraWidth, startFits, MAX_PAYLOAD_COLUMN_WIDTH, type ColumnHead, type ValueFit } from './columnSizing';
import { useColumnReorder } from './columnDrag';
import { reconcileColumnOrder } from './columnOrder';
import { addRowsToSeen, seenEligibility, seenLine, startSeen, type Seen } from './valuesSeen';
import { DataGrid, INSERT_ROWS_SHOWN, isChecklistOp, keyId, rowId, type Editing, type HeaderActions, type LabelMark, type RowActions } from './SqlDataGrid';
import { asAppError, useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { useSaveFile } from '../../hooks/useSaveFile';
import { useAllowed, useTabEnvironment } from '../../hooks/useTabEnvironment';
import { electronAPI } from '../../electronApi';
import { LoadError } from '../LoadError';
import { CellText, isNumeric } from './SqlParts';
import { ImportPreview, TicketBar, TicketReview, ticketCounts } from './SqlTicket';
import { isSqlCancelled, useSqlTab } from './useSql';
import { SqlValueMapPanel } from './SqlValueMapPanel';
import { columnLabels, mapsOfTable, useJoinLabels, useProposals, useValueMaps } from './valueMaps';
import { intText, isIntegerColumn, suggestionFor, type Suggestion } from '../../../shared/sqlValueMap';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, display: 'flex' },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  lines: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px 18px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  line: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', minHeight: '26px' },
  word: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase300 },
  show: { fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: '24px',
    padding: '0 4px 0 8px',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorBrandStroke2}`,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'nowrap',
  },
  chipX: { minWidth: '18px', height: '18px', padding: 0 },
  gauge: {
    marginLeft: 'auto',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '24px',
    padding: '0 10px',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'nowrap',
  },
  gaugeKey: { ...shorthands.borderColor(tokens.colorPaletteGreenBorder1), color: tokens.colorPaletteGreenForeground1 },
  gaugeRange: { ...shorthands.borderColor(tokens.colorPaletteTealBorderActive), color: tokens.colorPaletteTealForeground2 },
  gaugeFull: { ...shorthands.borderColor(tokens.colorPaletteMarigoldBorder2), color: tokens.colorPaletteMarigoldForeground1, backgroundColor: tokens.colorPaletteMarigoldBackground1 },
  gaugeShort: { color: tokens.colorNeutralForeground3 },
  value: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '22px',
    padding: '0 8px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    fontSize: tokens.fontSizeBase200,
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground2Hover },
  },
  valueCount: { color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  sqlLine: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    minWidth: 0,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '11.5px',
    color: tokens.colorNeutralForeground2,
  },
  sqlLabel: { fontFamily: tokens.fontFamilyBase, fontSize: tokens.fontSizeBase100, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground3, letterSpacing: '0.04em' },
  sqlText: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  rewritten: { backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteBerryForeground2} 14%, transparent)`, color: tokens.colorPaletteBerryForeground2, borderRadius: '2px' },
  asked: { fontFamily: tokens.fontFamilyBase, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, whiteSpace: 'nowrap' },
  pageLine: { fontFamily: tokens.fontFamilyBase, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, whiteSpace: 'nowrap' },
  colMenuRow: { display: 'flex', alignItems: 'center', gap: '2px', padding: '0 4px' },
  colMenuCheck: { flex: 1, minWidth: 0 },
  colMenuMove: { minWidth: '22px', height: '22px', padding: 0 },
  colMenuFoot: { borderTop: `1px solid ${tokens.colorNeutralStroke2}`, padding: '4px 6px 2px', display: 'flex', justifyContent: 'flex-end' },
  checkedLine: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold },
  panelEdit: {
    width: '100%',
    minHeight: '90px',
    boxSizing: 'border-box',
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '12px',
    padding: '6px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorBrandStroke1}`,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    resize: 'vertical',
  },
  fieldPending: { color: tokens.colorPaletteMarigoldForeground1 },
  foot: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    height: '32px',
    padding: '0 18px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    '& > *': { flexShrink: 0 },
  },
  footHint: { flexShrink: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
  panel: { width: '360px', flexShrink: 0, borderLeft: `1px solid ${tokens.colorNeutralStroke2}`, display: 'flex', flexDirection: 'column', minHeight: 0 },
  panelHead: { display: 'flex', alignItems: 'center', padding: '8px 10px 8px 14px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, fontWeight: tokens.fontWeightSemibold },
  fields: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 14px', display: 'flex', flexDirection: 'column', gap: '10px' },
  fieldName: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, display: 'flex', gap: '6px' },
  fieldType: { fontFamily: tokens.fontFamilyMonospace, fontSize: '10.5px' },
  fieldValue: { fontFamily: tokens.fontFamilyMonospace, fontSize: '12px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: '240px', overflowY: 'auto' },
  form: { display: 'flex', flexDirection: 'column', gap: '8px', width: '260px' },
});

interface Props {
  database: string;
  details: SqlTableDetails;
  onQuery: (text: string) => void;
}

/** What reading a page needs to know of the table: which columns are heavy, which may show in the values-seen line. */
interface Shape {
  heavy: ReadonlySet<string>;
  seen: boolean[];
}

interface Loaded {
  page: SqlPage;
  /** The columns read: the first page's, they don't change as pages come. */
  columns: SqlResultColumn[];
  rows: SqlRow[];
  pages: number;
  /** What the rows read ask of each column's width, and the values seen: kept as pages come, only the new rows added. */
  fits: ValueFit[];
  seen: Seen;
}

const cellOf = (row: SqlRow, column: number): SqlValue => row.cells[column] ?? null;
const rawCellOf = (row: SqlRow, column: number): SqlValue => row.cells[column];

function firstLoaded(page: SqlPage, shape: Shape): Loaded {
  const heads: ColumnHead[] = page.columns.map((c) => ({ name: c.name, payload: shape.heavy.has(c.name) }));
  return {
    page,
    columns: page.columns,
    rows: page.rows,
    pages: 1,
    fits: addRowsToFits(startFits(heads), page.rows, cellOf),
    seen: addRowsToSeen(startSeen(shape.seen), page.rows, rawCellOf),
  };
}

/** The rows read once a page is added (the table keeps `MAX_KEPT`): only the new rows are looked at again. */
function appendPage(l: Loaded, page: SqlPage): Loaded {
  const room = Math.max(0, MAX_KEPT - l.rows.length);
  const added = page.rows.length > room ? page.rows.slice(0, room) : page.rows;
  return {
    page,
    columns: l.columns,
    rows: added.length === 0 ? l.rows : l.rows.concat(added),
    pages: l.pages + 1,
    fits: addRowsToFits(l.fits, added, cellOf),
    seen: addRowsToSeen(l.seen, added, rawCellOf),
  };
}

/** When a receipt's count was read (called from a handler, never while rendering). */
const readAt = (): number => Date.now();
/** Files dropped on a table larger than this aren't read. */
const IMPORT_MAX_BYTES = 20 * 1024 * 1024;
/** Rows the table keeps as it scrolls: past them, a filter or a sort reads the rest. */
const MAX_KEPT = 5000;
const EMPTY_COUNTS: ReadonlyMap<string, number> = new Map();
export function SqlDataTab({ database, details, onQuery }: Props) {
  const styles = useStyles();
  const { api, server, tickets, runOp } = useSqlTab();
  const ticketKey = [database, details.schema, details.name].join('\u0000');
  const engine = server?.engine ?? 'sqlserver';
  const { report } = useErrors();
  const notify = useNotify();
  const saveFile = useSaveFile();
  const allowed = useAllowed();
  const { environment, rules } = useTabEnvironment();
  // The ticket (4A): the changes waiting on this table, kept while the sentence changes.
  const [edits, setEdits] = useState<SqlEdit[]>(() => tickets.get(ticketKey) ?? []);
  useEffect(() => {
    if (edits.length > 0) tickets.set(ticketKey, edits);
    else tickets.delete(ticketKey);
  }, [edits, tickets, ticketKey]);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<Editing | null>(null);
  // What the cell being changed holds now: kept by the cell itself (a keystroke draws that cell alone), read here on commit.
  const draft = useRef<{ value: string; isNull: boolean } | null>(null);
  const [panelEdit, setPanelEdit] = useState<{ column: string; value: string } | null>(null);
  /** A JSON cell opened whole: its row, column and text (in full), and whether it can change. */
  const [jsonCell, setJsonCell] = useState<{ index: number | null; column: string; type?: string; value: string; original: SqlValue; why: string | null; startInBuilder?: boolean; samples?: JsonSample[] } | null>(null);
  const jsonSampleRead = useRef<AbortController | null>(null);
  useEffect(() => () => jsonSampleRead.current?.abort(), []);
  const [review, setReview] = useState<SqlTicket | null>(null);
  const [importing, setImporting] = useState<{ plan: ImportPlan; file: string } | null>(null);
  const clickTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (clickTimer.current) window.clearTimeout(clickTimer.current);
    },
    [],
  );
  const cancelled = useRef(false);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const editable = details.kind === 'table' && (details.key?.length ?? 0) > 0;
  const lock = allowed.locked('change');
  // A receipt's Undo may come after the table was left: its review can't open then.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [conditions, setConditions] = useState<SqlCondition[]>([]);
  const [sort, setSort] = useState<SqlSort | undefined>(undefined);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reading, setReading] = useState(true);
  const [error, setError] = useState<AppError | null>(null);
  const [gauge, setGauge] = useState<SqlPlanGauge | null>(null);
  const [count, setCount] = useState<number | 'counting' | null>(null);
  const [showAsked, setShowAsked] = useState(false);
  const [openRow, setOpenRow] = useState<{ index: number; cells: SqlValue[] | null; columns: { name: string; type?: string }[] } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const asked = useRef(0);
  // The question whose next page is being read: two scroll events before a render ask it once.
  const fetching = useRef<number | null>(null);

  const columns = useMemo(() => details.columns.filter((c) => !hidden.has(c.name)).map((c) => c.name), [details.columns, hidden]);
  const req = useMemo<SqlPageRequest>(
    () => ({ database, schema: details.schema, table: details.name, columns, conditions, ...(sort ? { sort } : {}) }),
    [database, details.schema, details.name, columns, conditions, sort],
  );

  // What a page is counted with when it arrives: the table as it is then.
  const shape = useMemo<Shape>(() => ({ heavy: new Set(details.columns.filter((c) => c.heavy).map((c) => c.name)), seen: seenEligibility(columns, details) }), [details, columns]);
  const shapeRef = useRef(shape);
  useLayoutEffect(() => {
    shapeRef.current = shape;
  });

  // A new question (or Retry): what was read goes, the first page and the plan's gauge are asked.
  const question = useMemo(() => ({ req, attempt }), [req, attempt]);
  const [asking, setAsking] = useState(question);
  if (asking !== question) {
    setAsking(question);
    setLoaded(null);
    setError(null);
    setCount(null);
    setOpenRow(null);
    setReading(true);
    setGauge(null);
    setChecked(new Set());
    setEditing(null);
    setPanelEdit(null);
  }
  useEffect(() => {
    const n = ++asked.current;
    const { req } = question;
    runOp({ verb: 'Reading', label: details.name }, (opApi) => opApi.sqlPage(req)).then(
      (page) => {
        if (n !== asked.current) return;
        setLoaded(firstLoaded(page, shapeRef.current));
        setReading(false);
      },
      (err: unknown) => {
        if (n !== asked.current) return;
        setError(isSqlCancelled(err) ? asAppError(err, 'sqlPage') : report(err, { source: 'sql', message: `Couldn’t read ${details.name}` }));
        setReading(false);
      },
    );
    api.sqlPlan(req).then(
      (g) => n === asked.current && setGauge(g),
      () => n === asked.current && setGauge({ access: 'unknown', quiet: 'The plan couldn’t be read.' }),
    );
  }, [api, runOp, question, report, details.name]);

  const more = useCallback(() => {
    if (!loaded || reading || !loaded.page.more || loaded.rows.length >= MAX_KEPT) return;
    const last = loaded.rows[loaded.rows.length - 1];
    if (!last) return;
    const n = asked.current;
    if (fetching.current === n) return;
    fetching.current = n;
    setReading(true);
    runOp({ verb: 'Reading more', label: details.name }, (opApi) => opApi.sqlPage({ ...req, after: last.cursor })).then(
      (page) => {
        if (fetching.current === n) fetching.current = null;
        if (n !== asked.current) return;
        setLoaded((l) => (l ? appendPage(l, page) : l));
        setReading(false);
      },
      (err: unknown) => {
        if (fetching.current === n) fetching.current = null;
        if (n !== asked.current) return;
        if (!isSqlCancelled(err)) report(err, { source: 'sql', message: `Couldn’t read more of ${details.name}`, toast: { title: 'Couldn’t read the next rows' } });
        setReading(false);
      },
    );
  }, [runOp, loaded, reading, req, report, details.name]);

  const addCondition = (c: SqlCondition): void => {
    setConditions((list) => [...list.filter((x) => !(x.column === c.column && x.op === c.op && x.value === c.value)), c]);
  };

  const filterOn = (alt: boolean, column: string, value: SqlValue): void => {
    if (value === null) addCondition({ column, op: alt ? 'isNotNull' : 'isNull' });
    else addCondition({ column, op: alt ? 'isNot' : 'is', value: String(value) });
  };

  // ─── The ticket ─────────────────────────────────────────────────────────────────────────
  const pending = useMemo(() => {
    const updates = new Map<string, Map<string, string | null>>();
    const deletes = new Set<string>();
    for (const e of edits) {
      if (e.kind === 'update') updates.set(keyId(e.key), new Map(e.set.map((c) => [c.column, c.value])));
      else if (e.kind === 'delete') deletes.add(keyId(e.key));
    }
    return { updates, deletes, inserts: edits.filter((e): e is Extract<SqlEdit, { kind: 'insert' }> => e.kind === 'insert') };
  }, [edits]);

  /** Why the tab can't change this cell, or null. */
  const whyNot = (column: string): { title: string; detail: string } | null => {
    if (lock) return lock;
    const c = details.columns.find((x) => x.name === column);
    const why = c ? notEditable(details, c) : `${details.name} has no column ${column}.`;
    return why ? { title: 'This cell stays as it is', detail: why } : null;
  };

  const startEdit = (i: number, column: string): void => {
    const row = loaded?.rows[i];
    if (!row || !loaded) return;
    {
      // A JSON value opens whole (its tree, its text), whether or not it can change.
      const j = loaded.columns.findIndex((c) => c.name === column);
      const now = row.key ? pending.updates.get(rowId(row))?.get(column) : undefined;
      const v = now !== undefined ? now : row.cells[j];
      const type = loaded.columns[j]?.type;
      if (!row.cut?.includes(j) && isJsonValue(v)) {
        const no = whyNot(column);
        jsonSampleRead.current?.abort();
        setJsonCell({ index: i, column, type, value: v as string, original: row.cells[j], why: no ? no.detail : row.key ? null : 'This row has no key to change it by.' });
        return;
      }
    }
    const no = whyNot(column);
    if (no) {
      notify.done(no.title, no.detail);
      return;
    }
    if (!row.key || pending.deletes.has(rowId(row))) return;
    const j = loaded.columns.findIndex((c) => c.name === column);
    if (row.cut?.includes(j)) {
      // A heavy value is changed in the row's panel, read in full.
      openRowAt(i);
      return;
    }
    const now = pending.updates.get(rowId(row))?.get(column);
    const v = now !== undefined ? now : row.cells[j];
    cancelled.current = false;
    draft.current = { value: v === null ? '' : String(v), isNull: v === null };
    setEditing({ row: i, column, value: v === null ? '' : String(v), isNull: v === null, nullable: !!details.columns.find((c) => c.name === column)?.nullable });
  };

  const commitEdit = (): void => {
    const e = editing;
    const d = draft.current;
    draft.current = null;
    setEditing(null);
    if (!e || !d || cancelled.current || !loaded) return;
    const row = loaded.rows[e.row];
    if (!row?.key) return;
    const j = loaded.columns.findIndex((c) => c.name === e.column);
    setEdits((list) => withCellChange(list, { key: row.key!, ...(row.version !== undefined ? { version: row.version } : {}) }, { column: e.column, value: d.isNull ? null : d.value }, row.cells[j]));
  };

  const editKeys = (ev: KeyboardEvent<HTMLInputElement>): void => {
    if (ev.key === 'Enter') ev.currentTarget.blur();
    else if (ev.key === 'Escape') {
      cancelled.current = true;
      ev.currentTarget.blur();
    }
  };

  const saveJson = (text: string): void => {
    const c = jsonCell;
    setJsonCell(null);
    if (!c || c.index === null || !loaded) return;
    const row = loaded.rows[c.index];
    if (!row?.key) return;
    setEdits((list) => withCellChange(list, { key: row.key!, ...(row.version !== undefined ? { version: row.version } : {}) }, { column: c.column, value: text }, c.original));
  };

  const commitPanelEdit = (): void => {
    const e = panelEdit;
    setPanelEdit(null);
    if (!e || !openRow || !openRow.cells || !loaded) return;
    const row = loaded.rows[openRow.index];
    if (!row?.key) return;
    const i = openRow.columns.findIndex((c) => c.name === e.column);
    setEdits((list) => withCellChange(list, { key: row.key!, ...(row.version !== undefined ? { version: row.version } : {}) }, { column: e.column, value: e.value }, openRow.cells![i]));
  };

  const toggle = (i: number): void =>
    setChecked((c) => {
      const next = new Set(c);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  const checkedRows = useMemo(() => [...checked].sort((a, b) => a - b).map((i) => loaded?.rows[i]).filter((r): r is SqlRow => !!r?.key), [checked, loaded]);

  const deleteChecked = (): void => {
    if (lock) {
      notify.done(lock.title, lock.detail);
      return;
    }
    setEdits((list) => withDeletes(list, checkedRows.map((r) => ({ key: r.key!, ...(r.version !== undefined ? { version: r.version } : {}) }))));
    setChecked(new Set());
  };

  const readChecked = async (what: string): Promise<{ columns: string[]; rows: SqlValue[][]; texts: (string | null)[][] } | null> => {
    try {
      const r = await runOp(
        { verb: 'Reading rows', label: details.name },
        (opApi) => opApi.sqlRowsByKey(database, details.schema, details.name, checkedRows.map((x) => x.key!)),
      );
      return { columns: r.columns.map((c) => c.name), rows: r.rows, texts: r.texts };
    } catch (err) {
      if (!isSqlCancelled(err)) report(err, { source: 'sql', message: `Couldn’t read the rows to ${what}`, toast: { title: `Couldn’t ${what}` } });
      return null;
    }
  };

  const exportChecked = async (format: 'csv' | 'json'): Promise<void> => {
    const r = await readChecked('export them');
    if (!r) return;
    const content =
      format === 'csv'
        ? toCsv(r.columns, r.texts)
        : JSON.stringify(
            r.rows.map((cells, k) => Object.fromEntries(r.columns.map((c, j) => [c, typeof cells[j] === 'number' || typeof cells[j] === 'boolean' || cells[j] === null ? cells[j] : r.texts[k][j]]))),
            null,
            2,
          );
    await saveFile(`${details.name}.${format}`, content, `${r.rows.length} rows of ${details.name}`);
  };

  const copyInsert = async (): Promise<void> => {
    const r = await readChecked('copy them');
    if (!r) return;
    try {
      await electronAPI.copyText(insertScript(engine, details, r.columns, r.texts));
      notify.done(`Copied ${r.rows.length} row${r.rows.length === 1 ? '' : 's'} as INSERT`, 'Values written exactly as the server holds them.');
    } catch (err) {
      report(err, { source: 'sql', message: 'Couldn’t copy the rows', toast: { title: 'Couldn’t copy them' } });
    }
  };

  const readFile = async (f: File): Promise<void> => {
    if (lock) {
      notify.done(lock.title, lock.detail);
      return;
    }
    if (!editable) {
      notify.done('Rows can’t be added here', details.kind !== 'table' ? 'A view’s rows are added in their table.' : `${details.name} has no key: add rows from the console.`);
      return;
    }
    try {
      if (f.size > IMPORT_MAX_BYTES) throw new Error(`${f.name} is larger than 20 MB: import it from the console.`);
      const plan = planImport(details.columns, parseRecords(f.name, await f.text()));
      if (plan.edits.length === 0) throw new Error(`${f.name} holds no row.`);
      if (edits.length + plan.edits.length > TICKET_LIMIT) throw new Error(`A ticket holds ${TICKET_LIMIT.toLocaleString('en-US')} changes at most: this file has ${plan.edits.length.toLocaleString('en-US')} rows.`);
      setImporting({ plan, file: f.name });
    } catch (err) {
      report(err, { source: 'sql', message: `Couldn’t read ${f.name}`, toast: { title: `Couldn’t read ${f.name}` } });
    }
  };

  const onApplied = (result: SqlChangeResult, ticket: SqlTicket): void => {
    setReview(null);
    if (!ticket.undo) setEdits([]);
    setAttempt((a) => a + 1);
    const n = result.rows;
    const back = !ticket.undo ? result.returnTicket : undefined;
    const handle = notify.receipt({
      key: `sql-${ticket.undo ? 'undo' : 'ticket'}:${database}.${details.schema}.${details.name}:${readAt()}`,
      tone: 'done',
      done: n,
      title: () => (ticket.undo ? `Undone on ${details.name}` : `Ticket applied on ${details.name}`),
      ...(environment ? { environment } : {}),
      where: `${database} · ${details.schema}.${details.name}`,
      counts: [{ label: 'Rows changed', before: 0, expected: n }],
      broker: engine === 'postgres' ? 'PostgreSQL' : 'SQL Server',
      note: `${ticketCounts(ticket.edits)}, in one transaction · ${result.ms} ms`,
      actions: back && back.edits.length > 0 ? [{ label: 'Undo with the return ticket', onClick: () => undo(back) }] : [],
    });
    handle.settle([n], readAt());
  };

  /** The return ticket: at once, or reviewed first where the environment asks to type the name. */
  const undo = (back: SqlTicket): void => {
    if (rules.confirm) {
      setReview(back);
      return;
    }
    runOp({ verb: 'Undoing changes', label: details.name }, (opApi) => opApi.sqlApplyTicket(back, false)).then(
      (r) => {
        if (r.mode === 'applied') onApplied(r, back);
        else notify.partial(`Couldn’t undo on ${details.name}`, r.stop?.text);
      },
      (err: unknown) => {
        if (isSqlCancelled(err)) return;
        // The environment's rules want steps first (a reason, a dry run…): the review asks for them.
        if (err instanceof AppError && err.code === 'refused') {
          if (alive.current) setReview(back);
          else notify.done(`Undo on ${details.name} waits for the rules’ steps`, `Open ${details.name} again and undo from there, or restore its rows from the Journal.`);
        }
        else report(err, { source: 'sql', message: `Couldn’t undo on ${details.name}`, toast: { title: `Couldn’t undo on ${details.name}` } });
      },
    );
  };

  const sortBy = (column: string): void => {
    setSort((s) => (s?.column !== column ? { column } : !s.desc ? { column, desc: true } : undefined));
  };

  const openRowAt = (index: number): void => {
    const row = loaded?.rows[index];
    if (!row) return;
    setOpenRow({ index, cells: null, columns: [] });
    if (!details.key) {
      setOpenRow({ index, cells: row.cells, columns: (loaded?.page.columns ?? []).map((c) => ({ name: c.name, type: c.type })) });
      return;
    }
    runOp({ verb: 'Reading row', label: details.name }, (opApi) => opApi.sqlRow(req, row.cursor)).then(
      (r) => setOpenRow((o) => (o?.index === index ? (r ? { index, cells: r.cells, columns: r.columns } : null) : o)),
      (err: unknown) => {
        if (!isSqlCancelled(err)) report(err, { source: 'sql', message: 'Couldn’t read the row', toast: { title: 'Couldn’t read the row' } });
        setOpenRow(null);
      },
    );
  };

  const countThem = (): void => {
    setCount('counting');
    runOp({ verb: 'Counting', label: details.name }, (opApi) => opApi.sqlCount(req)).then(
      (n) => setCount(n),
      (err: unknown) => {
        if (!isSqlCancelled(err)) report(err, { source: 'sql', message: `Couldn’t count the rows of ${details.name}`, toast: { title: 'Couldn’t count them' } });
        setCount(null);
      },
    );
  };

  const sentence = sentenceOf(details.name, conditions, sort, details.columns);
  const seen = useMemo(() => (loaded ? seenLine(columns, loaded.seen, loaded.rows.length) : []), [loaded, columns]);
  const gw = gauge ? gaugeWords(gauge) : null;
  const page = loaded?.page;
  // The table's column types by name, and which of the columns read line up to the right.
  const typeByName = useMemo(() => new Map(details.columns.map((c) => [c.name, c.type])), [details.columns]);
  const pageColumns = loaded?.columns;
  const numeric = useMemo(() => (pageColumns ?? []).map((c) => isNumeric(typeByName.get(c.name))), [pageColumns, typeByName]);
  // Widths dragged by hand and column order, kept per table while it shows.
  const headRowRef = useRef<HTMLTableRowElement | null>(null);
  const schemaColumnNames = useMemo(() => details.columns.map((c) => c.name), [details.columns]);
  const { widths, start: startResize, reset: resetWidth, resetAll: resetWidths, consumeSuppressClick: consumeResizeClick } = useColumnWidths(ticketKey);
  const {
    order: rawOrder,
    drag,
    start: startReorder,
    moveBy: moveColumnBy,
    resetOrder,
    isReordered,
    consumeSuppressClick: consumeReorderClick,
  } = useColumnReorder(ticketKey, schemaColumnNames, headRowRef);
  const order = useMemo(() => reconcileColumnOrder(rawOrder, schemaColumnNames), [rawOrder, schemaColumnNames]);
  const displayCols = useMemo(() => {
    if (!pageColumns) return [];
    const byName = new Map(pageColumns.map((c, j) => [c.name, { col: c, index: j }]));
    return order
      .filter((name) => !hidden.has(name))
      .map((name) => byName.get(name))
      .filter((x): x is { col: SqlResultColumn; index: number } => !!x);
  }, [pageColumns, order, hidden]);
  const jsonColumn = jsonCell ? pageColumns?.findIndex((c) => c.name === jsonCell.column) ?? -1 : -1;
  const jsonSamples = useMemo(() => {
    if (engine !== 'sqlserver' || !jsonCell) return [];
    if (jsonCell.samples) return jsonCell.samples;
    if (jsonColumn < 0) return [];
    const samples: JsonSample[] = [];
    for (const [index, row] of (loaded?.rows ?? []).entries()) {
      const value = row.cells[jsonColumn];
      if (index !== jsonCell.index && !row.cut?.includes(jsonColumn) && looksLikeJsonDocument(value)) samples.push({ label: `Row ${index + 1}`, text: value });
      if (samples.length === JSON_SAMPLE_LIMIT - 1) break;
    }
    return samples;
  }, [engine, jsonCell, jsonColumn, loaded]);
  const jsonTable = qualified('sqlserver', details.schema, details.name);
  const jsonExpression = (column: string): string => {
    const reference = quoteIdent('sqlserver', column);
    const type = details.columns.find((c) => c.name === column)?.dataType;
    return type === 'text' || type === 'ntext' ? `CONVERT(nvarchar(max), ${reference})` : reference;
  };
  const openJsonBuilder = (column: SqlResultColumn): void => {
    jsonSampleRead.current?.abort();
    const request = new AbortController();
    jsonSampleRead.current = request;
    const expression = jsonExpression(column.name);
    const text = `SELECT TOP (${JSON_SAMPLE_LIMIT}) ${expression} FROM ${jsonTable} WHERE ISJSON(${expression}) = 1;`;
    const runId = crypto.randomUUID();
    void runOp({ id: runId, verb: 'Reading JSON samples', label: column.name, signal: request.signal }, (opApi) =>
      opApi.sqlRun({ database, text, runId, maxRows: JSON_SAMPLE_LIMIT }),
    ).then((result) => {
      if (request.signal.aborted || result.cancelled || !alive.current) return;
      const failure = result.refused ?? result.messages.find((message) => message.kind === 'error')?.text;
      if (failure) throw new Error(failure);
      const set = result.results[0];
      const cut = new Set(set?.cut?.map(([row]) => row));
      const samples = (set?.rows ?? []).flatMap(([value], index) => !cut.has(index) && isJsonValue(value ?? null) && typeof value === 'string'
        ? [{ label: `Sample ${index + 1}`, text: value }] : []);
      const [first, ...rest] = samples;
      if (!first) {
        notify.done('No complete JSON sample', 'Open a row’s full JSON to build a query from that document.');
        return;
      }
      setJsonCell({ index: null, column: column.name, type: column.type, value: first.text, original: first.text, why: 'Samples from the table are read only.', startInBuilder: true, samples: rest });
    }).catch((err: unknown) => {
      if (!request.signal.aborted && !isSqlCancelled(err)) report(err, { source: 'sql', message: 'Couldn’t read JSON samples', toast: { title: 'Couldn’t read JSON samples' } });
    });
  };
  // The columns' own widths: what their header needs and what the rows read ask for, then what the ticket's new values ask for too.
  const fittedColumns = useMemo(() => {
    if (!loaded) return [];
    const drafts = new Map<string, SqlValue[]>();
    const add = (name: string, value: SqlValue): void => {
      const values = drafts.get(name);
      if (values) values.push(value);
      else drafts.set(name, [value]);
    };
    for (const insert of pending.inserts.slice(0, INSERT_ROWS_SHOWN)) {
      for (const cell of insert.values) add(cell.column, cell.value);
    }
    if (pending.updates.size > 0) {
      for (const row of loaded.rows) {
        const update = row.key && pending.updates.get(rowId(row));
        if (update) for (const [name, value] of update) add(name, value);
      }
    }
    const heads: ColumnHead[] = loaded.columns.map((column) => ({ name: column.name, typeLabel: column.type, sorted: sort?.column === column.name }));
    const fits = drafts.size === 0 ? loaded.fits : loaded.fits.map((fit, index) => (drafts.has(heads[index].name) ? addValuesToColumnFit(fit, drafts.get(heads[index].name)!) : fit));
    return fitColumns(heads, fits);
  }, [loaded, pending, sort?.column]);
  // The columns shown: their widths (the one dragged by hand wins) and which are payloads.
  const gridWidths = useMemo(
    () => displayCols.map(({ col, index }) => {
      const fit = fittedColumns[index];
      const width = widths[col.name] ?? fit.width;
      return fit.payload ? Math.min(width, MAX_PAYLOAD_COLUMN_WIDTH) : width;
    }),
    [displayCols, fittedColumns, widths],
  );
  const gridPayloads = useMemo(() => displayCols.map(({ index }) => fittedColumns[index].payload), [displayCols, fittedColumns]);
  const columnMeta = useMemo(() => new Map(details.columns.map((c) => [c.name, c])), [details.columns]);
  // Value mappings (canvas « Mapping des colonnes entières », all A): each column's labels beside its values,
  // the header's mark (mapped, a join, or proposed), the panel of the labels, the assistants' proposals.
  const valueMaps = useValueMaps(api, database);
  const tableMaps = useMemo(() => mapsOfTable(valueMaps, details.schema, details.name), [valueMaps, details.schema, details.name]);
  const proposals = useProposals(database, details.schema, details.name);
  const pageEntries = useMemo(() => (pageColumns ?? []).map((c) => tableMaps.get(c.name) ?? null), [pageColumns, tableMaps]);
  const loadedRows = loaded?.rows;
  const joined = useJoinLabels(api, database, pageEntries, (i) => (loadedRows ?? []).map((r) => r.cells[i]), loadedRows);
  const labels = useMemo(() => (pageEntries.some(Boolean) ? columnLabels(pageEntries, joined) : undefined), [pageEntries, joined]);
  // The integer columns' values seen, with their count: what proposes a code and what the panel compares to.
  const intCounts = useMemo(() => {
    const out = new Map<string, Map<string, number>>();
    if (!pageColumns || !loadedRows) return out;
    pageColumns.forEach((c, j) => {
      const meta = columnMeta.get(c.name);
      if (!meta || !isIntegerColumn(meta)) return;
      const m = new Map<string, number>();
      for (const r of loadedRows) {
        const t = intText(r.cells[j] as string | number);
        if (t !== null) m.set(t, (m.get(t) ?? 0) + 1);
      }
      out.set(c.name, m);
    });
    return out;
  }, [pageColumns, loadedRows, columnMeta]);
  const suggestions = useMemo(() => {
    const out = new Map<string, Suggestion>();
    for (const [name, m] of intCounts) out.set(name, suggestionFor(details, name, { distinct: m.size, rows: loadedRows?.length ?? 0 }));
    return out;
  }, [intCounts, details, loadedRows]);
  const marks = useMemo<(LabelMark | null)[]>(
    () =>
      (pageColumns ?? []).map((c) => {
        const e = tableMaps.get(c.name);
        if (e) return e.map.kind === 'join' ? 'join' : 'mapped';
        if (proposals.has(c.name)) return 'mapped';
        const sg = suggestions.get(c.name);
        if (sg) return sg.kind === 'join' ? 'suggestedJoin' : 'suggestedEnum';
        const meta = columnMeta.get(c.name);
        // Any other integer column can still be given labels: its tag shows under the pointer.
        return meta && isIntegerColumn(meta) && !meta.primaryKey && !meta.identity ? 'available' : null;
      }),
    [pageColumns, tableMaps, proposals, suggestions, columnMeta],
  );
  // A labeled column is widened by its longest label among the first rows (unless dragged by hand).
  const shownWidths = useMemo(() => {
    if (!labels) return gridWidths;
    const sample = (loadedRows ?? []).slice(0, 200);
    return displayCols.map(({ col, index }, k) => {
      const l = labels[index];
      if (!l || widths[col.name] !== undefined) return gridWidths[k];
      const texts = new Set<string>();
      for (const r of sample) {
        const x = l.label(r.cells[index]);
        if (x) texts.add(x.text);
      }
      return gridWidths[k] + labelsExtraWidth(texts);
    });
  }, [labels, gridWidths, displayCols, widths, loadedRows]);
  const [labelsFor, setLabelsFor] = useState<string | null>(null);
  // An assistant's proposal opens the panel on its column (once per proposal, as it arrives).
  const firstProposal = proposals.values().next().value as { id: string; target: { column: string } } | undefined;
  const [shownProposal, setShownProposal] = useState<string | null>(null);
  if (firstProposal && firstProposal.id !== shownProposal) {
    setShownProposal(firstProposal.id);
    setLabelsFor(firstProposal.target.column);
    setOpenRow(null);
  }
  const capped = !!loaded && loaded.page.more && loaded.rows.length >= MAX_KEPT;

  // What a row does, through stable functions, so that a row draws again only when its own props change.
  const cellClick = (i: number, name: string, v: SqlValue, alt: boolean, cut: boolean): void => {
    if (cut) {
      openRowAt(i);
      return;
    }
    if (clickTimer.current) window.clearTimeout(clickTimer.current);
    // A double-click changes the cell: the filter waits to tell.
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null;
      filterOn(alt, name, v);
    }, editable ? 240 : 0);
  };
  const cellDoubleClick = (i: number, name: string): void => {
    if (clickTimer.current) window.clearTimeout(clickTimer.current);
    clickTimer.current = null;
    startEdit(i, name);
  };
  const checkAll = (all: boolean): void => setChecked(all ? new Set((loaded?.rows ?? []).map((_, i) => i)) : new Set());
  /** A column's values in the rows read, for its filter (asked when the filter opens). */
  const valuesOf = (pageIndex: number): readonly SqlValue[] => (loaded?.rows ?? []).map((r) => r.cells[pageIndex] ?? null);
  const handlers = { toggle, openRowAt, cellClick, cellDoubleClick, commitEdit, editKeys, more, readFile, checkAll, sortBy, addCondition, openJsonBuilder, valuesOf };
  const live = useRef(handlers);
  useLayoutEffect(() => {
    live.current = handlers;
  });
  const actions = useMemo<RowActions>(
    () => ({
      toggle: (i) => live.current.toggle(i),
      open: (i) => live.current.openRowAt(i),
      cellClick: (i, name, v, alt, cut) => live.current.cellClick(i, name, v, alt, cut),
      cellDoubleClick: (i, name) => live.current.cellDoubleClick(i, name),
      editChange: (value, isNull) => {
        draft.current = { value, isNull };
      },
      editKeys: (ev) => live.current.editKeys(ev),
      editCommit: () => live.current.commitEdit(),
    }),
    [],
  );
  const headerActions = useMemo<HeaderActions>(
    () => ({
      sortBy: (column) => live.current.sortBy(column),
      setSort,
      removeCondition: (condition) => setConditions((list) => list.filter((x) => x !== condition)),
      addCondition: (condition) => live.current.addCondition(condition),
      replaceChecklist: (column, next) => setConditions((list) => [...list.filter((x) => !(x.column === column && isChecklistOp(x.op))), ...next]),
      clearColumn: (column) => setConditions((list) => list.filter((x) => x.column !== column)),
      buildJson: (column) => live.current.openJsonBuilder(column),
      valuesOf: (pageIndex) => live.current.valuesOf(pageIndex),
      consumeClick: () => consumeReorderClick() || consumeResizeClick(),
      startReorder,
      startResize,
      resetWidth,
      openLabels: (column) => {
        setOpenRow(null);
        setLabelsFor(column);
      },
    }),
    [startReorder, startResize, resetWidth, consumeReorderClick, consumeResizeClick],
  );
  const onNearEnd = useCallback(() => live.current.more(), []);
  const onFile = useCallback((file: File) => void live.current.readFile(file), []);
  const onCheckAll = useCallback((all: boolean) => live.current.checkAll(all), []);

  return (
    <div className={styles.root}>
      <div className={styles.main}>
        <div className={styles.lines}>
          {/* 1 · The sentence and the gauge. */}
          <div className={styles.line} aria-label={sentence}>
            <span className={styles.show}>Show {details.name}</span>
            {conditions.map((c, i) => (
              <span key={`${c.column}${c.op}${c.value ?? c.values?.join(',') ?? ''}`} style={{ display: 'contents' }}>
                <span className={styles.word}>{i === 0 ? 'where' : 'and'}</span>
                <span className={styles.chip}>
                  {c.column} {opWords(c.op, details.columns.find((x) => x.name === c.column)?.dataType)}
                  {c.op === 'in' && c.values?.length ? <strong>{c.values.map((v) => (v === null ? 'NULL' : v)).join(', ')}</strong> : null}
                  {c.value !== undefined && c.op !== 'isNull' && c.op !== 'isNotNull' && c.op !== 'in' ? <strong>{c.value}</strong> : null}
                  <Button
                    appearance="transparent"
                    size="small"
                    className={styles.chipX}
                    icon={<Dismiss12Regular />}
                    aria-label={`Remove ${c.column}`}
                    onClick={() => setConditions((l) => l.filter((x) => x !== c))}
                  />
                </span>
              </span>
            ))}
            <ConditionAdder details={details} onAdd={addCondition} />
            {sort && (
              <>
                <span className={styles.word}>,</span>
                <span className={styles.chip}>
                  {sortWords(sort, details.columns.find((c) => c.name === sort.column))}
                  <Button appearance="transparent" size="small" className={styles.chipX} icon={<Dismiss12Regular />} aria-label="Remove the sort" onClick={() => setSort(undefined)} />
                </span>
              </>
            )}
            {gw && gauge && (
              <Tooltip
                relationship="description"
                content={
                  gauge.quiet ??
                  `The estimated plan: ${gw.title.toLowerCase()}${gauge.rows !== undefined ? `, ${gauge.rows.toLocaleString('en-US')} rows read` : ''}${gauge.cost !== undefined ? `, cost ${gauge.cost.toFixed(3)}` : ''}. Nothing was run to tell it.`
                }
              >
                <span
                  className={mergeClasses(
                    styles.gauge,
                    gauge.access === 'key' && styles.gaugeKey,
                    gauge.access === 'range' && styles.gaugeRange,
                    gauge.access === 'full' && styles.gaugeFull,
                  )}
                >
                  <Gauge16Regular />
                  {gw.title}
                  {gw.short && <span className={styles.gaugeShort}>{gw.short}</span>}
                </span>
              </Tooltip>
            )}
          </div>
          {/* 2 · Values seen and the columns, or what to do with the checked rows. */}
          <div className={styles.line}>
            {checkedRows.length > 0 && (
              <>
                <span className={styles.checkedLine}>
                  {checkedRows.length} row{checkedRows.length === 1 ? '' : 's'} checked
                </span>
                <Tooltip relationship="description" content={lock ? `${lock.title}: ${lock.detail}` : 'Into the ticket: nothing is deleted before it is applied'}>
                  <Button size="small" appearance="subtle" icon={<Delete16Regular />} disabled={!!lock} onClick={deleteChecked}>
                    Delete
                  </Button>
                </Tooltip>
                <Menu>
                  <MenuTrigger disableButtonEnhancement>
                    <Button size="small" appearance="subtle" icon={<ArrowDownload16Regular />}>
                      Export… <ChevronDown12Regular />
                    </Button>
                  </MenuTrigger>
                  <MenuPopover>
                    <MenuList>
                      <Button appearance="subtle" style={{ justifyContent: 'flex-start' }} onClick={() => void exportChecked('csv')}>
                        CSV
                      </Button>
                      <Button appearance="subtle" style={{ justifyContent: 'flex-start' }} onClick={() => void exportChecked('json')}>
                        JSON
                      </Button>
                    </MenuList>
                  </MenuPopover>
                </Menu>
                <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => void copyInsert()}>
                  Copy as INSERT
                </Button>
                <Button size="small" appearance="transparent" onClick={() => setChecked(new Set())}>
                  Clear
                </Button>
              </>
            )}
            {checkedRows.length === 0 && seen.map((s) => (
              <span key={s.column} style={{ display: 'contents' }}>
                <span className={styles.word}>{s.column}</span>
                {s.values.map((v) => (
                  <Tooltip key={String(v.value)} relationship="description" content="Click: only these · Alt click: all but these">
                    <span
                      className={styles.value}
                      role="button"
                      tabIndex={0}
                      onClick={(e) => filterOn(e.altKey, s.column, v.value)}
                      onKeyDown={(e) => e.key === 'Enter' && addCondition(v.value === null ? { column: s.column, op: 'isNull' } : { column: s.column, op: 'is', value: String(v.value) })}
                    >
                      <CellText value={v.value} />
                      <span className={styles.valueCount}>{v.count}</span>
                    </span>
                  </Tooltip>
                ))}
              </span>
            ))}
            {seen.length === 0 && checkedRows.length === 0 && <span className={styles.word}>Click a value in the table to filter on it.</span>}
            <span style={{ flex: 1 }} />
            {editable && (
              <Tooltip relationship="description" content={lock ? `${lock.title}: ${lock.detail}` : 'Or drop a CSV or JSON file on the table to add its rows'}>
                <Button size="small" appearance="subtle" icon={<ArrowUpload16Regular />} disabled={!!lock} onClick={() => fileInput.current?.click()}>
                  Import…
                </Button>
              </Tooltip>
            )}
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.json,.jsonl,.ndjson,.txt"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void readFile(f);
              }}
            />
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <Button size="small" appearance="subtle" icon={<ColumnTriple20Regular />}>
                  Columns {columns.length < details.columns.length ? `${columns.length} of ${details.columns.length}` : ''} <ChevronDown12Regular />
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList style={{ maxHeight: 360, overflowY: 'auto' }}>
                  {order.map((name, idx) => (
                    <div key={name} className={styles.colMenuRow}>
                      <Checkbox
                        label={name}
                        className={styles.colMenuCheck}
                        checked={!hidden.has(name)}
                        disabled={!hidden.has(name) && columns.length === 1}
                        onChange={(_, d) =>
                          setHidden((h) => {
                            const next = new Set(h);
                            if (d.checked) next.delete(name);
                            else next.add(name);
                            return next;
                          })
                        }
                      />
                      <Button
                        size="small"
                        appearance="subtle"
                        className={styles.colMenuMove}
                        icon={<ArrowUp12Regular />}
                        aria-label={`Move ${name} left`}
                        title="Move left"
                        disabled={idx === 0}
                        onClick={() => moveColumnBy(idx, idx - 1)}
                      />
                      <Button
                        size="small"
                        appearance="subtle"
                        className={styles.colMenuMove}
                        icon={<ArrowDown12Regular />}
                        aria-label={`Move ${name} right`}
                        title="Move right"
                        disabled={idx === order.length - 1}
                        onClick={() => moveColumnBy(idx, idx + 1)}
                      />
                    </div>
                  ))}
                  {(isReordered || hidden.size > 0 || Object.keys(widths).length > 0) && (
                    <div className={styles.colMenuFoot}>
                      <Button
                        size="small"
                        appearance="subtle"
                        onClick={() => {
                          resetOrder();
                          resetWidths();
                          setHidden(new Set());
                        }}
                      >
                        Reset columns
                      </Button>
                    </div>
                  )}
                </MenuList>
              </MenuPopover>
            </Menu>
          </div>
          {/* 3 · The SQL as sent. */}
          <div className={styles.sqlLine}>
            <span className={styles.sqlLabel}>SQL</span>
            <span className={styles.sqlText} title={page?.sql}>
              {page
                ? page.parts.map((p, i) =>
                    p.rewritten ? (
                      <Tooltip key={i} relationship="description" content={p.rewritten}>
                        <span className={styles.rewritten}>{p.text}</span>
                      </Tooltip>
                    ) : (
                      <span key={i}>{p.text}</span>
                    ),
                  )
                : '…'}
            </span>
            {page && (
              <Button size="small" appearance="transparent" className={styles.asked} onClick={() => setShowAsked((s) => !s)}>
                {showAsked ? page.asked : 'You asked'}
              </Button>
            )}
            {page && (
              <span className={styles.pageLine}>
                {loaded && loaded.pages > 1 ? `page ${loaded.pages} · ` : ''}
                {page.ms} ms
              </span>
            )}
          </div>
        </div>
        {error && !loaded ? (
          <LoadError size="section" title={`Couldn’t read ${details.name}`} error={error} onRetry={() => setAttempt((a) => a + 1)} />
        ) : (
          <DataGrid
            tableName={details.name}
            engine={engine}
            columnMeta={columnMeta}
            rows={loaded?.rows ?? null}
            columns={displayCols}
            numeric={numeric}
            widths={shownWidths}
            payloads={gridPayloads}
            editable={editable}
            checked={checked}
            onCheckAll={onCheckAll}
            openIndex={openRow?.index ?? null}
            pending={pending}
            editing={editing}
            actions={actions}
            sort={sort}
            conditions={conditions}
            headerActions={headerActions}
            drag={drag}
            headRowRef={headRowRef}
            onNearEnd={onNearEnd}
            onFile={onFile}
            emptyText={loaded && loaded.rows.length === 0 ? (conditions.length > 0 ? 'No row matches. Remove a condition, or click a value above.' : 'This table is empty.') : undefined}
            cappedText={capped && !reading ? `${MAX_KEPT.toLocaleString('en-US')} rows kept: filter or sort to see the rest.` : undefined}
            readingLabel={reading ? (loaded ? 'Reading the next rows…' : 'Reading…') : undefined}
            labels={labels}
            marks={marks}
          />
        )}
        <div className={styles.foot}>
          <span>
            {loaded
              ? `${loaded.rows.length.toLocaleString('en-US')} row${loaded.rows.length === 1 ? '' : 's'} read${capped ? ' · kept' : loaded.page.more ? ' · more as you scroll' : loaded.page.stoppedAt ? ` · no key: stopped at ${loaded.page.stoppedAt.toLocaleString('en-US')}` : ' · all of them'}`
              : ''}
          </span>
          {count === 'counting' ? (
            <Spinner size="extra-tiny" label="counting…" />
          ) : count !== null ? (
            <span>{count.toLocaleString('en-US')} in all</span>
          ) : (
            loaded &&
            (loaded.page.more || loaded.page.stoppedAt) && (
              <Button size="small" appearance="transparent" onClick={countThem}>
                Count them
              </Button>
            )
          )}
          <span style={{ flex: 1 }} />
          <span className={styles.footHint}>
            {editable && !lock ? 'Click a value: filter · Alt click: exclude · Double-click: change it · a row’s number: check it' : 'Click a value: filter · Alt click: exclude · a row’s number: open it'}
          </span>
        </div>
        {edits.length > 0 && (
          <TicketBar edits={edits} table={details.name} onReview={() => setReview({ database, schema: details.schema, table: details.name, edits })} onDiscard={() => setEdits([])} />
        )}
      </div>
      {labelsFor && !openRow && (
        <SqlValueMapPanel
          key={`${labelsFor}\u0000${proposals.get(labelsFor)?.id ?? ''}\u0000${tableMaps.get(labelsFor)?.map.at ?? ''}`}
          target={{ database, schema: details.schema, table: details.name, column: labelsFor }}
          column={columnMeta.get(labelsFor)}
          details={details}
          engine={engine}
          entry={tableMaps.get(labelsFor)}
          suggestion={suggestions.get(labelsFor) ?? null}
          proposal={proposals.get(labelsFor)}
          seen={intCounts.get(labelsFor) ?? EMPTY_COUNTS}
          onClose={() => setLabelsFor(null)}
          onQuery={onQuery}
        />
      )}
      {openRow && (
        <aside className={styles.panel} aria-label="The row">
          <div className={styles.panelHead}>
            Row {openRow.index + 1}
            <span style={{ flex: 1 }} />
            <Button appearance="subtle" size="small" icon={<Dismiss16Regular />} aria-label="Close the row" onClick={() => setOpenRow(null)} />
          </div>
          <div className={styles.fields}>
            {openRow.cells === null ? (
              <Spinner size="tiny" label="Reading the row in full…" />
            ) : (
              openRow.columns.map((c, i) => {
                const row = loaded?.rows[openRow.index];
                const changes = row?.key ? pending.updates.get(keyId(row.key)) : undefined;
                const isChanged = changes?.has(c.name) ?? false;
                const value = isChanged ? (changes!.get(c.name) ?? null) : openRow.cells![i];
                const complete = !row?.cut?.includes(loaded?.page.columns.findIndex((item) => item.name === c.name) ?? -1) || !!details.key || isChanged;
                const opensJson = complete && isJsonValue(value);
                const openJson = (startInBuilder = false): void => {
                  const no = whyNot(c.name);
                  jsonSampleRead.current?.abort();
                  setJsonCell({ index: openRow.index, column: c.name, type: c.type, value: value as string, original: openRow.cells![i], why: no ? no.detail : row?.key ? null : 'This row has no key to change it by.', startInBuilder });
                };
                return (
                  <div key={c.name}>
                    <div className={styles.fieldName}>
                      {c.name}
                      <span className={styles.fieldType}>{c.type}</span>
                      {isChanged && <span className={styles.fieldPending}>in the ticket</span>}
                      {opensJson && engine === 'sqlserver' && (
                        <Button size="small" appearance="subtle" icon={<Braces16Regular />} onClick={() => openJson(true)}>Build JSON query</Button>
                      )}
                    </div>
                    {panelEdit?.column === c.name ? (
                      <textarea
                        autoFocus
                        className={styles.panelEdit}
                        value={panelEdit.value}
                        aria-label={`New value of ${c.name}`}
                        onChange={(e) => setPanelEdit({ column: c.name, value: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setPanelEdit(null);
                          if (e.key === 'Enter' && e.ctrlKey) commitPanelEdit();
                        }}
                        onBlur={commitPanelEdit}
                        title="Ctrl Enter: into the ticket · Esc: as it was"
                      />
                    ) : (
                      <div
                        className={styles.fieldValue}
                        onDoubleClick={() => {
                          if (opensJson) {
                            openJson();
                            return;
                          }
                          if (!row?.key) return;
                          const no = whyNot(c.name);
                          if (no) {
                            notify.done(no.title, no.detail);
                            return;
                          }
                          setPanelEdit({ column: c.name, value: value === null ? '' : String(value) });
                        }}
                        title={editable && !lock ? 'Double-click: change it' : undefined}
                      >
                        <CellText value={value} />
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}
      {jsonCell && (
        <JsonCellDialog
          column={jsonCell.column}
          type={jsonCell.type}
          value={jsonCell.value}
          where={jsonCell.index === null ? undefined : `Row ${jsonCell.index + 1}`}
          onSave={jsonCell.why ? undefined : saveJson}
          readOnlyWhy={jsonCell.why ?? undefined}
          startInBuilder={jsonCell.startInBuilder}
          builder={engine === 'sqlserver' ? {
            expression: jsonExpression(jsonCell.column), table: jsonTable, samples: jsonSamples, applyLabel: 'Open in console',
            primaryLabel: jsonCell.index === null ? 'Sample 1' : undefined,
            onApply: (sql) => { setJsonCell(null); onQuery(sql); },
          } : undefined}
          onClose={() => setJsonCell(null)}
        />
      )}
      {review && <TicketReview open engine={engine} details={details} ticket={review} onClose={() => setReview(null)} onApplied={onApplied} />}
      <ImportPreview
        plan={importing?.plan ?? null}
        file={importing?.file ?? ''}
        table={details.name}
        onClose={() => setImporting(null)}
        onAdd={(added) => {
          setEdits((list) => [...list, ...added]);
          setImporting(null);
        }}
      />
    </div>
  );
}

/** "+ condition": a column, how it compares, a value. */
function ConditionAdder({ details, onAdd }: { details: SqlTableDetails; onAdd: (c: SqlCondition) => void }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const [column, setColumn] = useState(details.columns[0]?.name ?? '');
  const col = details.columns.find((c) => c.name === column);
  const ops = col ? opsFor(col) : [];
  const [op, setOp] = useState<SqlCondition['op']>('is');
  const [value, setValue] = useState('');
  const needsValue = op !== 'isNull' && op !== 'isNotNull';
  const add = (): void => {
    if (!col || (needsValue && !value)) return;
    onAdd(needsValue ? { column, op, value } : { column, op });
    setValue('');
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={(_, d) => setOpen(d.open)} trapFocus>
      <PopoverTrigger disableButtonEnhancement>
        <Button size="small" appearance="subtle" icon={<Add12Regular />}>
          condition
        </Button>
      </PopoverTrigger>
      <PopoverSurface>
        <div className={styles.form}>
          <Dropdown
            size="small"
            value={column}
            selectedOptions={[column]}
            onOptionSelect={(_, d) => {
              setColumn(d.optionValue ?? '');
              setOp('is');
            }}
            aria-label="Column"
          >
            {details.columns.map((c) => (
              <Option key={c.name} value={c.name} text={c.name}>
                {c.name}
              </Option>
            ))}
          </Dropdown>
          <Dropdown size="small" value={opWords(op, col?.dataType)} selectedOptions={[op]} onOptionSelect={(_, d) => setOp(d.optionValue as SqlCondition['op'])} aria-label="Compared how">
            {ops.map((o) => (
              <Option key={o} value={o} text={opWords(o, col?.dataType)}>
                {opWords(o, col?.dataType)}
              </Option>
            ))}
          </Dropdown>
          {needsValue && <Input size="small" value={value} placeholder="Value" onChange={(_, d) => setValue(d.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label="Value" />}
          <Button size="small" appearance="primary" disabled={!col || (needsValue && !value)} onClick={add}>
            Add
          </Button>
        </div>
      </PopoverSurface>
    </Popover>
  );
}
