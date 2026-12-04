import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Skeleton,
  SkeletonItem,
  Spinner,
  Menu,
  MenuTrigger,
  MenuPopover,
  MenuList,
  MenuItem,
  MenuDivider,
  PositioningImperativeRef,
  ToggleButton,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  Add16Regular,
  ArrowSortDownLines16Regular,
  Beaker16Regular,
  Info16Regular,
  Pin16Regular,
  PinOff16Regular,
  QuestionCircle16Regular,
  Board16Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  Copy16Regular,
  Delete16Regular,
  Dismiss16Regular,
  DocumentCopy16Regular,
  Edit16Regular,
  Clock16Regular,
  ErrorCircle12Regular,
  ErrorCircle16Regular,
  Mail16Regular,
  Search16Regular,
  Star16Filled,
  Star16Regular,
  type FluentIcon,
} from '@fluentui/react-icons';
import { List, useListRef, type RowComponentProps } from 'react-window';
import { entityLabel, toEntityRef, type BrokerState } from '../hooks/useBroker';
import { canManage, mergeCapabilities, routingApplies, useBrokerInfo, useCapabilities } from '../hooks/useBrokerInfo';
import { useLook, useUi } from '../hooks/useSettings';
import { entityRowHeight } from '../theme/look';
import type { EntityDialogsApi } from '../hooks/useEntityDialogs';
import { useFavorites, type FavoriteEntity } from '../hooks/useFavorites';
import { fullCount, kindPlural, shortCount, timeAgo } from '../format';
import type { EntityCounts, EntityId, EntityKind, EntityNode, EntityRef, EntitySection } from '../../shared/types';
import type { Selection } from '../App';
import { Highlight } from './Highlight';
import { EntityIcon } from './EntityIcon';
import { appTokens } from '../theme/appTokens';
import { LoadError } from './LoadError';
import { LockedMenuItem, LockedTooltip } from './Locked';
import { useAllowed, type LockReason } from '../hooks/useTabEnvironment';
import type { AppError } from '../../shared/errors';
import { ShortcutKey } from './ShortcutKey';
import { CopyAsItems } from './copy/CopyMenu';

/** Section headers and titles get some room above them. */
const HEADER_HEIGHT = 40;
/** How long the pointer rests on an entity before it gets ready to be read (not while it only passes over). */
const HOVER_WARM_MS = 150;
/** Scrolled this far down, the health tiles fold to one line; back near the top they unfold. */
const FOLD_AT = 24;
const UNFOLD_AT = 4;
/** Narrower than this, the pending column gives its room to the names. */
const NARROW_WIDTH = 280;
/** Narrower than this, the scheduled column (when asked for) does. */
const ROOMY_WIDTH = 320;

/** Which entities the sidebar lists. 'transferDeadLetter': Service Bus transfer dead-letters. */
export type SidebarMode = 'all' | 'pending' | 'deadLetter' | 'transferDeadLetter';

/** How entities are ordered in each section. */
type SidebarSort = 'name' | 'problems';

