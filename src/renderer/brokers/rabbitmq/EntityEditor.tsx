import { useEffect, useState, type JSX } from 'react';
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
  Field,
  Input,
  Option,
  Spinner,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowRight20Regular,
  ArrowSplit16Regular,
  ArrowSplit20Regular,
  BranchFork20Regular,
  Checkmark16Regular,
  CheckmarkCircle16Filled,
  CircleHalfFill16Regular,
  Database20Regular,
  History20Regular,
  Info16Regular,
  Subtract16Regular,
  TagMultiple20Regular,
  TextBulletListLtr16Regular,
  TextBulletListLtr20Regular,
  Warning16Filled,
} from '@fluentui/react-icons';
import type { BrokerState } from '../../hooks/useBroker';
import type { EntityEditorMode } from '../../components/entityEditorMode';
import type { RabbitMqExchangeConfig, RabbitMqQueueConfig, RabbitMqQueueType } from '../../../shared/types';
import { NamespaceNote } from '../../components/NamespaceNote';
import { BetaBadge, BrokerLogo } from '../BrokerIdentity';
import { useBrokerInfo } from '../../hooks/useBrokerInfo';
import { Segmented } from '../../components/Segmented';

const useStyles = makeStyles({
  surface: { maxWidth: '900px', width: '100%' },
  title: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
  titleText: { flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column' },
  titleName: { display: 'flex', alignItems: 'center', gap: '8px' },
  sub: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightRegular, color: tokens.colorNeutralForeground3 },
  body: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 280px',
    gap: '20px',
    paddingTop: '4px',
    '@media (max-width: 760px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
  form: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    columnGap: '16px',
    rowGap: '12px',
    alignContent: 'start',
  },
  full: { gridColumn: '1 / -1' },
  tiles: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
  tile: {
    flex: '1 1 140px',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: '4px',
    padding: '10px 12px',
    borderRadius: tokens.borderRadiusLarge,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke1),
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
    ':disabled': { cursor: 'default', opacity: 0.6 },
  },
  tilePressed: {
    ...shorthands.border('2px', 'solid', tokens.colorCompoundBrandStroke),
    padding: '9px 11px',
    backgroundColor: tokens.colorBrandBackground2,
  },
  tileHead: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontWeight: tokens.fontWeightSemibold,
    '& > svg': { flexShrink: 0, color: tokens.colorCompoundBrandForeground1 },
  },
  tileCheck: { marginLeft: 'auto', color: tokens.colorCompoundBrandForeground1 },
  tileSub: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground2 },
  bindRow: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  optional: { marginLeft: '6px', fontWeight: tokens.fontWeightRegular, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  error: { gridColumn: '1 / -1', color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
  note: {
    gridColumn: '1 / -1',
    display: 'flex',
    alignItems: 'flex-start',
    gap: '6px',
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    '& > svg': { flexShrink: 0, marginTop: '1px' },
  },
  side: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '14px',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    alignSelf: 'start',
  },
  sideTitle: { margin: 0, fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
  caps: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  cap: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: '24px',
    padding: '0 8px 0 6px',
    borderRadius: tokens.borderRadiusCircular,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    fontSize: tokens.fontSizeBase200,
  },
  ok: { '& svg': { color: tokens.colorPaletteGreenForeground1 } },
  part: { '& svg': { color: tokens.colorCompoundBrandForeground1 } },
  no: { ...shorthands.borderStyle('dashed'), color: tokens.colorNeutralForeground3 },
  capNote: { color: tokens.colorNeutralForeground3 },
  banner: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '6px',
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusMedium,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    '& > svg': { flexShrink: 0, marginTop: '1px' },
  },
  bannerOk: { backgroundColor: tokens.colorPaletteGreenBackground1, '& > svg': { color: tokens.colorPaletteGreenForeground1 } },
  bannerWarn: { backgroundColor: tokens.colorPaletteDarkOrangeBackground1, '& > svg': { color: tokens.colorPaletteDarkOrangeForeground1 } },
  others: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    paddingTop: '10px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  othersHead: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2 },
  para: { margin: 0, fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground2 },
  example: {
    margin: 0,
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground2,
  },
});

