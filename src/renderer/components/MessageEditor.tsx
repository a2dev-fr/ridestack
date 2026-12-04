import { useEffect, useMemo, useRef, useState } from 'react';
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
  Menu,
  MenuItemRadio,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Radio,
  RadioGroup,
  Spinner,
  SplitButton,
  Switch,
  Tab,
  TabList,
  makeStyles,
  mergeClasses,
  tokens,
  type MenuButtonProps,
} from '@fluentui/react-components';
import {
  ArrowRedo16Regular,
  CheckmarkCircle16Regular,
  ChevronRight12Regular,
  ErrorCircle16Regular,
  Warning20Regular,
} from '@fluentui/react-icons';
import type {
  EntityId,
  EntityKind,
  MessageActionResult,
  MessageDto,
  SendField,
  SendMessageRequest,
} from '../../shared/types';
import { receivedBodyToEditor } from '../../shared/messageBody';
import { checkJsonText, formatJsonText, parseJsonText } from '../../shared/jsonText';
import { formatMessageTime } from '../../shared/dateRange';
import { useMessageTimeZone } from '../hooks/useSettings';
import { DEAD_LETTER_PROPERTIES } from '../../shared/messageEdits';
import type { RuleMessage } from '../../shared/ruleMatch';
import { useBrokerUi, useCapabilities } from '../hooks/useBrokerInfo';
import { useResolvedTheme } from '../hooks/useResolvedTheme';
import type { DestinationGroup } from '../hooks/useBroker';
import { useNameConfirmation } from './NameConfirmation';
import { SendToField, SubscriptionsReached, useSendTo, type TopicRoute } from './SendTo';
import { BinaryBodyNotice } from './BinaryBodyNotice';
import { CodeEditor } from './CodeEditor';
import { PropertiesEditor, newPropRow, recordToRows, rowsToRecord, type PropRow } from './PropertiesEditor';
import { countChanges, diffLines, fillAddedLines } from '../lineDiff';
import { fillVariables, maskVariables, variablesIn, withVariablesKept } from '../../shared/messageVariables';
import { formatDuration } from '../resend';
import { appTokens } from '../theme/appTokens';
import { track } from '../telemetry';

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
  headText: { display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 },
  crumb: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    minWidth: 0,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
  title: { margin: 0, fontSize: tokens.fontSizeBase400, lineHeight: tokens.lineHeightBase400, fontWeight: tokens.fontWeightSemibold, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  reason: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    margin: '12px 16px 0',
    padding: '8px 12px',
    border: `1px solid ${appTokens.attnBorder}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: appTokens.attnBackground,
    '& > svg': { flexShrink: 0, color: appTokens.attnForeground, marginTop: '1px' },
  },
  reasonText: { minWidth: 0 },
  reasonDesc: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2, wordBreak: 'break-word' },
  muted: { color: tokens.colorNeutralForeground3 },
  main: {
    flex: '1 1 auto',
    minHeight: 0,
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 340px',
    marginTop: '12px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  left: { minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '4px 16px 12px' },
  bar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', margin: '4px 0 8px' },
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
  editorHost: { flex: '1 1 auto', minHeight: '200px' },
  status: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px', marginTop: '8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  ok: { display: 'inline-flex', alignItems: 'center', gap: '4px', color: tokens.colorPaletteGreenForeground1 },
  bad: { display: 'inline-flex', alignItems: 'center', gap: '4px', color: tokens.colorPaletteRedForeground1, fontWeight: tokens.fontWeightSemibold },
  diff: {
    flex: '1 1 auto',
    minHeight: 0,
    overflow: 'auto',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '12px',
    lineHeight: '18px',
  },
  diffRow: { display: 'grid', gridTemplateColumns: '44px 44px 18px max-content', whiteSpace: 'pre' },
  diffNo: { paddingRight: '8px', textAlign: 'right', color: tokens.colorNeutralForeground4, userSelect: 'none' },
  diffAdd: { backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteGreenBorder2} 18%, transparent)` },
  diffDel: { backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteRedBorder2} 16%, transparent)` },
  diffSign: { textAlign: 'center', color: tokens.colorNeutralForeground3, userSelect: 'none' },
  panelNote: { margin: '4px 0 10px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  leftOut: { marginTop: '10px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  struck: { fontFamily: tokens.fontFamilyMonospace, textDecorationLine: 'line-through' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px 16px', maxWidth: '760px', paddingTop: '4px' },
  scroll: { flex: '1 1 auto', minHeight: 0, overflow: 'auto' },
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
  stepText: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  hint: { display: 'block', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  rule: { height: '1px', backgroundColor: tokens.colorNeutralStroke2 },
  kv: { display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '4px 12px', margin: 0, fontSize: tokens.fontSizeBase200 },
  kvKey: { color: tokens.colorNeutralForeground3 },
  kvValue: { margin: 0, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: tokens.fontFamilyMonospace },
  error: { margin: 0, color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
});

/** "412 bytes", "1.2 KB", "3.4 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

/** Headers the editor shows; the encoding (Queue Storage) follows the original message. */
type HeaderField = Exclude<SendField, 'messageId' | 'encoding'>;
type Headers = Record<HeaderField, string>;

const HEADER_FIELDS: { field: HeaderField; label: string; hint?: string }[] = [
  { field: 'subject', label: 'Subject' },
  { field: 'contentType', label: 'Content type' },
  { field: 'correlationId', label: 'Correlation ID' },
  { field: 'sessionId', label: 'Session ID', hint: 'Required by a session-enabled destination.' },
  { field: 'to', label: 'To' },
  { field: 'replyTo', label: 'Reply to' },
  { field: 'partitionKey', label: 'Partition key' },
  { field: 'timeToLive', label: 'Time to live (seconds)', hint: 'Empty: the destination’s default.' },
];

export interface MessageEditorProps {
  source: MessageDto;
  /** Read from a dead-letter queue (or the transfer dead-letter queue): Resubmit. */
  deadLetter: boolean;
  transfer: boolean;
  /** Where the copy goes unless another is picked: the entity, or the one it belongs to (a subscription's topic, `fromChild`). */
  destination: { id: EntityId; kind: EntityKind; name: string; fromChild?: string };
  /** The entity read, as the crumb names it ("orders", "events/audit"). */
  entityName: string;
  /** The entity read: its own subscription is marked among those a topic's copy reaches. */
  sourceId: EntityId;
  /** This connection's entities that take sends, for "Another destination". */
  destinations: DestinationGroup[];
  resolveEntity: (kind: EntityKind, name: string) => Promise<EntityId>;
  /** A topic's subscriptions and their rules, where the broker routes by rules (Service Bus). */
  topicRoutes?: (topic: EntityId) => Promise<TopicRoute[]>;
  send: (req: SendMessageRequest) => Promise<void>;
  /** Takes the original out once its copy is sent: the dead letter (Resubmit), or the active message (Move). */
  removeOriginal: () => Promise<MessageActionResult>;
  onCancel: () => void;
  /**
   * The copy went to this entity of the connection, or to another connection (null). `sent`
   * says how (its receipt); none when closed after a failure the editor already showed.
   */
  onSent: (destination: EntityId | null, sent?: { removed: boolean; elsewhere?: string }) => void;
}

/**
 * Edits one message and sends it: Resend… (a copy of an active message, or
 * the message moved) or Resubmit… (a dead letter sent back, then taken out of
 * its queue unless asked otherwise). The body is edited as text,
 * exactly: what isn't changed is sent byte for byte; Format and Revert are the
 * only things that rewrite it, when asked. The copy goes where the message is,
 * to another destination of the connection, or to another connection (Pro).
 */
export function MessageEditor({
  source,
  deadLetter,
  transfer,
  destination,
  entityName,
  sourceId,
  destinations,
  resolveEntity,
  topicRoutes,
  send,
  removeOriginal,
  onCancel,
  onSent,
}: MessageEditorProps) {
  const styles = useStyles();
  const zone = useMessageTimeZone();
  const caps = useCapabilities();
  const brokerUi = useBrokerUi();
  const dark = useResolvedTheme() === 'dark';
  const has = (f: SendField): boolean => caps.sendFields.includes(f);
  // Where the copy goes: where the message is, another destination, another connection (Pro).
  const sendTo = useSendTo(destination, destinations);

  // The body as received: its exact text, or bytes that aren't text.
  const [initial] = useState(() => receivedBodyToEditor(source.body));
  const [text, setText] = useState(initial.text);
  const [binary, setBinary] = useState<Uint8Array | null>(initial.binary);
  // JSON when it reads as JSON, or says it is.
  const [isJson] = useState(
    () => !initial.binary && (parseJsonText(initial.text) !== null || /json/i.test(source.contentType ?? '')),
  );
  const [tab, setTab] = useState<'body' | 'properties' | 'headers'>('body');
  const [view, setView] = useState<'edit' | 'diff'>('edit');

  // Properties, without the markers the broker set when it dead-lettered the message.
  const leftOut = deadLetter ? DEAD_LETTER_PROPERTIES.filter((p) => source.properties && p in source.properties) : [];
  const [initialRows] = useState(() => {
    const rows = recordToRows(source.properties, source.propertyTypes).filter((r) => !leftOut.includes(r.key));
    return rows.length > 0 ? rows : [newPropRow()];
  });
  const [rows, setRows] = useState<PropRow[]>(initialRows);
  const initialHeaders: Headers = {
    subject: source.subject ?? '',
    contentType: source.contentType ?? '',
    correlationId: source.correlationId ?? '',
    sessionId: source.sessionId ?? '',
    to: source.to ?? '',
    replyTo: source.replyTo ?? '',
    partitionKey: source.partitionKey ?? '',
    timeToLive: source.timeToLiveMs !== undefined ? String(source.timeToLiveMs / 1000) : '',
  };
  const [startHeaders] = useState(initialHeaders);
  const [headers, setHeaders] = useState<Headers>(initialHeaders);

  // A copy keeps the id by default only when it goes back as the dead letter it was.
  const [ids, setIds] = useState<'keep' | 'new'>(deadLetter ? 'keep' : 'new');
  const [removeAfter, setRemoveAfter] = useState(deadLetter);
  // An active message can be moved: taken out once its copy is sent (never the default).
  // A scheduled one can't be received, so it can't be moved.
  const canMove = !deadLetter && !!caps.actions.move && source.state !== 'scheduled';
  const [moveAfter, setMoveAfter] = useState(false);
  const removing = deadLetter ? removeAfter : canMove && moveAfter;
  // A resubmitted dead letter goes back where it came from; a copy goes where it is picked.
  const chooseDest = !(deadLetter && removeAfter);
  const to = chooseDest ? sendTo.choice : 'home';
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The copy went out but the original couldn't be taken out: nothing left to send.
  const [sentOnly, setSentOnly] = useState(false);
  // Where the copy went, for Close once it is sent.
  const sentToRef = useRef<EntityId | null>(null);
  const [askDiscard, setAskDiscard] = useState(false);
  const typing = useNameConfirmation(entityName, true);
  const confirmNeeded = removing;

  // Variables are filled at send: a bare {{$n}} is a number then, not a JSON error now.
  const check = useMemo(() => (isJson && !binary ? checkJsonText(maskVariables(text)) : null), [isJson, binary, text]);
  const jsonError = check && 'error' in check ? check.error : null;
  const editorError = useMemo(() => (jsonError ? { offset: jsonError.offset, message: jsonError.message } : null), [jsonError]);
  const diff = useMemo(() => (binary ? [] : diffLines(initial.text, text)), [binary, initial.text, text]);
  const changedCount = diff ? countChanges(diff) : null;
  const bodyChanged = binary !== initial.binary || text !== initial.text;
  const dirty =
    bodyChanged ||
    JSON.stringify(rows.map(({ key, type, value }) => [key, type, value])) !==
      JSON.stringify(initialRows.map(({ key, type, value }) => [key, type, value])) ||
    JSON.stringify(headers) !== JSON.stringify(startHeaders);
  const size = binary ? binary.byteLength : utf8Length(text);
  // Variables typed in the changed lines ({{$uuid}}…): filled at send; the message's own text stays as it came.
  const typedVariables = useMemo(
    () => (binary || !diff ? [] : variablesIn(diff.filter((l) => l.kind === 'add').map((l) => l.text).join('\n'))),
    [binary, diff],
  );
  // The message came with variables of its own: on a changed line they can't be told from typed ones.
  const ownVariables = useMemo(
    () => !binary && variablesIn(initial.text).some((v) => typedVariables.includes(v)),
    [binary, initial.text, typedVariables],
  );
  // A broker whose messages carry no properties (Queue Storage): no tab for them.
  const showProperties = caps.applicationProperties !== false;

  const verb = deadLetter ? (removeAfter ? 'Resubmit' : 'Send a copy') : removing ? 'Move' : 'Send';
  const dlWord = transfer ? 'transfer dead-letter' : 'dead-letter';
  // What is taken out once the copy is sent, and where from.
  const originalWord = deadLetter ? 'dead letter' : 'original';
  const originalPlace = deadLetter ? `the ${dlWord} queue` : entityName;

  const cancel = (): void => {
    if (sending) return;
    if (dirty && !sentOnly) setAskDiscard(true);
    else onCancel();
  };

  // Escape closes, wherever the focus is; the editor's own Escape (closing its
  // search), a menu's and the discard question's come first.
  const escape = useRef({ cancel, asking: askDiscard });
  escape.current = { cancel, asking: askDiscard };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || escape.current.asking) return;
      if (e.target instanceof Element && e.target.closest('[role=menu], [role=listbox], [role=alertdialog]')) return;
      e.preventDefault();
      escape.current.cancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const submit = async (asIs: boolean): Promise<void> => {
    if (jsonError && !asIs) return;
    setError(null);
    const props = rowsToRecord(rows);
    if (props.error) {
      setTab('properties');
      setError(props.error);
      return;
    }
    const ttlText = headers.timeToLive.trim();
    const ttl = ttlText === '' ? undefined : Number(ttlText);
    if (ttl !== undefined && !(Number.isFinite(ttl) && ttl > 0)) {
      setTab('headers');
      setError('Time to live must be a positive number of seconds, or empty for the destination’s default.');
      return;
    }
    const properties = Object.keys(props.record).length > 0 ? props.record : undefined;
    const field = (f: HeaderField): string | undefined => (has(f) && headers[f].trim()) || undefined;
    const filled =
      binary || typedVariables.length === 0
        ? text
        : fillAddedLines(
            initial.text,
            text,
            (line) =>
              fillVariables(line, {
                n: 1,
                now: new Date(),
                uuid: () => crypto.randomUUID(),
                randomInt: () => Math.floor(Math.random() * 1001),
              }),
            (t) => variablesIn(t).length > 0,
          );
    const message: Omit<SendMessageRequest, 'destination'> = {
      body: binary ?? filled,
      applicationProperties: properties,
      applicationPropertyTypes: properties ? props.types : undefined,
      messageId: ids === 'keep' && has('messageId') ? source.messageId : undefined,
      sessionId: field('sessionId'),
      subject: field('subject'),
      contentType: field('contentType'),
      correlationId: field('correlationId'),
      replyTo: field('replyTo'),
      to: field('to'),
      partitionKey: field('partitionKey'),
      timeToLive: has('timeToLive') && ttl !== undefined ? ttl * 1000 : undefined,
      // Queue Storage: the copy in the original's encoding (Base64 where Azure Functions wrote it).
      encoding: has('encoding') ? source.storedAs : undefined,
    };
    setSending(true);
    // This connection's entity it went to; null for another connection.
    let sentTo: EntityId | null = null;
    try {
      if (to === 'elsewhere') {
        // Opened in main for the send, then closed.
        const result = await sendTo.sendElsewhere([message]);
        if (result.error) throw new Error(result.error);
      } else {
        sentTo = to === 'home' ? destination.id : await sendTo.resolve(resolveEntity);
        await send({ destination: sentTo, ...message });
      }
      sentToRef.current = sentTo;
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
      setSending(false);
      return;
    }
    track('messages_resent', {
      mode: deadLetter && removeAfter ? 'resubmit' : 'resend',
      via: 'editor',
      from: deadLetter ? (transfer ? 'tdlq' : 'dlq') : 'active',
      count: 1,
      edited: dirty ? 1 : 0,
      new_ids: ids === 'new' ? 1 : 0,
      removed: removing ? 1 : 0,
      to: to === 'home' ? 'same' : to === 'other' ? 'other' : 'connection',
    });
    if (removing) {
      // Sent first, then taken out: a failure leaves a duplicate, never a loss.
      try {
        const r = await removeOriginal();
        if (r.done < 1) {
          setSentOnly(true);
          setError(`The copy was sent, but the ${originalWord} was no longer in ${originalPlace} (received or removed meanwhile).`);
          setSending(false);
          return;
        }
      } catch (e) {
        setSentOnly(true);
        setError(`The copy was sent, but the ${originalWord} couldn’t be taken out: ${(e as Error)?.message ?? String(e)} It is still in ${originalPlace}.`);
        setSending(false);
        return;
      }
    }
    setSending(false);
    onSent(sentTo, { removed: removing, elsewhere: sentTo === null ? sendTo.elsewhereLabel : undefined });
  };

  const format = (): void => {
    const formatted = withVariablesKept(text, (t) => formatJsonText(t));
    if (formatted !== null) setText(formatted);
  };

  const subject = source.subject ? ` · ${source.subject}` : '';
  const title = `${deadLetter ? verb : removing ? 'Move' : 'Resend'}${subject}`;
  // "Send as is" goes past an invalid JSON body, not past the rest.
  const sendable = !sending && !sentOnly && (!chooseDest || sendTo.ready) && (!confirmNeeded || typing.satisfied);
  const canSend = sendable && !jsonError;

  // Where the copy goes on this connection.
  const homeName = (
    <>
      {destination.fromChild ? `${destination.kind} ` : ''}
      <b>{destination.name}</b>
    </>
  );
  const homeHint =
    destination.fromChild && brokerUi.fanOutNote
      ? brokerUi.fanOutNote(destination.name, destination.fromChild)
      : deadLetter
        ? transfer
          ? 'Where it couldn’t be forwarded from: it forwards it again.'
          : 'Where it was dead-lettered.'
        : 'Where it is: the copy joins it.';
  // A topic of this connection: its subscriptions' rules say which receive the copy, as edited.
  const topic = !topicRoutes ? null : chooseDest ? sendTo.topic : destination.kind === 'topic' ? destination.id : null;
  const ruleMessages = ((): (RuleMessage | null)[] => {
    if (!topic) return [];
    const props = rowsToRecord(rows);
    if (props.error) return [null];
    const field = (f: HeaderField): string | undefined => (has(f) && headers[f].trim()) || undefined;
    return [
      {
        messageId: ids === 'keep' ? source.messageId : undefined,
        correlationId: field('correlationId'),
        subject: field('subject'),
        to: field('to'),
        replyTo: field('replyTo'),
        sessionId: field('sessionId'),
        contentType: field('contentType'),
        properties: props.record,
        propertyTypes: props.types,
      },
    ];
  })();
  // The steps of "What happens", numbered as they show.
  const idStep = has('messageId') ? 2 : null;
  const originalStep = deadLetter || canMove ? (idStep ?? 1) + 1 : null;
  const leftOutStep = leftOut.length > 0 ? (originalStep ?? idStep ?? 1) + 1 : null;

  const primary = deadLetter ? (
    <Menu
      positioning="below-end"
      checkedValues={{ after: [removeAfter ? 'remove' : 'keep'] }}
      onCheckedValueChange={(_, d) => setRemoveAfter(d.checkedItems[0] === 'remove')}
    >
      <MenuTrigger disableButtonEnhancement>
        {(triggerProps: MenuButtonProps) => (
          <SplitButton
            className={styles.noDrag}
            appearance="primary"
            icon={sending ? <Spinner size="tiny" /> : <ArrowRedo16Regular />}
            disabled={sending || sentOnly}
            menuButton={{ ...triggerProps, 'aria-label': 'Other ways to send' }}
            primaryActionButton={{ disabled: !canSend, onClick: () => void submit(false) }}
          >
            {sending ? 'Sending…' : verb}
          </SplitButton>
        )}
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItemRadio name="after" value="remove">
            Resubmit
            <span className={styles.hint}>Send, then take the dead letter out</span>
          </MenuItemRadio>
          <MenuItemRadio name="after" value="keep">
            Send a copy
            <span className={styles.hint}>Keep the dead letter where it is</span>
          </MenuItemRadio>
        </MenuList>
      </MenuPopover>
    </Menu>
  ) : (
    <Button
      className={styles.noDrag}
      appearance="primary"
      icon={sending ? <Spinner size="tiny" /> : <ArrowRedo16Regular />}
      disabled={!canSend}
      onClick={() => void submit(false)}
    >
      {sending ? 'Sending…' : verb}
    </Button>
  );

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label={title}>
      <div className={styles.head}>
        <div className={styles.headText}>
          <div className={styles.crumb}>
            <span>{entityName}</span>
            <ChevronRight12Regular />
            <span>{deadLetter ? (transfer ? 'Transfer dead-letter' : 'Dead-letter') : 'Messages'}</span>
            {source.sequenceNumber !== undefined && (
              <>
                <ChevronRight12Regular />
                <span>#{source.sequenceNumber}</span>
              </>
            )}
          </div>
          <h1 className={styles.title}>{title}</h1>
        </div>
        <Button className={styles.noDrag} appearance="secondary" disabled={sending} onClick={sentOnly ? () => onSent(sentToRef.current) : cancel}>
          {sentOnly ? 'Close' : 'Cancel'}
        </Button>
        {primary}
      </div>

      {deadLetter && (source.deadLetterReason || source.deadLetterErrorDescription) && (
        <div className={styles.reason} role="note">
          <Warning20Regular />
          <div className={styles.reasonText}>
            <div>
              <b>{source.deadLetterReason ?? 'Dead-lettered'}</b>
              <span className={styles.muted}>
                {source.deliveryCount !== undefined
                  ? ` · ${source.deliveryCount === 1 ? '1 delivery' : `${source.deliveryCount} deliveries`}`
                  : ''}
                {source.enqueuedTimeUtc ? ` · enqueued ${formatMessageTime(source.enqueuedTimeUtc, zone)}` : ''}
              </span>
            </div>
            {source.deadLetterErrorDescription && <div className={styles.reasonDesc}>{source.deadLetterErrorDescription}</div>}
          </div>
        </div>
      )}

      <div className={styles.main}>
        <div className={styles.left}>
          <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as typeof tab)}>
            <Tab value="body">Body</Tab>
            {showProperties && <Tab value="properties">{brokerUi.propertiesLabel}</Tab>}
            <Tab value="headers">Headers</Tab>
          </TabList>

          {tab === 'body' &&
            (binary ? (
              <BinaryBodyNotice byteLength={binary.byteLength} disabled={sending} onReplaceWithText={() => setBinary(null)} />
            ) : (
              <>
                <div className={styles.bar}>
                  <span className={styles.badge}>{isJson ? 'JSON' : 'Text'}</span>
                  <span className={styles.small}>{sizeText(size)}</span>
                  <span className={styles.spacer} />
                  <TabList size="small" selectedValue={view} onTabSelect={(_, d) => setView(d.value as 'edit' | 'diff')}>
                    <Tab value="edit">Edit</Tab>
                    <Tab value="diff">Diff{changedCount ? ` · ${changedCount}` : ''}</Tab>
                  </TabList>
                  {isJson && (
                    <Button size="small" disabled={!!jsonError || sending} title="Two-space indents; strings and numbers stay as written" onClick={format}>
                      Format
                    </Button>
                  )}
                  <Button size="small" disabled={!bodyChanged || sending} onClick={() => setText(initial.text)}>
                    Revert
                  </Button>
                </div>
                {view === 'edit' ? (
                  <div className={styles.editorHost}>
                    <CodeEditor
                      value={text}
                      onChange={setText}
                      json={isJson}
                      original={initial.text}
                      error={editorError}
                      dark={dark}
                      ariaLabel="Message body"
                      disabled={sending}
                    />
                  </div>
                ) : (
                  <div className={styles.diff} role="table" aria-label="Changes to the body">
                    {!diff ? (
                      <div className={styles.panelNote} style={{ padding: '8px 12px' }}>Too many changes to show line by line.</div>
                    ) : changedCount === 0 ? (
                      <div className={styles.panelNote} style={{ padding: '8px 12px' }}>No change: the body is sent as received.</div>
                    ) : (
                      diff.map((d, k) => (
                        <div
                          key={k}
                          role="row"
                          className={mergeClasses(styles.diffRow, d.kind === 'add' && styles.diffAdd, d.kind === 'del' && styles.diffDel)}
                        >
                          <span className={styles.diffNo}>{d.old ?? ''}</span>
                          <span className={styles.diffNo}>{d.now ?? ''}</span>
                          <span className={styles.diffSign}>{d.kind === 'add' ? '+' : d.kind === 'del' ? '−' : ''}</span>
                          <span>{d.text}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
                <div className={styles.status} role="status">
                  {isJson &&
                    (jsonError ? (
                      <>
                        <span className={styles.bad}>
                          <ErrorCircle16Regular />
                          Line {jsonError.line}, column {jsonError.column}: {jsonError.message}
                        </span>
                        <Button size="small" appearance="transparent" disabled={!sendable} onClick={() => void submit(true)}>
                          Send as is
                        </Button>
                      </>
                    ) : (
                      <span className={styles.ok}>
                        <CheckmarkCircle16Regular />
                        Valid JSON
                      </span>
                    ))}
                  {bodyChanged && changedCount !== null && changedCount > 0 && (
                    <span>{changedCount === 1 ? '1 line changed' : `${changedCount} lines changed`}</span>
                  )}
                  {typedVariables.length > 0 && (
                    <span
                      title={
                        ownVariables
                          ? 'Filled at send, in the lines you changed: the ones the message already had on those lines are filled too. The rest of the body goes out as it came.'
                          : 'Filled at send, in the lines you changed. The rest of the body goes out as it came.'
                      }
                    >
                      {typedVariables.map((v) => `{{$${v}}}`).join(' ')} filled at send
                      {ownVariables ? ', the message’s own on the changed lines too' : ''}
                    </span>
                  )}
                  <span className={styles.spacer} />
                  <span>Ctrl F to find · Ctrl Z to undo</span>
                </div>
              </>
            ))}

          {tab === 'properties' && (
            <div className={styles.scroll}>
              <p className={styles.panelNote}>
                {caps.typedProperties ? 'Properties keep their type (int, long, double, timestamp…).' : 'Sent as they are typed.'}
              </p>
              <PropertiesEditor rows={rows} onChange={setRows} disabled={sending} />
              {leftOut.length > 0 && (
                <div className={styles.leftOut}>
                  Left out, set by {brokerUi.product} when it dead-lettered the message:{' '}
                  {leftOut.map((p, k) => (
                    <span key={p}>
                      {k > 0 ? ', ' : ''}
                      <span className={styles.struck}>{p}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'headers' && (
            <div className={styles.scroll}>
              <p className={styles.panelNote}>The sender’s fields, as the message has them. The broker sets the rest (sequence number, enqueued time, deliveries).</p>
              <div className={styles.grid}>
                {HEADER_FIELDS.filter((h) => has(h.field)).map((h) => (
                  <Field key={h.field} label={h.field === 'subject' ? brokerUi.subjectLabel : h.label} hint={h.hint}>
                    <Input
                      value={headers[h.field]}
                      placeholder="(none)"
                      disabled={sending}
                      onChange={(_, d) => setHeaders((prev) => ({ ...prev, [h.field]: d.value }))}
                    />
                  </Field>
                ))}
              </div>
            </div>
          )}
        </div>

        <aside className={styles.side} aria-label="What happens">
          {confirmNeeded && typing.bar}
          <p className={styles.sideHead}>What happens</p>
          <div className={styles.step}>
            <span className={styles.num}>1</span>
            <span className={styles.stepText}>
              {chooseDest ? (
                <>
                  <span>Send to</span>
                  <SendToField sendTo={sendTo} home={destination} homeLabel={homeName} homeHint={homeHint} moving={removing} narrow />
                </>
              ) : (
                <>
                  <span>Sent to {homeName}</span>
                  <span className={styles.hint}>{homeHint}</span>
                </>
              )}
            </span>
          </div>
          {idStep !== null && (
            <div className={styles.step}>
              <span className={styles.num}>{idStep}</span>
              <span className={styles.stepText}>
                <span>Message ID</span>
                <RadioGroup value={ids} onChange={(_, d) => setIds(d.value as 'keep' | 'new')}>
                  <Radio value="keep" label={source.messageId ? `Keep ${source.messageId.length > 18 ? `${source.messageId.slice(0, 16)}…` : source.messageId}` : 'Keep (none)'} />
                  <Radio value="new" label="New" />
                </RadioGroup>
                <span className={styles.hint}>A destination that detects duplicates drops a copy whose ID it has seen.</span>
              </span>
            </div>
          )}
          {originalStep !== null && deadLetter && (
            <div className={styles.step}>
              <span className={styles.num}>{originalStep}</span>
              <span className={styles.stepText}>
                <Switch
                  checked={removeAfter}
                  disabled={sending || sentOnly}
                  onChange={(_, d) => setRemoveAfter(d.checked)}
                  label={`Then take it out of the ${dlWord} queue`}
                />
                <span className={styles.hint}>
                  {removeAfter
                    ? 'Only once the copy is sent: at worst a duplicate, never a loss.'
                    : 'Off: a copy, sent where you pick; the dead letter stays.'}
                </span>
              </span>
            </div>
          )}
          {originalStep !== null && !deadLetter && (
            <div className={styles.step}>
              <span className={styles.num}>{originalStep}</span>
              <span className={styles.stepText}>
                <Switch
                  checked={moveAfter}
                  disabled={sending || sentOnly || to === 'elsewhere'}
                  onChange={(_, d) => setMoveAfter(d.checked)}
                  label={`Then take the original out of ${entityName}`}
                />
                <span className={styles.hint}>
                  {to === 'elsewhere'
                    ? 'Copies only to another connection: the original stays.'
                    : 'A move, done only once the copy is sent: at worst a duplicate, never a loss.'}
                </span>
                {removing && brokerUi.orderedActionNote && <span className={styles.hint}>{brokerUi.orderedActionNote}</span>}
              </span>
            </div>
          )}
          {leftOutStep !== null && (
            <div className={styles.step}>
              <span className={styles.num}>{leftOutStep}</span>
              <span className={styles.stepText}>
                <span>Leaves out {leftOut.join(' and ')}</span>
                <span className={styles.hint}>Set by {brokerUi.product}, not by the sender.</span>
              </span>
            </div>
          )}
          {topic && topicRoutes && (
            <SubscriptionsReached
              topic={topic}
              topicRoutes={topicRoutes}
              messages={ruleMessages}
              total={1}
              source={sourceId}
              sourceNote={deadLetter ? 'where it was dead-lettered' : 'where it is read'}
              changesNote="your changes"
            />
          )}
          {confirmNeeded && typing.field}
          {error && <p className={styles.error}>{error}</p>}

          <div className={styles.rule} />
          <p className={styles.sideHead}>{deadLetter ? 'The dead letter' : 'The message'}</p>
          <dl className={styles.kv}>
            {source.messageId && (
              <>
                <dt className={styles.kvKey}>Message ID</dt>
                <dd className={styles.kvValue} title={source.messageId}>
                  {source.messageId}
                </dd>
              </>
            )}
            {source.enqueuedTimeUtc && (
              <>
                <dt className={styles.kvKey}>Enqueued</dt>
                <dd className={styles.kvValue}>{formatMessageTime(source.enqueuedTimeUtc, zone)}</dd>
              </>
            )}
            {source.deliveryCount !== undefined && (
              <>
                <dt className={styles.kvKey}>Deliveries</dt>
                <dd className={styles.kvValue}>{source.deliveryCount}</dd>
              </>
            )}
            {source.timeToLiveMs !== undefined && (
              <>
                <dt className={styles.kvKey}>Time to live</dt>
                <dd className={styles.kvValue}>{formatDuration(source.timeToLiveMs)}</dd>
              </>
            )}
            <dt className={styles.kvKey}>Size</dt>
            <dd className={styles.kvValue}>{sizeText(initial.binary ? initial.binary.byteLength : utf8Length(initial.text))}</dd>
          </dl>
          <span className={styles.spacer} />
          <span className={styles.hint}>Esc closes. With changes, it asks first.</span>
        </aside>
      </div>

      <Dialog open={askDiscard} onOpenChange={(_, d) => !d.open && setAskDiscard(false)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Discard your changes?</DialogTitle>
            <DialogContent>Nothing is sent: the message stays as it was.</DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setAskDiscard(false)}>
                Keep editing
              </Button>
              <Button appearance="primary" onClick={onCancel}>
                Discard
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
