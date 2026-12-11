import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import {
  Button,
  Combobox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  Input,
  Menu,
  MenuDivider,
  MenuGroup,
  MenuGroupHeader,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Option,
  OptionGroup,
  Radio,
  RadioGroup,
  SplitButton,
  Tab,
  TabList,
  makeStyles,
  mergeClasses,
  tokens,
  type MenuButtonProps,
} from '@fluentui/react-components';
import {
  ArrowExit16Regular,
  ArrowRepeatAll16Regular,
  Braces16Regular,
  CalendarClock16Regular,
  Delete16Regular,
  DocumentAdd16Regular,
  History16Regular,
  Checkmark16Regular,
  CheckmarkCircle16Regular,
  CheckmarkCircle20Filled,
  ChevronRight12Regular,
  Clock16Regular,
  Copy16Regular,
  DocumentText16Regular,
  ErrorCircle16Regular,
  FolderOpen16Regular,
  Info16Regular,
  Key16Regular,
  MailInbox16Regular,
  Open16Regular,
  Prohibited16Regular,
  Save16Regular,
  Send16Regular,
  DocumentArrowUp16Regular,
  ArrowSplit16Regular,
  Location16Regular,
  Megaphone16Regular,
  TextBulletListLtr16Regular,
} from '@fluentui/react-icons';
import type {
  BindingInfo,
  ComposerEntry,
  ComposerLibrary,
  ComposerLibraryApi,
  EntityConfig,
  EntityCounts,
  EntityId,
  EntityKind,
  EntityNode,
  FileDialogResult,
  MessageDto,
  MessageFile,
  SendField,
  SendMessageRequest,
  SendMessagesResult,
  ServiceBusEntityConfig,
} from '../../../shared/types';
import { VARIABLE_NAMES, fillVariables, maskVariables, variableToken, variablesIn, withVariablesKept, type VariableName } from '../../../shared/messageVariables';
import { checkJsonText, formatJsonText } from '../../../shared/jsonText';
import { QUEUE_MESSAGE_MAX_BYTES } from '../../../shared/queueBody';
import { bytesText, durationText, serviceBusFacts, ttlMs, type DestinationFacts, type TtlUnit } from '../../../shared/composer';
import type { RuleMessage } from '../../../shared/ruleMatch';
import type { TelemetryProps } from '../../../shared/telemetry';
import { AppError } from '../../../shared/errors';
import type { DestinationGroup } from '../../hooks/useBroker';
import { useBrokerInfo, useBrokerUi, useCapabilities } from '../../hooks/useBrokerInfo';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { useTabEnvironment } from '../../hooks/useTabEnvironment';
import { useErrorDetails } from '../../hooks/useErrorDetails';
import { useSaveFile } from '../../hooks/useSaveFile';
import { exchangeTypeOf } from '../../brokers/rabbitmq/routing';
import { electronAPI } from '../../electronApi';
import { CodeEditor, type CodeEditorHandle } from '../CodeEditor';
import { BinaryBodyNotice } from '../BinaryBodyNotice';
import { PropertiesEditor, rowsToRecord, type PropRow } from '../PropertiesEditor';
import { EntityIcon } from '../EntityIcon';
import { EnvironmentBadge, ENVIRONMENT_COLOR_LOOK } from '../EnvironmentBadge';
import { EnvironmentBar } from '../NameConfirmation';
import { Highlight } from '../Highlight';
import { Segmented } from '../Segmented';
import {
  AddressRouteLine,
  ExchangeRouteLine,
  WhereItGoes,
  addressRoutingTypes,
  routeTargets,
  routingKeyHint,
  type ComposeRoutingApi,
} from '../ComposeRouting';
import type { TopicRoute } from '../SendTo';
import { draftFromFile, draftFromMessage, draftSignature, draftToFile, emptyDraft, type ComposerDraft, type ComposerHeaders } from './draft';
import { SaveTemplateDialog, ScheduleDialog, SendSeveralDialog, scheduleText } from './ComposerDialogs';
import { WhoReceives, useTopicRoutes, verdictsOf } from './WhoReceives';
import { ShortcutKey } from '../ShortcutKey';

const fly = {
  '0%': { transform: 'none', opacity: 1 },
  '55%': { transform: 'translate(12px, -9px) rotate(-12deg)', opacity: 0 },
  '56%': { transform: 'translate(-10px, 6px)', opacity: 0 },
  '100%': { transform: 'none', opacity: 1 },
};

const useStyles = makeStyles({
  overlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 1000,
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    // The title bar's drag region bleeds through stacked content.
    WebkitAppRegion: 'no-drag',
  },
  head: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '8px calc(var(--wco-inset, 140px) + 16px) 8px 16px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    flexShrink: 0,
    WebkitAppRegion: 'drag',
  },
  noDrag: { WebkitAppRegion: 'no-drag' },
  headIcon: { color: tokens.colorCompoundBrandForeground1, flexShrink: 0 },
  headText: { display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 },
  crumb: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
  title: { margin: 0, fontSize: tokens.fontSizeBase400, lineHeight: tokens.lineHeightBase400, fontWeight: tokens.fontWeightSemibold, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  menuHint: { display: 'block', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  plane: {
    display: 'inline-flex',
    animationName: fly,
    animationDuration: '650ms',
    animationTimingFunction: 'ease-in',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  still: { display: 'inline-flex' },
  sent: {
    backgroundColor: tokens.colorPaletteGreenBackground3,
    ':hover': { backgroundColor: tokens.colorPaletteGreenBackground3 },
    ':hover:active': { backgroundColor: tokens.colorPaletteGreenBackground3 },
  },
  pop: {
    display: 'inline-flex',
    animationName: { from: { transform: 'scale(0.3)' }, to: { transform: 'scale(1)' } },
    animationDuration: '380ms',
    animationTimingFunction: 'cubic-bezier(.3, 1.6, .5, 1)',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  kbd: {
    marginLeft: '6px',
    padding: '0 5px',
    borderRadius: tokens.borderRadiusSmall,
    border: `1px solid color-mix(in srgb, currentColor 35%, transparent)`,
    fontSize: tokens.fontSizeBase100,
    lineHeight: '16px',
    fontWeight: tokens.fontWeightRegular,
    opacity: 0.85,
  },

  // To: the destination, what it asks for, the fields it brings up
  to: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '10px 12px',
    padding: '10px 16px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    flexShrink: 0,
  },
  toLabel: { color: tokens.colorNeutralForeground3, minWidth: '20px' },
  dest: { minWidth: '260px', maxWidth: '360px' },
  facts: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' },
  fact: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '24px',
    padding: '0 9px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'nowrap',
    '& > svg': { color: tokens.colorNeutralForeground3, fontSize: '12px' },
  },
  factKey: { backgroundColor: tokens.colorBrandBackground2, color: tokens.colorBrandForeground2, '& > svg': { color: tokens.colorBrandForeground2 } },
  factBad: { backgroundColor: tokens.colorPaletteRedBackground1, color: tokens.colorPaletteRedForeground1, '& > svg': { color: tokens.colorPaletteRedForeground1 } },
  promo: { display: 'inline-flex', alignItems: 'center', gap: '8px', marginLeft: 'auto' },
  promoInput: { width: '220px', fontFamily: tokens.fontFamilyMonospace },
  req: { color: tokens.colorPaletteRedForeground3 },
  optionRow: { display: 'flex', alignItems: 'center', gap: '8px', width: '100%' },
  optionCount: { marginLeft: 'auto', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },

  main: { flex: '1 1 auto', minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 360px' },
  left: { minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '4px 16px 12px' },
  tabCount: {
    marginLeft: '6px',
    minWidth: '18px',
    padding: '0 5px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: '18px',
    textAlign: 'center',
  },
  bar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', margin: '8px 0' },
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '20px',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground5,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
  },
  small: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  spacer: { flex: 1 },
  start: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px',
    marginBottom: '8px',
    padding: '8px 12px',
    border: `1px dashed ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
  },
  editorHost: { flex: '1 1 auto', minHeight: '200px' },
  status: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px', marginTop: '8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  ok: { display: 'inline-flex', alignItems: 'center', gap: '4px', color: tokens.colorPaletteGreenForeground1 },
  bad: { display: 'inline-flex', alignItems: 'center', gap: '4px', color: tokens.colorPaletteRedForeground1, fontWeight: tokens.fontWeightSemibold },
  meter: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontVariantNumeric: 'tabular-nums' },
  meterTrack: { width: '64px', height: '4px', borderRadius: tokens.borderRadiusCircular, backgroundColor: tokens.colorNeutralBackground6, overflow: 'hidden' },
  meterFill: { display: 'block', height: '100%', borderRadius: tokens.borderRadiusCircular, backgroundColor: tokens.colorCompoundBrandBackground },
  meterOver: { backgroundColor: tokens.colorPaletteRedBackground3 },
  scroll: { flex: '1 1 auto', minHeight: 0, overflow: 'auto', paddingTop: '8px' },
  panelNote: { margin: '0 0 10px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px 16px', maxWidth: '760px' },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  inline: { display: 'flex', gap: '8px' },

  side: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    minHeight: 0,
    overflow: 'auto',
    padding: '14px 16px',
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  sideHead: { margin: 0, fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2 },
  step: { display: 'grid', gridTemplateColumns: '20px minmax(0, 1fr)', columnGap: '10px', alignItems: 'start' },
  num: {
    display: 'inline-grid',
    placeItems: 'center',
    width: '20px',
    height: '20px',
    borderRadius: '50%',
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
  },
  stepText: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0, overflowWrap: 'anywhere' },
  hint: { display: 'block', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  warnHint: { color: tokens.colorPaletteDarkOrangeForeground1 },
  rule: { height: '1px', flexShrink: 0, backgroundColor: tokens.colorNeutralStroke2 },
  alert: {
    display: 'grid',
    gridTemplateColumns: '16px minmax(0, 1fr)',
    columnGap: '8px',
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorPaletteRedBorder1}`,
    backgroundColor: tokens.colorPaletteRedBackground1,
    fontSize: tokens.fontSizeBase200,
    overflowWrap: 'anywhere',
    '& > svg': { color: tokens.colorPaletteRedForeground1, marginTop: '1px' },
  },
  alertTitle: { display: 'block', fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
  typeField: { marginTop: '-4px' },

  receipt: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '12px',
    border: `1px solid ${tokens.colorPaletteGreenBorder1}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorPaletteGreenBackground1,
    animationName: { from: { transform: 'translateY(-10px) scale(0.97)', opacity: 0 }, to: { transform: 'none', opacity: 1 } },
    animationDuration: '420ms',
    animationTimingFunction: 'cubic-bezier(.2, 1.2, .4, 1)',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  receiptHead: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: tokens.fontWeightSemibold, '& > svg': { color: tokens.colorPaletteGreenForeground1, flexShrink: 0 } },
  times: {
    marginLeft: 'auto',
    minWidth: '28px',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorPaletteGreenForeground1,
    color: tokens.colorNeutralBackground1,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightBold,
    lineHeight: '20px',
    textAlign: 'center',
    fontVariantNumeric: 'tabular-nums',
    animationName: { from: { transform: 'scale(1.5)' }, to: { transform: 'scale(1)' } },
    animationDuration: '360ms',
    animationTimingFunction: 'cubic-bezier(.3, 1.8, .5, 1)',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  kv: { display: 'grid', gridTemplateColumns: '96px minmax(0, 1fr)', gap: '3px 10px', margin: 0, fontSize: tokens.fontSizeBase200 },
  kvKey: { color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  kvValue: { margin: 0, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  after: { color: tokens.colorPaletteGreenForeground1, fontWeight: tokens.fontWeightSemibold },
  actions: { display: 'flex', flexWrap: 'wrap', gap: '4px 12px' },
  link: { minWidth: 0, height: 'auto', padding: 0, fontSize: tokens.fontSizeBase200 },
  history: { display: 'flex', flexDirection: 'column', gap: '2px' },
  historyRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    height: '24px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
    fontVariantNumeric: 'tabular-nums',
    '& > svg': { color: tokens.colorPaletteGreenForeground1, flexShrink: 0 },
  },
  historyId: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground3 },
  variable: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorPaletteBerryForeground2,
    backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteBerryForeground2} 16%, transparent)`,
    borderRadius: tokens.borderRadiusSmall,
    padding: '0 3px',
  },
  // Three answers on one line, under the question.
  dialogActions: { gridColumn: '1 / -1', '& > button': { whiteSpace: 'nowrap' } },
  note: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '6px',
    margin: 0,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    '& > svg': { flexShrink: 0, marginTop: '1px' },
  },
});

