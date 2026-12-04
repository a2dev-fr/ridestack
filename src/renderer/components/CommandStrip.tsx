import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Search20Regular, Settings20Regular, ShieldError16Regular } from '@fluentui/react-icons';
import type { ConnectionsState } from '../hooks/useConnection';
import type { SavedConnectionsState } from '../hooks/useSavedConnections';
import type { AppFlavor } from '../../shared/types';
import logo from '../assets/ridestack.png';
import { AiMenuButton } from './ai/AiMenuButton';
import { daysLeft, ruleDate } from '../updateText';
import { AccountButton } from './account/AccountButton';
import { FEATURE_ACCOUNTS, FEATURE_AI, FEATURE_SQL } from '../../shared/features';
import { WorkspacesMenu } from './sql/workspace/WorkspacesMenu';
import type { WorkspacesControl } from './sql/workspace/useWorkspaces';
import { WhereToBox } from './WhereToBox';
import type { WhereFilter } from '../whereTo';
import { ShortcutKey } from './ShortcutKey';

const useStyles = makeStyles({
  // A required update whose banner was hidden: the pill brings it back.
  updateBtn: {
    minWidth: 0,
    height: '24px',
    padding: '0 10px 0 8px',
    gap: '6px',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorPaletteDarkOrangeBorder1}`,
    backgroundColor: tokens.colorPaletteDarkOrangeBackground1,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
    whiteSpace: 'nowrap',
    ':hover': { backgroundColor: tokens.colorPaletteDarkOrangeBackground2, color: tokens.colorNeutralForeground1 },
    ':hover:active': { backgroundColor: tokens.colorPaletteDarkOrangeBackground2 },
    '& .fui-Button__icon': { color: tokens.colorPaletteDarkOrangeForeground1 },
  },
  // The discreet bar (design canvas « Barre de commande discrète », 1A): 32 px, the logo, the
  // field centred on the window, the global buttons, Windows' own; the rest is the window's handle.
  // The window's frame (design canvas « Jonction barre du haut et rail », 1A, 2A): the bar, the
  // tabs (row or rail) and the status bar a shade darker than the page, a line under the bar from
  // edge to edge, as VS Code. The row of tabs shares its ground, without a line between them.
  bar: {
    position: 'relative',
    zIndex: 10,
    display: 'grid',
    gridTemplateColumns: 'minmax(max-content, 1fr) minmax(140px, 380px) minmax(max-content, 1fr)',
    alignItems: 'center',
    columnGap: '12px',
    // The logo on the left axis the rail's icons share (5A: centred 24 px from the edge).
    padding: '0 calc(var(--wco-inset, 140px) + 6px) 0 12px',
    height: '32px',
    boxSizing: 'border-box',
    backgroundColor: tokens.colorNeutralBackground3,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    WebkitAppRegion: 'drag',
  },
  noDrag: { WebkitAppRegion: 'no-drag' },
  badge: {
    WebkitAppRegion: 'no-drag',
    padding: '1px 6px',
    borderRadius: tokens.borderRadiusCircular,
    fontSize: '10px',
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.4px',
    textTransform: 'uppercase',
    cursor: 'default',
  },
  devBadge: {
    backgroundColor: tokens.colorPaletteDarkOrangeBackground2,
    color: tokens.colorPaletteDarkOrangeForeground2,
  },
  // The logo and the product's name, as before the discreet bar.
  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    justifySelf: 'start',
    height: '28px',
    fontWeight: tokens.fontWeightSemibold,
    fontSize: '15px',
    letterSpacing: '0.2px',
    color: tokens.colorNeutralForeground1,
    whiteSpace: 'nowrap',
    cursor: 'default',
    userSelect: 'none',
  },
  logo: { width: '24px', height: '24px', display: 'block', flexShrink: 0 },
  centre: { minWidth: 0, display: 'flex', justifyContent: 'center' },
  global: { display: 'flex', alignItems: 'center', gap: '2px', justifySelf: 'end' },
  iconBtn: { minWidth: '28px', height: '28px', flexShrink: 0 },
  // The field at rest: a filled, bordered pill on the darker frame, its icon and Ctrl K at
  // either end.
  field: {
    position: 'relative',
    width: '100%',
    minWidth: 0,
    height: '26px',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '0 4px 0 9px',
    boxSizing: 'border-box',
    border: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground3,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    textAlign: 'left',
    cursor: 'text',
    overflow: 'hidden',
    WebkitAppRegion: 'no-drag',
    ':hover': { border: `1px solid ${tokens.colorNeutralStroke1}`, backgroundColor: tokens.colorNeutralBackground1Hover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
    '& > svg': { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  },
  hint: { flex: '1 1 0', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  kbd: {
    flexShrink: 0,
    padding: '0 6px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    lineHeight: '18px',
    whiteSpace: 'nowrap',
  },
});

interface Props {
  connections: ConnectionsState;
  saved: SavedConnectionsState;
  onOpenSettings: () => void;
  onOpenAi: () => void;
  onOpenAccount: () => void;
  flavor?: AppFlavor;
  /** The blocking screen of a required update: no field, no box, no global buttons. */
  locked?: boolean;
  updateDue?: number;
  onShowUpdate?: () => void;
  workspaces?: WorkspacesControl;
  /** Leaves that page for the tab picked in the box. */
  onNavigate: () => void;
  /** The box, open (with its first filter), or closed. */
  box: WhereFilter | null;
  onBox: (filter: WhereFilter | null) => void;
}

/**
 * The discreet bar at the top of the window (design canvas « Barre de commande discrète », 1A,
 * 3A): the logo, the "Search or paste" field centred on the window, which becomes the box on a
 * click or Ctrl K, then the global buttons and Windows' own. Everything else is the window's
 * handle. It has no command of its own and doesn't say where the tab is: a tab's bar does, in its
 * crumbs (TabCrumbs).
 */
export function CommandStrip({
  connections,
  saved,
  onOpenSettings,
  onOpenAi,
  onOpenAccount,
  flavor,
  locked,
  updateDue,
  onShowUpdate,
  workspaces,
  onNavigate,
  box,
  onBox,
}: Props) {
  const styles = useStyles();
  // Where the focus was when the box opened: it goes back there on Escape.
  const returnFocus = useRef<HTMLElement | null>(null);
  const fieldRef = useRef<HTMLButtonElement>(null);

  // Ctrl K opens the box (5A), over the tab shown: not over a dialog, not behind a required update.
  const boxOpen = box !== null;
  useEffect(() => {
    if (locked) return;
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return;
      e.preventDefault();
      if (boxOpen) return;
      returnFocus.current = document.activeElement as HTMLElement | null;
      onBox('all');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [locked, boxOpen, onBox]);
  useEffect(() => {
    if (locked && boxOpen) onBox(null);
  }, [locked, boxOpen, onBox]);

  const close = (restore: boolean): void => {
    onBox(null);
    const back = returnFocus.current;
    returnFocus.current = null;
    if (restore) requestAnimationFrame(() => (back && back.isConnected ? back : fieldRef.current)?.focus());
  };

  return (
    <div className={styles.bar}>
      <div className={styles.brand}>
        <img src={logo} alt="" className={styles.logo} draggable={false} />
        Ridestack
        {flavor === 'dev' && (
          <Tooltip content="Development build: separate data folder, statistics marked as debug" relationship="description">
            <span className={mergeClasses(styles.badge, styles.devBadge)}>Dev</span>
          </Tooltip>
        )}
      </div>

      <div className={styles.centre}>
        {!locked &&
          (boxOpen ? (
            <WhereToBox connections={connections} saved={saved} initialFilter={box} onNavigate={onNavigate} onClose={close} />
          ) : (
            <SearchField
              ref={fieldRef}
              onOpen={() => {
                returnFocus.current = null;
                onBox('all');
              }}
            />
          ))}
      </div>

      <div className={styles.global}>
        {updateDue !== undefined && !locked && (
          <Tooltip content={`Ridestack must be updated by ${ruleDate(updateDue)}. Show why`} relationship="label">
            <Button className={mergeClasses(styles.updateBtn, styles.noDrag)} appearance="subtle" icon={<ShieldError16Regular />} onClick={onShowUpdate}>
              Update required · {daysLeft(updateDue) === 1 ? '1 day' : `${daysLeft(updateDue)} days`}
            </Button>
          </Tooltip>
        )}
        {FEATURE_SQL && workspaces && !locked && <WorkspacesMenu control={workspaces} />}
        {FEATURE_AI && !locked && <AiMenuButton connections={saved.connections} environments={saved.environments} onOpenAi={onOpenAi} />}
        {!locked && (
          <Tooltip content="Settings (Ctrl ,)" relationship="label">
            <Button className={mergeClasses(styles.iconBtn, styles.noDrag)} appearance="subtle" icon={<Settings20Regular />} onClick={onOpenSettings} />
          </Tooltip>
        )}
        {FEATURE_ACCOUNTS && !locked && <AccountButton className={styles.noDrag} onOpenSettings={onOpenAccount} />}
      </div>
    </div>
  );
}

/** Below this width the field leaves out its Ctrl K (3A). */
const NO_KBD_BELOW = 200;

/** The field at rest: "Search or paste · Ctrl K", which opens the box. */
function SearchField({ onOpen, ref }: { onOpen: () => void; ref?: React.Ref<HTMLButtonElement> }) {
  const styles = useStyles();
  const own = useRef<HTMLButtonElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const node = own.current;
    if (!node) return;
    const measure = (): void => setNarrow(node.clientWidth < NO_KBD_BELOW);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  return (
    <button
      ref={(node) => {
        own.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref) (ref as React.RefObject<HTMLButtonElement | null>).current = node;
      }}
      type="button"
      className={styles.field}
      aria-label="Search or paste (Ctrl K)"
      aria-keyshortcuts="Control+K"
      onClick={onOpen}
    >
      <Search20Regular />
      <span className={styles.hint}>Search or paste</span>
      {!narrow && (
        <ShortcutKey keys="Ctrl K" className={styles.kbd} bare />
      )}
    </button>
  );
}
