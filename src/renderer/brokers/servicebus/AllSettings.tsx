import { useEffect, useId, useState } from 'react';
import {
  Combobox,
  Dropdown,
  Field,
  Input,
  Option,
  Switch,
  Textarea,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { ChevronDown16Regular } from '@fluentui/react-icons';
import type { EntityNode, EntityStatus, ServiceBusEntityConfig } from '../../../shared/types';
import {
  durationProblem,
  durationWords,
  isNever,
  parseDuration,
  type DurationSetting,
} from '../../../shared/durations';
import { EntityIcon } from '../../components/EntityIcon';
import { useCapabilities } from '../../hooks/useBrokerInfo';
import {
  DESCRIPTION_MAX_BYTES,
  MAX_DELIVERY_RANGE,
  MESSAGE_SIZE_CHOICES,
  SERVICE_DEFAULTS,
  changedCount,
  durationHint,
  durationLimits,
  effective,
  maxSizeChoices,
  serviceDefaults,
  tierBlocks,
  utf8Length,
} from './entitySettings';

const useStyles = makeStyles({
  box: { border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge },
  head: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    width: '100%',
    minHeight: '44px',
    padding: '8px 14px',
    border: 'none',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' },
  },
  sum: { marginLeft: 'auto', fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightRegular, color: tokens.colorNeutralForeground3 },
  sumCount: { color: tokens.colorBrandForeground1, fontWeight: tokens.fontWeightSemibold },
  chevron: { flexShrink: 0, color: tokens.colorNeutralForeground2, transitionProperty: 'transform', transitionDuration: '150ms' },
  chevronOpen: { transform: 'rotate(180deg)' },
  body: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: '12px 16px',
    padding: '4px 14px 16px',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  group: {
    gridColumn: '1 / -1',
    margin: '10px 0 -4px',
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    color: tokens.colorNeutralForeground3,
  },
  wide: { gridColumn: '1 / -1' },
  switchCell: { alignSelf: 'end' },
  iso: { fontFamily: tokens.fontFamilyMonospace },
  warn: { color: tokens.colorPaletteDarkOrangeForeground1 },
  option: { display: 'flex', alignItems: 'center', gap: '8px' },
  blocked: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  switchText: { display: 'flex', flexDirection: 'column' },
  switchHint: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
});

export type SettingProblem = (key: string, problem: string | null) => void;

interface Props {
  config: ServiceBusEntityConfig;
  onChange: (patch: Partial<ServiceBusEntityConfig>) => void;
  open: boolean;
  onToggle: () => void;
  /** The namespace's queues and topics, offered as forwarding targets. */
  targets: EntityNode[];
  /** Says which fields hold a value that can't be sent. */
  onProblem: SettingProblem;
}

const STATUS_LABELS: Record<string, string> = {
  Active: 'Active',
  Disabled: 'Disabled',
  SendDisabled: 'Send disabled',
  ReceiveDisabled: 'Receive disabled',
};

