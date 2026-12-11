// The SQL console (decisions 5A, 6A, 13A): half editor, half results, a grip between them
// (double-click: half and half again). The editor has the connection's dialect and catalog
// (completion through aliases, joins from foreign keys, hover) and the server's word on errors
// before running. The seat belt says, before anything is sent, what the text will do. Reads go
// as in lot 1 (PostgreSQL in a READ ONLY transaction, SQL Server what Ridestack recognizes as a
// read). Where the environment lets the tab change (lot 2), a change runs in a transaction kept
// only if the belt lets it: no UPDATE or DELETE without WHERE, at most 1,000 rows, unless asked
// again; Dry run counts its rows and rolls back. Where the environment has rules for database
// changes (17A), a change opens the PROD dialog: its lights and steps, then Run. Ctrl Enter runs
// the selection or the query at the cursor. Lot 3 (11A): the result's Chart and Statistics tabs; a chart or
// statistics an AI assistant made arrive here with their read, which runs again, as a read.
// Optimize (Ctrl Shift O, « Optimiser une requête SQL avec l'assistant » lot ①): Ridestack's own
// rules on the query's estimated plan, in the Optimize tab; after a read, the plan is read too
// (nothing runs) and a lightbulb shows under a slow result or one that read far more than it gave.
import { lazy, memo, Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Input,
  Menu,
  MenuDivider,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Option,
  Skeleton,
  SkeletonItem,
  Spinner,
  SplitButton,
  Tab,
  TabList,
  Tooltip,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
  type MenuButtonProps,
} from '@fluentui/react-components';
import {
  ArrowUndo16Regular,
  BeakerRegular,
  CheckmarkCircle16Regular,
  Play16Filled,
  ShieldCheckmark16Regular,
  Stop16Filled,
  Warning16Regular,
  DismissCircle16Regular,
  Info16Regular,
  Lightbulb16Regular,
  Wand16Regular,
  ArrowDownload16Regular,
  Save16Regular,
} from '@fluentui/react-icons';
import type { AllowLevel, SqlAssessment, SqlAssistantItem, SqlCatalog, SqlConsent, SqlDatabase, SqlDescribeResult, SqlEngine, SqlModelChange, SqlQueryDraft, SqlResultSet, SqlRunMessage, SqlRunResult, SqlTuneFinding, SqlWorkspacesState } from '../../../shared/types';
import { bulbOf } from '../../../shared/sqlTuneBulb';
import { appTokens } from '../../theme/appTokens';
import { chartFits, suggestSpec } from '../../../shared/sqlChart';
import { beltStop, BELT_ROWS, changeKinds, classifySql, readOnlyRefusal, sqlQueryAt, sqlQueryRanges, writeRefusal, type SqlQueryRange } from '../../../shared/sqlClassify';
import { useTabEnvironment } from '../../hooks/useTabEnvironment';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { useOptionalLogger } from '../../hooks/useLogger';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { electronAPI } from '../../electronApi';
import { CodeEditor, type CodeEditorHandle } from '../CodeEditor';
import { MappedResultGrid } from './SqlResultGrid';
import { JsonCellDialog } from './JsonCellDialog';
import { resultToCsv, resultToJson } from '../../../shared/sqlExport';
import { JSON_SAMPLE_LIMIT, looksLikeJsonDocument, type JsonSample } from '../../../shared/sqlJson';
import { quoteIdent } from '../../../shared/sqlPaging';
import { useSaveFile } from '../../hooks/useSaveFile';
import { SaveQueryDialog } from './SaveQueryDialog';
import { ensureSqlExtension, fileBaseName, suggestQueryFileName } from './querySave';
import { sqlLanguage } from './sqlLanguage';
import { valueMapEditor } from './sqlValueMapEditor';
import { useValueMaps } from './valueMaps';
import { ssmsEditorKeys } from './ssmsKeys';
import { forgetCatalogs, readCatalog } from './sqlCatalogCache';
import { SqlProdPanel } from './SqlProdPanel';
import { useSqlTab, isSqlCancelled } from './useSql';
import type { ChartState } from './SqlChartPane';
import type { OptimizeState } from './SqlOptimizePane';
import { ShortcutKey } from '../ShortcutKey';

// The result's Chart, Statistics and Optimize tabs load when first shown: most queries never open them.
const SqlChartPane = lazy(() => import('./SqlChartPane').then((m) => ({ default: m.SqlChartPane })));
const SqlStatsPane = lazy(() => import('./SqlStatsPane').then((m) => ({ default: m.SqlStatsPane })));
const SqlOptimizePane = lazy(() => import('./SqlOptimizePane').then((m) => ({ default: m.SqlOptimizePane })));

function PaneLoading({ label }: { label: string }) {
  return (
    <Skeleton aria-label={label} style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <SkeletonItem size={28} style={{ width: '40%' }} />
      <SkeletonItem size={16} />
      <SkeletonItem size={16} style={{ width: '70%' }} />
    </Skeleton>
  );
}

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  bar: { display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, flexWrap: 'wrap' },
  db: { minWidth: '160px' },
  belt: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2, minWidth: 0 },
  beltWarn: { color: tokens.colorPaletteMarigoldForeground1 },
  beltStop: { color: tokens.colorPaletteRedForeground1 },
  guard: {
    marginLeft: 'auto',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '22px',
    padding: '0 8px',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorPaletteGreenBorder1}`,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorPaletteGreenForeground1,
    whiteSpace: 'nowrap',
  },
  editor: { minHeight: '80px', padding: '8px 12px 0', display: 'flex', flexDirection: 'column' },
  grip: {
    height: '9px',
    flexShrink: 0,
    cursor: 'row-resize',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    '::after': { content: '""', width: '36px', height: '3px', borderRadius: '2px', backgroundColor: tokens.colorNeutralStroke1 },
    ':hover::after': { backgroundColor: tokens.colorBrandStroke1 },
  },
  results: { flex: 1, minHeight: '80px', display: 'flex', flexDirection: 'column', borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
  // Kept mounted while hidden (Ctrl R): the grid keeps its scroll, filters and widths.
  hidden: { display: 'none' },
  hiddenResults: { display: 'flex', justifyContent: 'center', padding: '2px 12px', borderTop: `1px solid ${tokens.colorNeutralStroke2}`, flexShrink: 0 },
  tabs: { display: 'flex', alignItems: 'center', padding: '0 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  stat: { marginLeft: 'auto', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, paddingRight: '8px' },
  scroller: { flex: 1, minHeight: 0, overflow: 'auto' },
  setHead: { padding: '8px 12px 4px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  msg: { display: 'flex', gap: '8px', padding: '6px 12px', fontSize: tokens.fontSizeBase200, borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, alignItems: 'flex-start' },
  msgErr: { color: tokens.colorPaletteRedForeground1 },
  line: { fontFamily: tokens.fontFamilyMonospace, color: tokens.colorNeutralForeground3, whiteSpace: 'nowrap' },
  errorLink: { padding: '0', height: 'auto', minHeight: 0, minWidth: 0, color: tokens.colorBrandForegroundLink, fontFamily: tokens.fontFamilyMonospace, whiteSpace: 'nowrap', flexShrink: 0, textDecorationLine: 'underline' },
  resultSource: { display: 'flex', gap: '8px', padding: '5px 12px', alignItems: 'center', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  resultDatabase: { color: tokens.colorNeutralForeground2, fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' },
  empty: { padding: '24px 12px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  refused: { margin: '12px', padding: '10px 12px', borderRadius: tokens.borderRadiusMedium, border: `1px solid ${tokens.colorPaletteMarigoldBorder2}`, backgroundColor: tokens.colorPaletteMarigoldBackground1, fontSize: tokens.fontSizeBase200 },
  guardWrite: { border: `1px solid ${tokens.colorPaletteMarigoldBorder2}`, color: tokens.colorPaletteMarigoldForeground1 },
  change: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
    margin: '10px 12px 0',
    padding: '8px 12px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
  },
  changeKept: { ...shorthands.borderColor(tokens.colorPaletteGreenBorder1), backgroundColor: tokens.colorPaletteGreenBackground1 },
  changeDry: { ...shorthands.borderColor(tokens.colorPaletteTealBorderActive), backgroundColor: tokens.colorNeutralBackground2 },
  changeStop: { ...shorthands.borderColor(tokens.colorPaletteMarigoldBorder2), backgroundColor: tokens.colorPaletteMarigoldBackground1 },
  typeName: { width: '180px' },
  bulb: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '6px 12px',
    margin: '10px 12px 4px',
    padding: '8px 12px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${appTokens.attnBorder}`,
    backgroundColor: appTokens.attnBackground,
    color: appTokens.attnForeground,
    fontSize: tokens.fontSizeBase300,
    lineHeight: '18px',
  },
  bulbText: { flex: '1 1 260px', minWidth: 0, color: tokens.colorNeutralForeground1 },
  prodText: {
    margin: 0,
    maxHeight: '160px',
    overflow: 'auto',
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '12px',
    whiteSpace: 'pre-wrap',
  },
});