const useStyles = makeStyles({
  sidebar: {
    backgroundColor: tokens.colorNeutralBackground2,
    width: '100%',
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  head: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    padding: '10px 10px 0',
    flexShrink: 0,
  },
  searchRow: { display: 'flex', alignItems: 'center', gap: '4px' },
  search: { flex: 1, minWidth: 0 },
  kbd: {
    padding: '0 4px',
    borderRadius: tokens.borderRadiusSmall,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase100,
    lineHeight: '16px',
    whiteSpace: 'nowrap',
  },
  // Health tiles: how many entities hold pending, dead-letter, transfer dead-letter messages; a click filters.
  tiles: {
    display: 'grid',
    gap: '6px',
    padding: '2px 0 6px',
  },
  tile: {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'flex-start',
    minWidth: 0,
    height: '52px',
    padding: '0 8px',
    boxSizing: 'border-box',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    overflow: 'hidden',
    transitionProperty: 'height, background-color',
    transitionDuration: tokens.durationNormal,
    transitionTimingFunction: tokens.curveEasyEase,
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
    '@media (prefers-reduced-motion: reduce)': { transitionDuration: '0.01ms' },
  },
  tileOn: {
    borderTopColor: tokens.colorCompoundBrandStroke,
    borderRightColor: tokens.colorCompoundBrandStroke,
    borderBottomColor: tokens.colorCompoundBrandStroke,
    borderLeftColor: tokens.colorCompoundBrandStroke,
    boxShadow: `inset 0 0 0 1px ${tokens.colorCompoundBrandStroke}`,
  },
  tileTop: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    fontWeight: tokens.fontWeightSemibold,
    fontVariantNumeric: 'tabular-nums',
    transitionProperty: 'gap, font-size',
    transitionDuration: tokens.durationNormal,
    '& svg': { width: '16px', height: '16px', flexShrink: 0 },
    '@media (prefers-reduced-motion: reduce)': { transitionDuration: '0.01ms' },
  },
  tilePending: { '& svg': { color: tokens.colorNeutralForeground2 } },
  tileDeadLetter: { color: appTokens.attnForeground },
  tileTransferDl: { color: appTokens.transferDlForeground },
  tileZero: { color: tokens.colorNeutralForeground3, '& svg': { color: tokens.colorNeutralForeground3 } },
  tileNum: { whiteSpace: 'nowrap' },
  tileLabel: {
    maxWidth: '100%',
    maxHeight: '14px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: '11px',
    lineHeight: '14px',
    color: tokens.colorNeutralForeground3,
    transitionProperty: 'max-height, opacity',
    transitionDuration: tokens.durationNormal,
    '@media (prefers-reduced-motion: reduce)': { transitionDuration: '0.01ms' },
  },
  // Narrow sidebar: tighter tiles, so icon and count still fit.
  tilesNarrow: {
    gap: '4px',
    '& > button': { paddingLeft: '6px', paddingRight: '6px' },
    '& [data-tile-top]': { gap: '4px', fontSize: tokens.fontSizeBase300, lineHeight: tokens.lineHeightBase300 },
  },
  // Scrolled down: the tiles fold to one line, icon and count, the label gone.
  tilesFolded: {
    '& > button': { height: '28px' },
    '& [data-tile-top]': { gap: '4px', fontSize: tokens.fontSizeBase300, lineHeight: tokens.lineHeightBase300 },
    '& [data-tile-label]': { maxHeight: 0, opacity: 0 },
  },
  listWrap: {
    flex: 1,
    minHeight: 0,
    overflowX: 'hidden',
    padding: '4px 0 8px',
  },
  rowOuter: {
    boxSizing: 'border-box',
    padding: '0 6px',
    // Nothing in a row may widen the list: no horizontal scrollbar, ever.
    overflow: 'hidden',
  },
  row: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    height: '100%',
    boxSizing: 'border-box',
    paddingRight: '6px',
    minWidth: 0,
    borderRadius: tokens.borderRadiusMedium,
    cursor: 'pointer',
    fontSize: tokens.fontSizeBase300,
    color: tokens.colorNeutralForeground1,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    // The favorite star takes the entity icon's place, so nothing on the row moves.
    ':hover [data-star] > [data-row-swap]': { display: 'none' },
    ':hover [data-star] > [data-row-star]': { display: 'inline-flex' },
    ':focus-within [data-star] > [data-row-swap]': { display: 'none' },
    ':focus-within [data-star] > [data-row-star]': { display: 'inline-flex' },
  },
  // Fluent selection: neutral background, a small brand pill on the left.
  rowSelected: {
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    fontWeight: tokens.fontWeightSemibold,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundSelected },
    '::before': {
      content: '""',
      position: 'absolute',
      left: 0,
      top: '50%',
      width: '3px',
      height: '16px',
      marginTop: '-8px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: tokens.colorCompoundBrandStroke,
    },
    '& [data-row-icon]': { color: tokens.colorCompoundBrandForeground1 },
  },
  topicRow: { color: tokens.colorNeutralForeground2 },
  // A new entity lands: it slides in and lights up once (not with reduced motion).
  rowLanded: {
    animationName: {
      '0%': { transform: 'translateX(-10px)', opacity: 0.2, backgroundColor: tokens.colorBrandBackground2 },
      '25%': { transform: 'none', opacity: 1, backgroundColor: tokens.colorBrandBackground2 },
      '100%': {},
    },
    animationDuration: '1.8s',
    animationTimingFunction: 'ease-out',
    animationIterationCount: 1,
    '@media (prefers-reduced-motion: reduce)': { animationDuration: '0.01ms' },
  },
  // A receipt read its counts again: the row glows green once. Two keyframes, so a second glow plays again.
  rowGlowA: {
    animationName: { '0%': { backgroundColor: tokens.colorPaletteGreenBackground2 }, '100%': {} },
    animationDuration: '1.6s',
    animationTimingFunction: 'ease-out',
    '@media (prefers-reduced-motion: reduce)': { animationDuration: '0.01ms' },
  },
  rowGlowB: {
    animationName: { '0%': { backgroundColor: tokens.colorPaletteGreenBackground2 }, '10%': { backgroundColor: tokens.colorPaletteGreenBackground2 }, '100%': {} },
    animationDuration: '1.6s',
    animationTimingFunction: 'ease-out',
    '@media (prefers-reduced-motion: reduce)': { animationDuration: '0.01ms' },
  },
  newPill: {
    flexShrink: 0,
    height: '16px',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: '16px',
    letterSpacing: '0.02em',
    textTransform: 'uppercase',
  },
  // A parent's children hang on a line drawn from its chevron.
  childRow: {
    '::after': {
      content: '""',
      position: 'absolute',
      left: '15px',
      top: 0,
      bottom: 0,
      width: '1px',
      backgroundColor: tokens.colorNeutralStroke2,
    },
  },
  header: {
    display: 'flex',
    alignItems: 'flex-end',
    gap: '2px',
    height: '100%',
    boxSizing: 'border-box',
    paddingBottom: '2px',
  },
  sectionBtn: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    height: '28px',
    padding: '0 6px',
    border: 'none',
    borderRadius: tokens.borderRadiusMedium,
    background: 'transparent',
    color: tokens.colorNeutralForeground3,
    fontFamily: 'inherit',
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.02em',
    textTransform: 'uppercase',
    cursor: 'pointer',
    overflow: 'hidden',
    '& > svg': { flexShrink: 0 },
    ':hover': {
      backgroundColor: tokens.colorSubtleBackgroundHover,
      color: tokens.colorNeutralForeground1,
    },
  },
  // A narrow sidebar shortens the section's name, never its count.
  sectionLabel: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  title: {
    flex: 1,
    minWidth: 0,
    display: 'block',
    height: '28px',
    lineHeight: '28px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    padding: '0 6px',
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.02em',
    textTransform: 'uppercase',
  },
  sectionFailed: { flexShrink: 0, color: tokens.colorPaletteRedForeground1 },
  sectionCount: {
    flexShrink: 0,
    whiteSpace: 'nowrap',
    fontWeight: tokens.fontWeightRegular,
    letterSpacing: 0,
    textTransform: 'none',
    color: tokens.colorNeutralForeground4,
    fontVariantNumeric: 'tabular-nums',
  },
  iconBtnLocked: {
    color: tokens.colorNeutralForegroundDisabled,
    cursor: 'default',
    ':hover': { backgroundColor: 'transparent', color: tokens.colorNeutralForegroundDisabled },
  },
  iconBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '24px',
    height: '24px',
    padding: 0,
    border: 'none',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground3,
    cursor: 'pointer',
    flexShrink: 0,
    ':hover': {
      backgroundColor: tokens.colorSubtleBackgroundHover,
      color: tokens.colorNeutralForeground1,
    },
  },
  starOn: { color: tokens.colorBrandForeground1 },
  // The entity icon, or the favorite star in its place while the row is hovered.
  iconCell: { display: 'inline-flex', flexShrink: 0, width: '16px', height: '16px' },
  swap: { display: 'inline-flex' },
  starBtn: {
    display: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    width: '16px',
    height: '16px',
    padding: 0,
    border: 'none',
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground3,
    cursor: 'pointer',
    ':hover': { color: tokens.colorNeutralForeground1 },
  },
  chevron: {
    width: '16px',
    height: '16px',
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: tokens.colorNeutralForeground3,
  },
  rowIcon: {
    flexShrink: 0,
    color: tokens.colorNeutralForeground3,
  },
  rowName: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  where: {
    color: tokens.colorNeutralForeground3,
    fontWeight: tokens.fontWeightRegular,
  },
  // Indicators: fixed columns at the end of the row, empty when the count is zero.
  slots: {
    flexShrink: 0,
    display: 'grid',
    columnGap: '2px',
  },
  slot: { display: 'flex', justifyContent: 'flex-end', minWidth: 0 },
  ind: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    fontWeight: tokens.fontWeightRegular,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    color: tokens.colorNeutralForeground2,
    '& svg': { width: '14px', height: '14px', flexShrink: 0, color: tokens.colorNeutralForeground3 },
  },
  indDeadLetter: {
    color: appTokens.attnForeground,
    fontWeight: tokens.fontWeightSemibold,
    '& svg': { color: appTokens.attnForeground },
  },
  indTransferDl: {
    color: appTokens.transferDlForeground,
    fontWeight: tokens.fontWeightSemibold,
    '& svg': { color: appTokens.transferDlForeground },
  },
  loaderRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    height: '100%',
    paddingLeft: '8px',
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
  },
  skeletonRow: {
    display: 'flex',
    alignItems: 'center',
    height: '100%',
    paddingRight: '8px',
  },
  empty: {
    // The row is as wide as the list: its padding goes inside.
    boxSizing: 'border-box',
    padding: '8px 14px',
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    // A long search without spaces breaks rather than widening the list.
    overflowWrap: 'anywhere',
    overflow: 'hidden',
  },
  // A section or a parent's children that couldn't be listed: one row, with Retry.
  errorRow: {
    height: '100%',
    paddingLeft: '8px',
  },
  errorRowChild: {
    paddingLeft: '32px',
  },
  // Narrow: the error keeps its Retry button, its indent gives way.
  errorRowNarrow: {
    paddingLeft: '4px',
  },
  // Without the console (ActiveMQ, Artemis): the queues shown are the ones pinned.
  pinNote: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    margin: '0 8px 6px',
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    '& svg': { flexShrink: 0, marginTop: '1px', color: tokens.colorNeutralForeground3 },
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '6px 14px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    flexShrink: 0,
  },
  footerText: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
});

interface Props {
  broker: BrokerState;
  selection: Selection;
  onSelect: (s: Selection) => void;
  filter: string;
  onFilterChange: (value: string) => void;
  mode: SidebarMode;
  onModeChange: (mode: SidebarMode) => void;
  /** Child lists still loading for the filter. */
  pending: boolean;
  dialogs: EntityDialogsApi;
  /** Favorites are kept per namespace (or broker). */
  namespace: string | null;
  /** The search box, focused by Ctrl Shift F (Ctrl K is the command bar's box). */
  searchRef?: RefObject<HTMLInputElement | null>;
  /** Opens "Same idea, different words" (a ? next to section titles); absent: no ?. */
  onGlossary?: () => void;
  /** The saved connection shown: pinned queues are kept with it. */
  savedId?: string | null;
  /** The sidebar's width in px: narrow, rows give up columns rather than scroll sideways. */
  width?: number;
  /** An entity just created: its section (and parent) open, the list scrolls to it, it lands and says New. */
  landed?: EntityRef | null;
}

/** What a right-click was on: an entity, or a section header ("new …"). */
type ContextTarget = { kind: 'entity'; node: EntityRef; counts?: EntityCounts } | { kind: 'section'; create: EntityKind };

// Flattened tree: a single virtualized list of these rows, so indentation
// and chevrons stay consistent and there is a single scroll container.
type Row =
  | { kind: 'overview' }
  | { kind: 'title'; label: string }
  | { kind: 'fav'; fav: FavoriteEntity; node?: EntityNode }
  | { kind: 'section'; section: EntitySection; count: string; loading: boolean; expanded: boolean; failed: boolean }
  | {
      kind: 'entity';
      node: EntityNode;
      depth: 0 | 1;
      /** It holds entities listed under it (a topic's subscriptions). */
      expandable: boolean;
      expanded: boolean;
      loading: boolean;
      /** Its children's counts added up (once listed), shown while it is collapsed. */
      sum?: EntityCounts;
      selectable: boolean;
    }
  /** The built-in entities of a section (RabbitMQ's amq.* exchanges), folded. */
  | { kind: 'builtin'; sectionKind: EntityKind; label: string; count: number; expanded: boolean }
  | { kind: 'skeleton'; depth: number; key: string }
  | { kind: 'loader'; key: string; label: string }
  | { kind: 'empty'; text: string }
  /** A section (or a parent's children) that couldn't be listed. */
  | { kind: 'error'; key: string; title: string; error: AppError; parent?: EntityId };