const CONTENT_TYPES = ['application/json', 'text/plain', 'application/xml', 'application/octet-stream'];
const TTL_UNITS: TtlUnit[] = ['seconds', 'minutes', 'hours', 'days'];

/** "A queue", "An exchange": the destination kinds of the other brokers, as a choice. */
const KIND_CHOICE: Partial<Record<EntityKind, { label: string; icon: JSX.Element }>> = {
  queue: { label: 'A queue', icon: <TextBulletListLtr16Regular /> },
  exchange: { label: 'An exchange', icon: <ArrowSplit16Regular /> },
  address: { label: 'An address', icon: <Location16Regular /> },
  topic: { label: 'A topic', icon: <Megaphone16Regular /> },
};

/** Service Bus fields another broker has no place for, as named in the note that says so. */
const SERVICE_BUS_ONLY: [SendField, string][] = [
  ['sessionId', 'session'],
  ['partitionKey', 'partition key'],
];

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const article = (kind: string): string => (/^[aeiou]/.test(kind) ? `an ${kind}` : `a ${kind}`);
const utf8Length = (text: string): number => new TextEncoder().encode(text).length;
/** "08:07:58 UTC": as the message lists show enqueued times. */
const utcTime = (at: Date): string => `${at.toISOString().slice(11, 19)} UTC`;

/** The first characters of a kept message's body, on one line. */
function entryPreview(entry: ComposerEntry): string {
  const body = entry.message.body;
  // A JSON body is kept parsed: shown as its text.
  const text =
    entry.message.bodyEncoding === 'base64'
      ? '(binary body)'
      : typeof body === 'string'
        ? body
        : body === undefined || body === null
          ? ''
          : JSON.stringify(body);
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 40 ? `${line.slice(0, 39)}…` : line || '(empty body)';
}

function newMessageId(): string {
  return crypto.randomUUID();
}

/** What a send left behind: where it went, its id, and what it changed. */
interface Receipt {
  seq: number;
  node?: EntityNode;
  name: string;
  kind: EntityKind;
  messageId?: string;
  at: Date;
  /** Sent this many times in a row, unchanged. */
  times: number;
  before?: number;
  after?: number;
  session?: string;
  /** Subscriptions whose rules took it (a Service Bus topic). */
  receivedBy?: string[];
  /** The entity it went to. */
  destId?: EntityId;
  /** The send number its variables were filled in with (the last one, for several). */
  variables?: number;
  /** Send several…: how many of how many went out. */
  several?: { sent: number; total: number };
  /** Schedule…: when the broker enqueues it, its sequence number, and whether it was cancelled since. */
  scheduledFor?: Date;
  sequenceNumber?: string;
  cancelled?: boolean;
}

/** Where the message being sent started from, for the usage statistics. */
type StartedFrom = 'empty' | 'draft' | 'recent' | 'template' | 'copy' | 'file';

const VARIABLE_TEXT: Record<VariableName, string> = {
  uuid: 'A new UUID: orderId, paymentId…',
  now: 'The send time, ISO 8601 in UTC',
  n: '1, 2, 3…: the send number in this window',
  randomInt: 'A whole number from 0 to 1,000',
};

export interface ComposerProps {
  draft: ComposerDraft;
  /** Where a message can go, one group per kind of entity (queues, topics…). */
  destinations: DestinationGroup[];
  /** Id of a destination typed by hand (not listed). */
  resolveEntity: (kind: EntityKind, name: string) => Promise<EntityId>;
  send: (req: SendMessageRequest, stats?: TelemetryProps) => Promise<void>;
  /** An entity's counts read again after a send, without a log line. */
  readCounts: (id: EntityId) => Promise<EntityCounts | undefined>;
  /** What a destination asks of a message (Service Bus: sessions, duplicate detection, size, expiry). */
  getEntityConfig: (id: EntityId) => Promise<EntityConfig>;
  /** A topic's subscriptions and their rules, where the broker routes by rules (Service Bus). */
  topicRoutes?: (topic: EntityId) => Promise<TopicRoute[]>;
  /** Reads where a message would go (an exchange's bindings, an address's queues). */
  routing?: ComposeRoutingApi;
  /** Opens the entity a message went to, on its Messages tab, searched for its id (the Composer closes first). */
  onOpenEntity: (node: EntityNode, messageId?: string) => void;
  /** Closed: the draft to keep for the next New message of this tab, or null when discarded. */
  onClose: (draft: ComposerDraft | null) => void;
  /** Recent messages and templates of this connection (Start from). */
  library: ComposerLibraryApi;
  /** The next message of a queue (the one a consumer gets next), to start from a copy; where reads take nothing. */
  peekNext?: (id: EntityId) => Promise<MessageDto | undefined>;
  /** Send several…: one batch. */
  sendMany: (destination: EntityId, messages: Omit<SendMessageRequest, 'destination'>[], stats?: TelemetryProps) => Promise<SendMessagesResult>;
  /** Schedule…, where the broker can (capabilities.schedule): resolves with the sequence number. */
  schedule?: (req: SendMessageRequest, at: string, stats?: TelemetryProps) => Promise<string>;
  /** Cancels a scheduled message by its sequence number: false when it was no longer scheduled. */
  cancelScheduled: (target: EntityId, sequenceNumber: string) => Promise<boolean>;
}

/**
 * Writes one message and sends it (New message, Ctrl N): the destination at the
 * top with what it asks for, the body in the middle, "What happens" on the
 * right. Ctrl Enter sends and the window stays open: a receipt says what left,
 * Send again sends it once more. The body goes as typed, byte for byte.
 */
