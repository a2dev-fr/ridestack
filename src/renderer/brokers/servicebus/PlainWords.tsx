import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Input, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import type { ServiceBusEntityConfig } from '../../../shared/types';
import {
  durationProblem,
  durationWords,
  isNever,
  isoToMs,
  parseDuration,
  type DurationSetting,
} from '../../../shared/durations';
import {
  DURATION_CHOICES,
  MAX_DELIVERY_CHOICES,
  MAX_DELIVERY_RANGE,
  SERVICE_DEFAULTS,
  deliveries,
  durationLimits,
  effective,
  serviceDefaults,
} from './entitySettings';
import { appTokens } from '../../theme/appTokens';
import { useCapabilities } from '../../hooks/useBrokerInfo';

const useStyles = makeStyles({
  say: {
    padding: '10px 14px',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase400,
    lineHeight: '30px',
  },
  token: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '26px',
    margin: '0 1px',
    padding: '0 8px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderBottom: `2px dotted ${tokens.colorCompoundBrandStroke}`,
    borderRadius: `${tokens.borderRadiusLarge} ${tokens.borderRadiusLarge} ${tokens.borderRadiusMedium} ${tokens.borderRadiusMedium}`,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: '22px',
    verticalAlign: 'baseline',
    cursor: 'pointer',
    ':hover': { ...shorthands.borderColor(tokens.colorCompoundBrandStroke) },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
  },
  tokenOpen: {
    ...shorthands.borderColor(tokens.colorCompoundBrandStroke),
    borderBottomStyle: 'solid',
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
  },
  // Differs from the service's default.
  changed: {
    '::after': {
      content: '""',
      width: '6px',
      height: '6px',
      borderRadius: '50%',
      backgroundColor: tokens.colorCompoundBrandBackground,
    },
  },
  attn: { color: appTokens.attnForeground, fontWeight: tokens.fontWeightSemibold },
  pop: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '6px',
    marginTop: '10px',
    padding: '10px 12px 12px',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow16,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
  },
  popTitle: { width: '100%', marginBottom: '2px', fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2 },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '28px',
    padding: '0 10px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover, color: tokens.colorNeutralForeground1 },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
  },
  chipOn: {
    ...shorthands.borderColor(tokens.colorCompoundBrandStroke),
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
    fontWeight: tokens.fontWeightSemibold,
  },
  chipDefault: { fontSize: tokens.fontSizeBase100, fontWeight: tokens.fontWeightRegular, color: tokens.colorNeutralForeground3 },
  other: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  otherInput: { width: '170px' },
  otherNote: { color: tokens.colorNeutralForeground3 },
  otherError: { color: tokens.colorPaletteRedForeground1 },
});

/** A word of the sentence that opens its choices. */
type TokenId = 'ttl' | 'expired' | 'lock' | 'deliveries' | 'window';

const DURATION_OF: Partial<Record<TokenId, DurationSetting>> = {
  ttl: 'defaultMessageTimeToLive',
  lock: 'lockDuration',
  window: 'duplicateDetectionHistoryTimeWindow',
};

const TITLES: Record<TokenId, string> = {
  ttl: 'Message time to live',
  expired: 'Expired messages',
  lock: 'Lock duration · 5 s to 5 min',
  deliveries: 'Max deliveries · 1 to 2,000',
  window: 'Duplicate detection window · 20 s to 7 days',
};

/** What "Other" takes, by example. */
const OTHER_EXAMPLES: Record<TokenId, string> = {
  ttl: 'Other: 36h, 90s, 2d',
  expired: '',
  lock: 'Other: 45s, 3m',
  deliveries: 'Other: 1 to 2000',
  window: 'Other: 30m, 2h',
};

interface Props {
  config: ServiceBusEntityConfig;
  onChange: (patch: Partial<ServiceBusEntityConfig>) => void;
}

/**
 * The new entity's settings as one sentence: each framed word opens the
 * common values (the default marked) and an "Other" field that takes 90s, 2h,
 * 14d or ISO-8601. A dot marks a word that differs from the service's default.
 */