export interface ConsoleRequest {
  database: string;
  text: string;
  /** When it was asked: a new request replaces the text even when it is the same. */
  at: number;
  /** Run it at once, as a read (a pinned chart, an assistant's chart or statistics). */
  run?: boolean;
  /** The chart to show once it has run (a pinned one). */
  chart?: ChartState;
  /** An assistant's chart or statistics (lot 3): shown once it has run; only its reading when it is shown already. */
  item?: SqlAssistantItem;
  /** A migration file of a workspace (lot 4): run as it is, it counts as "from a migration" for the rules. */
  migration?: { workspaceId: string; path: string; name: string };
}

export interface SqlConsoleProps {
  engine: SqlEngine;
  databases: SqlDatabase[];
  request: ConsoleRequest | null;
  environmentName?: string;
  active: boolean;
  /** On a saved connection: charts can be pinned to its board. */
  canPin: boolean;
  /** An index of Optimize, for the Model's migration ticket (8A). */
  onPropose: (database: string, changes: SqlModelChange[], title: string) => void;
  /** Current query tab title (used as default filename on save). */
  tabTitle?: string;
  serverName: string;
  initialDraft: Omit<SqlQueryDraft, 'id' | 'title'>;
  onDraftChange: (draft: Pick<SqlQueryDraft, 'database' | 'text' | 'dirty'>) => void;
  /** Reports the saved filename back to the query tabs strip. */
  onTabState?: (state: { title: string }) => void;
}

type ResultTab = 'results' | 'chart' | 'stats' | 'messages' | 'optimize';

/** What a request's run shows once it ends. */
interface AfterRun {
  chart?: ChartState;
  tab?: ResultTab;
  stats?: StatsReading;
}

interface StatsReading {
  id: string;
  text: string;
  client: string;
  aggregatesOnly?: boolean;
}

/** The result a chart and the Statistics read: the first one with columns. */
function chartSet(r: SqlRunResult | null): SqlResultSet | null {
  return r?.results.find((s) => s.columns.length > 0) ?? null;
}

/** The chart of a new result: the one shown, while it still fits; else a suggestion from its shape. */
function chartFor(set: SqlResultSet | null, current: ChartState | null): ChartState | null {
  if (!set) return null;
  // Kept while it fits the columns; else start again from the result's shape.
  if (current && current.by !== 'ridestack' && chartFits(current.spec, set.columns, set.rows)) return current;
  const spec = suggestSpec(set.columns, set.rows);
  return spec ? { spec, by: 'ridestack' } : null;
}

/** An offset of a text from its 1-based line and column. */
function offsetOf(text: string, line: number, column = 1): number {
  let offset = 0;
  for (let i = 1; i < line; i++) {
    const newline = text.indexOf('\n', offset);
    if (newline === -1) return text.length;
    offset = newline + 1;
  }
  const newline = text.indexOf('\n', offset);
  return Math.min(offset + Math.max(column - 1, 0), newline === -1 ? text.length : newline);
}

/** The 1-based line of an offset: the line breaks before it, counted where they are rather than by cutting the text up. */
function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < offset; i = text.indexOf('\n', i + 1)) line++;
  return line;
}

interface Execution {
  body: string;
  database: string;
  source?: { document: string; range: SqlQueryRange };
}

function reviewQuery(engine: SqlEngine, level: AllowLevel, body: string) {
  const classified = classifySql(engine, body);
  const kinds = changeKinds(classified);
  const changes = level !== 'read' && (kinds.length > 0 || classified.kind === 'unknown');
  const refusal = body.length > 1_000_000
    ? 'This query is longer than the console can run. Select a smaller part.'
    : changes ? writeRefusal(engine, classified, level) : readOnlyRefusal(engine, classified);
  return { classified, kinds, changes, refusal, stopBefore: changes && !refusal ? beltStop(classified) : null };
}

type Review = ReturnType<typeof reviewQuery>;
type Reviewer = (engine: SqlEngine, level: AllowLevel, body: string) => Review;

/** `reviewQuery` that remembers its last answer: the render, a click on Run and the send after it ask about the same text. */
function makeReviewer(): Reviewer {
  let last: { engine: SqlEngine; level: AllowLevel; body: string; review: Review } | null = null;
  return (engine, level, body) => {
    if (last && last.body === body && last.engine === engine && last.level === level) return last.review;
    const review = reviewQuery(engine, level, body);
    last = { engine, level, body, review };
    return review;
  };
}

/** Over this many characters a text is reviewed a moment after it stops changing: 15 ms at 60 KB, seconds at 600 KB. */
const REVIEW_LATE_CHARS = 20_000;
const REVIEW_LATE_MS = 150;

/**
 * What the belt says of the text the console would run. A statement is reviewed at once; a long
 * one (a script, a selection of everything) keeps the last review a moment while it changes.
 * Running reviews the text itself, so a late review never decides what is sent.
 */
