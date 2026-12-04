import { useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Radio,
  RadioGroup,
  Spinner,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { Delete16Regular } from '@fluentui/react-icons';
import type { DateRange, EntityKind } from '../../shared/types';
import { useBrokerInfo, useBrokerUi, useCapabilities } from '../hooks/useBrokerInfo';
import { whyNot } from '../brokers/passport';
import {
  dateRangePresets,
  describeDateRange,
  hasDateRange,
  isInvertedRange,
  timeZoneLabel,
} from '../../shared/dateRange';
import { useMessageTimeZone } from '../hooks/useSettings';
import { DateRangeFields } from './DateRangeFields';
import { useNameConfirmation } from './NameConfirmation';

const useStyles = makeStyles({
  content: { display: 'flex', flexDirection: 'column', gap: '16px' },
  body: { margin: 0 },
  legend: {
    marginBottom: '8px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground2,
  },
  options: { display: 'flex', flexDirection: 'column', gap: '8px' },
  // The design's option cards: bordered, the chosen one in the accent.
  option: {
    alignItems: 'flex-start',
    alignSelf: 'stretch',
    margin: 0,
    padding: '4px 8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    ':hover': {
      backgroundColor: tokens.colorNeutralBackground1Hover,
      border: `1px solid ${tokens.colorNeutralStroke1Hover}`,
    },
  },
  optionOn: {
    backgroundColor: tokens.colorBrandBackground2,
    border: `1px solid ${tokens.colorCompoundBrandStroke}`,
    ':hover': { backgroundColor: tokens.colorBrandBackground2, border: `1px solid ${tokens.colorCompoundBrandStroke}` },
  },
  optionLabel: { display: 'flex', flexDirection: 'column' },
  optionHint: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  count: { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular, fontVariantNumeric: 'tabular-nums' },
  period: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  quick: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' },
  quickLabel: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  chip: { minWidth: 0, borderRadius: tokens.borderRadiusCircular, fontWeight: tokens.fontWeightRegular },
  spacer: { flex: 1 },
  hint: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  periodNote: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  note: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  danger: {
    backgroundColor: tokens.colorPaletteRedBackground3,
    color: tokens.colorNeutralForegroundOnBrand,
    ':hover': { backgroundColor: tokens.colorPaletteRedForeground1, color: tokens.colorNeutralForegroundOnBrand },
    ':hover:active': { backgroundColor: tokens.colorPaletteRedForeground1, color: tokens.colorNeutralForegroundOnBrand },
  },
});

export interface PurgeRequest {
  /** The entity as shown: "orders", "topic/subscription". */
  label: string;
  /** The entity's own name, typed to confirm on environments that ask for it. */
  name?: string;
  deadLetter: boolean;
  /** With `deadLetter`: the transfer dead-letter queue (Service Bus). */
  transfer?: boolean;
  /** Messages there according to the entity's counts. */
  count?: number;
  /** Pre-fills the period (the entity's list filter). */
  range?: DateRange;
  /** What is purged ("queue", "subscription"), for the texts. */
  kind?: EntityKind;
}

interface Props {
  request: PurgeRequest | null;
  purging: boolean;
  /** Another purge or bulk action is running: this one can't start until it ends. */
  blocked?: boolean;
  onCancel: () => void;
  /** Called with the period as set in the dialog; empty means "everything". */
  onConfirm: (range: DateRange) => void;
}

type Scope = 'all' | 'period';

