// The console's query panels: several queries open at once in a SQL tab, each its own console (its
// text, database, results, chart), as tabs over the console, and two of them side by side. Every
// panel stays mounted while open, so switching keeps its results. A request from the tree, a table
// or an assistant goes to the panel in use only while it is still blank; else it opens its own.
// The tables, views and routines opened from the tree are tabs of the same row, after the queries
// (as in Azure Data Studio): looking at a table never closes or hides a query. Their page is the
// workspace's (`objects.view`), shown in the panes while their tab is the current one.
import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Spinner, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Add16Regular, Checkmark16Regular, ChevronDown12Regular, Dismiss12Regular, SplitVertical16Regular } from '@fluentui/react-icons';
import type { SqlDatabase, SqlEngine, SqlModelChange, SqlQueryDraft, SqlQueryDrafts } from '../../../shared/types';
import { electronAPI } from '../../electronApi';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { useTabStrip } from '../../hooks/useTabStrip';
import { useTabRename } from '../../hooks/useTabRename';
import { ZoneBoundary } from '../ZoneBoundary';
import { SqlConsole, type ConsoleRequest, type SqlConsoleProps } from './SqlConsole';
import { objectIcon } from './SqlTree';
import { objectTabLabel, type ObjectTab } from './sqlObjectTabs';
import { newQueryText, opensNewQuery } from './sqlQueryRouting';

/** Most panels a tab keeps open: past this, + is greyed. */
const MAX_PANELS = 12;
/** What tells an object's tab from a query's in the row (a query's id is a number). */
const OBJECT_PREFIX = 'o:';

/** The tables, views and routines beside the queries, and what the workspace does with them. */
export interface ObjectDocs {
  tabs: ObjectTab[];
  /** The tab shown when the selection is an object (the queries are then behind it), else null. */
  currentId: string | null;
  /** The page of the object shown. */
  view: ReactNode;
  /** Back to the queries: the workspace's selection becomes the console. */
  showQuery: () => void;
  show: (id: string) => void;
  close: (id: string) => void;
  pin: (id: string) => void;
  move: (id: string, to: number) => void;
}

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  bar: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    padding: '4px 8px 0',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    flexShrink: 0,
    minWidth: 0,
  },
  tabs: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    flex: '1 1 auto',
    minWidth: 0,
    overflowX: 'auto',
    overflowY: 'hidden',
    scrollbarWidth: 'none',
    userSelect: 'none',
  },
  moreBefore: { maskImage: 'linear-gradient(to right, transparent, #000 24px)' },
  moreAfter: { maskImage: 'linear-gradient(to left, transparent, #000 24px)' },
  moreBoth: { maskImage: 'linear-gradient(to right, transparent, #000 24px, #000 calc(100% - 24px), transparent)' },
  tabsDragging: {
    cursor: 'grabbing',
    '& > [data-tab-id]:not([data-dragged])': {
      transitionProperty: 'transform',
      transitionDuration: tokens.durationFast,
      transitionTimingFunction: tokens.curveEasyEase,
      '@media (prefers-reduced-motion: reduce)': { transitionDuration: '0.01ms' },
    },
  },
  tab: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    flexShrink: 1,
    minWidth: '72px',
    maxWidth: '180px',
    height: '28px',
    padding: '0 4px 0 10px',
    borderRadius: `${tokens.borderRadiusMedium} ${tokens.borderRadiusMedium} 0 0`,
    border: `1px solid transparent`,
    borderBottom: 'none',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
    backgroundColor: 'transparent',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    ':hover [data-tab-close]': { opacity: 1 },
  },
  tabDragged: {
    zIndex: 1,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow8,
    '& [data-tab-close]': { opacity: 1 },
    ':hover': { backgroundColor: tokens.colorNeutralBackground1 },
  },
  current: {
    color: tokens.colorNeutralForeground1,
    fontWeight: tokens.fontWeightSemibold,
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderBottom: 'none',
    boxShadow: `inset 0 2px 0 ${tokens.colorCompoundBrandStroke}`,
    '& [data-tab-close]': { opacity: 1 },
  },
  shownRight: {
    boxShadow: `inset 0 2px 0 ${tokens.colorNeutralStroke1}`,
    color: tokens.colorNeutralForeground1,
    '& [data-tab-close]': { opacity: 1 },
  },
  tabLabel: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  // The preview tab, which the next object opened replaces.
  preview: { fontStyle: 'italic' },
  tabIcon: { display: 'inline-flex', flexShrink: 0, alignItems: 'center', color: tokens.colorNeutralForeground3 },
  groupSep: { alignSelf: 'center', flexShrink: 0, width: '1px', height: '16px', margin: '0 4px', backgroundColor: tokens.colorNeutralStroke2 },
  // Renaming draws the input over the label, in its exact place: the label stays (hidden) and
  // holds the draft, so the tab keeps its size and grows with the text typed, never jumping.
  renaming: { position: 'relative', overflow: 'visible' },
  sizer: { visibility: 'hidden', whiteSpace: 'pre' },
  tabInput: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    margin: 0,
    padding: 0,
    boxSizing: 'border-box',
    border: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
    boxShadow: `inset 0 -1px 0 ${tokens.colorCompoundBrandStroke}`,
    color: 'inherit',
    fontFamily: 'inherit',
    fontSize: 'inherit',
    fontWeight: 'inherit',
    fontStyle: 'inherit',
    letterSpacing: 'inherit',
    lineHeight: 'inherit',
    outline: 'none',
    userSelect: 'text',
  },
  side: { fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground3, flexShrink: 0 },
  close: {
    minWidth: '18px',
    width: '18px',
    height: '18px',
    padding: 0,
    flexShrink: 0,
    opacity: 0,
    ':focus-visible': { opacity: 1 },
  },
  controls: { display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0, paddingBottom: '2px' },
  menuClose: { minWidth: '20px', width: '20px', height: '20px', padding: 0 },
  panes: { flex: 1, minHeight: 0, display: 'flex' },
  pane: { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' },
  right: { borderLeft: `1px solid ${tokens.colorNeutralStroke2}` },
  focused: { boxShadow: `inset 0 2px 0 ${tokens.colorCompoundBrandStroke}` },
  hidden: { display: 'none' },
});

