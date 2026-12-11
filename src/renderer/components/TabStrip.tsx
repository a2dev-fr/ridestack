import { useCallback, useEffect, useState } from 'react';
import type React from 'react';
import {
  Button,
  Menu,
  MenuTrigger,
  MenuPopover,
  MenuList,
  MenuItem,
  MenuItemCheckbox,
  MenuDivider,
  MenuGroupHeader,
  SplitButton,
  Spinner,
  Tooltip,
  makeStyles,
  tokens,
  mergeClasses,
  type MenuButtonProps,
  type PositioningVirtualElement,
} from '@fluentui/react-components';
import {
  Add16Regular,
  Add20Regular,
  ArrowCounterclockwise20Regular,
  ArrowMaximizeVertical20Regular,
  ArrowMinimizeVertical20Regular,
  ChevronDown12Regular,
  ChevronRight12Regular,
  Copy20Regular,
  Desktop20Regular,
  Dismiss12Regular,
  Dismiss20Regular,
  DismissSquareMultiple20Regular,
  ErrorCircle16Filled,
  Home16Regular,
  Home20Regular,
  Layer20Regular,
  PanelLeftContract20Regular,
  PanelLeftExpand20Regular,
  PanelLeftText20Regular,
  PanelTopContract20Regular,
  Rename20Regular,
  Settings20Regular,
  ShieldFilled,
  TabDesktopMultiple20Regular,
} from '@fluentui/react-icons';
import { tabClosable, tabName, type ConnectionsState, type ConnectionTab } from '../hooks/useConnection';
import { BetaBadge, BrokerLogo } from '../brokers/BrokerIdentity';
import { BROKER_NAMES, comingLater } from '../../shared/connections';
import type { SavedConnectionsState } from '../hooks/useSavedConnections';
import { PROD_ENVIRONMENT_ID, type ConnectionEnvironment, type SavedConnection } from '../../shared/types';
import { ENVIRONMENT_COLOR_LOOK, EnvironmentBadge } from './EnvironmentBadge';
import { useLocalBrokers } from '../hooks/useLocalBrokers';
import { useUi } from '../hooks/useSettings';
import { FEATURE_LOCAL_BROKERS } from '../../shared/features';
import { SoonChip } from './SoonChip';
import { useTabStrip } from '../hooks/useTabStrip';
import { useTabRename } from '../hooks/useTabRename';
import type { TabStacks } from '../hooks/useTabStacks';
import { NO_ENVIRONMENT_STACK, START_STACK, hiddenTabs, isFolded, moveIndex, visibleTabs, type TabStack } from '../tabStacks';
import { useLiveTabs } from '../tabActivity';
import { useRailStyles } from './tabRailStyles';
import { RAIL_NARROW, railMini, readRailFolded } from '../tabRail';
import { CopyAsItems, useCopyText } from './copy/CopyMenu';

/** The narrowest a tab gets (its logo and a few letters), before the row scrolls (3A). */
const TAB_MIN = 92;