export function PurgeConfirmDialog({ request, purging, blocked, onCancel, onConfirm }: Props) {
  const styles = useStyles();
  const brokerUi = useBrokerUi();
  const zone = useMessageTimeZone();
  const caps = useCapabilities();
  const brokerKind = useBrokerInfo()?.broker;
  // Purging a period needs the broker's support (by the time each message arrived, or was sent).
  const byDate = caps.purge.byDate;
  const dateWord = caps.enqueuedTime === 'sender' ? 'sent' : 'enqueued';
  // An incomplete date field must be fixed or cleared before confirming a purge.
  const [incomplete, setIncomplete] = useState(false);
  // Scope and period are editable here; they start from the request each
  // time the dialog opens for a new one.
  const [edit, setEdit] = useState<{ request: PurgeRequest | null; scope: Scope; range: DateRange }>({
    request: null,
    scope: 'all',
    range: {},
  });
  // Remounts the date inputs (a new request, a quick period, Clear), dropping partly typed digits.
  const [fieldsKey, setFieldsKey] = useState(0);
  let { scope, range } = edit;
  if (edit.request !== request) {
    range = byDate ? (request?.range ?? {}) : {};
    scope = hasDateRange(range) ? 'period' : 'all';
    setEdit({ request, scope, range });
    setFieldsKey((k) => k + 1);
    setIncomplete(false);
  }
  const setRange = (next: DateRange): void => setEdit({ request, scope, range: next });
  const setScope = (next: Scope): void => setEdit({ request, scope: next, range });
  const typing = useNameConfirmation(request?.name ?? request?.label, request !== null);

  const period = scope === 'period';
  const filtered = period && hasDateRange(range);
  const inverted = filtered && isInvertedRange(range);
  const what = request?.deadLetter ? (request.transfer ? 'transfer dead-letter messages' : 'dead-letter messages') : 'messages';
  const fromList = period && hasDateRange(request?.range) && range === request?.range;
  const count = request?.count;
  const countText = count?.toLocaleString('en-US');
  const disabled =
    purging ||
    (period && (!filtered || inverted || incomplete)) ||
    (!period && count === 0) ||
    (!!blocked && !purging) ||
    !typing.satisfied;
  const title = period
    ? `Purge ${what} from a period?`
    : countText !== undefined
      ? count === 1
        ? `Purge the only ${what.replace(/s$/, '')}?`
        : `Purge all ${countText} ${what}?`
      : `Purge all ${what}?`;
  const periodNote = !filtered
    ? 'Set at least one bound, or choose all messages.'
    : inverted
      ? ''
      : `Deletes the ${what} ${describeDateRange(range, zone)}, bounds included.`;

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(_, d) => {
        if (!d.open) onCancel();
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent className={styles.content}>
            {typing.bar}
            <p className={styles.body}>
              From {request?.label}. Purged messages cannot be recovered.
            </p>
            <div>
              <div className={styles.legend} id="purge-scope">
                Which messages
              </div>
              <RadioGroup
                aria-labelledby="purge-scope"
                className={styles.options}
                value={scope}
                onChange={(_, d) => setScope(d.value as Scope)}
                disabled={purging}
              >
                <Radio
                  className={mergeClasses(styles.option, !period && styles.optionOn)}
                  value="all"
                  label={
                    <span className={styles.optionLabel}>
                      <span>
                        <strong>All {what}</strong>
                        {countText !== undefined && <span className={styles.count}> · {countText}</span>}
                      </span>
                      <span className={styles.optionHint}>
                        {hasDateRange(request?.range)
                          ? 'Ignores the date filter set on the list.'
                          : `Everything in the ${request?.deadLetter ? (request.transfer ? 'transfer dead-letter queue' : 'dead-letter queue') : (request?.kind ?? 'queue')}.`}
                      </span>
                    </span>
                  }
                />
                {/* Shown even where the broker can't: greyed out, with its reason (design D19). */}
                <Radio
                  className={mergeClasses(styles.option, period && styles.optionOn)}
                  value="period"
                  disabled={!byDate}
                  label={
                    <span className={styles.optionLabel}>
                      <strong>Only a period</strong>
                      <span className={styles.optionHint}>
                        {byDate
                          ? `By ${dateWord} date (${timeZoneLabel(zone)}). Messages outside the period are kept.`
                          : whyNot(brokerKind, 'purgePeriod', caps)}
                      </span>
                    </span>
                  }
                />
              </RadioGroup>
            </div>

            {period && (
              <div className={styles.period}>
                <div className={styles.quick}>
                  <span className={styles.quickLabel}>Quick:</span>
                  {dateRangePresets(undefined, zone).map((p) => (
                    <Button
                      key={p.id}
                      size="small"
                      className={styles.chip}
                      disabled={purging}
                      onClick={() => {
                        setRange(p.range);
                        setFieldsKey((k) => k + 1);
                      }}
                    >
                      {p.label}
                    </Button>
                  ))}
                  <span className={styles.spacer} />
                  <Button
                    size="small"
                    appearance="subtle"
                    disabled={(!hasDateRange(range) && !incomplete) || purging}
                    onClick={() => {
                      setRange({});
                      // Remount to clear partly typed digits too.
                      setFieldsKey((k) => k + 1);
                    }}
                  >
                    Clear
                  </Button>
                </div>
                <DateRangeFields
                  key={`${zone}:${fieldsKey}`}
                  value={range}
                  onChange={setRange}
                  disabled={purging}
                  layout="horizontal"
                  onIncompleteChange={setIncomplete}
                />
                {periodNote && <p className={styles.periodNote}>{periodNote}</p>}
                {fromList && <p className={styles.hint}>Pre-filled from the date filter of the list. Bounds are included.</p>}
              </div>
            )}

            {filtered && !inverted && !request?.deadLetter && brokerUi.datePurgeNote && (
              <p className={styles.note}>{brokerUi.datePurgeNote}</p>
            )}
            {blocked && !purging && (
              <p className={styles.note}>
                A purge or bulk action is already running on this connection: wait for it to end, or
                cancel it from the status bar.
              </p>
            )}
            {typing.field}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onCancel} disabled={purging}>
              Cancel
            </Button>
            <Button
              appearance="primary"
              // Red only while it can be pressed: disabled keeps the neutral look.
              className={disabled ? undefined : styles.danger}
              onClick={() => onConfirm(period ? range : {})}
              disabled={disabled}
              icon={purging ? <Spinner size="tiny" /> : <Delete16Regular />}
            >
              {purging ? 'Purging…' : period ? 'Purge the period' : countText !== undefined ? `Purge ${countText}` : 'Purge'}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