interface Props {
  engine: SqlEngine;
  databases: SqlDatabase[];
  defaultDatabase: string;
  serverName: string;
  savedId?: string;
  request: ConsoleRequest | null;
  /** When Ctrl N asked for a new query tab (SqlWorkspace's keys). */
  newQueryAt?: number | null;
  environmentName?: string;
  /** A query is in use: the console is shown (its shortcuts work). */
  active: boolean;
  /** The row of tabs is shown: the console or an object is. */
  shown: boolean;
  canPin: boolean;
  onPropose: (database: string, changes: SqlModelChange[], title: string) => void;
  objects: ObjectDocs;
}

type HostProps = Omit<SqlConsoleProps, 'tabTitle' | 'initialDraft' | 'onDraftChange' | 'onTabState'> & {
  panel: SqlQueryDraft;
  update: (id: number, patch: Partial<SqlQueryDraft>) => void;
};

/**
 * One query panel, with the console's props made steady: the draft it starts from (the console
 * keeps its own text from then on) and its callbacks. The console is memoized, so a panel typing,
 * renamed or dragged redraws itself and the tab strip, not the other panels.
 */
const PanelHost = memo(function PanelHost({ panel, update, ...props }: HostProps) {
  const [initial] = useState(panel);
  const { id, title } = panel;
  const onDraftChange = useCallback((draft: Pick<SqlQueryDraft, 'database' | 'text' | 'dirty'>) => update(id, draft), [update, id]);
  const onTabState = useCallback((state: { title: string }) => update(id, state), [update, id]);
  return <SqlConsole {...props} tabTitle={title} initialDraft={initial} onDraftChange={onDraftChange} onTabState={onTabState} />;
});

