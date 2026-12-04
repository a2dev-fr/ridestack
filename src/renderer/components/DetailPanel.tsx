import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useReportView } from '../whereRegistry';
import {
  Badge,
  Button,
  TabList,
  Tab,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  ErrorCircle16Regular,
  Mail16Regular,
  Info16Regular,
  DataBarVertical16Regular,
  Filter16Regular,
  Stack16Regular,
  ChevronRight12Regular,
  ArrowSplit16Regular,
  Flowchart16Regular,
  MailArrowForward16Regular,
  ArrowRedo16Regular,
} from '@fluentui/react-icons';
import { MessageInspector } from './MessageInspector';
import { LockedButton } from './Locked';
import { ZoneBoundary } from './ZoneBoundary';
import { appTokens } from '../theme/appTokens';
import {
  MessageSection,
  bodyPreview,
  listKeyOf,
  toMessageFile,
  type MessageListKey,
  type SelectedRowInfo,
} from './MessageSection';
import { MessageEditor, type MessageEditorProps } from './MessageEditor';
import { QuickSend } from './composer/QuickSend';
import { useAllowed } from '../hooks/useTabEnvironment';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useSaveFile } from '../hooks/useSaveFile';
import { ActivitySection } from './ActivitySection';
import { ActivityRates } from './ActivityRates';
import { RulesSection } from './RulesSection';
import { BindingsSection } from '../brokers/rabbitmq/BindingsSection';
import { RoutingSection } from './RoutingSection';
import { EntityIcon } from './EntityIcon';
import { FreshEntityBanner } from './FreshEntityBanner';
import { PropertiesSection } from './PropertiesSection';
import { track } from '../telemetry';
import { compactCount } from '../format';
import { SoonButton } from './SoonChip';
import { entityLabel, sendableGroups, type BrokerState } from '../hooks/useBroker';
import { listedNode } from '../hooks/useEntityDialogs';
import type { Selection } from '../App';
import { type AppSettings, useUi } from '../hooks/useSettings';
import {
  EntityCapabilitiesContext,
  mergeCapabilities,
  routingApplies,
  useBrokerInfo,
  useCapabilities,
} from '../hooks/useBrokerInfo';
import type { DateRange, EntityId, EntityRef, MessageAction } from '../../shared/types';
import { resubmitsToOrigin, type DetailCommands, type MessageListController } from '../commands';

const NO_RANGE: DateRange = {};
const MIN_MESSAGE_LIST_WIDTH = 600;
const NO_NEEDLES: Record<MessageListKey, string> = { active: '', dead: '', transfer: '' };

const useStyles = makeStyles({
  panel: {
    display: 'flex',
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  main: {
    display: 'grid',
    // Entity header, tab strip, then the tab body taking the remaining height.
    gridTemplateRows: 'auto auto 1fr',
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  header: {
    display: 'flex',
    alignItems: 'flex-end',
    gap: '8px',
    padding: '12px 20px 4px',
    minWidth: 0,
  },
  kindBadge: {
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    border: '1px solid transparent',
  },
  headText: { minWidth: 0 },
  crumb: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    minWidth: 0,
  },
  crumbName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  titleRow: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
  title: {
    margin: 0,
    fontSize: tokens.fontSizeBase500,
    lineHeight: tokens.lineHeightBase500,
    fontWeight: tokens.fontWeightSemibold,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  spacer: { flex: 1 },
  tabsBar: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    paddingLeft: '10px',
    paddingRight: '8px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke2,
    flexShrink: 0,
    minWidth: 0,
    overflow: 'hidden',
  },
  tabCount: {
    display: 'inline-block',
    minWidth: '20px',
    height: '18px',
    marginLeft: '6px',
    padding: '0 6px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: '11px',
    lineHeight: '18px',
    fontWeight: tokens.fontWeightSemibold,
    textAlign: 'center',
    fontVariantNumeric: 'tabular-nums',
  },
  tabCountAttn: {
    border: `1px solid ${appTokens.attnBorder}`,
    backgroundColor: appTokens.attnBackground,
    color: appTokens.attnForeground,
    lineHeight: '16px',
  },
  aside: {
    flexShrink: 0,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  colResizer: {
    width: '4px',
    marginRight: '-4px',
    cursor: 'col-resize',
    backgroundColor: 'transparent',
    flexShrink: 0,
    zIndex: 1,
    ':hover': { backgroundColor: tokens.colorBrandBackground },
  },
  body: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
  },
  sectionHost: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  hidden: {
    display: 'none',
  },
  // The bottom dock's top edge: an 8 px strip with a grip, as on the design.
  resizer: {
    height: '8px',
    display: 'grid',
    placeItems: 'center',
    cursor: 'row-resize',
    flexShrink: 0,
    backgroundColor: tokens.colorNeutralBackground2,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    ':hover > span': { backgroundColor: tokens.colorCompoundBrandStroke },
  },
  resizerActive: { '& > span': { backgroundColor: tokens.colorCompoundBrandStroke } },
  grip: {
    width: '32px',
    height: '3px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralStroke1,
  },
  detailWrap: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    flexShrink: 0,
    maxHeight: '55%',
  },
  section: {
    display: 'grid',
    gridTemplateRows: 'auto 1fr auto',
    minHeight: 0,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke2,
    overflow: 'hidden',
  },
  scrollArea: {
    minHeight: 0,
    overflow: 'auto',
  },
  empty: {
    padding: '16px',
    color: tokens.colorNeutralForeground3,
    fontStyle: 'italic',
    fontSize: tokens.fontSizeBase200,
    textAlign: 'center',
  },
  propCategory: {
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
    padding: '10px 12px 4px',
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
  },
  propTable: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
  },
  propRow: {
    display: 'contents',
    ':hover > div': {
      backgroundColor: tokens.colorNeutralBackground1Hover,
    },
  },
  propLabel: {
    padding: '4px 12px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
  },
  propValue: {
    padding: '4px 12px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground1,
    fontFamily: 'Consolas, "Cascadia Code", monospace',
    overflowX: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
});

