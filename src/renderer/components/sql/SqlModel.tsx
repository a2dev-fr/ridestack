// The Model (lot 4, decision 12A): the schema read from the database (or a new empty model, or a
// .sql file imported) drawn as cards on a plan, each table edited in the panel beside it
// (columns, the engine's types, NULL, defaults, indexes, keys). Every change goes into the
// migration ticket with its risk, read from the database (instant, online, locks the table,
// loses data, will fail); the ticket's script (SqlModelScript) is tried, applied, saved as a
// migration file, or compared with another connection (DEV ↔ PROD). Where EF Core or Flyway
// manages the database, the Model says so and offers the file first. An AI assistant's proposal
// (MCP propose_migration) lands in the ticket, marked as its own; it never applies anything.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Menu,
  MenuDivider,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Select,
  Spinner,
  Tooltip,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  Add16Regular,
  ArrowClockwise16Regular,
  ArrowUndo16Regular,
  Bot16Regular,
  ChevronDown12Regular,
  Copy16Regular,
  Delete16Regular,
  DocumentAdd16Regular,
  Info16Regular,
  Key16Regular,
  Link16Regular,
  TableAdd16Regular,
  TableSimple16Regular,
} from '@fluentui/react-icons';
import type { SqlAssistantItem, SqlDatabase, SqlEngine, SqlMigrationFacts, SqlMigrationHistory, SqlModel as Model, SqlModelChange, SqlModelColumn, SqlModelTable } from '../../../shared/types';
import {
  applyChanges,
  changeKey,
  changeTable,
  checkColumn,
  columnChanged,
  diffModels,
  emptyModel,
  findTable,
  objectName,
  planMigration,
  revertChange,
  RISKS,
} from '../../../shared/sqlModel';
import { importDdl } from '../../../shared/sqlDdlImport';
import { electronAPI } from '../../electronApi';
import { asAppError, useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { LoadError } from '../LoadError';
import type { AppError } from '../../../shared/errors';
import { SqlModelScript } from './SqlModelScript';
import { SqlDatabaseCombobox } from './SqlDatabaseCombobox';
import { RiskChip } from './SqlRiskChip';
import { isSqlCancelled, shortCount, useSqlTab } from './useSql';
import { CanvasZoomBar, useCanvasViewport } from './CanvasZoomBar';
import { boundsOfRects, viewTransform } from './canvasViewport';

const CARD_W = 230;
const COL_H = 21;
const MAX_COLS_SHOWN = 14;

export const NO_FACTS: SqlMigrationFacts = { rows: {}, nulls: {}, online: false, metadataDefaults: false };

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0 },
  head: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minHeight: '40px',
    padding: '0 12px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    flexWrap: 'wrap',
  },
  crumb: { fontWeight: tokens.fontWeightSemibold, marginRight: '4px' },
  spacer: { flex: 1 },
  seg: { display: 'inline-flex', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, overflow: 'hidden' },
  segBtn: { borderRadius: 0, minWidth: 0, fontWeight: tokens.fontWeightRegular },
  segOn: { backgroundColor: tokens.colorNeutralBackground1Selected, fontWeight: tokens.fontWeightSemibold },
  banner: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    padding: '8px 14px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorPaletteMarigoldBackground1,
    fontSize: tokens.fontSizeBase200,
  },
  bannerAi: { backgroundColor: tokens.colorBrandBackground2 },
  bannerText: { flex: 1, minWidth: 0 },
  bannerTitle: { fontWeight: tokens.fontWeightSemibold, display: 'block' },
  body: { display: 'flex', flex: 1, minHeight: 0 },
  plan: {
    position: 'relative',
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    touchAction: 'none',
    cursor: 'grab',
    backgroundColor: tokens.colorNeutralBackground2,
    backgroundImage: `radial-gradient(${tokens.colorNeutralStroke2} 1px, transparent 1px)`,
    backgroundSize: '18px 18px',
  },
  planPanning: { cursor: 'grabbing', userSelect: 'none' },
  stage: { position: 'absolute', left: 0, top: 0, transformOrigin: '0 0' },
  lines: { position: 'absolute', left: 0, top: 0, pointerEvents: 'none', overflow: 'visible' },
  card: {
    position: 'absolute',
    width: `${CARD_W}px`,
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow4,
    fontSize: tokens.fontSizeBase200,
    userSelect: 'none',
  },
  cardSel: { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: '1px' },
  cardNew: { ...shorthands.borderColor(tokens.colorPaletteGreenBorder2), ...shorthands.borderStyle('dashed') },
  cardDrop: { opacity: 0.55, ...shorthands.borderStyle('dashed') },
  cardHead: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '6px 8px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    cursor: 'grab',
    fontWeight: tokens.fontWeightSemibold,
    boxShadow: `inset 0 3px 0 ${tokens.colorBrandStroke2}`,
    borderTopLeftRadius: tokens.borderRadiusMedium,
    borderTopRightRadius: tokens.borderRadiusMedium,
  },
  cardName: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  rows: { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular, fontVariantNumeric: 'tabular-nums' },
  col: { display: 'flex', alignItems: 'center', gap: '6px', height: `${COL_H}px`, padding: '0 8px', whiteSpace: 'nowrap' },
  colName: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
  colType: { color: tokens.colorNeutralForeground3, fontFamily: tokens.fontFamilyMonospace, fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '110px' },
  colIcon: { color: tokens.colorNeutralForeground4, flexShrink: 0, display: 'inline-flex' },
  isAdd: { color: tokens.colorPaletteGreenForeground1 },
  isMod: { color: tokens.colorPaletteMarigoldForeground1 },
  isDrop: { color: tokens.colorPaletteRedForeground1, textDecoration: 'line-through' },
  isFail: { color: tokens.colorPaletteRedForeground1, fontWeight: tokens.fontWeightSemibold },
  cardFoot: { padding: '4px 8px', borderTop: `1px solid ${tokens.colorNeutralStroke2}`, color: tokens.colorNeutralForeground3, fontSize: '11px' },
  panel: { width: '360px', flexShrink: 0, borderLeft: `1px solid ${tokens.colorNeutralStroke2}`, overflow: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px', backgroundColor: tokens.colorNeutralBackground1, '& > *': { flexShrink: 0 } },
  panelTitle: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase400 },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  section: { fontSize: '11px', fontWeight: tokens.fontWeightSemibold, textTransform: 'uppercase', letterSpacing: '0.04em', color: tokens.colorNeutralForeground3, marginTop: '6px' },
  grid: { display: 'grid', gridTemplateColumns: 'minmax(70px, 1fr) minmax(80px, 1fr) 34px minmax(60px, 0.8fr) 28px', gap: '4px 6px', alignItems: 'center', fontSize: tokens.fontSizeBase200 },
  gridHead: { color: tokens.colorNeutralForeground3, fontSize: '11px' },
  cellText: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  small: { minWidth: 0, width: '100%' },
  item: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, minHeight: '26px' },
  itemText: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
  error: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
  ticket: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    minHeight: '40px',
    padding: '0 14px',
    borderTop: `1px solid ${tokens.colorBrandStroke2}`,
    backgroundColor: tokens.colorBrandBackground2,
    fontSize: tokens.fontSizeBase200,
    flexWrap: 'wrap',
  },
  ticketTitle: { fontWeight: tokens.fontWeightSemibold, color: tokens.colorBrandForeground2 },
  empty: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: tokens.colorNeutralForeground3, textAlign: 'center', padding: '24px' },
});