interface RowData {
  styles: ReturnType<typeof useStyles>;
  needle: string;
  onSelect: (s: Selection) => void;
  onContextMenu: (e: React.MouseEvent, target: ContextTarget) => void;
  onToggleSection: (kind: EntityKind) => void;
  onToggleNode: (node: EntityNode) => void;
  onCreate: (kind: EntityKind) => void;
  canCreate: (kind: EntityKind) => boolean;
  /** Creating is locked by the tab's environment: the + stays, greyed. */
  createLock?: LockReason;
  onGlossary?: () => void;
  onToggleBuiltIn: (kind: EntityKind) => void;
  /** Queues are pinned by name here (ActiveMQ without its console). */
  onPin?: () => void;
  isFavorite: (id: EntityId) => boolean;
  onToggleFavorite: (node: EntityRef) => void;
  /** Lists every section again (a section that couldn't be listed). */
  onRetrySections: () => void;
  /** Lists a parent's children again. */
  onRetryChildren: (parent: EntityId) => void;
  /** The pointer enters (an entity) or leaves a row: an entity it rests on gets ready to be read. */
  onHover: (node: EntityRef | null) => void;
  /** Which indicator columns rows show. */
  slots: Slots;
  /** The sidebar is narrow: rows give up indents and columns before they would overflow. */
  narrow: boolean;
}

/** The indicator columns at the end of the rows. */
interface Slots {
  /** Settings › What's shown › Message counts. */
  on: boolean;
  /** Settings › What's shown › Scheduled count, where the broker has them. */
  scheduled: boolean;
  /** Dropped when the sidebar is narrow: the names need the room more. */
  pending: boolean;
  /** Service Bus: transfer dead-letters. */
  transferDeadLetter: boolean;
  /** The columns' widths (CSS grid template), the same on every row so counts line up. */
  columns: string;
}

type IndicatorKind = 'scheduled' | 'pending' | 'deadLetter' | 'transferDeadLetter';

const INDICATORS: Record<IndicatorKind, { icon: FluentIcon; one: string; many: string }> = {
  scheduled: { icon: Clock16Regular, one: 'scheduled message', many: 'scheduled messages' },
  pending: { icon: Mail16Regular, one: 'pending message', many: 'pending messages' },
  deadLetter: { icon: ErrorCircle16Regular, one: 'dead-letter message', many: 'dead-letter messages' },
  transferDeadLetter: { icon: Beaker16Regular, one: 'transfer dead-letter message', many: 'transfer dead-letter messages' },
};

function countOf(counts: EntityCounts | undefined, kind: IndicatorKind): number {
  if (!counts) return 0;
  if (kind === 'pending') return counts.active ?? 0;
  if (kind === 'transferDeadLetter') return counts.transferDeadLetter ?? 0;
  return counts[kind] ?? 0;
}

/** "1,240 pending messages", for tooltips and screen readers. */
function describeCount(kind: IndicatorKind, n: number): string {
  return `${fullCount(n)} ${n === 1 ? INDICATORS[kind].one : INDICATORS[kind].many}`;
}

/** Counts as the filters see them: a dead-letter queue's messages are dead letters. */
function flagCounts(n: EntityNode): EntityCounts | undefined {
  if (n.role !== 'dead-letter' || !n.counts) return n.counts;
  return { ...n.counts, active: 0, deadLetter: (n.counts.deadLetter ?? 0) + (n.counts.active ?? 0) };
}

/** A parent's children's counts added up (a topic's subscriptions). */
function sumCounts(children: EntityNode[]): EntityCounts {
  const sum = { active: 0, deadLetter: 0, transferDeadLetter: 0, scheduled: 0 };
  for (const c of children) {
    const counts = flagCounts(c);
    sum.active += counts?.active ?? 0;
    sum.deadLetter += counts?.deadLetter ?? 0;
    sum.transferDeadLetter += counts?.transferDeadLetter ?? 0;
    sum.scheduled += counts?.scheduled ?? 0;
  }
  return sum;
}

/** "Problems first": transfer dead-letters, then dead-letters, then pending messages; ties keep their order. */
function byProblems(a: EntityCounts | undefined, b: EntityCounts | undefined): number {
  return (
    countOf(b, 'transferDeadLetter') - countOf(a, 'transferDeadLetter') ||
    countOf(b, 'deadLetter') - countOf(a, 'deadLetter') ||
    countOf(b, 'pending') - countOf(a, 'pending')
  );
}
const sectionKey = (kind: EntityKind): string => `section:${kind}`;
const nodeKey = (id: EntityId): string => `node:${id}`;

/** "a queue", "an exchange". */
function withArticle(kind: string): string {
  return `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`;
}