interface Props {
  broker: BrokerState;
  selection: Selection;
  settings: AppSettings;
  /** Enqueued-date filters keyed by entity id; also bound every purge. */
  dateRanges: Record<string, DateRange>;
  onDateRangeChange: (key: string, range: DateRange) => void;
  /** What the command bar can do here: the shown list and the opened message. */
  onCommands: (commands: DetailCommands) => void;
  /** Where the opened message shows (Settings › What's shown, or the panel's own button). */
  onDockChange: (dock: 'right' | 'bottom') => void;
  /**
   * A tab to show, asked from outside (the overview opens dead-letters); `nonce` repeats a request.
   * `search`: what the Messages list searches for (a message just sent, by its id).
   */
  requestedTab?: { tab: PanelTab; nonce: number; search?: string };
  /** Opens the entity editor (Properties tab); absent when entity management is off. */
  onEditEntity?: () => void;
  /** Opens the editor to send to an entity, its subject (routing key) and body filled in (Routing tab, quick send). */
  onCompose?: (destination: EntityRef, subject?: string, text?: string) => void;
  /** The entity was just created: a banner says it's ready and what to do next, until its first message. */
  fresh?: { summary: string; onDismiss: () => void };
  /** The tab's connection: when it is made again (a local broker restarted), every list is read again. */
  epoch: number;
}

export type PanelTab = 'messages' | 'dead-letter' | 'transfer-dead-letter' | 'timeline' | 'routing' | 'rules' | 'properties';

/** What the command bar's sign calls each tab. */
const VIEW_WORDS: Record<PanelTab, string> = {
  messages: 'Messages',
  'dead-letter': 'Dead letters',
  'transfer-dead-letter': 'Transfer dead letters',
  timeline: 'Activity',
  routing: 'Routing',
  rules: 'Rules',
  properties: 'Properties',
};

const INSPECTOR_WIDTH_KEY = 'ridestack.inspectorWidth';

const fmtCount = compactCount;