const useStyles = makeStyles({
  // The row under the command bar (3A), on the same ground: the tabs, then + split (5A). Always
  // shown, even with one tab.
  row: {
    display: 'flex',
    alignItems: 'stretch',
    gap: '2px',
    height: '34px',
    padding: '0 6px 0 4px',
    boxSizing: 'border-box',
    // The window's frame (8A): the command bar's ground; its line drawn under the tabs, so the
    // tab shown, the page's ground, joins the page without one.
    backgroundColor: tokens.colorNeutralBackground3,
    backgroundImage: `linear-gradient(to top, ${tokens.colorNeutralStroke2} 1px, transparent 1px)`,
    minWidth: 0,
  },
  rowBtn: { minWidth: '30px', height: '28px', alignSelf: 'center', flexShrink: 0 },
  // + opens a tab, its ▾ the rest (5A).
  addSplit: { alignSelf: 'center', flexShrink: 0, '& > button': { minWidth: '28px', height: '28px' } },
  // The row scrolls: every tab one click away (9A).
  allTabs: {
    alignSelf: 'center',
    flexShrink: 0,
    minWidth: 0,
    height: '26px',
    padding: '0 6px',
    fontWeight: tokens.fontWeightRegular,
    color: tokens.colorNeutralForeground2,
    whiteSpace: 'nowrap',
  },
  // Tabs shrink down to their icon and the start of their name, then the row scrolls
  // (wheel, a tab dragged to either end, the tab shown), without a scrollbar: a fade
  // at either end says tabs are hidden there.
  tabs: {
    position: 'relative',
    display: 'flex',
    alignItems: 'stretch',
    gap: '2px',
    flex: '0 1 auto',
    minWidth: 0,
    overflowX: 'auto',
    overflowY: 'hidden',
    scrollbarWidth: 'none',
    userSelect: 'none',
  },
  moreBefore: { maskImage: 'linear-gradient(to right, transparent, #000 24px)' },
  moreAfter: { maskImage: 'linear-gradient(to left, transparent, #000 24px)' },
  moreBoth: {
    maskImage: 'linear-gradient(to right, transparent, #000 24px, #000 calc(100% - 24px), transparent)',
  },
  // While a tab is dragged, the others slide aside to make room for it.
  tabsDragging: {
    cursor: 'grabbing',
    '& [data-tab-id]:not([data-dragged])': {
      transitionProperty: 'transform',
      transitionDuration: tokens.durationFast,
      transitionTimingFunction: tokens.curveEasyEase,
      '@media (prefers-reduced-motion: reduce)': { transitionDuration: '0.01ms' },
    },
  },
  // Fluent TabList look: the selected tab is bold with a line under it, as wide as the tab.
  tab: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: `${TAB_MIN}px`,
    maxWidth: '240px',
    borderRadius: `${tokens.borderRadiusMedium} ${tokens.borderRadiusMedium} 0 0`,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    ':hover [data-tab-close]': { opacity: 1, width: '20px', marginLeft: '-4px', marginRight: '6px' },
  },
  // Stacked by environment (6A): a line in the environment's colour along the tab's top.
  tabEdge: {
    '::before': {
      content: '""',
      position: 'absolute',
      left: '4px',
      right: '4px',
      top: '2px',
      height: '3px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: 'var(--tab-edge)',
      pointerEvents: 'none',
    },
  },
  tabShield: { width: '12px', height: '12px', flexShrink: 0, color: 'var(--tab-ink)' },
  // The tab under the pointer, above the others, follows it along the row.
  tabDragged: {
    zIndex: 1,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow8,
    '& [data-tab-close]': { opacity: 1 },
    ':hover': { backgroundColor: tokens.colorNeutralBackground1 },
  },
  tabSelected: {
    backgroundColor: tokens.colorNeutralBackground2,
    ':hover': { backgroundColor: tokens.colorNeutralBackground2 },
    '::after': {
      content: '""',
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: '3px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: 'var(--tab-line, ' + tokens.colorCompoundBrandStroke + ')',
    },
    '& [data-tab-main]': {
      color: tokens.colorNeutralForeground1,
      fontWeight: tokens.fontWeightSemibold,
    },
    '& [data-tab-icon]': { color: tokens.colorCompoundBrandForeground1 },
    '& [data-tab-close]': { opacity: 1, width: '20px', marginLeft: '-4px', marginRight: '6px' },
  },
  // A grid, not a flex row, so the name's column has a minimum: a tab shrinks down to its
  // icon, its environment and the first letters of its name, and no further.
  tabMain: {
    display: 'grid',
    gridTemplateColumns: 'auto minmax(28px, auto)',
    alignItems: 'center',
    columnGap: '7px',
    minWidth: 0,
    flex: '1 1 auto',
    height: '100%',
    padding: '0 8px 0 9px',
    border: 'none',
    background: 'transparent',
    color: tokens.colorNeutralForeground2,
    fontFamily: 'inherit',
    fontSize: tokens.fontSizeBase300,
    cursor: 'pointer',
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' },
  },
  tabLead: { display: 'flex', alignItems: 'center', gap: '7px' },
  tabIcon: { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  // Production: its icon and underline in the PROD colour.
  tabProd: { '& [data-tab-icon]': { color: 'var(--tab-ink)' } },
  tabLabel: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
  },
  tabInput: {
    minWidth: '40px',
    width: '100%',
    maxWidth: '100%',
    height: '24px',
    padding: '0 6px',
    boxSizing: 'border-box',
    border: `1px solid ${tokens.colorBrandStroke1}`,
    borderRadius: tokens.borderRadiusSmall,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: 'inherit',
    fontSize: 'inherit',
    fontWeight: tokens.fontWeightRegular,
    lineHeight: '22px',
    outline: 'none',
    userSelect: 'text',
  },
  // The cross of a tab neither shown nor hovered takes no room (3A): it shows on hover.
  tabClose: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 0,
    height: '20px',
    // No room at all while hidden: a negative margin would make the tab wider than its content.
    marginLeft: 0,
    marginRight: 0,
    padding: 0,
    border: 'none',
    borderRadius: tokens.borderRadiusSmall,
    background: 'transparent',
    color: tokens.colorNeutralForeground3,
    cursor: 'pointer',
    flexShrink: 0,
    overflow: 'hidden',
    opacity: 0,
    ':hover': {
      backgroundColor: tokens.colorSubtleBackgroundPressed,
      color: tokens.colorNeutralForeground1,
    },
    ':focus-visible': { opacity: 1, width: '20px', marginLeft: '-4px', marginRight: '6px' },
  },
  // Over another stack, the dragged tab says it won't land there.
  tabRefused: {
    cursor: 'not-allowed',
    outline: `1px dashed ${tokens.colorPaletteRedBorderActive}`,
    outlineOffset: '-1px',
    backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteRedForeground1} 22%, ${tokens.colorNeutralBackground1})`,
    ':hover': {
      backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteRedForeground1} 22%, ${tokens.colorNeutralBackground1})`,
    },
  },
  // A tab that arrives in its stack (opened, connected, its environment changed, its stack
  // unfolded) drops into place (11A: under 300 ms, still with reduced motion).
  tabArrive: {
    '@media (prefers-reduced-motion: no-preference)': {
      animationName: {
        '0%': { transform: 'translateY(-8px) scale(.96)', opacity: 0 },
        '70%': { transform: 'translateY(1px)', opacity: 1 },
        '100%': { transform: 'none' },
      },
      animationDuration: '240ms',
      animationTimingFunction: 'cubic-bezier(.2, .8, .2, 1)',
    },
  },
  // Dropped into another stack: it is back in its place, shaking its head (11A).
  tabShake: {
    backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteRedForeground1} 16%, transparent)`,
    '@media (prefers-reduced-motion: no-preference)': {
      animationName: {
        '0%': { transform: 'none' },
        '20%': { transform: 'translateX(-6px)' },
        '45%': { transform: 'translateX(5px)' },
        '70%': { transform: 'translateX(-3px)' },
        '100%': { transform: 'none' },
      },
      animationDuration: '280ms',
      animationTimingFunction: 'ease-in-out',
    },
  },
  // A stack (7A, drawn as 6A): one environment's tabs, each with its colour's edge, no label; a thin
  // line apart from the stack before it. Folded, a chip with its name and count.
  stack: {
    position: 'relative',
    display: 'flex',
    alignItems: 'stretch',
    gap: '2px',
    flex: '0 1 auto',
    // Never narrower than its tabs at their narrowest: past that, the row scrolls (stacks that
    // shrank further overlapped the next one).
    minWidth: 'min-content',
    padding: '0 2px',
  },
  stackSep: {
    marginLeft: '3px',
    paddingLeft: '5px',
    '::after': {
      content: '""',
      position: 'absolute',
      left: 0,
      top: '9px',
      bottom: '9px',
      width: '1px',
      backgroundColor: tokens.colorNeutralStroke2,
      pointerEvents: 'none',
    },
  },
  stackFolded: { flex: 'none' },
  stackPlain: { padding: 0 },
  stackHead: {
    position: 'relative',
    flex: 'none',
    alignSelf: 'center',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '22px',
    margin: '0 4px 0 2px',
    padding: '0 7px 0 6px',
    border: '1px solid var(--stack-bd)',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: 'var(--stack-bg)',
    color: 'var(--stack-fg)',
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightBold,
    lineHeight: '14px',
    letterSpacing: '.3px',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    transitionProperty: 'box-shadow, margin',
    transitionDuration: tokens.durationNormal,
    transitionTimingFunction: tokens.curveDecelerateMid,
    '@media (prefers-reduced-motion: reduce)': { transitionDuration: '0.01ms' },
    ':hover': { filter: 'brightness(1.08)' },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '2px' },
  },
  // Folded: a deck of cards, its tabs stacked behind the label.
  stackHeadFolded: {
    marginRight: '10px',
    boxShadow:
      '3px 3px 0 -1px var(--stack-bg), 3px 3px 0 0 var(--stack-bd), 6px 6px 0 -1px var(--stack-bg), 6px 6px 0 0 var(--stack-bd)',
  },
  // No environment: dashed, neutral (its colours are set with the others', NONE_LOOK).
  stackNone: {
    '& [data-stack-head]': {
      borderTopStyle: 'dashed',
      borderRightStyle: 'dashed',
      borderBottomStyle: 'dashed',
      borderLeftStyle: 'dashed',
      fontWeight: tokens.fontWeightSemibold,
    },
  },
  stackIcon: { width: '12px', height: '12px', flexShrink: 0 },
  stackCount: { fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: 'tabular-nums', opacity: 0.9 },
  stackLogos: { display: 'inline-flex', alignItems: 'center', gap: '2px', marginLeft: '1px' },
  // What runs in a folded stack: an operation (ring), an error, Live, a local broker stopped.
  ind: { flexShrink: 0, display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', marginLeft: '1px' },
  indLive: {
    backgroundColor: tokens.colorPaletteGreenForeground1,
    '@media (prefers-reduced-motion: no-preference)': {
      animationName: { '0%': { opacity: 1 }, '50%': { opacity: 0.35 }, '100%': { opacity: 1 } },
      animationDuration: '1.4s',
      animationIterationCount: 'infinite',
    },
  },
  indErr: { backgroundColor: tokens.colorPaletteRedForeground1 },
  indStopped: { borderRadius: '2px', backgroundColor: tokens.colorNeutralForeground3 },
  indOp: {
    width: '10px',
    height: '10px',
    background: `conic-gradient(${tokens.colorCompoundBrandBackground} 0 62%, ${tokens.colorNeutralStroke2} 62% 100%)`,
    maskImage: 'radial-gradient(circle, transparent 2.5px, #000 3px)',
  },
  // Why a tab dropped into another stack came back (7A), under it for a few seconds.
  hint: {
    position: 'fixed',
    zIndex: 1000,
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    maxWidth: '420px',
    padding: '10px 12px',
    border: `1px solid ${tokens.colorTransparentStroke}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    boxShadow: tokens.shadow16,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    '& b': { fontWeight: tokens.fontWeightSemibold },
    '@media (prefers-reduced-motion: no-preference)': {
      animationName: { from: { opacity: 0, transform: 'translateY(-4px)' }, to: { opacity: 1, transform: 'none' } },
      animationDuration: '160ms',
      animationTimingFunction: tokens.curveDecelerateMid,
    },
  },
  hintIcon: { flexShrink: 0, marginTop: '1px', color: tokens.colorPaletteRedForeground1 },
  // The tab's card, on hover: which broker, where, as whom.
  card: { maxWidth: '380px', padding: '12px 14px' },
  cardHead: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' },
  cardTitle: { fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold, lineHeight: tokens.lineHeightBase400 },
  cardSub: { display: 'flex', alignItems: 'center', gap: '6px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  cardRows: {
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr)',
    columnGap: '12px',
    rowGap: '4px',
    margin: 0,
    fontSize: tokens.fontSizeBase200,
    '& dt': { color: tokens.colorNeutralForeground3 },
    '& dd': { margin: 0, overflowWrap: 'anywhere', display: 'flex', alignItems: 'center' },
  },
});

