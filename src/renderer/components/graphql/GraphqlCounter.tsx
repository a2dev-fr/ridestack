// The counter (design canvas « Ridestack — Module GraphQL », decisions 1A, 2A, 9A, 18A, 23A, lot ①):
// one text, read as a ticket or written as text, side by side or one over the other. The
// switcher Ticket · Text · Map always goes to a view, never hides one (click, Alt 1 2 3); Ctrl E
// goes back to the view before, at the same spot (the line or row in focus lands at the same
// height); Shift+click (Alt Shift n) brings a view beside; Ctrl Shift E (Ctrl \) shows the current
// one alone and the pair again. The badges say what each view holds, a blue dot what changed
// there unseen. The text is the truth: a ticket gesture is a small transaction of the editor,
// so Ctrl Z undoes it from either view. Below: the variables, then the answer.
// Lot ②: the arguments in forms, the cost gauge and its stalactites (11A), the rules panel of a
// change (10A: the name, the reason, Rehearse on DEV), the receipt; Run on ▾ a twin under its own
// rules (19A); Copy as ▾ (cURL, PowerShell, fetch, C#) and Save (14A); without the ticket on screen
// the text keeps its margin boxes, its ghost lines, « At the caret » and a line to open the ticket.
// Lot ③: a subscription is listened to in Live (Listen, Ctrl Enter, 12A); the files of an Upload
// variable are chosen in main's dialog and sent by the multipart spec; the parts of @defer and
// @stream show as they arrive.
// Lot ④: Map, the third view (the query's line plan, Line · Network, 3A), and the views laid out
// (1A): 1 · 2 · 3 places, Layout ▾ (how they stand, four presets and the user's own, saved by
// name), the space between them dragged, a header dragged onto another view to swap them, a
// double-click alone and back. The full switch (18A): a tab hovered 450 ms shows a live peek of its
// view; Shift+click or a tab dragged to an edge brings it beside, dragged onto a view puts it in its
// place; Esc comes back from « alone »; a narrow counter folds into the switcher what doesn't fit
// (two under 1,100 px, one under 760 px), its badges quiet under 900 px; on a phone the tabs go
// down under the thumb, a swipe goes from view to view and a long press shows the peek.
import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  Badge,
  Button,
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
  MenuGroup,
  MenuGroupHeader,
  MenuItem,
  MenuItemCheckbox,
  MenuList,
  MenuPopover,
  MenuTrigger,
  SplitButton,
  ToggleButton,
  Tooltip,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
  type MenuButtonProps,
} from '@fluentui/react-components';
import {
  ArrowHookUpLeft16Regular,
  ArrowMinimize16Regular,
  Checkmark16Regular,
  Map16Regular,
  Maximize16Regular,
  LayoutColumnThree16Regular,
  Attach16Regular,
  Dismiss12Regular,
  Live16Regular,
  Copy16Regular,
  Save16Regular,
  ArrowSwap16Regular,
  ChevronDown12Regular,
  ChevronRight12Regular,
  LayoutColumnTwo16Regular,
  Play16Filled,
  Stop16Regular,
  TextAlignLeft16Regular,
  TicketDiagonal16Regular,
} from '@fluentui/react-icons';
import { Kind, type GraphQLSchema, type OperationDefinitionNode } from 'graphql';
import type { GraphqlApiInfo, GraphqlFilePick, GraphqlPart, GraphqlRunRequest, GraphqlRunResult, GraphqlTabRules, GraphqlTwin } from '../../../shared/types';
import {
  addFieldEdit,
  applyChanges,
  caretInfo,
  checkVariables,
  fieldMarks,
  ghostLines,
  inlineFragmentEdit,
  rootFieldsOf,
  operationAt,
  operationNode,
  operationsOf,
  parseDocument,
  prettify,
  removeFieldEdit,
  ticketOf,
  type OperationInfo,
  type TextChange,
} from '../../../shared/gqlDocument';
import { connectionCount, mergePages, nextPageVariables, pagingPlan, tableOf, verdictOf, type PageText, type PagingPlan } from '../../../shared/gqlResult';
import { COPY_FORMATS, copyAs, looksLikeRequest, parsePastedRequest, type CopyFormat } from '../../../shared/gqlPaste';
import { assessGql } from '../../../shared/gqlRules';
import { costOf } from '../../../shared/gqlCost';
import { argFormsOf, idSlots, idsOfLookup, objectLookup, setArgumentEdit } from '../../../shared/gqlArgs';
import { environmentWordOf } from '../../../shared/gqlTwins';
import {
  ARRANGEMENTS,
  PRESETS,
  alone,
  applyPreset,
  back,
  backTarget,
  beside,
  canRestore,
  capOf,
  checkLayouts,
  currentSignature,
  dropTarget,
  goTo,
  gridOf,
  hideView,
  layoutOf,
  layoutToSave,
  placeAt,
  presetSignature,
  restoreViews,
  setArrangement,
  setPlaces,
  setSplit as setViewSplit,
  VIEW_ORDER,
  type LayoutPreset,
  type ViewId,
  type ViewState,
} from '../../../shared/gqlViews';
import { lineBadge, linePlan } from '../../../shared/gqlLine';
import { gatewayPlanOf } from '../../../shared/gqlNetwork';
import { refusedFields } from '../../../shared/gqlSchemaDiff';
import { parseJsonText } from '../../../shared/jsonText';
import { resultToCsv, resultToJson } from '../../../shared/sqlExport';
import type { RootKind } from '../../../shared/gqlSchema';
import { AppError } from '../../../shared/errors';
import { electronAPI } from '../../electronApi';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { useSaveFile } from '../../hooks/useSaveFile';
import { useAllowed } from '../../hooks/useTabEnvironment';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { track } from '../../telemetry';
import { CodeEditor } from '../CodeEditor';
import { GraphqlEditor, type GraphqlEditorHandle, type TextHelpers } from './GraphqlEditor';
import { Stalactites } from './GraphqlCost';
import { GraphqlRulesPanel, type RehearsalPick } from './GraphqlRulesPanel';
import { GraphqlTicket, type TicketHandle } from './GraphqlTicket';
import { GraphqlMap, type MapHandle } from './GraphqlMap';
import { GraphqlResults, type ShownResult } from './GraphqlResults';
import type { GraphqlApi } from './useGraphql';
import { rememberDocument, type PendingOperation } from './pending';
import { useGqlEvents } from './useLive';
import { uploadPath, uploadSlots, type UploadSlot } from '../../../shared/gqlUpload';
import { mergeIncremental } from '../../../shared/gqlIncremental';
import { ShortcutKey } from '../ShortcutKey';

