import { useEffect, useState, type SyntheticEvent } from 'react';
import { Field, Input, makeStyles } from '@fluentui/react-components';
import type { DateRange } from '../../shared/types';
import { boundFromInput, dateTimeInput, isInvertedRange, timeZoneLabel } from '../../shared/dateRange';
import { useMessageTimeZone } from '../hooks/useSettings';

const useStyles = makeStyles({
  vertical: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  horizontal: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '12px',
    alignItems: 'start',
  },
});

const INCOMPLETE = 'Incomplete: fill in every part (seconds too), or clear it.';

interface Props {
  value: DateRange;
  onChange: (range: DateRange) => void;
  disabled?: boolean;
  layout?: 'vertical' | 'horizontal';
  /** Whether a draft bound is incomplete or invalid, so a purge can wait for a correction. */
  onIncompleteChange?: (incomplete: boolean) => void;
  /** Without a time zone suffix when the heading above already says it. */
  plainLabels?: boolean;
}

/** "From (UTC)" / "To (UTC)" inputs editing an enqueued-date range. */
export function DateRangeFields({
  value,
  onChange,
  disabled,
  layout = 'vertical',
  onIncompleteChange,
  plainLabels,
}: Props) {
  const styles = useStyles();
  const zone = useMessageTimeZone();
  const inverted = isInvertedRange(value);
  const [partial, setPartial] = useState({ from: false, to: false });
  const [invalid, setInvalid] = useState<Partial<Record<'from' | 'to', string>>>({});

  useEffect(() => {
    onIncompleteChange?.(partial.from || partial.to || !!invalid.from || !!invalid.to);
  }, [partial, invalid, onIncompleteChange]);

  // A partly typed datetime-local reports value "" and validity.badInput.
  // Typing into one of its segments may not fire a change event (the value
  // stays ""), so check on every key and on blur too.
  const track = (which: 'from' | 'to') => (e: SyntheticEvent<HTMLInputElement>) => {
    const bad = e.currentTarget.validity.badInput;
    setPartial((prev) => (prev[which] === bad ? prev : { ...prev, [which]: bad }));
  };

  const field = (which: 'from' | 'to', label: string) => {
    const error = partial[which] ? INCOMPLETE
      : invalid[which] ? 'This time does not exist in the selected time zone.'
      : which === 'to' && inverted ? '“To” is before “From”.' : undefined;
    return (
      <Field label={label} size="small" validationState={error ? 'error' : 'none'} validationMessage={error}>
        <Input
          size="small"
          type="datetime-local"
          step={1}
          disabled={disabled}
          value={invalid[which] ?? dateTimeInput(value[which], zone)}
          onChange={(e, d) => {
            track(which)(e);
            const bound = boundFromInput(d.value, which, zone);
            const invalidTime = d.value && !bound ? d.value : undefined;
            setInvalid((prev) => ({ ...prev, [which]: invalidTime }));
            if (!invalidTime && !e.currentTarget.validity.badInput) onChange({ ...value, [which]: bound });
          }}
          onKeyUp={track(which)}
          onBlur={track(which)}
        />
      </Field>
    );
  };

  return (
    <div className={layout === 'horizontal' ? styles.horizontal : styles.vertical}>
      {field('from', plainLabels ? 'From' : `From (${timeZoneLabel(zone)})`)}
      {field('to', plainLabels ? 'To' : `To (${timeZoneLabel(zone)})`)}
    </div>
  );
}