type Cap = { label: string; state: 'ok' | 'part' | 'no'; note?: string };

/** The queue types, first, as tiles; what Ridestack can do with each beside them (design D12). */
const QUEUE_TYPES: { value: RabbitMqQueueType; label: string; hint: string; icon: JSX.Element; other: string; caps: Cap[] }[] = [
  {
    value: 'quorum',
    label: 'Quorum',
    hint: 'Replicated and durable: the default choice for data that matters.',
    icon: <Database20Regular />,
    other: 'Replicated; read as a snapshot from RabbitMQ 4.3, dead-letter via an exchange, with a delivery limit.',
    caps: [
      { label: 'Read', state: 'part', note: 'snapshot, from RabbitMQ 4.3' },
      { label: 'Send', state: 'ok' },
      { label: 'Purge', state: 'ok', note: 'whole queue' },
      { label: 'Dead-letter', state: 'ok', note: 'via an exchange' },
      { label: 'Delivery count', state: 'ok' },
      { label: 'Live', state: 'no', note: 'streams only' },
      { label: 'Purge a period', state: 'no' },
    ],
  },
  {
    value: 'classic',
    label: 'Classic',
    hint: 'A single node; can be transient or auto-deleted.',
    icon: <TextBulletListLtr20Regular />,
    other: 'Read as a snapshot on any version, dead-letter via an exchange. No delivery limit.',
    caps: [
      { label: 'Read', state: 'part', note: 'snapshot' },
      { label: 'Send', state: 'ok' },
      { label: 'Purge', state: 'ok', note: 'whole queue' },
      { label: 'Dead-letter', state: 'ok', note: 'via an exchange' },
      { label: 'Delivery count', state: 'part', note: 'redelivered or not' },
      { label: 'Live', state: 'no', note: 'streams only' },
      { label: 'Purge a period', state: 'no' },
    ],
  },
  {
    value: 'stream',
    label: 'Stream',
    hint: 'An append-only log, read from any offset by many consumers.',
    icon: <History20Regular />,
    other: 'Read in place from any offset, Live, nothing taken. No purge, no dead-letter: retention decides what it keeps.',
    caps: [
      { label: 'Read', state: 'ok', note: 'in place, from any offset' },
      { label: 'Send', state: 'ok' },
      { label: 'Live', state: 'ok' },
      { label: 'Purge', state: 'no', note: 'retention decides' },
      { label: 'Dead-letter', state: 'no' },
      { label: 'Purge a period', state: 'no' },
    ],
  },
];

/** The exchange types, with what each routes on. */
const EXCHANGE_TYPES: { value: string; label: string; hint: string; icon: JSX.Element; how: string; example: string }[] = [
  {
    value: 'topic',
    label: 'Topic',
    hint: 'Patterns: * is one word, # any.',
    icon: <BranchFork20Regular />,
    how: 'Routing keys are words separated by dots. A binding takes the keys its pattern matches: * stands for exactly one word, # for any number of words.',
    example: 'order.* takes order.created, not order.created.eu. order.# takes both.',
  },
  {
    value: 'direct',
    label: 'Direct',
    hint: 'The exact routing key.',
    icon: <ArrowRight20Regular />,
    how: 'A message goes to the queues bound with exactly its routing key.',
    example: 'Bound with invoice.paid: takes invoice.paid, and nothing else.',
  },
  {
    value: 'fanout',
    label: 'Fanout',
    hint: 'Everything bound gets a copy.',
    icon: <ArrowSplit20Regular />,
    how: 'Every queue bound to it gets a copy of every message. The routing key is ignored.',
    example: 'Three queues bound: each message is delivered three times, once to each.',
  },
  {
    value: 'headers',
    label: 'Headers',
    hint: 'Matches message headers.',
    icon: <TagMultiple20Regular />,
    how: 'Routes on the message’s headers, not its key: a binding lists headers to match, all of them (x-match=all) or any (x-match=any).',
    example: 'Bound with type=invoice, x-match=all: takes the messages whose type header is invoice.',
  },
];