export function Sidebar({
  broker,
  selection,
  onSelect,
  filter,
  onFilterChange,
  mode,
  onModeChange,
  pending,
  dialogs,
  namespace,
  searchRef,
  onGlossary,
  savedId,
  width = 0,
  landed = null,
}: Props) {
  const styles = useStyles();
  const ui = useUi();
  const caps = useCapabilities();
  const brokerKind = useBrokerInfo()?.broker;
  // A change the tab's environment locks stays in the menus, greyed (Settings › Environments).
  const allowed = useAllowed();
  const manageLock = allowed.locked('manage');
  const purgeLock = allowed.locked('purge');
  const manage = !manageLock;
  const favorites = useFavorites(namespace);
  const [sort, setSort] = useState<SidebarSort>('name');
  // Scrolled down, the health tiles fold to one line: icon and count.
  const [folded, setFolded] = useState(false);
  const [menuTarget, setMenuTarget] = useState<ContextTarget | null>(null);
  // "Pin a queue" (ActiveMQ without its console, design D10).
  const [pinOpen, setPinOpen] = useState(false);
  const pin = async (change: { add?: string; remove?: EntityId }): Promise<void> => {
    await broker.changePinnedQueues(change, savedId ?? undefined);
  };
  const [menuOpen, setMenuOpen] = useState(false);
  const positioningRef = useRef<PositioningImperativeRef>(null);

  const onCreate = useCallback((kind: EntityKind) => dialogs.create(kind), [dialogs]);
  const canCreate = useCallback((kind: EntityKind) => canManage(caps, 'create', kind), [caps]);
  // Duplicate…: a creation filled from the entity, where it has settings to copy
  // (ActiveMQ Classic destinations have a name only).
  const duplicable = (node: EntityRef): boolean =>
    (brokerKind === 'servicebus' || brokerKind === 'rabbitmq' || brokerKind === 'artemis') && canManage(caps, 'create', node.kind);

  // Sections and parent entities start collapsed; expansion is opt-in.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // Under an active filter, sections and parents are open by default; this
  // tracks the ones the user has explicitly collapsed so the default-open
  // behavior is preserved.
  const [filterCollapsed, setFilterCollapsed] = useState<Set<string>>(() => new Set());

  const openContextMenu = useCallback(
    (e: React.MouseEvent, target: ContextTarget) => {
      e.preventDefault();
      e.stopPropagation();
      setMenuTarget(target);
      setMenuOpen(true);
      const x = e.clientX;
      const y = e.clientY;
      // Defer so the imperative ref is attached.
      requestAnimationFrame(() => {
        positioningRef.current?.setTarget({
          getBoundingClientRect: () =>
            ({ x, y, left: x, top: y, right: x, bottom: y, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect,
        });
      });
    },
    [],
  );

  const needle = filter.trim().toLowerCase();
  const withMessages = mode === 'pending';
  const withDeadLetter = mode === 'deadLetter';
  const withTransferDl = mode === 'transferDeadLetter';
  const flagsActive = withMessages || withDeadLetter || withTransferDl;
  const anyFilter = needle.length > 0 || flagsActive;

  const matchesFlags = useCallback(
    (counts: EntityCounts | undefined): boolean => {
      if (withMessages && (counts?.active ?? 0) <= 0) return false;
      if (withDeadLetter && (counts?.deadLetter ?? 0) <= 0) return false;
      if (withTransferDl && (counts?.transferDeadLetter ?? 0) <= 0) return false;
      return true;
    },
    [withMessages, withDeadLetter, withTransferDl],
  );
  const nameMatches = useCallback((name: string): boolean => !!needle && name.toLowerCase().includes(needle), [needle]);

  // Every listed entity by id: favorites show their current counts.
  const index = useMemo(() => {
    const map = new Map<EntityId, EntityNode>();
    for (const list of Object.values(broker.roots)) for (const n of list) map.set(n.id, n);
    for (const list of Object.values(broker.children)) for (const n of list) map.set(n.id, n);
    return map;
  }, [broker.roots, broker.children]);

  // Every parent's children are listed in the background (useBroker): a
  // filter must know which ones match, so it doesn't wait for the listing.
  const listing = Object.values(broker.loadingRoots).some(Boolean);
  const listChildrenEarly = broker.listChildrenEarly;
  useEffect(() => listChildrenEarly(anyFilter), [anyFilter, listChildrenEarly]);

  // Forget per-parent collapses once the filter is cleared, so the next search
  // starts with all matching parents open again.
  useEffect(() => {
    if (!anyFilter) setFilterCollapsed((prev) => (prev.size ? new Set() : prev));
  }, [anyFilter]);

  const toggle = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleFiltered = useCallback((id: string) => {
    setFilterCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const onToggleSection = useCallback(
    (kind: EntityKind) => {
      // Under a filter, sections are open by default — track explicit collapses
      // in the filter-scoped set so toggling actually changes the visible state.
      if (anyFilter) toggleFiltered(sectionKey(kind));
      else toggle(sectionKey(kind));
    },
    [anyFilter, toggle, toggleFiltered],
  );

  const onToggleBuiltIn = useCallback(
    (kind: EntityKind) => {
      if (anyFilter) toggleFiltered(`builtin:${kind}`);
      else toggle(`builtin:${kind}`);
    },
    [anyFilter, toggle, toggleFiltered],
  );

  const onToggleNode = useCallback(
    (node: EntityNode) => {
      const key = nodeKey(node.id);
      if (anyFilter) {
        toggleFiltered(key);
        return;
      }
      // Lazy-load the children the first time a parent is opened.
      if (!expanded.has(key) && broker.children[node.id] === undefined && !broker.loadingChildren[node.id]) {
        void broker.loadChildren(node.id);
      }
      toggle(key);
    },
    [anyFilter, expanded, broker, toggle, toggleFiltered],
  );

  // The health tiles: entities (among those listed) holding pending, dead-letter, transfer dead-letter messages.
  const health = useMemo(() => {
    const touched = { pending: 0, deadLetter: 0, transferDeadLetter: 0 };
    for (const node of index.values()) {
      const counts = flagCounts(node);
      if (countOf(counts, 'pending') > 0) touched.pending += 1;
      if (countOf(counts, 'deadLetter') > 0) touched.deadLetter += 1;
      if (countOf(counts, 'transferDeadLetter') > 0) touched.transferDeadLetter += 1;
    }
    return touched;
  }, [index]);

  // Opens in the detail area: what holds messages, what has routing to show (an exchange, an Artemis address).
  const selectable = useCallback(
    (n: EntityRef): boolean => n.browsable || routingApplies(caps, n) || n.kind === 'address',
    [caps],
  );

  const problemsFirst = sort === 'problems';

  // Build the flattened list of visible rows from the collapse state.
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [{ kind: 'overview' }];

    const favRows: Row[] = [];
    for (const fav of favorites.favorites) {
      const node = index.get(fav.id);
      const label = fav.parent ? `${fav.parent.name}/${fav.name}` : fav.name;
      if (needle && !label.toLowerCase().includes(needle)) continue;
      if (flagsActive && (!node || !matchesFlags(flagCounts(node)))) continue;
      favRows.push({ kind: 'fav', fav, node });
    }
    if (favRows.length > 0) out.push({ kind: 'title', label: 'Favorites' }, ...favRows);

    let shown = 0;
    for (const section of broker.sections) {
      const all = broker.roots[section.kind] ?? [];
      const loading = !!broker.loadingRoots[section.kind];
      const childrenMatching = (n: EntityNode): EntityNode[] | undefined => {
        const kids = broker.children[n.id];
        const shown =
          !kids || !anyFilter
            ? kids
            : kids.filter((c) => (!needle || nameMatches(n.name) || nameMatches(c.name)) && matchesFlags(flagCounts(c)));
        return shown && problemsFirst ? [...shown].sort((a, b) => byProblems(flagCounts(a), flagCounts(b))) : shown;
      };
      // A parent counts as its children added up (once they are listed).
      const countsOf = (n: EntityNode): EntityCounts | undefined => {
        if (!n.childKind) return flagCounts(n);
        const kids = broker.children[n.id];
        return kids ? sumCounts(kids) : undefined;
      };
      const visible = !anyFilter
        ? all
        : all.filter((n) => {
            if (!n.childKind) return (!needle || nameMatches(n.name)) && matchesFlags(flagCounts(n));
            // A parent whose own name matches shows all its children (flags
            // still apply), so an empty or new one can be found by name.
            if (nameMatches(n.name) && !flagsActive) return true;
            const kids = childrenMatching(n);
            if (kids === undefined) return true; // not loaded yet — keep visible
            return kids.length > 0 || ((!needle || nameMatches(n.name)) && n.browsable && matchesFlags(flagCounts(n)));
          });
      shown += visible.length;
      const sectionExpanded = anyFilter ? !filterCollapsed.has(sectionKey(section.kind)) : expanded.has(sectionKey(section.kind));
      out.push({
        kind: 'section',
        section,
        count: anyFilter ? `${fullCount(visible.length)} of ${fullCount(all.length)}` : fullCount(all.length),
        // While collapsed there are no skeleton rows, so the header spinner is
        // the only loading signal.
        loading: loading && (all.length > 0 || !sectionExpanded),
        expanded: sectionExpanded,
        // Seen even folded: the section's list is missing or incomplete.
        failed: !loading && !!broker.sectionErrors[section.kind],
      });
      if (!sectionExpanded) continue;
      if (loading && all.length === 0) {
        for (let i = 0; i < 5; i++) out.push({ kind: 'skeleton', depth: 1, key: `${section.kind}-sk${i}` });
        continue;
      }
      const sectionError = broker.sectionErrors[section.kind];
      if (sectionError && !loading) {
        out.push({
          kind: 'error',
          key: `${section.kind}-error`,
          title: `Couldn’t list ${section.label.toLowerCase()}`,
          error: sectionError,
        });
      }
      // Built-in entities (amq.* exchanges) go last, folded; dead-letter queues just before them.
      // "Problems first" puts the entities with transfer dead-letter, dead-letter, pending messages on top.
      const rank = (n: EntityNode): number => (n.role ? 1 : 0);
      const own = visible
        .filter((n) => !n.builtIn)
        .sort((a, b) => (problemsFirst ? byProblems(countsOf(a), countsOf(b)) : 0) || rank(a) - rank(b));
      const builtIns = visible.filter((n) => n.builtIn);
      const builtInKey = `builtin:${section.kind}`;
      const builtInOpen = anyFilter ? !filterCollapsed.has(builtInKey) : expanded.has(builtInKey);
      const listed = [...own, ...(builtInOpen ? builtIns : [])];
      for (const n of listed) {
        if (builtInOpen && n === builtIns[0]) {
          out.push({ kind: 'builtin', sectionKind: section.kind, label: `Built-in ${section.label.toLowerCase()}`, count: builtIns.length, expanded: true });
        }
        const expandable = !!n.childKind;
        const open = expandable && (anyFilter ? !filterCollapsed.has(nodeKey(n.id)) : expanded.has(nodeKey(n.id)));
        const kids = childrenMatching(n);
        const loadingKids = !!broker.loadingChildren[n.id] && !broker.children[n.id];
        const sum = expandable ? countsOf(n) : undefined;
        out.push({ kind: 'entity', node: n, depth: 0, expandable, expanded: open, loading: loadingKids, sum, selectable: selectable(n) });
        if (!open) continue;
        const childError = broker.childErrors[n.id];
        if (loadingKids) {
          for (let i = 0; i < 3; i++) out.push({ kind: 'skeleton', depth: 2, key: `${n.id}-sk${i}` });
        } else if (childError && !kids) {
          out.push({ kind: 'error', key: `${n.id}-error`, title: `Couldn’t list its ${n.childKind ? kindPlural(n.childKind) : 'entities'}`, error: childError, parent: n.id });
        } else {
          for (const c of kids ?? []) {
            out.push({ kind: 'entity', node: c, depth: 1, expandable: false, expanded: false, loading: false, selectable: selectable(c) });
          }
        }
      }
      if (builtIns.length > 0 && !builtInOpen) {
        out.push({ kind: 'builtin', sectionKind: section.kind, label: `Built-in ${section.label.toLowerCase()}`, count: builtIns.length, expanded: false });
      }
      if (loading && all.length > 0) out.push({ kind: 'loader', key: `${section.kind}-more`, label: 'Loading more…' });
    }

    const nothing = anyFilter && !listing && !pending && favRows.length === 0 && shown === 0;
    if (nothing) {
      out.push({
        kind: 'empty',
        text: needle
          ? `Nothing matches “${filter.trim()}”. Try part of the name${flagsActive ? ', or switch the filter back to All' : ''}.`
          : withDeadLetter
            ? 'No entity has dead-letter messages.'
            : withTransferDl
              ? 'No entity has transfer dead-letter messages.'
              : 'No entity has messages waiting.',
      });
    }
    return out;
  }, [
    favorites.favorites,
    index,
    broker.sections,
    broker.roots,
    broker.children,
    broker.loadingRoots,
    broker.loadingChildren,
    broker.sectionErrors,
    broker.childErrors,
    anyFilter,
    expanded,
    filterCollapsed,
    needle,
    filter,
    flagsActive,
    withDeadLetter,
    withTransferDl,
    problemsFirst,
    pending,
    listing,
    matchesFlags,
    nameMatches,
    selectable,
  ]);

  const selKey = selection?.id ?? '';

  // The indicator columns: pending, dead-letter, transfer dead-letter (Service Bus), and scheduled when asked for.
  // Narrow, only the problems keep a column, so a row always fits without scrolling sideways.
  const narrow = width > 0 && width < NARROW_WIDTH;
  const showTransferDl = !!caps.transferDeadLetter;
  // A fourth column needs a roomier sidebar still.
  const showScheduled = ui.sidebar.scheduledCount && caps.scheduledMessages && !(width > 0 && width < ROOMY_WIDTH);
  const slots = useMemo<Slots>(() => {
    const columns = [showScheduled && '40px', !narrow && '42px', '40px', showTransferDl && '36px'].filter(Boolean).join(' ');
    return { on: ui.sidebar.counts, scheduled: showScheduled, pending: !narrow, transferDeadLetter: showTransferDl, columns };
  }, [ui.sidebar.counts, showScheduled, narrow, showTransferDl]);

  // react-window memoizes rows on the values inside `rowProps`, so `rows` must
  // be passed there: its identity change is what re-renders already-mounted rows
  // (section headers, counts, spinners) as data streams in. Handlers/styles go
  // through a ref instead — rows re-read them on each render triggered by a
  // `rows`/`selKey` change, without busting the memo on unrelated re-renders.
  // An entity the pointer rests on gets ready to be read (its link opened),
  // so a click shows its messages a few round trips sooner. Only where
  // reading leaves messages untouched.
  const hoverTimer = useRef<number | undefined>(undefined);
  const warmEntity = broker.warmEntity;
  const hoverEntity = useCallback(
    (node: EntityRef | null): void => {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = undefined;
      if (!node?.browsable) return;
      const nodeCaps = mergeCapabilities(caps, node.capabilities);
      if (nodeCaps.browse !== 'peek' || nodeCaps.readRefused) return;
      hoverTimer.current = window.setTimeout(() => warmEntity(node.id), HOVER_WARM_MS);
    },
    [caps, warmEntity],
  );
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  const rowData: RowData = {
    styles,
    needle,
    onSelect,
    onContextMenu: openContextMenu,
    onToggleSection,
    onToggleNode,
    onCreate,
    canCreate,
    createLock: manageLock,
    onGlossary,
    onToggleBuiltIn,
    onPin: caps.pinQueues ? () => setPinOpen(true) : undefined,
    isFavorite: favorites.isFavorite,
    onToggleFavorite: favorites.toggle,
    onRetrySections: () => void broker.refresh(),
    onRetryChildren: (parent) => void broker.loadChildren(parent),
    onHover: hoverEntity,
    slots,
    narrow,
  };
  const dataRef = useRef<RowData>(rowData);
  dataRef.current = rowData;

  const RowComponent = useMemo(
    () =>
      function VirtualRow({
        index: rowIndex,
        style,
        selKey: sk,
        rows: rs,
        landed: ld,
        flash,
        glow: gl,
      }: RowComponentProps<{
        selKey: string;
        rows: Row[];
        manage: boolean;
        lock: string;
        favKeys: string;
        slotsKey: string;
        landed: string;
        flash: boolean;
        glow: string;
      }>) {
        const d = dataRef.current;
        const st = d.styles;
        const row = rs[rowIndex];
        if (!row) return null;
        // "<parity>:<id>\n<id>…": the entities a receipt just counted again.
        const glowIds = gl ? gl.slice(2).split('\n') : [];
        const glowClass = (id: string | undefined) => (id && glowIds.includes(id) ? (gl[0] === '1' ? st.rowGlowA : st.rowGlowB) : undefined);

        /** The entity's icon; while the row is hovered, the favorite star in its place (selectable entities). */
        const iconCell = (icon: React.ReactNode, node?: EntityRef) => {
          const on = node ? d.isFavorite(node.id) : false;
          return (
            <span className={st.iconCell} data-star={node ? '' : undefined}>
              <span className={st.swap} data-row-swap="">
                {icon}
              </span>
              {node && (
                <button
                  type="button"
                  className={mergeClasses(st.starBtn, on && st.starOn)}
                  data-row-star=""
                  title={on ? 'Remove from favorites' : 'Add to favorites'}
                  aria-label={on ? 'Remove from favorites' : 'Add to favorites'}
                  aria-pressed={on}
                  onClick={(e) => {
                    e.stopPropagation();
                    d.onToggleFavorite(node);
                  }}
                >
                  {on ? <Star16Filled /> : <Star16Regular />}
                </button>
              )}
            </span>
          );
        };

        switch (row.kind) {
          case 'overview': {
            const isSel = sk === '';
            return (
              <div style={style} className={st.rowOuter}>
                <div
                  className={mergeClasses(st.row, isSel && st.rowSelected)}
                  style={{ paddingLeft: 8 }}
                  onClick={() => d.onSelect(null)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') d.onSelect(null);
                  }}
                >
                  <Board16Regular className={st.rowIcon} data-row-icon="" />
                  <span className={st.rowName}>Overview</span>
                </div>
              </div>
            );
          }
          case 'title':
            return (
              <div style={style} className={st.rowOuter}>
                <div className={st.header}>
                  <span className={st.title}>{row.label}</span>
                </div>
              </div>
            );
          case 'section': {
            const { section } = row;
            const creatable = d.canCreate(section.kind);
            return (
              <div style={style} className={st.rowOuter}>
                <div className={st.header} onContextMenu={(e) => creatable && d.onContextMenu(e, { kind: 'section', create: section.kind })}>
                  <button
                    type="button"
                    className={st.sectionBtn}
                    aria-expanded={row.expanded}
                    onClick={() => d.onToggleSection(section.kind)}
                  >
                    {row.expanded ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                    <span className={st.sectionLabel}>{section.label}</span>
                    <span className={st.sectionCount}>{row.count}</span>
                    {row.loading && <Spinner size="extra-tiny" />}
                    {row.failed && (
                      <ErrorCircle12Regular
                        className={st.sectionFailed}
                        aria-label={`Couldn’t list ${section.label.toLowerCase()}`}
                      />
                    )}
                  </button>
                  {d.onPin && section.kind === 'queue' && (
                    <button type="button" className={st.iconBtn} title="Pin a queue" aria-label="Pin a queue" onClick={d.onPin}>
                      <Pin16Regular />
                    </button>
                  )}
                  {d.onGlossary && (
                    <button
                      type="button"
                      className={st.iconBtn}
                      title={`What is ${withArticle(section.kind)} here? Same idea, different words`}
                      aria-label={`What is ${withArticle(section.kind)} here?`}
                      onClick={d.onGlossary}
                    >
                      <QuestionCircle16Regular />
                    </button>
                  )}
                  {creatable && d.createLock && (
                    <LockedTooltip reason={d.createLock}>
                      <button
                        type="button"
                        className={mergeClasses(st.iconBtn, st.iconBtnLocked)}
                        aria-label={`New ${section.kind}, locked`}
                        aria-disabled="true"
                      >
                        <Add16Regular />
                      </button>
                    </LockedTooltip>
                  )}
                  {creatable && !d.createLock && (
                    <button
                      type="button"
                      className={st.iconBtn}
                      title={`New ${section.kind}`}
                      aria-label={`New ${section.kind}`}
                      onClick={() => d.onCreate(section.kind)}
                    >
                      <Add16Regular />
                    </button>
                  )}
                </div>
              </div>
            );
          }
          case 'entity': {
            const n = row.node;
            const ref = toEntityRef(n);
            const isSel = sk === n.id;
            const label = n.parent ? `${n.parent.name} / ${n.name}` : n.name;
            // A parent shows its children's counts added up, while it is collapsed.
            const counts = row.expandable ? (row.expanded ? undefined : row.sum) : flagCounts(n);
            const activate = (): void => {
              if (row.selectable) d.onSelect(ref);
              else if (row.expandable) d.onToggleNode(n);
            };
            return (
              <div style={style} className={st.rowOuter}>
                <div
                  className={mergeClasses(
                    st.row,
                    !row.selectable && st.topicRow,
                    row.depth > 0 && st.childRow,
                    isSel && st.rowSelected,
                    flash && ld === n.id && st.rowLanded,
                    glowClass(n.id),
                  )}
                  style={{ paddingLeft: row.depth > 0 ? 32 : 8 }}
                  onClick={activate}
                  onMouseEnter={() => d.onHover(row.selectable && !isSel ? ref : null)}
                  onMouseLeave={() => d.onHover(null)}
                  onContextMenu={(e) => d.onContextMenu(e, { kind: 'entity', node: ref, counts: n.counts })}
                  title={rowTitle(
                    n.detail ? `${label} · ${n.detail}` : label,
                    counts,
                    d.slots,
                    row.expandable && n.childKind ? `in its ${kindPlural(n.childKind)}` : undefined,
                  )}
                  aria-expanded={row.expandable ? row.expanded : undefined}
                >
                  {row.expandable && (
                    <span
                      className={st.chevron}
                      onClick={(e) => {
                        // The chevron opens the parent; the row itself may be selectable.
                        e.stopPropagation();
                        d.onToggleNode(n);
                      }}
                    >
                      {row.expanded ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                    </span>
                  )}
                  {iconCell(
                    n.role === 'dead-letter' ? (
                      <ErrorCircle16Regular className={st.rowIcon} data-row-icon="" />
                    ) : n.role === 'expiry' ? (
                      <Clock16Regular className={st.rowIcon} data-row-icon="" />
                    ) : (
                      <EntityIcon kind={n.kind} className={st.rowIcon} data-row-icon="" />
                    ),
                    row.selectable ? ref : undefined,
                  )}
                  <span className={st.rowName}>
                    <Highlight text={n.name} needle={d.needle} />
                    {n.role ? (
                      <span className={st.where}> · {n.role === 'dead-letter' ? 'dead letters' : 'expired messages'}</span>
                    ) : (
                      n.detail && <span className={st.where}> · {n.detail}</span>
                    )}
                  </span>
                  {ld === n.id && <span className={st.newPill}>New</span>}
                  {row.loading && <Spinner size="extra-tiny" />}
                  <Indicators counts={counts} slots={d.slots} />
                </div>
              </div>
            );
          }
          case 'fav': {
            const { fav, node } = row;
            const ref = node ? toEntityRef(node) : undefined;
            const isSel = sk === fav.id;
            return (
              <div style={style} className={st.rowOuter}>
                <div
                  className={mergeClasses(st.row, isSel && st.rowSelected, !node && st.topicRow, glowClass(node?.id))}
                  style={{ paddingLeft: 8 }}
                  // Until it is listed, its broker details (and counts) aren't known.
                  onClick={() => ref && d.onSelect(ref)}
                  onMouseEnter={() => d.onHover(ref && !isSel ? ref : null)}
                  onMouseLeave={() => d.onHover(null)}
                  onContextMenu={(e) => ref && d.onContextMenu(e, { kind: 'entity', node: ref, counts: node?.counts })}
                  title={rowTitle(fav.parent ? `${fav.parent.name} / ${fav.name}` : fav.name, node && flagCounts(node), d.slots)}
                >
                  {iconCell(
                    <EntityIcon kind={fav.kind} className={st.rowIcon} data-row-icon="" />,
                    ref ?? { ...fav, browsable: true, sendable: false },
                  )}
                  <span className={st.rowName}>
                    <Highlight text={fav.name} needle={d.needle} />
                    {fav.parent && <span className={st.where}> · {fav.parent.name}</span>}
                  </span>
                  <Indicators counts={node && flagCounts(node)} slots={d.slots} />
                </div>
              </div>
            );
          }
          case 'builtin':
            return (
              <div style={style} className={st.rowOuter}>
                <div
                  className={mergeClasses(st.row, st.topicRow)}
                  style={{ paddingLeft: 8 }}
                  role="button"
                  tabIndex={0}
                  aria-expanded={row.expanded}
                  title={`Made by the broker itself: ${row.count}`}
                  onClick={() => d.onToggleBuiltIn(row.sectionKind)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      d.onToggleBuiltIn(row.sectionKind);
                    }
                  }}
                >
                  <span className={st.chevron}>{row.expanded ? <ChevronDown16Regular /> : <ChevronRight16Regular />}</span>
                  <span className={mergeClasses(st.rowName, st.where)}>{row.label}</span>
                  <span className={st.where}>{row.count}</span>
                </div>
              </div>
            );
          case 'skeleton':
            return (
              <div style={style} className={st.rowOuter}>
                <div className={st.skeletonRow} style={{ paddingLeft: row.depth > 1 ? 32 : 8 }}>
                  <Skeleton aria-label="Loading" style={{ width: '70%' }}>
                    <SkeletonItem shape="rectangle" size={16} />
                  </Skeleton>
                </div>
              </div>
            );
          case 'loader':
            return (
              <div style={style} className={st.rowOuter}>
                <div className={st.loaderRow}>
                  <Spinner size="extra-tiny" />
                  {row.label}
                </div>
              </div>
            );
          case 'empty':
            return (
              <div style={style} className={st.empty}>
                {row.text}
              </div>
            );
          case 'error':
            return (
              <div style={style} className={st.rowOuter}>
                <LoadError
                  size="inline"
                  className={mergeClasses(
                    st.errorRow,
                    row.parent !== undefined && st.errorRowChild,
                    d.narrow && st.errorRowNarrow,
                  )}
                  title={row.title}
                  error={row.error}
                  onRetry={() => (row.parent !== undefined ? d.onRetryChildren(row.parent) : d.onRetrySections())}
                />
              </div>
            );
          default:
            return null;
        }
      },
    [],
  );

  // Settings › Theme & colors › Density.
  const rowSize = entityRowHeight(useLook());
  const rowHeight = useCallback(
    (i: number, props: { rows: Row[] }): number => {
      const row = props.rows[i];
      if (row?.kind === 'section' || row?.kind === 'title') return HEADER_HEIGHT;
      if (row?.kind === 'empty') {
        // As many 16 px lines as the text needs at this width (about 6 px a character), never cut.
        const perLine = Math.max(12, ((width || 320) - 28) / 6);
        return Math.max(72, 24 + 16 * Math.ceil(row.text.length / perLine));
      }
      return rowSize;
    },
    [rowSize, width],
  );

  // "Counts updated 12 s ago", kept current.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (broker.countsUpdatedAt === null) return;
    const id = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, [broker.countsUpdatedAt]);

  const showSpinner = pending && (filter.trim().length > 0 || listing);
  const target = menuTarget?.kind === 'entity' ? menuTarget : null;
  const targetCaps = target ? mergeCapabilities(caps, target.node.capabilities) : caps;
  // What can be found: each section's entities, and the queues listed under Artemis addresses.
  const findable = broker.sections.map((s) => s.kind);
  if (findable.includes('address') && !findable.includes('queue')) findable.push('queue');
  const searchLabel = `Find ${findable.map((k) => withArticle(k)).join(' or ') || 'an entity'}`;

  // The health tiles fold once the list is scrolled, if it can still scroll once they have.
  const listRef = useListRef(null);
  const onListScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const room = el.scrollHeight - el.clientHeight;
    setFolded((was) => (was ? el.scrollTop > UNFOLD_AT : el.scrollTop > FOLD_AT && room > 3 * FOLD_AT));
  }, []);
  // A new entity: open its section (and its parent), scroll to it once listed, light it up once.
  const [flash, setFlash] = useState(false);
  const scrolledToRef = useRef<string | null>(null);
  const landedId = landed?.id ?? null;
  useEffect(() => {
    if (!landed) return;
    const parent = landed.parent;
    setExpanded((prev) => {
      const next = new Set(prev);
      next.add(sectionKey(parent ? parent.kind : landed.kind));
      if (parent) next.add(nodeKey(parent.id));
      // A topic created with its subscriptions shows them.
      if (landed.childKind) next.add(nodeKey(landed.id));
      return next.size === prev.size ? prev : next;
    });
    if (landed.childKind && broker.children[landed.id] === undefined) void broker.loadChildren(landed.id);
    setFlash(true);
    const timer = window.setTimeout(() => setFlash(false), 2000);
    return () => window.clearTimeout(timer);
    // Once per new entity (its id), whatever object carries it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landedId]);
  useEffect(() => {
    if (!landedId || scrolledToRef.current === landedId) return;
    const index = rows.findIndex((r) => r.kind === 'entity' && r.node.id === landedId);
    if (index < 0) return;
    scrolledToRef.current = landedId;
    listRef.current?.scrollToRow({ index, align: 'smart' });
  }, [landedId, rows, listRef]);

  // A shorter list (a filter, a collapsed section) can bring it back to the top without a scroll event.
  useEffect(() => {
    const el = listRef.current?.element;
    if (el && el.scrollTop <= UNFOLD_AT) setFolded(false);
  }, [rows, listRef]);

  const sortTip = problemsFirst
    ? `Problems first: ${showTransferDl ? 'transfer dead-letters, ' : ''}dead-letters, then pending messages. Click to sort by name.`
    : 'Sorted by name. Click to put the problems first.';

  return (
    <div className={styles.sidebar}>
      <div className={styles.head}>
        <div className={styles.searchRow}>
          <Input
            ref={searchRef}
            className={styles.search}
            placeholder={searchLabel}
            aria-label={searchLabel}
            value={filter}
            onChange={(_, d) => onFilterChange(d.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && filter) {
                e.stopPropagation();
                onFilterChange('');
              }
            }}
            contentBefore={<Search16Regular />}
            contentAfter={
              showSpinner ? (
                <Spinner size="extra-tiny" />
              ) : filter.length > 0 ? (
                <Button
                  size="small"
                  appearance="transparent"
                  icon={<Dismiss16Regular />}
                  aria-label="Clear search"
                  onClick={() => onFilterChange('')}
                />
              ) : narrow ? undefined : (
                // Narrow, the box keeps its room for what is typed.
                <ShortcutKey keys="Ctrl Shift F" className={styles.kbd} bare />
              )
            }
          />
          <ToggleButton
            appearance="subtle"
            icon={<ArrowSortDownLines16Regular />}
            checked={problemsFirst}
            onClick={() => setSort(problemsFirst ? 'name' : 'problems')}
            aria-label="Problems first"
            title={sortTip}
          />
        </div>
        <HealthTiles
          health={health}
          mode={mode}
          onModeChange={onModeChange}
          deadLetter={caps.deadLetter !== 'none'}
          transferDeadLetter={showTransferDl}
          folded={folded}
          narrow={narrow}
        />
      </div>
      {caps.pinQueues && (
        <div className={styles.pinNote}>
          <Info16Regular />
          <span>Without the console, Ridestack can’t list the queues here. Pin the ones you use.</span>
        </div>
      )}
      <div className={styles.listWrap}>
        <List
          aria-label="Entities"
          rowCount={rows.length}
          rowHeight={rowHeight}
          overscanCount={12}
          rowComponent={RowComponent}
          rowProps={{
            selKey,
            rows,
            manage,
            // Why creating is locked: its words change with the environment's level while it stays locked.
            lock: manageLock?.detail ?? '',
            favKeys: favorites.favorites.map((f) => f.id).join('\n'),
            slotsKey: `${slots.on} ${slots.columns}`,
            landed: landed?.id ?? '',
            flash,
            glow: broker.glow ? `${broker.glow.seq % 2}:${broker.glow.ids.join('\n')}` : '',
          }}
          listRef={listRef}
          onScroll={onListScroll}
          style={{ overflowX: 'hidden' }}
        />
      </div>
      {broker.countsUpdatedAt !== null && (
        <div className={styles.footer}>
          <span className={styles.footerText}>Counts updated {timeAgo(now - broker.countsUpdatedAt)}</span>
        </div>
      )}

      <PinQueueDialog
        open={pinOpen}
        artemis={brokerKind === 'artemis'}
        onClose={() => setPinOpen(false)}
        onPin={async (name) => {
          await pin({ add: name });
          setPinOpen(false);
        }}
      />

      <Menu
        open={menuOpen}
        onOpenChange={(_, d) => setMenuOpen(d.open)}
        positioning={{ positioningRef, position: 'below', align: 'start' }}
      >
        <MenuTrigger disableButtonEnhancement>
          <span style={{ position: 'fixed', width: 0, height: 0 }} />
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {target && caps.pinQueues && target.node.kind === 'queue' && !target.node.parent && (
              <MenuItem
                icon={<PinOff16Regular />}
                disabled={(broker.roots.queue ?? []).length <= 1}
                onClick={() => void pin({ remove: target.node.id }).catch(() => undefined)}
              >
                Unpin
              </MenuItem>
            )}
            {menuTarget?.kind === 'section' &&
              (manageLock ? (
                <LockedMenuItem icon={<Add16Regular />} reason={manageLock}>
                  New {menuTarget.create}…
                </LockedMenuItem>
              ) : (
                <MenuItem icon={<Add16Regular />} onClick={() => dialogs.create(menuTarget.create)}>
                  New {menuTarget.create}…
                </MenuItem>
              ))}
            {target && (
              <>
                {selectable(target.node) && (
                  <MenuItem
                    icon={favorites.isFavorite(target.node.id) ? <Star16Filled /> : <Star16Regular />}
                    onClick={() => favorites.toggle(target.node)}
                  >
                    {favorites.isFavorite(target.node.id) ? 'Remove from favorites' : 'Add to favorites'}
                  </MenuItem>
                )}
                <MenuItem
                  icon={<Copy16Regular />}
                  onClick={() => void navigator.clipboard.writeText(entityLabel(target.node)).catch(() => undefined)}
                >
                  Copy the name
                </MenuItem>
                <CopyAsItems target={{ what: 'Name', values: [entityLabel(target.node)] }} />
                {manageLock && (
                  <>
                    {(target.node.childKind && canManage(caps, 'create', target.node.childKind)) ||
                    canManage(caps, 'edit', target.node.kind) ||
                    canManage(caps, 'delete', target.node.kind) ? (
                      <MenuDivider />
                    ) : null}
                    {target.node.childKind && canManage(caps, 'create', target.node.childKind) && (
                      <LockedMenuItem icon={<Add16Regular />} reason={manageLock}>
                        New {target.node.childKind}…
                      </LockedMenuItem>
                    )}
                    {canManage(caps, 'edit', target.node.kind) && (
                      <LockedMenuItem icon={<Edit16Regular />} reason={manageLock}>
                        Edit {target.node.kind}…
                      </LockedMenuItem>
                    )}
                    {duplicable(target.node) && (
                      <LockedMenuItem icon={<DocumentCopy16Regular />} reason={manageLock}>
                        Duplicate {target.node.kind}…
                      </LockedMenuItem>
                    )}
                    {canManage(caps, 'delete', target.node.kind) && (
                      <LockedMenuItem icon={<Delete16Regular />} reason={manageLock}>
                        Delete {target.node.kind}…
                      </LockedMenuItem>
                    )}
                  </>
                )}
                {manage && (
                  <>
                    {(target.node.childKind && canManage(caps, 'create', target.node.childKind)) ||
                    canManage(caps, 'edit', target.node.kind) ||
                    canManage(caps, 'delete', target.node.kind) ? (
                      <MenuDivider />
                    ) : null}
                    {target.node.childKind && canManage(caps, 'create', target.node.childKind) && (
                      <MenuItem
                        icon={<Add16Regular />}
                        onClick={() =>
                          target.node.childKind &&
                          dialogs.create(target.node.childKind, {
                            id: target.node.id,
                            kind: target.node.kind,
                            name: target.node.name,
                          })
                        }
                      >
                        New {target.node.childKind}…
                      </MenuItem>
                    )}
                    {canManage(caps, 'edit', target.node.kind) && (
                      <MenuItem icon={<Edit16Regular />} onClick={() => dialogs.edit(target.node)}>
                        Edit {target.node.kind}…
                      </MenuItem>
                    )}
                    {duplicable(target.node) && (
                      <MenuItem icon={<DocumentCopy16Regular />} onClick={() => dialogs.duplicate(target.node)}>
                        Duplicate {target.node.kind}…
                      </MenuItem>
                    )}
                    {canManage(caps, 'delete', target.node.kind) && (
                      <MenuItem icon={<Delete16Regular />} onClick={() => dialogs.remove(target.node)}>
                        Delete {target.node.kind}…
                      </MenuItem>
                    )}
                  </>
                )}
                {target.node.browsable && ui.toolbar.purge && (targetCaps.purge.full || targetCaps.purge.byDate) && purgeLock && (
                  <>
                    <MenuDivider />
                    <LockedMenuItem icon={<Delete16Regular />} reason={purgeLock}>
                      Purge messages…
                    </LockedMenuItem>
                    {targetCaps.deadLetter !== 'none' && (
                      <LockedMenuItem icon={<Delete16Regular />} reason={purgeLock}>
                        Purge dead-letters…
                      </LockedMenuItem>
                    )}
                  </>
                )}
                {target.node.browsable && ui.toolbar.purge && (targetCaps.purge.full || targetCaps.purge.byDate) && !purgeLock && (
                  <>
                    <MenuDivider />
                    <MenuItem
                      icon={<Delete16Regular />}
                      // One purge or bulk action at a time per connection.
                      disabled={broker.purgeState.active}
                      onClick={() => dialogs.purge(target.node, false)}
                    >
                      Purge messages…
                    </MenuItem>
                    {targetCaps.deadLetter !== 'none' && (
                      <MenuItem
                        icon={<Delete16Regular />}
                        disabled={broker.purgeState.active}
                        onClick={() => dialogs.purge(target.node, true)}
                      >
                        Purge dead-letters…
                      </MenuItem>
                    )}
                    {targetCaps.deadLetter !== 'none' && targetCaps.transferDeadLetter && (
                      <MenuItem
                        icon={<Delete16Regular />}
                        disabled={broker.purgeState.active}
                        onClick={() => dialogs.purge(target.node, true, true)}
                      >
                        Purge transfer dead-letters…
                      </MenuItem>
                    )}
                  </>
                )}
              </>
            )}
          </MenuList>
        </MenuPopover>
      </Menu>
    </div>
  );
}