function useReview(review: Reviewer, engine: SqlEngine, level: AllowLevel, body: string): Review {
  const late = body.length > REVIEW_LATE_CHARS;
  const [slow, setSlow] = useState<{ engine: SqlEngine; level: AllowLevel; body: string; review: Review } | null>(null);
  const settled = !!slow && slow.body === body && slow.engine === engine && slow.level === level;
  useEffect(() => {
    if (!late || settled) return;
    const timer = setTimeout(() => setSlow({ engine, level, body, review: review(engine, level, body) }), REVIEW_LATE_MS);
    return () => clearTimeout(timer);
  }, [late, settled, review, engine, level, body]);
  const now = useMemo(() => (late ? null : review(engine, level, body)), [late, review, engine, level, body]);
  return now ?? slow?.review ?? review(engine, level, body);
}

function errorOffset(run: Execution | null, text: string, message: SqlRunMessage): number | null {
  if (!run?.source || run.source.document !== text || !message.line) return null;
  return run.source.range.from + offsetOf(run.body, message.line, message.column);
}

// Memoized: the panels of a tab are siblings, and one's typing or a tab dragged redraws only its own.
export const SqlConsole = memo(function SqlConsole({ engine, databases, request, environmentName, active, canPin, onPropose, tabTitle, serverName, initialDraft, onDraftChange, onTabState }: SqlConsoleProps) {
  const styles = useStyles();
  const { api, server, runOp, trackOp, openActivity } = useSqlTab();
  const [reviewer] = useState(makeReviewer);
  const { report } = useErrors();
  const notify = useNotify();
  const { log } = useOptionalLogger();
  const dark = useResolvedTheme() === 'dark';
  const { rules } = useTabEnvironment();
  const level = rules.allow;
  const [typed, setTyped] = useState('');
  // The environment's rules for database changes (17A): a change then goes through the PROD dialog.
  const [prodOn, setProdOn] = useState(false);
  const [prod, setProd] = useState<{ execution: Execution; consent: SqlConsent; assessment: SqlAssessment | null; refresh: number; dry?: string } | null>(null);
  const [database, setDatabase] = useState(initialDraft.database);
  const [text, setText] = useState(initialDraft.text);
  const [selection, setSelection] = useState({ from: 0, to: 0 });
  const [scriptTarget, setScriptTarget] = useState(false);
  const [read, setRead] = useState<{ database: string; catalog: SqlCatalog } | null>(null);
  const catalog = read?.database === database ? read.catalog : null;
  // The server's last word, for the text it was about: a text changed since shows none.
  const [said, setProblem] = useState<(SqlDescribeResult & { body: string; database: string }) | null>(null);
  const [running, setRunning] = useState<{ id: string; database: string } | null>(null);
  const [slowRun, setSlowRun] = useState<string | null>(null);
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setSlowRun(running.id), 2000);
    return () => clearTimeout(timer);
  }, [running]);
  const [result, setResult] = useState<SqlRunResult | null>(null);
  const [tab, setTab] = useState<ResultTab>('results');
  // A JSON cell of the results opened whole (read only: the console changes nothing in a cell).
  const [jsonCell, setJsonCell] = useState<{ set: number; row: number; column: number; startInBuilder?: boolean } | null>(null);
  const saveFile = useSaveFile();
  const [savedLink, setSavedLink] = useState<{ workspaceId: string; path: string } | null>(null);
  const [savedText, setSavedText] = useState<string | null>(initialDraft.dirty ? null : initialDraft.text);
  const [savePrompt, setSavePrompt] = useState<{ workspaces: SqlWorkspacesState; defaultName: string } | null>(null);
  const [saving, setSaving] = useState(false);
  // The result's chart (lot 3), what was run for it, and an assistant's statistics' reading.
  const [chart, setChart] = useState<ChartState | null>(null);
  const [lastRun, setLastRun] = useState<Execution | null>(null);
  const [statsReading, setStatsReading] = useState<StatsReading | null>(null);
  // A request that runs at once, and what to show once it has run: its chart, its tab, its reading.
  const [autoRun, setAutoRun] = useState<{ at: number; database: string; text: string; then: AfterRun } | null>(null);
  const autoRan = useRef<number | null>(null);
  const [ratio, setRatio] = useState(0.5);
  /** Ctrl R (as SSMS): the results hidden, the editor taking the whole height. A run shows them again. */
  const [resultsHidden, setResultsHidden] = useState(false);
  // Optimize: the last review, of the text it read (a run's own, or one asked with Ctrl Shift O).
  const [optimize, setOptimize] = useState<OptimizeState & { database?: string }>({ status: 'idle' });
  const tuneAsked = useRef(0);
  // The workspace's migration file the text came from (lot 4): it counts as one while the text is the file's.
  const [migration, setMigration] = useState<{ workspaceId: string; path: string; name: string; text: string } | null>(null);
  const editor = useRef<CodeEditorHandle | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  // The results' scroller: the grids draw the rows it shows.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  // The grip's drag: its window listeners, removed when it ends or the console goes.
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endDrag.current?.(), []);

  // A request from the tree or a table ("Query"): its database and text.
  const [lastRequest, setLastRequest] = useState<number | undefined>(undefined);
  if (request && request.at !== lastRequest) {
    setLastRequest(request.at);
    const item = request.item;
    const shown = !!item && (chart?.itemId === item.id || statsReading?.id === item.id);
    if (item && shown) {
      // The assistant's reading of what is shown already: no new run.
      if (item.kind === 'chart' && chart) setChart({ ...chart, reading: item.reading });
      if (item.kind === 'profile') setStatsReading({ id: item.id, text: item.reading ?? '', client: item.client, aggregatesOnly: item.aggregatesOnly });
    } else {
      const body = request.text.replace(/\r\n?/g, '\n');
      setDatabase(request.database);
      setText(body);
      setScriptTarget(!!request.migration);
      setSavedLink(request.migration ? { workspaceId: request.migration.workspaceId, path: request.migration.path } : null);
      setSavedText(body);
      setMigration(request.migration ? { ...request.migration, text: body } : null);
      const then: AfterRun =
        item?.kind === 'chart' && item.spec
          ? { chart: { spec: item.spec, by: 'assistant', client: item.client, request: item.request, itemId: item.id, reading: item.reading, aggregatesOnly: item.aggregatesOnly }, tab: 'chart' }
          : item?.kind === 'profile'
            ? { tab: 'stats', stats: { id: item.id, text: item.reading ?? '', client: item.client, aggregatesOnly: item.aggregatesOnly } }
            : request.chart
              ? { chart: request.chart, tab: 'chart' }
              : {};
      if (request.run || item) setAutoRun({ at: request.at, database: request.database, text: body, then });
    }
  }

  const publishDraft = useEffectEvent(() => onDraftChange({ database, text, dirty: text !== savedText }));
  useEffect(() => publishDraft(), [database, text, savedText]);

  // The catalog, once per database, for IntelliSense: the tab's panels share the one read.
  useEffect(() => {
    let live = true;
    readCatalog(api, database, server).then(
      (c) => live && setRead((r) => (r?.database === database && r.catalog === c ? r : { database, catalog: c })),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, database, server]);
  // Value mappings (10A): the values' labels on hover and in the completion.
  const valueMaps = useValueMaps(api, database);
  const mapExtension = useMemo(() => valueMapEditor(valueMaps, database), [valueMaps, database]);
  const language = useMemo(() => [sqlLanguage(engine, catalog), ssmsEditorKeys, mapExtension], [engine, catalog, mapExtension]);
  useEffect(() => {
    let live = true;
    api.sqlAssess({ kind: 'console', database, text: '' }).then(
      (a) => live && setProdOn(a.on),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, database]);

  const ranges = useMemo(() => sqlQueryRanges(engine, text), [engine, text]);
  const cursorRange = sqlQueryAt(text, ranges, selection.from, selection.to);
  const scriptRange: SqlQueryRange = { from: 0, to: text.length, kind: 'script' };
  const range = scriptTarget ? scriptRange : cursorRange;
  const targetText = range ? text.slice(range.from, range.to) : '';
  const { classified, kinds, changes, refusal, stopBefore } = useReview(reviewer, engine, level, targetText);
  const needName = changes && rules.confirm && !prodOn;

  // The server's word on errors, a moment after typing stops (13A); only for what would be run.
  useEffect(() => {
    if (refusal || !targetText.trim()) return;
    let live = true;
    const t = setTimeout(() => {
      api.sqlDescribe(database, targetText).then(
        (r) => live && setProblem(r.ok ? null : { ...r, body: targetText, database }),
        () => undefined,
      );
    }, 700);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [api, database, targetText, refusal]);

  // Optimize: the plan of `body` read by Ridestack's rules. `quiet`: after a run, the tab stays where it is and a failure says nothing.
  const tune = useCallback(
    (body: string, db: string, ran?: { ms: number; rows: number; atLeast?: boolean }, quiet = false) => {
      const asked = ++tuneAsked.current;
      if (!quiet) {
        setOptimize({ status: 'loading', text: body, database: db });
        setTab('optimize');
      }
      const req = { database: db, text: body, ...(ran ? { ran } : {}) };
      const p = quiet ? api.sqlTune(req) : runOp({ verb: 'Optimizing', label: db }, (opApi) => opApi.sqlTune(req));
      p.then(
        (review) => {
          if (asked !== tuneAsked.current) return;
          setOptimize({ status: 'ready', review, text: body, database: db, ...(ran ? { ran: { ms: ran.ms, rows: ran.rows } } : {}) });
        },
        (err: unknown) => {
          if (asked !== tuneAsked.current) return;
          if (quiet || isSqlCancelled(err)) setOptimize({ status: 'idle' });
          else setOptimize({ status: 'failed', error: err, text: body, database: db });
        },
      );
    },
    [api, runOp],
  );

  // What the last change asked, to ask it again past the seat belt.
  const lastChange = useRef<{ execution: Execution; consent: SqlConsent } | null>(null);

  const send = useCallback(
    (execution: Execution, opts: { dryRun?: boolean; consent?: SqlConsent; readOnly?: boolean; then?: AfterRun } = {}) => {
      if (running) return;
      const { body, database: runDb } = execution;
      const review = reviewer(engine, level, body);
      if (body.length > 1_000_000 || (!opts.readOnly && review.refusal)) return;
      const bodyClass = review.classified;
      // A chart's read (pinned, or an assistant's) always goes as a read: never as a change.
      const write = !opts.readOnly && review.changes;
      const runId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      if (write && prodOn && !opts.consent && !opts.dryRun) {
        // The rules' steps first, in the PROD dialog.
        setProd({ execution, consent: {}, assessment: null, refresh: 0 });
        return;
      }
      const consent: SqlConsent = { ...(opts.consent ?? {}), ...(write && rules.confirm && !prodOn ? { typedName: typed.trim() } : {}) };
      if (write && !opts.dryRun) lastChange.current = { execution, consent };
      setResultsHidden(false);
      setRunning({ id: runId, database: runDb });
      const op = trackOp({
        id: runId,
        verb: opts.dryRun ? 'Dry run' : write ? 'Running change' : 'Running query',
        label: runDb,
        cancel: () => void api.sqlCancel(runId).catch(() => undefined),
      });
      // A read keeps up to 10,000 rows (the chart and the Statistics read them); a change, 1,000.
      const mig = migration && body === migration.text ? { migration: { workspaceId: migration.workspaceId, path: migration.path } } : {};
      api.sqlRun({ database: runDb, text: body, runId, maxRows: write ? 1000 : 10_000, ...(write ? { write: true, consent, ...mig, ...(opts.dryRun ? { dryRun: true } : {}) } : {}) }).then(
        (r) => {
          op.done();
          setResult(r);
          setLastRun(execution);
          const set = chartSet(r);
          const next = opts.then;
          if (next?.chart) setChart(set ? next.chart : null);
          else setChart((c) => chartFor(set, c));
          if (next) setStatsReading(next.stats ?? null);
          setTab((t) => {
            if (next?.tab && set) return next.tab;
            if ((!r.change && r.results.length === 0) || r.messages.some((message) => message.kind === 'error')) return 'messages';
            return (t === 'chart' || t === 'stats') && set ? t : 'results';
          });
          setRunning(null);
          // A read of one query: its plan read too, quietly, for the lightbulb and the Optimize tab.
          const one = !write && !r.refused && r.results.length === 1 && bodyClass.kind === 'read' && bodyClass.statements.length === 1;
          if (one) tune(body, runDb, { ms: r.ms, rows: r.results[0].rowCount, ...(r.results[0].rowCountAtLeast ? { atLeast: true } : {}) }, true);
          if (r.change?.mode === 'applied') {
            setTyped('');
            // The schema may be another now: the next panel or database to read its catalog reads it again.
            forgetCatalogs(api, runDb);
          }
          if (r.change?.mode === 'dryRun' && r.change.dryRunId) {
            const id = r.change.dryRunId;
            setProd((p) => (p && p.execution === execution ? { ...p, consent: { ...p.consent, dryRunId: id }, refresh: p.refresh + 1, dry: `Dry run: ${r.change!.rows.toLocaleString('en-US')} row${r.change!.rows === 1 ? '' : 's'} would change, rolled back.` } : p));
          }
          if (r.change?.mode === 'applied') setProd(null);
        },
        (err: unknown) => {
          op.done();
          report(err, { source: 'sql', message: 'The console couldn’t run it', toast: { title: 'Couldn’t run it' } });
          setRunning(null);
        },
      );
    },
    [api, trackOp, running, report, engine, level, rules.confirm, typed, prodOn, migration, tune, reviewer],
  );

  const executionOf = (target: SqlQueryRange): Execution => ({
    body: text.slice(target.from, target.to),
    database,
    source: { document: text, range: target },
  });
  const execution = range ? executionOf(range) : null;
  const run = (script: boolean): void => {
    setScriptTarget(script);
    const target = script ? scriptRange : cursorRange;
    if (!target) return;
    const query = executionOf(target);
    const review = reviewer(engine, level, query.body);
    if (review.refusal || review.stopBefore || (review.changes && rules.confirm && !prodOn && typed.trim() !== database)) return;
    send(query);
  };
  /** F5 and Ctrl E (as SSMS): the selection when there is one, else the whole script. */
  const runSelectionOrScript = (): void => run(selection.from === selection.to);
  // A request that runs at once (a pinned chart, an assistant's): once its text is in place.
  useEffect(() => {
    if (!autoRun || running || autoRan.current === autoRun.at) return;
    autoRan.current = autoRun.at;
    send({
      body: autoRun.text,
      database: autoRun.database,
      ...(autoRun.text === text ? { source: { document: text, range: { from: 0, to: text.length, kind: 'script' } } } : {}),
    }, { readOnly: true, then: autoRun.then });
  }, [autoRun, running, send, text]);
  const again = (consent: SqlConsent): void => {
    const last = lastChange.current;
    if (last && last.execution.database === database) send(last.execution, { consent: { ...last.consent, ...consent } });
  };

  const stop = (): void => {
    if (running) void api.sqlCancel(running.id).catch(() => undefined);
  };

  // Optimize reads the active target and reuses timings only from that same query and database.
  const optimizeNow = (): void => {
    if (!execution) return;
    const one = result && !result.refused && lastRun?.body === targetText && lastRun.database === database && result.results.length === 1 ? result.results[0] : null;
    tune(targetText, database, one && result ? { ms: result.ms, rows: one.rowCount, ...(one.rowCountAtLeast ? { atLeast: true } : {}) } : undefined);
  };
  const mute = (f: { rule: SqlTuneFinding['rule']; table?: string }, muted: boolean): void => {
    if (optimize.status !== 'ready') return;
    const { review, text: body, database: db, ran } = optimize;
    api.sqlTuneMute(review.fingerprint, f.rule, f.table, muted).then(
      () => tune(body, db ?? database, ran, true),
      (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t mute the rule', toast: { title: 'Couldn’t mute the rule' } }),
    );
  };
  const handleTextChange = (next: string): void => {
    if (next === text) return;
    setText(next);
    setScriptTarget(false);
  };

  const openSavePrompt = useCallback(async () => {
    const defaultName = suggestQueryFileName({ currentTitle: tabTitle, database, text });
    let state: SqlWorkspacesState = { open: [], recents: [] };
    try {
      state = await electronAPI.wsState();
    } catch {
      // Fall back to direct file dialog if workspace state cannot be read.
    }
    if (state.open.length > 0) {
      setSavePrompt({ workspaces: state, defaultName });
      return;
    }
    setSaving(true);
    try {
      const res = await electronAPI.showSaveDialog(ensureSqlExtension(defaultName), text);
      if (res.canceled || !res.filePath) return;
      const name = fileBaseName(res.filePath);
      log({ level: 'success', source: 'app', message: `Saved query to ${name}`, detail: res.filePath });
      notify.done(`Saved ${name}`);
      setSavedLink(null);
      setSavedText(text);
      onTabState?.({ title: name });
    } catch (e) {
      report(e, { source: 'app', message: 'Couldn’t save the query', toast: { title: 'Couldn’t save it' } });
    } finally {
      setSaving(false);
    }
  }, [tabTitle, database, text, log, notify, onTabState, report]);

  const saveQuery = useCallback(
    async (saveAs = false) => {
      if (saving) return;
      if (!saveAs && savedLink) {
        setSaving(true);
        try {
          await electronAPI.wsSaveFile(savedLink.workspaceId, savedLink.path, text);
          setSavedText(text);
          notify.done(`Saved ${savedLink.path}`);
          return;
        } catch (e) {
          const code = e && typeof e === 'object' && 'code' in e ? (e as { code?: string }).code : undefined;
          if (code === 'refused') {
            report(e, { source: 'sql', message: 'Couldn’t save the query', toast: { title: 'Couldn’t save it' } });
            return;
          }
          setSavedLink(null);
        } finally {
          setSaving(false);
        }
      }
      await openSavePrompt();
    },
    [saving, savedLink, text, notify, report, openSavePrompt],
  );

  // The console's keys, SSMS's among them, wherever the focus is in the console (not in a dialog it
  // opened: React brings a portal's keys here too). Caught before the editor, whose Ctrl D and Ctrl L
  // they replace, and before the window, whose Ctrl R would reload the page.
  const onKeys = (e: ReactKeyboardEvent): void => {
    if (!(e.target instanceof Node) || !box.current?.contains(e.target)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const plain = ctrl && !e.shiftKey && !e.altKey;
    let act: (() => void) | null = null;
    if (ctrl && e.shiftKey && !e.altKey && key === 'o') act = optimizeNow;
    else if (plain && key === 'l') act = optimizeNow;
    else if ((e.key === 'F5' && !ctrl && !e.shiftKey && !e.altKey) || (plain && key === 'e')) act = runSelectionOrScript;
    // Alt Break; Ctrl Break comes as Cancel.
    else if ((e.key === 'Pause' && e.altKey) || e.key === 'Cancel') act = stop;
    else if (plain && key === 'r') act = () => setResultsHidden((h) => !h);
    else if (plain && key === 'd') act = () => {
      setResultsHidden(false);
      setTab('results');
    };
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  };

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 's') return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return;
      e.preventDefault();
      e.stopPropagation();
      void saveQuery(e.shiftKey);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, saveQuery]);

  useEffect(() => {
    if (active) editor.current?.focus();
  }, [active]);

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const el = box.current;
    if (!el) return;
    endDrag.current?.();
    const rect = el.getBoundingClientRect();
    // One update per frame, whatever the pointer sends.
    let frame = 0;
    let y = e.clientY;
    const move = (ev: PointerEvent): void => {
      y = ev.clientY;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setRatio(Math.min(0.85, Math.max(0.15, (y - rect.top) / rect.height)));
      });
    };
    const up = (): void => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      endDrag.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    endDrag.current = up;
    e.preventDefault();
  };

  // The seat belt: what the text will do, said before it is sent.
  const writes = classified.statements.filter((s) => s.kind === 'write');
  const tables = classified.tables.slice(0, 4).join(', ') + (classified.tables.length > 4 ? '…' : '');
  const belt = refusal
    ? { tone: 'stop' as const, text: refusal }
    : stopBefore
      ? { tone: 'stop' as const, text: `${stopBefore.text} The seat belt stops it: add a WHERE, or run it anyway.` }
      : changes
        ? {
            tone: 'warn' as const,
            text: `Changes${tables ? ` ${tables}` : ''} · ${kinds.map((k) => k.toUpperCase()).join(', ') || 'unknown'} · in one transaction, ${prodOn ? `under ${environmentName ?? 'the environment'}’s rules` : `kept up to ${BELT_ROWS.toLocaleString('en-US')} rows`}`,
          }
    : writes.length > 0
      ? { tone: 'warn' as const, text: `${writes.map((w) => w.verb).join(', ')}: PostgreSQL will refuse it in this read-only transaction.` }
      : classified.statements.length === 0
        ? { tone: 'ok' as const, text: 'Nothing to run.' }
        : { tone: 'ok' as const, text: `Reads${tables ? ` ${tables}` : ''} · ${classified.statements.length} statement${classified.statements.length > 1 ? 's' : ''}` };
  const problem = range && !refusal && said?.body === targetText && said.database === database ? said : null;
  const runError = result?.messages.find((message) => message.kind === 'error' && message.line);
  const runErrorOffset = runError ? errorOffset(lastRun, text, runError) : null;
  const error = runError && runErrorOffset !== null
    ? { offset: runErrorOffset, message: runError.text }
    : range && problem?.line
      ? { offset: range.from + offsetOf(targetText, problem.line, problem.column), message: problem.message ?? 'Error' }
      : null;

  const scopeLabel = range?.kind === 'script' ? 'Script' : range?.kind === 'batch' ? 'Batch' : range?.kind === 'selection' ? 'Selection' : 'Statement';
  const scopeLines = range && range.kind !== 'script'
    ? { first: lineAt(text, range.from), last: lineAt(text, Math.max(range.from, range.to - 1)) }
    : null;

  const sets = useMemo(() => result?.results ?? [], [result]);
  /** A result set saved as CSV or JSON: the rows the console kept (all of them unless it says it cut some). */
  const exportSet = (k: number, format: 'csv' | 'json'): void => {
    const s = sets[k];
    if (!s) return;
    const content = format === 'csv' ? resultToCsv(s.columns, s.rows) : resultToJson(s.columns, s.rows);
    const name = `${lastRun?.database || 'result'}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}${sets.length > 1 ? `-${k + 1}` : ''}.${format}`;
    void saveFile(name, content, `${s.rows.length.toLocaleString('en-US')} rows as ${format.toUpperCase()}`);
  };
  const openJson = useMemo(() => sets.map((_, k) => (row: number, column: number, startInBuilder?: boolean) => setJsonCell({ set: k, row, column, startInBuilder })), [sets]);
  const opened = jsonCell ? sets[jsonCell.set] : undefined;
  const openedValue = opened?.rows[jsonCell!.row]?.[jsonCell!.column];
  const jsonSamples = useMemo(() => {
    if (engine !== 'sqlserver' || !opened || !jsonCell) return [];
    const samples: JsonSample[] = [];
    const cut = new Set(opened.cut?.filter(([, column]) => column === jsonCell.column).map(([row]) => row));
    for (const [row, cells] of opened.rows.entries()) {
      const value = cells[jsonCell.column];
      if (row !== jsonCell.row && !cut.has(row) && looksLikeJsonDocument(value)) samples.push({ label: `Row ${row + 1}`, text: value });
      if (samples.length === JSON_SAMPLE_LIMIT - 1) break;
    }
    return samples;
  }, [engine, opened, jsonCell]);
  const rows = sets.reduce((n, s) => n + s.rowCount, 0);
  // The server was stopped once nothing more could be kept: the count is a floor.
  const atLeast = sets.some((s) => s.rowCountAtLeast) ? '≥ ' : '';
  const errors = result?.messages.filter((m) => m.kind === 'error').length ?? 0;
  // The lightbulb (1A): a slow result, or a plan that read far more than it gave, for the query that ran.
  const ranSet = result && !result.refused && result.results.length === 1 ? result.results[0] : null;
  const lastReview = lastRun && optimize.status === 'ready' && optimize.text === lastRun.body && optimize.database === lastRun.database ? optimize.review : null;
  const bulb = result && ranSet && lastRun ? bulbOf(lastReview, { ms: result.ms, rows: ranSet.rowCount }) : null;

  return (
    <div className={styles.root} ref={box} onKeyDownCapture={onKeys}>
      <div className={styles.bar}>
        <Dropdown className={styles.db} size="small" value={database} selectedOptions={[database]} onOptionSelect={(_, d) => d.optionValue && setDatabase(d.optionValue)} aria-label="Database">
          {databases
            .filter((d) => !d.state)
            .map((d) => (
              <Option key={d.name} value={d.name}>
                {d.name}
              </Option>
            ))}
        </Dropdown>
        {running ? (
          <>
            <Tooltip relationship="description" content="Alt Break · stop the query">
              <Button size="small" icon={<Stop16Filled />} onClick={stop}>
                Stop
                <ShortcutKey keys="Alt Break" />
              </Button>
            </Tooltip>
            {slowRun === running.id && (
              <Button size="small" onClick={async () => {
                const id = await api.sqlRunningSession(running.id).catch(() => null);
                openActivity({ database: running.database, id: id ?? undefined });
              }}>View blocking sessions</Button>
            )}
          </>
        ) : (
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              {(trigger: MenuButtonProps) => (
                <SplitButton
                  size="small"
                  appearance="primary"
                  icon={<Play16Filled />}
                  menuButton={{ ...trigger, 'aria-label': 'Run options' }}
                  primaryActionButton={{
                    disabled: !!refusal || !!stopBefore || (needName && typed.trim() !== database),
                    title: scriptTarget ? 'Ctrl Shift Enter · run the whole script' : 'Ctrl Enter · run the selection or query at the cursor',
                    onClick: () => run(scriptTarget),
                  }}
                >
                  {scriptTarget ? 'Run script' : range?.kind === 'selection' ? 'Run selection' : range?.kind === 'batch' ? 'Run batch' : 'Run query'}
                  {/* F5 runs the selection, else the script: the button's own key when it does the same. */}
                  <ShortcutKey keys={scriptTarget ? (selection.from === selection.to ? 'F5' : 'Ctrl Shift ↵') : range?.kind === 'selection' ? 'F5' : 'Ctrl ↵'} />
                </SplitButton>
              )}
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem onClick={() => run(false)} secondaryContent="Ctrl Enter">Run at cursor or selection</MenuItem>
                <MenuItem onClick={() => run(true)} secondaryContent="Ctrl Shift Enter">Run entire script</MenuItem>
                <MenuItem onClick={runSelectionOrScript} secondaryContent="F5 · Ctrl E">Run selection, else the script</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
        )}
        <Tooltip relationship="description" content="Ctrl L or Ctrl Shift O · Ridestack’s rules read the query’s estimated plan: nothing runs, nothing is sent">
          <Button size="small" icon={<Wand16Regular />} disabled={!execution || optimize.status === 'loading'} onClick={optimizeNow}>
            Optimize
            <ShortcutKey keys="Ctrl L" />
          </Button>
        </Tooltip>
        <Tooltip
          relationship="description"
          content={savedLink ? `Ctrl S · Save ${savedLink.path} (Ctrl Shift S: Save as…)` : 'Ctrl S · Save to open workspace or folder'}
        >
          <Button size="small" icon={<Save16Regular />} disabled={saving} onClick={() => void saveQuery(false)}>
            Save
            <ShortcutKey keys="Ctrl S" />
          </Button>
        </Tooltip>
        {savedLink && (
          <Button size="small" appearance="subtle" disabled={saving} onClick={() => void saveQuery(true)}>
            Save as…
          </Button>
        )}
        {changes && !running && execution && (
          <Tooltip relationship="description" content="Runs it in a transaction, counts the rows it changes, and rolls it back">
            <Button size="small" icon={<BeakerRegular />} disabled={!!refusal} onClick={() => send(execution, { dryRun: true, ...(stopBefore ? { consent: { beltOverride: true } } : {}) })}>
              Dry run
            </Button>
          </Tooltip>
        )}
        {stopBefore && !running && !refusal && execution && (
          <Button size="small" appearance="subtle" disabled={needName && typed.trim() !== database} onClick={() => send(execution, prodOn ? {} : { consent: { beltOverride: true } })}>
            Run it anyway
          </Button>
        )}
        {needName && !refusal && (
          <Input size="small" className={styles.typeName} value={typed} onChange={(_, d) => setTyped(d.value)} placeholder={`Type ${database} to run`} aria-label={`Type ${database} to run a change`} />
        )}
        {migration && (
          <span className={styles.belt} title={migration.text === text ? `${migration.path}, as read from the workspace: the rules count it as from a migration` : 'Changed since it came from the workspace: it runs as typed'}>
            {migration.text === text ? `From ${migration.name}` : `${migration.name}, changed`}
          </span>
        )}
        <span className={mergeClasses(styles.belt, belt.tone === 'warn' && styles.beltWarn, belt.tone === 'stop' && styles.beltStop)} role="status">
          {belt.tone === 'ok' ? <ShieldCheckmark16Regular /> : <Warning16Regular />}
          {range && <strong>{scopeLabel}{scopeLines && (scopeLines.first === scopeLines.last ? ` · line ${scopeLines.first}` : ` · lines ${scopeLines.first}–${scopeLines.last}`)}</strong>}
          {belt.text}
        </span>
        <Tooltip
          relationship="description"
          content={
            level !== 'read'
              ? `Reads go as reads. A change runs in a transaction kept only if the seat belt lets it: a WHERE, at most ${BELT_ROWS.toLocaleString('en-US')} rows (ask again for more). ${level === 'messages' ? 'This environment lets the tab change rows only.' : ''}`
              : engine === 'postgres'
                ? 'Every run is a READ ONLY transaction, rolled back after: PostgreSQL itself refuses any change.'
                : 'SQL Server has no read-only session: Ridestack sends only what it recognizes as a read, and anything it can’t tell counts as a change. A login that only reads is the real guard.'
          }
        >
          <span className={mergeClasses(styles.guard, level !== 'read' && styles.guardWrite)}>
            <ShieldCheckmark16Regular />
            {level === 'read' ? 'Reads only' : level === 'messages' ? 'Changes rows' : 'Changes'}
            {environmentName ? ` · ${environmentName}` : ''}
          </span>
        </Tooltip>
      </div>
      <div className={styles.editor} style={resultsHidden ? { flex: 1, paddingBottom: '8px' } : { height: `${ratio * 100}%` }}>
        <div style={{ flex: 1, minHeight: 0 }}>
          <CodeEditor
            value={text}
            onChange={handleTextChange}
            json={false}
            language={language}
            dark={dark}
            ariaLabel="SQL"
            error={error}
            handleRef={editor}
            onRun={() => run(false)}
            onRunScript={() => run(true)}
            onSelectionChange={(next, moved) => {
              setSelection(next);
              if (moved) setScriptTarget(false);
            }}
            queryRange={range?.kind === 'selection' ? null : range}
            onSave={() => void saveQuery(false)}
            onSaveAs={() => void saveQuery(true)}
          />
        </div>
      </div>
      {resultsHidden ? (
        <div className={styles.hiddenResults}>
          <Button size="small" appearance="subtle" onClick={() => setResultsHidden(false)}>
            Show results · Ctrl R
          </Button>
        </div>
      ) : (
        <div className={styles.grip} role="separator" aria-orientation="horizontal" aria-label="Resize the editor" onPointerDown={startDrag} onDoubleClick={() => setRatio(0.5)} />
      )}
      <div className={mergeClasses(styles.results, resultsHidden && styles.hidden)}>
        {jsonCell && opened && typeof openedValue === 'string' && (
          <JsonCellDialog
            column={opened.columns[jsonCell.column]?.name || `column ${jsonCell.column + 1}`}
            type={opened.columns[jsonCell.column]?.type}
            value={openedValue}
            where={`${sets.length > 1 ? `Result ${jsonCell.set + 1}, row` : 'Row'} ${jsonCell.row + 1}`}
            readOnlyWhy="A query's result is read only: change it in the table's Data tab, or with an UPDATE."
            startInBuilder={jsonCell.startInBuilder}
            builder={engine === 'sqlserver' ? {
              expression: quoteIdent('sqlserver', opened.columns[jsonCell.column]?.name || 'json_column'),
              samples: jsonSamples, applyLabel: 'Insert expression',
              onApply: (sql) => { setJsonCell(null); editor.current?.insert(sql); },
            } : undefined}
            onClose={() => setJsonCell(null)}
          />
        )}
        <div className={styles.tabs}>
          <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as ResultTab)}>
            <Tab value="results">Results{sets.length > 1 ? ` (${sets.length})` : ''}</Tab>
            <Tab value="chart">Chart</Tab>
            <Tab value="stats">Statistics</Tab>
            <Tab value="messages">Messages{errors ? ` · ${errors} error${errors > 1 ? 's' : ''}` : ''}</Tab>
            <Tab value="optimize" icon={<Wand16Regular />}>
              Optimize{optimize.status === 'ready' && optimize.review.findings.length ? ` · ${optimize.review.findings.length}` : ''}
            </Tab>
          </TabList>
          <span className={styles.stat}>
            {running ? (
              <Spinner size="extra-tiny" label="Running…" labelPosition="after" />
            ) : result && !result.refused ? (
              `${atLeast}${rows.toLocaleString('en-US')} row${rows === 1 ? '' : 's'} · ${result.ms} ms${result.cancelled ? ' · stopped' : ''}`
            ) : (
              ''
            )}
          </span>
          {tab === 'results' && sets.some((s) => s.columns.length > 0) && (
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <Button size="small" appearance="subtle" icon={<ArrowDownload16Regular />}>
                  Export
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {sets.map((s, k) =>
                    s.columns.length === 0 ? null : (
                      <span key={k}>
                        {k > 0 && <MenuDivider />}
                        <MenuItem onClick={() => exportSet(k, 'csv')}>{sets.length > 1 ? `Result ${k + 1} as CSV…` : 'As CSV…'}</MenuItem>
                        <MenuItem onClick={() => exportSet(k, 'json')}>{sets.length > 1 ? `Result ${k + 1} as JSON…` : 'As JSON…'}</MenuItem>
                      </span>
                    ),
                  )}
                </MenuList>
              </MenuPopover>
            </Menu>
          )}
        </div>
        {lastRun && tab !== 'optimize' && (
          <div className={styles.resultSource} title={lastRun.body}>
            <span>Executed on</span>
            <span className={styles.resultDatabase}>{serverName} / {lastRun.database}{environmentName ? ` · ${environmentName}` : ''}</span>
          </div>
        )}
        <div className={styles.scroller} ref={setScroller}>
          {result?.change && tab === 'results' && <ChangeLine result={result} onAgain={again} />}
          {tab === 'results' && bulb && (
            <div className={styles.bulb} role="status">
              <Lightbulb16Regular />
              <span className={styles.bulbText}>{bulb.text}</span>
              <Button size="small" icon={<Wand16Regular />} onClick={() => (lastReview ? setTab('optimize') : lastRun && tune(lastRun.body, lastRun.database))}>
                Optimize
              </Button>
            </div>
          )}
          {tab === 'optimize' ? (
            <Suspense fallback={<PaneLoading label="Loading Optimize" />}>
              <SqlOptimizePane engine={engine} state={optimize} stale={optimize.status === 'ready' && (optimize.database !== database || !text.includes(optimize.text.trim()))} onOptimize={optimizeNow} onMute={mute} onPropose={onPropose} />
            </Suspense>
          ) : result?.refused ? (
            <div className={styles.refused}>{result.refused}</div>
          ) : tab === 'chart' ? (
            <Suspense fallback={<PaneLoading label="Loading the chart" />}>
              <SqlChartPane set={chartSet(result)} chart={chart} onChange={setChart} database={lastRun?.database ?? database} sql={lastRun?.body ?? ''} dark={dark} canPin={canPin} />
            </Suspense>
          ) : tab === 'stats' ? (
            <Suspense fallback={<PaneLoading label="Loading the statistics" />}>
              <SqlStatsPane set={chartSet(result)} dark={dark} reading={statsReading?.text ? statsReading : null} />
            </Suspense>
          ) : tab === 'results' ? (
            sets.length === 0 ? (
              result?.change ? null : <div className={styles.empty}>{result ? 'No rows came back.' : 'Run a query with Ctrl Enter, or F5.'}</div>
            ) : (
              sets.map((s, k) => (
                <div key={k}>
                  {sets.length > 1 && (
                    <div className={styles.setHead}>
                      Result {k + 1} · {s.rowCountAtLeast ? '≥ ' : ''}{s.rowCount.toLocaleString('en-US')} rows{s.truncated ? ` (first ${s.rows.length.toLocaleString('en-US')} shown)` : ''}
                    </div>
                  )}
                  <MappedResultGrid api={api} database={lastRun?.database ?? database} sql={lastRun?.body ?? ''} single={sets.length === 1} set={s} scroller={scroller} onOpenJson={openJson[k]} jsonBuilder={engine === 'sqlserver'} />
                  {s.truncated && sets.length === 1 && <div className={styles.setHead}>The first {s.rows.length.toLocaleString('en-US')} of {s.rowCountAtLeast ? 'at least ' : ''}{s.rowCount.toLocaleString('en-US')} rows are shown{s.truncatedBy === 'budget' ? ': the run kept as much as it could hold' : ''}.</div>}
                </div>
              ))
            )
          ) : (result?.messages.length ?? 0) === 0 ? (
            <div className={styles.empty}>{result ? 'No message.' : 'Messages and errors of the server show here.'}</div>
          ) : (
            result!.messages.map((m, i) => {
              const offset = errorOffset(lastRun, text, m);
              const source = lastRun?.source;
              const line = m.line && lastRun && source ? lineAt(source.document, source.range.from + offsetOf(lastRun.body, m.line, m.column)) : m.line;
              return (
                <div key={i} className={mergeClasses(styles.msg, m.kind === 'error' && styles.msgErr)}>
                  {m.kind === 'error' ? <DismissCircle16Regular /> : <Info16Regular />}
                  {m.kind === 'error' && offset !== null && line ? (
                    <Button size="small" appearance="transparent" className={styles.errorLink} aria-label={`Go to line ${line}`} onClick={() => editor.current?.revealPosition(offset)}>Line {line}</Button>
                  ) : line && <span className={styles.line}>Line {line}</span>}
                  <span>{m.text}</span>
                </div>
              );
            })
          )}
        </div>
      </div>
      {savePrompt && (
        <SaveQueryDialog
          text={text}
          defaultName={savePrompt.defaultName}
          workspaces={savePrompt.workspaces}
          onClose={() => setSavePrompt(null)}
          onSaved={(target) => {
            setSavedLink(target.workspace ?? null);
            setSavedText(text);
            onTabState?.({ title: target.fileName });
          }}
        />
      )}
      {prod && (
        <Dialog open onOpenChange={(_, d) => !d.open && !running && setProd(null)}>
          <DialogSurface style={{ maxWidth: '720px' }}>
            <DialogBody>
              <DialogTitle>Run on {prod.execution.database}{environmentName ? ` · ${environmentName}` : ''}</DialogTitle>
              <DialogContent>
                <pre className={styles.prodText} aria-label="The statement">{prod.execution.body.trim()}</pre>
                {prod.dry && <div className={styles.empty} style={{ padding: '6px 0', textAlign: 'left' }}>{prod.dry}</div>}
                <SqlProdPanel
                  req={{ kind: 'console', database: prod.execution.database, text: prod.execution.body, ...(migration && prod.execution.body === migration.text ? { migration: { workspaceId: migration.workspaceId, path: migration.path } } : {}) }}
                  consent={prod.consent}
                  onConsent={(c) => setProd((p) => (p ? { ...p, consent: c } : p))}
                  onAssessment={(a) => setProd((p) => (p ? { ...p, assessment: a } : p))}
                  refresh={prod.refresh}
                />
              </DialogContent>
              <DialogActions>
                <Button appearance="secondary" disabled={!!running} onClick={() => setProd(null)}>
                  Close
                </Button>
                <Button icon={<BeakerRegular />} disabled={!!running} onClick={() => send(prod.execution, { dryRun: true, consent: prod.consent })}>
                  Dry run
                </Button>
                <Button
                  appearance="primary"
                  disabled={!!running || prod.assessment?.verdict !== 'go'}
                  onClick={() => send(prod.execution, { consent: { ...prod.consent, beltOverride: true } })}
                >
                  Run on {prod.execution.database}
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
    </div>
  );
});