interface TabCardProps {
  tab: ConnectionTab;
  name: string;
  environment?: ConnectionEnvironment;
}

/** What the tab's hover card says: the broker, its version, where and as whom. */
function TabCard({ tab, name, environment }: TabCardProps) {
  const styles = useStyles();
  const broker = tab.info?.broker ?? tab.broker;
  const about = tab.info?.about;
  return (
    <div>
      <div className={styles.cardHead}>
        {broker && <BrokerLogo broker={broker} size={24} />}
        <div style={{ minWidth: 0 }}>
          <div className={styles.cardTitle}>{name}</div>
          {broker && (
            <div className={styles.cardSub}>
              {BROKER_NAMES[broker]}
              {about?.version && ` ${about.version}`}
              <BetaBadge broker={broker} size="small" tooltip={false} />
            </div>
          )}
        </div>
      </div>
      <dl className={styles.cardRows}>
        {about?.endpoints.map((e) => (
          <div key={e.label} style={{ display: 'contents' }}>
            <dt>{e.label}</dt>
            <dd>{e.value}</dd>
          </div>
        ))}
        {about?.user && (
          <>
            <dt>Signed in as</dt>
            <dd>{about.user}</dd>
          </>
        )}
        {environment && (
          <>
            <dt>Environment</dt>
            <dd>
              <EnvironmentBadge environment={environment} />
            </dd>
          </>
        )}
        {tab.connectedAt !== null && (
          <>
            <dt>Open since</dt>
            <dd>{new Date(tab.connectedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

/** The colours of the stack of tabs with no environment. */
const NONE_LOOK = {
  border: tokens.colorNeutralStroke1,
  background: tokens.colorNeutralBackground2,
  foreground: tokens.colorNeutralForeground3,
};

/** How long the word on a refused drop stays (ms). */
const HINT_MS = 6000;
/** At most this many logos on a folded stack's label. */
const FOLDED_LOGOS = 4;

type Signal = 'op' | 'err' | 'live' | 'stopped';

interface Refusal {
  id: string;
  /** Its stack's name, and the one that refused it. */
  own: string;
  /** Where the word shows (below the tab), in the window's coordinates. */
  left: number;
  top: number;
  /** Tells one refusal from the next, so the shake plays again. */
  at: number;
}

/** The rail folded by its foot button, kept between starts like the window's other sizes. */
const RAIL_FOLDED_KEY = 'ridestack.tabRail.folded';

interface RailFoldState {
  /** Stops and logos only (48 px), opening over the tab on hover. */
  mini: boolean;
  /** Folds it, or unfolds it (kept open while the window stays narrow). */
  toggle: () => void;
}

/** Whether the rail is folded (8A): by the user, or by itself under 1100 px (`narrowFold`). */
function useRailFold(narrowFold: boolean): RailFoldState {
  const [folded, setFolded] = useState(() => {
    try {
      return readRailFolded(localStorage.getItem(RAIL_FOLDED_KEY));
    } catch {
      return false;
    }
  });
  const [width, setWidth] = useState(() => window.innerWidth);
  const [keptOpen, setKeptOpen] = useState(false);
  useEffect(() => {
    const onResize = (): void => {
      setWidth(window.innerWidth);
      // Wide again: the next time it is narrow, the rail folds by itself again.
      if (window.innerWidth >= RAIL_NARROW) setKeptOpen(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const mini = railMini({ folded, narrowFold, width, keptOpen });
  const toggle = useCallback(() => {
    const next = !mini;
    try {
      localStorage.setItem(RAIL_FOLDED_KEY, next ? '1' : '0');
    } catch {
      // Not kept: the rail opens unfolded next time.
    }
    setFolded(next);
    setKeptOpen(!next && window.innerWidth < RAIL_NARROW);
  }, [mini]);
  return { mini, toggle };
}

interface Props {
  connections: ConnectionsState;
  saved: SavedConnectionsState;
  /** Closes a tab (App remembers it for Reopen closed tab). */
  onClose: (id: string) => void;
  /** Closes several (a tab's Close the other tabs, Close the tabs to the right). */
  onCloseMany: (ids: readonly string[]) => void;
  /** Reopens the tab closed last (Ctrl Shift T); undefined when none was closed. */
  onReopen?: () => void;
  /** The search box, on the open tabs (All tabs…). */
  onAllTabs: () => void;
  /** The tabs stacked by environment (7A). */
  stacks: TabStacks;
  /** Stack by environment (`ui.features.tabStacks`), in the ▾ of + and a tab's menu. */
  onStacks: (on: boolean) => void;
  /** Tabs with an operation running or a broker that failed to answer. */
  signals: Record<string, 'op' | 'err'>;
  /** A row under the command bar (3A), or the rail on the left (8A). */
  orientation: 'horizontal' | 'vertical';
  /** Vertical tabs / Horizontal tabs (9A), in the ▾ of + and a tab's menu. */
  onOrientation: (orientation: 'horizontal' | 'vertical') => void;
  /** The rail folds by itself under 1100 px (`ui.features.railNarrowFold`). */
  narrowFold: boolean;
  /** Tab settings…: Settings › What's shown. */
  onTabSettings: () => void;
}

/**
 * The row of connection tabs under the command bar (design canvas « Barre de commande discrète »):
 * the tabs, then + split (5A: + opens a tab, its ▾ the saved connections, Reopen, All tabs… and the
 * layout); a right-click on a tab has its own menu (fold its stack, rename, duplicate, close it,
 * the others, those after it). The tabs are dragged to another place, renamed by a double-click,
 * and scroll with a fade once they no longer fit (useTabStrip), and then « N tabs » lists them (9A).
 *
 * Stacked by environment (7A, `ui.features.tabStacks`, drawn as 6A): the start pages first, then
 * a stack per environment (useTabStacks), without a label: each tab has its environment's colour
 * along its top, PROD's its shield, a thin line between two stacks. Folded (a tab's menu), a stack
 * is a chip with its name, count, logos and what runs in it, which unfolds on a click; a tab moves
 * only within its stack and, dropped into another, comes back shaking with a word saying why. Off,
 * each tab carries its environment's badge, in the row's own order.
 *
 * Vertical (`ui.tabOrientation`, 7A): a plain list on the left, under the command bar, as Edge's
 * vertical tabs: each environment a header that folds, each tab a line (logo, name, ×), the tab
 * shown marked like the sidebar's line chosen, in its environment's colour (tabRailStyles.ts).
 * 236 px, folded to 48 px by its foot button or under 1100 px (tabRail.ts), and then opening over
 * the tab on hover without moving it. Drags, folds, rename, close and the menus work the same,
 * along y.
 */
export function TabStrip({
  connections,
  saved,
  onClose,
  onCloseMany,
  onReopen,
  onAllTabs,
  stacks,
  onStacks,
  signals,
  orientation,
  onOrientation,
  narrowFold,
  onTabSettings,
}: Props) {
  const local = useLocalBrokers();
  const ui = useUi();
  const styles = useStyles();
  const rs = useRailStyles();
  const vertical = orientation === 'vertical';
  const fold = useRailFold(narrowFold);
  const liveTabs = useLiveTabs();
  // The tab whose card shows (on hover or focus).
  const [cardTab, setCardTab] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const allIds = connections.tabs.map((t) => t.id);
  const environmentOf = (id: string | undefined): ConnectionEnvironment | undefined =>
    saved.environments.find((e) => e.id === id);
  const savedOf = (id: string | null): SavedConnection | undefined =>
    id ? saved.connections.find((c) => c.id === id) : undefined;
  const envOfTab = (tab: ConnectionTab): ConnectionEnvironment | undefined =>
    tab.connected || tab.connecting ? environmentOf(savedOf(tab.attemptId)?.environment) : undefined;
  const stackName = (key: string): string =>
    key === START_STACK ? 'the start pages' : key === NO_ENVIRONMENT_STACK ? 'No environment' : (environmentOf(key)?.name ?? key);
  const tabById = (id: string): ConnectionTab | undefined => connections.tabs.find((t) => t.id === id);

  const refuse = useCallback(
    (id: string): void => {
      const own = stacks.stackOf(id);
      // Once the tab is back in its place (the drag's offset gone), under it.
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-tab-id="${id}"]`);
        const r = el?.getBoundingClientRect();
        setRefusal({
          id,
          own,
          // Below the tab in the row, beside it in the rail.
          left: vertical
            ? Math.min((r?.right ?? 240) + 8, window.innerWidth - 428)
            : Math.max(8, Math.min((r?.left ?? 8) - 8, window.innerWidth - 428)),
          top: vertical ? Math.max(8, Math.min((r?.top ?? 80) - 4, window.innerHeight - 120)) : (r?.bottom ?? 80) + 6,
          at: Date.now(),
        });
      });
    },
    [stacks, vertical],
  );
  useEffect(() => {
    if (!refusal) return;
    const timer = setTimeout(() => setRefusal(null), HINT_MS);
    const dismiss = (e: PointerEvent): void => {
      if (!(e.target as Element).closest('[data-tab-hint]')) setRefusal(null);
    };
    window.addEventListener('pointerdown', dismiss, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', dismiss, true);
    };
  }, [refusal]);

  const strip = useTabStrip(stacks.shown, connections.activeId, {
    activate: connections.activate,
    // The row's place of the tab it lands on, in the tabs' own order (hidden ones included).
    move: (id, to) => connections.move(id, moveIndex(allIds, stacks.shown, id, to)),
    enabled: true,
    stackOf: stacks.on ? stacks.stackOf : undefined,
    onRefuse: refuse,
    axis: vertical ? 'y' : 'x',
  });
  const rename = useTabRename({
    onCommit: connections.rename,
    onDone: (id) => {
      requestAnimationFrame(() =>
        strip.ref.current?.querySelector<HTMLElement>(`[data-tab-id="${id}"] [data-tab-main]`)?.focus(),
      );
    },
    enabled: true,
  });

  // A tab's own menu (5A), opened by a right-click where the pointer is (or under the tab, from
  // the keyboard's menu key).
  const copyText = useCopyText();
  const [tabMenuAt, setTabMenuAt] = useState<{ id: string; target: PositioningVirtualElement } | null>(null);
  const openTabMenu = (id: string, e: React.MouseEvent<HTMLElement>): void => {
    e.preventDefault();
    setCardTab(null);
    const box = e.currentTarget.getBoundingClientRect();
    const fromKeyboard = e.clientX === 0 && e.clientY === 0;
    const x = fromKeyboard ? box.left : e.clientX;
    const y = fromKeyboard ? box.bottom : e.clientY;
    setTabMenuAt({
      id,
      target: { getBoundingClientRect: () => ({ x, y, left: x, top: y, right: x, bottom: y, width: 0, height: 0 }) },
    });
  };

  /** What runs in a tab, as a folded stack's label shows it. */
  const signalOf = (tab: ConnectionTab): Signal | null => {
    const s = signals[tab.id];
    if (s) return s;
    if (liveTabs.has(tab.id)) return 'live';
    const c = savedOf(tab.attemptId);
    if (c?.local && tab.connected && local.status(c.id).state !== 'running') return 'stopped';
    return null;
  };
  const SIGNAL_ORDER: Signal[] = ['op', 'err', 'live', 'stopped'];
  const SIGNAL_WORDS: Record<Signal, string> = {
    op: 'an operation is running',
    err: 'a broker didn’t answer',
    live: 'Live is on',
    stopped: 'a local broker is stopped',
  };
  const signalClass: Record<Signal, string> = {
    op: styles.indOp,
    err: styles.indErr,
    live: styles.indLive,
    stopped: styles.indStopped,
  };

  // The arrows go from tab to tab and over the stacks' labels, in the order shown; a tab reached
  // is shown, a label only takes the focus (Enter folds its stack).
  const onRowKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const next = vertical ? 'ArrowDown' : 'ArrowRight';
    const previous = vertical ? 'ArrowUp' : 'ArrowLeft';
    if (![next, previous, 'Home', 'End'].includes(e.key)) return;
    const row = strip.ref.current;
    const from = e.target as HTMLElement;
    if (!row || !from.matches('[data-tab-main], [data-stack-head]')) return;
    const stops = [...row.querySelectorAll<HTMLElement>('button[data-tab-main], [data-stack-head]')];
    const i = stops.indexOf(from);
    const n = stops.length;
    const to =
      e.key === next ? (i + 1) % n : e.key === previous ? (i - 1 + n) % n : e.key === 'Home' ? 0 : n - 1;
    const target = stops[to];
    if (!target) return;
    e.preventDefault();
    const id = target.closest<HTMLElement>('[data-tab-id]')?.dataset.tabId;
    if (id) {
      connections.activate(id);
      requestAnimationFrame(() =>
        strip.ref.current?.querySelector<HTMLElement>(`[data-tab-id="${id}"] [data-tab-main]`)?.focus(),
      );
    } else target.focus();
  };

  // Saved connections not open in a tab, for the + menu.
  const openIds = new Set(connections.tabs.filter((t) => t.connected || t.connecting).map((t) => t.attemptId));
  const closedConnections = saved.connections.filter((c) => !openIds.has(c.id));

  // Each tab's place in the row shown, which the drag's offsets are counted in.
  let place = 0;
  const renderTab = (tab: ConnectionTab, index: number): React.ReactNode => {
    const tabSaved = savedOf(tab.attemptId);
    const env = envOfTab(tab);
    const look = env ? ENVIRONMENT_COLOR_LOOK[env.color] : undefined;
    const label = tabName(tab, tabSaved);
    const selected = tab.id === connections.activeId;
    const prod = env?.id === PROD_ENVIRONMENT_ID;
    const dragged = tab.id === strip.draggedId;
    const offset = strip.offsetOf(index);
    const closable = tabClosable(connections, tab);
    const editing = rename.editingId === tab.id;
    const shaking = refusal?.id === tab.id;
    const lead = tab.connecting ? (
      <Spinner size="extra-tiny" />
    ) : tab.connected && tab.broker ? (
      <BrokerLogo broker={tab.broker} labelled />
    ) : (
      <Home16Regular />
    );
    const signal = vertical ? signalOf(tab) : null;
    // In the list, a tab alone in its environment has no stack's line to say which: it says it.
    const ownStack = stacks.on ? stacks.stacks.find((s) => s.ids.includes(tab.id)) : undefined;
    const lone = vertical && !!ownStack && ownStack.key !== START_STACK && ownStack.ids.length < 2;
    const tabLead = vertical ? (
      <span className={rs.tabLogo} data-tab-icon="">
        {lead}
      </span>
    ) : (
      <span className={styles.tabLead}>
        {tab.connecting ? (
          <Spinner size="extra-tiny" />
        ) : tab.connected && tab.broker ? (
          <span className={styles.tabIcon} data-tab-icon="">
            <BrokerLogo broker={tab.broker} labelled />
          </span>
        ) : (
          <Home16Regular className={styles.tabIcon} data-tab-icon="" />
        )}
        {/* Stacked, the environment is the tab's edge (6A), PROD's its shield too. */}
        {env && !stacks.on && <EnvironmentBadge environment={env} />}
        {stacks.on && prod && <ShieldFilled className={styles.tabShield} aria-label="PROD" />}
      </span>
    );
    const tabButton = editing ? (
      <div role="tab" aria-selected={selected} className={vertical ? rs.tabMain : styles.tabMain} data-tab-main="">
        {tabLead}
        <input className={styles.tabInput} {...rename.inputProps(tab.id, `Rename ${label}`)} />
      </div>
    ) : (
      <button
        type="button"
        role="tab"
        tabIndex={selected ? 0 : -1}
        aria-selected={selected}
        className={vertical ? rs.tabMain : styles.tabMain}
        data-tab-main=""
        title={tab.connecting ? `Connecting to ${label}…` : tab.connected ? undefined : label}
        onClick={() => connections.activate(tab.id)}
        onDoubleClick={() => {
          setCardTab(null);
          rename.start(tab.id, label);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Delete' && closable) {
            e.preventDefault();
            onClose(tab.id);
          }
        }}
      >
        {tabLead}
        {vertical ? (
          <>
            <span className={rs.tabName} data-rail-text="">
              {label}
            </span>
            {env && lone && (
              <span data-rail-text="" style={{ flexShrink: 0, display: 'inline-flex' }}>
                <EnvironmentBadge environment={env} />
              </span>
            )}
            {signal && (
              <span
                className={mergeClasses(styles.ind, signalClass[signal])}
                data-rail-text=""
                title={SIGNAL_WORDS[signal]}
              />
            )}
          </>
        ) : (
          <span className={styles.tabLabel}>{label}</span>
        )}
      </button>
    );
    return (
      <div
        // A new key at each refusal plays the shake again.
        key={shaking ? `${tab.id}:${refusal.at}` : tab.id}
        data-tab-id={tab.id}
        data-dragged={dragged || undefined}
        className={
          vertical
            ? mergeClasses(
                rs.tab,
                stacks.on && styles.tabArrive,
                selected && rs.tabSelected,
                dragged && rs.tabDragged,
                dragged && !!strip.overStack && styles.tabRefused,
                shaking && styles.tabShake,
              )
            : mergeClasses(
                styles.tab,
                stacks.on && styles.tabArrive,
                stacks.on && look && styles.tabEdge,
                selected && styles.tabSelected,
                prod && styles.tabProd,
                dragged && styles.tabDragged,
                dragged && !!strip.overStack && styles.tabRefused,
                shaking && styles.tabShake,
              )
        }
        style={{
          ...(vertical
            ? look && ({ '--stop-bd': look.border } as React.CSSProperties)
            : look
              ? ({
                  '--tab-edge': look.border,
                  '--tab-ink': look.foreground,
                  ...(prod ? { '--tab-line': look.border } : {}),
                } as React.CSSProperties)
              : undefined),
          transform: offset ? `translate${vertical ? 'Y' : 'X'}(${offset}px)` : undefined,
        }}
        onPointerDown={(e) => strip.onTabPointerDown(tab.id, e)}
        onContextMenu={(e) => openTabMenu(tab.id, e)}
        // Its logo is an image: the browser's own drag would take the pointer away.
        onDragStart={(e) => e.preventDefault()}
        // The middle button closes a tab, as in a browser.
        onAuxClick={(e) => {
          if (e.button === 1 && closable) {
            e.preventDefault();
            onClose(tab.id);
          }
        }}
      >
        {tab.connected ? (
          <Tooltip
            content={{
              children: <TabCard tab={tab} name={label} environment={env} />,
              className: styles.card,
            }}
            relationship="description"
            positioning={vertical ? 'after-top' : 'below-start'}
            withArrow
            // No card while a tab is dragged or renamed, nor over the word on a refused drop.
            visible={cardTab === tab.id && !strip.draggedId && !editing && !refusal}
            onVisibleChange={(_, data) =>
              setCardTab((shown) => (data.visible && !editing ? tab.id : shown === tab.id ? null : shown))
            }
          >
            {tabButton}
          </Tooltip>
        ) : (
          tabButton
        )}
        {closable && (
          <button
            type="button"
            className={vertical ? rs.tabClose : styles.tabClose}
            data-tab-close=""
            title={`Close ${label} (Ctrl W)`}
            aria-label={`Close ${label}`}
            onClick={() => onClose(tab.id)}
          >
            <Dismiss12Regular />
          </button>
        )}
      </div>
    );
  };

  // A stack after one with tabs in it gets its thin line (6A).
  const withLine = new Set<string>();
  stacks.stacks.reduce((drawn, st) => {
    if (drawn) withLine.add(st.key);
    return drawn || st.ids.length > 0;
  }, false);
  const renderStack = (stack: TabStack): React.ReactNode => {
    const visible = visibleTabs(stack, stacks.folded, connections.activeId);
    const items = visible.map((id) => {
      const tab = tabById(id);
      return tab ? renderTab(tab, place++) : null;
    });
    const sep = withLine.has(stack.key);
    if (!stacks.on || stack.key === START_STACK) {
      return (
        <div
          key={stack.key || 'start'}
          className={vertical ? mergeClasses(rs.stack, rs.stackFlat) : mergeClasses(styles.stack, styles.stackPlain)}
          data-stack-key={stack.key}
        >
          {items}
        </div>
      );
    }
    const env = environmentOf(stack.key);
    const look = env ? (ENVIRONMENT_COLOR_LOOK[env.color] ?? ENVIRONMENT_COLOR_LOOK.platinum) : NONE_LOOK;
    // One tab isn't a stack yet: in the list, its line alone, its environment beside its name.
    if (vertical && stack.ids.length < 2) {
      return (
        <div
          key={stack.key}
          className={mergeClasses(rs.stack, rs.stackFlat)}
          data-stack-key={stack.key}
          style={{ '--stop-bd': look.border } as React.CSSProperties}
        >
          {items}
        </div>
      );
    }
    const name = stackName(stack.key);
    const folded = isFolded(stack, stacks.folded);
    const hidden = hiddenTabs(stack, stacks.folded, connections.activeId)
      .map(tabById)
      .filter((t): t is ConnectionTab => !!t);
    const running = SIGNAL_ORDER.find((s) => hidden.some((t) => signalOf(t) === s)) ?? null;
    const count = stack.ids.length;
    const title = `${folded ? 'Unfold' : 'Fold'} ${name}: ${count} tab${count === 1 ? '' : 's'}${running ? `, ${SIGNAL_WORDS[running]}` : ''} (Enter)`;
    const colours = {
      '--stack-bd': look.border,
      '--stack-bg': look.background,
      '--stack-fg': look.foreground,
      '--tab-line': look.border,
      '--stop-bd': look.border,
    } as React.CSSProperties;
    if (vertical) {
      const none = stack.key === NO_ENVIRONMENT_STACK;
      // A stack's line: its count where the line starts, its name, folded into a deck with a click.
      return (
        <div
          key={stack.key}
          className={mergeClasses(
            rs.stack,
            folded && rs.stackFolded,
            folded && items.length > 0 && rs.stackFoldedShown,
            none && rs.stackNone,
          )}
          data-stack-key={stack.key}
          role="group"
          aria-label={`${name} tabs`}
          style={colours}
        >
          <button
            type="button"
            className={rs.stackHead}
            data-stack-head=""
            tabIndex={-1}
            aria-expanded={!folded}
            title={title}
            aria-label={title}
            onClick={() => stacks.toggle(stack.key)}
          >
            <span className={mergeClasses(rs.dot, folded && rs.dotFolded)} data-rail-dot="">
              {count}
            </span>
            <span className={mergeClasses(rs.badge, none && rs.badgeNone)} data-rail-text="">
              {stack.key === PROD_ENVIRONMENT_ID && <ShieldFilled className={styles.stackIcon} />}
              {name}
            </span>
            {folded && running && <span className={mergeClasses(styles.ind, signalClass[running])} data-rail-text="" />}
            <span className={rs.chevron} data-rail-text="">
              {folded ? <ChevronRight12Regular /> : <ChevronDown12Regular />}
            </span>
          </button>
          {items}
        </div>
      );
    }
    return (
      <div
        key={stack.key}
        className={mergeClasses(
          styles.stack,
          sep && styles.stackSep,
          folded && styles.stackFolded,
          stack.key === NO_ENVIRONMENT_STACK && styles.stackNone,
        )}
        data-stack-key={stack.key}
        role="group"
        aria-label={`${name} tabs`}
        style={colours}
      >
        {folded && (
        <button
          type="button"
          className={mergeClasses(styles.stackHead, folded && styles.stackHeadFolded)}
          data-stack-head=""
          tabIndex={-1}
          aria-expanded={!folded}
          title={title}
          aria-label={title}
          onClick={() => stacks.toggle(stack.key)}
        >
          {stack.key === PROD_ENVIRONMENT_ID && <ShieldFilled className={styles.stackIcon} />}
          <span>{name}</span>
          <span className={styles.stackCount}>{count}</span>
          {folded && hidden.length > 0 && (
            <span className={styles.stackLogos}>
              {hidden.slice(0, FOLDED_LOGOS).map((t) =>
                t.broker ? <BrokerLogo key={t.id} broker={t.broker} size={12} /> : null,
              )}
            </span>
          )}
          {folded && running && <span className={mergeClasses(styles.ind, signalClass[running])} />}
        </button>
        )}
        {items}
      </div>
    );
  };

  const refusedTab = refusal ? tabById(refusal.id) : undefined;
  const allFolded = stacks.allFolded;
  const rendered = stacks.stacks.map(renderStack);
  // Read once for both layouts.
  const { ref: stripRef, more, draggedId, onWheel } = strip;
  const moreBefore = more.before && !more.after;
  const moreAfter = more.after && !more.before;
  const moreBoth = more.before && more.after;

  // Stack by environment, a check in both menus.
  const layoutChecks = {
    checkedValues: { layout: stacks.on ? ['stacks'] : [] },
    onCheckedValueChange: (_: unknown, d: { name: string; checkedItems: string[] }) => {
      if (d.name === 'layout') onStacks(d.checkedItems.includes('stacks'));
    },
  };
  const layoutItems = [
    vertical ? (
      <MenuItem key="orientation" icon={<PanelTopContract20Regular />} onClick={() => onOrientation('horizontal')}>
        Horizontal tabs
      </MenuItem>
    ) : (
      <MenuItem key="orientation" icon={<PanelLeftText20Regular />} onClick={() => onOrientation('vertical')}>
        Vertical tabs
      </MenuItem>
    ),
    <MenuItemCheckbox key="stacks" name="layout" value="stacks" icon={<Layer20Regular />}>
      Stack by environment
    </MenuItemCheckbox>,
  ];

  const hint = refusal && refusedTab && (
    <div className={styles.hint} style={{ left: refusal.left, top: refusal.top }} role="alert" data-tab-hint="">
      <ErrorCircle16Filled className={styles.hintIcon} />
      <div>
        {refusal.own === START_STACK ? (
          <>
            <b>{tabName(refusedTab, savedOf(refusedTab.attemptId))}</b> is a start page: once it connects, it goes in its
            connection’s environment’s stack by itself.
          </>
        ) : (
          <>
            <b>{tabName(refusedTab, savedOf(refusedTab.attemptId))}</b> stays in <b>{stackName(refusal.own)}</b>: that is its
            connection’s environment, which sets its rules and what assistants may do there. To move it, change its
            environment in Edit connection.
          </>
        )}
      </div>
    </div>
  );

  // The ▾ of + (5A): the saved connections not open yet, a new one, then reopening, every tab, the
  // layout.
  const openItems = [
    ...(saved.connections.length > 0 ? [<MenuGroupHeader key="saved-head">Saved connections</MenuGroupHeader>] : []),
    ...closedConnections.map((c) => {
      const env = environmentOf(c.environment);
      // Saved by a build with a feature this one doesn't have yet: shown, not opened.
      const later = comingLater(c);
      return (
        <MenuItem
          key={c.id}
          icon={<BrokerLogo broker={c.broker} size={20} />}
          secondaryContent={later ? <SoonChip /> : env && <EnvironmentBadge environment={env} />}
          disabled={!!later}
          onClick={() => connections.open(c)}
        >
          {c.label}
        </MenuItem>
      );
    }),
    ...(saved.connections.length > 0 && closedConnections.length === 0
      ? [
          <MenuItem key="all-open" disabled>
            Every saved connection is already open.
          </MenuItem>,
        ]
      : []),
    ...(saved.connections.length > 0 ? [<MenuDivider key="saved-sep" />] : []),
    <MenuItem key="add" icon={<Home20Regular />} secondaryContent="Ctrl T" onClick={connections.newTab}>
      Add a connection…
    </MenuItem>,
    ...(ui.features.localBrokers
      ? [
          <MenuItem key="local" icon={<Desktop20Regular />} onClick={local.openCreate}>
            New local broker…
          </MenuItem>,
        ]
      : []),
    ...(!FEATURE_LOCAL_BROKERS && ui.showUpcoming
      ? [
          <MenuItem key="local-soon" icon={<Desktop20Regular />} disabled secondaryContent={<SoonChip />}>
            New local broker
          </MenuItem>,
        ]
      : []),
    <MenuDivider key="open-sep" />,
    <MenuItem key="reopen" icon={<ArrowCounterclockwise20Regular />} secondaryContent="Ctrl Shift T" disabled={!onReopen} onClick={onReopen}>
      Reopen closed tab
    </MenuItem>,
    <MenuItem key="all-tabs" icon={<TabDesktopMultiple20Regular />} secondaryContent="Ctrl K" onClick={onAllTabs}>
      All tabs…
    </MenuItem>,
    <MenuDivider key="layout-sep" />,
    ...layoutItems,
    <MenuItem
      key="fold-all"
      icon={allFolded ? <ArrowMaximizeVertical20Regular /> : <ArrowMinimizeVertical20Regular />}
      disabled={!stacks.on || !stacks.stacks.some((st) => st.key !== START_STACK)}
      onClick={stacks.toggleAll}
    >
      {allFolded ? 'Unfold every environment' : 'Fold every environment'}
    </MenuItem>,
    <MenuItem key="settings" icon={<Settings20Regular />} onClick={onTabSettings}>
      Tab settings…
    </MenuItem>,
  ];

  const addSplit = (
    <Menu positioning="below-end" {...layoutChecks}>
      <MenuTrigger disableButtonEnhancement>
        {(triggerProps: MenuButtonProps) => (
          <SplitButton
            className={styles.addSplit}
            appearance="subtle"
            icon={<Add20Regular />}
            menuButton={{ ...triggerProps, 'aria-label': 'Open, reopen and arrange tabs', title: 'Open, reopen and arrange tabs' }}
            primaryActionButton={{ onClick: connections.newTab, title: 'New tab (Ctrl T)', 'aria-label': 'New tab' }}
          />
        )}
      </MenuTrigger>
      <MenuPopover>
        <MenuList>{openItems}</MenuList>
      </MenuPopover>
    </Menu>
  );

  // A tab's own menu (5A): its stack, the tab, the others, the layout.
  const menuTab = tabMenuAt ? tabById(tabMenuAt.id) : undefined;
  let tabMenu: React.ReactNode = null;
  if (tabMenuAt && menuTab) {
    const id = menuTab.id;
    const menuSaved = savedOf(menuTab.attemptId);
    const label = tabName(menuTab, menuSaved);
    const stackKey = stacks.on ? stacks.stackOf(id) : START_STACK;
    const stack = stacks.stacks.find((st) => st.key === stackKey);
    const stackFolded = stack ? isFolded(stack, stacks.folded) : false;
    // In the order the row shows them, folded stacks' tabs included.
    const order = stacks.stacks.flatMap((st) => st.ids);
    const closable = (t: ConnectionTab | undefined): t is ConnectionTab => !!t && tabClosable(connections, t);
    const others = order.filter((x) => x !== id).map(tabById).filter(closable).map((t) => t.id);
    const after = order.slice(order.indexOf(id) + 1).map(tabById).filter(closable).map((t) => t.id);
    const closeThese = (ids: string[]): void => {
      connections.activate(id);
      onCloseMany(ids);
    };
    tabMenu = (
      <Menu
        open
        onOpenChange={(_, d) => {
          if (!d.open) setTabMenuAt(null);
        }}
        positioning={{ target: tabMenuAt.target, position: 'below', align: 'start' }}
        {...layoutChecks}
      >
        <MenuPopover>
          <MenuList>
            {stacks.on && stackKey !== START_STACK && stack && stack.ids.length > 1 && (
              <>
                <MenuItem
                  icon={stackFolded ? <ArrowMaximizeVertical20Regular /> : <ArrowMinimizeVertical20Regular />}
                  onClick={() => stacks.toggle(stackKey)}
                >
                  {stackFolded ? 'Unfold' : 'Fold'} {stackName(stackKey)}
                </MenuItem>
                <MenuDivider />
              </>
            )}
            <MenuItem icon={<Rename20Regular />} onClick={() => rename.start(id, label)}>
              Rename
            </MenuItem>
            <MenuItem icon={<Copy20Regular />} onClick={() => copyText(label, 'Copied')}>
              Copy the name
            </MenuItem>
            <CopyAsItems target={{ what: 'Tab name', values: [label] }} />
            <MenuItem icon={<Copy20Regular />} disabled={!menuSaved || !(menuTab.connected || menuTab.connecting)} onClick={() => menuSaved && connections.duplicate(menuSaved)}>
              Duplicate
            </MenuItem>
            <MenuDivider />
            <MenuItem icon={<Dismiss20Regular />} secondaryContent="Ctrl W" disabled={!tabClosable(connections, menuTab)} onClick={() => onClose(id)}>
              Close
            </MenuItem>
            <MenuItem icon={<DismissSquareMultiple20Regular />} disabled={others.length === 0} onClick={() => closeThese(others)}>
              Close the other tabs
            </MenuItem>
            <MenuItem disabled={after.length === 0} onClick={() => closeThese(after)}>
              {vertical ? 'Close the tabs below' : 'Close the tabs to the right'}
            </MenuItem>
            <MenuItem icon={<ArrowCounterclockwise20Regular />} secondaryContent="Ctrl Shift T" disabled={!onReopen} onClick={onReopen}>
              Reopen closed tab
            </MenuItem>
            <MenuDivider />
            {layoutItems}
          </MenuList>
        </MenuPopover>
      </Menu>
    );
  }

  if (vertical) {
    const count = connections.tabs.length;
    return (
      <div className={mergeClasses(rs.slot, fold.mini && rs.slotMini)} data-rail-slot="">
        <nav className={rs.rail} data-rail="" aria-label="Connection tabs">
          <div className={rs.head}>
            <Tooltip content={fold.mini ? 'Keep the rail open' : 'Fold the rail'} relationship="label">
              <Button
                className={styles.rowBtn}
                appearance="subtle"
                icon={fold.mini ? <PanelLeftExpand20Regular /> : <PanelLeftContract20Regular />}
                onClick={fold.toggle}
              />
            </Tooltip>
            <span className={rs.title} data-rail-text="">
              Tabs · {count}
            </span>
            <span data-rail-text="" style={{ display: 'inline-flex', gap: '2px' }}>
              <Tooltip content="New tab (Ctrl T)" relationship="label">
                <Button className={styles.rowBtn} appearance="subtle" icon={<Add16Regular />} onClick={connections.newTab} />
              </Tooltip>
              <Menu positioning="below-end" {...layoutChecks}>
                <MenuTrigger disableButtonEnhancement>
                  <Tooltip content="Open, reopen and arrange tabs" relationship="label">
                    <Button className={styles.rowBtn} appearance="subtle" icon={<TabDesktopMultiple20Regular />} />
                  </Tooltip>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>{openItems}</MenuList>
                </MenuPopover>
              </Menu>
            </span>
          </div>
          <div
            ref={stripRef}
            className={mergeClasses(
              rs.list,
              moreBoth && rs.moreBoth,
              moreBefore && rs.moreBefore,
              moreAfter && rs.moreAfter,
              !!draggedId && styles.tabsDragging,
            )}
            role="tablist"
            aria-orientation="vertical"
            aria-label="Connections"
            onKeyDown={onRowKeyDown}
          >
            {rendered}
            <button type="button" className={rs.add} title="Add a connection (Ctrl T)" onClick={connections.newTab}>
              <Add16Regular />
              <span data-rail-text="">New tab</span>
            </button>
          </div>
        </nav>
        {hint}
        {tabMenu}
      </div>
    );
  }

  return (
    <div className={styles.row}>
      <div
        ref={stripRef}
        className={mergeClasses(
          styles.tabs,
          moreBoth && styles.moreBoth,
          moreBefore && styles.moreBefore,
          moreAfter && styles.moreAfter,
          !!draggedId && styles.tabsDragging,
        )}
        role="tablist"
        aria-label="Connections"
        onWheel={onWheel}
        onKeyDown={onRowKeyDown}
      >
        {rendered}
      </div>

      {hint}
      {tabMenu}

      {(more.before || more.after) && (
        <Button className={styles.allTabs} appearance="subtle" size="small" icon={<ChevronDown12Regular />} iconPosition="after" onClick={onAllTabs}>
          {connections.tabs.length} tabs
        </Button>
      )}
      {addSplit}
    </div>
  );
}