/** A row's tooltip: its name, then every count it has, the scheduled ones too. */
function rowTitle(name: string, counts: EntityCounts | undefined, slots: Slots, where?: string): string {
  if (!counts || !slots.on) return name;
  const kinds: IndicatorKind[] = slots.transferDeadLetter ? ['pending', 'deadLetter', 'transferDeadLetter', 'scheduled'] : ['pending', 'deadLetter', 'scheduled'];
  const parts = kinds.filter((k) => countOf(counts, k) > 0).map((k) => describeCount(k, countOf(counts, k)));
  return parts.length ? `${name}\n${parts.join(' · ')}${where ? ` ${where}` : ''}` : name;
}

/**
 * The end of a row: pending, dead-letter and (Service Bus) transfer
 * dead-letter) counts, each in a column of its own and empty when zero, so the
 * numbers line up from one row to the next. Scheduled first, when asked for.
 */
function Indicators({ counts, slots }: { counts?: EntityCounts; slots: Slots }) {
  const styles = useStyles();
  if (!slots.on || !counts) return null;
  // Nothing to show: the name gets the whole row (the columns line up on the rows that have counts).
  const shown: IndicatorKind[] = ['deadLetter'];
  if (slots.scheduled) shown.push('scheduled');
  if (slots.pending) shown.push('pending');
  if (slots.transferDeadLetter) shown.push('transferDeadLetter');
  if (shown.every((kind) => countOf(counts, kind) <= 0)) return null;
  const cell = (kind: IndicatorKind, extra?: string) => {
    const n = countOf(counts, kind);
    const { icon: Icon } = INDICATORS[kind];
    return (
      <span className={styles.slot}>
        {n > 0 && (
          <span className={mergeClasses(styles.ind, extra)} role="img" aria-label={describeCount(kind, n)} title={describeCount(kind, n)}>
            <Icon aria-hidden />
            {shortCount(n)}
          </span>
        )}
      </span>
    );
  };
  return (
    <span className={styles.slots} style={{ gridTemplateColumns: slots.columns }}>
      {slots.scheduled && cell('scheduled')}
      {slots.pending && cell('pending')}
      {cell('deadLetter', styles.indDeadLetter)}
      {slots.transferDeadLetter && cell('transferDeadLetter', styles.indTransferDl)}
    </span>
  );
}

