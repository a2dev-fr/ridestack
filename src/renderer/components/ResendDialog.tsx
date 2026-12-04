import { useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Input,
  Option,
  Radio,
  RadioGroup,
  Spinner,
  Tab,
  TabList,
  ToggleButton,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  Add16Regular,
  ArrowRedo20Regular,
  ChevronLeft16Regular,
  ChevronRight16Regular,
  Dismiss16Regular,
  Info16Regular,
  Warning16Regular,
} from '@fluentui/react-icons';
import type {
  EntityId,
  EntityKind,
  EntityRef,
  MessageDto,
  MessageEdit,
  PropertyType,
  ResubmitOptions,
  SendMessageRequest,
  SendMessagesResult,
} from '../../shared/types';
import { applyEdits } from '../../shared/messageEdits';
import type { RuleMessage } from '../../shared/ruleMatch';
import { useBrokerUi, useCapabilities } from '../hooks/useBrokerInfo';
import { entityLabel, type DestinationGroup } from '../hooks/useBroker';
import { useNameConfirmation } from './NameConfirmation';
import { NamespaceNote } from './NamespaceNote';
import { sendDestination } from './CommandBar';
import { MAX_EVALUATED, SendToField, SubscriptionsReached, useSendTo, type TopicRoute } from './SendTo';
import {
  copyRequest,
  currentValue,
  editableOf,
  editOf,
  findFields,
  newPropertyEdit,
  previewOf,
  type FieldChoice,
  type FieldGroup,
  type FoundField,
  type ValueType,
} from '../resend';
import { track } from '../telemetry';