export function SqlConsoles({ savedId, ...props }: Props) {
  const [loaded, setLoaded] = useState<{ id: string; drafts: SqlQueryDrafts | null; failed?: boolean } | null>(null);
  const { report } = useErrors();
  const notify = useNotify();
  useEffect(() => {
    if (!savedId) return;
    let live = true;
    electronAPI.sqlQueryDrafts(savedId).then(
      (drafts) => {
        if (!live) return;
        setLoaded({ id: savedId, drafts });
        if (drafts) {
          const count = drafts.queries.length;
          notify.done(count === 1 ? 'Query tab restored' : `${count} query tabs restored`);
        }
      },
      (err: unknown) => {
        if (!live) return;
        setLoaded({ id: savedId, drafts: null, failed: true });
        report(err, { source: 'sql', message: 'Couldn’t restore query drafts', toast: { title: 'Couldn’t restore query drafts' } });
      },
    );
    return () => { live = false; };
  }, [savedId, notify, report]);

  // A table looked at while the queries are still being restored is shown all the same.
  if (savedId && loaded?.id !== savedId) return props.objects.currentId !== null ? <>{props.objects.view}</> : <Spinner size="small" label="Restoring query tabs…" />;
  return <QueryTabs key={savedId ?? ''} {...props} savedId={loaded?.failed ? undefined : savedId} restored={savedId ? loaded?.drafts ?? null : null} />;
}

