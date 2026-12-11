import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import {
  Menu,
  MenuDivider,
  MenuGroupHeader,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  SplitButton,
  Toolbar,
  ToolbarButton,
  ToolbarDivider,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
  type MenuButtonProps,
} from '@fluentui/react-components';
import {
  Add20Regular,
  ArrowClockwise20Regular,
  ArrowDownload20Regular,
  ArrowNext20Regular,
  ArrowPrevious20Regular,
  Clock20Regular,
  History20Regular,
  Settings20Regular,
  Stop20Regular,
  DocumentText20Regular,
  NumberSymbol20Regular,
  ArrowExportUp20Regular,
  ArrowImport20Regular,
  ArrowRedo20Regular,
  ArrowSplit20Regular,
  Board20Regular,
  CalendarCancel20Regular,
  Channel20Regular,
  ChevronDown16Regular,
  Copy20Regular,
  Delete20Regular,
  DeleteDismiss20Regular,
  Dismiss20Regular,
  DocumentArrowDown20Regular,
  DocumentArrowUp20Regular,
  Edit20Regular,
  Open20Regular,
  ErrorCircle20Regular,
  FolderOpen20Regular,
  Info12Regular,
  Info16Regular,
  Live20Regular,
  Location20Regular,
  LockClosed12Regular,
  Mail20Regular,
  MailInbox20Regular,
  Megaphone20Regular,
  MoreHorizontal20Regular,
  Organization20Regular,
  PlugDisconnected20Regular,
  Save20Regular,
  Send20Regular,
} from '@fluentui/react-icons';
import { resubmitsToOrigin, type DetailCommands } from '../commands';
import { listedNode, type EntityDialogsApi } from '../hooks/useEntityDialogs';
import { entityLabel as labelOf, type BrokerState } from '../hooks/useBroker';
import { canManage, mergeCapabilities, useBrokerInfo, useBrokerUi, useCapabilities } from '../hooks/useBrokerInfo';
import { BetaBadge, BrokerLogo } from '../brokers/BrokerIdentity';
import { whyNot } from '../brokers/passport';
import { useMessageTimeZone, useUi } from '../hooks/useSettings';
import { useAllowed, type LockReason } from '../hooks/useTabEnvironment';
import { LockedMenuItem, LockedTooltip, LockMark } from './Locked';
import type { Selection } from '../App';
import type { DateRange, EntityKind, EntityRef } from '../../shared/types';
import { hasDateRange, shortDateRangeLabel } from '../../shared/dateRange';
import { ReadFromDialog } from './ReadFromDialog';
import { useRegisterCommands, type WhereCommand } from '../whereRegistry';
import { TabCrumbs, useCrumbsShown } from './TabCrumbs';
import { ShortcutKey } from './ShortcutKey';

/**
 * How much the bar gives up to stay on one line, in this order:
 * 1 context labels, 2 secondary labels (icon only), 3 then 4 commands moved
 * into "More commands" (⋯), the last step also dropping context and dividers.
 */
const MAX_TIER = 4;

const useStyles = makeStyles({
  bar: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'nowrap',
    gap: '2px',
    height: '44px',
    width: '100%',
    minWidth: 0,
    boxSizing: 'border-box',
    padding: '0 8px',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    flexShrink: 0,
    '& > *': { flexShrink: 0 },
  },
  toolbar: {
    flexWrap: 'nowrap',
    padding: 0,
    gap: '2px',
    minWidth: 0,
    '& > *': { flexShrink: 0 },
  },
  cmd: { fontWeight: tokens.fontWeightRegular },
  danger: {
    color: tokens.colorPaletteRedForeground1,
    ':hover': { color: tokens.colorPaletteRedForeground1 },
  },
  dangerItem: { color: tokens.colorPaletteRedForeground1 },
  on: {
    backgroundColor: tokens.colorBrandBackground2,
    border: `1px solid ${tokens.colorCompoundBrandStroke}`,
    color: tokens.colorBrandForeground2,
    ':hover': {
      backgroundColor: tokens.colorBrandBackground2Hover,
      color: tokens.colorBrandForeground2,
    },
  },
  liveDot: {
    display: 'inline-block',
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    backgroundColor: tokens.colorPaletteGreenForeground1,
    animationName: { '0%': { opacity: 1 }, '50%': { opacity: 0.3 }, '100%': { opacity: 1 } },
    animationDuration: '1.4s',
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  ctx: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '0 6px 0 2px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    whiteSpace: 'nowrap',
  },
  ctxMessage: { maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis' },
  spacer: { flex: 1, minWidth: 0 },
  hint: { color: tokens.colorNeutralForeground3 },
  // A command the broker lacks: greyed out, with an info mark that says there is a reason (on hover),
  // where a locked one has its lock.
  why: { color: tokens.colorNeutralForegroundDisabled, '& svg': { color: tokens.colorNeutralForegroundDisabled } },
  whyMark: { flexShrink: 0, marginLeft: '4px', verticalAlign: '-3px' },
  whyTip: { maxWidth: '320px' },
  // A locked or unavailable icon button: the lock or info mark sits on its icon's corner, so the button keeps its size.
  markedIcon: { position: 'relative', display: 'inline-flex' },
  cornerMark: {
    position: 'absolute',
    right: '-5px',
    bottom: '-4px',
    fontSize: '11px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground2,
  },
});