interface Props {
  editor: EntityEditorMode | null;
  broker: BrokerState;
  onClose: () => void;
}

/** Text as an optional whole number: undefined when empty, NaN when not a number. */
function optionalInt(text: string): number | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isInteger(n) && n >= 0 ? n : Number.NaN;
}

/** RabbitMQ reads quorum queues without counting deliveries from 4.3. */
function readsQuorum(version: string | undefined): boolean | undefined {
  if (!version) return undefined;
  const [major, minor] = version.split('.').map((n) => Number.parseInt(n, 10) || 0);
  return major > 4 || (major === 4 && minor >= 3);
}

function Tile({
  pressed,
  icon,
  label,
  hint,
  disabled,
  onClick,
}: {
  pressed: boolean;
  icon: JSX.Element;
  label: string;
  hint: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  const styles = useStyles();
  return (
    <button type="button" aria-pressed={pressed} className={mergeClasses(styles.tile, pressed && styles.tilePressed)} disabled={disabled} onClick={onClick}>
      <span className={styles.tileHead}>
        {icon}
        {label}
        {pressed && <CheckmarkCircle16Filled className={styles.tileCheck} />}
      </span>
      <span className={styles.tileSub}>{hint}</span>
    </button>
  );
}

/**
 * Creates a RabbitMQ queue or exchange, its type chosen first (design D12).
 * Their settings are fixed once created (RabbitMQ changes them through
 * policies), so there is no edit mode.
 */
export function RabbitMqEntityEditor({ editor, broker, onClose }: Props) {
  const styles = useStyles();
  const info = useBrokerInfo();
  // "New queue…" on an exchange: the queue is bound to it as well.
  const bindFrom = editor?.mode === 'create' && editor.parent?.kind === 'exchange' ? editor.parent : undefined;
  const [kind, setKind] = useState<'queue' | 'exchange' | undefined>(undefined);
  const [bindTo, setBindTo] = useState('');
  const [bindKey, setBindKey] = useState('');
  const [name, setName] = useState('');
  const [queueType, setQueueType] = useState<RabbitMqQueueType>('quorum');
  const [durable, setDurable] = useState(true);
  const [autoDelete, setAutoDelete] = useState(false);
  const [dlx, setDlx] = useState('');
  const [dlKey, setDlKey] = useState('');
  const [ttl, setTtl] = useState('');
  const [maxLength, setMaxLength] = useState('');
  const [deliveryLimit, setDeliveryLimit] = useState('');
  const [exchangeType, setExchangeType] = useState('topic');
  const [internal, setInternal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Duplicate…: a new queue or exchange with this one's settings (its bindings aren't copied).
  const from = editor?.mode === 'create' ? editor.from : undefined;
  const [loading, setLoading] = useState(false);

  // Each opening starts from scratch (closing keeps the form as it was while it fades out).
  const [openedFor, setOpenedFor] = useState<EntityEditorMode | null>(null);
  if (editor !== openedFor && editor !== null) {
    setOpenedFor(editor);
    setKind(editor.mode === 'create' && (editor.kind === 'queue' || editor.kind === 'exchange') ? editor.kind : undefined);
    setName('');
    setQueueType('quorum');
    setDurable(true);
    setAutoDelete(false);
    setDlx('');
    setDlKey('');
    setTtl('');
    setMaxLength('');
    setDeliveryLimit('');
    setExchangeType('topic');
    setInternal(false);
    setBindTo(bindFrom?.name ?? '');
    setBindKey('');
    setError(null);
    setLoading(editor.mode === 'create' && !!editor.from);
  }

  useEffect(() => {
    if (!from) return;
    let current = true;
    broker.getEntityConfig(from.id).then(
      (c) => {
        if (!current || !('broker' in c) || c.broker !== 'rabbitmq') return;
        setName(`${c.name}-copy`);
        setDurable(c.durable);
        setAutoDelete(c.autoDelete ?? false);
        if (c.kind === 'exchange') {
          setExchangeType(c.exchangeType);
          setInternal(c.internal ?? false);
        } else {
          setQueueType(c.queueType);
          setDlx(c.deadLetterExchange ?? '');
          setDlKey(c.deadLetterRoutingKey ?? '');
          setTtl(c.messageTtlMs === undefined ? '' : String(c.messageTtlMs));
          setMaxLength(c.maxLength === undefined ? '' : String(c.maxLength));
          setDeliveryLimit(c.deliveryLimit === undefined ? '' : String(c.deliveryLimit));
        }
        setLoading(false);
      },
      (e: unknown) => {
        if (!current) return;
        setError(`Its settings couldn’t be read: ${(e as Error)?.message ?? String(e)}`);
        setLoading(false);
      },
    );
    return () => {
      current = false;
    };
    // broker changes identity on every render; the entity read is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from?.id]);

  const open = editor !== null && kind !== undefined;
  const numbers = { ttl: optionalInt(ttl), maxLength: optionalInt(maxLength), deliveryLimit: optionalInt(deliveryLimit) };
  const badNumber = Object.values(numbers).some((n) => n !== undefined && Number.isNaN(n));
  const classic = queueType === 'classic';
  const exchanges = broker.roots.exchange ?? [];
  // A headers binding needs headers to match: made from the Bindings tab.
  const bindable = exchanges.filter((e) => e.detail !== 'headers');
  const bindType = exchanges.find((e) => e.name === bindTo)?.detail;
  const vhost = info?.about?.endpoints.find((e) => e.label === 'Virtual host')?.value;
  const version = info?.about?.version;
  const quorumReads = readsQuorum(version);
  const qt = QUEUE_TYPES.find((t) => t.value === queueType) ?? QUEUE_TYPES[0];
  const et = EXCHANGE_TYPES.find((t) => t.value === exchangeType) ?? EXCHANGE_TYPES[0];

  const save = async (): Promise<void> => {
    if (!name.trim() || badNumber || loading) return;
    setSaving(true);
    setError(null);
    try {
      if (kind === 'exchange') {
        const config: RabbitMqExchangeConfig = {
          broker: 'rabbitmq',
          kind: 'exchange',
          name: name.trim(),
          exchangeType,
          durable,
          autoDelete,
          internal,
        };
        await broker.saveEntity(config);
      } else {
        const config: RabbitMqQueueConfig = {
          broker: 'rabbitmq',
          kind: 'queue',
          name: name.trim(),
          queueType,
          durable: classic ? durable : true,
          autoDelete: classic ? autoDelete : false,
          deadLetterExchange: queueType !== 'stream' ? dlx.trim() || undefined : undefined,
          deadLetterRoutingKey: queueType !== 'stream' && dlx.trim() ? dlKey.trim() || undefined : undefined,
          messageTtlMs: queueType !== 'stream' ? numbers.ttl : undefined,
          maxLength: queueType !== 'stream' ? numbers.maxLength : undefined,
          deliveryLimit: queueType === 'quorum' ? numbers.deliveryLimit : undefined,
        };
        await broker.saveEntity(config);
        if (bindTo) {
          await broker.createBinding({
            source: bindTo,
            destination: config.name,
            destinationType: 'queue',
            routingKey: bindKey.trim(),
          });
          const source = bindFrom ?? exchanges.find((e) => e.name === bindTo);
          if (source) void broker.loadChildren(source.id);
        }
      }
      onClose();
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setSaving(false);
    }
  };

  const capChip = (c: Cap) => (
    <span key={c.label} className={mergeClasses(styles.cap, styles[c.state])}>
      {c.state === 'ok' ? <Checkmark16Regular /> : c.state === 'part' ? <CircleHalfFill16Regular /> : <Subtract16Regular />}
      {c.label}
      {c.note && <span className={styles.capNote}>{c.note}</span>}
    </span>
  );

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !saving && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle className={styles.title}>
            <BrokerLogo broker="rabbitmq" size={24} />
            <span className={styles.titleText}>
              <span className={styles.titleName}>
                {from ? `Duplicate ${from.kind} ${from.name}` : kind === 'exchange' ? 'New exchange' : bindFrom ? `New queue bound to ${bindFrom.name}` : 'New queue'}
                <BetaBadge broker="rabbitmq" size="small" />
              </span>
              {vhost && <span className={styles.sub}>Virtual host {vhost}</span>}
            </span>
            {!bindFrom && !from && kind && (
              <Segmented
                label="Create"
                value={kind}
                options={[
                  { value: 'queue', label: 'Queue', icon: <TextBulletListLtr16Regular /> },
                  { value: 'exchange', label: 'Exchange', icon: <ArrowSplit16Regular /> },
                ]}
                onChange={(k) => !saving && setKind(k)}
              />
            )}
          </DialogTitle>
          <DialogContent className={styles.body}>
            <div className={styles.form}>
              <Field label="Name" required className={styles.full}>
                <Input value={name} autoComplete="off" disabled={saving} onChange={(_, d) => setName(d.value)} />
              </Field>
              {kind === 'queue' ? (
                <>
                  <Field label="Type" className={styles.full}>
                    <div className={styles.tiles} role="group" aria-label="Queue type">
                      {QUEUE_TYPES.map((t) => (
                        <Tile
                          key={t.value}
                          pressed={queueType === t.value}
                          icon={t.icon}
                          label={t.label}
                          hint={t.hint}
                          disabled={saving}
                          onClick={() => setQueueType(t.value)}
                        />
                      ))}
                    </div>
                  </Field>
                  {classic && (
                    <>
                      <Checkbox label="Durable" checked={durable} disabled={saving} onChange={(_, d) => setDurable(d.checked === true)} />
                      <Checkbox label="Auto-delete" checked={autoDelete} disabled={saving} onChange={(_, d) => setAutoDelete(d.checked === true)} />
                    </>
                  )}
                  {queueType !== 'stream' && (
                    <>
                      <Field label="Dead-letter exchange" hint="Where rejected and expired messages go.">
                        <Dropdown
                          value={dlx || '(none)'}
                          selectedOptions={[dlx]}
                          disabled={saving}
                          onOptionSelect={(_, d) => setDlx(d.optionValue ?? '')}
                        >
                          <Option value="">(none)</Option>
                          {exchanges.map((e) => (
                            <Option key={e.name} value={e.name}>
                              {e.name}
                            </Option>
                          ))}
                        </Dropdown>
                      </Field>
                      <Field label="Dead-letter routing key" hint="Empty: the message's own.">
                        <Input value={dlKey} input={{ className: styles.mono }} disabled={saving || !dlx} onChange={(_, d) => setDlKey(d.value)} />
                      </Field>
                      <Field label="Message TTL (ms)" validationMessage={Number.isNaN(numbers.ttl) ? 'A whole number' : undefined}>
                        <Input value={ttl} placeholder="(none)" disabled={saving} onChange={(_, d) => setTtl(d.value)} />
                      </Field>
                      <Field label="Max length" validationMessage={Number.isNaN(numbers.maxLength) ? 'A whole number' : undefined}>
                        <Input value={maxLength} placeholder="(none)" disabled={saving} onChange={(_, d) => setMaxLength(d.value)} />
                      </Field>
                    </>
                  )}
                  {queueType === 'quorum' && (
                    <Field
                      label="Delivery limit"
                      hint="Deliveries before dead-lettering. Empty: RabbitMQ's default (20)."
                      validationMessage={Number.isNaN(numbers.deliveryLimit) ? 'A whole number' : undefined}
                    >
                      <Input value={deliveryLimit} placeholder="20" disabled={saving} onChange={(_, d) => setDeliveryLimit(d.value)} />
                    </Field>
                  )}
                  <Field
                    className={styles.full}
                    label={
                      <>
                        Bind it now<span className={styles.optional}>optional</span>
                      </>
                    }
                    hint={
                      bindType === 'topic'
                        ? 'Topic exchanges accept * (one word) and # (any words).'
                        : bindType === 'fanout'
                          ? 'A fanout exchange ignores the key: the queue gets every message.'
                          : bindType === 'direct'
                            ? 'The queue gets the messages sent with exactly this key.'
                            : undefined
                    }
                  >
                    <div className={styles.bindRow}>
                      <Dropdown
                        aria-label="Exchange"
                        value={bindTo || '(not bound)'}
                        selectedOptions={[bindTo]}
                        disabled={saving || !!bindFrom}
                        onOptionSelect={(_, d) => setBindTo(d.optionValue ?? '')}
                      >
                        <Option value="">(not bound)</Option>
                        {bindable.map((e) => (
                          <Option key={e.name} value={e.name} text={e.name}>
                            {e.name} {e.detail ? `· ${e.detail}` : ''}
                          </Option>
                        ))}
                      </Dropdown>
                      <Input
                        aria-label="Routing key of the binding"
                        value={bindKey}
                        placeholder={bindType === 'fanout' ? '(ignored)' : 'order.*'}
                        input={{ className: styles.mono }}
                        disabled={saving || !bindTo || bindType === 'fanout'}
                        onChange={(_, d) => setBindKey(d.value)}
                      />
                    </div>
                  </Field>
                  <span className={styles.note}>
                    <Info16Regular />
                    Queue settings can’t change once created: use a policy, or delete and create again.
                  </span>
                </>
              ) : (
                <>
                  <Field label="Type" className={styles.full}>
                    <div className={styles.tiles} role="group" aria-label="Exchange type">
                      {EXCHANGE_TYPES.map((t) => (
                        <Tile
                          key={t.value}
                          pressed={exchangeType === t.value}
                          icon={t.icon}
                          label={t.label}
                          hint={t.hint}
                          disabled={saving}
                          onClick={() => setExchangeType(t.value)}
                        />
                      ))}
                    </div>
                  </Field>
                  <Checkbox label="Durable" checked={durable} disabled={saving} onChange={(_, d) => setDurable(d.checked === true)} />
                  <Checkbox label="Auto-delete" checked={autoDelete} disabled={saving} onChange={(_, d) => setAutoDelete(d.checked === true)} />
                  <Checkbox
                    className={styles.full}
                    label="Internal (only other exchanges publish to it)"
                    checked={internal}
                    disabled={saving}
                    onChange={(_, d) => setInternal(d.checked === true)}
                  />
                </>
              )}
              {error && <span className={styles.error}>{error}</span>}
              <div className={styles.full}>
                <NamespaceNote />
              </div>
            </div>

            {kind === 'queue' ? (
              <aside className={styles.side} aria-label={`What Ridestack can do with a ${qt.label.toLowerCase()} queue`}>
                <h3 className={styles.sideTitle}>What Ridestack can do with a {qt.label.toLowerCase()} queue</h3>
                <div className={styles.caps}>{qt.caps.map(capChip)}</div>
                {queueType === 'quorum' && quorumReads !== undefined && (
                  <div className={mergeClasses(styles.banner, quorumReads ? styles.bannerOk : styles.bannerWarn)}>
                    {quorumReads ? <CheckmarkCircle16Filled /> : <Warning16Filled />}
                    <span>
                      {quorumReads
                        ? `This server runs RabbitMQ ${version}: Ridestack can read a quorum queue as a snapshot without using up its delivery limit.`
                        : `This server runs RabbitMQ ${version}: Ridestack doesn’t read quorum queues before 4.3, where each read would count against the delivery limit.`}
                    </span>
                  </div>
                )}
                <div className={styles.others}>
                  <span className={styles.othersHead}>The other types</span>
                  {QUEUE_TYPES.filter((t) => t.value !== queueType).map((t) => (
                    <p key={t.value} className={styles.para}>
                      <strong>{t.label}</strong>: {t.other}
                    </p>
                  ))}
                </div>
              </aside>
            ) : (
              <aside className={styles.side} aria-label={`How a ${et.value} exchange routes`}>
                <h3 className={styles.sideTitle}>How a {et.value} exchange routes</h3>
                <p className={styles.para}>{et.how}</p>
                <p className={styles.example}>{et.example}</p>
                <p className={styles.para}>Once it exists, its Routing tab shows where a key goes.</p>
              </aside>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button
              appearance="primary"
              disabled={saving || loading || !name.trim() || badNumber}
              icon={saving || loading ? <Spinner size="tiny" /> : undefined}
              onClick={() => void save()}
            >
              Create
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