/** "1 argument", "3 arguments". */
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0 },
  bar: { display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 10px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, flexWrap: 'wrap', backgroundColor: tokens.colorNeutralBackground1 },
  switcher: { display: 'inline-flex', padding: '2px', gap: '2px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3 },
  tab: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '26px',
    padding: '0 10px',
    border: 'none',
    borderRadius: tokens.borderRadiusSmall,
    background: 'transparent',
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    ':disabled': { cursor: 'default', color: tokens.colorNeutralForegroundDisabled },
  },
  tabShown: { backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, boxShadow: tokens.shadow2 },
  tabCurrent: { fontWeight: tokens.fontWeightSemibold, color: tokens.colorBrandForeground1 },
  badge: { fontSize: '11px', color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  badgeError: { color: tokens.colorPaletteRedForeground1 },
  dot: { position: 'absolute', top: '3px', right: '3px', width: '6px', height: '6px', borderRadius: '50%', backgroundColor: tokens.colorBrandBackground },
  sep: { width: '1px', height: '20px', backgroundColor: tokens.colorNeutralStroke2, margin: '0 2px' },
  spacer: { flex: 1 },
  split: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  stage: { flex: 1, minHeight: '160px', display: 'grid', position: 'relative', overflow: 'hidden' },
  pane: { minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', ...shorthands.border('1px', 'solid', 'transparent'), position: 'relative' },
  paneCurrent: { ...shorthands.borderColor(tokens.colorNeutralStroke2) },
  paneDrop: { ...shorthands.borderColor(tokens.colorCompoundBrandStroke), backgroundColor: tokens.colorBrandBackground2 },
  paneHead: { display: 'flex', alignItems: 'center', gap: '6px', height: '26px', padding: '0 4px 0 10px', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', color: tokens.colorNeutralForeground3, userSelect: 'none', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, cursor: 'grab' },
  paneHeadBtn: { minWidth: '24px', height: '22px', padding: '0' },
  splitter: { position: 'absolute', zIndex: 2, backgroundColor: 'transparent', ':hover': { backgroundColor: tokens.colorNeutralStroke2 } },
  splitterV: { top: 0, bottom: 0, width: '6px', marginLeft: '-3px', cursor: 'col-resize' },
  splitterH: { left: 0, right: 0, height: '6px', marginTop: '-3px', cursor: 'row-resize' },
  dropBand: { position: 'absolute', top: 0, bottom: 0, width: '30%', maxWidth: '220px', zIndex: 3, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: tokens.colorBrandBackground2, ...shorthands.border('2px', 'dashed', tokens.colorCompoundBrandStroke), color: tokens.colorBrandForeground1, fontSize: tokens.fontSizeBase200, pointerEvents: 'none' },
  places: { display: 'inline-flex', gap: '1px' },
  placeBtn: { minWidth: '26px', padding: '0 4px' },
  peek: { position: 'fixed', zIndex: 1000, width: '420px', height: '260px', overflow: 'hidden', borderRadius: tokens.borderRadiusLarge, boxShadow: tokens.shadow28, backgroundColor: tokens.colorNeutralBackground1, ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke1), display: 'flex', flexDirection: 'column', pointerEvents: 'none' },
  peekHead: { padding: '4px 10px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, flexShrink: 0 },
  peekBody: { flex: 1, overflow: 'hidden', position: 'relative' },
  bottomBar: { flexShrink: 0, display: 'flex', justifyContent: 'center', padding: '6px', borderTop: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2 },
  folded: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  paneBody: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '0' },
  textBody: { flex: 1, minHeight: 0, padding: '6px', display: 'flex', flexDirection: 'column' },
  vars: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '6px 10px', borderTop: `1px solid ${tokens.colorNeutralStroke3}` },
  varsHead: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  varsEditor: { height: '96px' },
  problem: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
  handle: { height: '6px', cursor: 'row-resize', backgroundColor: tokens.colorNeutralBackground3, borderTop: `1px solid ${tokens.colorNeutralStroke3}`, borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, flexShrink: 0 },
  results: { minHeight: '120px', display: 'flex', flexDirection: 'column' },
  backChip: { fontSize: tokens.fontSizeBase200 },
  lens: { display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 8px 4px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, flexWrap: 'wrap' },
  caret: { display: 'flex', alignItems: 'baseline', gap: '8px', padding: '4px 8px', borderTop: `1px solid ${tokens.colorNeutralStroke3}`, fontSize: tokens.fontSizeBase200, minWidth: 0 },
  caretPath: { fontFamily: tokens.fontFamilyMonospace, color: tokens.colorNeutralForeground1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  caretDesc: { color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
});

/** A twin to rehearse on: DEV, or a test-looking environment or label, never PROD (main checks the same). */
export function isDevTwin(t: GraphqlTwin): boolean {
  if (t.environment?.id === 'prod') return false;
  if (t.environment?.id === 'dev') return true;
  const word = environmentWordOf(`${t.environment?.name ?? ''} ${t.label}`);
  return !!word && ['dev', 'develop', 'development', 'test', 'tst', 'qa', 'local', 'sandbox', 'int', 'integration'].includes(word);
}

/** Sets a value deep in a variable of the variables' JSON ("input" › "orderId"). */
function setVariablePath(json: string, variable: string, path: readonly string[], value: unknown): string {
  let vars: Record<string, unknown> = {};
  try {
    const v = json.trim() ? (JSON.parse(json) as unknown) : {};
    if (v && typeof v === 'object' && !Array.isArray(v)) vars = v as Record<string, unknown>;
  } catch {
    vars = {};
  }
  if (!path.length) return JSON.stringify({ ...vars, [variable]: value }, null, 2);
  const root = vars[variable] && typeof vars[variable] === 'object' ? structuredClone(vars[variable] as Record<string, unknown>) : {};
  let at: Record<string, unknown> = root;
  path.slice(0, -1).forEach((k) => {
    at[k] = at[k] && typeof at[k] === 'object' ? at[k] : {};
    at = at[k] as Record<string, unknown>;
  });
  at[path[path.length - 1]] = value;
  return JSON.stringify({ ...vars, [variable]: root }, null, 2);
}

const VIEW_NAMES: Record<ViewId, string> = { ticket: 'Ticket', text: 'Text', map: 'Map' };
const VIEW_ICONS: Record<ViewId, ReactElement> = { ticket: <TicketDiagonal16Regular />, text: <TextAlignLeft16Regular />, map: <Map16Regular /> };
const VIEW_THE: Record<ViewId, string> = { ticket: 'the ticket', text: 'the text', map: 'the map' };
const AVAILABLE: readonly ViewId[] = VIEW_ORDER;
const VIEWS_KEY = 'ridestack.graphql.views';
/** The user's own layouts, for every connection (1A). */
const LAYOUTS_KEY = 'ridestack.graphql.layouts';
/** The peek on hover, on unless turned off in Layout. */
const PEEK_KEY = 'ridestack.graphql.peek';
const PEEK_MS = 450;
const LONG_PRESS_MS = 500;
/** Under this width the tabs' badges go quiet; under PHONE_BELOW, the tabs go down under the thumb. */
const QUIET_BELOW = 900;
const PHONE_BELOW = 600;
const SPLIT_KEY = 'ridestack.graphql.split';
/** Load all pages stops past this many objects. */
const PAGE_BUDGET = 1000;

export interface CounterHandle {
  /** Puts a root field in the operation (the sidebar's +, the schema search's Alt Enter). */
  addRootField: (kind: RootKind, field: string) => void;
  run: () => void;
  prettify: () => void;
  copyCurl: () => void;
  focus: () => void;
  /** A saved operation, a line of the history, a workspace's file: its text replaces the counter's (one undo). */
  openOperation: (op: { query: string; variables?: string; operationName?: string }) => void;
  /** The text at the counter now (Send to Claude Code). */
  currentText: () => string;
}

interface Props {
  api: GraphqlApi;
  schema: GraphQLSchema | null;
  info: GraphqlApiInfo | null;
  /** The tab's name: what a mutation's confirmation asks for when the operation has none. */
  apiName: string;
  active: boolean;
  initial?: PendingOperation;
  /** The saved connection: its text is remembered (memory only) for the next time its tab opens. */
  docKey?: string;
  onOpenType: (type: string, field?: string) => void;
  /** The rules the tab runs under and its twins (lot ②). */
  tab: GraphqlTabRules | null;
  /** A run ended: the history has a new line. */
  onRan: () => void;
  /** Save (Ctrl S): the operation into the connection's saved ones. */
  onSave: (op: { name: string; query: string; variables?: string }) => Promise<void>;
  /** Run on ▾ › Twins of this API… */
  onDeclareTwins: () => void;
  /** The tab's session (its incremental parts come by it). */
  sessionId: string;
  /** A subscription listened to: it opens in Live (lot ③). */
  onListen: (req: { query: string; variables: string; operationName?: string; name: string }) => void;
  /** Live, trace and persisted queries… (Open the trace without a tool declared). */
  onOpenSettings: () => void;
  /** Lot ④: the fields the API refused in an answer ("Cannot query field"), marked on a borrowed schema. */
  onRefused?: (fields: string[]) => void;
}

/** The variables as checked: each Upload variable given a stand-in, its file going apart. */
function withUploadStandIns(json: string, slots: readonly UploadSlot[], files: Record<string, GraphqlFilePick>): string {
  if (!slots.length) return json;
  let o: Record<string, unknown> = {};
  try {
    const v = json.trim() ? (JSON.parse(json) as unknown) : {};
    if (v && typeof v === 'object' && !Array.isArray(v)) o = { ...(v as Record<string, unknown>) };
  } catch {
    return json;
  }
  for (const slot of slots) {
    if (slot.list) {
      const n = Object.keys(files).filter((k) => k.startsWith(`variables.${slot.variable}.`)).length;
      if (n) o[slot.variable] = Array.from({ length: n }, () => 'file');
    } else if (files[uploadPath(slot)]) o[slot.variable] = 'file';
  }
  return JSON.stringify(o);
}

function loadLayouts(): LayoutPreset[] {
  try {
    return checkLayouts(JSON.parse(localStorage.getItem(LAYOUTS_KEY) ?? 'null'));
  } catch {
    return [];
  }
}

function loadViews(): ViewState {
  try {
    return restoreViews(JSON.parse(localStorage.getItem(VIEWS_KEY) ?? 'null'), AVAILABLE);
  } catch {
    return restoreViews(null, AVAILABLE);
  }
}

function modalOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]') !== null;
}

const START = 'query {\n  __typename\n}\n';