const useStyles = makeStyles({
  surface: { width: '880px', maxWidth: 'calc(100vw - 48px)' },
  content: { display: 'flex', flexDirection: 'column', gap: '18px' },
  sub: { display: 'block', marginTop: '2px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  group: { display: 'flex', flexDirection: 'column', gap: '2px', margin: 0, padding: 0, border: 0, minWidth: 0 },
  legend: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: 0,
    marginBottom: '4px',
    fontWeight: tokens.fontWeightSemibold,
  },
  desc: { display: 'block', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  line: { margin: 0, fontSize: tokens.fontSizeBase300 },
  note: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    margin: 0,
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
    '& > svg': { flexShrink: 0, marginTop: '1px' },
  },
  count: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '20px',
    padding: '0 8px',
    borderRadius: tokens.borderRadiusCircular,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    backgroundColor: tokens.colorNeutralBackground5,
    color: tokens.colorNeutralForeground2,
  },
  countOn: { backgroundColor: tokens.colorBrandBackground2, color: tokens.colorBrandForeground2 },
  tabLabel: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
  table: {
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    overflowY: 'auto',
    maxHeight: '320px',
  },
  row: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.3fr) 64px 64px minmax(0, 1.6fr) auto',
    columnGap: '10px',
    alignItems: 'center',
    minHeight: '38px',
    padding: '0 8px 0 12px',
  },
  head: {
    position: 'sticky',
    top: 0,
    zIndex: 1,
    minHeight: '28px',
    backgroundColor: tokens.colorNeutralBackground2,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase100,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground3,
  },
  item: { borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, ':last-child': { borderBottom: 0 } },
  itemSet: { backgroundColor: `color-mix(in srgb, ${tokens.colorBrandBackground2} 55%, transparent)` },
  itemRemove: { backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteRedBorder2} 10%, transparent)` },
  name: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  struck: { textDecorationLine: 'line-through', color: tokens.colorNeutralForeground3 },
  small: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  partial: { color: tokens.colorPaletteDarkOrangeForeground1, fontWeight: tokens.fontWeightSemibold },
  values: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  same: { fontFamily: tokens.fontFamilyMonospace, color: tokens.colorNeutralForeground1 },
  ops: { display: 'inline-flex', gap: '2px', justifySelf: 'end' },
  op: { minWidth: 0, padding: '0 8px' },
  // The choice made, plainly: Set in the brand colour, Remove in red.
  opSet: {
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
    ':hover': { backgroundColor: tokens.colorBrandBackground2Hover, color: tokens.colorBrandForeground2 },
  },
  opRemove: {
    backgroundColor: tokens.colorPaletteRedBackground2,
    color: tokens.colorPaletteRedForeground2,
    ':hover': { backgroundColor: tokens.colorPaletteRedBackground2, color: tokens.colorPaletteRedForeground2 },
  },
  edit: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px', padding: '0 12px 10px' },
  valueInput: { width: '200px' },
  typePick: { minWidth: '110px' },
  bad: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorPaletteRedForeground1 },
  warn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorPaletteDarkOrangeForeground1,
  },
  add: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px', padding: '8px 12px' },
  empty: { padding: '14px 12px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  groupNote: { margin: '6px 0 0', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  preview: { border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  previewHead: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    minHeight: '34px',
    padding: '0 6px 0 12px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    fontWeight: tokens.fontWeightSemibold,
    fontSize: tokens.fontSizeBase200,
  },
  previewTitle: { flex: 1, minWidth: 0 },
  previewRow: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1fr) 16px minmax(0, 1fr)',
    columnGap: '8px',
    alignItems: 'center',
    minHeight: '28px',
    padding: '0 12px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    fontSize: tokens.fontSizeBase200,
    ':last-child': { borderBottom: 0 },
  },
  old: { fontFamily: tokens.fontFamilyMonospace, color: tokens.colorNeutralForeground3, textDecorationLine: 'line-through' },
  new: { fontFamily: tokens.fontFamilyMonospace, fontWeight: tokens.fontWeightSemibold, color: tokens.colorPaletteGreenForeground1 },
  gone: { fontWeight: tokens.fontWeightSemibold, color: tokens.colorPaletteRedForeground1 },
  none: { fontStyle: 'italic', color: tokens.colorNeutralForeground4 },
  error: { margin: 0, color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
});

export type ResendMode = 'resend' | 'resubmit';

interface Props {
  /** Resend: copies of active messages. Resubmit: dead letters sent back (and taken out, or kept). */
  mode: ResendMode;
  rows: MessageDto[];
  /** Where the messages were read. */
  entity: EntityRef;
  deadLetter: boolean;
  transfer: boolean;
  /** A dead-letter exchange's queue (RabbitMQ): each message goes back to the queue it came from. */
  toOrigins: boolean;
  /** Where else copies can go (this connection's entities that take sends). */
  destinations: DestinationGroup[];
  resolveEntity: (kind: EntityKind, name: string) => Promise<EntityId>;
  sendCopies: (destination: EntityId, messages: Omit<SendMessageRequest, 'destination'>[]) => Promise<SendMessagesResult>;
  /** Starts the resubmit (dead letters taken out once sent); the dialog closes at once. */
  resubmit: (options: ResubmitOptions | undefined) => void;
  /** Starts the move (active messages sent there, then taken out); the dialog closes at once. */
  move: (destination: EntityId, options: ResubmitOptions | undefined) => void;
  onCancel: () => void;
  /** Every copy was sent: to this entity, or to another connection (null). */
  /** `sent` copies went to `destination`, or to another connection (null) that `elsewhere` names. */
  onCopiesSent: (destination: EntityId | null, sent: number, elsewhere?: string) => void;
  /** A topic's subscriptions and their rules, where the broker has rules (Service Bus). */
  topicRoutes?: (topic: EntityId) => Promise<TopicRoute[]>;
}

const BODY_TYPES: ValueType[] = ['string', 'number', 'boolean', 'null'];
const APP_TYPES: PropertyType[] = ['string', 'int', 'long', 'double', 'boolean', 'datetime'];
const KEEP: FieldChoice = { op: 'keep', value: '', type: 'string', addMissing: false };

const plural = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-US')} ${many}`);

/**
 * Sends a selection of messages again: copies of active messages (Resend), or
 * dead letters back where they came from (Resubmit). Either way the same
 * changes can be made to every copy: JSON fields of the bodies, application
 * properties, system fields — found in the selection itself.
 */