export function PlainWords({ config, onChange }: Props) {
  const styles = useStyles();
  const [open, setOpen] = useState<TokenId | null>(null);
  const tier = useCapabilities().tier;
  const popId = useId();
  const tokenRefs = useRef<Partial<Record<TokenId, HTMLButtonElement | null>>>({});
  const topic = config.kind === 'topic';
  const ttl = effective(config, 'defaultMessageTimeToLive', tier);
  const dedup = config.requiresDuplicateDetection === true;

  // A word that disappears (no expiry, no duplicate detection) closes its choices.
  useEffect(() => {
    if (open === 'expired' && isNever(ttl)) setOpen(null);
    if (open === 'window' && !dedup) setOpen(null);
  }, [open, ttl, dedup]);

  const close = (): void => {
    const was = open;
    setOpen(null);
    if (was) tokenRefs.current[was]?.focus();
  };

  const token = (id: TokenId, label: string, changed: boolean): ReactNode => (
    <button
      type="button"
      ref={(el) => {
        tokenRefs.current[id] = el;
      }}
      className={mergeClasses(styles.token, open === id && styles.tokenOpen, changed && styles.changed)}
      aria-expanded={open === id}
      aria-controls={open === id ? popId : undefined}
      title={changed ? `${TITLES[id]} (changed)` : TITLES[id]}
      onClick={() => setOpen(open === id ? null : id)}
    >
      {label}
    </button>
  );

  const durationChanged = (key: DurationSetting): boolean => {
    const value = config[key];
    if (value === undefined) return false;
    const def = serviceDefaults(tier)[key];
    return isNever(def) ? !isNever(value) : isoToMs(value) !== isoToMs(def);
  };
  const ttlWords = isNever(ttl) ? 'never expire' : `expire after ${durationWords(ttl)}`;
  const deadLetterExpired = effective(config, 'deadLetteringOnMessageExpiration', tier);
  const maxDeliveries = effective(config, 'maxDeliveryCount', tier);

  const parts: ReactNode[] = [];
  if (topic) {
    parts.push('Each subscription keeps its own copy of the messages its filter takes. Messages ');
    parts.push(token('ttl', ttlWords, durationChanged('defaultMessageTimeToLive')));
    parts.push('.');
  } else {
    parts.push('Messages ');
    parts.push(token('ttl', ttlWords, durationChanged('defaultMessageTimeToLive')));
    parts.push('.');
    if (!isNever(ttl)) {
      parts.push(' Expired ones are ');
      parts.push(token('expired', deadLetterExpired ? 'moved to dead-letter' : 'dropped', deadLetterExpired));
      parts.push('.');
    }
    parts.push(' A receiver has ');
    parts.push(token('lock', durationWords(effective(config, 'lockDuration', tier)), durationChanged('lockDuration')));
    parts.push(' to settle each one; after ');
    parts.push(token('deliveries', deliveries(maxDeliveries), maxDeliveries !== SERVICE_DEFAULTS.maxDeliveryCount));
    parts.push(' it goes to the ');
    parts.push(
      <span key="dlq" className={styles.attn}>
        dead-letter queue
      </span>,
    );
    parts.push('.');
  }
  if (dedup) {
    parts.push(' A message ID seen in the last ');
    parts.push(
      token(
        'window',
        durationWords(effective(config, 'duplicateDetectionHistoryTimeWindow', tier)),
        durationChanged('duplicateDetectionHistoryTimeWindow'),
      ),
    );
    parts.push(' is dropped.');
  }

  return (
    <div className={styles.say}>
      {parts.map((p, i) => (
        <span key={i}>{p}</span>
      ))}
      {open && (
        <Choices
          id={popId}
          token={open}
          config={config}
          onChange={(patch) => {
            onChange(patch);
            close();
          }}
          onClose={close}
        />
      )}
    </div>
  );
}