/** "localhost:15672" of a URL, for a menu's hint. */
function hostOf(url: string): string | undefined {
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

/** "2 s", "0.5 s", "1 min": the Live interval as on the button. */
function formatInterval(ms: number): string {
  return ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 100) / 10} s`;
}

/** One command; `iconOnlyAt` / `hideAt` say from which tier it loses its label / moves to ⋯. */
interface Cmd {
  key: string;
  label: string;
  icon: ReactElement;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  danger?: boolean;
  /** Pressed state of a toggle (Live). */
  checked?: boolean;
  /** Its text once moved into ⋯, when it differs from the label. */
  menuLabel?: string;
  /** Never shows its label (icon button). */
  iconOnly?: boolean;
  iconOnlyAt?: number;
  hideAt?: number;
  /** Not on this broker or entity: shown greyed out, this sentence on hover (design D5). */
  why?: string;
  /** Locked by the tab's environment (Settings › Environments): greyed, with a lock and the reason. */
  locked?: LockReason;
  /** A drop-down command (Purge ▾). */
  menu?: { key: string; label: string; hint?: string; icon: ReactElement; onClick: () => void; danger?: boolean }[];
  /** In a menu: its shortcut, or a hint (a count, a host), on the right. */
  hint?: string;
  shortcut?: string;
  /** In a menu: a divider before it. */
  dividerBefore?: boolean;
  /** Its text in the search box, when the bar's would not say it (Live, while it runs). */
  boxLabel?: string;
  /** More words that find it in the box. */
  words?: string;
}

/** A menu of the bar (⋯'s own items, the broker menu): groups, each with its header. */
interface CmdGroup {
  key: string;
  header?: string;
  cmds: Cmd[];
}

/** The bar's commands as the search box takes them (4A): a drop-down's items one by one, with its lock. */
function boxCommands(cmds: readonly Cmd[], detail: string): WhereCommand[] {
  return cmds.flatMap((c): WhereCommand[] =>
    c.menu
      ? c.menu.map((m) => ({
          key: m.key,
          label: m.label,
          icon: m.icon,
          detail,
          words: c.label,
          danger: m.danger,
          locked: c.locked,
          disabled: c.disabled,
          run: m.onClick,
        }))
      : [
          {
            key: c.key,
            label: c.boxLabel ?? c.menuLabel ?? c.label,
            icon: c.icon,
            detail,
            words: c.words,
            shortcut: c.shortcut,
            danger: c.danger,
            locked: c.locked,
            why: c.why,
            disabled: c.disabled || (!c.onClick && c.why === undefined),
            run: c.onClick ?? (() => undefined),
          },
        ],
  );
}

/** The icon of an entity kind, at the command bar's size. */
function kindIcon(kind: EntityKind): ReactElement {
  switch (kind) {
    case 'subscription':
      return <MailInbox20Regular />;
    case 'topic':
      return <Megaphone20Regular />;
    case 'exchange':
      return <ArrowSplit20Regular />;
    case 'address':
      return <Location20Regular />;
    default:
      return <Channel20Regular />;
  }
}

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Where messages for an entity go: the entity itself, or the one above it
 * (a Service Bus subscription is fed by its topic).
 */
export function sendDestination(entity: EntityRef): EntityRef | null {
  if (entity.sendable) return entity;
  if (!entity.parent) return null;
  const { id, kind, name } = entity.parent;
  return { id, kind, name, browsable: false, sendable: true };
}

interface Props {
  broker: BrokerState;
  selection: Selection;
  commands: DetailCommands;
  dialogs: EntityDialogsApi;
  /** Date filter of the entity shown: a purge starts from it. */
  dateRange?: DateRange;
  onCompose: (destination?: EntityRef) => void;
  /** How often Live checks (Settings › Loading messages), shown on the button while it runs. */
  liveIntervalMs: number;
  onOpenFile: () => void;
  onOverview: () => void;
  onRefreshEntity: () => void;
  /** Left out where the broker can't export its configuration. */
  onExportNamespace?: () => void;
  onImportNamespace?: () => void;
  onDisconnect: () => void;
  /** Opens the broker's web console (management UI), when it has one. */
  onOpenConsole?: () => void;
  /** Edits the saved connection (label, environment, details). */
  onEditConnection?: () => void;
  /** A local broker: its emulator's commands, at the top of the broker menu. */
  local?: LocalMenu;
}

/** What the broker menu offers for a local broker (the Ridestack emulator). */
export interface LocalMenu {
  /** "Ridestack emulator · localhost:5680" */
  label: string;
  onCopyConnectionString: () => void;
  onRestart: () => void;
  onEmpty: () => void;
  /** How many messages "Empty all messages" deletes, once every list is read. */
  messages?: number;
  /** Copied from a saved connection: copy it again. */
  recopyLabel?: string;
  onRecopy?: () => void;
  onShowLog: () => void;
  onSettings: () => void;
  onDisconnectAndStop: () => void;
}

/** The contextual command bar of a tab (Windows Explorer style): always on one line. */
export function CommandBar({
  broker,
  selection,
  commands,
  dialogs,
  dateRange,
  onCompose,
  onOpenFile,
  onOverview,
  onRefreshEntity,
  onExportNamespace,
  onImportNamespace,
  onDisconnect,
  liveIntervalMs,
  onOpenConsole,
  onEditConnection,
  local,
}: Props) {
  const styles = useStyles();
  const ui = useUi();
  // Where the tab is, at the start of the bar (2A): the broker's menu is its connection crumb.
  const crumbs = useCrumbsShown();
  const zone = useMessageTimeZone();
  const info = useBrokerInfo();
  const brokerUi = useBrokerUi();
  // "Read from › A time… / An offset…" of a stream: what the dialog asks.
  const [readFromAsk, setReadFromAsk] = useState<'time' | 'offset' | null>(null);
  // Copied from the broker menu: where messages go, as the connection says it.
  const amqpUrl = info && info.broker !== 'servicebus' ? info.about?.endpoints.find((e) => e.label === 'Messages')?.value : undefined;
  // The broker's menu: "Namespace" on Service Bus, else the broker's name.
  const menuLabel = info && info.broker !== 'servicebus' ? brokerUi.product : brokerUi.container;
  // The broker's capabilities, with the selected entity's own (a stream reads like a log).
  const caps = mergeCapabilities(useCapabilities(), selection?.capabilities);
  // What the tab's environment locks stays shown, greyed (Settings › Environments).
  const allowed = useAllowed();
  const sendLock = allowed.locked('send');
  const changeLock = allowed.locked('change');
  const manageLock = allowed.locked('manage');
  const busy = broker.purgeState.active;
  const { list, message } = commands;

  const entityLabel = selection ? labelOf(selection) : '';
  const entKind = selection ? capitalize(selection.kind) : '';
  // Message commands apply to entities whose messages are read (not a RabbitMQ exchange).
  const browsable = !!selection?.browsable;

  // --- Message group: the checked rows, or else the opened message.
  const multi = !!list && list.checkedCount > 0 && !list.filterPending;
  const single = !multi && !list?.hiddenCheckedCount && !list?.filterPending && !list?.openedMessageHidden ? message : null;
  const hasMsg = multi || single !== null;
  // RabbitMQ's, and a SQL tab's error queues (lot 6): each message goes back where it came from.
  const inDeadLetterQueue = resubmitsToOrigin(info?.broker, selection);
  const msgDlq = (multi ? list.deadLetter : !!single?.fromDeadLetter) || inDeadLetterQueue;
  // Read from the transfer dead-letter queue (Service Bus): a dead-letter queue too.
  const msgTransfer = msgDlq && (multi ? !!list.transfer : !!single?.fromTransfer);
  const msgCount = multi ? list.checkedCount : 1;
  const onlyRow = multi ? list.checkedMessage : single?.row;
  const seq = caps.positions ? onlyRow?.sequenceNumber : undefined;
  const messageId = seq !== undefined ? `#${seq}` : onlyRow?.messageId;
  const msgLabel = multi ? `${messageId ?? msgCount} selected` : messageId ?? 'Message';
  const act = (action: 'delete' | 'deadLetter' | 'resubmit' | 'cancelScheduled') => () => {
    if (multi) list.requestAction(action);
    else single?.act(action);
  };
  const destination = selection ? sendDestination(selection) : null;
  const destLabel = destination ? (destination.id === selection?.id ? destination.name : `${destination.kind} ${destination.name}`) : '';
  // What a resubmit does, said on its tooltip: where they go, what becomes of the dead letters.
  const resubmitTip = inDeadLetterQueue
    ? multi
      ? `Send each of the ${msgCount} selected messages back to the queue it came from, then remove it from ${selection?.name}.`
      : `Send this message back to the queue it came from, then remove it from ${selection?.name}.`
    : msgTransfer
      ? multi
        ? `Send the ${msgCount} selected messages back to ${destLabel}, which forwards them again, then remove them from the transfer dead-letter queue.`
        : `Send this message back to ${destLabel}, which forwards it again, then remove it from the transfer dead-letter queue.`
      : multi
        ? `Send the ${msgCount} selected dead letters back to ${destLabel}, then remove them from the dead-letter queue.`
        : `Send this dead letter back to ${destLabel}, then remove it from the dead-letter queue.`;

  const msgCmds: Cmd[] = [];
  if (hasMsg) {
    // Resend: copies, the originals stay where they are. One message opens the
    // message editor (its body, properties and headers); several, the dialog of
    // the changes they have in common.
    if (!msgDlq && destination) {
      msgCmds.push({
        key: 'resend',
        label: 'Resend…',
        icon: <ArrowRedo20Regular />,
        title:
          msgCount > 1
            ? `Send copies of the ${msgCount} selected messages, changed or not. The originals stay in ${entityLabel}.`
            : `Send a copy of this message, changed or not. The original stays in ${entityLabel}.`,
        onClick: multi ? () => list.requestResend() : single?.resend,
        locked: sendLock,
        hideAt: 4,
      });
    }
    // One dead letter (opened, or the only one checked) is resubmitted from the
    // message editor: fixed or not, sent back, then taken out (its menu can keep
    // it). It needs only a send and a delete, not the broker's resubmit. Several
    // go through the Resubmit dialog.
    const oneDeadLetter = msgCount === 1 && (multi ? !!list.deadLetter : !!single?.fromDeadLetter) && !!destination;
    const resubmitHere = msgDlq && !single?.resubmitInInspector;
    if (resubmitHere && oneDeadLetter) {
      msgCmds.push({
        key: 'resubmit',
        label: 'Resubmit…',
        icon: <ArrowRedo20Regular />,
        title: msgTransfer
          ? `Fix this message if needed, send it back to ${destLabel}, which forwards it again, then remove it from the transfer dead-letter queue.`
          : `Fix this dead letter if needed, send it back to ${destLabel}, then remove it from the dead-letter queue.`,
        onClick: multi ? () => list.requestResend() : single?.resend,
        disabled: busy,
        // Resubmitting takes the dead letter out: a change.
        locked: changeLock,
        hideAt: 4,
      });
    } else if (resubmitHere && caps.actions.resubmit) {
      msgCmds.push({
        key: 'resubmit',
        label: 'Resubmit…',
        icon: <ArrowRedo20Regular />,
        title: resubmitTip,
        onClick: act('resubmit'),
        disabled: busy,
        locked: changeLock,
        hideAt: 4,
      });
    } else if (resubmitHere) {
      msgCmds.push({ key: 'resubmit', label: 'Resubmit…', icon: <ArrowRedo20Regular />, why: whyNot(info?.broker, 'resubmit', caps), hideAt: 4 });
    }
    if (single && inDeadLetterQueue && !single.fromDeadLetter && destination) {
      // A RabbitMQ dead-letter queue's message: Resubmit sends it back where it came
      // from (the dialog); a changed copy goes from the editor.
      msgCmds.push({
        key: 'edit-resend',
        label: 'Edit and resend…',
        icon: <Edit20Regular />,
        title: `Change a copy of this message, then send it to ${destLabel}. The original stays in ${entityLabel}.`,
        onClick: single.edit,
        locked: sendLock,
        iconOnlyAt: 2,
        hideAt: 3,
      });
    }
    if (single) {
      msgCmds.push(
        {
          key: 'save',
          label: 'Save',
          icon: <Save20Regular />,
          title: 'Save the message to a JSON file',
          onClick: single.save,
          iconOnlyAt: 2,
          hideAt: 3,
        },
        {
          key: 'copy',
          label: 'Copy the body',
          icon: <Copy20Regular />,
          title: 'Copy the body',
          onClick: single.copyBody,
          iconOnly: true,
          hideAt: 3,
        },
      );
    }
    if (multi && ui.toolbar.export) {
      msgCmds.push({
        key: 'export-sel',
        label: 'Export',
        icon: <DocumentArrowDown20Regular />,
        title: 'Save the selected messages to a JSON file',
        menuLabel: 'Export the selection',
        onClick: list.exportChecked,
        iconOnlyAt: 2,
        hideAt: 3,
      });
    }
    if (!msgDlq && caps.actions.deadLetter) {
      const allScheduled = multi ? list.scheduledChecked === list.checkedCount : single?.row.state === 'scheduled';
      msgCmds.push({
        key: 'dead-letter',
        label: 'Dead-letter',
        icon: <ErrorCircle20Regular />,
        title: allScheduled ? 'Scheduled messages can’t be moved to the dead-letter queue' : 'Move to the dead-letter queue',
        menuLabel: 'Move to dead-letter',
        onClick: act('deadLetter'),
        disabled: busy || allScheduled,
        locked: changeLock,
        iconOnlyAt: 2,
        hideAt: 3,
      });
    } else if (!msgDlq) {
      msgCmds.push({
        key: 'dead-letter',
        label: 'Dead-letter',
        icon: <ErrorCircle20Regular />,
        menuLabel: 'Move to dead-letter',
        why: whyNot(info?.broker, 'deadLetterAction', caps),
        iconOnlyAt: 2,
        hideAt: 3,
      });
    }
    if (multi && !msgDlq && caps.actions.cancelScheduled && list.scheduledChecked > 0) {
      msgCmds.push({
        key: 'cancel-scheduled',
        label: 'Cancel scheduled',
        icon: <CalendarCancel20Regular />,
        title: 'Cancel the selected scheduled messages',
        onClick: act('cancelScheduled'),
        disabled: busy,
        locked: changeLock,
        iconOnlyAt: 2,
        hideAt: 3,
      });
    }
    if (caps.actions.delete) {
      msgCmds.push({
        key: 'delete',
        label: 'Delete',
        icon: <Delete20Regular />,
        title: messageId ? `Delete message ${messageId}` : multi ? `Delete ${msgCount} selected ${msgCount === 1 ? 'message' : 'messages'}` : 'Delete this message',
        onClick: act('delete'),
        disabled: busy,
        locked: changeLock,
        danger: true,
        iconOnlyAt: 2,
        hideAt: 4,
      });
    } else {
      msgCmds.push({ key: 'delete', label: 'Delete', icon: <Delete20Regular />, why: whyNot(info?.broker, 'delete', caps), iconOnlyAt: 2, hideAt: 4 });
    }
    if (multi) {
      msgCmds.push({
        key: 'clear',
        label: 'Clear the selection',
        icon: <Dismiss20Regular />,
        title: 'Clear the selection',
        onClick: list.clearChecked,
        iconOnly: true,
      });
    }
  }

  // --- Entity group
  const rangeOn = hasDateRange(dateRange);
  const counts = selection ? listedNode(broker, selection.id)?.counts : undefined;
  const fmt = (n: number | undefined): string | undefined => (n === undefined ? undefined : n.toLocaleString('en-US'));
  const entCmds: Cmd[] = [];
  if (selection && browsable) {
    if (list?.readAgain) {
      entCmds.push({
        key: 'read-again',
        label: 'Read again',
        icon: <ArrowClockwise20Regular />,
        title: 'Take a new snapshot: the messages are taken and handed back again',
        onClick: list.readAgain,
        disabled: list.loading,
        iconOnlyAt: 2,
        hideAt: 3,
      });
    }
    if (list?.readFrom) {
      // A stream: where its reading starts (design D14).
      const readFrom = list.readFrom;
      const offsets = list.offsets;
      entCmds.push({
        key: 'read-from',
        label: 'Read from',
        icon: <History20Regular />,
        title: 'Where the reading starts. Nothing is taken; Live goes on from there.',
        disabled: list.loading,
        iconOnlyAt: 2,
        hideAt: 3,
        menu: [
          { key: 'rf-first', label: 'The first message', hint: 'oldest kept', icon: <ArrowPrevious20Regular />, onClick: () => readFrom({ from: 'first' }) },
          { key: 'rf-last', label: 'The latest messages', hint: 'end of the log', icon: <ArrowNext20Regular />, onClick: () => readFrom({ from: 'last' }) },
          { key: 'rf-time', label: 'A time…', icon: <Clock20Regular />, onClick: () => setReadFromAsk('time') },
          {
            key: 'rf-offset',
            label: 'An offset…',
            hint: offsets ? `${offsets.first.toLocaleString('en-US')} to ${offsets.last.toLocaleString('en-US')}` : undefined,
            icon: <NumberSymbol20Regular />,
            onClick: () => setReadFromAsk('offset'),
          },
        ],
      });
    }
    if ((ui.toolbar.live && caps.liveTail) || list?.live) {
      entCmds.push({
        key: 'live',
        label: list?.live ? `Live · every ${formatInterval(liveIntervalMs)}` : 'Live',
        icon: list?.live ? <span className={styles.liveDot} /> : <Live20Regular />,
        title: list?.live ? 'Stop following new messages' : 'Follow new messages as they arrive',
        onClick: () => list?.setLive(!list.live),
        // New messages only reach the Messages tab: no Live on dead-letters.
        disabled: !list || list.deadLetter || !list.canLive,
        checked: !!list?.live,
        hideAt: 4,
        boxLabel: list?.live ? 'Stop Live' : 'Live: follow new messages',
        words: 'tail live follow watch',
      });
    } else if (ui.toolbar.live) {
      entCmds.push({ key: 'live', label: 'Live', icon: <Live20Regular />, why: whyNot(info?.broker, 'live', caps), hideAt: 4 });
    }
    if (!list?.searching && ((ui.toolbar.loadAll && caps.paging) || list?.loadingAll)) {
      entCmds.push(
        list?.loadingAll
          ? {
              key: 'load-all',
              label: 'Cancel loading',
              icon: <Dismiss20Regular />,
              title: 'Stop loading every message',
              onClick: list.cancelLoadAll,
              iconOnlyAt: 2,
              hideAt: 3,
            }
          : {
              key: 'load-all',
              label: 'Load all',
              icon: <ArrowDownload20Regular />,
              title: 'Load all: read every message instead of page by page',
              onClick: () => list?.loadAll(),
              disabled: !list || !list.canLoadAll,
              iconOnlyAt: 2,
              hideAt: 3,
            },
      );
    } else if (ui.toolbar.loadAll && !list?.searching) {
      entCmds.push({
        key: 'load-all',
        label: 'Load all',
        icon: <ArrowDownload20Regular />,
        why: whyNot(info?.broker, 'paging', caps),
        iconOnlyAt: 2,
        hideAt: 3,
      });
    }
    if (ui.toolbar.export) {
      entCmds.push({
        key: 'export',
        label: 'Export',
        icon: <DocumentArrowDown20Regular />,
        title: 'Export: save the loaded messages to a JSON file',
        menuLabel: 'Export loaded messages',
        onClick: () => list?.exportLoaded(),
        disabled: !list || !list.hasRows,
        iconOnlyAt: 2,
        hideAt: 3,
      });
    }
    if (ui.toolbar.purge && (caps.purge.full || caps.purge.byDate)) {
      const period = rangeOn && caps.purge.byDate ? shortDateRangeLabel(dateRange, undefined, zone) : undefined;
      const purgeItems: NonNullable<Cmd['menu']> = [
        {
          key: 'purge-active',
          label: 'Purge messages…',
          hint: period ?? fmt(counts?.active),
          icon: <Delete20Regular />,
          onClick: () => dialogs.purge(selection, false),
          danger: true,
        },
      ];
      if (caps.deadLetter !== 'none') {
        purgeItems.push({
          key: 'purge-dlq',
          label: 'Purge dead-letters…',
          hint: period ?? fmt(counts?.deadLetter),
          icon: <Delete20Regular />,
          onClick: () => dialogs.purge(selection, true),
          danger: true,
        });
        if (caps.transferDeadLetter) {
          purgeItems.push({
            key: 'purge-tdlq',
            label: 'Purge transfer dead-letters…',
            hint: period ?? fmt(counts?.transferDeadLetter),
            icon: <Delete20Regular />,
            onClick: () => dialogs.purge(selection, true, true),
            danger: true,
          });
        }
      }
      entCmds.push({
        key: 'purge',
        label: 'Purge',
        icon: <DeleteDismiss20Regular />,
        title: busy ? 'A purge or bulk action is running on this connection' : 'Delete messages of this entity',
        disabled: busy,
        locked: allowed.locked('purge'),
        hideAt: 4,
        menu: purgeItems,
      });
    }
  }

  // --- The New message menu, the first buttons, ⋯'s own items and the broker menu: data too, so
  // the search box finds the very commands the bar shows, with the same locks (4A).
  const newCmds: Cmd[] = ui.topBar.newMessage
    ? [
        {
          key: 'compose',
          label: 'Write a message',
          boxLabel: 'New message',
          icon: <Mail20Regular />,
          shortcut: 'Ctrl N',
          words: 'compose send write new',
          onClick: () => onCompose(),
          locked: sendLock,
        },
        ...(destination
          ? [
              {
                key: 'compose-to',
                label: `Send to ${destination.kind} ${destination.name}…`,
                icon: <Send20Regular />,
                words: 'new message compose',
                onClick: () => onCompose(destination),
                locked: sendLock,
              },
            ]
          : []),
        {
          key: 'open-file',
          label: 'Open a message file…',
          icon: <FolderOpen20Regular />,
          shortcut: 'Ctrl O',
          onClick: onOpenFile,
          locked: sendLock,
          dividerBefore: true,
        },
        { key: 'batch-file', label: 'Send a batch from a file…', icon: <DocumentArrowUp20Regular />, onClick: onOpenFile, locked: sendLock },
      ]
    : [];
  const openFileCmd: Cmd | null = ui.topBar.openFile
    ? {
        key: 'open',
        label: 'Open a message file',
        icon: <FolderOpen20Regular />,
        title: 'Open a message file (Ctrl O)',
        shortcut: 'Ctrl O',
        onClick: onOpenFile,
        locked: sendLock,
        iconOnly: true,
      }
    : null;
  const refreshAllCmd: Cmd = {
    key: 'refresh-all',
    label: 'Refresh all',
    icon: <ArrowClockwise20Regular />,
    title: 'Refresh all entities (F5)',
    shortcut: 'F5',
    words: 'reload',
    onClick: () => void broker.refresh(),
    disabled: Object.values(broker.loadingRoots).some(Boolean),
    iconOnly: true,
  };
  const moreCmds: Cmd[] = selection
    ? [
        ...(ui.toolbar.refresh
          ? [{ key: 'refresh-entity', label: 'Refresh this entity', icon: <ArrowClockwise20Regular />, onClick: onRefreshEntity }]
          : []),
        {
          key: 'copy-name',
          label: 'Copy the name',
          icon: <Copy20Regular />,
          onClick: () => void navigator.clipboard.writeText(entityLabel).catch(() => undefined),
        },
        ...(canManage(caps, 'edit', selection.kind)
          ? [{ key: 'edit-entity', label: `Edit ${selection.kind}…`, icon: <Edit20Regular />, onClick: () => dialogs.edit(selection), locked: manageLock }]
          : []),
        ...(canManage(caps, 'delete', selection.kind)
          ? [
              {
                key: 'delete-entity',
                label: `Delete ${selection.kind}…`,
                icon: <Delete20Regular />,
                onClick: () => dialogs.remove(selection),
                locked: manageLock,
                danger: true,
                dividerBefore: true,
              },
            ]
          : []),
      ]
    : [];
  // Top-level entities the broker lets create, from its sidebar sections.
  const createKinds = (info?.sections ?? []).map((s) => s.kind).filter((k) => canManage(caps, 'create', k));
  // The Service Bus editor lets the kind be chosen: one entry for both.
  const pickKind = info?.broker === 'servicebus' && createKinds.length > 1;
  const brokerGroups: CmdGroup[] = [];
  if (local) {
    brokerGroups.push({
      key: 'local',
      header: local.label,
      cmds: [
        { key: 'local-copy', label: 'Copy the connection string', icon: <Copy20Regular />, onClick: local.onCopyConnectionString },
        { key: 'local-restart', label: 'Restart the emulator', icon: <ArrowClockwise20Regular />, onClick: local.onRestart },
        {
          key: 'local-empty',
          label: 'Empty all messages…',
          icon: <DeleteDismiss20Regular />,
          hint: local.messages !== undefined ? local.messages.toLocaleString() : undefined,
          onClick: local.onEmpty,
        },
        ...(local.onRecopy ? [{ key: 'local-recopy', label: `Copy ${local.recopyLabel} again…`, icon: <History20Regular />, onClick: local.onRecopy }] : []),
        { key: 'local-log', label: 'Emulator log', icon: <DocumentText20Regular />, onClick: local.onShowLog },
      ],
    });
  }
  brokerGroups.push({
    key: 'entities',
    cmds: [
      { key: 'overview', label: `${brokerUi.container} overview`, icon: <Board20Regular />, onClick: onOverview },
      ...(pickKind ? [createKinds.join(' or ')] : createKinds).map((kind, i) => ({
        key: `create-${i}`,
        label: `New ${kind}…`,
        icon: <Add20Regular />,
        words: 'create add',
        onClick: () => dialogs.create(pickKind ? createKinds[0] : createKinds[i]),
        locked: manageLock,
      })),
    ],
  });
  const consoleCmds: Cmd[] = [];
  if (info?.about?.console && onOpenConsole) {
    consoleCmds.push({ key: 'web-console', label: info.about.console.label, icon: <Open20Regular />, hint: hostOf(info.about.console.url), onClick: onOpenConsole });
  }
  if (amqpUrl) {
    consoleCmds.push({ key: 'amqp-url', label: 'Copy the AMQP URL', icon: <Copy20Regular />, onClick: () => void navigator.clipboard.writeText(amqpUrl) });
  }
  if (consoleCmds.length > 0) brokerGroups.push({ key: 'console', cmds: consoleCmds });
  if (ui.topBar.namespaceTools && info && !info.capabilities.configExport) {
    brokerGroups.push({
      key: 'config',
      cmds: [
        { key: 'export-config', label: 'Export configuration…', icon: <ArrowExportUp20Regular />, hint: 'Service Bus and RabbitMQ only', disabled: true },
        { key: 'import-config', label: 'Import configuration…', icon: <ArrowImport20Regular />, hint: 'Service Bus and RabbitMQ only', disabled: true },
      ],
    });
  } else if (ui.topBar.namespaceTools && (onExportNamespace || onImportNamespace)) {
    brokerGroups.push({
      key: 'config',
      cmds: [
        ...(onExportNamespace ? [{ key: 'export-config', label: 'Export configuration…', icon: <ArrowExportUp20Regular />, onClick: onExportNamespace }] : []),
        ...(onImportNamespace
          ? [{ key: 'import-config', label: 'Import configuration…', icon: <ArrowImport20Regular />, onClick: onImportNamespace, locked: manageLock }]
          : []),
      ],
    });
  }
  brokerGroups.push({
    key: 'connection',
    cmds: local
      ? [
          { key: 'local-settings', label: 'Local broker settings…', icon: <Settings20Regular />, onClick: local.onSettings },
          { key: 'disconnect-stop', label: 'Disconnect and stop', icon: <Stop20Regular />, onClick: local.onDisconnectAndStop },
          { key: 'disconnect', label: 'Disconnect, keep it running', icon: <PlugDisconnected20Regular />, onClick: onDisconnect },
        ]
      : [
          ...(onEditConnection ? [{ key: 'edit-connection', label: 'Edit the connection…', icon: <Edit20Regular />, onClick: onEditConnection }] : []),
          { key: 'disconnect', label: 'Disconnect', icon: <PlugDisconnected20Regular />, onClick: onDisconnect },
        ],
  });

  // The box reads them when it opens (nothing renders for it): what the bar shows, in its order.
  const forBox = useRef<WhereCommand[]>([]);
  useEffect(() => {
    const entityWhere = selection ? `${entKind} ${entityLabel}` : '';
    const top = [...newCmds, ...(openFileCmd && !newCmds.some((c) => c.key === 'open-file') ? [openFileCmd] : []), refreshAllCmd];
    forBox.current = [
      ...boxCommands(top, 'This tab'),
      ...boxCommands(entCmds, entityWhere),
      ...boxCommands(msgCmds.filter((c) => c.key !== 'clear'), msgLabel),
      ...boxCommands(moreCmds, entityWhere),
      ...brokerGroups.flatMap((g) => boxCommands(g.cmds, g.header ?? menuLabel)),
    ];
  });
  const commandsForBox = useCallback(() => forBox.current, []);
  useRegisterCommands(commandsForBox);

  // --- Fitting on one line: measure, then step up the tiers until it fits.
  const barRef = useRef<HTMLDivElement>(null);
  const [tier, setTier] = useState(0);
  const contentKey = [entityLabel, msgCmds.map((c) => c.key).join(','), entCmds.length, ui.features.shortcutHints].join('|');
  useLayoutEffect(() => {
    setTier(0);
  }, [contentKey]);
  // Measures after every render (labels and commands change with the state);
  // it stops once the bar fits or the last tier is reached.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = barRef.current;
    if (el && el.scrollWidth > el.clientWidth + 1 && tier < MAX_TIER) setTier((t) => Math.min(MAX_TIER, t + 1));
  });
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== width) {
        width = el.clientWidth;
        // Start again from the full bar: the layout effect above steps up.
        setTier(0);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const hidden = (c: Cmd): boolean => c.hideAt !== undefined && tier >= c.hideAt;
  const labelShown = (c: Cmd): boolean => !c.iconOnly && (c.iconOnlyAt === undefined || tier < c.iconOnlyAt);

  const renderCmd = (c: Cmd): ReactElement | null => {
    if (hidden(c)) return null;
    const showLabel = labelShown(c);
    const className = mergeClasses(styles.cmd, c.danger && styles.danger, c.checked && styles.on);
    if (c.locked) {
      return (
        <LockedTooltip key={c.key} reason={c.locked}>
          <ToolbarButton
            className={mergeClasses(styles.cmd, styles.why)}
            icon={
              showLabel ? (
                c.icon
              ) : (
                <span className={styles.markedIcon}>
                  {c.icon}
                  <LockClosed12Regular className={styles.cornerMark} />
                </span>
              )
            }
            appearance="subtle"
            disabledFocusable
            aria-label={showLabel ? undefined : `${c.label}, locked`}
          >
            {showLabel ? (
              <>
                {c.label}
                <LockMark />
              </>
            ) : undefined}
          </ToolbarButton>
        </LockedTooltip>
      );
    }
    if (c.menu) {
      return (
        <Menu key={c.key}>
          <MenuTrigger disableButtonEnhancement>
            <Tooltip content={c.title ?? c.label} relationship="description">
              <ToolbarButton className={className} icon={c.icon} disabled={c.disabled}>
                {showLabel && c.label}
                <ChevronDown16Regular />
              </ToolbarButton>
            </Tooltip>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              {c.menu.map((m) => (
                <MenuItem
                  key={m.key}
                  icon={m.icon}
                  className={m.danger ? styles.dangerItem : undefined}
                  secondaryContent={m.hint}
                  onClick={m.onClick}
                >
                  {m.label}
                </MenuItem>
              ))}
            </MenuList>
          </MenuPopover>
        </Menu>
      );
    }
    if (c.why !== undefined) {
      return (
        <Tooltip
          key={c.key}
          content={{
            children: (
              <span>
                <strong>No {c.label} here.</strong> {c.why}
              </span>
            ),
            className: styles.whyTip,
          }}
          relationship="description"
        >
          <ToolbarButton
            className={mergeClasses(styles.cmd, styles.why)}
            icon={
              showLabel ? (
                c.icon
              ) : (
                <span className={styles.markedIcon}>
                  {c.icon}
                  <Info12Regular className={styles.cornerMark} />
                </span>
              )
            }
            appearance="subtle"
            disabledFocusable
            aria-label={showLabel ? undefined : c.label}
          >
            {showLabel ? (
              <>
                {c.label}
                <Info16Regular className={styles.whyMark} aria-hidden="true" />
              </>
            ) : undefined}
          </ToolbarButton>
        </Tooltip>
      );
    }
    return (
      <Tooltip key={c.key} content={c.title ?? c.label} relationship={showLabel ? 'description' : 'label'}>
        <ToolbarButton
          className={className}
          icon={c.icon}
          disabled={c.disabled}
          onClick={c.onClick}
          appearance="subtle"
          aria-pressed={c.checked === undefined ? undefined : c.checked}
        >
          {showLabel ? (
            <>
              {c.label}
              {c.shortcut && <ShortcutKey keys={c.shortcut} />}
            </>
          ) : undefined}
        </ToolbarButton>
      </Tooltip>
    );
  };

  const overflowItems = (cmds: Cmd[]): ReactElement[] =>
    cmds.filter(hidden).flatMap((c) =>
      c.locked
        ? [
            <LockedMenuItem key={c.key} icon={c.icon} reason={c.locked}>
              {c.menuLabel ?? c.label}
            </LockedMenuItem>,
          ]
        : c.menu
        ? c.menu.map((m) => (
            <MenuItem
              key={m.key}
              icon={m.icon}
              className={m.danger ? styles.dangerItem : undefined}
              disabled={c.disabled}
              onClick={m.onClick}
            >
              {m.label}
            </MenuItem>
          ))
        : [
            <MenuItem
              key={c.key}
              icon={c.icon}
              className={c.danger ? styles.dangerItem : undefined}
              disabled={c.disabled || c.why !== undefined}
              title={c.why}
              onClick={c.onClick}
            >
              {c.menuLabel ?? c.label}
            </MenuItem>,
          ],
    );
  // A menu's own items, from the same data the box reads.
  const menuItem = (c: Cmd): ReactElement =>
    c.locked ? (
      <LockedMenuItem key={c.key} icon={c.icon} reason={c.locked}>
        {c.menuLabel ?? c.label}
      </LockedMenuItem>
    ) : (
      <MenuItem
        key={c.key}
        icon={c.icon}
        className={c.danger ? styles.dangerItem : undefined}
        secondaryContent={c.hint ?? c.shortcut}
        disabled={c.disabled || c.why !== undefined}
        title={c.why}
        onClick={c.onClick}
      >
        {c.menuLabel ?? c.label}
      </MenuItem>
    );
  const menuItems = (cmds: readonly Cmd[]): ReactElement[] =>
    cmds.flatMap((c) => (c.dividerBefore ? [<MenuDivider key={`${c.key}-sep`} />, menuItem(c)] : [menuItem(c)]));

  const hiddenMsg = overflowItems(msgCmds);
  const hiddenEnt = overflowItems(entCmds);
  const showCtx = tier < MAX_TIER;
  const ctxLabels = tier < 1;
  const brokerMenuItems = brokerGroups.flatMap((g, i) => [
    ...(i > 0 ? [<MenuDivider key={`${g.key}-sep`} />] : []),
    ...(g.header ? [<MenuGroupHeader key={`${g.key}-head`}>{g.header}</MenuGroupHeader>] : []),
    ...menuItems(g.cmds),
  ]);

  return (
    <div className={styles.bar} ref={barRef}>
      {crumbs && (
        <TabCrumbs
          menu={brokerMenuItems}
          menuTitle={`${menuLabel} configuration and connection`}
          connectionExtra={info && <BetaBadge broker={info.broker} size="small" tooltip={false} />}
          entity={selection ? { kind: entKind, name: entityLabel, icon: kindIcon(selection.kind) } : null}
          compact={tier >= 2}
        />
      )}
      <Toolbar className={styles.toolbar} aria-label="Commands">
        {ui.topBar.newMessage && sendLock && (
          <LockedTooltip reason={sendLock}>
            <ToolbarButton className={mergeClasses(styles.cmd, styles.why)} icon={<Add20Regular />} disabledFocusable>
              New message
              <LockMark />
            </ToolbarButton>
          </LockedTooltip>
        )}
        {ui.topBar.newMessage && !sendLock && (
          <Menu positioning="below-start">
            <MenuTrigger disableButtonEnhancement>
              {(triggerProps: MenuButtonProps) => (
                <SplitButton
                  appearance="primary"
                  icon={<Add20Regular />}
                  menuButton={triggerProps}
                  primaryActionButton={{
                    onClick: () => onCompose(),
                    title: 'Write and send a message (Ctrl N)',
                  }}
                >
                  New message
                  <ShortcutKey keys="Ctrl N" />
                </SplitButton>
              )}
            </MenuTrigger>
            <MenuPopover>
              <MenuList>{menuItems(newCmds)}</MenuList>
            </MenuPopover>
          </Menu>
        )}
        {openFileCmd && renderCmd(openFileCmd)}
        {renderCmd(refreshAllCmd)}

        {selection && (
          <>
            {showCtx && !crumbs && <ToolbarDivider />}
            {showCtx && !crumbs && (
              <span className={styles.ctx} title={`${entKind} ${entityLabel}`}>
                {kindIcon(selection.kind)}
                {ctxLabels && entKind}
              </span>
            )}
            {entCmds.map(renderCmd)}
          </>
        )}

        {hasMsg && (
          <>
            {showCtx && <ToolbarDivider />}
            {showCtx && (
              <span className={styles.ctx} title={msgLabel}>
                <Mail20Regular />
                <span className={styles.ctxMessage}>{msgLabel}</span>
              </span>
            )}
            {msgCmds.map(renderCmd)}
          </>
        )}

        {selection && (
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Tooltip content="More commands" relationship="label">
                <ToolbarButton icon={<MoreHorizontal20Regular />} />
              </Tooltip>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                {hiddenMsg.length > 0 && (
                  <>
                    <MenuGroupHeader>{messageId ? msgLabel : multi ? `${msgCount} selected messages` : msgLabel}</MenuGroupHeader>
                    {hiddenMsg}
                    <MenuDivider />
                  </>
                )}
                {hiddenEnt.length > 0 && (
                  <>
                    <MenuGroupHeader>{entKind}</MenuGroupHeader>
                    {hiddenEnt}
                    <MenuDivider />
                  </>
                )}
                {menuItems(moreCmds)}
              </MenuList>
            </MenuPopover>
          </Menu>
        )}
      </Toolbar>

      <div className={styles.spacer} />

      {!crumbs && <Menu positioning="below-end">
        <MenuTrigger disableButtonEnhancement>
          <Tooltip content={`${menuLabel} configuration and connection`} relationship="description">
            <ToolbarButton
              className={styles.cmd}
              icon={info ? <BrokerLogo broker={info.broker} size={20} /> : <Organization20Regular />}
              aria-label={menuLabel}
            >
              {tier < 2 && menuLabel}
              {info && <BetaBadge broker={info.broker} size="small" tooltip={false} />}
              <ChevronDown16Regular />
            </ToolbarButton>
          </Tooltip>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {brokerMenuItems}
          </MenuList>
        </MenuPopover>
      </Menu>}
      <ReadFromDialog
        ask={list?.readFrom ? readFromAsk : null}
        entity={selection?.name ?? 'the stream'}
        offsets={list?.offsets}
        onRead={(start) => list?.readFrom?.(start)}
        onClose={() => setReadFromAsk(null)}
      />
    </div>
  );
}