interface HealthTilesProps {
  /** How many entities hold pending, dead-letter, transfer dead-letter messages. */
  health: { pending: number; deadLetter: number; transferDeadLetter: number };
  mode: SidebarMode;
  onModeChange: (mode: SidebarMode) => void;
  /** The broker has dead-letter queues. */
  deadLetter: boolean;
  /** The broker has transfer dead-letter queues (Service Bus). */
  transferDeadLetter: boolean;
  /** The list is scrolled: one line per tile, icon and count. */
  folded: boolean;
  /** The sidebar is narrow: tighter tiles. */
  narrow: boolean;
}

/**
 * The namespace at a glance: how many entities hold pending, dead-letter and
 * transfer dead-letter messages. A tile filters the list to them; pressed again, it shows
 * every entity. Scrolled down, the tiles fold to one line: icon and count.
 */
function HealthTiles({ health, mode, onModeChange, deadLetter, transferDeadLetter, folded, narrow }: HealthTilesProps) {
  const styles = useStyles();
  const tiles: { mode: SidebarMode; kind: IndicatorKind; n: number; label: string; what: string; tone?: string }[] = [
    { mode: 'pending', kind: 'pending', n: health.pending, label: 'pending', what: 'pending messages', tone: styles.tilePending },
  ];
  if (deadLetter) {
    tiles.push({ mode: 'deadLetter', kind: 'deadLetter', n: health.deadLetter, label: 'dead-letter', what: 'dead-letter messages', tone: styles.tileDeadLetter });
  }
  if (transferDeadLetter) {
    tiles.push({
      mode: 'transferDeadLetter',
      kind: 'transferDeadLetter',
      n: health.transferDeadLetter,
      // Service Bus Explorer's words ("Transfer DL"): the tile has little room.
      label: 'transfer DL',
      what: 'transfer dead-letter messages',
      tone: styles.tileTransferDl,
    });
  }
  return (
    <div
      className={mergeClasses(styles.tiles, narrow && styles.tilesNarrow, folded && styles.tilesFolded)}
      style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}
      role="group"
      aria-label="Show entities"
    >
      {tiles.map((t) => {
        const on = mode === t.mode;
        const { icon: Icon } = INDICATORS[t.kind];
        const who = `${fullCount(t.n)} ${t.n === 1 ? 'entity holds' : 'entities hold'} ${t.what}.`;
        return (
          <button
            key={t.mode}
            type="button"
            className={mergeClasses(styles.tile, on && styles.tileOn)}
            aria-pressed={on}
            aria-label={`${t.label}: ${who}`}
            title={`${who} ${on ? 'Click to show every entity.' : 'Click to show only them.'}`}
            onClick={() => onModeChange(on ? 'all' : t.mode)}
          >
            <span className={mergeClasses(styles.tileTop, t.n > 0 ? t.tone : styles.tileZero)} data-tile-top="">
              <Icon aria-hidden />
              {/* Four characters at most: a tile never needs more room than it has. */}
              <span className={styles.tileNum}>{shortCount(t.n)}</span>
            </span>
            <span className={styles.tileLabel} data-tile-label="">
              {t.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

interface PinProps {
  open: boolean;
  artemis: boolean;
  onClose: () => void;
  onPin: (name: string) => Promise<void>;
}

/** Names a queue to show, where the broker can't list them (design D10). */
function PinQueueDialog({ open, artemis, onClose, onPin }: PinProps) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) {
      setName('');
      setError(null);
    }
  }
  const submit = async (): Promise<void> => {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onPin(name.trim());
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !busy && onClose()}>
      <DialogSurface style={{ maxWidth: 460 }}>
        <DialogBody>
          <DialogTitle>Pin a queue</DialogTitle>
          <DialogContent>
            <Field
              label="Queue name"
              hint={
                artemis
                  ? 'As Artemis knows it: orders, or events::audit for a queue on another address.'
                  : 'As ActiveMQ knows it, e.g. orders.'
              }
              validationMessage={error ?? undefined}
              validationState={error ? 'error' : 'none'}
            >
              <Input
                autoFocus
                value={name}
                onChange={(_, d) => setName(d.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submit();
                }}
              />
            </Field>
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" icon={<Pin16Regular />} disabled={busy || !name.trim()} onClick={() => void submit()}>
              Pin
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