function Choices({
  id,
  token,
  config,
  onChange,
  onClose,
}: {
  id: string;
  token: TokenId;
  config: ServiceBusEntityConfig;
  onChange: (patch: Partial<ServiceBusEntityConfig>) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const [other, setOther] = useState('');
  const durationKey = DURATION_OF[token];
  const tier = useCapabilities().tier;

  // Escape closes the choices, not the dialog.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      onClose();
    }
  };

  const chip = (label: string, pressed: boolean, isDefault: boolean, pick: () => void): ReactNode => (
    <button
      key={label}
      type="button"
      className={mergeClasses(styles.chip, pressed && styles.chipOn)}
      aria-pressed={pressed}
      onClick={pick}
    >
      {label}
      {isDefault && <span className={styles.chipDefault}>default</span>}
    </button>
  );

  let chips: ReactNode[] = [];
  let otherProblem: string | null = null;
  let otherNote = '';
  let applyOther: (() => void) | null = null;

  if (durationKey) {
    const current = effective(config, durationKey, tier);
    const def = serviceDefaults(tier)[durationKey];
    const limits = durationLimits(durationKey, tier);
    // Basic keeps a message 14 days at most: no Never there.
    chips = DURATION_CHOICES[durationKey].filter((c) => limits.never || !isNever(c.value)).map((c) =>
      chip(
        c.label,
        isNever(c.value) ? isNever(current) : isoToMs(c.value) === isoToMs(current),
        isNever(c.value) ? isNever(def) : isoToMs(c.value) === isoToMs(def),
        () => onChange({ [durationKey]: c.value }),
      ),
    );
    const parsed = parseDuration(other);
    if (parsed) {
      otherProblem = durationProblem(limits, parsed);
      if (!otherProblem && !('error' in parsed)) {
        otherNote = parsed.never ? 'never' : `${durationWords(parsed.ms)} · ${parsed.iso}`;
        applyOther = () => onChange({ [durationKey]: parsed.iso });
      }
    }
  } else if (token === 'deliveries') {
    const current = effective(config, 'maxDeliveryCount', tier);
    chips = MAX_DELIVERY_CHOICES.map((n) =>
      chip(String(n), n === current, n === SERVICE_DEFAULTS.maxDeliveryCount, () => onChange({ maxDeliveryCount: n })),
    );
    if (other.trim()) {
      const n = Number(other.trim());
      const [min, max] = MAX_DELIVERY_RANGE;
      if (!Number.isInteger(n) || n < min || n > max) otherProblem = `A whole number from ${min} to ${max}.`;
      else {
        otherNote = deliveries(n);
        applyOther = () => onChange({ maxDeliveryCount: n });
      }
    }
  } else {
    const current = effective(config, 'deadLetteringOnMessageExpiration', tier);
    chips = [
      chip('Dropped', !current, true, () => onChange({ deadLetteringOnMessageExpiration: false })),
      chip('Moved to dead-letter', current, false, () => onChange({ deadLetteringOnMessageExpiration: true })),
    ];
  }

  const hasOther = token !== 'expired';
  return (
    <div id={id} className={styles.pop} role="group" aria-label={TITLES[token]} onKeyDown={onKeyDown}>
      <span className={styles.popTitle}>{TITLES[token]}</span>
      {chips}
      {hasOther && (
        <span className={styles.other}>
          <Input
            className={styles.otherInput}
            size="small"
            value={other}
            placeholder={OTHER_EXAMPLES[token]}
            aria-label={`Other ${TITLES[token].split(' · ')[0].toLowerCase()}`}
            onChange={(_, d) => setOther(d.value)}
            onKeyDown={(e) => {
              // Enter applies this value; it doesn't create the entity.
              if (e.key === 'Enter') {
                e.preventDefault();
                applyOther?.();
              }
            }}
          />
          {otherProblem ? (
            <span className={styles.otherError} role="alert">
              {otherProblem}
            </span>
          ) : otherNote ? (
            <span className={styles.otherNote}>{otherNote} · Enter to use it</span>
          ) : null}
        </span>
      )}
    </div>
  );
}