function QueryTabs({ request, newQueryAt, active, shown: stripShown, objects, savedId, restored, defaultDatabase, ...rest }: Props & { restored: SqlQueryDrafts | null }) {
  const styles = useStyles();
  const { report } = useErrors();
  const notify = useNotify();
  const newPanel = (id: number): SqlQueryDraft => ({
    id, title: `Query ${id}`, database: defaultDatabase, dirty: false,
    text: newQueryText(rest.engine),
  });
  const [panels, setPanels] = useState<SqlQueryDraft[]>(() => restored?.queries ?? [newPanel(1)]);
  // A panel's text, database, title or dirty mark changed: the same list when nothing differs.
  const update = useCallback((id: number, patch: Partial<SqlQueryDraft>): void => {
    setPanels((prev) => {
      const panel = prev.find((p) => p.id === id);
      if (!panel || !Object.entries(patch).some(([key, value]) => panel[key as keyof SqlQueryDraft] !== value)) return prev;
      return prev.map((p) => p.id === id ? { ...p, ...patch } : p);
    });
  }, []);
  // The workspace's callback, whatever it was last: a console doesn't redraw when the workspace does.
  const proposeRef = useRef(rest.onPropose);
  useEffect(() => {
    proposeRef.current = rest.onPropose;
  });
  const onPropose = useCallback<SqlConsoleProps['onPropose']>((database, changes, title) => proposeRef.current(database, changes, title), []);
  const [next, setNext] = useState(() => Math.max(...panels.map((p) => p.id)) + 1);
  /** The panel on the left (or alone), and the one on the right when side by side. */
  const [left, setLeft] = useState(restored?.activeId ?? 1);
  const [right, setRight] = useState<number | null>(null);
  /** The side in use: a tab clicked shows there, a request goes there. */
  const [side, setSide] = useState<'left' | 'right'>('left');
  const current = side === 'right' && right !== null ? right : left;
  const [closing, setClosing] = useState<number | null>(null);
  const [blockedRequest, setBlockedRequest] = useState<number | null>(null);
  const queued = useRef({ queries: panels, activeId: current });
  const failedToSave = useRef(false);
  // One save at a time: while one is on its way (the whole drafts are encrypted and written each time), the
  // drafts that follow wait, and only the latest is sent after it.
  const saving = useRef<{ busy: boolean; next: SqlQueryDrafts | null }>({ busy: false, next: null });
  const keep = useCallback(
    async (id: string, first: SqlQueryDrafts): Promise<void> => {
      if (saving.current.busy) {
        saving.current.next = first;
        return;
      }
      saving.current.busy = true;
      try {
        let snapshot: SqlQueryDrafts | null = first;
        while (snapshot) {
          try {
            await electronAPI.sqlSaveQueryDrafts(id, snapshot);
            failedToSave.current = false;
          } catch (err: unknown) {
            if (!failedToSave.current) {
              failedToSave.current = true;
              report(err, { source: 'sql', message: 'Couldn’t keep query drafts', toast: { title: 'Couldn’t keep query drafts' } });
            }
          }
          snapshot = saving.current.next;
          saving.current.next = null;
        }
      } finally {
        saving.current.busy = false;
      }
    },
    [report],
  );
  useEffect(() => {
    if (!savedId || (queued.current.queries === panels && queued.current.activeId === current)) return;
    const snapshot = { queries: panels, activeId: current };
    queued.current = snapshot;
    void keep(savedId, snapshot);
  }, [current, panels, keep, savedId]);

  useEffect(() => {
    if (blockedRequest !== null) notify.done('Query tabs are full', 'Close a query tab before opening another query.');
  }, [blockedRequest, notify]);

  // Each request goes to the panel in use when it comes, and stays with it.
  const [routed, setRouted] = useState<Record<number, ConsoleRequest>>({});
  const [lastAt, setLastAt] = useState<number | null>(null);
  if (request && request.at !== lastAt) {
    setLastAt(request.at);
    const opensNew = opensNewQuery(panels.find((p) => p.id === current), request, rest.engine);
    if (opensNew && panels.length >= MAX_PANELS) {
      setBlockedRequest(request.at);
    } else {
      const target = opensNew ? next : current;
      const name = request.migration?.name;
      if (opensNew) {
        setNext(next + 1);
        setPanels((prev) => [...prev, { ...newPanel(target), ...(name ? { title: name } : {}) }]);
        if (side === 'right' && right !== null) setRight(target);
        else setLeft(target);
      } else if (name) {
        setPanels((prev) => prev.map((p) => (p.id === target ? { ...p, title: name, dirty: false } : p)));
      }
      setRouted((r) => ({ ...r, [target]: request }));
    }
  }

  const show = (id: number): void => {
    objects.showQuery();
    if (right === null) setLeft(id);
    else if (side === 'right') {
      if (id === left) setLeft(right);
      setRight(id);
    } else {
      if (id === right) setRight(left);
      setLeft(id);
    }
  };
  const movePanel = (id: number, to: number): void => {
    setPanels((list) => {
      const from = list.findIndex((p) => p.id === id);
      if (from < 0) return list;
      const clamped = Math.max(0, Math.min(list.length - 1, to));
      if (clamped === from) return list;
      const copy = [...list];
      const [item] = copy.splice(from, 1);
      copy.splice(clamped, 0, item);
      return copy;
    });
  };
  const renamePanel = (id: number, title: string): void => {
    setPanels((list) => list.map((p) => (p.id === id ? { ...p, title } : p)));
  };
  // One row: the queries, then the objects. A tab is dragged within its own group.
  const objectCurrent = objects.currentId !== null;
  const stripIds = useMemo(() => [...panels.map((p) => String(p.id)), ...objects.tabs.map((t) => OBJECT_PREFIX + t.id)], [panels, objects.tabs]);
  const isObjectId = (id: string): boolean => id.startsWith(OBJECT_PREFIX);
  const activateTab = (id: string): void => (isObjectId(id) ? objects.show(id.slice(OBJECT_PREFIX.length)) : show(Number(id)));
  const { ref: stripRef, draggedId, more, offsetOf, onTabPointerDown, onWheel } = useTabStrip(stripIds, objectCurrent ? OBJECT_PREFIX + objects.currentId : String(current), {
    activate: activateTab,
    move: (id, to) => (isObjectId(id) ? objects.move(id.slice(OBJECT_PREFIX.length), to - panels.length) : movePanel(Number(id), Math.min(to, panels.length - 1))),
    enabled: stripShown,
    keyboard: false,
  });
  const focusTab = (id: string): void => {
    requestAnimationFrame(() => {
      for (const el of stripRef.current?.children ?? []) if ((el as HTMLElement).dataset.tabId === id) (el as HTMLElement).focus();
    });
  };
  /** Enter, Space, the arrows and Home / End on a tab; Delete closes it where `closeTab` is given (it says whether it did). */
  const onTabKeyDown = (e: KeyboardEvent<HTMLElement>, id: string, closeTab: (() => boolean) | null): void => {
    if (e.target !== e.currentTarget) return;
    const at = stripIds.indexOf(id);
    const go = (target: string | undefined): void => {
      if (!target) return;
      e.preventDefault();
      activateTab(target);
      focusTab(target);
    };
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activateTab(id);
    } else if (e.key === 'Delete' && closeTab) {
      e.preventDefault();
      const neighbour = stripIds[at + 1] ?? stripIds[at - 1];
      if (closeTab() && neighbour) focusTab(neighbour);
    } else if (e.key === 'ArrowRight') go(stripIds[(at + 1) % stripIds.length]);
    else if (e.key === 'ArrowLeft') go(stripIds[(at - 1 + stripIds.length) % stripIds.length]);
    else if (e.key === 'Home') go(stripIds[0]);
    else if (e.key === 'End') go(stripIds[stripIds.length - 1]);
  };
  const rename = useTabRename({
    onCommit: (id, title) => renamePanel(Number(id), title),
    onDone: focusTab,
    enabled: stripShown,
  });

  const add = (): void => {
    if (panels.length >= MAX_PANELS) return;
    const id = next;
    setNext(id + 1);
    setPanels((p) => [...p, newPanel(id)]);
    show(id);
  };
  const close = (id: number, discard = false): boolean => {
    const restPanels = panels.filter((p) => p.id !== id);
    if (restPanels.length === 0) return false;
    if (!discard && panels.find((p) => p.id === id)?.dirty) {
      setClosing(id);
      return false;
    }
    const at = panels.findIndex((p) => p.id === id);
    const neighbour = (restPanels[Math.min(at, restPanels.length - 1)] ?? restPanels[0]).id;
    setPanels(restPanels);
    setRouted((r) => {
      const copy = { ...r };
      delete copy[id];
      return copy;
    });
    if (right !== null && (id === left || id === right)) {
      // Side by side: the other one stays, alone.
      setLeft(id === left ? right : left);
      setRight(null);
      setSide('left');
    } else if (id === left) setLeft(neighbour);
    return true;
  };
  // Ctrl N (SqlWorkspace): a new query tab, as SSMS. One asked while the tabs were being restored is dropped.
  const handledNew = useRef(newQueryAt);
  const addFromKey = useEffectEvent((): void => {
    if (panels.length >= MAX_PANELS) notify.done('Query tabs are full', 'Close a query tab before opening another query.');
    else add();
  });
  useEffect(() => {
    if (newQueryAt == null || newQueryAt === handledNew.current) return;
    handledNew.current = newQueryAt;
    addFromKey();
  }, [newQueryAt]);
  // Ctrl F4 closes the tab shown (a query with changes asks first; the last query stays), as SSMS.
  const closeShown = useEffectEvent((): void => {
    if (objects.currentId !== null) objects.close(objects.currentId);
    else close(current);
  });
  useEffect(() => {
    if (!stripShown) return;
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key !== 'F4' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return;
      e.preventDefault();
      closeShown();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stripShown]);

  const toggleSplit = (): void => {
    objects.showQuery();
    if (right !== null) {
      setLeft(current);
      setRight(null);
      setSide('left');
      return;
    }
    // Beside the one shown: the next panel open, else a new one.
    const other = panels.find((p) => p.id !== left);
    if (other) {
      setRight(other.id);
    } else {
      if (panels.length >= MAX_PANELS) return;
      const id = next;
      setNext(id + 1);
      setPanels((p) => [...p, newPanel(id)]);
      setRight(id);
    }
    setSide('right');
  };

  const overflow = more.before || more.after;

  return (
    <div className={styles.root}>
      <div className={styles.bar}>
        <div
          ref={stripRef}
          className={mergeClasses(
            styles.tabs,
            more.before && more.after
              ? styles.moreBoth
              : more.before
                ? styles.moreBefore
                : more.after && styles.moreAfter,
            !!draggedId && styles.tabsDragging,
          )}
          role="tablist"
          aria-label="Queries and tables"
          onWheel={onWheel}
        >
          {panels.map((p, index) => {
            const tabId = String(p.id);
            const isLeft = p.id === left;
            const isRight = p.id === right;
            // A table's tab in front hides the queries: none of them is the current one then.
            const isCurrent = !objectCurrent && p.id === current;
            const dragged = tabId === draggedId;
            const editing = rename.editingId === tabId;
            const offset = offsetOf(index);
            return (
              <div
                key={p.id}
                data-tab-id={tabId}
                data-dragged={dragged || undefined}
                role="tab"
                tabIndex={isCurrent ? 0 : -1}
                aria-selected={isCurrent}
                title={p.dirty ? `${p.title} (unsaved changes)` : p.title}
                className={mergeClasses(
                  styles.tab,
                  isCurrent && styles.current,
                  !isCurrent && !objectCurrent && (isLeft || isRight) && styles.shownRight,
                  dragged && styles.tabDragged,
                )}
                style={{ transform: offset ? `translateX(${offset}px)` : undefined } as CSSProperties}
                onPointerDown={(e) => onTabPointerDown(tabId, e)}
                onDragStart={(e) => e.preventDefault()}
                onClick={() => show(p.id)}
                onDoubleClick={(e) => {
                  if ((e.target as Element).closest('[data-tab-close]')) return;
                  rename.start(tabId, p.title);
                }}
                onAuxClick={(e) => {
                  if (e.button === 1 && panels.length > 1) close(p.id);
                }}
                onKeyDown={(e) => onTabKeyDown(e, tabId, panels.length > 1 ? () => close(p.id) : null)}
              >
                {editing ? (
                  (() => {
                    const input = rename.inputProps(tabId, `Rename ${p.title}`);
                    return (
                      <span className={mergeClasses(styles.tabLabel, styles.renaming)}>
                        <span className={styles.sizer} aria-hidden="true">
                          {input.value || ' '}
                        </span>
                        <input className={styles.tabInput} {...input} />
                      </span>
                    );
                  })()
                ) : (
                  <span className={styles.tabLabel}>
                    {p.title}
                    {p.dirty ? ' •' : ''}
                  </span>
                )}
                {right !== null && (isLeft || isRight) && <span className={styles.side}>{isLeft ? 'left' : 'right'}</span>}
                {panels.length > 1 && (
                  <Button
                    data-tab-close=""
                    tabIndex={isCurrent ? 0 : -1}
                    appearance="subtle"
                    size="small"
                    className={styles.close}
                    icon={<Dismiss12Regular />}
                    aria-label={`Close ${p.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      close(p.id);
                    }}
                  />
                )}
              </div>
            );
          })}
          {objects.tabs.length > 0 && <span className={styles.groupSep} aria-hidden />}
          {objects.tabs.map((t, i) => {
            const tabId = OBJECT_PREFIX + t.id;
            const isCurrent = t.id === objects.currentId;
            const dragged = tabId === draggedId;
            const offset = offsetOf(panels.length + i);
            const label = objectTabLabel(t, objects.tabs);
            return (
              <div
                key={tabId}
                data-tab-id={tabId}
                data-dragged={dragged || undefined}
                role="tab"
                tabIndex={isCurrent ? 0 : -1}
                aria-selected={isCurrent}
                title={`${t.database}.${t.schema}.${t.name}${t.pinned ? '' : ' (preview: the next object replaces it, double-click to keep it)'}`}
                className={mergeClasses(styles.tab, isCurrent && styles.current, dragged && styles.tabDragged)}
                style={{ transform: offset ? `translateX(${offset}px)` : undefined } as CSSProperties}
                onPointerDown={(e) => onTabPointerDown(tabId, e)}
                onDragStart={(e) => e.preventDefault()}
                onClick={() => objects.show(t.id)}
                onDoubleClick={(e) => {
                  if (!(e.target as Element).closest('[data-tab-close]')) objects.pin(t.id);
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) objects.close(t.id);
                }}
                onKeyDown={(e) =>
                  onTabKeyDown(e, tabId, () => {
                    objects.close(t.id);
                    return true;
                  })
                }
              >
                <span className={styles.tabIcon}>{objectIcon(t.objectKind)}</span>
                <span className={mergeClasses(styles.tabLabel, !t.pinned && styles.preview)}>{label}</span>
                <Button
                  data-tab-close=""
                  tabIndex={isCurrent ? 0 : -1}
                  appearance="subtle"
                  size="small"
                  className={styles.close}
                  icon={<Dismiss12Regular />}
                  aria-label={`Close ${label}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    objects.close(t.id);
                  }}
                />
              </div>
            );
          })}
        </div>
        <div className={styles.controls}>
          <Tooltip content={panels.length >= MAX_PANELS ? `${MAX_PANELS} queries at most` : 'New query · Ctrl N'} relationship="label">
            <Button appearance="subtle" size="small" icon={<Add16Regular />} disabled={panels.length >= MAX_PANELS} onClick={add} />
          </Tooltip>
          {(overflow || panels.length > 1 || objects.tabs.length > 0) && (
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <Tooltip content={`Open tabs (${stripIds.length})`} relationship="label">
                  <Button appearance="subtle" size="small" icon={<ChevronDown12Regular />} aria-label={`Open tabs (${stripIds.length})`} />
                </Tooltip>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {panels.map((p) => {
                    const isLeft = p.id === left;
                    const isRight = p.id === right;
                    const badge = right !== null && (isLeft || isRight) ? (isLeft ? ' (left)' : ' (right)') : '';
                    return (
                      <MenuItem
                        key={p.id}
                        icon={!objectCurrent && p.id === current ? <Checkmark16Regular /> : <span style={{ width: '16px', display: 'inline-block' }} />}
                        secondaryContent={
                          panels.length > 1 ? (
                            <Button
                              appearance="subtle"
                              size="small"
                              className={styles.menuClose}
                              icon={<Dismiss12Regular />}
                              aria-label={`Close ${p.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                close(p.id);
                              }}
                            />
                          ) : undefined
                        }
                        onClick={() => show(p.id)}
                      >
                        {p.title}
                        {p.dirty ? ' •' : ''}
                        {badge}
                      </MenuItem>
                    );
                  })}
                  {objects.tabs.length > 0 && <MenuDivider />}
                  {objects.tabs.map((t) => {
                    const label = objectTabLabel(t, objects.tabs);
                    return (
                      <MenuItem
                        key={t.id}
                        icon={t.id === objects.currentId ? <Checkmark16Regular /> : <span style={{ width: '16px', display: 'inline-block' }} />}
                        secondaryContent={
                          <Button
                            appearance="subtle"
                            size="small"
                            className={styles.menuClose}
                            icon={<Dismiss12Regular />}
                            aria-label={`Close ${label}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              objects.close(t.id);
                            }}
                          />
                        }
                        onClick={() => objects.show(t.id)}
                      >
                        {label}
                      </MenuItem>
                    );
                  })}
                </MenuList>
              </MenuPopover>
            </Menu>
          )}
          <Tooltip content={right !== null ? 'One query at a time' : 'Two queries side by side'} relationship="label">
            <Button appearance={right !== null ? 'primary' : 'subtle'} size="small" icon={<SplitVertical16Regular />} aria-pressed={right !== null} onClick={toggleSplit} />
          </Tooltip>
        </div>
      </div>
      <div className={styles.panes}>
        {objectCurrent && <div className={styles.pane}>{objects.view}</div>}
        {panels.map((p) => {
          // The queries stay mounted behind a table's page, with their results.
          const shown = !objectCurrent && (p.id === left || p.id === right);
          return (
            <div
              key={p.id}
              className={mergeClasses(styles.pane, !shown && styles.hidden, p.id === right && styles.right, right !== null && p.id === current && styles.focused)}
              style={{ order: p.id === right ? 1 : 0 }}
              onPointerDownCapture={() => {
                if (right !== null) setSide(p.id === right ? 'right' : 'left');
              }}
            >
              <ZoneBoundary title={`${p.title} couldn’t be shown`} zone="the console">
                <PanelHost
                  {...rest}
                  onPropose={onPropose}
                  request={routed[p.id] ?? null}
                  active={active && p.id === current}
                  panel={p}
                  update={update}
                />
              </ZoneBoundary>
            </div>
          );
        })}
      </div>
      {closing !== null && (
        <Dialog open onOpenChange={(_, data) => !data.open && setClosing(null)}>
          <DialogSurface>
            <DialogBody>
              <DialogTitle>Discard changes to {panels.find((p) => p.id === closing)?.title}?</DialogTitle>
              <DialogContent>Save the query as a SQL file if you want to keep these changes.</DialogContent>
              <DialogActions>
                <Button onClick={() => setClosing(null)}>Keep editing</Button>
                <Button appearance="primary" onClick={() => { close(closing, true); setClosing(null); }}>Discard and close</Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
    </div>
  );
}