export const GraphqlCounter = forwardRef<CounterHandle, Props>(function GraphqlCounter({ api, schema, info, active, initial, docKey, onOpenType, tab, onRan, onSave, onDeclareTwins, sessionId, onListen, onOpenSettings, onRefused }, ref) {
  const styles = useStyles();
  const dark = useResolvedTheme() === 'dark';
  const { report } = useErrors();
  const notify = useNotify();
  const saveFile = useSaveFile();
  const allowed = useAllowed();
  const [text, setText] = useState(() => initial?.query ?? '');
  const [variables, setVariables] = useState(() => initial?.variables ?? '');
  const [chosenOp, setChosenOp] = useState<string | undefined>(initial?.operationName);
  const [caret, setCaret] = useState(0);
  const [views, setViews] = useState<ViewState>(loadViews);
  const [version, setVersion] = useState(0);
  const [seen, setSeen] = useState<Record<ViewId, number>>({ ticket: 0, text: 0, map: 0 });
  const [result, setResult] = useState<ShownResult | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [paging, setPaging] = useState<{ page: number; objects: number; budget: number } | null>(null);
  const [varProblems, setVarProblems] = useState<string[]>([]);
  // Folded unless asked, or the operation needs them, or they hold something.
  const [varsOpen, setVarsOpen] = useState<boolean | null>(null);
  // The rules panel (10A): the reason and the name typed; a twin chosen with Run on ▾ (19A).
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [target, setTarget] = useState<GraphqlTwin | null>(null);
  // A run held back (rules, a name, a file) says so as a warning that stays, one per counter, gone once a run leaves.
  const heldKey = `gql-held-${useId()}`;
  const [costOpen, setCostOpen] = useState(false);
  const [pick, setPick] = useState<RehearsalPick | null>(null);
  const [rehearsed, setRehearsed] = useState<{ key: string; connection: string } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [split, setSplit] = useState(() => Number(localStorage.getItem(SPLIT_KEY)) || 0.55);
  // Lot ③: the files chosen, by their place in the variables; an incremental answer's parts so far.
  const [files, setFiles] = useState<Record<string, GraphqlFilePick>>({});
  const runningRef = useRef<string | null>(null);
  const partsRef = useRef<GraphqlPart[]>([]);
  const editor = useRef<GraphqlEditorHandle | null>(null);
  const ticketHandle = useRef<TicketHandle | null>(null);
  const stopPages = useRef(false);
  const root = useRef<HTMLDivElement | null>(null);
  const mapHandle = useRef<MapHandle | null>(null);
  // ── Lot ④: how many views fit, the layouts, the peek, the drags ──
  const [width, setWidth] = useState(1280);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((es) => {
      const w = es[0]?.contentRect.width;
      if (w) setWidth(Math.round(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const cap = capOf(width);
  const phone = width < PHONE_BELOW;
  const quiet = width < QUIET_BELOW;
  const L = layoutOf(views, cap);
  const visKey = L.vis.join(',');
  const [mine, setMine] = useState<LayoutPreset[]>(loadLayouts);
  const [peekOn, setPeekOn] = useState(() => localStorage.getItem(PEEK_KEY) !== 'off');
  const [peek, setPeek] = useState<{ view: ViewId; left: number; top: number } | null>(null);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressed = useRef(false);
  const [drag, setDrag] = useState<{ view: ViewId; kind: 'tab' | 'pane' } | null>(null);
  const [drop, setDrop] = useState<ReturnType<typeof dropTarget>>(null);
  const [layoutName, setLayoutName] = useState<string | null>(null);
  const [wantNetwork, setWantNetwork] = useState(0);
  const stage = useRef<HTMLDivElement | null>(null);
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);

  useEffect(() => {
    localStorage.setItem(VIEWS_KEY, JSON.stringify(views));
  }, [views]);
  useEffect(() => {
    localStorage.setItem(LAYOUTS_KEY, JSON.stringify(mine));
  }, [mine]);
  useEffect(() => {
    localStorage.setItem(PEEK_KEY, peekOn ? 'on' : 'off');
  }, [peekOn]);

  // The text and variables, kept for the next time this connection's tab opens.
  const docNow = useRef({ text, variables });
  useEffect(() => {
    docNow.current = { text, variables };
  }, [text, variables]);
  useEffect(() => {
    if (!docKey) return;
    return () => rememberDocument(docKey, { query: docNow.current.text, variables: docNow.current.variables });
  }, [docKey]);

  // ── The document, read ──
  const parsed = useMemo(() => parseDocument(text), [text]);
  const ops = useMemo(() => (parsed.ok ? operationsOf(parsed.doc, text) : []), [parsed, text]);
  const op = useMemo(() => (chosenOp ? ops.find((o) => o.name === chosenOp) : undefined) ?? operationAt(ops, caret), [ops, chosenOp, caret]);
  const ticket = useMemo(() => (schema && parsed.ok && op ? ticketOf(schema, parsed.doc, text, op) : null), [schema, parsed, text, op]);
  const parseError = text.trim() && !parsed.ok ? parsed.error : null;
  const declared = useMemo(() => {
    const node = parsed.ok && op ? operationNode(parsed.doc, op.name) ?? parsed.doc.definitions.find((d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION && d.loc?.start === op.start) : undefined;
    const defs = node?.variableDefinitions ?? [];
    return { total: defs.length, required: defs.filter((d) => d.type.kind === Kind.NON_NULL_TYPE && !d.defaultValue).length };
  }, [parsed, op]);
  const varsShown = varsOpen ?? (declared.required > 0 || !!variables.trim() || varProblems.length > 0);
  const slots = useMemo(() => (parsed.ok && op ? uploadSlots(schema, parsed.doc, op.name) : []), [schema, parsed, op]);
  const slotFiles = useMemo(() => Object.entries(files).filter(([k]) => slots.some((sl) => k === uploadPath(sl) || (sl.list && k.startsWith(`variables.${sl.variable}.`)))), [files, slots]);

  // @defer / @stream: the parts of the run in progress, merged as they come.
  useGqlEvents(sessionId, (e) => {
    if (e.kind !== 'part' || e.runId !== runningRef.current) return;
    partsRef.current = [...partsRef.current, e.part];
    const merged = mergeIncremental(partsRef.current);
    const textNow = JSON.stringify(merged.answer);
    const rootNode = parseJsonText(textNow);
    const startedAt = Date.now() - e.part.ms;
    setResult({
      run: { exchangeId: e.runId, operationKind: op?.kind ?? 'query', status: 200, statusText: '', contentType: 'multipart/mixed', headers: [], requestHeaders: [], text: textNow, bytes: partsRef.current.reduce((n, x) => n + x.bytes, 0), timing: { startedAt, headersMs: 0, totalMs: e.part.ms, serverTiming: [] }, parts: partsRef.current },
      text: textNow,
      root: rootNode,
      verdict: verdictOf(200, 'application/json', textNow, rootNode),
      table: tableOf(textNow, rootNode),
      plan: null,
      pages: 1,
      objects: 0,
      receiving: true,
    });
  });

  const chooseFile = useCallback(
    async (path: string) => {
      try {
        const f = await api.gqlPickFile();
        if (f) setFiles((x) => ({ ...x, [path]: f }));
      } catch (err) {
        report(err, { source: 'graphql', message: 'Couldn’t take the file', toast: { title: 'Couldn’t take the file' } });
      }
    },
    [api, report],
  );

  // ── Lot ②: the cost, the rules ──
  const estimate = useMemo(() => (schema && parsed.ok && op ? costOf(schema, parsed.doc, op.name, variables) : null), [schema, parsed, op, variables]);
  const rootFields = useMemo(() => (parsed.ok && op ? rootFieldsOf(parsed.doc, op.name ?? (ops.length === 1 ? undefined : '')) : []), [parsed, op, ops.length]);
  const devTwin = useMemo(() => tab?.twins.find((t) => !t.suggested && isDevTwin(t)) ?? tab?.twins.find(isDevTwin), [tab]);
  // What this operation's rehearsal is keyed by here: the text of the operation and its name.
  const rehearsalKey = op ? `${op.name ?? ''}\n${text.slice(op.start, op.end)}` : '';
  const onTarget = target ?? null;
  const assessment = useMemo(() => {
    if (!op || !tab) return null;
    const rules = onTarget ? onTarget.rules : tab.rules;
    const confirm = onTarget ? onTarget.confirm : tab.confirm;
    return assessGql(
      rules,
      { kind: op.kind, rootFields, nodes: estimate ? estimate.nodes : null, unbounded: estimate?.unbounded.length ?? 0, ...((onTarget?.savedId ?? tab.savedId) ? { connection: onTarget?.savedId ?? tab.savedId } : {}), ...(op.name ? { operationName: op.name } : {}) },
      { reason, typed, rehearsed: !onTarget && rehearsed?.key === rehearsalKey ? { connection: rehearsed.connection, at: 0 } : null, devTwin: onTarget ? null : (devTwin?.label ?? null), confirm },
    );
  }, [op, tab, onTarget, rootFields, estimate, reason, typed, rehearsed, rehearsalKey, devTwin]);
  const panelShown = !!assessment && !!op && op.kind !== 'subscription' && (assessment.change || assessment.verdict !== 'go' || !!assessment.needs.name || !!onTarget);

  // A view not on screen whose content changed gets the blue dot until it is seen.
  useEffect(() => {
    setSeen((s) => {
      const next = { ...s };
      for (const v of visKey.split(',') as ViewId[]) next[v] = version;
      return next.ticket === s.ticket && next.text === s.text && next.map === s.map ? s : next;
    });
  }, [visKey, version]);

  const onTextChange = useCallback((t: string) => {
    setText(t);
    setVersion((v) => v + 1);
  }, []);

  // ── Going from view to view at the same spot ──
  const anchor = useCallback((from: ViewId): number | null => {
    if (from === 'text') return editor.current?.topOf(caret) ?? null;
    if (from === 'ticket') return ticketHandle.current?.topOf(caret) ?? null;
    return mapHandle.current?.topOf(caret) ?? null;
  }, [caret]);

  const land = useCallback(
    (to: ViewId, screenY: number | null) => {
      requestAnimationFrame(() => {
        if (to === 'text') {
          editor.current?.reveal(caret, screenY ?? undefined);
          editor.current?.focus();
        } else if (to === 'ticket') {
          ticketHandle.current?.reveal(caret, screenY ?? undefined);
        } else mapHandle.current?.reveal(caret, screenY ?? undefined);
      });
    },
    [caret],
  );

  const switchTo = useCallback(
    (next: (s: ViewState) => ViewState) => {
      setViews((s) => {
        const n = next(s);
        if (n.current !== s.current) land(n.current, anchor(s.current));
        return n;
      });
    },
    [anchor, land],
  );

  const goView = useCallback((v: ViewId) => AVAILABLE.includes(v) && switchTo((s) => goTo(s, v, cap)), [switchTo, cap]);
  const besideView = useCallback(
    (v: ViewId, side?: 'left' | 'right') => {
      if (cap < 2) {
        notify.done('One view fits this width', 'The other two stay one click away in the switcher: Alt 1, 2, 3 or Ctrl E.');
        return;
      }
      setViews((s) => beside(s, v, cap, side) ?? s);
    },
    [cap, notify],
  );
  const aloneView = useCallback((v?: ViewId) => switchTo((s) => alone(s, cap, v)), [switchTo, cap]);

  // ── Ticket gestures: small changes of the text, one undo ──
  const applyChanges_ = useCallback((changes: readonly TextChange[]) => {
    if (!changes.length) return;
    if (editor.current) editor.current.apply(changes);
    else onTextChange(applyChanges(text, changes));
  }, [onTextChange, text]);

  const toggle = useCallback(
    (path: string[], on: boolean) => {
      if (!schema || !parsed.ok || !op) return;
      const changes = on ? addFieldEdit(schema, parsed.doc, text, op, path) : removeFieldEdit(parsed.doc, text, op, path);
      if (changes) applyChanges_(changes);
    },
    [schema, parsed, op, text, applyChanges_],
  );

  const argForms = useCallback((path: string[]) => (schema && parsed.ok && op ? argFormsOf(schema, parsed.doc, op.start, path, variables) : null), [schema, parsed, op, variables]);

  const setArg = useCallback(
    (path: string[], name: string, value: unknown) => {
      if (!schema || !parsed.ok || !op) return;
      const edit = setArgumentEdit(schema, parsed.doc, text, op.start, path, name, value, variables);
      if (!edit) return;
      if (edit.changes.length) applyChanges_(edit.changes);
      if (edit.variables !== undefined) {
        setVariables(edit.variables);
        setVarProblems([]);
      }
    },
    [schema, parsed, op, text, variables, applyChanges_],
  );

  const inline = useCallback(
    (spreadStart: number) => {
      if (!parsed.ok) return;
      const changes = inlineFragmentEdit(parsed.doc, text, spreadStart);
      if (changes) applyChanges_(changes);
    },
    [parsed, text, applyChanges_],
  );

  const start = useCallback(() => {
    if (editor.current) editor.current.replaceAll(text.trim() ? `${text.replace(/\s*$/, '')}\n\n${START}` : START);
    else onTextChange(START);
  }, [text, onTextChange]);

  const addRootField = useCallback(
    (kind: RootKind, field: string) => {
      if (!schema) return;
      // In the operation of that kind at the caret, else the first one, else a new one at the end.
      let base = text;
      let target: OperationInfo | undefined = op?.kind === kind ? op : ops.find((o) => o.kind === kind);
      let doc = parsed.ok ? parsed.doc : null;
      if (!parsed.ok && text.trim()) {
        notify.done('Fix the text first', `The text has an error on line ${parsed.error.line}.`);
        return;
      }
      if (!target) {
        base = `${text.trim() ? `${text.replace(/\s*$/, '')}\n\n` : ''}${kind} {\n  __typename\n}\n`;
        const p = parseDocument(base);
        if (!p.ok) return;
        doc = p.doc;
        target = operationsOf(p.doc, base).filter((o) => o.kind === kind).pop();
      }
      if (!doc || !target) return;
      const add = addFieldEdit(schema, doc, base, target, [field]);
      let final = add ? applyChanges(base, add) : base;
      if (base !== text) {
        // The new operation's placeholder goes once the field is in.
        const p = parseDocument(final);
        const o = p.ok ? operationsOf(p.doc, final).filter((x) => x.kind === kind).pop() : undefined;
        const rm = p.ok && o ? removeFieldEdit(p.doc, final, o, ['__typename']) : null;
        if (rm) final = applyChanges(final, rm);
        applyChanges_([{ from: text.length, to: text.length, insert: final.slice(text.length) }]);
      } else if (add) applyChanges_(add);
      goView(layoutOf(views, cap).vis.includes('ticket') ? 'ticket' : views.current);
    },
    [schema, text, op, ops, parsed, applyChanges_, notify, goView, views, cap],
  );

  const doPrettify = useCallback(() => {
    const pretty = prettify(text);
    if (pretty === null) {
      notify.done('Nothing to prettify', parseError ? `The text has an error on line ${parseError.line}.` : undefined);
      return;
    }
    if (pretty !== text) editor.current?.replaceAll(pretty);
  }, [text, notify, parseError]);

  const copy = useCallback(
    (value: string, what: string) => {
      electronAPI.copyText(value).then(
        () => notify.done(`Copied ${what}`),
        (err: unknown) => report(err, { source: 'graphql', message: `Couldn’t copy ${what}`, toast: { title: 'Couldn’t copy' } }),
      );
    },
    [notify, report],
  );

  const copyFormat = useCallback(
    (format: CopyFormat) => {
      if (!info) return;
      const f = COPY_FORMATS.find((x) => x.id === format)!;
      copy(copyAs(format, { url: info.url, auth: info.auth, headers: info.headers, query: text, variables, ...(op?.name ? { operationName: op.name } : {}) }), `the operation as ${f.label} (the token as ${f.token})`);
    },
    [info, text, variables, op, copy],
  );
  const copyCurl = useCallback(() => copyFormat('curl'), [copyFormat]);

  const openOperation = useCallback(
    (o: { query: string; variables?: string; operationName?: string }) => {
      if (editor.current) editor.current.replaceAll(o.query);
      else onTextChange(o.query);
      setVariables(o.variables ?? '');
      setVarProblems([]);
      setChosenOp(o.operationName);
      setTarget(null);
    },
    [onTextChange],
  );

  // A cURL or a fetch pasted in the text: its operation opens, its headers belong to the connection.
  const onPasteRequest = useCallback(
    (pasted: string): boolean => {
      if (!looksLikeRequest(pasted)) return false;
      const req = parsePastedRequest(pasted);
      if (!req?.operation) return false;
      editor.current?.replaceAll(req.operation.query);
      if (req.operation.variables) setVariables(req.operation.variables);
      setChosenOp(req.operation.operationName);
      notify.done('Opened the operation of the pasted request', 'Its headers and token were left out: the connection has its own.');
      return true;
    },
    [notify],
  );

  // ── Running ──
  const send = useCallback(
    async (target: OperationInfo, extra: { twin?: GraphqlTwin; rehearsal?: { variables: string } } = {}) => {
      const runId = crypto.randomUUID();
      setRunning(runId);
      runningRef.current = runId;
      partsRef.current = [];
      setPaging(null);
      try {
        const sendFiles = extra.rehearsal ? [] : slotFiles.map(([path, f]) => ({ path, fileId: f.fileId }));
        const req: GraphqlRunRequest = {
          ...(sendFiles.length ? { files: sendFiles } : {}),
          runId,
          query: text,
          variables: extra.rehearsal ? extra.rehearsal.variables : variables,
          ...(target.name ? { operationName: target.name } : {}),
          ...(typed.trim() && !extra.rehearsal ? { confirmName: typed.trim() } : {}),
          ...(reason.trim() ? { reason: reason.trim() } : {}),
          ...(extra.rehearsal && tab?.savedId ? { rehearsalFor: tab.savedId, ownVariables: true } : {}),
        };
        const twin = extra.twin ?? (extra.rehearsal ? devTwin : undefined);
        const res: GraphqlRunResult = twin ? await api.gqlRunOn(twin.savedId, req) : await api.gqlRun(req);
        if (extra.rehearsal && res.receipt?.stamp === 'rehearsed' && twin) setRehearsed({ key: rehearsalKey, connection: twin.label });
        if (res.receipt && !extra.rehearsal && res.receipt.stamp === 'done') {
          setTyped('');
          setReason('');
          setPick(null);
        }
        const rootNode = parseJsonText(res.text);
        const verdict = verdictOf(res.status, res.contentType, res.text, rootNode);
        const table = tableOf(res.text, rootNode);
        const doc = parseDocument(text);
        const plan = doc.ok ? pagingPlan(doc.doc, target.name, res.text, rootNode) : null;
        setResult({ run: res, text: res.text, root: rootNode, verdict, table, plan, pages: 1, objects: plan?.ok ? plan.connection.items : (table?.rows.length ?? 0) });
        track('gql_run', { kind: res.operationKind, result: verdict.verdict });
      } catch (err) {
        if (!(err instanceof AppError && /^Stopped/.test(err.message))) {
          report(err, { source: 'graphql', message: `Couldn’t run ${target.name ?? 'the operation'}`, toast: { title: `Couldn’t run ${target.name ?? 'the operation'}` } });
        }
      } finally {
        setRunning(null);
        runningRef.current = null;
        onRan();
      }
    },
    [api, text, variables, report, typed, reason, tab, devTwin, rehearsalKey, onRan, slotFiles],
  );

  const run = useCallback(() => {
    if (running) return;
    if (parseError) {
      notify.done('The text has an error', `Line ${parseError.line}: ${parseError.message}`);
      return;
    }
    const target = op;
    if (!target) {
      notify.notice(heldKey, 'No operation to run', 'Write a query, or check fields in the ticket.');
      return;
    }
    if (ops.length > 1 && !target.name) {
      notify.notice(heldKey, 'Name this operation', 'Among several operations, GraphQL runs one by its name.');
      return;
    }
    if (schema && parsed.ok) {
      const check = checkVariables(schema, parsed.doc, target.name, withUploadStandIns(variables, slots, files));
      setVarProblems(check.ok ? [] : check.problems);
      if (!check.ok) return;
    }
    const missing = slots.find((sl) => sl.required && !slotFiles.some(([k]) => k === uploadPath(sl) || k.startsWith(`variables.${sl.variable}.`)));
    if (missing) {
      notify.notice(heldKey, `Choose the file of $${missing.variable}`, 'A file goes by the multipart request: choose it under the variables.');
      return;
    }
    if (target.kind === 'subscription') {
      // A subscription listens in Live, on its own connection (12A); main applies the rules.
      onListen({ query: text, variables, ...(target.name ? { operationName: target.name } : {}), name: target.name ?? rootFields[0] ?? 'subscription' });
      return;
    }
    if (target.kind === 'mutation' && !onTarget) {
      const lock = allowed.locked('change');
      if (lock) {
        notify.notice(heldKey, `Mutations are ${lock.title.toLowerCase()}`, lock.detail);
        return;
      }
    }
    if (assessment && assessment.verdict !== 'go') {
      const held = assessment.checks.find((c) => c.light === 'stop') ?? assessment.checks.find((c) => c.light === 'wait');
      notify.notice(heldKey, held ? held.title : 'The rules hold it back', held?.text);
      // What the rules wait for (the name typed, a reason) may be below the fold: it comes into view, focused.
      requestAnimationFrame(() => {
        const panels = [...document.querySelectorAll<HTMLElement>('section[aria-label="The rules of this environment"]')].filter((p) => p.offsetParent !== null);
        const empty = panels.flatMap((p) => [...p.querySelectorAll<HTMLInputElement>('input')]).find((i) => !i.value);
        if (empty) {
          empty.scrollIntoView({ block: 'center' });
          empty.focus();
        } else panels[0]?.scrollIntoView({ block: 'nearest' });
      });
      return;
    }
    notify.withdraw(heldKey);
    void send(target, onTarget ? { twin: onTarget } : {});
    // Run on ▾ is for one run: the next Ctrl Enter goes to this tab's connection again.
    if (onTarget) setTarget(null);
  }, [running, parseError, op, ops, schema, parsed, variables, allowed, assessment, onTarget, send, notify, slots, files, slotFiles, onListen, text, rootFields, heldKey]);

  // ── Rehearse on DEV (10A): an object of DEV, then the same operation there ──
  const rehearse = useCallback(async () => {
    if (!devTwin || !op || !schema || !parsed.ok) return;
    const slot = idSlots(schema, parsed.doc, op.start)[0];
    if (!slot) {
      setPick({ ids: [], busy: null, note: `No id to swap: the rehearsal sends the variables as they are, to ${devTwin.label}.` });
      return;
    }
    const lookup = objectLookup(schema, slot.typeName, 5);
    const label = [slot.variable, ...slot.path].join('.');
    if (!lookup) {
      setPick({ slot: { label, typeName: slot.typeName }, ids: [], busy: null, note: `The schema lists no ${slot.typeName}: the rehearsal sends the variables as they are.` });
      return;
    }
    setPick({ slot: { label, typeName: slot.typeName }, ids: [], busy: 'lookup' });
    try {
      const res = await api.gqlRunOn(devTwin.savedId, { runId: crypto.randomUUID(), query: lookup.query, operationName: 'RidestackRehearsalLookup', ownVariables: true });
      let body: unknown = null;
      try {
        body = JSON.parse(res.text) as unknown;
      } catch {
        body = null;
      }
      const ids = idsOfLookup(body, lookup);
      setPick({ slot: { label, typeName: slot.typeName }, ids, ...(ids[0] ? { chosen: ids[0] } : {}), busy: null, ...(ids.length ? {} : { note: 'The rehearsal can still run with the variables as they are.' }) });
    } catch (err) {
      setPick({ slot: { label, typeName: slot.typeName }, ids: [], busy: null, note: `${devTwin.label} didn’t answer: ${(err as Error).message}` });
    }
  }, [devTwin, op, schema, parsed, api]);

  const runRehearsal = useCallback(async () => {
    if (!devTwin || !op || !schema || !parsed.ok || !pick) return;
    const slot = idSlots(schema, parsed.doc, op.start)[0];
    const vars = slot && pick.chosen ? setVariablePath(variables, slot.variable, slot.path, pick.chosen) : variables;
    setPick((p) => (p ? { ...p, busy: 'run' } : p));
    await send(op, { rehearsal: { variables: vars } });
    setPick((p) => (p ? { ...p, busy: null } : p));
  }, [devTwin, op, schema, parsed, pick, variables, send]);

  const stop = useCallback(() => {
    stopPages.current = true;
    if (running) void api.gqlCancel(running);
  }, [api, running]);

  const loadAll = useCallback(async () => {
    if (!result?.plan?.ok || !op) return;
    stopPages.current = false;
    const pages: PageText[] = [];
    const first = parseJsonText(result.run.text);
    if (!first) return;
    pages.push({ text: result.run.text, root: first });
    let plan: PagingPlan = result.plan;
    const path = plan.connection.path;
    let objects = connectionCount(first, path);
    setPaging({ page: 1, objects, budget: PAGE_BUDGET });
    try {
      while (plan.ok && plan.connection.endCursor && objects < PAGE_BUDGET && !stopPages.current) {
        const runId = crypto.randomUUID();
        setRunning(runId);
        const res = await api.gqlRun({ runId, query: text, variables: nextPageVariables(variables, plan.variable, plan.connection.endCursor), ...(op.name ? { operationName: op.name } : {}), purpose: 'page' });
        const node = parseJsonText(res.text);
        const verdict = verdictOf(res.status, res.contentType, res.text, node);
        track('gql_run', { kind: res.operationKind, result: verdict.verdict, via: 'page' });
        if (!node || verdict.verdict === 'failed') {
          notify.done(`Page ${pages.length + 1} failed`, verdict.detail);
          break;
        }
        pages.push({ text: res.text, root: node });
        objects += connectionCount(node, path);
        const merged = mergePages(pages, path);
        if (merged) {
          const mergedRoot = parseJsonText(merged);
          setResult((r) => (r ? { ...r, text: merged, root: mergedRoot, table: tableOf(merged, mergedRoot), pages: pages.length, objects } : r));
        }
        setPaging({ page: pages.length, objects, budget: PAGE_BUDGET });
        const doc = parseDocument(text);
        plan = doc.ok ? pagingPlan(doc.doc, op.name, res.text, node) : { ok: false, reason: '' };
      }
      if (objects >= PAGE_BUDGET) notify.done(`Stopped at ${objects.toLocaleString()} objects`, 'The budget of Load all pages is 1,000 objects.');
    } catch (err) {
      if (!(err instanceof AppError && /^Stopped/.test(err.message))) report(err, { source: 'graphql', message: 'Load all pages stopped', toast: { title: 'Load all pages stopped' } });
    } finally {
      setRunning(null);
      setPaging(null);
      setResult((r) => (r ? { ...r, plan: { ok: false, reason: stopPages.current ? 'Stopped.' : 'Every page is read, or the budget is reached.' } } : r));
    }
  }, [result, op, api, text, variables, notify, report]);

  const exportResult = useCallback(
    (kind: 'csv' | 'json' | 'answer') => {
      if (!result) return;
      const base = (op?.name ?? 'answer').replace(/[^\w-]+/g, '_');
      if (kind === 'answer') void saveFile(`${base}.json`, result.text, 'the answer');
      else if (result.table) {
        const content = kind === 'csv' ? resultToCsv(result.table.columns, result.table.rows) : resultToJson(result.table.columns, result.table.rows);
        void saveFile(`${base}.${kind}`, content, `the table as ${kind.toUpperCase()}`);
      }
    },
    [result, op, saveFile],
  );

  const revealLine = useCallback(
    (line: number, column: number) => {
      goView('text');
      const lines = text.split('\n');
      let offset = 0;
      for (let i = 0; i < line - 1 && i < lines.length; i++) offset += lines[i].length + 1;
      requestAnimationFrame(() => editor.current?.reveal(offset + Math.max(0, column - 1)));
    },
    [goView, text],
  );

  const openText = useCallback(
    (offset: number) => {
      setCaret(offset);
      goView('text');
      requestAnimationFrame(() => editor.current?.reveal(offset));
    },
    [goView],
  );

  const save = useCallback(() => {
    if (!text.trim()) return;
    setSaving(op?.name ?? '');
  }, [text, op]);

  useImperativeHandle(ref, () => ({ addRootField, run, prettify: doPrettify, copyCurl, openOperation, currentText: () => docNow.current.text, focus: () => (views.current === 'text' ? editor.current?.focus() : views.current === 'ticket' ? ticketHandle.current?.focus() : root.current?.querySelector<HTMLElement>('[data-pane-body="map"] [role="button"]')?.focus()) }), [addRootField, run, doPrettify, copyCurl, openOperation, views]);

  // ── The counter's keys (not over a dialog, not in a hidden tab) ──
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent): void => {
      if (modalOpen()) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const inside = root.current?.contains(document.activeElement) ?? false;
      const digit = /^Digit([123])$/.exec(e.code)?.[1];
      if (e.altKey && !ctrl && digit) {
        e.preventDefault();
        const v = VIEW_ORDER[Number(digit) - 1];
        if (e.shiftKey) besideView(v);
        else goView(v);
      } else if (ctrl && !e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        if (e.shiftKey) aloneView();
        else switchTo((s) => back(s, AVAILABLE, cap));
      } else if (ctrl && (e.key === '\\' || e.code === 'Backslash' || e.code === 'IntlBackslash')) {
        e.preventDefault();
        aloneView();
      } else if (e.key === 'Escape' && !ctrl && !e.altKey && inside && canRestore(views, cap) && !document.querySelector('[role="menu"], [role="listbox"]')) {
        e.preventDefault();
        aloneView();
      } else if (ctrl && e.key === 'Enter' && !inside) {
        e.preventDefault();
        run();
      } else if (e.shiftKey && e.altKey && !ctrl && e.code === 'KeyF') {
        e.preventDefault();
        doPrettify();
      } else if (ctrl && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
      } else if (ctrl && e.altKey && e.code === 'KeyC') {
        e.preventDefault();
        copyCurl();
      } else if (inside && views.current === 'ticket' && ctrl && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
        // The ticket has no history of its own: the editor's undoes its gestures.
        const target = document.activeElement as HTMLElement | null;
        if (target?.closest('.cm-editor')) return;
        e.preventDefault();
        if (e.key.toLowerCase() === 'y' || e.shiftKey) editor.current?.redo();
        else editor.current?.undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, goView, besideView, aloneView, switchTo, run, doPrettify, copyCurl, save, views, cap]);

  // ── The splitter between the views and the answer ──
  const splitBox = useRef<HTMLDivElement | null>(null);
  const dragAnswer = (e: React.PointerEvent): void => {
    const box = splitBox.current;
    if (!box) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = box.getBoundingClientRect();
    const move = (ev: PointerEvent): void => setSplit(Math.min(0.85, Math.max(0.2, (ev.clientY - rect.top) / rect.height)));
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setSplit((s) => {
        localStorage.setItem(SPLIT_KEY, String(s));
        return s;
      });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // The fields an answer says the API refuses (a borrowed schema's twin has them, this API not).
  const verdictErrors = result?.verdict.errors;
  useEffect(() => {
    if (!onRefused || !verdictErrors?.length) return;
    const fields = refusedFields(verdictErrors.map((e) => e.message));
    if (fields.length) onRefused(fields);
  }, [verdictErrors, onRefused]);

  // ── The map's plan, and a gateway's (lot ④) ──
  const plan = useMemo(() => (schema && ticket ? linePlan(schema, ticket, estimate) : null), [schema, ticket, estimate]);
  const resultText = result?.text;
  const gateway = useMemo(() => {
    if (!resultText) return null;
    try {
      return gatewayPlanOf(JSON.parse(resultText));
    } catch {
      return null;
    }
  }, [resultText]);

  // ── Badges ──
  const lines = text ? text.split('\n').length : 0;
  const badge: Record<ViewId, { text: string; error?: boolean }> = {
    ticket: { text: ticket ? `${ticket.selectedCount} ${ticket.selectedCount === 1 ? 'field' : 'fields'}` : '' },
    text: parseError ? { text: `error, line ${parseError.line}`, error: true } : { text: `${lines} ${lines === 1 ? 'line' : 'lines'}` },
    map: { text: lineBadge(plan) },
  };
  const backTo = backTarget(views, AVAILABLE);
  const errorLines = useMemo(() => result?.verdict.errors.flatMap((e) => e.locations?.map((l) => l.line) ?? []) ?? [], [result]);
  const runLocked = op?.kind === 'mutation' && !onTarget ? allowed.locked('change') : undefined;
  const ticketShown = L.vis.includes('ticket');
  const textShown = L.vis.includes('text');
  const mapShown = L.vis.includes('map');
  const helpers = useMemo<TextHelpers | null>(() => (!ticketShown && schema && parsed.ok && op ? { marks: fieldMarks(parsed.doc, text, op), ghosts: ghostLines(schema, parsed.doc, text, op) } : null), [ticketShown, schema, parsed, op, text]);
  const atCaret = useMemo(() => (!ticketShown && schema && parsed.ok ? caretInfo(schema, parsed.doc, caret) : null), [ticketShown, schema, parsed, caret]);
  const opText = op ? text.slice(op.start, op.end) : '';
  const revealOffset = useCallback(
    (offset: number) => {
      setCaret(offset);
      requestAnimationFrame(() => (views.current === 'text' ? editor.current?.reveal(offset) : views.current === 'ticket' ? ticketHandle.current?.reveal(offset) : mapHandle.current?.reveal(offset)));
    },
    [views],
  );
  const editIn = useCallback(
    (v: 'ticket' | 'text', offset: number) => {
      setCaret(offset);
      goView(v);
    },
    [goView],
  );

  // ── The peek (18A): a live copy of a view not on screen, around where you are ──
  const peekBody = useRef<HTMLDivElement | null>(null);
  const hidePeek = useCallback(() => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = null;
    setPeek(null);
  }, []);
  const armPeek = useCallback(
    (v: ViewId, el: HTMLElement, ms = PEEK_MS) => {
      if (peekTimer.current) clearTimeout(peekTimer.current);
      if (!peekOn || layoutOf(views, cap).vis.includes(v)) return;
      peekTimer.current = setTimeout(() => {
        const r = el.getBoundingClientRect();
        const left = Math.max(8, Math.min(r.left, window.innerWidth - 430));
        setPeek({ view: v, left, top: phone ? Math.max(8, r.top - 268) : r.bottom + 6 });
      }, ms);
    },
    [peekOn, views, cap, phone],
  );
  useEffect(() => () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
  }, []);
  useLayoutEffect(() => {
    const box = peekBody.current;
    if (!peek || !box) return;
    const src = root.current?.querySelector<HTMLElement>(`[data-pane-body="${peek.view}"]`);
    if (!src) return;
    const c = src.cloneNode(true) as HTMLElement;
    c.removeAttribute('data-pane-body');
    for (const el of c.querySelectorAll('[id]')) el.removeAttribute('id');
    for (const el of c.querySelectorAll('button, input, select, textarea, a, [tabindex], [contenteditable]')) {
      el.setAttribute('tabindex', '-1');
      el.removeAttribute('contenteditable');
    }
    c.style.cssText = 'display:flex;flex-direction:column;width:580px;height:360px;transform:scale(.72);transform-origin:0 0;position:absolute;left:0;top:0;';
    box.replaceChildren(c);
  }, [peek]);

  // ── Dragging a tab or a header over the stage (18A): an edge brings it beside, a view takes its place ──
  const overStage = (e: React.DragEvent): void => {
    if (!drag || !stage.current) return;
    e.preventDefault();
    const r = stage.current.getBoundingClientRect();
    const over = (e.target as HTMLElement).closest('[data-pane]')?.getAttribute('data-pane') as ViewId | null;
    const t = dropTarget(e.clientX - r.left, r.width, L.vis.length, cap, drag.view, L.vis, over ?? undefined);
    setDrop((d) => (JSON.stringify(d) === JSON.stringify(t) ? d : t));
  };
  const dropOnStage = (e: React.DragEvent): void => {
    e.preventDefault();
    const d = drop;
    const dragged = drag;
    setDrag(null);
    setDrop(null);
    if (!d || !dragged) return;
    if (d.kind === 'beside') besideView(dragged.view, d.side);
    else switchTo((st) => placeAt(st, dragged.view, d.view, cap));
  };
  const endDrag = (): void => {
    setDrag(null);
    setDrop(null);
  };

  // ── The space between the views, dragged ──
  const grid = gridOf(L.arr, L.vis.length);
  const sp = views.split;
  const columns = grid.columns === 1 ? '1fr' : grid.columns === 3 ? '1fr 1fr 1fr' : L.arr === 'cols' || L.arr === 'left' ? `${sp}fr ${1 - sp}fr` : '1fr 1fr';
  const rowsTpl = grid.rows === 1 ? '1fr' : L.arr === 'rows' || L.arr === 'top' ? `${sp}fr ${1 - sp}fr` : L.arr === 'bottom' ? `${1 - sp}fr ${sp}fr` : '1fr 1fr';
  const splitAxis: 'x' | 'y' | null = L.vis.length < 2 || L.arr === 'cols3' ? null : L.arr === 'cols' || L.arr === 'left' ? 'x' : 'y';
  const dragSplit = (e: React.PointerEvent): void => {
    const box = stage.current;
    if (!box || !splitAxis) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = box.getBoundingClientRect();
    const move = (ev: PointerEvent): void => {
      const f = splitAxis === 'x' ? (ev.clientX - rect.left) / rect.width : (ev.clientY - rect.top) / rect.height;
      setViews((st) => setViewSplit(st, L.arr === 'bottom' ? 1 - f : f));
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const splitAt = L.arr === 'bottom' ? 1 - sp : sp;

  // ── On a phone: a swipe goes from view to view ──
  const swipeStart = (e: React.PointerEvent): void => {
    swipe.current = phone && e.pointerType !== 'mouse' ? { x: e.clientX, y: e.clientY, t: Date.now() } : null;
  };
  const swipeEnd = (e: React.PointerEvent): void => {
    const st = swipe.current;
    swipe.current = null;
    if (!st) return;
    const dx = e.clientX - st.x;
    const dy = e.clientY - st.y;
    if (Math.abs(dx) < 60 || Math.abs(dy) > 40 || Date.now() - st.t > 700) return;
    const i = VIEW_ORDER.indexOf(views.current) + (dx < 0 ? 1 : -1);
    if (i >= 0 && i < VIEW_ORDER.length) goView(VIEW_ORDER[i]);
  };

  const viewTab = (v: ViewId): ReactElement => {
    const onScreen = L.vis.includes(v);
    const current = views.current === v;
    const dot = !onScreen && seen[v] < version;
    const n = VIEW_ORDER.indexOf(v) + 1;
    return (
      <button
        key={v}
        type="button"
        role="tab"
        aria-selected={current}
        aria-description={`Alt ${n} goes to ${VIEW_THE[v]}; Shift+click or a drag to an edge brings it beside; dragged onto a view, it takes its place`}
        draggable={!phone}
        className={mergeClasses(styles.tab, onScreen && styles.tabShown, current && styles.tabCurrent)}
        onClick={(e) => {
          hidePeek();
          if (pressed.current) {
            pressed.current = false;
            return;
          }
          if (e.shiftKey) besideView(v);
          else goView(v);
        }}
        onPointerEnter={(e) => e.pointerType === 'mouse' && armPeek(v, e.currentTarget)}
        onPointerLeave={hidePeek}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse') return;
          const el = e.currentTarget;
          pressed.current = false;
          if (peekTimer.current) clearTimeout(peekTimer.current);
          peekTimer.current = setTimeout(() => {
            pressed.current = true;
            const r = el.getBoundingClientRect();
            setPeek({ view: v, left: Math.max(8, Math.min(r.left, window.innerWidth - 430)), top: phone ? Math.max(8, r.top - 268) : r.bottom + 6 });
          }, LONG_PRESS_MS);
        }}
        onPointerUp={(e) => e.pointerType !== 'mouse' && setTimeout(hidePeek, pressed.current ? 1200 : 0)}
        onDragStart={(e) => {
          hidePeek();
          e.dataTransfer.setData('text/plain', v);
          e.dataTransfer.effectAllowed = 'move';
          setDrag({ view: v, kind: 'tab' });
        }}
        onDragEnd={endDrag}
      >
        {VIEW_ICONS[v]}
        {VIEW_NAMES[v]}
        {!quiet && badge[v].text && <span className={mergeClasses(styles.badge, badge[v].error && styles.badgeError)}>{badge[v].text}</span>}
        {dot && <span className={styles.dot} aria-label="changed since you last saw it" />}
      </button>
    );
  };

  const switcher = (
    <div className={styles.switcher} role="tablist" aria-label="Views">
      {VIEW_ORDER.map(viewTab)}
    </div>
  );

  const pane = (v: ViewId): ReactElement => {
    const at = L.vis.indexOf(v);
    const onScreen = at >= 0;
    const multi = L.vis.length > 1;
    const others = L.vis.filter((w) => w !== v);
    const waiting = VIEW_ORDER.filter((w) => !L.vis.includes(w));
    const restore = canRestore(views, cap);
    return (
      <section
        key={v}
        data-pane={v}
        className={mergeClasses(styles.pane, views.current === v && multi && styles.paneCurrent, drop?.kind === 'place' && drop.view === v && styles.paneDrop)}
        style={{ display: onScreen ? 'flex' : 'none', gridArea: onScreen ? grid.areas[at] : undefined }}
        aria-label={VIEW_NAMES[v]}
        onFocusCapture={() => onScreen && views.current !== v && setViews((st) => goTo(st, v, cap))}
      >
        {cap > 1 && (
          <div
            className={styles.paneHead}
            draggable={multi}
            title={multi ? 'Drag onto another view to swap them · double-click: alone on screen' : 'Double-click: ' + (restore ? 'back to the views you had' : `${backTo ? VIEW_THE[backTo] : 'another view'} beside`)}
            onDragStart={(e) => {
              e.dataTransfer.setData('text/plain', v);
              e.dataTransfer.effectAllowed = 'move';
              setDrag({ view: v, kind: 'pane' });
            }}
            onDragEnd={endDrag}
            onDoubleClick={(e) => !(e.target as HTMLElement).closest('button') && aloneView(v)}
          >
            {VIEW_ICONS[v]}
            {VIEW_NAMES[v]}
            <span className={styles.spacer} />
            {multi && (
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <Button className={styles.paneHeadBtn} size="small" appearance="subtle" aria-label={`Swap or replace ${VIEW_THE[v]}`} icon={<ArrowSwap16Regular />} />
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>
                    {others.map((w) => (
                      <MenuItem key={w} icon={<ArrowSwap16Regular />} onClick={() => switchTo((st) => placeAt(st, w, v, cap))}>
                        Swap places with {VIEW_THE[w]}
                      </MenuItem>
                    ))}
                    {waiting.map((w) => (
                      <MenuItem key={w} icon={VIEW_ICONS[w]} secondaryContent={`Alt ${VIEW_ORDER.indexOf(w) + 1}`} onClick={() => switchTo((st) => placeAt(st, w, v, cap))}>
                        Show {VIEW_THE[w]} here instead
                      </MenuItem>
                    ))}
                  </MenuList>
                </MenuPopover>
              </Menu>
            )}
            <Tooltip content={multi ? 'Alone on screen (Ctrl Shift E, double-click the header)' : restore ? 'Back to the views you had (Esc, Ctrl Shift E)' : `Bring ${backTo ? VIEW_THE[backTo] : 'another view'} beside (Ctrl Shift E)`} relationship="label">
              <Button className={styles.paneHeadBtn} size="small" appearance="subtle" icon={multi ? <Maximize16Regular /> : restore ? <ArrowMinimize16Regular /> : <LayoutColumnTwo16Regular />} onClick={() => aloneView(v)} />
            </Tooltip>
            {multi && (
              <Tooltip content={`Back into the switcher, one click away (Alt ${VIEW_ORDER.indexOf(v) + 1})`} relationship="label">
                <Button className={styles.paneHeadBtn} size="small" appearance="subtle" icon={<Dismiss12Regular />} onClick={() => switchTo((st) => hideView(st, v, cap) ?? st)} />
              </Tooltip>
            )}
          </div>
        )}
        <div className={styles.paneBody} data-pane-body={v}>
          {v === 'ticket' && (
            <GraphqlTicket
              ticket={ticket}
              schema={schema}
              parseError={parseError}
              empty={!text.trim() || !ops.length}
              focusOffset={caret}
              onToggle={toggle}
              onFocusOffset={setCaret}
              onOpenText={openText}
              onOpenType={onOpenType}
              onStart={start}
              handleRef={ticketHandle}
              argForms={argForms}
              onSetArg={setArg}
              onInline={inline}
              estimate={estimate}
              costOpen={costOpen}
              onCost={() => setCostOpen((o) => !o)}
              textShown={textShown}
              mapShown={mapShown}
              onOpenMap={() => goView('map')}
              operationText={opText}
            />
          )}
          {v === 'text' && (
            <div className={styles.textBody}>
              {!ticketShown && op && ticket && (
                <div className={styles.lens}>
                  <span className={styles.mono}>
                    {op.kind} {op.name ?? '(anonymous)'} · {plural(ticket.rows.filter((r) => r.selected).reduce((n, r) => n + r.args.filter((a) => a.value !== undefined).length, 0), 'argument')} · {plural(ticket.selectedCount, 'field')}
                  </span>
                  <Button size="small" appearance="transparent" onClick={() => goView('ticket')}>
                    Open the ticket · Alt 1
                  </Button>
                  {cap > 1 && (
                    <Button size="small" appearance="transparent" onClick={() => besideView('ticket')}>
                      Side by side
                    </Button>
                  )}
                </div>
              )}
              <GraphqlEditor
                value={text}
                onChange={onTextChange}
                onCaret={setCaret}
                schema={schema}
                dark={dark}
                onRun={run}
                onPrettify={doPrettify}
                onShowInDocs={(type, field) => type && onOpenType(type, field)}
                onPasteRequest={onPasteRequest}
                errorLines={errorLines}
                handleRef={editor}
                helpers={helpers}
                onUncheck={(path) => toggle(path, false)}
                onAddField={(path, field) => toggle([...path, field], true)}
              />
              {atCaret && (
                <div className={styles.caret} aria-live="polite">
                  <b>At the caret</b>
                  <span className={styles.caretPath}>{atCaret.path}</span>
                  <span className={styles.mono}>{atCaret.type}</span>
                  {atCaret.description && <span className={styles.caretDesc}>{atCaret.description}</span>}
                  {atCaret.kind !== 'operation' && (
                    <Button size="small" appearance="transparent" onClick={() => onOpenType(atCaret.typeName)}>
                      {atCaret.typeName}’s page
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
          {v === 'map' && (
            <GraphqlMap
              schema={schema}
              plan={plan}
              estimate={estimate}
              caret={caret}
              phone={phone}
              ticketShown={ticketShown}
              onToggle={toggle}
              onFocusOffset={setCaret}
              onOpenType={onOpenType}
              onEditIn={editIn}
              onStart={start}
              gateway={gateway}
              wantNetwork={wantNetwork}
              handleRef={mapHandle}
            />
          )}
        </div>
      </section>
    );
  };

  const sig = currentSignature(views, cap);
  const allPresets = [...PRESETS, ...mine];
  const arrangements = ARRANGEMENTS[Math.min(3, Math.max(1, L.vis.length)) as 1 | 2 | 3];

  return (
    <div ref={root} className={styles.root}>
      <div className={styles.bar}>
        {!phone && switcher}
        {backTo && (
          <Tooltip content="Ctrl E: back to the view before, at the same spot" relationship="description">
            <Button className={styles.backChip} size="small" appearance="subtle" icon={<ArrowHookUpLeft16Regular />} onClick={() => switchTo((s) => back(s, AVAILABLE, cap))}>
              Back to {VIEW_NAMES[backTo]}
            </Button>
          </Tooltip>
        )}
        <span className={styles.sep} />
        <div className={styles.places} role="group" aria-label="Views at once">
          {[1, 2, 3].map((n) => (
            <Tooltip key={n} content={n > cap ? `This width has room for ${cap === 1 ? 'one view' : `${cap} views`}` : `${n === 1 ? 'One view' : `${n} views`} at once`} relationship="label">
              <ToggleButton className={styles.placeBtn} size="small" appearance="subtle" checked={L.vis.length === n} disabled={n > cap} onClick={() => switchTo((s) => setPlaces(s, n, cap))}>
                {String(n)}
              </ToggleButton>
            </Tooltip>
          ))}
        </div>
        <Menu
          checkedValues={{ peek: peekOn ? ['on'] : [] }}
          onCheckedValueChange={(_, d) => {
            if (d.name === 'peek') setPeekOn(d.checkedItems.includes('on'));
          }}
        >
          <MenuTrigger disableButtonEnhancement>
            <Button size="small" appearance="subtle" icon={<LayoutColumnThree16Regular />} iconPosition="before">
              Layout
            </Button>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuGroup>
                <MenuGroupHeader>Ready-made and yours</MenuGroupHeader>
                {allPresets.map((p) => (
                  <MenuItem
                    key={p.id}
                    icon={presetSignature({ ...p, views: p.views.length === 1 ? [views.current] : p.views }) === sig || (p.views.length === 1 && sig === 'one') ? <Checkmark16Regular /> : <span style={{ width: 16 }} />}
                    secondaryContent={p.desc ?? p.views.map((v) => VIEW_NAMES[v]).join(' · ')}
                    disabled={p.views.length > cap}
                    onClick={() => switchTo((s) => applyPreset(s, p, AVAILABLE))}
                  >
                    {p.name}
                  </MenuItem>
                ))}
              </MenuGroup>
              {L.vis.length > 1 && (
                <>
                  <MenuDivider />
                  <MenuGroup>
                    <MenuGroupHeader>How they stand</MenuGroupHeader>
                    {arrangements.map((a) => (
                      <MenuItem key={a.id} icon={L.arr === a.id ? <Checkmark16Regular /> : <span style={{ width: 16 }} />} onClick={() => setViews((s) => setArrangement(s, a.id))}>
                        {a.label}
                      </MenuItem>
                    ))}
                  </MenuGroup>
                </>
              )}
              <MenuDivider />
              <MenuItem onClick={() => setLayoutName('')}>Save this layout…</MenuItem>
              {mine.map((m) => (
                <MenuItem key={m.id} icon={<Dismiss12Regular />} onClick={() => setMine((list) => list.filter((x) => x.id !== m.id))}>
                  Delete “{m.name}”
                </MenuItem>
              ))}
              <MenuDivider />
              <MenuItemCheckbox name="peek" value="on">
                Peek at a view on hover
              </MenuItemCheckbox>
              {L.folded.length > 0 && (
                <MenuItem disabled>
                  At this width {cap === 1 ? 'one view fits' : `${cap} views fit`}: {L.folded.map((v) => VIEW_NAMES[v]).join(' and ')} {L.folded.length === 1 ? 'waits' : 'wait'} in the switcher.
                </MenuItem>
              )}
              {L.folded.length === 0 && <MenuItem disabled>{L.vis.length === 1 ? 'Shift+click a tab, or drag it to an edge, to bring it beside.' : 'Drag a header onto another view to swap them.'}</MenuItem>}
            </MenuList>
          </MenuPopover>
        </Menu>
        <span className={styles.spacer} />
        {ops.length > 1 && (
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Button size="small" appearance="subtle" icon={<ChevronDown12Regular />} iconPosition="after">
                {op?.name ?? '(anonymous)'}
              </Button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem onClick={() => setChosenOp(undefined)}>The one at the caret</MenuItem>
                {ops.map((o) => (
                  <MenuItem key={o.start} disabled={!o.name} onClick={() => setChosenOp(o.name)}>
                    {o.kind} {o.name ?? '(anonymous: name it to run it)'} · line {o.line}
                  </MenuItem>
                ))}
              </MenuList>
            </MenuPopover>
          </Menu>
        )}
        <Tooltip content="Shift Alt F" relationship="description">
          <Button size="small" appearance="subtle" disabled={!parsed.ok || !text.trim()} onClick={doPrettify}>
            Prettify
          </Button>
        </Tooltip>
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <Button size="small" appearance="subtle" icon={<Copy16Regular />} disabled={!info || !text.trim()}>
              Copy as
            </Button>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              {COPY_FORMATS.map((f) => (
                <MenuItem key={f.id} secondaryContent={f.id === 'curl' ? 'Ctrl Alt C' : undefined} onClick={() => copyFormat(f.id)}>
                  {f.label}
                </MenuItem>
              ))}
              <MenuDivider />
              <MenuItem disabled>The token as {'$env:RIDESTACK_TOKEN'}, never its value</MenuItem>
            </MenuList>
          </MenuPopover>
        </Menu>
        <Tooltip content="Save the operation (Ctrl S): kept with the connection, encrypted" relationship="description">
          <Button size="small" appearance="subtle" icon={<Save16Regular />} disabled={!text.trim()} onClick={save}>
            Save
            <ShortcutKey keys="Ctrl S" />
          </Button>
        </Tooltip>
        {running ? (
          <Button size="small" icon={<Stop16Regular />} onClick={stop}>
            Stop
          </Button>
        ) : (
          <Menu positioning="below-end">
            <MenuTrigger disableButtonEnhancement>
              {(triggerProps: MenuButtonProps) => (
                <Tooltip
                  content={runLocked ? `${runLocked.title}: ${runLocked.detail}` : `Run ${op?.name ?? 'the operation'} on ${onTarget ? onTarget.label : (tab?.label ?? 'this connection')} (Ctrl Enter, Ctrl Alt Enter). ▾: the same operation on a twin.`}
                  relationship="description"
                >
                  <SplitButton size="small" appearance="primary" icon={op?.kind === 'subscription' ? <Live16Regular /> : <Play16Filled />} menuButton={triggerProps} primaryActionButton={{ onClick: run, disabled: !op || !!runLocked }}>
                    {op?.kind === 'subscription' ? 'Listen in Live' : onTarget ? `Run on ${onTarget.environment?.name ?? onTarget.label}` : `Run${op?.kind === 'mutation' ? ' the mutation' : ''}${tab?.environment ? ` on ${tab.environment.name}` : ''}`}
                    <ShortcutKey keys="Ctrl ↵" />
                  </SplitButton>
                </Tooltip>
              )}
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuGroup>
                  <MenuGroupHeader>Run on</MenuGroupHeader>
                  <MenuItem secondaryContent="this tab" onClick={() => setTarget(null)}>
                    {tab?.label ?? 'This connection'}
                    {tab?.environment ? ` · ${tab.environment.name}` : ''}
                    {!onTarget ? ' ✓' : ''}
                  </MenuItem>
                  {(tab?.twins ?? []).map((t) => (
                    <MenuItem
                      key={t.savedId}
                      secondaryContent={
                        op?.name && t.variablesFor.includes(op.name)
                          ? `variables of ${t.environment?.name ?? t.label}`
                          : t.rules.on
                            ? `mutations: ${t.rules.other.allow === 'yes' ? 'rules' : 'asks'}`
                            : t.suggested
                              ? 'looks like a twin'
                              : undefined
                      }
                      onClick={() => {
                        setTarget(t);
                        setTyped('');
                      }}
                    >
                      {t.label}
                      {t.environment ? ` · ${t.environment.name}` : ''}
                      {onTarget?.savedId === t.savedId ? ' ✓' : ''}
                    </MenuItem>
                  ))}
                </MenuGroup>
                <MenuDivider />
                <MenuItem disabled={!tab?.savedId} onClick={onDeclareTwins}>
                  Twins of this API…
                </MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
        )}
        {op && (
          <Badge appearance="tint" color={op.kind === 'mutation' ? 'danger' : 'informative'} size="small">
            {op.kind}
          </Badge>
        )}
      </div>
      <div ref={splitBox} className={styles.split}>
        <div style={{ flex: `${split} 1 0`, minHeight: 0, display: 'flex', flexDirection: 'column', overflowY: 'auto' }}>
          <div
            ref={stage}
            className={styles.stage}
            style={{ gridTemplateColumns: columns, gridTemplateRows: rowsTpl }}
            onDragOver={overStage}
            onDragLeave={(e) => !stage.current?.contains(e.relatedTarget as Node) && setDrop(null)}
            onDrop={dropOnStage}
            onPointerDown={swipeStart}
            onPointerUp={swipeEnd}
          >
            {VIEW_ORDER.map(pane)}
            {splitAxis && (
              <div
                className={mergeClasses(styles.splitter, splitAxis === 'x' ? styles.splitterV : styles.splitterH)}
                style={splitAxis === 'x' ? { left: `${splitAt * 100}%` } : { top: `${splitAt * 100}%` }}
                role="separator"
                aria-orientation={splitAxis === 'x' ? 'vertical' : 'horizontal'}
                aria-label="The space between the views"
                onPointerDown={dragSplit}
              />
            )}
            {drag && drop?.kind === 'beside' && (
              <div className={styles.dropBand} style={drop.side === 'left' ? { left: 0 } : { right: 0 }}>
                {VIEW_NAMES[drag.view]} beside
              </div>
            )}
          </div>
          {costOpen && estimate && <Stalactites estimate={estimate} onClose={() => setCostOpen(false)} onReveal={revealOffset} />}
          {panelShown && assessment && op && (
            <GraphqlRulesPanel
              assessment={assessment}
              environment={onTarget ? (onTarget.environment ?? { name: onTarget.label }) : tab?.environment}
              operationName={op.name ?? '(anonymous)'}
              reason={reason}
              onReason={setReason}
              typed={typed}
              onTyped={setTyped}
              {...(!onTarget && devTwin ? { devTwin } : {})}
              rehearsed={!onTarget && rehearsed?.key === rehearsalKey ? { connection: rehearsed.connection } : null}
              pick={onTarget ? null : pick}
              onRehearse={() => void rehearse()}
              onPick={(id) => setPick((p) => (p ? { ...p, chosen: id } : p))}
              onRunRehearsal={() => void runRehearsal()}
              running={!!running}
              onRun={run}
            />
          )}
          {slots.length > 0 && (
            <div className={styles.vars} aria-label="Files">
              <div className={styles.varsHead}>
                <span>Files · sent by the multipart request (GraphQL multipart request spec)</span>
              </div>
              {slots.map((sl) => {
                const chosen = Object.entries(files).filter(([k]) => k === uploadPath(sl) || (sl.list && k.startsWith(`variables.${sl.variable}.`)));
                return (
                  <div key={sl.variable} className={styles.varsHead}>
                    <code>
                      ${sl.variable}: {sl.typeText}
                    </code>
                    {chosen.map(([k, f]) => (
                      <Badge key={k} appearance="tint" color="brand">
                        {f.name} · {f.bytes.toLocaleString()} B
                        <Button
                          size="small"
                          appearance="transparent"
                          aria-label={`Take ${f.name} out`}
                          icon={<Dismiss12Regular />}
                          onClick={() =>
                            setFiles((x) => {
                              const next = { ...x };
                              delete next[k];
                              return next;
                            })
                          }
                        />
                      </Badge>
                    ))}
                    {(sl.list || !chosen.length) && (
                      <Button size="small" icon={<Attach16Regular />} onClick={() => void chooseFile(uploadPath(sl, sl.list ? chosen.length : 0))}>
                        {sl.list && chosen.length ? 'Add a file…' : 'Choose a file…'}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <div className={styles.vars}>
            <div className={styles.varsHead}>
              <Button size="small" appearance="transparent" icon={varsShown ? <ChevronDown12Regular /> : <ChevronRight12Regular />} aria-expanded={varsShown} onClick={() => setVarsOpen(!varsShown)}>
                Variables (JSON)
              </Button>
              <span>{declared.total ? `${declared.total} declared${declared.required ? `, ${declared.required} required` : ''}` : 'none declared'}</span>
              {varProblems.length > 0 && <span className={styles.problem}>{varProblems.length === 1 ? varProblems[0] : `${varProblems.length} problems`}</span>}
            </div>
            {varsShown && (
              <div className={styles.varsEditor}>
                <CodeEditor
                  value={variables}
                  onChange={(v) => {
                    setVariables(v);
                    setVarProblems([]);
                  }}
                  json
                  dark={dark}
                  ariaLabel="Variables"
                  onRun={run}
                />
              </div>
            )}
            {varsShown && varProblems.length > 1 && varProblems.map((p, i) => <span key={i} className={styles.problem}>{p}</span>)}
          </div>
        </div>
        <div className={styles.handle} role="separator" aria-orientation="horizontal" aria-label="Resize the answer" onPointerDown={dragAnswer} />
        <div className={styles.results} style={{ flex: `${1 - split} 1 0` }}>
          <GraphqlResults
            gateway={gateway}
            onShowGateway={() => {
              setWantNetwork((n) => n + 1);
              goView('map');
            }}
            result={result}
            running={!!running && !paging}
            paging={paging}
            onLoadAll={() => void loadAll()}
            onStopPages={stop}
            onRevealLine={revealLine}
            onExport={exportResult}
            onCopy={copy}
            onOpenTrace={(t) =>
              void api.gqlOpenTrace(t).catch((err: unknown) => {
                if (err instanceof AppError && err.code === 'refused') onOpenSettings();
                else report(err, { source: 'graphql', message: 'Couldn’t open the trace', toast: { title: 'Couldn’t open the trace' } });
              })
            }
          />
        </div>
      </div>
      {phone && <div className={styles.bottomBar}>{switcher}</div>}
      {peek && (
        <div className={styles.peek} style={{ left: peek.left, top: peek.top }} aria-hidden="true">
          <div className={styles.peekHead}>
            {VIEW_NAMES[peek.view]} · {phone ? 'tap to go' : `click or Alt ${VIEW_ORDER.indexOf(peek.view) + 1} to go, Shift+click: beside`}
          </div>
          <div ref={peekBody} className={styles.peekBody} />
        </div>
      )}
      <Dialog open={layoutName !== null} onOpenChange={(_, d) => !d.open && setLayoutName(null)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Save this layout</DialogTitle>
            <DialogContent>
              <Field label="Its name" hint={`${L.vis.map((v) => VIEW_NAMES[v]).join(' · ')}: it waits in Layout, for you, on every connection.`}>
                <Input value={layoutName ?? ''} onChange={(_, d) => setLayoutName(d.value)} autoFocus placeholder="Review" />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setLayoutName(null)}>Cancel</Button>
              <Button
                appearance="primary"
                disabled={!layoutName?.trim()}
                onClick={() => {
                  const saved = layoutToSave(views, layoutName ?? '', cap, `mine-${Date.now()}`);
                  setMine((list) => [...list.filter((x) => x.name !== saved.name), saved].slice(-12));
                  setLayoutName(null);
                  notify.done(`Saved “${saved.name}”`, 'It waits in Layout, for you, on every connection.');
                }}
              >
                Save
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <Dialog open={saving !== null} onOpenChange={(_, d) => !d.open && setSaving(null)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Save the operation</DialogTitle>
            <DialogContent>
              <Field label="Its name" hint="Kept with this connection, encrypted on this computer; the same name replaces it.">
                <Input value={saving ?? ''} onChange={(_, d) => setSaving(d.value)} autoFocus />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setSaving(null)}>Cancel</Button>
              <Button
                appearance="primary"
                disabled={!saving?.trim()}
                onClick={() => {
                  const name = saving?.trim() ?? '';
                  setSaving(null);
                  void onSave({ name, query: text, ...(variables.trim() ? { variables } : {}) });
                }}
              >
                Save
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
});