export function ResendDialog({
  mode,
  rows,
  entity,
  deadLetter,
  transfer,
  toOrigins,
  destinations,
  resolveEntity,
  sendCopies,
  resubmit,
  move,
  onCancel,
  onCopiesSent,
  topicRoutes,
}: Props) {
  const styles = useStyles();
  const caps = useCapabilities();
  const brokerUi = useBrokerUi();
  const typing = useNameConfirmation(entity.name, true);
  const n = rows.length;
  const fromDeadLetter = deadLetter || toOrigins;
  const home = sendDestination(entity);

  // Copies go where they are, to another entity, or to another connection (Pro).
  const sendTo = useSendTo(home, destinations);
  const dest = sendTo.choice;
  // A resubmit takes the dead letters out; a resend keeps the originals unless asked to move them.
  const [originals, setOriginals] = useState<'remove' | 'keep'>(mode === 'resend' ? 'keep' : 'remove');
  const canMove = mode === 'resend' && !!caps.actions.move;
  const copies = originals === 'keep' || (mode === 'resend' && !canMove);
  const moving = mode === 'resend' && !copies;
  // Copies go where the user picks; a resubmit goes back where the dead letters came from.
  const chooseDest = mode === 'resend' || (copies && !toOrigins);
  // Copies get new ids by default (as a replay did); a resubmit keeps them.
  const [ids, setIds] = useState<'keep' | 'new'>(mode === 'resend' ? 'new' : 'keep');

  const found = useMemo(() => findFields(rows, caps.sendFields, fromDeadLetter), [rows, caps.sendFields, fromDeadLetter]);
  const [group, setGroup] = useState<FieldGroup>(found.body.length > 0 ? 'body' : found.app.length > 0 ? 'app' : 'system');
  const [choices, setChoices] = useState<Record<string, FieldChoice>>({});
  const [adding, setAdding] = useState<{ name: string; type: PropertyType; value: string } | null>(null);
  const [previewAt, setPreviewAt] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Changes apply to copies everywhere, to resubmitted dead letters where the broker can.
  const editable = copies || !!caps.resubmitEdits;
  // Only where the sender sets message IDs (Azure Queue Storage gives every copy a new one).
  const idsChoice = caps.sendFields.includes('messageId') && (copies || !!caps.resubmitEdits);

  const all = [...found.body, ...found.app, ...found.system];
  const choiceOf = (f: FoundField): FieldChoice => choices[f.id] ?? { ...KEEP, type: f.defaultType };
  const results = all.map((f) => ({ field: f, ...editOf(f, choiceOf(f)) }));
  const added = adding ? newPropertyEdit(adding.name, adding.value, adding.type, found.app) : null;
  const edits: MessageEdit[] = editable
    ? [...results.flatMap((r) => (r.edit ? [r.edit] : [])), ...(added?.edit ? [added.edit] : [])]
    : [];
  const invalid = editable && (results.some((r) => r.error) || !!added?.error);
  const changesIn = (g: FieldGroup): number =>
    results.filter((r) => r.field.group === g && choiceOf(r.field).op !== 'keep').length + (g === 'app' && adding ? 1 : 0);
  const changeCount = changesIn('body') + changesIn('app') + changesIn('system');

  const setChoice = (f: FoundField, patch: Partial<FieldChoice>): void => {
    setChoices((prev) => {
      const was = prev[f.id] ?? { ...KEEP, type: f.defaultType };
      const next = { ...was, ...patch };
      // "Set" starts from the value the messages share, when they share one.
      if (patch.op === 'set' && was.value === '' && f.same) next.value = currentValue(f, rows);
      return { ...prev, [f.id]: next };
    });
  };

  // A topic the copies go to: each of its subscriptions whose rules match gets one.
  const topicTarget: EntityId | null = !topicRoutes
    ? null
    : chooseDest
      ? sendTo.topic
      : home?.kind === 'topic'
        ? home.id
        : null;
  // The messages as they will be sent, for the subscriptions' rules (only while a topic is the target).
  const ruleMessages: (RuleMessage | null)[] = topicTarget
    ? rows.slice(0, MAX_EVALUATED).map((row, i) => {
        try {
          const m = applyEdits(editableOf(row, fromDeadLetter), edits, { n: i + 1 });
          return {
            messageId: ids === 'keep' ? row.messageId : undefined,
            correlationId: m.correlationId,
            subject: m.subject,
            to: m.to,
            replyTo: m.replyTo,
            sessionId: m.sessionId,
            contentType: m.contentType,
            properties: m.properties,
            propertyTypes: m.propertyTypes,
          };
        } catch {
          return null;
        }
      })
    : [];

  // One message at a time, so it stays cheap however many are selected.
  const previewIndex = Math.min(previewAt, Math.max(0, n - 1));
  const preview =
    edits.length > 0 && n > 0
      ? { i: previewIndex, row: rows[previewIndex], ...previewOf(rows[previewIndex], fromDeadLetter, edits, previewIndex + 1) }
      : null;

  // Words.
  const dlWord = transfer ? 'transferred dead letter' : 'dead letter';
  const title =
    mode === 'resend'
      ? n === 1
        ? `${moving ? 'Move' : 'Resend'} this message`
        : `${moving ? 'Move' : 'Resend'} ${plural(n, 'message', 'messages')}`
      : n === 1
        ? `Resubmit this ${dlWord}`
        : `Resubmit ${plural(n, dlWord, `${dlWord}s`)}`;
  const tabName = deadLetter ? (transfer ? 'Transfer dead-letter' : 'Dead-letter') : 'Messages';
  const homeLabel = home ? (home.id === entity.id ? home.name : `${home.kind} ${home.name}`) : '';
  const confirmLabel = moving
    ? `Move ${n.toLocaleString('en-US')}`
    : mode === 'resend'
      ? `Resend ${n.toLocaleString('en-US')}`
      : copies
        ? `Send ${plural(n, 'copy', 'copies')}`
        : `Resubmit ${n.toLocaleString('en-US')}`;
  const destReady = !chooseDest ? !!home || toOrigins : sendTo.ready;
  const canConfirm = n > 0 && !sending && !invalid && typing.satisfied && destReady;

  const confirm = async (): Promise<void> => {
    setError(null);
    const counts = {
      mode,
      via: 'dialog',
      from: deadLetter ? (transfer ? 'tdlq' : 'dlq') : 'active',
      count: n,
      edits: edits.length,
      body_edits: edits.filter((e) => e.scope === 'body').length,
      new_ids: ids === 'new' ? 1 : 0,
      removed: copies ? 0 : 1,
      to: !chooseDest || dest === 'home' ? 'same' : dest === 'other' ? 'other' : 'connection',
    };
    // How the broker's own copies differ (a resubmit, a move), where it can change them.
    const options = caps.resubmitEdits
      ? { edits: edits.length > 0 ? edits : undefined, newMessageIds: ids === 'new' || undefined }
      : undefined;
    if (mode === 'resubmit' && !copies) {
      track('messages_resent', counts);
      resubmit(options);
      return;
    }
    // Where the copies, or the moved messages, go.
    const where = async (): Promise<EntityId> => {
      if (chooseDest) return sendTo.resolve(resolveEntity);
      if (!home) throw new Error('These messages can’t be sent back here.');
      return home.id;
    };
    if (moving) {
      setSending(true);
      try {
        const target = await where();
        track('messages_resent', counts);
        move(target, options);
      } catch (e) {
        setError((e as Error)?.message ?? String(e));
      } finally {
        setSending(false);
      }
      return;
    }
    let messages: Omit<SendMessageRequest, 'destination'>[];
    try {
      messages = rows.map((r, i) => copyRequest(r, { fromDeadLetter, newIds: ids === 'new', sendFields: caps.sendFields }, edits, i + 1));
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setSending(true);
    try {
      // To another connection: opened in main for the send, then closed.
      const elsewhere = dest === 'elsewhere' && chooseDest;
      const target = elsewhere ? null : await where();
      const result = target === null ? await sendTo.sendElsewhere(messages) : await sendCopies(target, messages);
      track('messages_resent', counts);
      if (result.error) {
        setError(
          `${result.sent === 0 ? 'Nothing was sent' : `${plural(result.sent, 'copy was', 'copies were')} sent, then it stopped`}: ${result.error}` +
            (result.sent > 0 ? ' Sending again would send those again.' : ''),
        );
        return;
      }
      onCopiesSent(target, result.sent, target === null ? sendTo.elsewhereLabel : undefined);
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setSending(false);
    }
  };

  // A broker whose messages carry no properties (Queue Storage): their group goes.
  const groups: { key: FieldGroup; label: string; fields: FoundField[] }[] = [
    { key: 'body', label: 'Body fields (JSON)', fields: found.body },
    ...(caps.applicationProperties === false ? [] : [{ key: 'app' as const, label: brokerUi.propertiesLabel, fields: found.app }]),
    { key: 'system', label: 'Message properties', fields: found.system },
  ];
  const shown = groups.find((g) => g.key === group) ?? groups[0];
  const groupNote =
    group === 'body'
      ? found.jsonBodies < found.total
        ? `${plural(found.jsonBodies, 'body is a JSON object', 'bodies are JSON objects')}, of ${found.total}: the others are sent unchanged. Fields inside arrays aren’t listed. Only the value’s text is replaced, the rest of each body stays as it was.`
        : 'Fields inside arrays aren’t listed. Only the value’s text is replaced: the rest of each body stays as it was.'
      : group === 'app'
        ? caps.typedProperties
          ? 'Properties keep their type: a new value is checked against the type chosen.'
          : null
        : null;

  const typeOptions = (f: FoundField): ValueType[] | null =>
    f.group === 'body' ? BODY_TYPES : f.group === 'app' ? APP_TYPES : null;

  const renderField = (f: FoundField, error: string | undefined) => {
    const c = choiceOf(f);
    const partial = f.count > 0 && f.count < f.of;
    const label = f.group === 'system' && f.name === 'subject' ? brokerUi.subjectLabel : f.label;
    const types = typeOptions(f);
    return (
      <div
        key={f.id}
        className={mergeClasses(styles.item, c.op === 'set' && styles.itemSet, c.op === 'remove' && styles.itemRemove)}
      >
        <div className={styles.row}>
          <span
            className={mergeClasses(styles.name, f.group !== 'system' && styles.mono, c.op === 'remove' && styles.struck)}
            title={label}
          >
            {label}
          </span>
          <span className={mergeClasses(styles.small, styles.mono)}>{f.type}</span>
          <span className={mergeClasses(styles.small, partial && styles.partial)} title={`In ${f.count} of ${f.of}`}>
            {f.count}/{f.of}
          </span>
          <span className={mergeClasses(styles.values, f.same && styles.same)} title={f.values}>
            {f.values}
          </span>
          <div className={styles.ops} role="group" aria-label={`Change ${label}`}>
            <ToggleButton size="small" className={styles.op} checked={c.op === 'keep'} onClick={() => setChoice(f, { op: 'keep' })}>
              Keep
            </ToggleButton>
            <ToggleButton
              size="small"
              className={mergeClasses(styles.op, c.op === 'set' && styles.opSet)}
              checked={c.op === 'set'}
              disabled={!f.canSet || !editable}
              onClick={() => setChoice(f, { op: 'set' })}
            >
              Set
            </ToggleButton>
            <ToggleButton
              size="small"
              className={mergeClasses(styles.op, c.op === 'remove' && styles.opRemove)}
              checked={c.op === 'remove'}
              disabled={f.count === 0 || !editable}
              onClick={() => setChoice(f, { op: 'remove' })}
            >
              Remove
            </ToggleButton>
          </div>
        </div>
        {c.op === 'set' && (
          <div className={styles.edit}>
            <Input
              size="small"
              className={mergeClasses(styles.valueInput, styles.mono)}
              aria-label={`New value of ${label}`}
              placeholder={f.name === 'timeToLive' ? 'Seconds' : c.type === 'null' ? 'null' : 'New value'}
              value={c.type === 'null' ? '' : c.value}
              disabled={c.type === 'null'}
              onChange={(_, d) => setChoice(f, { value: d.value })}
              spellCheck={false}
            />
            {types && (
              <Dropdown
                size="small"
                className={styles.typePick}
                aria-label={`Type of ${label}`}
                value={c.type}
                selectedOptions={[c.type]}
                onOptionSelect={(_, d) => d.optionValue && setChoice(f, { type: d.optionValue as ValueType })}
              >
                {types.map((t) => (
                  <Option key={t} value={t}>
                    {t}
                  </Option>
                ))}
              </Dropdown>
            )}
            {error && <span className={styles.bad}>{error}</span>}
            {partial && (
              <Checkbox
                label={`Also add it to the ${f.of - f.count} without it`}
                checked={c.addMissing}
                onChange={(_, d) => setChoice(f, { addMissing: !!d.checked })}
              />
            )}
            {f.count === 0 && <span className={styles.small}>Added to all {f.of}</span>}
            {f.unique && (
              <span className={styles.warn}>
                <Warning16Regular />
                Each message has its own value: every copy gets this one.
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(_, d) => {
        if (!d.open && !sending) onCancel();
      }}
    >
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>
            {title}
            <span className={styles.sub}>
              {entityLabel(entity)} · {tabName}
            </span>
          </DialogTitle>
          <DialogContent className={styles.content}>
            {typing.bar}

            {chooseDest ? (
              <fieldset className={styles.group}>
                <legend className={styles.legend}>Send to</legend>
                <SendToField
                  sendTo={sendTo}
                  home={home}
                  homeLabel={
                    <>
                      {mode === 'resubmit' ? 'Back to ' : ''}
                      <strong>{homeLabel}</strong>
                    </>
                  }
                  homeHint={
                    home && home.id !== entity.id
                      ? brokerUi.fanOutNote?.(home.name, entity.name) ?? `The ${home.kind} ${entity.name} belongs to.`
                      : mode === 'resubmit'
                        ? transfer
                          ? 'It forwards them again.'
                          : 'Where they were dead-lettered.'
                        : 'Where they are: the copies join them.'
                  }
                  moving={moving}
                  onChoose={(next) => {
                    // Copies only, to another connection.
                    if (next === 'elsewhere') setOriginals('keep');
                  }}
                />
              </fieldset>
            ) : (
              <fieldset className={styles.group}>
                <legend className={styles.legend}>Sent to</legend>
                <p className={styles.line}>
                  {toOrigins ? (
                    'Each one back to the queue it came from: its dead-letter history says which.'
                  ) : transfer ? (
                    <>
                      Back to <strong>{homeLabel}</strong>, which forwards them again.
                    </>
                  ) : (
                    <>
                      Back to <strong>{homeLabel}</strong>.
                    </>
                  )}
                </p>
                {home && home.id !== entity.id && brokerUi.fanOutNote && (
                  <span className={styles.desc}>{brokerUi.fanOutNote(home.name, entity.name)}</span>
                )}
              </fieldset>
            )}

            {topicTarget && topicRoutes && (
              <SubscriptionsReached
                topic={topicTarget}
                topicRoutes={topicRoutes}
                messages={ruleMessages}
                total={n}
                source={entity.id}
                sourceNote={deadLetter ? 'where they were dead-lettered' : 'where they are read'}
                changesNote="the changes below"
              />
            )}

            {canMove && (
              <fieldset className={styles.group}>
                <legend className={styles.legend}>The originals</legend>
                <RadioGroup value={originals} onChange={(_, d) => setOriginals(d.value as 'remove' | 'keep')}>
                  <Radio
                    value="keep"
                    label={
                      <>
                        Keep them: send copies
                        <span className={styles.desc}>They stay in {entityLabel(entity)}; nothing is locked.</span>
                      </>
                    }
                  />
                  <Radio
                    value="remove"
                    disabled={dest === 'elsewhere'}
                    label={
                      <>
                        Move them: take them out once their copies are sent
                        <span className={styles.desc}>Each copy is sent first: a failure can leave a duplicate, never a loss.</span>
                      </>
                    }
                  />
                </RadioGroup>
                {moving && brokerUi.orderedActionNote && (
                  <p className={styles.note}>
                    <Warning16Regular />
                    {brokerUi.orderedActionNote}
                  </p>
                )}
              </fieldset>
            )}

            {mode === 'resubmit' && !toOrigins && (
              <fieldset className={styles.group}>
                <legend className={styles.legend}>The {dlWord}s</legend>
                <RadioGroup value={originals} onChange={(_, d) => setOriginals(d.value as 'remove' | 'keep')}>
                  <Radio
                    value="remove"
                    label={
                      <>
                        Take them out once their copies are sent
                        <span className={styles.desc}>Each copy is sent first: a failure can leave a duplicate, never a loss.</span>
                      </>
                    }
                  />
                  <Radio
                    value="keep"
                    label={
                      <>
                        Keep them: send copies
                        <span className={styles.desc}>The {dlWord}s stay in the {tabName.toLowerCase()} queue.</span>
                      </>
                    }
                  />
                </RadioGroup>
              </fieldset>
            )}

            {idsChoice && (
              <fieldset className={styles.group}>
                <legend className={styles.legend}>Message IDs</legend>
                <RadioGroup value={ids} onChange={(_, d) => setIds(d.value as 'keep' | 'new')}>
                  <Radio
                    value="keep"
                    label={
                      <>
                        Keep their IDs
                        <span className={styles.desc}>
                          {copies
                            ? 'A destination that detects duplicates drops a copy it has seen; consumers that remember IDs skip it.'
                            : 'Where the destination detects duplicates, they get new ones anyway (the old one kept as OriginalMessageId).'}
                        </span>
                      </>
                    }
                  />
                  <Radio
                    value="new"
                    label={
                      <>
                        New IDs
                        <span className={styles.desc}>Consumers take the copies as new messages.</span>
                      </>
                    }
                  />
                </RadioGroup>
              </fieldset>
            )}

            <section className={styles.group} aria-label="Changes">
              <div className={styles.legend}>
                Changes
                <span className={mergeClasses(styles.count, changeCount > 0 && editable && styles.countOn)}>
                  {!editable || changeCount === 0 ? 'None' : plural(changeCount, 'change', 'changes')}
                </span>
              </div>
              {!editable ? (
                <p className={styles.note}>
                  <Info16Regular />
                  {toOrigins
                    ? `${brokerUi.product} resubmits these dead letters as they are.`
                    : `${brokerUi.product} resubmits dead letters as they are. To change them, keep them and send copies.`}
                </p>
              ) : (
                <>
                  <span className={styles.desc}>
                    Found in the {plural(n, 'selected message', 'selected messages')}. Keep each as the messages have it, set one
                    value for all, or remove it. Only the copies change.
                  </span>
                  <TabList size="small" selectedValue={group} onTabSelect={(_, d) => setGroup(d.value as FieldGroup)}>
                    {groups.map((g) => (
                      <Tab key={g.key} value={g.key}>
                        <span className={styles.tabLabel}>
                          {g.label}
                          <span className={mergeClasses(styles.count, changesIn(g.key) > 0 && styles.countOn)}>
                            {changesIn(g.key) > 0 ? plural(changesIn(g.key), 'change', 'changes') : g.fields.length}
                          </span>
                        </span>
                      </Tab>
                    ))}
                  </TabList>
                  <div className={styles.table}>
                    <div className={mergeClasses(styles.row, styles.head)}>
                      <span>{group === 'body' ? 'Field' : 'Property'}</span>
                      <span>Type</span>
                      <span>In</span>
                      <span>Values</span>
                      <span>Change</span>
                    </div>
                    {shown.fields.length === 0 && (
                      <div className={styles.empty}>
                        {group === 'body'
                          ? 'None of these bodies is a JSON object.'
                          : group === 'app'
                            ? 'None of these messages has one.'
                            : 'This broker sends none.'}
                      </div>
                    )}
                    {shown.fields.map((f) => renderField(f, results.find((r) => r.field.id === f.id)?.error))}
                    {group === 'app' &&
                      (adding ? (
                        <div className={mergeClasses(styles.add, styles.itemSet)}>
                          <Input
                            size="small"
                            className={mergeClasses(styles.valueInput, styles.mono)}
                            aria-label="Name of the new property"
                            placeholder="Name"
                            value={adding.name}
                            onChange={(_, d) => setAdding({ ...adding, name: d.value })}
                            spellCheck={false}
                          />
                          <Dropdown
                            size="small"
                            className={styles.typePick}
                            aria-label="Type of the new property"
                            value={adding.type}
                            selectedOptions={[adding.type]}
                            onOptionSelect={(_, d) => d.optionValue && setAdding({ ...adding, type: d.optionValue as PropertyType })}
                          >
                            {APP_TYPES.map((t) => (
                              <Option key={t} value={t}>
                                {t}
                              </Option>
                            ))}
                          </Dropdown>
                          <Input
                            size="small"
                            className={mergeClasses(styles.valueInput, styles.mono)}
                            aria-label="Value of the new property"
                            placeholder="Value"
                            value={adding.value}
                            onChange={(_, d) => setAdding({ ...adding, value: d.value })}
                            spellCheck={false}
                          />
                          <span className={styles.small}>added to all {n}</span>
                          {added?.error && <span className={styles.bad}>{added.error}</span>}
                          <Button
                            size="small"
                            appearance="subtle"
                            icon={<Dismiss16Regular />}
                            aria-label="Don’t add it"
                            onClick={() => setAdding(null)}
                          />
                        </div>
                      ) : (
                        <div className={styles.add}>
                          <Button
                            size="small"
                            appearance="transparent"
                            icon={<Add16Regular />}
                            onClick={() => setAdding({ name: '', type: 'string', value: '' })}
                          >
                            Add a property
                          </Button>
                        </div>
                      ))}
                  </div>
                  {groupNote && <p className={styles.groupNote}>{groupNote}</p>}
                </>
              )}
            </section>

            {preview && (
              <section className={styles.preview} aria-label="Preview">
                <div className={styles.previewHead}>
                  <span className={styles.previewTitle}>
                    {preview.row.sequenceNumber !== undefined ? `#${preview.row.sequenceNumber}` : `Message ${preview.i + 1}`}, as
                    it will be sent · {preview.i + 1} of {n}
                  </span>
                  <Button
                    size="small"
                    appearance="subtle"
                    icon={<ChevronLeft16Regular />}
                    aria-label="Previous message"
                    disabled={preview.i === 0}
                    onClick={() => setPreviewAt(preview.i - 1)}
                  />
                  <Button
                    size="small"
                    appearance="subtle"
                    icon={<ChevronRight16Regular />}
                    aria-label="Next message"
                    disabled={preview.i >= n - 1}
                    onClick={() => setPreviewAt(preview.i + 1)}
                  />
                </div>
                {preview.error && <div className={styles.previewRow}><span className={styles.bad} style={{ gridColumn: '1 / -1' }}>{preview.error}</span></div>}
                {preview.changes.map((c) => (
                  <div key={c.label} className={styles.previewRow}>
                    <span className={mergeClasses(styles.name, styles.mono)} title={c.label}>
                      {c.label}
                    </span>
                    <span className={mergeClasses(styles.name, c.before === undefined ? styles.none : c.before === c.after ? styles.mono : styles.old)}>
                      {c.before ?? 'absent'}
                    </span>
                    <span aria-hidden="true">→</span>
                    <span
                      className={mergeClasses(
                        styles.name,
                        c.after === undefined ? styles.gone : c.before === c.after ? styles.none : styles.new,
                      )}
                    >
                      {c.after === undefined ? 'removed' : c.before === c.after ? 'same' : c.after}
                    </span>
                  </div>
                ))}
                {preview.notJson && (
                  <div className={styles.previewRow}>
                    <span className={styles.warn} style={{ gridColumn: '1 / -1' }}>
                      <Warning16Regular />
                      Its body isn’t a JSON object: sent unchanged.
                    </span>
                  </div>
                )}
                {preview.changes.length === 0 && !preview.notJson && !preview.error && (
                  <div className={styles.previewRow}>
                    <span className={styles.small} style={{ gridColumn: '1 / -1' }}>
                      No change for this message: its copy is the same.
                    </span>
                  </div>
                )}
              </section>
            )}

            {toOrigins && brokerUi.orderedActionNote && <p className={styles.note}>{brokerUi.orderedActionNote}</p>}
            <NamespaceNote />
            {typing.field}
            {error && <p className={styles.error}>{error}</p>}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" disabled={sending} onClick={onCancel}>
              Cancel
            </Button>
            <Button
              appearance="primary"
              disabled={!canConfirm}
              icon={sending ? <Spinner size="tiny" /> : <ArrowRedo20Regular />}
              onClick={() => void confirm()}
            >
              {sending ? 'Sending…' : confirmLabel}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