/** What a change did: kept, tried and rolled back, or stopped by the seat belt (with the way past it). */
function ChangeLine({ result, onAgain }: { result: SqlRunResult; onAgain: (consent: SqlConsent) => void }) {
  const styles = useStyles();
  const c = result.change!;
  const n = (x: number): string => `${x.toLocaleString('en-US')} row${x === 1 ? '' : 's'}`;
  if (c.mode === 'applied') {
    return (
      <div className={mergeClasses(styles.change, styles.changeKept)} role="status">
        <CheckmarkCircle16Regular />
        <strong>{n(c.rows)} changed</strong> · kept, in one transaction · {c.ms} ms
      </div>
    );
  }
  if (c.mode === 'dryRun') {
    return (
      <div className={mergeClasses(styles.change, styles.changeDry)} role="status">
        <ArrowUndo16Regular />
        <strong>Dry run: {n(c.rows)} would change</strong> · rolled back in {c.ms} ms
      </div>
    );
  }
  const stop = c.stop;
  return (
    <div className={mergeClasses(styles.change, styles.changeStop)} role="status">
      <Warning16Regular />
      <span>{stop?.text ?? 'Nothing was kept.'}</span>
      {stop?.overridable && stop.kind === 'rows' && stop.rows !== undefined && (
        <Button size="small" onClick={() => onAgain({ allowRows: stop.rows })}>
          Let {n(stop.rows)} through
        </Button>
      )}
      {stop?.overridable && stop.kind === 'noWhere' && (
        <Button size="small" onClick={() => onAgain({ beltOverride: true })}>
          Run it anyway
        </Button>
      )}
    </div>
  );
}