export function DetailPanel({
  broker,
  selection,
  settings,
  dateRanges,
  onDateRangeChange,
  onCommands,
  onDockChange,
  requestedTab,
  onEditEntity,
  onCompose,
  fresh,
  epoch,
}: Props) {
  const styles = useStyles();
  const panelRef = useRef<HTMLDivElement>(null);
  const brokerRef = useRef(broker);
  brokerRef.current = broker;

  const [selected, setSelected] = useState<SelectedRowInfo | null>(null);
  // Search needles per message list (Messages, Dead-letter, Transfer dead-letter).
  // Lifted to the parent so the detail body/properties view can highlight
  // using whichever search is active for the selected row's list.
  const [searchNeedles, setSearchNeedles] = useState<Record<MessageListKey, string>>(NO_NEEDLES);
  const saveFile = useSaveFile();
  // Highlighting a large body or JSON tree is heavy: follow the search box
  // once typing pauses, and at low priority.
  const detailNeedle = useDeferredValue(
    useDebouncedValue(
      (selected ? searchNeedles[listKeyOf(selected.fromDeadLetter, selected.fromTransfer)] : '').trim().toLowerCase(),
      200,
    ),
  );
  // The message open in the editor (Resend… or Resubmit… of one message):
  // kept apart from the row shown, which a reload of the lists clears.
  const [editing, setEditing] = useState<SelectedRowInfo | null>(null);
  // State and actions of the message lists, reported by each MessageSection.
  const [lists, setLists] = useState<Record<MessageListKey, MessageListController | null>>({
    active: null,
    dead: null,
    transfer: null,
  });
  const onController = useCallback((list: MessageListKey, controller: MessageListController | null) => {
    setLists((prev) => ({ ...prev, [list]: controller }));
  }, []);
  const [refreshNonce, setRefreshNonce] = useState(0);
  // Connected again while this entity stays open: its lists, read on the old connection, go.
  const epochRef = useRef(epoch);
  useEffect(() => {
    if (epochRef.current === epoch) return;
    epochRef.current = epoch;
    setRefreshNonce((n) => n + 1);
  }, [epoch]);
  // The entities couldn't be listed, and are asked for again (Retry, F5): the lists that
  // failed with them are read again too, without a Retry of their own.
  const listingFailed = Object.keys(broker.sectionErrors).length > 0;
  const [listingHadFailed, setListingHadFailed] = useState(listingFailed);
  if (listingHadFailed !== listingFailed) {
    setListingHadFailed(listingFailed);
    if (!listingFailed) setRefreshNonce((n) => n + 1);
  }
  // Rules of the subscription, for the tab's count (the Rules tab reports changes).
  const [ruleCount, setRuleCount] = useState<number | null>(null);
  const [tab, setTab] = useState<PanelTab>('messages');
  // The view the command bar's sign names (2A).
  useReportView('broker', VIEW_WORDS[tab]);
  // Tracks which tabs have ever been opened so we lazy-mount their section on
  // first visit, then keep it mounted to preserve scroll / loaded rows.
  const [visitedTabs, setVisitedTabs] = useState<Set<string>>(() => new Set(['messages']));
  const selectTab = useCallback((next: PanelTab): void => {
    setTab(next);
    setVisitedTabs((prev) => {
      if (prev.has(next)) return prev;
      const n = new Set(prev);
      n.add(next);
      return n;
    });
  }, []);
  const ui = useUi();
  // The quick send bar: an entity that takes messages, where sending is allowed.
  const allowed = useAllowed();
  const canSend = allowed.can('send');
  const quickSend = ui.toolbar.quickSend && canSend && !!selection?.sendable && !!onCompose;
  // The broker's capabilities, with the selected entity's own (a stream reads like a log).
  const caps = mergeCapabilities(useCapabilities(), selection?.capabilities);
  const brokerKind = useBrokerInfo()?.broker;
  // Tabs shown: enabled in settings, and something the broker has. An
  // entity without messages of its own (a RabbitMQ exchange) opens on its routing.
  const showMessages = selection?.browsable !== false;
  const showDeadLetter = showMessages && ui.tabs.deadLetter && caps.deadLetter !== 'none';
  // Service Bus: what the entity failed to forward (its transfer dead-letter queue).
  const showTransfer = showMessages && ui.tabs.transferDeadLetter && !!caps.transferDeadLetter && caps.deadLetter !== 'none';
  // Without arrival times, the broker's own counts where it keeps them (RabbitMQ, design D17).
  const showRates = showMessages && ui.tabs.timeline && caps.enqueuedTime === 'none' && !!caps.rates && selection?.kind === 'queue';
  // Not where a scan would stop at the first messages (Queue Storage's 32: capabilities.timeline).
  const showTimeline = showMessages && ui.tabs.timeline && caps.timeline !== false && (caps.enqueuedTime !== 'none' || showRates);
  const showRules = ui.tabs.rules && routingApplies(caps, selection);
  // Where messages sent to an exchange (RabbitMQ) or an address (Artemis) go, with a key to try.
  const showRouting = ui.tabs.rules && (selection?.kind === 'exchange' || selection?.kind === 'address');
  const bindings = caps.routing?.tab === 'bindings';
  // A hidden tab (or Rules on a queue) falls back to the first one shown.
  const tabHidden =
    (tab === 'messages' && !showMessages) ||
    (tab === 'dead-letter' && !showDeadLetter) ||
    (tab === 'transfer-dead-letter' && !showTransfer) ||
    (tab === 'timeline' && !showTimeline) ||
    (tab === 'properties' && !ui.tabs.properties) ||
    (tab === 'routing' && !showRouting) ||
    (tab === 'rules' && !showRules);
  useEffect(() => {
    if (tabHidden) selectTab(showMessages ? 'messages' : showRouting ? 'routing' : showRules ? 'rules' : 'properties');
  }, [tabHidden, selectTab, showMessages, showRouting, showRules]);
  // The Rules tab shows its count before it is opened.
  const listRules = broker.listRules;
  const countRules = showRules && !bindings;
  useEffect(() => {
    setRuleCount(null);
    if (!selection || !countRules) return;
    let cancelled = false;
    listRules(selection.id).then(
      (rules) => {
        if (!cancelled) setRuleCount(rules.length);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [selection, listRules, countRules]);
  const [detailHeight, setDetailHeight] = useState<number>(() => {
    const stored = Number(localStorage.getItem('ridestack.detailHeight'));
    return Number.isFinite(stored) && stored >= 120 ? stored : 240;
  });
  const [resizing, setResizing] = useState(false);
  const resizingRef = useRef(false);

  useEffect(() => {
    localStorage.setItem('ridestack.detailHeight', String(detailHeight));
  }, [detailHeight]);
  const [inspectorWidth, setInspectorWidth] = useState<number>(() => {
    const stored = Number(localStorage.getItem(INSPECTOR_WIDTH_KEY));
    return Number.isFinite(stored) && stored >= 300 ? stored : 420;
  });
  const [panelWidth, setPanelWidth] = useState(0);
  const selectionId = selection?.id;
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const observer = new ResizeObserver(([entry]) => setPanelWidth(entry.contentRect.width));
    observer.observe(panel);
    return () => observer.disconnect();
  }, [selectionId]);
  useEffect(() => {
    localStorage.setItem(INSPECTOR_WIDTH_KEY, String(inspectorWidth));
  }, [inspectorWidth]);
  const resizingColRef = useRef(false);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (resizingColRef.current) {
        const rect = panelRef.current?.getBoundingClientRect();
        if (rect) setInspectorWidth(Math.max(300, Math.min(900, rect.right - e.clientX, rect.width - MIN_MESSAGE_LIST_WIDTH)));
        return;
      }
      if (!resizingRef.current) return;
      const next = Math.min(700, Math.max(120, window.innerHeight - e.clientY - 28));
      setDetailHeight(next);
    };
    const onUp = () => {
      if (!resizingRef.current && !resizingColRef.current) return;
      resizingRef.current = false;
      resizingColRef.current = false;
      setResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizingRef.current = true;
    setResizing(true);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
  };
  const startColResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizingColRef.current = true;
    setResizing(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  // Esc closes the message shown (when this tab's panel is on screen).
  const hasSelected = selected !== null;
  useEffect(() => {
    if (!hasSelected) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (!panelRef.current || panelRef.current.offsetParent === null) return;
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasSelected]);


  const selKey = selection?.id ?? '';
  const purgeVersion = broker.purgeVersions[selKey] ?? 0;
  // Messages are read from browsable entities only.
  const target = selection?.browsable ? selection : null;
  const rangeKey = target?.id ?? '';
  const dateRange = dateRanges[rangeKey] ?? NO_RANGE;
  const setDateRange = useCallback(
    (range: DateRange) => {
      if (rangeKey) onDateRangeChange(rangeKey, range);
    },
    [rangeKey, onDateRangeChange],
  );

  // Reset detail selection, visited tabs, and search needles when entity changes.
  useEffect(() => {
    setSelected(null);
    setEditing(null);
    setVisitedTabs(new Set([tab]));
    setSearchNeedles(NO_NEEDLES);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey]);

  // A purge, a bulk action or "Refresh this entity" reloads the lists: the
  // message shown may be gone.
  useEffect(() => {
    setSelected(null);
  }, [purgeVersion]);

  // A tab asked from outside (the overview's "Open dead-letters"). After the
  // reset above, which keeps only the tab shown at that point.
  useEffect(() => {
    if (!requestedTab) return;
    selectTab(requestedTab.tab);
    const search = requestedTab.search;
    if (search !== undefined) {
      setSearchNeedles((prev) => ({ ...prev, active: search }));
      setSentSearch(search);
    }
  }, [requestedTab, selectTab]);

  // A message just sent, searched for by its id (the Composer's receipt, quick send's Show it).
  const [sentSearch, setSentSearch] = useState<string | null>(null);
  const showSent = useCallback((messageId: string) => {
    setSearchNeedles((prev) => ({ ...prev, active: messageId }));
    setSentSearch(messageId);
  }, []);
  const setActiveNeedle = useCallback((value: string) => {
    setSearchNeedles((prev) => ({ ...prev, active: value }));
  }, []);
  const setDeadNeedle = useCallback((value: string) => {
    setSearchNeedles((prev) => ({ ...prev, dead: value }));
  }, []);
  const setTransferNeedle = useCallback((value: string) => {
    setSearchNeedles((prev) => ({ ...prev, transfer: value }));
  }, []);

  // An entity that can't be sent to (a subscription) has its copy go to the
  // one it belongs to (the topic).
  const replayTarget: MessageEditorProps['destination'] | null = selection?.sendable
    ? { id: selection.id, kind: selection.kind, name: selection.name }
    : selection?.parent
      ? { ...selection.parent, fromChild: selection.name }
      : null;

  const onEditorSent = async (destination: EntityId | null, sent?: { removed: boolean; elsewhere?: string }): Promise<void> => {
    const from = editing;
    setEditing(null);
    // Its receipt, which also reloads the lists and counts the copy changed.
    if (sent && from && selection) {
      broker.sentReceipt({
        source: selection.id,
        deadLetter: from.fromDeadLetter,
        transfer: from.fromTransfer || undefined,
        destination,
        elsewhere: sent.elsewhere,
        sent: 1,
        removed: sent.removed,
      });
    }
    // Sent to another connection: nothing changed here.
    if (!destination) return;
    if (selection?.parent && destination === selection.parent.id) {
      // Through the topic: its subscriptions' counts and lists change.
      await broker.loadChildren(selection.parent.id);
      setRefreshNonce((n) => n + 1);
    } else if (!sent) {
      // The copy shows in the lists and counts of where it went.
      broker.refreshCounts(destination);
    }
  };

  const saveSelectedMessage = async (): Promise<void> => {
    if (!selected) return;
    const row = selected.row;
    // Same format as the list export, so the body keeps its exact bytes.
    const json = JSON.stringify(toMessageFile(row), null, 2);
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const parts = [row.subject ?? 'message', row.messageId, ts].filter(Boolean);
    await saveFile(parts.join('_') + '.json', json, 'the message');
  };

  const shownList =
    tab === 'messages'
      ? lists.active
      : tab === 'dead-letter'
        ? lists.dead
        : tab === 'transfer-dead-letter'
          ? lists.transfer
          : null;
  const latest = useRef({ saveSelectedMessage, lists });
  latest.current = { saveSelectedMessage, lists };
  const resubmitInInspector = !!selected && (
    selected.fromDeadLetter ? !!replayTarget || caps.actions.resubmit : resubmitsToOrigin(brokerKind, selection) && caps.actions.resubmit
  );
  const opened = useMemo<DetailCommands['message']>(() => {
    if (!selected || !selection) return null;
    const { row, fromDeadLetter, fromTransfer } = selected;
    return {
      row,
      fromDeadLetter,
      fromTransfer,
      resubmitInInspector,
      resend: () => latest.current.lists[listKeyOf(fromDeadLetter, fromTransfer)]?.requestResend([row]),
      edit: () => setEditing({ row, fromDeadLetter, fromTransfer }),
      save: () => void latest.current.saveSelectedMessage(),
      copyBody: () => void navigator.clipboard.writeText(bodyPreview(row.body)).catch(() => undefined),
      act: (action: MessageAction) => {
        const list = latest.current.lists[listKeyOf(fromDeadLetter, fromTransfer)];
        list?.requestAction(action, [row]);
      },
    };
  }, [selected, selection, resubmitInInspector]);
  useEffect(() => {
    onCommands({ list: selection ? shownList : null, message: opened });
  }, [onCommands, selection, shownList, opened]);

  if (!selection) return null;

  const counts = listedNode(broker, selection.id)?.counts;
  const activeCount = counts?.active;
  const deadCount = counts?.deadLetter;
  const transferCount = counts?.transferDeadLetter;
  // A tab's section mounts on its first visit and stays (scroll, loaded rows);
  // the current tab always shows, even when switched to programmatically.
  const mounted = (t: PanelTab): boolean => tab === t || visitedTabs.has(t);
  const rightFits = panelWidth >= inspectorWidth + MIN_MESSAGE_LIST_WIDTH;
  const dock = rightFits ? ui.detailDock : 'bottom';
  const openedList = selected ? lists[listKeyOf(selected.fromDeadLetter, selected.fromTransfer)] : null;
  const resubmitLock = allowed.locked('change');
  const resubmitAction = selected && resubmitInInspector && (
    resubmitLock ? (
      <LockedButton size="small" icon={<ArrowRedo16Regular />} reason={resubmitLock}>Resubmit…</LockedButton>
    ) : (
      <Button
        size="small"
        appearance="primary"
        icon={<ArrowRedo16Regular />}
        title={selected.row.sequenceNumber !== undefined ? `Resubmit message #${selected.row.sequenceNumber}` : selected.row.messageId}
        disabled={broker.purgeState.active || !!openedList?.openedMessageHidden || !!openedList?.filterPending}
        onClick={() => openedList?.requestResend([selected.row])}
      >
        Resubmit…
      </Button>
    )
  );
  // A message that can't be shown (an odd body, a bug) fails alone: the list goes on.
  const inspector = selected && (
    <ZoneBoundary title="This message couldn’t be shown" zone="the message" resetKey={selected.row.__id}>
      <MessageInspector
        row={selected.row}
        fromDeadLetter={selected.fromDeadLetter}
        dock={dock}
        onDock={rightFits ? onDockChange : undefined}
        onClose={() => setSelected(null)}
        needle={detailNeedle}
        hiddenByFilter={!!openedList?.openedMessageHidden}
        action={resubmitAction}
      />
    </ZoneBoundary>
  );

  return (
    <EntityCapabilitiesContext.Provider value={selection.capabilities}>
    <div className={styles.panel} ref={panelRef}>
      <div className={styles.main}>
        <div className={styles.header}>
          <div className={styles.headText}>
            {selection.parent && (
              <div className={styles.crumb}>
                <EntityIcon kind={selection.parent.kind} />
                <span className={styles.crumbName} title={selection.parent.name}>
                  {selection.parent.name}
                </span>
                <ChevronRight12Regular />
              </div>
            )}
            <div className={styles.titleRow}>
              <h1 className={styles.title} title={selection.name}>
                {selection.name}
              </h1>
              <Badge appearance="filled" shape="rounded" className={styles.kindBadge}>
                {selection.kind.charAt(0).toUpperCase() + selection.kind.slice(1)}
              </Badge>
              {selection.detail && (
                <Badge appearance="outline" shape="rounded">
                  {selection.detail}
                </Badge>
              )}
            </div>
          </div>
        </div>

        <div className={styles.tabsBar}>
          <TabList
            selectedValue={tab}
            onTabSelect={(_, d) => {
              selectTab(d.value as PanelTab);
              // As on the design, another tab closes the opened message.
              setSelected(null);
              track('tab_opened', { tab: d.value as PanelTab });
            }}
          >
            {showMessages && (
              <Tab value="messages" icon={<Mail16Regular />}>
                Messages
                {activeCount !== undefined && <span className={styles.tabCount}>{fmtCount(activeCount)}</span>}
              </Tab>
            )}
            {showDeadLetter && (
              <Tab value="dead-letter" icon={<ErrorCircle16Regular />}>
                Dead-letter
                {deadCount !== undefined && (
                  <span className={mergeClasses(styles.tabCount, deadCount > 0 && styles.tabCountAttn)}>
                    {fmtCount(deadCount)}
                  </span>
                )}
              </Tab>
            )}
            {showTransfer && (
              <Tab
                value="transfer-dead-letter"
                icon={<MailArrowForward16Regular />}
                title="Transfer dead-letter queue: messages this entity couldn’t forward"
              >
                Transfer dead-letter
                {transferCount !== undefined && (
                  <span className={mergeClasses(styles.tabCount, transferCount > 0 && styles.tabCountAttn)}>
                    {fmtCount(transferCount)}
                  </span>
                )}
              </Tab>
            )}
            {showTimeline && (
              <Tab value="timeline" icon={<DataBarVertical16Regular />}>
                Activity
              </Tab>
            )}
            {showRouting && (
              <Tab value="routing" icon={<Flowchart16Regular />}>
                Routing
              </Tab>
            )}
            {showRules && (
              <Tab value="rules" icon={bindings ? <ArrowSplit16Regular /> : <Filter16Regular />}>
                {bindings ? 'Bindings' : 'Rules'}
                {!bindings && ruleCount !== null && <span className={styles.tabCount}>{ruleCount}</span>}
              </Tab>
            )}
            {ui.tabs.properties && (
              <Tab value="properties" icon={<Info16Regular />}>
                Properties
              </Tab>
            )}
          </TabList>
          {caps.sessions && (
            <SoonButton
              icon={<Stack16Regular />}
              description="Browse the sessions of a session-enabled entity and read or edit their state."
            >
              Sessions
            </SoonButton>
          )}
        </div>

        <div className={styles.body}>
          {fresh && !(activeCount && activeCount > 0) && (
            <FreshEntityBanner entity={selection} summary={fresh.summary} onCompose={onCompose} onDismiss={fresh.onDismiss} />
          )}
          {mounted('messages') && showMessages && (
            <div
              className={styles.sectionHost}
              style={{ display: tab === 'messages' ? 'flex' : 'none' }}
            >
              <MessageSection
                key={`${selKey}|active|${purgeVersion}|${refreshNonce}`}
                cacheKey={`${selKey}|active|${purgeVersion}|${refreshNonce}`}
                entity={target}
                deadLetter={false}
                selected={selected}
                onSelect={setSelected}
                brokerRef={brokerRef}
                onController={onController}
                onEdit={replayTarget ? setEditing : undefined}
                liveIntervalMs={settings.liveIntervalMs}
                pageBatchSize={settings.pageBatchSize}
                bulkBatchSize={settings.bulkBatchSize}
                needle={searchNeedles.active}
                onNeedleChange={setActiveNeedle}
                dateRange={dateRange}
                onDateRangeChange={setDateRange}
                totalCount={activeCount}
                findSent={!!sentSearch && searchNeedles.active === sentSearch}
              />
              {quickSend && selection && (
                <QuickSend
                  entity={selection}
                  send={async (req, stats) => {
                    await broker.sendMessage(req, stats);
                    // The list shows it: read again, and the counts with it. A live
                    // tail reads it by itself, and a reload would remount the list
                    // and stop the tail.
                    if (!lists.active?.live) broker.reloadMessages(selection.id);
                    void broker.refreshEntity(selection.id, { quiet: true }).catch(() => undefined);
                  }}
                  onShow={showSent}
                  onOpenComposer={(text, subject) => onCompose?.(selection, subject || undefined, text || undefined)}
                />
              )}
            </div>
          )}
          {mounted('dead-letter') && showDeadLetter && (
            <div
              className={styles.sectionHost}
              style={{ display: tab === 'dead-letter' ? 'flex' : 'none' }}
            >
              <MessageSection
                key={`${selKey}|dlq|${purgeVersion}|${refreshNonce}`}
                cacheKey={`${selKey}|dlq|${purgeVersion}|${refreshNonce}`}
                entity={target}
                deadLetter={true}
                selected={selected}
                onSelect={setSelected}
                brokerRef={brokerRef}
                onController={onController}
                onEdit={replayTarget ? setEditing : undefined}
                liveIntervalMs={settings.liveIntervalMs}
                pageBatchSize={settings.pageBatchSize}
                bulkBatchSize={settings.bulkBatchSize}
                needle={searchNeedles.dead}
                onNeedleChange={setDeadNeedle}
                dateRange={dateRange}
                onDateRangeChange={setDateRange}
                totalCount={deadCount}
              />
            </div>
          )}
          {mounted('transfer-dead-letter') && showTransfer && (
            <div
              className={styles.sectionHost}
              style={{ display: tab === 'transfer-dead-letter' ? 'flex' : 'none' }}
            >
              <MessageSection
                key={`${selKey}|tdlq|${purgeVersion}|${refreshNonce}`}
                cacheKey={`${selKey}|tdlq|${purgeVersion}|${refreshNonce}`}
                entity={target}
                deadLetter={true}
                transfer={true}
                selected={selected}
                onSelect={setSelected}
                brokerRef={brokerRef}
                onController={onController}
                onEdit={replayTarget ? setEditing : undefined}
                liveIntervalMs={settings.liveIntervalMs}
                pageBatchSize={settings.pageBatchSize}
                bulkBatchSize={settings.bulkBatchSize}
                needle={searchNeedles.transfer}
                onNeedleChange={setTransferNeedle}
                dateRange={dateRange}
                onDateRangeChange={setDateRange}
                totalCount={transferCount}
              />
            </div>
          )}

          {mounted('timeline') && showTimeline && (
            <div
              className={styles.sectionHost}
              style={{ display: tab === 'timeline' ? 'flex' : 'none' }}
            >
              {showRates ? (
                <ActivityRates
                  key={`${selKey}|rates|${refreshNonce}`}
                  target={target?.id ?? null}
                  name={selection?.name ?? ''}
                  getRates={broker.getRates}
                  messages={lists.active}
                />
              ) : (
                <ActivitySection
                  key={`${selKey}|activity|${purgeVersion}|${refreshNonce}`}
                  target={target?.id ?? null}
                  brokerRef={brokerRef}
                  waiting={activeCount}
                />
              )}
            </div>
          )}

          {mounted('routing') && showRouting && (
            <div
              className={styles.sectionHost}
              style={{ display: tab === 'routing' ? 'flex' : 'none' }}
            >
              <RoutingSection key={`${selKey}|routing|${refreshNonce}`} entity={selection} broker={broker} onCompose={onCompose} />
            </div>
          )}

          {mounted('rules') && showRules && (
            <div
              className={styles.sectionHost}
              style={{ display: tab === 'rules' ? 'flex' : 'none' }}
            >
              {bindings ? (
                <BindingsSection key={`${selKey}|bindings|${refreshNonce}`} entity={selection} brokerRef={brokerRef} />
              ) : (
                <RulesSection
                  key={`${selKey}|rules|${refreshNonce}`}
                  subscription={selection}
                  brokerRef={brokerRef}
                  onCount={setRuleCount}
                />
              )}
            </div>
          )}

          {mounted('properties') && (
            <div
              className={styles.sectionHost}
              style={{ display: tab === 'properties' ? 'flex' : 'none' }}
            >
              <PropertiesSection
                key={`${selKey}|properties|${purgeVersion}|${refreshNonce}|${broker.propertiesVersion}`}
                selection={selection}
                load={broker.getEntityProperties}
                onEdit={onEditEntity}
              />
            </div>
          )}

          {inspector && dock === 'bottom' && (
            <>
              <div
                className={resizing ? `${styles.resizer} ${styles.resizerActive}` : styles.resizer}
                onMouseDown={startResize}
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize message details"
              >
                <span className={styles.grip} />
              </div>
              <div className={styles.detailWrap} style={{ height: detailHeight }}>
                {inspector}
              </div>
            </>
          )}
        </div>
      </div>

      {inspector && dock === 'right' && (
        <>
          <div
            className={styles.colResizer}
            onMouseDown={startColResize}
            role="separator"
            aria-orientation="vertical"
          />
          <div className={styles.aside} style={{ width: inspectorWidth }}>
            {inspector}
          </div>
        </>
      )}

      {editing && replayTarget && selection && (
        <MessageEditor
          destination={replayTarget}
          source={editing.row}
          deadLetter={editing.fromDeadLetter}
          transfer={!!editing.fromTransfer}
          entityName={entityLabel(selection)}
          sourceId={selection.id}
          destinations={sendableGroups(broker)}
          resolveEntity={broker.resolveEntity}
          // Where the broker routes by subscription rules (Service Bus), the editor says who gets the copy.
          topicRoutes={caps.routing?.tab === 'rules' ? broker.topicRoutes : undefined}
          onCancel={() => setEditing(null)}
          onSent={(destination, sent) => void onEditorSent(destination, sent)}
          send={broker.sendMessage}
          removeOriginal={() =>
            broker.messageAction(
              {
                target: selection.id,
                deadLetter: editing.fromDeadLetter,
                transfer: editing.fromTransfer || undefined,
                action: 'delete',
                items: [{ key: editing.row.key, state: editing.row.state }],
              },
              // Part of the editor's send: its receipt says how it went and reads the counts again.
              { receipt: false, refresh: false },
            )
          }
        />
      )}
    </div>
    </EntityCapabilitiesContext.Provider>
  );
}