const keyOf = (schema: string, name: string): string => `${schema}.${name}`.toLowerCase();

/** A model's tables by name, as findTable compares names (SQL Server ignores case, PostgreSQL doesn't). */
type TableIndex = Map<string, SqlModelTable>;
const indexKey = (engine: SqlEngine, schema: string, name: string): string => (engine === 'sqlserver' ? `${schema}\u0000${name}`.toLowerCase() : `${schema}\u0000${name}`);
function indexOf(model: Model | null): TableIndex {
  const out: TableIndex = new Map();
  if (!model) return out;
  for (const t of model.tables) {
    const k = indexKey(model.engine, t.schema, t.name);
    if (!out.has(k)) out.set(k, t);
  }
  return out;
}
const lookUp = (model: Model | null, index: TableIndex, schema: string, name: string): SqlModelTable | undefined => (model ? index.get(indexKey(model.engine, schema, name)) : undefined);

/** Cards placed in rows, the tables a key points at first, as many per row as fit. */
function layout(model: Model, keep: Record<string, { x: number; y: number }>): Record<string, { x: number; y: number }> {
  const out: Record<string, { x: number; y: number }> = {};
  const perRow = 4;
  let x = 24;
  let y = 24;
  let rowH = 0;
  let i = 0;
  for (const t of model.tables) {
    const k = keyOf(t.schema, t.name);
    if (keep[k]) {
      out[k] = keep[k];
      continue;
    }
    if (i > 0 && i % perRow === 0) {
      x = 24;
      y += rowH + 40;
      rowH = 0;
    }
    out[k] = { x, y };
    rowH = Math.max(rowH, cardHeight(t));
    x += CARD_W + 50;
    i++;
  }
  // New ones after a reading go below what is placed.
  return out;
}

const cardHeight = (t: SqlModelTable): number => 32 + Math.min(t.columns.length, MAX_COLS_SHOWN + 1) * COL_H + 26;

type Source = { kind: 'database' } | { kind: 'empty' } | { kind: 'import'; name: string };

interface Props {
  engine: SqlEngine;
  databases: SqlDatabase[];
  defaultDatabase: string;
  environmentName?: string;
  /** The tab's saved connection (DEV ↔ PROD compares with the others). */
  savedId?: string;
  /** An assistant's proposal to put in the ticket; `at` tells a new one. */
  proposal: (SqlAssistantItem & { taken: number }) | null;
  /** Shown: the Model reads its database the first time it shows. */
  shown: boolean;
  /** A migration was applied: the schema the other views read has changed. */
  onSchemaChange?: () => void;
}