export function Composer({
  draft: initial,
  destinations,
  resolveEntity,
  send,
  readCounts,
  getEntityConfig,
  topicRoutes,
  routing,
  onOpenEntity,
  onClose,
  library,
  peekNext,
  sendMany,
  schedule,
  cancelScheduled,
}: ComposerProps) {
  const styles = useStyles();
  const caps = useCapabilities();
  const brokerUi = useBrokerUi();
  const brokerKind = useBrokerInfo()?.broker;
  const dark = useResolvedTheme() === 'dark';
  const { environment, connectionLabel, rules } = useTabEnvironment();
  const errorDetails = useErrorDetails();
  const saveFile = useSaveFile();
  const has = (field: SendField): boolean => caps.sendFields.includes(field);
  const serviceBus = brokerKind === 'servicebus';

  const [d, setD] = useState<ComposerDraft>(initial);
  const update = (patch: Partial<ComposerDraft>): void => setD((prev) => ({ ...prev, ...patch }));
  const setHeader = (field: keyof ComposerHeaders, value: string): void =>
    setD((prev) => ({ ...prev, headers: { ...prev.headers, [field]: value } }));
  const [startSig, setStartSig] = useState(() => draftSignature(initial));
  const [startedFrom, setStartedFrom] = useState<StartedFrom>(() => (initial.text.trim() ? 'draft' : 'empty'));
  // Sends from this window: {{$n}} counts them.
  const [sends, setSends] = useState(0);
  const [lib, setLib] = useState<ComposerLibrary | null>(null);
  const [dialog, setDialog] = useState<'several' | 'schedule' | 'template' | null>(null);
  const editor = useRef<CodeEditorHandle | null>(null);
  useEffect(() => {
    let current = true;
    library.composerLibrary().then(
      (l) => current && setLib(l),
      () => {
        // Start from shows no recent message nor template.
      },
    );
    return () => {
      current = false;
    };
  }, [library]);
  const sig = draftSignature(d);

  const [tab, setTab] = useState<'body' | 'properties' | 'headers'>('body');
  // Azure Queue Storage: the body stored in Base64 (Azure Functions) or as text; 'auto' follows the queue's messages.
  const [encoding, setEncoding] = useState<'auto' | 'base64' | 'text'>('auto');
  // A broker whose messages carry no properties (Queue Storage): no Properties tab.
  const showProperties = caps.applicationProperties !== false;
  const [phase, setPhase] = useState<'idle' | 'sending' | 'sent'>('idle');
  // What went wrong last, and what it was doing.
  const [failure, setFailure] = useState<{ title: string; error: Error } | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const fail = (title: string, e: unknown): void => {
    setFailure({ title, error: e instanceof Error ? e : new Error(String(e)) });
    // Nothing left: the receipt of an earlier send would read as this one's.
    if (title.startsWith('Not sent')) setReceipt(null);
  };
  const [history, setHistory] = useState<Receipt[]>([]);
  const [lastSig, setLastSig] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [askDiscard, setAskDiscard] = useState(false);
  // The environment asks to type a destination's name before sending there: once per name and window.
  const [typed, setTyped] = useState('');
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const sentTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(sentTimer.current), []);

  // Where it goes.
  const name = d.name.trim();
  const group = destinations.find((g) => g.kind === d.kind);
  const node = group?.entities.find((e) => e.name === name);
  const kindWord = d.kind;

  // What a Service Bus destination asks for, read once per entity.
  const [factsOf, setFactsOf] = useState<Record<EntityId, DestinationFacts | 'error'>>({});
  const nodeId = node?.id;
  const nodeKind = node?.kind;
  useEffect(() => {
    if (!serviceBus || !nodeId || (nodeKind !== 'queue' && nodeKind !== 'topic') || factsOf[nodeId]) return;
    let current = true;
    getEntityConfig(nodeId).then(
      (config) => current && setFactsOf((prev) => ({ ...prev, [nodeId]: serviceBusFacts(config as ServiceBusEntityConfig) })),
      () => current && setFactsOf((prev) => ({ ...prev, [nodeId]: 'error' })),
    );
    return () => {
      current = false;
    };
  }, [serviceBus, nodeId, nodeKind, factsOf, getEntityConfig]);
  const factsEntry = nodeId ? factsOf[nodeId] : undefined;
  const facts = factsEntry && factsEntry !== 'error' ? factsEntry : undefined;

  // A Service Bus topic: its subscriptions' rules say who receives it.
  const topicId = serviceBus && node?.kind === 'topic' ? node.id : null;
  const routes = useTopicRoutes(topicId, topicRoutes);

  // RabbitMQ: the routing key goes with an exchange only (a queue is reached by its name).
  const rabbit = brokerKind === 'rabbitmq';
  const showSubject = has('subject') && !(rabbit && d.kind === 'queue');
  const exchange = rabbit && d.kind === 'exchange' ? node : undefined;
  const exchangeType = exchangeTypeOf(exchange?.detail);
  const exchangeId = exchange?.id;
  const listBindings = routing?.listBindings;
  const [bindings, setBindings] = useState<{ id: EntityId; list: BindingInfo[] | undefined } | null>(null);
  useEffect(() => {
    if (!exchangeId || !listBindings) return;
    let alive = true;
    listBindings(exchangeId).then(
      (list) => alive && setBindings({ id: exchangeId, list }),
      () => alive && setBindings({ id: exchangeId, list: undefined }),
    );
    return () => {
      alive = false;
    };
  }, [exchangeId, listBindings]);
  // null while read, undefined if they couldn't be.
  const exchangeBindings = !exchangeId || !listBindings ? undefined : bindings?.id === exchangeId ? bindings.list : null;

  // Artemis: an address with both routing types sends with the one picked.
  const address = brokerKind === 'artemis' && d.kind === 'address' ? node : undefined;
  const addressTypes = addressRoutingTypes(address);
  const effectiveRouting = addressTypes.length === 1 ? addressTypes[0] : d.routingType;
  const addressId = address?.id;
  const addressQueues = addressId ? routing?.children[addressId] : undefined;
  const loadChildren = routing?.loadChildren;
  useEffect(() => {
    if (addressId && loadChildren && addressQueues === undefined) void loadChildren(addressId);
  }, [addressId, addressQueues, loadChildren]);

  // Properties as they will be sent (and as rules and bindings read them).
  const props = useMemo(() => rowsToRecord(d.rows), [d.rows]);
  const headerValues = useMemo(() => {
    const out: Record<string, string> = {};
    for (const r of d.rows) if (r.key.trim()) out[r.key.trim()] = r.value;
    return out;
  }, [d.rows]);
  const targets = useMemo(
    () => (exchangeBindings ? (exchangeType ? routeTargets(exchangeType, exchangeBindings, d.headers.subject.trim(), headerValues) : []) : exchangeBindings),
    [exchangeBindings, exchangeType, d.headers.subject, headerValues],
  );
  const missingServiceBusFields = brokerKind && !serviceBus ? SERVICE_BUS_ONLY.filter(([f]) => !has(f)).map(([, n]) => n) : [];
  // Other brokers than Service Bus pick the kind of destination with buttons ("An exchange", "A queue").
  const segmented = !!brokerKind && !serviceBus && destinations.length > 1;
  // RabbitMQ's routing key sits by the exchange it is read by.
  const subjectByDestination = rabbit && d.kind === 'exchange';
  // Service Bus: a topic's rules often read the subject; a session queue needs its session.
  const subjectPromoted = (serviceBus && d.kind === 'topic' && showSubject) || subjectByDestination;
  const sessionPromoted = !!facts?.sessions && has('sessionId');

  const field = (f: keyof ComposerHeaders): string | undefined => {
    const v = d.headers[f].trim();
    return v === '' ? undefined : v;
  };
  const ruleMessage: RuleMessage | null = props.error
    ? null
    : {
        messageId: d.idMode === 'custom' ? d.customId.trim() || undefined : undefined,
        correlationId: field('correlationId'),
        subject: field('subject'),
        to: field('to'),
        replyTo: field('replyTo'),
        sessionId: field('sessionId'),
        contentType: field('contentType'),
        properties: props.record,
        propertyTypes: props.types,
      };
  const verdicts = topicId ? verdictsOf(routes, ruleMessage) : null;
  const nobodyTakesIt = !!verdicts && verdicts.length > 0 && verdicts.every((v) => v.match === 'no');

  // The body.
  const binary = d.binary;
  const isJson = !binary && /json/i.test(d.headers.contentType || 'application/json');
  const usedVariables = useMemo(() => (binary ? [] : variablesIn(d.text)), [binary, d.text]);
  // Variables count as values: the error keeps its line and column.
  const check = useMemo(() => (isJson && d.text.trim() ? checkJsonText(maskVariables(d.text)) : null), [isJson, d.text]);
  const jsonError = check && 'error' in check ? check.error : null;
  const editorError = useMemo(() => (jsonError ? { offset: jsonError.offset, message: jsonError.message } : null), [jsonError]);
  const size = binary ? binary.byteLength : utf8Length(d.text);
  // Azure Queue Storage: 64 KiB as stored, so about three quarters of it once in Base64.
  const queueMax = encoding === 'base64' ? Math.floor((QUEUE_MESSAGE_MAX_BYTES * 3) / 4) : QUEUE_MESSAGE_MAX_BYTES;
  const maxBytes = facts?.maxBytes ?? (brokerKind === 'queuestorage' || brokerKind === 'storage' ? queueMax : undefined);
  const tooBig = maxBytes !== undefined && size > maxBytes;
  const ttl = ttlMs(d.headers.ttl, d.headers.ttlUnit);

  // What keeps the send from going, with the reason the button gives.
  const envRequired = rules.confirm && !!name;
  const envOk = !envRequired || confirmed.includes(name) || typed.trim() === name;
  const sessionMissing = sessionPromoted && !d.headers.sessionId.trim();
  const blocker = !name
    ? `Pick ${article(kindWord)}`
    : facts?.refusesSends
      ? `${name} doesn’t accept messages (${facts.refusesSends})`
      : sessionMissing
        ? `${name} needs a session ID`
        : tooBig
          ? `Too large for ${name}`
          : !envOk
            ? `Type ${name} to confirm`
            : null;
  const sending = phase === 'sending';
  const unchanged = !!receipt && lastSig === sig;
  const dirty = sig !== startSig && sig !== lastSig;

  const close = (): void => {
    if (sending) return;
    if (dirty) setAskDiscard(true);
    else onClose(d);
  };

  /** What a send needs that can be wrong: shown, and nothing sent. */
  const prepared = (asIs: boolean): boolean => {
    if (sending || blocker) return false;
    if (jsonError && !asIs) return false;
    setFailure(null);
    if (props.error) {
      setTab('properties');
      fail('Not sent: check the properties', props.error);
      return false;
    }
    if (has('timeToLive') && ttl.error) {
      setTab('headers');
      fail('Not sent: check Expires after', ttl.error);
      return false;
    }
    return true;
  };

  const resolveDestination = async (): Promise<EntityId | null> => {
    try {
      return node?.id ?? (await resolveEntity(d.kind, name));
    } catch (e) {
      fail(`Not sent: ${name} wasn’t found`, e);
      return null;
    }
  };

  /** The message as sent the `n`-th time from this window: variables filled in, its own ID unless one is set. */
  const messageFor = (n: number, ownId = false): Omit<SendMessageRequest, 'destination'> => {
    const hasProps = Object.keys(props.record).length > 0;
    return {
      // Exactly what the editor shows, as UTF-8 (or the original bytes); variables filled in.
      body:
        binary ??
        (usedVariables.length > 0
          ? fillVariables(d.text, { n, now: new Date(), uuid: newMessageId, randomInt: () => Math.floor(Math.random() * 1001) })
          : d.text),
      applicationProperties: hasProps ? props.record : undefined,
      applicationPropertyTypes: hasProps ? props.types : undefined,
      messageId: !has('messageId') ? undefined : !ownId && d.idMode === 'custom' && d.customId.trim() ? d.customId.trim() : newMessageId(),
      sessionId: (has('sessionId') && field('sessionId')) || undefined,
      subject: (showSubject && field('subject')) || undefined,
      contentType: (has('contentType') && field('contentType')) || undefined,
      correlationId: (has('correlationId') && field('correlationId')) || undefined,
      replyTo: (has('replyTo') && field('replyTo')) || undefined,
      to: (has('to') && field('to')) || undefined,
      partitionKey: (has('partitionKey') && field('partitionKey')) || undefined,
      timeToLive: has('timeToLive') ? ttl.ms : undefined,
      routingType: addressTypes.length === 2 ? d.routingType : undefined,
      encoding: has('encoding') && encoding !== 'auto' ? encoding : undefined,
    };
  };

  /** After a send: the receipt, the history, the library's Recent, the count read again. */
  const sent = (next: Receipt, sentSig: string): void => {
    setReceipt(next);
    setHistory((prev) => [next, ...prev].slice(0, 6));
    setLastSig(sentSig);
    if (envRequired && !confirmed.includes(name)) setConfirmed((prev) => [...prev, name]);
    setTyped('');
    if (!props.error) {
      library
        .composerRecordSent({ kind: d.kind, destination: name, message: draftToFile(d, props) })
        .then(() => library.composerLibrary())
        .then(setLib)
        .catch(() => {
          // Only a convenience: Start from › Recent misses it.
        });
    }
    // The count read again: "2,418 → 2,419 messages".
    // A scheduled message isn't counted as active, but the list behind is read again all the same: Open finds it.
    if (node && node.kind !== 'topic') {
      readCounts(node.id)
        .then((counts) => {
          if (!next.scheduledFor) setReceipt((r) => (r && r.seq === next.seq ? { ...r, after: counts?.active } : r));
        })
        .catch(() => {
          // The receipt stays without the new count.
        });
    }
  };

  const stats = (extra: TelemetryProps = {}): TelemetryProps => ({
    via: 'composer',
    kind: d.kind,
    from: startedFrom,
    variables: usedVariables.length > 0 ? 1 : 0,
    ...extra,
  });

  const submit = async ({ asIs = false, andClose = false }: { asIs?: boolean; andClose?: boolean } = {}): Promise<void> => {
    if (!prepared(asIs)) return;
    const sentSig = sig;
    setPhase('sending');
    const destination = await resolveDestination();
    if (!destination) {
      setPhase('idle');
      return;
    }
    const number = sends + 1;
    const req: SendMessageRequest = { destination, ...messageFor(number) };
    const times = receipt && !receipt.scheduledFor && !receipt.several && lastSig === sentSig ? receipt.times + 1 : 1;
    try {
      await send(req, stats({ again: times > 1 ? 1 : 0 }));
    } catch (e) {
      setPhase('idle');
      fail('Not sent', e);
      return;
    }
    setSends(number);
    sent(
      {
        seq: (receipt?.seq ?? 0) + 1,
        node,
        destId: destination,
        name,
        kind: d.kind,
        messageId: req.messageId,
        at: new Date(),
        times,
        before: node?.counts?.active,
        session: req.sessionId,
        receivedBy: verdicts ? verdicts.filter((v) => v.match === 'yes').map((v) => v.name) : undefined,
        variables: usedVariables.length > 0 ? number : undefined,
      },
      sentSig,
    );
    if (andClose) {
      onClose(d);
      return;
    }
    setPhase('sent');
    clearTimeout(sentTimer.current);
    sentTimer.current = setTimeout(() => setPhase('idle'), 1300);
  };

  /** Send several…: `count` copies, each its own ID and variables, in batches; stops when asked. */
  const sendSeveral = async (count: number, onProgress: (done: number) => void, cancelled: () => boolean): Promise<void> => {
    if (!prepared(false)) return;
    const sentSig = sig;
    setPhase('sending');
    const destination = await resolveDestination();
    if (!destination) {
      setPhase('idle');
      return;
    }
    const BATCH = 50;
    let done = 0;
    let error: string | undefined;
    const first = sends + 1;
    while (done < count && !cancelled()) {
      const batch = Array.from({ length: Math.min(BATCH, count - done) }, (_, i) => messageFor(first + done + i, true));
      let result: SendMessagesResult;
      try {
        result = await sendMany(destination, batch, stats());
      } catch (e) {
        error = (e as Error)?.message ?? String(e);
        break;
      }
      done += result.sent;
      onProgress(done);
      if (result.error) {
        error = result.error;
        break;
      }
    }
    setSends(first - 1 + done);
    setPhase('idle');
    if (error) fail(done > 0 ? `Sent ${done.toLocaleString('en-US')} of ${count.toLocaleString('en-US')}, then stopped` : 'Not sent', new Error(error));
    if (done === 0) return;
    sent(
      {
        seq: (receipt?.seq ?? 0) + 1,
        node,
        destId: destination,
        name,
        kind: d.kind,
        at: new Date(),
        times: done,
        several: { sent: done, total: count },
        before: node?.counts?.active,
        session: field('sessionId'),
        receivedBy: verdicts ? verdicts.filter((v) => v.match === 'yes').map((v) => v.name) : undefined,
        variables: usedVariables.length > 0 ? first - 1 + done : undefined,
      },
      sentSig,
    );
  };

  /** What Schedule… says becomes of the message, in the broker's words. */
  const scheduleNote = (when: string): string =>
    serviceBus
      ? `Service Bus keeps it, then enqueues it ${when}. Until then the list shows it as Scheduled, and its receipt can cancel it.`
      : `${brokerUi.product} keeps it, then enqueues it ${when}. Until then the list doesn’t show it, and ${
          caps.actions.cancelScheduled ? 'its receipt can cancel it.' : 'only the broker’s console can take it back.'
        }`;

  /** Schedule…: enqueued by the broker at `at`; the receipt keeps its sequence number (a key elsewhere) to cancel it. */
  const scheduleAt = async (at: Date): Promise<boolean> => {
    if (!schedule || !prepared(false)) return false;
    const sentSig = sig;
    const destination = await resolveDestination();
    if (!destination) return false;
    const number = sends + 1;
    const req: SendMessageRequest = { destination, ...messageFor(number) };
    let sequenceNumber: string;
    try {
      sequenceNumber = await schedule(req, at.toISOString(), stats());
    } catch (e) {
      fail('Not scheduled', e);
      return false;
    }
    setSends(number);
    sent(
      {
        seq: (receipt?.seq ?? 0) + 1,
        node,
        destId: destination,
        name,
        kind: d.kind,
        // A JMS broker's key is the id it gave the message, when it had none.
        messageId: req.messageId ?? (!serviceBus && sequenceNumber.startsWith('id:') ? sequenceNumber.slice(3) : undefined),
        at: new Date(),
        times: 1,
        scheduledFor: at,
        sequenceNumber,
        session: req.sessionId,
        variables: usedVariables.length > 0 ? number : undefined,
      },
      sentSig,
    );
    return true;
  };

  const cancelSchedule = async (r: Receipt): Promise<void> => {
    if (!r.destId || !r.sequenceNumber) return;
    try {
      const ok = await cancelScheduled(r.destId, r.sequenceNumber);
      if (ok) setReceipt((cur) => (cur && cur.seq === r.seq ? { ...cur, cancelled: true } : cur));
      else fail('Not cancelled', new Error('The message was no longer scheduled: it may have been enqueued already.'));
    } catch (e) {
      fail('Not cancelled', e);
    }
  };

  const openFile = async (): Promise<void> => {
    let result: FileDialogResult;
    try {
      result = await electronAPI.showOpenDialog();
    } catch {
      return;
    }
    if (result.canceled || !result.content) return;
    try {
      const parsed = JSON.parse(result.content) as MessageFile | MessageFile[];
      if (Array.isArray(parsed)) throw new Error('This file holds several messages: open it with Send a batch from a file.');
      start(draftFromFile(parsed, d.kind, d.name), 'file');
    } catch (e) {
      fail('Couldn’t open the file', e instanceof SyntaxError ? new Error('It isn’t a message file (invalid JSON).') : e);
    }
  };

  const saveToFile = async (): Promise<void> => {
    setFailure(null);
    if (props.error) {
      setTab('properties');
      fail('Not saved: check the properties', props.error);
      return;
    }
    const file = draftToFile(d, props);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const parts = [d.headers.subject.trim() || name || 'message', stamp].filter(Boolean);
    const result = await saveFile(`${parts.join('_')}.json`, JSON.stringify(file, null, 2), 'the message');
    if (result.error) fail('Couldn’t save the file', result.error);
  };

  /** Replaces the message with another start (a template, a recent one, a copy, a file). */
  const start = (next: ComposerDraft, from: StartedFrom): void => {
    setD(next);
    setStartedFrom(from);
    setTab('body');
    setFailure(null);
  };

  const startEmpty = (): void => {
    update({ text: '{\n  \n}', binary: null });
    setStartedFrom('empty');
    setTab('body');
  };

  const startFromEntry = (entry: ComposerEntry, from: StartedFrom): void => {
    try {
      // Its destination, when this connection lists that kind.
      const listed = destinations.some((g) => g.kind === entry.kind);
      start(draftFromFile(entry.message, listed ? entry.kind : d.kind, entry.destination), from);
    } catch (e) {
      fail('Couldn’t open it', e);
    }
  };

  const startFromNext = async (): Promise<void> => {
    if (!node || !peekNext) return;
    try {
      const m = await peekNext(node.id);
      if (!m) {
        fail(`${name} has no message`, new Error('Nothing waits there to copy.'));
        return;
      }
      start(draftFromMessage(m, d.kind, d.name), 'copy');
    } catch (e) {
      fail(`Couldn’t read ${name}`, e);
    }
  };

  const saveTemplate = async (templateName: string): Promise<string | null> => {
    if (props.error) return props.error;
    try {
      setLib(await library.composerSaveTemplate({ name: templateName, kind: d.kind, destination: name, message: draftToFile(d, props) }));
      return null;
    } catch (e) {
      return (e as Error)?.message ?? String(e);
    }
  };

  const deleteTemplate = (id: string): void => {
    library
      .composerDeleteTemplate(id)
      .then(setLib)
      .catch((e: unknown) => fail('Couldn’t delete the template', e));
  };

  // Ctrl Enter sends wherever the focus is (the editor's own Ctrl Enter comes
  // after); Ctrl Shift Enter sends and closes; Ctrl S saves, Ctrl O opens a file.
  const keys = useRef({ submit, close, saveToFile, openFile, blocked: askDiscard || dialog !== null });
  keys.current = { submit, close, saveToFile, openFile, blocked: askDiscard || dialog !== null };
  useEffect(() => {
    const onKeyCapture = (e: KeyboardEvent): void => {
      if (keys.current.blocked) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'enter') {
        e.preventDefault();
        e.stopPropagation();
        void keys.current.submit({ andClose: e.shiftKey });
      } else if (key === 's' && !e.shiftKey) {
        e.preventDefault();
        void keys.current.saveToFile();
      } else if (key === 'o' && !e.shiftKey) {
        e.preventDefault();
        void keys.current.openFile();
      }
    };
    // Escape closes, wherever the focus is; a menu's, a list's, the editor's
    // search and the discard question's come first.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || keys.current.blocked) return;
      if (e.target instanceof Element && e.target.closest('[role=menu], [role=listbox], [role=alertdialog], [aria-expanded="true"]')) return;
      e.preventDefault();
      keys.current.close();
    };
    window.addEventListener('keydown', onKeyCapture, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKeyCapture, true);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // The destination list, grouped by kind (Service Bus: queues, topics); the other brokers pick the kind first.
  const shownGroups = (segmented ? destinations.filter((g) => g.kind === d.kind) : destinations).map((g) => ({
    ...g,
    entities: query.trim() ? g.entities.filter((e) => e.name.toLowerCase().includes(query.trim().toLowerCase())) : g.entities,
  }));
  const chooseKind = (kind: EntityKind): void => {
    update({ kind, name: '' });
    setQuery('');
  };

  const sendLabel = sending ? 'Sending…' : phase === 'sent' ? 'Sent' : nobodyTakesIt ? 'Send anyway' : unchanged ? 'Send again' : 'Send';
  const sendTitle = blocker ?? (jsonError ? 'Fix the JSON, or use Send as is' : `Send to ${name} (Ctrl Enter)`);
  const look = environment ? ENVIRONMENT_COLOR_LOOK[environment.color] : undefined;
  const headerCount =
    (['correlationId', 'replyTo', 'to', 'partitionKey', 'ttl'] as const).filter((k) => d.headers[k].trim()).length +
    (!subjectPromoted && d.headers.subject.trim() ? 1 : 0) +
    (!sessionPromoted && d.headers.sessionId.trim() ? 1 : 0) +
    (d.idMode === 'custom' ? 1 : 0);
  const propCount = d.rows.filter((r) => r.key.trim()).length;
  const customId = d.idMode === 'custom' ? d.customId.trim() : '';
  const dedup = facts?.duplicateWindowMs;

  const destName = name || `${article(kindWord)}`;
  const factChips: { key: string; text: string; icon: ReactNode; tone?: 'key' | 'bad' }[] = [];
  if (facts?.refusesSends) factChips.push({ key: 'off', text: facts.refusesSends === 'Disabled' ? 'Disabled' : 'Sending disabled', icon: <Prohibited16Regular />, tone: 'bad' });
  if (facts?.sessions) factChips.push({ key: 'sessions', text: 'Sessions required', icon: <Key16Regular />, tone: 'key' });
  if (dedup !== undefined) factChips.push({ key: 'dedup', text: `Duplicate detection · ${durationText(dedup)}`, icon: <Copy16Regular />, tone: 'key' });
  if (routes?.list) factChips.push({ key: 'subs', text: `${routes.list.length} subscription${routes.list.length === 1 ? '' : 's'}`, icon: <MailInbox16Regular />, tone: 'key' });
  if (facts) factChips.push({ key: 'size', text: `Max ${bytesText(facts.maxBytes)}`, icon: <DocumentArrowUp16Regular /> });
  if (facts) factChips.push({ key: 'ttl', text: facts.defaultTtlMs !== undefined ? `Expires after ${durationText(facts.defaultTtlMs)}` : 'Never expires', icon: <Clock16Regular /> });
  if (name && !node && group && group.entities.length > 0) factChips.push({ key: 'typed', text: `Not listed: sent to the ${kindWord} named ${name}`, icon: <Info16Regular /> });

  const step1Title = node?.kind === 'topic' ? `Sent to ${name}` : facts?.sessions ? `Sent to ${name}, in session ${d.headers.sessionId.trim() || '…'}` : `Sent to ${destName}`;
  const step1Hint =
    d.kind === 'topic'
      ? serviceBus
        ? 'A topic: each subscription whose rule takes it gets a copy.'
        : 'A topic: each subscriber gets a copy.'
      : facts?.sessions
        ? 'A session keeps its messages in order, read by one consumer at a time.'
        : d.kind === 'queue'
          ? node?.counts?.active !== undefined
            ? `A queue: one consumer takes it. ${node.counts.active.toLocaleString('en-US')} ${node.counts.active === 1 ? 'message waits' : 'messages wait'} there.`
            : 'A queue: one consumer takes it.'
          : d.kind === 'exchange'
            ? 'An exchange hands it to the queues its bindings pick.'
            : '';
  const idTitle = customId ? `Message ID ${customId}` : 'A new message ID for each send';
  const idHint =
    dedup !== undefined
      ? customId
        ? `${name} drops a second send with this ID for ${durationText(dedup)}.`
        : `${name} drops a repeated ID for ${durationText(dedup)}: Send again still gets through.`
      : serviceBus
        ? 'Service Bus sees each send as a new message.'
        : 'Ridestack gives each send its own ID.';
  // Azure Queue Storage (the broker with an encoding) keeps a message 7 days unless told otherwise.
  const azureQueue = has('encoding');
  const ttlTitle =
    ttl.ms !== undefined
      ? `Expires after ${durationText(ttl.ms)}`
      : facts
        ? facts.defaultTtlMs !== undefined
          ? `Expires after ${durationText(facts.defaultTtlMs)}`
          : 'Never expires'
        : azureQueue
          ? 'Expires after 7 days'
          : 'Expires as the destination says';
  const ttlHint =
    ttl.ms !== undefined
      ? 'Then the broker removes it, or dead-letters it where the destination asks for that.'
      : azureQueue
        ? 'Azure’s default. Change it in Headers.'
        : name
          ? `The default of ${name}. Change it in Headers.`
          : 'The destination’s default. Change it in Headers.';

  const subjectField = (
    <Input
      className={styles.promoInput}
      input={{ className: styles.mono }}
      value={d.headers.subject}
      id="composer-subject"
      placeholder="order.created"
      onChange={(_, v) => setHeader('subject', v.value)}
      aria-label={brokerUi.subjectLabel}
      spellCheck={false}
    />
  );

  const primary = (
    <Menu positioning="below-end">
      <MenuTrigger disableButtonEnhancement>
        {(triggerProps: MenuButtonProps) => (
          <SplitButton
            className={styles.noDrag}
            appearance="primary"
            icon={
              phase === 'sent' ? (
                <span className={styles.pop}>
                  <Checkmark16Regular />
                </span>
              ) : (
                <span className={sending ? styles.plane : styles.still}>
                  <Send16Regular />
                </span>
              )
            }
            menuButton={{ ...triggerProps, 'aria-label': 'Other ways to send' }}
            primaryActionButton={{
              disabled: !!blocker || !!jsonError || sending,
              onClick: () => void submit(),
              title: sendTitle,
              className: phase === 'sent' ? styles.sent : undefined,
            }}
          >
            {sendLabel}
            <ShortcutKey keys="Ctrl ↵" className={styles.kbd} bare />
          </SplitButton>
        )}
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem icon={<Send16Regular />} secondaryContent="Ctrl ↵" disabled={!!blocker || !!jsonError || sending} onClick={() => void submit()}>
            Send, keep it open
            <span className={styles.menuHint}>To change a value and send again</span>
          </MenuItem>
          <MenuItem icon={<ArrowExit16Regular />} secondaryContent="Ctrl Shift ↵" disabled={!!blocker || !!jsonError || sending} onClick={() => void submit({ andClose: true })}>
            Send and close
          </MenuItem>
          <MenuItem icon={<ArrowRepeatAll16Regular />} disabled={!!blocker || !!jsonError || sending} onClick={() => setDialog('several')}>
            Send several…
            <span className={styles.menuHint}>Each copy with its own ID and variables</span>
          </MenuItem>
          {schedule && (
            <MenuItem icon={<CalendarClock16Regular />} disabled={!!blocker || !!jsonError || sending} onClick={() => setDialog('schedule')}>
              Schedule…
              <span className={styles.menuHint}>{brokerUi.product} enqueues it at the time you pick</span>
            </MenuItem>
          )}
          <MenuDivider />
          <MenuItem icon={<DocumentAdd16Regular />} disabled={sending} onClick={() => setDialog('template')}>
            Save as a template…
          </MenuItem>
          <MenuItem icon={<Save16Regular />} secondaryContent="Ctrl S" onClick={() => void saveToFile()}>
            Save to a file…
          </MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label={name ? `New message to ${name}` : 'New message'}>
      <div className={styles.head} style={look && rules.confirm ? { boxShadow: `inset 0 -2px 0 ${look.border}` } : undefined}>
        <Send16Regular className={styles.headIcon} />
        <div className={styles.headText}>
          <div className={styles.crumb}>
            {connectionLabel && <span>{connectionLabel}</span>}
            {environment && <EnvironmentBadge environment={environment} />}
            <ChevronRight12Regular />
            <span>New message</span>
          </div>
          <h1 className={styles.title}>{name ? `New message to ${name}` : 'New message'}</h1>
        </div>
        <Menu positioning="below-end">
          <MenuTrigger disableButtonEnhancement>
            <Button className={styles.noDrag} appearance="subtle" icon={<DocumentText16Regular />} disabled={sending}>
              Start from
            </Button>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuGroup>
                <MenuGroupHeader>Recent</MenuGroupHeader>
                {lib && lib.recent.length > 0 ? (
                  lib.recent.slice(0, 5).map((r) => (
                    <MenuItem key={r.at} icon={<History16Regular />} secondaryContent={new Date(r.at).toISOString().slice(11, 16)} onClick={() => startFromEntry(r, 'recent')}>
                      {r.destination}
                      <span className={styles.menuHint}>{entryPreview(r)}</span>
                    </MenuItem>
                  ))
                ) : (
                  <MenuItem disabled icon={<History16Regular />}>
                    Nothing sent from this connection yet
                  </MenuItem>
                )}
                {peekNext && node && node.kind !== 'topic' && caps.browse === 'peek' && (
                  <MenuItem icon={<Copy16Regular />} onClick={() => void startFromNext()}>
                    A copy of the next message of {name}
                    <span className={styles.menuHint}>The one a consumer gets next, as it is</span>
                  </MenuItem>
                )}
              </MenuGroup>
              <MenuDivider />
              <MenuGroup>
                <MenuGroupHeader>Templates of this connection</MenuGroupHeader>
                {lib && lib.templates.length > 0 ? (
                  lib.templates.map((t) => (
                    <MenuItem key={t.id} icon={<DocumentText16Regular />} onClick={() => startFromEntry(t, 'template')}>
                      {t.name}
                      <span className={styles.menuHint}>{t.destination ? `${t.destination} · ` : ''}{entryPreview(t)}</span>
                    </MenuItem>
                  ))
                ) : (
                  <MenuItem disabled icon={<DocumentText16Regular />}>
                    None yet: Save as a template…, in the send menu
                  </MenuItem>
                )}
                {lib && lib.templates.length > 0 && (
                  <Menu>
                    <MenuTrigger disableButtonEnhancement>
                      <MenuItem icon={<Delete16Regular />}>Delete a template</MenuItem>
                    </MenuTrigger>
                    <MenuPopover>
                      <MenuList>
                        {lib.templates.map((t) => (
                          <MenuItem key={t.id} onClick={() => t.id && deleteTemplate(t.id)}>
                            {t.name}
                          </MenuItem>
                        ))}
                      </MenuList>
                    </MenuPopover>
                  </Menu>
                )}
                <MenuItem icon={<DocumentText16Regular />} onClick={startEmpty}>
                  Empty JSON
                </MenuItem>
              </MenuGroup>
              <MenuDivider />
              <MenuItem icon={<FolderOpen16Regular />} secondaryContent="Ctrl O" onClick={() => void openFile()}>
                Open a message file…
              </MenuItem>
            </MenuList>
          </MenuPopover>
        </Menu>
        <Button className={styles.noDrag} appearance="secondary" disabled={sending} onClick={close}>
          {dirty ? 'Cancel' : 'Close'}
        </Button>
        {primary}
      </div>

      <div className={styles.to}>
        <span className={styles.toLabel}>To</span>
        {segmented && (
          <Segmented
            label="Kind of destination"
            value={d.kind}
            options={destinations.map((g) => ({
              value: g.kind,
              label: KIND_CHOICE[g.kind]?.label ?? capitalize(g.kind),
              icon: KIND_CHOICE[g.kind]?.icon,
            }))}
            onChange={(k) => !sending && chooseKind(k)}
          />
        )}
        <Combobox
          className={styles.dest}
          freeform
          aria-label="Destination"
          input={{ spellCheck: false }}
          value={d.name}
          selectedOptions={node ? [`${node.kind}:${node.name}`] : []}
          placeholder={segmented || destinations.length <= 1 ? `Pick ${article(kindWord)}…` : 'Pick a queue or a topic…'}
          onOpenChange={(_, data) => data.open && setQuery('')}
          onOptionSelect={(_, data) => {
            const value = data.optionValue ?? '';
            const at = value.indexOf(':');
            if (at < 0) return;
            update({ kind: value.slice(0, at) as EntityKind, name: value.slice(at + 1) });
            setQuery('');
          }}
          onChange={(e) => {
            update({ name: e.target.value });
            setQuery(e.target.value);
          }}
          disabled={sending}
        >
          {shownGroups.every((g) => g.entities.length === 0) ? (
            <Option key="__none" value="" text="" disabled>
              {query.trim() ? 'No match: sent to the name typed' : 'Nothing listed yet: type a name'}
            </Option>
          ) : (
            shownGroups
              .filter((g) => g.entities.length > 0)
              .map((g) => (
                <OptionGroup key={g.kind} label={shownGroups.length > 1 ? g.label : undefined}>
                  {g.entities.slice(0, 300).map((e) => (
                    <Option key={`${g.kind}:${e.name}`} value={`${g.kind}:${e.name}`} text={e.name}>
                      <span className={styles.optionRow}>
                        <EntityIcon kind={g.kind} />
                        <Highlight text={e.name} needle={query.trim().toLowerCase()} />
                        {e.counts?.active !== undefined && <span className={styles.optionCount}>{e.counts.active.toLocaleString('en-US')}</span>}
                      </span>
                    </Option>
                  ))}
                </OptionGroup>
              ))
          )}
        </Combobox>
        {name && !node && !segmented && destinations.length > 1 && (
          <Dropdown
            aria-label="Kind of destination"
            value={capitalize(d.kind)}
            selectedOptions={[d.kind]}
            onOptionSelect={(_, data) => update({ kind: data.optionValue as EntityKind })}
            style={{ minWidth: '110px' }}
          >
            {destinations.map((g) => (
              <Option key={g.kind} value={g.kind}>
                {capitalize(g.kind)}
              </Option>
            ))}
          </Dropdown>
        )}
        {factChips.length > 0 && (
          <div className={styles.facts}>
            {factChips.map((f) => (
              <span key={f.key} className={mergeClasses(styles.fact, f.tone === 'key' && styles.factKey, f.tone === 'bad' && styles.factBad)}>
                {f.icon}
                {f.text}
              </span>
            ))}
          </div>
        )}
        {sessionPromoted && (
          <span className={styles.promo}>
            <label htmlFor="composer-session">
              Session ID <span className={styles.req}>*</span>
            </label>
            <Input
              id="composer-session"
              className={styles.promoInput}
              input={{ className: styles.mono }}
              value={d.headers.sessionId}
              placeholder="customer-4211"
              aria-required
              onChange={(_, v) => setHeader('sessionId', v.value)}
              spellCheck={false}
            />
          </span>
        )}
        {subjectPromoted && (
          <span className={styles.promo}>
            <label htmlFor="composer-subject">{brokerUi.subjectLabel}</label>
            {subjectField}
          </span>
        )}
        {address && addressTypes.length === 2 && (
          <span className={styles.promo}>
            <Segmented
              label="Routing type"
              value={d.routingType}
              options={[
                { value: 'anycast', label: 'Anycast' },
                { value: 'multicast', label: 'Multicast' },
              ]}
              onChange={(t) => !sending && update({ routingType: t })}
            />
          </span>
        )}
      </div>

      <div className={styles.main}>
        <div className={styles.left}>
          <TabList size="small" selectedValue={tab} onTabSelect={(_, data) => setTab(data.value as typeof tab)}>
            <Tab value="body">Body</Tab>
            {showProperties && (
              <Tab value="properties">
                {brokerUi.propertiesLabel}
                <span className={styles.tabCount}>{propCount}</span>
              </Tab>
            )}
            <Tab value="headers">
              Headers
              <span className={styles.tabCount}>{headerCount}</span>
            </Tab>
          </TabList>

          {tab === 'body' &&
            (binary ? (
              <div style={{ marginTop: '12px' }}>
                <BinaryBodyNotice byteLength={binary.byteLength} disabled={sending} onReplaceWithText={() => update({ binary: null })} />
              </div>
            ) : (
              <>
                <div className={styles.bar}>
                  <span className={styles.badge}>{isJson ? 'JSON' : 'Text'}</span>
                  <span className={styles.small}>{bytesText(size)}</span>
                  <span className={styles.spacer} />
                  <Menu positioning="below-end">
                    <MenuTrigger disableButtonEnhancement>
                      <Button size="small" appearance="subtle" icon={<Braces16Regular />} disabled={sending}>
                        Insert a variable
                      </Button>
                    </MenuTrigger>
                    <MenuPopover>
                      <MenuList>
                        <MenuGroup>
                          <MenuGroupHeader>Filled in at each send</MenuGroupHeader>
                          {VARIABLE_NAMES.map((v) => (
                            <MenuItem
                              key={v}
                              onClick={() => {
                                // Text goes in quotes in JSON; a number can stand alone.
                                const quoted = isJson && (v === 'uuid' || v === 'now');
                                editor.current?.insert(quoted ? `"${variableToken(v)}"` : variableToken(v));
                              }}
                            >
                              <span className={styles.variable}>{variableToken(v)}</span>
                              <span className={styles.menuHint}>{VARIABLE_TEXT[v]}</span>
                            </MenuItem>
                          ))}
                        </MenuGroup>
                      </MenuList>
                    </MenuPopover>
                  </Menu>
                  {isJson && (
                    <Button
                      size="small"
                      disabled={!!jsonError || !d.text.trim() || sending}
                      title="Two-space indents; strings and numbers stay as written"
                      onClick={() => {
                        const formatted = withVariablesKept(d.text, (t) => formatJsonText(t));
                        if (formatted !== null) update({ text: formatted });
                      }}
                    >
                      Format
                    </Button>
                  )}
                </div>
                {!d.text.replace(/[\s{}]/g, '') && (
                  <div className={styles.start}>
                    <span>Start from</span>
                    <Button size="small" shape="circular" icon={<DocumentText16Regular />} onClick={startEmpty}>
                      Empty JSON
                    </Button>
                    {lib?.recent[0] && (
                      <Button size="small" shape="circular" icon={<History16Regular />} onClick={() => lib.recent[0] && startFromEntry(lib.recent[0], 'recent')}>
                        The last one sent
                      </Button>
                    )}
                    {lib?.templates.slice(0, 3).map((t) => (
                      <Button key={t.id} size="small" shape="circular" icon={<DocumentText16Regular />} onClick={() => startFromEntry(t, 'template')}>
                        {t.name}
                      </Button>
                    ))}
                    {peekNext && node && node.kind !== 'topic' && caps.browse === 'peek' && (
                      <Button size="small" shape="circular" icon={<Copy16Regular />} onClick={() => void startFromNext()}>
                        A copy of the next message of {name}
                      </Button>
                    )}
                    <Button size="small" shape="circular" icon={<FolderOpen16Regular />} onClick={() => void openFile()}>
                      A message file…
                    </Button>
                    <span>or type, or paste</span>
                  </div>
                )}
                <div className={styles.editorHost}>
                  <CodeEditor
                    value={d.text}
                    onChange={(text) => update({ text })}
                    json={isJson}
                    error={editorError}
                    dark={dark}
                    ariaLabel="Message body"
                    disabled={sending}
                    variables
                    handleRef={editor}
                  />
                </div>
                <div className={styles.status} role="status">
                  {isJson && d.text.trim() !== '' &&
                    (jsonError ? (
                      <>
                        <span className={styles.bad}>
                          <ErrorCircle16Regular />
                          Line {jsonError.line}, column {jsonError.column}: {jsonError.message}
                        </span>
                        <Button size="small" appearance="transparent" disabled={!!blocker || sending} onClick={() => void submit({ asIs: true })}>
                          Send as is
                        </Button>
                      </>
                    ) : (
                      <span className={styles.ok}>
                        <CheckmarkCircle16Regular />
                        Valid JSON
                      </span>
                    ))}
                  {usedVariables.length > 0 && (
                    <span>
                      {usedVariables.map((v) => (
                        <span key={v} className={styles.variable} style={{ marginRight: '4px' }}>
                          ${v}
                        </span>
                      ))}
                      filled in at each send
                    </span>
                  )}
                  {maxBytes !== undefined && (
                    <span className={mergeClasses(styles.meter, tooBig && styles.bad)} title={`The largest message ${name} takes`}>
                      <span className={styles.meterTrack}>
                        <span className={mergeClasses(styles.meterFill, tooBig && styles.meterOver)} style={{ width: `${Math.max(1, Math.min(100, Math.round((size / maxBytes) * 100)))}%` }} />
                      </span>
                      {bytesText(size)} of {bytesText(maxBytes)}
                    </span>
                  )}
                  <span className={styles.spacer} />
                  <span>Ctrl ↵ sends · Esc asks before closing</span>
                </div>
              </>
            ))}

          {tab === 'properties' && showProperties && (
            <div className={styles.scroll}>
              <p className={styles.panelNote}>
                {brokerUi.propertiesHint ?? (caps.typedProperties ? 'Sent with their type, so a .NET consumer reads an int as an int. Topic rules read them too.' : 'Sent as they are typed.')}
              </p>
              <PropertiesEditor rows={d.rows} onChange={(rows: PropRow[]) => update({ rows })} disabled={sending} />
            </div>
          )}

          {tab === 'headers' && (
            <div className={styles.scroll}>
              <p className={styles.panelNote}>The sender’s fields. Leave them empty: the broker sets the rest (sequence number, enqueued time).</p>
              <div className={styles.grid}>
                {showSubject && !subjectPromoted && (
                  <Field label={brokerUi.subjectLabel}>
                    <Input value={d.headers.subject} input={{ className: styles.mono }} onChange={(_, v) => setHeader('subject', v.value)} spellCheck={false} />
                  </Field>
                )}
                {has('contentType') && (
                  <Field label="Content type">
                    <Dropdown
                      value={d.headers.contentType}
                      selectedOptions={d.headers.contentType ? [d.headers.contentType] : []}
                      onOptionSelect={(_, data) => setHeader('contentType', data.optionValue as string)}
                    >
                      {CONTENT_TYPES.map((ct) => (
                        <Option key={ct} value={ct}>
                          {ct}
                        </Option>
                      ))}
                    </Dropdown>
                  </Field>
                )}
                {has('messageId') && (
                  <Field label="Message ID">
                    <RadioGroup layout="horizontal" value={d.idMode} onChange={(_, data) => update({ idMode: data.value as 'new' | 'custom' })}>
                      <Radio value="new" label="New for each send" />
                      <Radio value="custom" label="This one" />
                    </RadioGroup>
                    {d.idMode === 'custom' && (
                      <Input
                        value={d.customId}
                        input={{ className: styles.mono }}
                        placeholder="order-4211-retry"
                        aria-label="Message ID"
                        onChange={(_, v) => update({ customId: v.value })}
                        spellCheck={false}
                      />
                    )}
                  </Field>
                )}
                {has('encoding') && (
                  <Field
                    label="Stored as"
                    hint={
                      encoding === 'auto'
                        ? 'Like the messages of the queue: Base64 where Azure Functions reads it, as Ridestack finds them.'
                        : encoding === 'base64'
                          ? 'Base64, as Azure Functions reads and writes it.'
                          : 'The text as it is, as the current Azure SDK sends it.'
                    }
                  >
                    <Dropdown
                      aria-label="Stored as"
                      value={encoding === 'auto' ? 'Like its messages' : encoding === 'base64' ? 'Base64' : 'Text'}
                      selectedOptions={[encoding]}
                      onOptionSelect={(_, data) => setEncoding(data.optionValue as 'auto' | 'base64' | 'text')}
                      style={{ minWidth: '200px' }}
                    >
                      <Option value="auto">Like its messages</Option>
                      <Option value="base64">Base64</Option>
                      <Option value="text">Text</Option>
                    </Dropdown>
                  </Field>
                )}
                {has('timeToLive') && (
                  <Field
                    label="Expires after"
                    hint={facts ? `Empty: the default of ${name}, ${facts.defaultTtlMs !== undefined ? durationText(facts.defaultTtlMs) : 'never'}.` : 'Empty: the destination’s default.'}
                    validationState={ttl.error ? 'error' : 'none'}
                    validationMessage={ttl.error}
                  >
                    <div className={styles.inline}>
                      <Input type="number" min={1} value={d.headers.ttl} onChange={(_, v) => setHeader('ttl', v.value)} style={{ width: '120px' }} aria-label="Expires after" />
                      <Dropdown
                        aria-label="Unit"
                        value={d.headers.ttlUnit}
                        selectedOptions={[d.headers.ttlUnit]}
                        onOptionSelect={(_, data) => setHeader('ttlUnit', data.optionValue as TtlUnit)}
                        style={{ minWidth: '120px' }}
                      >
                        {TTL_UNITS.map((u) => (
                          <Option key={u} value={u}>
                            {u}
                          </Option>
                        ))}
                      </Dropdown>
                    </div>
                  </Field>
                )}
                {has('correlationId') && (
                  <Field label="Correlation ID">
                    <Input value={d.headers.correlationId} input={{ className: styles.mono }} onChange={(_, v) => setHeader('correlationId', v.value)} spellCheck={false} />
                  </Field>
                )}
                {has('replyTo') && (
                  <Field label="Reply to">
                    <Input value={d.headers.replyTo} input={{ className: styles.mono }} onChange={(_, v) => setHeader('replyTo', v.value)} spellCheck={false} />
                  </Field>
                )}
                {has('to') && (
                  <Field label="To">
                    <Input value={d.headers.to} input={{ className: styles.mono }} onChange={(_, v) => setHeader('to', v.value)} spellCheck={false} />
                  </Field>
                )}
                {has('partitionKey') && (
                  <Field label="Partition key" hint="Partitioned entities only.">
                    <Input value={d.headers.partitionKey} input={{ className: styles.mono }} onChange={(_, v) => setHeader('partitionKey', v.value)} spellCheck={false} />
                  </Field>
                )}
                {has('sessionId') && !sessionPromoted && (
                  <Field label="Session ID" hint={facts ? `${name} doesn’t use sessions: kept with the message, not required.` : 'Required by a destination that uses sessions.'}>
                    <Input value={d.headers.sessionId} input={{ className: styles.mono }} onChange={(_, v) => setHeader('sessionId', v.value)} spellCheck={false} />
                  </Field>
                )}
              </div>
              {missingServiceBusFields.length > 0 && (
                <p className={styles.note} style={{ marginTop: '12px' }}>
                  <Info16Regular />
                  No {missingServiceBusFields.join(' or ')} here: {missingServiceBusFields.length === 1 ? 'that is a Service Bus field' : 'those are Service Bus fields'}, {brokerUi.product} has none.
                </p>
              )}
            </div>
          )}
        </div>

        <aside className={styles.side} aria-label="What happens">
          {envRequired && !confirmed.includes(name) && (
            <>
              {environment && <EnvironmentBar environment={environment} connectionLabel={connectionLabel} />}
              <Field
                className={styles.typeField}
                label={{
                  children: (
                    <>
                      Type <strong className={styles.mono}>{name}</strong> to send there
                    </>
                  ),
                }}
                hint="Asked once per destination while this window is open."
              >
                <Input className={styles.mono} value={typed} autoComplete="off" spellCheck={false} onChange={(_, v) => setTyped(v.value)} />
              </Field>
            </>
          )}

          {failure && (
            <div className={styles.alert} role="alert">
              <ErrorCircle16Regular />
              <span>
                <span className={styles.alertTitle}>{failure.title}</span>
                {failure.error.message}{' '}
                {failure.error instanceof AppError && errorDetails && (
                  <Button
                    appearance="transparent"
                    size="small"
                    className={styles.link}
                    onClick={() => failure.error instanceof AppError && errorDetails.show(failure.error, { title: failure.title, connection: connectionLabel, environment: environment?.name })}
                  >
                    Details
                  </Button>
                )}
              </span>
            </div>
          )}

          {receipt && (
            <section key={receipt.seq} className={styles.receipt} role="status" aria-label="Sent">
              <div className={styles.receiptHead}>
                <CheckmarkCircle20Filled />
                <span>
                  {receipt.scheduledFor
                    ? receipt.cancelled
                      ? `Schedule cancelled on ${receipt.name}`
                      : `Scheduled on ${receipt.name}`
                    : receipt.several && receipt.several.sent < receipt.several.total
                      ? `${receipt.several.sent.toLocaleString('en-US')} of ${receipt.several.total.toLocaleString('en-US')} sent to ${receipt.name}`
                      : `Sent to ${receipt.name}`}
                </span>
                {receipt.times > 1 && (
                  <span key={receipt.times} className={styles.times}>
                    ×{receipt.times}
                  </span>
                )}
              </div>
              <dl className={styles.kv}>
                {receipt.messageId && (
                  <>
                    <dt className={styles.kvKey}>Message ID</dt>
                    <dd className={mergeClasses(styles.kvValue, styles.mono)} title={receipt.messageId}>
                      {receipt.messageId}
                    </dd>
                  </>
                )}
                {receipt.scheduledFor ? (
                  <>
                    <dt className={styles.kvKey}>Enqueued</dt>
                    <dd className={styles.kvValue}>{scheduleText(receipt.scheduledFor)}</dd>
                    {/* Only Service Bus numbers a scheduled message; the others keep its id. */}
                    {serviceBus && (
                      <>
                        <dt className={styles.kvKey}>Sequence</dt>
                        <dd className={styles.kvValue}>#{receipt.sequenceNumber}</dd>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <dt className={styles.kvKey}>Sent at</dt>
                    <dd className={styles.kvValue}>{utcTime(receipt.at)}</dd>
                  </>
                )}
                {receipt.variables !== undefined && (
                  <>
                    <dt className={styles.kvKey}>Variables</dt>
                    <dd className={styles.kvValue}>
                      filled in{receipt.several ? `, up to $n = ${receipt.variables}` : ` with $n = ${receipt.variables}`}
                    </dd>
                  </>
                )}
                {receipt.session && (
                  <>
                    <dt className={styles.kvKey}>Session</dt>
                    <dd className={mergeClasses(styles.kvValue, styles.mono)}>{receipt.session}</dd>
                  </>
                )}
                {receipt.receivedBy && (
                  <>
                    <dt className={styles.kvKey}>Taken by</dt>
                    <dd className={styles.kvValue} title={receipt.receivedBy.join(', ')}>
                      {receipt.receivedBy.length ? receipt.receivedBy.join(', ') : 'no subscription'}
                    </dd>
                  </>
                )}
                {receipt.after !== undefined && (
                  <>
                    <dt className={styles.kvKey}>{receipt.name}</dt>
                    <dd className={styles.kvValue}>
                      {receipt.before !== undefined && receipt.before !== receipt.after ? `${receipt.before.toLocaleString('en-US')} → ` : ''}
                      <span className={styles.after}>{receipt.after.toLocaleString('en-US')}</span> message{receipt.after === 1 ? '' : 's'}
                    </dd>
                  </>
                )}
              </dl>
              <div className={styles.actions}>
                {receipt.node && (
                  <Button
                    appearance="transparent"
                    size="small"
                    className={styles.link}
                    icon={<Open16Regular />}
                    onClick={() => {
                      if (!receipt.node) return;
                      // Kept for the next New message of the tab.
                      onClose(d);
                      onOpenEntity(receipt.node, receipt.node.kind === 'topic' ? undefined : receipt.messageId);
                    }}
                  >
                    Open {receipt.name}
                  </Button>
                )}
                {receipt.scheduledFor && !receipt.cancelled && caps.actions.cancelScheduled && (
                  <Button appearance="transparent" size="small" className={styles.link} onClick={() => void cancelSchedule(receipt)}>
                    Cancel it
                  </Button>
                )}
                {!receipt.scheduledFor && (
                  <Button appearance="transparent" size="small" className={styles.link} disabled={!!blocker || !!jsonError || sending} onClick={() => void submit()}>
                    Send again
                  </Button>
                )}
                <Button
                  appearance="transparent"
                  size="small"
                  className={styles.link}
                  onClick={() => {
                    const fresh = emptyDraft(d.kind, d.name);
                    setD(fresh);
                    setStartedFrom('empty');
                    setStartSig(draftSignature(fresh));
                    setReceipt(null);
                    setLastSig(null);
                    setTab('body');
                  }}
                >
                  New message
                </Button>
              </div>
            </section>
          )}

          <p className={styles.sideHead}>What happens</p>
          <div className={styles.step}>
            <span className={styles.num}>1</span>
            <span className={styles.stepText}>
              <span>{step1Title}</span>
              {step1Hint && <span className={styles.hint}>{step1Hint}</span>}
            </span>
          </div>
          {has('messageId') && (
            <div className={styles.step}>
              <span className={styles.num}>2</span>
              <span className={styles.stepText}>
                <span>{idTitle}</span>
                <span className={mergeClasses(styles.hint, dedup !== undefined && !!customId && styles.warnHint)}>{idHint}</span>
              </span>
            </div>
          )}
          {has('encoding') && (
            <div className={styles.step}>
              <span className={styles.num}>{has('messageId') ? 3 : 2}</span>
              <span className={styles.stepText}>
                <span>{encoding === 'auto' ? 'Stored like the queue’s messages' : encoding === 'base64' ? 'Stored in Base64' : 'Stored as text'}</span>
                <span className={styles.hint}>
                  {encoding === 'auto'
                    ? `Base64 or text, as Ridestack finds the messages of ${name || 'the queue'}.`
                    : encoding === 'text'
                      ? 'An Azure Function expecting Base64 would reject it.'
                      : 'An Azure Function reads Base64 as the text you wrote.'}{' '}
                  Change it in Headers.
                </span>
              </span>
            </div>
          )}
          {has('timeToLive') && (
            <div className={styles.step}>
              <span className={styles.num}>{(has('messageId') ? 3 : 2) + (has('encoding') ? 1 : 0)}</span>
              <span className={styles.stepText}>
                <span>{ttlTitle}</span>
                <span className={styles.hint}>{ttlHint}</span>
              </span>
            </div>
          )}

          {facts?.refusesSends && (
            <div className={styles.alert} role="note">
              <Prohibited16Regular />
              <span>
                <span className={styles.alertTitle}>{name} doesn’t accept messages</span>
                Its status is {facts.refusesSends}. Change it in the entity’s settings to send here.
              </span>
            </div>
          )}
          {sessionMissing && (
            <div className={styles.alert} role="note">
              <ErrorCircle16Regular />
              <span>
                <span className={styles.alertTitle}>{name} needs a session ID</span>
                Service Bus refuses a message without one here. Type it next to the destination.
              </span>
            </div>
          )}
          {tooBig && maxBytes !== undefined && (
            <div className={styles.alert} role="note">
              <ErrorCircle16Regular />
              <span>
                <span className={styles.alertTitle}>
                  {bytesText(size)}: {name} takes {bytesText(maxBytes)} at most
                </span>
                Service Bus would refuse it. Larger messages need a Premium namespace.
              </span>
            </div>
          )}

          {topicId && (
            <>
              <div className={styles.rule} />
              <WhoReceives routes={routes} message={ruleMessage} />
            </>
          )}
          {exchange && (
            <>
              <div className={styles.rule} />
              <ExchangeRouteLine exchange={exchange.name} type={exchangeType} routingKey={d.headers.subject.trim()} targets={targets} />
              {exchangeType && targets && targets.length > 0 && <WhereItGoes targets={targets} />}
              {subjectByDestination && routingKeyHint(exchangeType) && <p className={styles.note}>{routingKeyHint(exchangeType)}</p>}
              <p className={styles.note}>
                <Info16Regular />
                To reach one queue directly, pick A queue: Ridestack publishes through the default exchange, with the queue name as routing key.
              </p>
            </>
          )}
          {rabbit && d.kind === 'queue' && (
            <p className={styles.note}>
              <Info16Regular />
              Published through the default exchange, with the queue name as routing key: only this queue gets it.
            </p>
          )}
          {address && addressTypes.length > 0 && (
            <>
              <div className={styles.rule} />
              <AddressRouteLine address={address.name} queues={addressQueues} routingType={effectiveRouting} both={addressTypes.length === 2} />
            </>
          )}

          {history.length > 1 && (
            <>
              <div className={styles.rule} />
              <p className={styles.sideHead}>Sent from this window</p>
              <div className={styles.history}>
                {history.map((h) => (
                  <div key={h.seq} className={styles.historyRow}>
                    <Checkmark16Regular />
                    <span>{utcTime(h.at)}</span>
                    <span>{h.name}</span>
                    <span className={styles.historyId} title={h.messageId}>
                      {h.several ? `×${h.several.sent.toLocaleString('en-US')}` : h.scheduledFor ? (serviceBus ? `scheduled #${h.sequenceNumber ?? ''}` : 'scheduled') : h.messageId}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </aside>
      </div>

      {dialog === 'several' && (
        <SendSeveralDialog open name={name} variables={usedVariables} onClose={() => setDialog(null)} run={sendSeveral} />
      )}
      {dialog === 'schedule' && <ScheduleDialog open name={name} onClose={() => setDialog(null)} schedule={scheduleAt} note={scheduleNote} />}
      {dialog === 'template' && (
        <SaveTemplateDialog
          open
          initialName={d.headers.subject.trim() || (name ? `Message to ${name}` : '')}
          existing={lib?.templates.map((t) => t.name ?? '') ?? []}
          onClose={() => setDialog(null)}
          save={saveTemplate}
        />
      )}

      <Dialog open={askDiscard} onOpenChange={(_, data) => !data.open && setAskDiscard(false)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Discard this message?</DialogTitle>
            <DialogContent>
              {lastSig ? 'Your changes since the last send aren’t sent.' : 'It hasn’t been sent.'} Keep it for later: New message on this tab opens it again.
            </DialogContent>
            <DialogActions className={styles.dialogActions}>
              <Button appearance="secondary" onClick={() => setAskDiscard(false)}>
                Keep editing
              </Button>
              <Button appearance="secondary" onClick={() => onClose(d)}>
                Keep for later
              </Button>
              <Button appearance="primary" onClick={() => onClose(null)}>
                Discard
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