/** Every other setting of the new entity, folded; each says its range and the service's default. */
export function AllSettings({ config, onChange, open, onToggle, targets, onProblem }: Props) {
  const styles = useStyles();
  const bodyId = useId();
  const tier = useCapabilities().tier;
  const blocks = tierBlocks(tier);
  const kind = config.kind;
  const changed = changedCount(config, tier);
  const statuses: EntityStatus[] =
    kind === 'subscription' ? ['Active', 'Disabled', 'ReceiveDisabled'] : ['Active', 'Disabled', 'SendDisabled', 'ReceiveDisabled'];
  const status = effective(config, 'status', tier);
  const maxSize = effective(config, 'maxSizeInMegabytes', tier);
  const sizeChoices = maxSizeChoices(tier);
  const sizes = sizeChoices.some((c) => c.value === maxSize)
    ? sizeChoices
    : [...sizeChoices, { value: maxSize, label: `${maxSize} MB` }];
  const messageSize = effective(config, 'maxMessageSizeInKilobytes', tier);
  const name = config.name.trim() || 'it';

  return (
    <div className={styles.box}>
      <button type="button" className={styles.head} aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
        All settings
        <span className={styles.sum}>
          {changed === 0 ? (
            'Service defaults'
          ) : (
            <>
              <span className={styles.sumCount}>{changed}</span> {changed === 1 ? 'setting differs' : 'settings differ'} from the defaults
            </>
          )}
        </span>
        <ChevronDown16Regular className={mergeClasses(styles.chevron, open && styles.chevronOpen)} />
      </button>
      {open && (
        <div id={bodyId} className={styles.body}>
          <span className={styles.group}>Timings</span>
          <DurationField label="Message time to live" setting="defaultMessageTimeToLive" config={config} onChange={onChange} onProblem={onProblem} />
          {kind !== 'topic' && (
            <DurationField label="Lock duration" setting="lockDuration" config={config} onChange={onChange} onProblem={onProblem} />
          )}
          <DurationField label="Auto-delete when idle" setting="autoDeleteOnIdle" config={config} onChange={onChange} onProblem={onProblem} />
          {config.requiresDuplicateDetection && (
            <DurationField
              label="Duplicate detection window"
              setting="duplicateDetectionHistoryTimeWindow"
              config={config}
              onChange={onChange}
              onProblem={onProblem}
            />
          )}

          {kind !== 'topic' && (
            <>
              <span className={styles.group}>Dead letters</span>
              <DeliveriesField config={config} onChange={onChange} onProblem={onProblem} />
              <Switch
                className={styles.switchCell}
                label="Dead-letter expired messages"
                checked={effective(config, 'deadLetteringOnMessageExpiration', tier)}
                onChange={(_, d) => onChange({ deadLetteringOnMessageExpiration: d.checked })}
              />
              {kind === 'subscription' && (
                <Switch
                  label="Dead-letter on filter errors"
                  checked={effective(config, 'deadLetteringOnFilterEvaluationExceptions', tier)}
                  onChange={(_, d) => onChange({ deadLetteringOnFilterEvaluationExceptions: d.checked })}
                />
              )}

              <span className={styles.group}>Forwarding</span>
              {blocks.forwarding ? (
                <span className={mergeClasses(styles.wide, styles.blocked)}>{blocks.forwarding}</span>
              ) : (
              <>
              <ForwardField
                label="Forward messages to"
                value={config.forwardTo ?? ''}
                none={`None: receivers read ${name}`}
                consequence={(target) => `Receivers of ${name} get nothing: every message goes on to ${target}.`}
                targets={targets}
                self={config}
                onChange={(v) => onChange({ forwardTo: v || undefined })}
                onProblem={(p) => onProblem('forwardTo', p)}
              />
              <ForwardField
                label="Forward dead letters to"
                value={config.forwardDeadLetteredMessagesTo ?? ''}
                none={`None: they stay in the dead-letter queue of ${name}`}
                consequence={(target) => `Messages dead-lettered here go on to ${target}.`}
                targets={targets}
                self={config}
                onChange={(v) => onChange({ forwardDeadLetteredMessagesTo: v || undefined })}
                onProblem={(p) => onProblem('forwardDeadLetteredMessagesTo', p)}
              />
              </>
              )}
            </>
          )}

          <span className={styles.group}>Size and status</span>
          {kind !== 'subscription' && (
            <Field label="Max size" hint={`${tier === 'Premium' ? '1 to 80 GB on Premium' : '1 to 5 GB'} · default 1 GB`}>
              <Dropdown
                value={sizes.find((s) => s.value === maxSize)?.label ?? ''}
                selectedOptions={[String(maxSize)]}
                onOptionSelect={(_, d) => onChange({ maxSizeInMegabytes: Number(d.optionValue) })}
              >
                {sizes.map((s) => (
                  <Option key={s.value} value={String(s.value)}>
                    {s.label}
                  </Option>
                ))}
              </Dropdown>
            </Field>
          )}
          <Field label="Status" hint="What it accepts once created · default Active">
            <Dropdown
              value={STATUS_LABELS[status] ?? status}
              selectedOptions={[status]}
              onOptionSelect={(_, d) => onChange({ status: d.optionValue as EntityStatus })}
            >
              {statuses.map((s) => (
                <Option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </Option>
              ))}
            </Dropdown>
          </Field>
          <Switch
            label="Batched operations"
            checked={effective(config, 'enableBatchedOperations', tier)}
            onChange={(_, d) => onChange({ enableBatchedOperations: d.checked })}
          />
          {kind === 'topic' && (
            <Switch
              label="Keep the arrival order (support ordering)"
              checked={effective(config, 'supportOrdering', tier)}
              onChange={(_, d) => onChange({ supportOrdering: d.checked })}
            />
          )}

          {kind !== 'subscription' && (
            <>
              <span className={styles.group}>Advanced</span>
              {tier === 'Premium' ? (
                <Field label="Max message size" hint="1 to 100 MB on Premium · default 1 MB">
                  <Dropdown
                    value={MESSAGE_SIZE_CHOICES.find((c) => c.value === messageSize)?.label ?? `${messageSize} KB`}
                    selectedOptions={[String(messageSize)]}
                    onOptionSelect={(_, d) => onChange({ maxMessageSizeInKilobytes: Number(d.optionValue) })}
                  >
                    {MESSAGE_SIZE_CHOICES.map((c) => (
                      <Option key={c.value} value={String(c.value)}>
                        {c.label}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
              ) : (
                <Field label="Max message size" hint={tier ? `Fixed on ${tier}; Premium sets 1 to 100 MB` : '256 KB on Basic and Standard; Premium sets 1 to 100 MB'}>
                  <Input value="256 KB" readOnly />
                </Field>
              )}
              {!blocks.enableExpress && (
                <Switch
                  className={styles.switchCell}
                  label={{ children: <span className={styles.switchText}>Express<span className={styles.switchHint}>Kept in memory before being stored: faster, but a failure can lose the latest messages.</span></span> }}
                  checked={effective(config, 'enableExpress', tier)}
                  onChange={(_, d) => onChange({ enableExpress: d.checked })}
                />
              )}
            </>
          )}

          <span className={styles.group}>Description</span>
          <DescriptionField config={config} onChange={onChange} onProblem={onProblem} />
        </div>
      )}
    </div>
  );
}

/** A duration typed in words ("90s", "2h", "14d", "never") or ISO-8601; empty is the service's default. */
function DurationField({
  label,
  setting,
  config,
  onChange,
  onProblem,
}: {
  label: string;
  setting: DurationSetting;
  config: ServiceBusEntityConfig;
  onChange: (patch: Partial<ServiceBusEntityConfig>) => void;
  onProblem: SettingProblem;
}) {
  const styles = useStyles();
  const value = config[setting];
  const shown = (iso: string | undefined): string => (iso === undefined ? '' : durationWords(iso));
  const [text, setText] = useState(() => shown(value));
  const [editing, setEditing] = useState(false);
  // A chip of the sentence changed it: show the new value (not while it is typed here).
  useEffect(() => {
    if (!editing) setText(shown(value));
  }, [value, editing]);

  const parsed = parseDuration(text);
  const tier = useCapabilities().tier;
  const limits = durationLimits(setting, tier);
  const problem = parsed ? durationProblem(limits, parsed) : null;
  useEffect(() => {
    onProblem(setting, problem);
  }, [setting, problem, onProblem]);
  // Gone (duplicate detection turned off): nothing of it blocks the creation.
  useEffect(() => () => onProblem(setting, null), [setting, onProblem]);

  const iso = value ?? serviceDefaults(tier)[setting];
  return (
    <Field
      label={label}
      validationState={problem ? 'error' : 'none'}
      validationMessage={problem ?? undefined}
      hint={
        problem ? undefined : (
          <>
            {!isNever(iso) && <span className={styles.iso}>{iso} · </span>}
            {durationHint(setting, tier)}
          </>
        )
      }
    >
      <Input
        value={text}
        placeholder={durationWords(serviceDefaults(tier)[setting])}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(_, d) => {
          setText(d.value);
          const p = parseDuration(d.value);
          if (!p) onChange({ [setting]: undefined });
          else if (!durationProblem(limits, p) && !('error' in p)) onChange({ [setting]: p.iso });
        }}
      />
    </Field>
  );
}

function DeliveriesField({
  config,
  onChange,
  onProblem,
}: {
  config: ServiceBusEntityConfig;
  onChange: (patch: Partial<ServiceBusEntityConfig>) => void;
  onProblem: SettingProblem;
}) {
  const [min, max] = MAX_DELIVERY_RANGE;
  const value = config.maxDeliveryCount;
  const [text, setText] = useState(value === undefined ? '' : String(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(value === undefined ? '' : String(value));
  }, [value, editing]);
  const n = Number(text.trim());
  const problem = text.trim() && (!Number.isInteger(n) || n < min || n > max) ? `A whole number from ${min} to ${max}.` : null;
  useEffect(() => {
    onProblem('maxDeliveryCount', problem);
  }, [problem, onProblem]);
  useEffect(() => () => onProblem('maxDeliveryCount', null), [onProblem]);
  return (
    <Field
      label="Max deliveries"
      validationState={problem ? 'error' : 'none'}
      validationMessage={problem ?? undefined}
      hint={problem ? undefined : `${min} to ${max.toLocaleString('en')} · then dead-letter · default ${SERVICE_DEFAULTS.maxDeliveryCount}`}
    >
      <Input
        value={text}
        inputMode="numeric"
        placeholder={String(SERVICE_DEFAULTS.maxDeliveryCount)}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(_, d) => {
          setText(d.value);
          const v = d.value.trim();
          const num = Number(v);
          if (!v) onChange({ maxDeliveryCount: undefined });
          else if (Number.isInteger(num) && num >= min && num <= max) onChange({ maxDeliveryCount: num });
        }}
      />
    </Field>
  );
}

/**
 * A queue or topic of the namespace to forward to, picked from the list or
 * typed. Forwarding to itself is refused; the line under it says what
 * forwarding means for the entity's receivers.
 */
function ForwardField({
  label,
  value,
  none,
  consequence,
  targets,
  self,
  onChange,
  onProblem,
}: {
  label: string;
  value: string;
  none: string;
  consequence: (target: string) => string;
  targets: EntityNode[];
  self: ServiceBusEntityConfig;
  onChange: (value: string) => void;
  onProblem: (problem: string | null) => void;
}) {
  const styles = useStyles();
  const typed = value.trim();
  const lower = typed.toLowerCase();
  const own = self.kind !== 'subscription' && !!typed && lower === self.name.trim().toLowerCase();
  const known = targets.find((t) => t.name.toLowerCase() === lower);
  const problem = own ? `A ${self.kind} can’t forward to itself.` : null;
  useEffect(() => {
    onProblem(problem);
  }, [problem, onProblem]);
  useEffect(() => () => onProblem(null), [onProblem]);
  const shown = targets.filter((t) => !typed || t.name.toLowerCase().includes(lower)).slice(0, 50);
  const hint = !typed
    ? 'A queue or topic of this namespace'
    : known
      ? <span className={styles.warn}>{consequence(known.name)}</span>
      : <span className={styles.warn}>No queue or topic named {typed} is listed here: the service refuses one that doesn’t exist.</span>;
  return (
    <Field label={label} validationState={problem ? 'error' : 'none'} validationMessage={problem ?? undefined} hint={problem ? undefined : hint}>
      <Combobox
        freeform
        value={value}
        placeholder={none}
        selectedOptions={known ? [known.name] : []}
        onChange={(e) => onChange((e.target as HTMLInputElement).value)}
        onOptionSelect={(_, d) => onChange(d.optionValue ?? '')}
      >
        {shown.map((t) => (
          <Option key={t.id} value={t.name} text={t.name}>
            <span className={styles.option}>
              <EntityIcon kind={t.kind} />
              {t.name}
            </span>
          </Option>
        ))}
      </Combobox>
    </Field>
  );
}

function DescriptionField({
  config,
  onChange,
  onProblem,
}: {
  config: ServiceBusEntityConfig;
  onChange: (patch: Partial<ServiceBusEntityConfig>) => void;
  onProblem: SettingProblem;
}) {
  const styles = useStyles();
  const text = config.userMetadata ?? '';
  const bytes = utf8Length(text);
  const problem = bytes > DESCRIPTION_MAX_BYTES ? `At most ${DESCRIPTION_MAX_BYTES.toLocaleString('en')} bytes: this is ${bytes.toLocaleString('en')}.` : null;
  useEffect(() => {
    onProblem('userMetadata', problem);
  }, [problem, onProblem]);
  useEffect(() => () => onProblem('userMetadata', null), [onProblem]);
  return (
    <Field
      className={styles.wide}
      label="Description"
      validationState={problem ? 'error' : 'none'}
      validationMessage={problem ?? undefined}
      hint={problem ? undefined : `Owner, purpose, ticket… Kept on the ${config.kind} and shown in its Properties tab · ${bytes} / ${DESCRIPTION_MAX_BYTES} bytes`}
    >
      <Textarea
        value={text}
        resize="vertical"
        rows={2}
        onChange={(_, d) => onChange({ userMetadata: d.value || undefined })}
      />
    </Field>
  );
}