function SqlModelView({ engine, databases, defaultDatabase, environmentName, savedId, proposal, shown, onSchemaChange }: Props) {
  const styles = useStyles();
  const { runOp } = useSqlTab();
  const { report } = useErrors();
  const notify = useNotify();
  const [database, setDatabase] = useState(proposal?.database ?? defaultDatabase);
  const [source, setSource] = useState<Source>({ kind: 'database' });
  const [base, setBase] = useState<Model | null>(null);
  const [edited, setEdited] = useState<Model | null>(null);
  const [loadError, setLoadError] = useState<AppError | null>(null);
  const [reads, setReads] = useState(0);
  const [history, setHistory] = useState<SqlMigrationHistory | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [pos, setPos] = useState<Record<string, { x: number; y: number }>>({});
  const [view, setView] = useState<'plan' | 'script' | 'compare'>('plan');
  // What the risks were read from, for the ticket they were read for.
  const [factsRead, setFactsRead] = useState<{ key: string; facts: SqlMigrationFacts } | null>(null);
  // Changes an assistant proposed, by key: marked in the ticket as its own.
  const [byAssistant, setByAssistant] = useState<Record<string, string>>({});
  const [lastProposal, setLastProposal] = useState<{ client: string; title?: string; request?: string; keys: string[] } | null>(null);
  const [newTable, setNewTable] = useState<{ schema: string; name: string } | null>(null);
  const opened = useRef(false);

  // The database's schema, read when the Model first shows, and again on Read again.
  useEffect(() => {
    if (!shown && !opened.current) return;
    opened.current = true;
    if (source.kind !== 'database') return;
    let live = true;
    runOp(
      { verb: 'Reading model', label: database },
      (opApi) => Promise.all([opApi.sqlModel(database), opApi.sqlMigrationHistory(database).catch(() => null)]),
    ).then(
      ([m, h]) => {
        if (!live) return;
        setLoadError(null);
        setBase(m);
        setEdited(m);
        setHistory(h);
        setPos((p) => layout(m, p));
        setSel((s) => s ?? (m.tables[0] ? keyOf(m.tables[0].schema, m.tables[0].name) : null));
      },
      (err: unknown) => {
        if (!live) return;
        setLoadError(isSqlCancelled(err) ? asAppError(err, 'sqlModel') : report(err, { source: 'sql', message: 'Couldn’t read the model' }));
      },
    );
    return () => {
      live = false;
    };
    // `shown` only starts the first reading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runOp, database, reads, source.kind, report]);

  const changes = useMemo(() => (base && edited ? diffModels(base, edited) : []), [base, edited]);
  const changesKey = useMemo(() => JSON.stringify(changes), [changes]);
  const facts = factsRead?.key === `${database}\u0000${changesKey}` ? factsRead.facts : null;

  // What the risks are read from, a moment after the ticket changes.
  useEffect(() => {
    if (changes.length === 0) return;
    let live = true;
    const key = `${database}\u0000${changesKey}`;
    const t = setTimeout(() => {
      runOp({ verb: 'Checking risks', label: database }, (opApi) => opApi.sqlMigrationFacts(database, changes)).then(
        (f) => live && setFactsRead({ key, facts: f }),
        () => live && setFactsRead({ key, facts: NO_FACTS }),
      );
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // The changes' text says when they changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runOp, database, changesKey]);

  const plan = useMemo(() => planMigration(engine, changes, facts ?? NO_FACTS), [engine, changes, facts]);

  // An assistant's proposal: its changes made on the model, marked as its own.
  const [lastTaken, setLastTaken] = useState<number | null>(null);
  if (proposal && proposal.taken !== lastTaken && edited) {
    setLastTaken(proposal.taken);
    if (proposal.database !== database) {
      // Its database's model first; the proposal is made on it once read.
      setLastTaken(null);
      setBase(null);
      setEdited(null);
      setSource({ kind: 'database' });
      setDatabase(proposal.database);
    } else {
      try {
        const next = applyChanges(edited, proposal.changes ?? []);
        setEdited(next);
        setPos((p) => layout(next, p));
        const keys = (proposal.changes ?? []).map(changeKey);
        setByAssistant((b) => ({ ...b, ...Object.fromEntries(keys.map((k) => [k, proposal.client])) }));
        setLastProposal({ client: proposal.client, ...(proposal.title ? { title: proposal.title } : {}), ...(proposal.request ? { request: proposal.request } : {}), keys });
        const first = proposal.changes?.[0];
        if (first) {
          const t = changeTable(first);
          setSel(keyOf(t.schema, t.table));
        }
        setView('plan');
      } catch (err) {
        report(err, { source: 'sql', message: `${proposal.client}’s migration doesn’t fit the model`, toast: { title: 'The proposal doesn’t fit' } });
      }
    }
  }

  const change = useCallback((fn: (m: Model) => Model) => setEdited((m) => (m ? fn(m) : m)), []);
  const updateTable = useCallback(
    (key: string, fn: (t: SqlModelTable) => SqlModelTable) =>
      change((m) => ({ ...m, tables: m.tables.map((t) => (keyOf(t.schema, t.name) === key ? fn(JSON.parse(JSON.stringify(t)) as SqlModelTable) : t)) })),
    [change],
  );

  const discard = (): void => {
    if (base) setEdited(base);
    setByAssistant({});
    setLastProposal(null);
  };

  const takeBack = (c: SqlModelChange): void => {
    if (!base) return;
    change((m) => revertChange(m, base, c));
    setByAssistant((b) => {
      const next = { ...b };
      delete next[changeKey(c)];
      return next;
    });
  };

  const removeProposal = (): void => {
    if (!lastProposal || !base) return;
    const keys = new Set(lastProposal.keys);
    let m = edited ?? base;
    for (const c of diffModels(base, m)) if (keys.has(changeKey(c))) m = revertChange(m, base, c);
    setEdited(m);
    setByAssistant((b) => Object.fromEntries(Object.entries(b).filter(([k]) => !keys.has(k))));
    notify.done(`${lastProposal.client}’s proposal removed`, 'Nothing was applied.');
    setLastProposal(null);
  };

  const startEmpty = (): void => {
    const m = emptyModel(engine);
    setSource({ kind: 'empty' });
    setBase(m);
    setEdited(m);
    setHistory(null);
    setPos({});
    setSel(null);
    setLoadError(null);
  };

  const importFile = (): void => {
    electronAPI.sqlOpenSqlFile().then(
      (file) => {
        if (!file) return;
        const { model, skipped } = importDdl(engine, file.text);
        const empty = emptyModel(engine);
        setSource({ kind: 'import', name: file.name });
        setBase(empty);
        setEdited(model);
        setHistory(null);
        setPos(layout(model, {}));
        setSel(model.tables[0] ? keyOf(model.tables[0].schema, model.tables[0].name) : null);
        notify.done(`${file.name}: ${model.tables.length} table${model.tables.length === 1 ? '' : 's'} read`, skipped.length ? `${skipped.length} statement${skipped.length === 1 ? '' : 's'} left out (views, data…): the Model reads tables, keys and indexes.` : undefined);
      },
      (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t read the .sql file', toast: { title: 'Couldn’t import it' } }),
    );
  };

  const fromDatabase = (): void => {
    setBase(null);
    setEdited(null);
    setSource({ kind: 'database' });
    setReads((r) => r + 1);
    setByAssistant({});
    setLastProposal(null);
  };

  const copyDdl = (): void => {
    if (!edited) return;
    const all = planMigration(engine, edited.tables.map((t): SqlModelChange => ({ kind: 'addTable', table: t })), NO_FACTS);
    electronAPI.copyText(all.script).then(
      () => notify.done('Copied the model’s DDL'),
      (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t copy the DDL', toast: { title: 'Couldn’t copy' } }),
    );
  };

  const addTable = (): void => {
    if (!newTable || !edited) return;
    const name = newTable.name.trim();
    const schema = newTable.schema.trim() || (engine === 'postgres' ? 'public' : 'dbo');
    if (!name) return;
    if (findTable(edited, schema, name)) {
      notify.done(`${schema}.${name} is already in the model`);
      return;
    }
    const id = engine === 'postgres' ? `${name.toLowerCase()}_id` : `${name}Id`;
    const t: SqlModelTable = {
      schema,
      name,
      columns: [{ name: id, type: engine === 'postgres' ? 'bigint' : 'int', nullable: false, identity: true }],
      primaryKey: { name: objectName(engine, 'pk', name, [id]), columns: [id] },
      indexes: [],
      foreignKeys: [],
    };
    const next = { ...edited, tables: [...edited.tables, t] };
    setEdited(next);
    setPos((p) => layout(next, p));
    setSel(keyOf(schema, name));
    setNewTable(null);
  };

  // ─── The plan: pan/zoom viewport and cards dragged by their head ─────────────────────────────
  // The tables by name, for the base and the edited model: the plan looks them up per card and per key.
  const baseIndex = useMemo(() => indexOf(base), [base]);
  const editedIndex = useMemo(() => indexOf(edited), [edited]);
  const posNow = useRef(pos);
  useLayoutEffect(() => {
    posNow.current = pos;
  }, [pos]);

  // Tables as the plan shows them: the edited ones, and those dropped (from the base) faded.
  const shownTables = useMemo(() => {
    if (!edited) return [];
    const dropped = (base?.tables ?? []).filter((t) => !lookUp(edited, editedIndex, t.schema, t.name)).map((t) => ({ table: t, dropped: true }));
    return [...edited.tables.map((t) => ({ table: t, dropped: false })), ...dropped];
  }, [base, edited, editedIndex]);

  const viewportResetKey = `${database}\u0000${source.kind === 'import' ? source.name : source.kind}\u0000${reads}`;
  const getFitBounds = useCallback(() => {
    const rects = shownTables.map(({ table: t }) => {
      const p = posNow.current[keyOf(t.schema, t.name)] ?? DEFAULT_AT;
      return { x: p.x, y: p.y, width: CARD_W, height: cardHeight(t) };
    });
    return boundsOfRects(rects);
  }, [shownTables]);
  const canStartPan = useCallback((e: ReactPointerEvent<HTMLElement>) => !(e.target as HTMLElement | null)?.closest('[data-card]'), []);
  // A pan moves the stage and the grid on the DOM; the plan (its cards, its panel) renders once, when the drag ends.
  const stageRef = useRef<HTMLDivElement | null>(null);
  const {
    viewportRef: planRef,
    viewportElRef: planElRef,
    view: viewState,
    viewNow,
    panning,
    spaceDown,
    onPointerDown: onPlanPointerDown,
    onKeyDown: onPlanKeyDown,
    zoomIn,
    zoomOut,
    resetZoom,
    fitToView,
  } = useCanvasViewport({
    resetKey: viewportResetKey,
    wheelZoom: 'always',
    canStartPan,
    getFitBounds,
    onBackgroundClick: () => setSel(null),
    onPanFrame: (v) => {
      if (planElRef.current) planElRef.current.style.backgroundPosition = `${v.x}px ${v.y}px`;
      if (stageRef.current) stageRef.current.style.transform = viewTransform(v);
    },
  });

  // The drag's window listeners, removed when it ends or the Model goes.
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endDrag.current?.(), []);
  const startDrag = useCallback(
    (key: string, e: ReactPointerEvent<HTMLDivElement>): void => {
      if (e.button !== 0 || spaceDown) return;
      const p = posNow.current[key];
      if (!p) return;
      e.stopPropagation();
      endDrag.current?.();
      const startX = e.clientX;
      const startY = e.clientY;
      const origin = { x: p.x, y: p.y };
      // One move per frame, whatever the pointer sends: only the dragged card and its lines draw again.
      let frame = 0;
      let at = { x: e.clientX, y: e.clientY };
      const move = (ev: PointerEvent): void => {
        at = { x: ev.clientX, y: ev.clientY };
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          const z = viewNow.current.zoom || 1;
          setPos((old) => ({
            ...old,
            [key]: { x: Math.max(0, origin.x + (at.x - startX) / z), y: Math.max(0, origin.y + (at.y - startY) / z) },
          }));
        });
      };
      const up = (): void => {
        if (frame) cancelAnimationFrame(frame);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        endDrag.current = null;
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      endDrag.current = up;
      setSel(key);
    },
    [spaceDown, viewNow],
  );

  const failing = useMemo(() => new Set(plan.steps.filter((s) => s.risk === 'fail').map((s) => changeKey(s.change))), [plan]);
  // The cards an assistant's change is about.
  const aiCards = useMemo(() => {
    const keys = Object.keys(byAssistant);
    const out = new Set<string>();
    if (keys.length === 0) return out;
    for (const { table: t } of shownTables) if (keys.some((x) => x.includes(`:${t.schema}.${t.name}`))) out.add(keyOf(t.schema, t.name));
    return out;
  }, [byAssistant, shownTables]);

  const canvas = useMemo(() => {
    let w = 800;
    let h = 500;
    for (const { table } of shownTables) {
      const p = pos[keyOf(table.schema, table.name)];
      if (!p) continue;
      w = Math.max(w, p.x + CARD_W + 60);
      h = Math.max(h, p.y + cardHeight(table) + 60);
    }
    return { w, h };
  }, [shownTables, pos]);

  const lines = useMemo(() => {
    const out: { key: string; from: { x: number; y: number }; to: { x: number; y: number }; label: string; fresh: boolean }[] = [];
    if (!edited) return out;
    for (const t of edited.tables) {
      const a = pos[keyOf(t.schema, t.name)];
      if (!a) continue;
      for (const k of t.foreignKeys) {
        const ref = lookUp(edited, editedIndex, k.refSchema, k.refTable);
        const b = ref ? pos[keyOf(ref.schema, ref.name)] : undefined;
        if (!ref || !b) continue;
        const wasKey = base ? lookUp(base, baseIndex, t.schema, t.name)?.foreignKeys.some((x) => x.name === k.name) : false;
        out.push({ key: `${keyOf(t.schema, t.name)}\u0000${k.name}`, from: { x: a.x + CARD_W / 2, y: a.y + 16 }, to: { x: b.x + CARD_W / 2, y: b.y + 16 }, label: `${t.name} → ${ref.name}`, fresh: !wasKey });
      }
    }
    return out;
  }, [edited, base, pos, editedIndex, baseIndex]);

  const selected = sel && edited ? edited.tables.find((t) => keyOf(t.schema, t.name) === sel) : undefined;
  const selectedDropped = sel && base && edited && !selected ? base.tables.find((t) => keyOf(t.schema, t.name) === sel) : undefined;

  const viewBtn = (v: typeof view, label: string) => (
    <Button size="small" appearance="subtle" className={mergeClasses(styles.segBtn, view === v && styles.segOn)} aria-pressed={view === v} onClick={() => setView(v)}>
      {label}
    </Button>
  );

  const tool = history?.tool === 'ef' ? 'EF Core' : history?.tool === 'flyway' ? 'Flyway' : null;
  const lastMigration = history?.entries[history.entries.length - 1]?.id;

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <span className={styles.crumb}>Model</span>
        <SqlDatabaseCombobox
          databases={databases.filter((d) => !d.state)}
          database={database}
          disabled={source.kind !== 'database'}
          onSelect={(name) => {
            if (name === database) return;
            setBase(null);
            setEdited(null);
            setDatabase(name);
            setByAssistant({});
            setLastProposal(null);
          }}
        />
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <Button size="small" appearance="subtle">
              {source.kind === 'database' ? 'Read from the database' : source.kind === 'empty' ? 'A new empty model' : `Imported: ${source.name}`} <ChevronDown12Regular />
            </Button>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<ArrowClockwise16Regular />} onClick={fromDatabase}>
                Read again from the database
              </MenuItem>
              <MenuItem icon={<TableSimple16Regular />} onClick={startEmpty}>
                A new empty model
              </MenuItem>
              <MenuItem icon={<DocumentAdd16Regular />} onClick={importFile}>
                Import a .sql file…
              </MenuItem>
              <MenuDivider />
              <MenuItem icon={<Copy16Regular />} disabled={!edited || edited.tables.length === 0} onClick={copyDdl}>
                Copy the model’s DDL
              </MenuItem>
            </MenuList>
          </MenuPopover>
        </Menu>
        <Button size="small" appearance="subtle" icon={<TableAdd16Regular />} disabled={!edited} onClick={() => setNewTable({ schema: engine === 'postgres' ? 'public' : 'dbo', name: '' })}>
          New table
        </Button>
        <span className={styles.spacer} />
        <span className={styles.seg} role="group" aria-label="View">
          {viewBtn('plan', 'Plan')}
          {viewBtn('script', `Script${changes.length ? ` · ${changes.length}` : ''}`)}
          {viewBtn('compare', 'Compare')}
        </span>
      </div>

      {tool && source.kind === 'database' && (
        <div className={styles.banner} role="note">
          <Info16Regular />
          <span className={styles.bannerText}>
            <span className={styles.bannerTitle}>
              {database} is managed by {tool} migrations
            </span>
            {history!.table.replace(/["[\]]/g, '')} holds {history!.entries.length} {tool === 'EF Core' ? 'migration' : 'version'}
            {history!.entries.length === 1 ? '' : 's'}
            {lastMigration ? `, the last ${lastMigration}` : ''}.{' '}
            {tool === 'EF Core'
              ? 'A change applied here is not in the code: the next migration would undo it, or fail. Save it as a migration (and make it in the code), rather than apply it.'
              : 'A change applied here is not in the repository: Flyway would see a database ahead of its scripts. Save it as the next version, then run it from the workspace.'}
          </span>
        </div>
      )}
      {lastProposal && (
        <div className={mergeClasses(styles.banner, styles.bannerAi)} role="note">
          <Bot16Regular />
          <span className={styles.bannerText}>
            <span className={styles.bannerTitle}>
              {lastProposal.client} proposed {lastProposal.title ? `« ${lastProposal.title} »` : 'a migration'}: {lastProposal.keys.length} change{lastProposal.keys.length === 1 ? '' : 's'} in the ticket
            </span>
            {lastProposal.request ? `Asked: ${lastProposal.request}. ` : ''}Nothing is applied: review each change and its risk, try it, then apply it or save it as a migration.
          </span>
          <Button size="small" onClick={removeProposal}>
            Remove its changes
          </Button>
        </div>
      )}
      {edited?.more ? (
        <div className={styles.banner} role="note">
          <Info16Regular />
          <span className={styles.bannerText}>The Model shows the first {edited.tables.length} tables: {edited.more} more aren’t read. Changes to those go through the console.</span>
        </div>
      ) : null}

      {view === 'plan' && (
        <div className={styles.body}>
          <div
            ref={planRef}
            className={mergeClasses(styles.plan, panning && styles.planPanning)}
            style={{
              backgroundPosition: `${viewState.x}px ${viewState.y}px`,
              backgroundSize: `${18 * viewState.zoom}px ${18 * viewState.zoom}px`,
              ...(viewState.zoom < 0.4 ? { backgroundImage: 'none' } : {}),
            }}
            tabIndex={0}
            aria-label="Database model canvas — arrow keys pan, + / - zoom, 0 fits"
            onPointerDown={onPlanPointerDown}
            onKeyDown={onPlanKeyDown}
          >
            {loadError && !base ? (
              <LoadError size="page" title="Couldn’t read the model" error={loadError} onRetry={() => setReads((r) => r + 1)} />
            ) : !edited ? (
              <div className={styles.empty}>
                <Spinner size="small" label={`Reading ${database}’s tables…`} />
              </div>
            ) : (
              <>
                {edited.tables.length === 0 && shownTables.length === 0 && (
                  <div className={styles.empty}>No table yet: New table, or Import a .sql file.</div>
                )}
                <div
                  ref={stageRef}
                  className={styles.stage}
                  style={{
                    width: canvas.w,
                    height: canvas.h,
                    transform: viewTransform(viewState),
                  }}
                >
                  <svg className={styles.lines} width={canvas.w} height={canvas.h} aria-hidden="true">
                    {lines.map((l, i) => (
                      <KeyLine key={`${l.key}\u0000${i}`} x1={l.from.x} y1={l.from.y} x2={l.to.x} y2={l.to.y} fresh={l.fresh} />
                    ))}
                  </svg>
                  {shownTables.map(({ table: t, dropped }) => {
                    const k = keyOf(t.schema, t.name);
                    return (
                      <ModelCard
                        key={k}
                        id={k}
                        engine={engine}
                        table={t}
                        was={lookUp(base, baseIndex, t.schema, t.name)}
                        hasBase={!!base}
                        dropped={dropped}
                        at={pos[k]}
                        selected={sel === k}
                        ai={aiCards.has(k)}
                        failing={failing}
                        onSelect={setSel}
                        onStartDrag={startDrag}
                      />
                    );
                  })}
                </div>
                <CanvasZoomBar zoom={viewState.zoom} onZoomOut={zoomOut} onZoomIn={zoomIn} onReset={resetZoom} onFit={fitToView} />
              </>
            )}
          </div>
          <aside className={styles.panel} aria-label="The table">
            {selected && edited ? (
              <TablePanel
                engine={engine}
                table={selected}
                was={lookUp(base, baseIndex, selected.schema, selected.name)}
                model={edited}
                onChange={(fn) => updateTable(keyOf(selected.schema, selected.name), fn)}
                onDrop={() => change((m) => ({ ...m, tables: m.tables.filter((t) => t !== selected) }))}
                failing={failing}
              />
            ) : selectedDropped ? (
              <>
                <div className={styles.panelTitle}>
                  <TableSimple16Regular /> {selectedDropped.schema}.{selectedDropped.name}
                </div>
                <div className={styles.muted}>Dropped in the ticket: its rows go with it.</div>
                <Button icon={<ArrowUndo16Regular />} onClick={() => change((m) => ({ ...m, tables: [...m.tables, selectedDropped] }))}>
                  Keep this table
                </Button>
              </>
            ) : (
              <div className={styles.muted}>Pick a table on the plan to change its columns, indexes and keys. Every change goes into the migration ticket, with its risk.</div>
            )}
          </aside>
        </div>
      )}

      {view !== 'plan' && edited && base && (
        <SqlModelScript
          engine={engine}
          database={database}
          view={view}
          changes={changes}
          plan={plan}
          factsRead={facts !== null}
          base={base}
          edited={edited}
          history={history}
          byAssistant={byAssistant}
          environmentName={environmentName}
          savedId={savedId}
          onTakeBack={takeBack}
          onApplied={() => {
            setByAssistant({});
            setLastProposal(null);
            setSource({ kind: 'database' });
            setReads((r) => r + 1);
            setView('plan');
            onSchemaChange?.();
          }}
        />
      )}

      {view === 'plan' && changes.length > 0 && (
        <div className={styles.ticket} role="status">
          <span className={styles.ticketTitle}>
            Migration ticket · {changes.length} change{changes.length === 1 ? '' : 's'}
          </span>
          {RISKS.filter((r) => plan.counts[r]).map((r) => (
            <RiskChip key={r} risk={r} count={plan.counts[r]} />
          ))}
          {!facts && <Spinner size="extra-tiny" label="Reading the risks…" />}
          <span className={styles.spacer} />
          <Button size="small" appearance="subtle" onClick={discard}>
            Discard
          </Button>
          <Button size="small" appearance="primary" onClick={() => setView('script')}>
            Review the script…
          </Button>
        </div>
      )}

      <Dialog open={!!newTable} onOpenChange={(_, d) => !d.open && setNewTable(null)}>
        <DialogSurface style={{ maxWidth: '420px' }}>
          <DialogBody>
            <DialogTitle>New table</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <Field label="Schema">
                <Input value={newTable?.schema ?? ''} onChange={(_, d) => setNewTable((t) => (t ? { ...t, schema: d.value } : t))} />
              </Field>
              <Field label="Name" hint="It starts with a key column; add the others in the panel.">
                <Input autoFocus value={newTable?.name ?? ''} onChange={(_, d) => setNewTable((t) => (t ? { ...t, name: d.value } : t))} onKeyDown={(e) => e.key === 'Enter' && addTable()} />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setNewTable(null)}>Cancel</Button>
              <Button appearance="primary" disabled={!newTable?.name.trim()} onClick={addTable}>
                Add to the model
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}

/** A foreign key's line: drawn again only when its ends move. */
const KeyLine = memo(function KeyLine({ x1, y1, x2, y2, fresh }: { x1: number; y1: number; x2: number; y2: number; fresh: boolean }) {
  return (
    <line
      x1={x1}
      y1={y1}
      x2={x2}
      y2={y2}
      stroke={fresh ? tokens.colorPaletteGreenForeground1 : tokens.colorNeutralStroke1}
      strokeWidth={fresh ? 2 : 1.5}
      strokeDasharray={fresh ? '5 4' : undefined}
    />
  );
});

const DEFAULT_AT = { x: 24, y: 24 };

interface CardProps {
  id: string;
  engine: SqlEngine;
  table: SqlModelTable;
  /** The same table in the base model, when it was there. */
  was: SqlModelTable | undefined;
  hasBase: boolean;
  dropped: boolean;
  at: { x: number; y: number } | undefined;
  selected: boolean;
  ai: boolean;
  failing: Set<string>;
  onSelect: (id: string) => void;
  onStartDrag: (id: string, e: ReactPointerEvent<HTMLDivElement>) => void;
}

/** A table's card on the plan: drawn again only when its own table, place or state changes (a drag draws the dragged one alone). */
const ModelCard = memo(function ModelCard({ id: k, engine, table: t, was, hasBase, dropped, at, selected, ai, failing, onSelect, onStartDrag }: CardProps) {
  const styles = useStyles();
  const p = at ?? DEFAULT_AT;
  const isNew = hasBase && !was;
  const cols = useMemo(() => {
    const columnState = (c: SqlModelColumn): 'add' | 'mod' | 'fail' | '' => {
      const old = was?.columns.find((x) => x.name === c.name);
      if (!was || !old) return 'add';
      if (failing.has(`alterColumn:${t.schema}.${t.name}.${c.name}`) || failing.has(`addColumn:${t.schema}.${t.name}.${c.name}`)) return 'fail';
      return columnChanged(engine, old, c) ? 'mod' : '';
    };
    const removedCols = !dropped && was ? was.columns.filter((c) => !t.columns.some((x) => x.name === c.name)) : [];
    return [...t.columns.map((c) => ({ c, state: dropped ? '' : columnState(c) })), ...removedCols.map((c) => ({ c, state: 'drop' as const }))];
  }, [t, was, dropped, failing, engine]);
  return (
    <div
      data-card=""
      className={mergeClasses(styles.card, selected && styles.cardSel, isNew && styles.cardNew, dropped && styles.cardDrop)}
      style={{ left: p.x, top: p.y, cursor: 'default' }}
      role="button"
      tabIndex={0}
      aria-label={`${t.schema}.${t.name}, ${t.columns.length} columns${dropped ? ', dropped' : isNew ? ', new' : ''}`}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onSelect(k)}
      onClick={() => onSelect(k)}
    >
      <div className={styles.cardHead} onPointerDown={(e) => onStartDrag(k, e)}>
        {ai ? <Bot16Regular /> : <TableSimple16Regular />}
        <span className={mergeClasses(styles.cardName, dropped && styles.isDrop)}>
          {t.schema}.{t.name}
        </span>
        <span className={styles.rows}>{isNew ? 'new' : t.rows !== undefined ? shortCount(t.rows) : ''}</span>
      </div>
      {cols.slice(0, MAX_COLS_SHOWN).map(({ c, state }) => (
        <div key={c.name} className={styles.col}>
          <span className={styles.colIcon}>
            {t.primaryKey?.columns.includes(c.name) ? <Key16Regular /> : t.foreignKeys.some((f) => f.columns.includes(c.name)) ? <Link16Regular /> : null}
          </span>
          <span className={mergeClasses(styles.colName, state === 'add' && styles.isAdd, state === 'mod' && styles.isMod, state === 'drop' && styles.isDrop, state === 'fail' && styles.isFail)}>{c.name}</span>
          <span className={styles.colType}>
            {c.type}
            {c.nullable ? ' ?' : ''}
          </span>
        </div>
      ))}
      {cols.length > MAX_COLS_SHOWN && <div className={styles.col}>+{cols.length - MAX_COLS_SHOWN} more</div>}
      <div className={styles.cardFoot}>
        {t.indexes.length} index{t.indexes.length === 1 ? '' : 'es'} · {t.foreignKeys.length} key{t.foreignKeys.length === 1 ? '' : 's'} out
      </div>
    </div>
  );
});

// ─── The table's panel ──────────────────────────────────────────────────────────────────────

interface PanelProps {
  engine: SqlEngine;
  table: SqlModelTable;
  /** The table as read (absent: new in the ticket). */
  was?: SqlModelTable;
  model: Model;
  onChange: (fn: (t: SqlModelTable) => SqlModelTable) => void;
  onDrop: () => void;
  failing: Set<string>;
}

function TablePanel({ engine, table, was, model, onChange, onDrop, failing }: PanelProps) {
  const styles = useStyles();
  const [adding, setAdding] = useState<{ name: string; type: string; nullable: boolean; default: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ix, setIx] = useState<{ columns: string[]; unique: boolean } | null>(null);
  const [fk, setFk] = useState<{ column: string; ref: string; refColumn: string } | null>(null);
  const removed = was ? was.columns.filter((c) => !table.columns.some((x) => x.name === c.name)) : [];
  const removedIx = was ? was.indexes.filter((i) => !table.indexes.some((x) => x.name === i.name)) : [];
  const removedFk = was ? was.foreignKeys.filter((i) => !table.foreignKeys.some((x) => x.name === i.name)) : [];

  const setColumn = (name: string, patch: Partial<SqlModelColumn>): void => {
    const current = table.columns.find((c) => c.name === name);
    if (!current) return;
    const next = { ...current, ...patch };
    if (patch.default !== undefined && !patch.default.trim()) delete next.default;
    try {
      checkColumn(next);
      setProblem(null);
    } catch (err) {
      setProblem((err as Error).message);
      return;
    }
    onChange((t) => ({ ...t, columns: t.columns.map((c) => (c.name === name ? next : c)) }));
  };

  const addColumn = (): void => {
    if (!adding) return;
    const col: SqlModelColumn = { name: adding.name.trim(), type: adding.type.trim(), nullable: adding.nullable, ...(adding.default.trim() ? { default: adding.default.trim() } : {}) };
    try {
      checkColumn(col);
    } catch (err) {
      setProblem((err as Error).message);
      return;
    }
    if (table.columns.some((c) => c.name.toLowerCase() === col.name.toLowerCase())) {
      setProblem(`${col.name} is already a column of ${table.name}.`);
      return;
    }
    setProblem(null);
    onChange((t) => ({ ...t, columns: [...t.columns, col] }));
    setAdding(null);
  };

  const dropColumn = (name: string): void =>
    onChange((t) => ({
      ...t,
      columns: t.columns.filter((c) => c.name !== name),
      indexes: t.indexes.filter((i) => !i.columns.includes(name) && !(i.include ?? []).includes(name)),
      foreignKeys: t.foreignKeys.filter((k) => !k.columns.includes(name)),
    }));

  const refTables = model.tables.filter((t) => t.primaryKey);
  const refOf = (key: string): SqlModelTable | undefined => model.tables.find((t) => `${t.schema}.${t.name}` === key);

  return (
    <>
      <div className={styles.panelTitle}>
        <TableSimple16Regular /> {table.schema}.{table.name}
      </div>
      <div className={styles.muted}>
        {was ? `${table.rows !== undefined ? `${table.rows.toLocaleString('en-US')} rows · ` : ''}as read from the database` : 'New in the ticket: an empty table.'}
      </div>

      <div className={styles.section}>Columns</div>
      <div className={styles.grid}>
        <span className={styles.gridHead}>Name</span>
        <span className={styles.gridHead}>Type</span>
        <span className={styles.gridHead}>NULL</span>
        <span className={styles.gridHead}>Default</span>
        <span />
        {table.columns.map((c) => {
          const old = was?.columns.find((x) => x.name === c.name);
          const inKey = !!table.primaryKey?.columns.includes(c.name);
          const fail = failing.has(`alterColumn:${table.schema}.${table.name}.${c.name}`) || failing.has(`addColumn:${table.schema}.${table.name}.${c.name}`);
          const nameCls = !old ? styles.isAdd : fail ? styles.isFail : columnChanged(engine, old, c) ? styles.isMod : undefined;
          return (
            <ColumnRow
              key={c.name}
              column={c}
              nameClass={nameCls}
              locked={!!c.computed}
              inKey={inKey}
              onType={(type) => setColumn(c.name, { type })}
              onNull={(nullable) => setColumn(c.name, { nullable })}
              onDefault={(d) => setColumn(c.name, { default: d })}
              onRemove={inKey ? undefined : () => dropColumn(c.name)}
              removeLabel={old ? `Drop ${c.name}` : `Remove ${c.name}`}
            />
          );
        })}
        {removed.map((c) => (
          <RemovedRow key={c.name} name={c.name} type={c.type} onKeep={() => onChange((t) => ({ ...t, columns: [...t.columns, c] }))} />
        ))}
      </div>
      {problem && <div className={styles.error}>{problem}</div>}
      {adding ? (
        <div className={styles.grid}>
          <Input size="small" className={styles.small} placeholder="name" aria-label="New column’s name" autoFocus value={adding.name} onChange={(_, d) => setAdding({ ...adding, name: d.value })} />
          <Input size="small" className={styles.small} placeholder={engine === 'postgres' ? 'text' : 'nvarchar(100)'} aria-label="New column’s type" value={adding.type} onChange={(_, d) => setAdding({ ...adding, type: d.value })} />
          <Checkbox aria-label="May be NULL" checked={adding.nullable} onChange={(_, d) => setAdding({ ...adding, nullable: !!d.checked })} />
          <Input size="small" className={styles.small} placeholder="none" aria-label="New column’s default" value={adding.default} onChange={(_, d) => setAdding({ ...adding, default: d.value })} onKeyDown={(e) => e.key === 'Enter' && addColumn()} />
          <Button size="small" appearance="primary" icon={<Add16Regular />} aria-label="Add the column" disabled={!adding.name.trim() || !adding.type.trim()} onClick={addColumn} />
        </div>
      ) : (
        <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setAdding({ name: '', type: '', nullable: true, default: '' })} style={{ alignSelf: 'flex-start' }}>
          Add a column
        </Button>
      )}

      <div className={styles.section}>Keys and indexes</div>
      {table.primaryKey && (
        <div className={styles.item}>
          <Key16Regular />
          <span className={styles.itemText}>
            {table.primaryKey.name} ({table.primaryKey.columns.join(', ')})
          </span>
        </div>
      )}
      {table.indexes.map((i) => {
        const isNew = !was?.indexes.some((x) => x.name === i.name);
        return (
          <div key={i.name} className={styles.item}>
            <TableSimple16Regular />
            <span className={mergeClasses(styles.itemText, isNew && styles.isAdd)}>
              {i.unique ? 'Unique ' : ''}
              {i.name} ({i.columns.join(', ')}){i.include?.length ? ` INCLUDE (${i.include.join(', ')})` : ''}
            </span>
            <Tooltip relationship="label" content={isNew ? `Remove ${i.name}` : `Drop ${i.name}`}>
              <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => onChange((t) => ({ ...t, indexes: t.indexes.filter((x) => x.name !== i.name) }))} />
            </Tooltip>
          </div>
        );
      })}
      {removedIx.map((i) => (
        <div key={i.name} className={styles.item}>
          <TableSimple16Regular />
          <span className={mergeClasses(styles.itemText, styles.isDrop)}>{i.name}</span>
          <Button size="small" appearance="subtle" icon={<ArrowUndo16Regular />} aria-label={`Keep ${i.name}`} onClick={() => onChange((t) => ({ ...t, indexes: [...t.indexes, i] }))} />
        </div>
      ))}
      {table.foreignKeys.map((k) => {
        const isNew = !was?.foreignKeys.some((x) => x.name === k.name);
        return (
          <div key={k.name} className={styles.item}>
            <Link16Regular />
            <span className={mergeClasses(styles.itemText, isNew && styles.isAdd)}>
              {k.name}: {k.columns.join(', ')} → {k.refSchema}.{k.refTable}
              {k.onDelete ? ` · ON DELETE ${k.onDelete}` : ''}
            </span>
            <Tooltip relationship="label" content={isNew ? `Remove ${k.name}` : `Drop ${k.name}`}>
              <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => onChange((t) => ({ ...t, foreignKeys: t.foreignKeys.filter((x) => x.name !== k.name) }))} />
            </Tooltip>
          </div>
        );
      })}
      {removedFk.map((k) => (
        <div key={k.name} className={styles.item}>
          <Link16Regular />
          <span className={mergeClasses(styles.itemText, styles.isDrop)}>{k.name}</span>
          <Button size="small" appearance="subtle" icon={<ArrowUndo16Regular />} aria-label={`Keep ${k.name}`} onClick={() => onChange((t) => ({ ...t, foreignKeys: [...t.foreignKeys, k] }))} />
        </div>
      ))}

      {ix ? (
        <div className={styles.item} style={{ flexWrap: 'wrap' }}>
          {table.columns.map((c) => (
            <Checkbox
              key={c.name}
              label={c.name}
              checked={ix.columns.includes(c.name)}
              onChange={(_, d) => setIx({ ...ix, columns: d.checked ? [...ix.columns, c.name] : ix.columns.filter((x) => x !== c.name) })}
            />
          ))}
          <Checkbox label="Unique" checked={ix.unique} onChange={(_, d) => setIx({ ...ix, unique: !!d.checked })} />
          <Button
            size="small"
            appearance="primary"
            disabled={ix.columns.length === 0}
            onClick={() => {
              const name = objectName(engine, 'index', table.name, ix.columns);
              if (table.indexes.some((x) => x.name === name)) {
                setProblem(`${name} is already an index of ${table.name}.`);
                return;
              }
              onChange((t) => ({ ...t, indexes: [...t.indexes, { name, columns: ix.columns, unique: ix.unique }] }));
              setIx(null);
            }}
          >
            Add the index
          </Button>
          <Button size="small" onClick={() => setIx(null)}>
            Cancel
          </Button>
        </div>
      ) : fk ? (
        <div className={styles.item} style={{ flexWrap: 'wrap' }}>
          <Select size="small" aria-label="The column" value={fk.column} onChange={(_, d) => setFk({ ...fk, column: d.value })}>
            {table.columns.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </Select>
          →
          <Select
            size="small"
            aria-label="The table it points at"
            value={fk.ref}
            onChange={(_, d) => setFk({ ...fk, ref: d.value, refColumn: refOf(d.value)?.primaryKey?.columns[0] ?? '' })}
          >
            {refTables.map((t) => (
              <option key={`${t.schema}.${t.name}`} value={`${t.schema}.${t.name}`}>
                {t.schema}.{t.name}
              </option>
            ))}
          </Select>
          <Button
            size="small"
            appearance="primary"
            disabled={!fk.column || !fk.ref || !fk.refColumn}
            onClick={() => {
              const ref = refOf(fk.ref);
              if (!ref) return;
              const name = objectName(engine, 'fk', table.name, [fk.column], ref.name);
              if (table.foreignKeys.some((x) => x.name === name)) {
                setProblem(`${name} is already a key of ${table.name}.`);
                return;
              }
              onChange((t) => ({ ...t, foreignKeys: [...t.foreignKeys, { name, columns: [fk.column], refSchema: ref.schema, refTable: ref.name, refColumns: [fk.refColumn] }] }));
              setFk(null);
            }}
          >
            Add the key
          </Button>
          <Button size="small" onClick={() => setFk(null)}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className={styles.item}>
          <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setIx({ columns: [], unique: false })}>
            Index
          </Button>
          <Button
            size="small"
            appearance="subtle"
            icon={<Add16Regular />}
            disabled={refTables.length === 0}
            onClick={() => {
              const first = refTables.find((t) => t !== table) ?? refTables[0];
              setFk({ column: table.columns[0]?.name ?? '', ref: `${first.schema}.${first.name}`, refColumn: first.primaryKey?.columns[0] ?? '' });
            }}
          >
            Foreign key
          </Button>
        </div>
      )}

      <div className={styles.section}>Table</div>
      <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={onDrop} style={{ alignSelf: 'flex-start' }}>
        {was ? `Drop ${table.name}` : `Remove ${table.name} from the model`}
      </Button>
    </>
  );
}

function ColumnRow({
  column,
  nameClass,
  locked,
  inKey,
  onType,
  onNull,
  onDefault,
  onRemove,
  removeLabel,
}: {
  column: SqlModelColumn;
  nameClass?: string;
  locked: boolean;
  inKey: boolean;
  onType: (t: string) => void;
  onNull: (n: boolean) => void;
  onDefault: (d: string) => void;
  onRemove?: () => void;
  removeLabel: string;
}) {
  const styles = useStyles();
  // Typed values are kept here and given to the model when the field is left (or Enter).
  const [type, setType] = useState(column.type);
  const [def, setDef] = useState(column.default ?? '');
  // The model changed it (Discard, a proposal): the fields follow.
  const [seen, setSeen] = useState({ type: column.type, def: column.default ?? '' });
  if (seen.type !== column.type || seen.def !== (column.default ?? '')) {
    setSeen({ type: column.type, def: column.default ?? '' });
    setType(column.type);
    setDef(column.default ?? '');
  }
  return (
    <>
      <span className={mergeClasses(styles.cellText, nameClass)} title={column.name}>
        {column.name}
      </span>
      {locked ? (
        <span className={styles.cellText} title={`Computed: ${column.computed}`}>
          computed
        </span>
      ) : (
        <Input
          size="small"
          className={styles.small}
          aria-label={`Type of ${column.name}`}
          value={type}
          disabled={column.identity}
          onChange={(_, d) => setType(d.value)}
          onBlur={() => type !== column.type && onType(type)}
          onKeyDown={(e) => e.key === 'Enter' && type !== column.type && onType(type)}
        />
      )}
      <Checkbox aria-label={`${column.name} may be NULL`} checked={column.nullable} disabled={locked || inKey} onChange={(_, d) => onNull(!!d.checked)} />
      <Input
        size="small"
        className={styles.small}
        aria-label={`Default of ${column.name}`}
        value={column.identity ? 'identity' : def}
        disabled={locked || column.identity}
        onChange={(_, d) => setDef(d.value)}
        onBlur={() => def !== (column.default ?? '') && onDefault(def)}
        onKeyDown={(e) => e.key === 'Enter' && def !== (column.default ?? '') && onDefault(def)}
      />
      {onRemove ? (
        <Tooltip relationship="label" content={removeLabel}>
          <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={onRemove} />
        </Tooltip>
      ) : (
        <span />
      )}
    </>
  );
}

function RemovedRow({ name, type, onKeep }: { name: string; type: string; onKeep: () => void }) {
  const styles = useStyles();
  return (
    <>
      <span className={mergeClasses(styles.cellText, styles.isDrop)}>{name}</span>
      <span className={mergeClasses(styles.cellText, styles.isDrop)}>{type}</span>
      <span />
      <span className={styles.muted}>dropped</span>
      <Tooltip relationship="label" content={`Keep ${name}`}>
        <Button size="small" appearance="subtle" icon={<ArrowUndo16Regular />} onClick={onKeep} />
      </Tooltip>
    </>
  );
}

export const SqlModel = memo(SqlModelView);
