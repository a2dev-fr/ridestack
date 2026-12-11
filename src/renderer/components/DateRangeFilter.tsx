import { useState } from 'react';
import {
  Button,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { CalendarLtr16Regular, ChevronDown12Regular, Dismiss16Regular } from '@fluentui/react-icons';
import type { DateRange } from '../../shared/types';
import {
  dateRangePresets,
  describeDateRange,
  hasDateRange,
  shortDateRangeLabel,
  timeZoneLabel,
} from '../../shared/dateRange';
import { useMessageTimeZone } from '../hooks/useSettings';
import { DateRangeFields } from './DateRangeFields';

const useStyles = makeStyles({
  wrap: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
    flexShrink: 0,
  },
  trigger: {
    maxWidth: '300px',
    minWidth: 'auto',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    fontWeight: tokens.fontWeightRegular,
  },
  // A period is set: the pressed look of the design.
  on: {
    backgroundColor: tokens.colorBrandBackground2,
    border: `1px solid ${tokens.colorCompoundBrandStroke}`,
    color: tokens.colorBrandForeground2,
    ':hover': { backgroundColor: tokens.colorBrandBackground2Hover, color: tokens.colorBrandForeground2 },
  },
  surface: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    width: '300px',
  },
  heading: {
    margin: 0,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground2,
  },
  presets: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
  },
  chip: {
    minWidth: 0,
    borderRadius: tokens.borderRadiusCircular,
    fontWeight: tokens.fontWeightRegular,
  },
  hint: {
    margin: 0,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
  },
  actions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '8px',
  },
});

interface Props {
  value: DateRange;
  onChange: (range: DateRange) => void;
}

/** The list's enqueued-date filter: a button showing the period, quick periods and From/To in a popover. */
export function DateRangeFilter({ value, onChange }: Props) {
  const styles = useStyles();
  const zone = useMessageTimeZone();
  const active = hasDateRange(value);
  const [open, setOpen] = useState(false);
  // A partly typed bound isn't in `value` yet: Clear remounts the inputs to drop it.
  const [incomplete, setIncomplete] = useState(false);
  const [fieldsKey, setFieldsKey] = useState(0);
  const clear = (): void => {
    onChange({});
    setFieldsKey((k) => k + 1);
  };

  return (
    <span className={styles.wrap}>
      <Popover
        open={open}
        onOpenChange={(_, d) => setOpen(d.open)}
        positioning="below-start"
        withArrow
        trapFocus
      >
        <PopoverTrigger disableButtonEnhancement>
          <Tooltip content={`Filter by enqueued date (${timeZoneLabel(zone)}). A purge starts from the same period.`} relationship="description">
            <Button
              appearance="subtle"
              icon={<CalendarLtr16Regular />}
              iconPosition="before"
              className={mergeClasses(styles.trigger, active && styles.on)}
              aria-label={active ? `Messages ${describeDateRange(value, zone)}` : undefined}
            >
              {shortDateRangeLabel(value, undefined, zone)}
              <ChevronDown12Regular />
            </Button>
          </Tooltip>
        </PopoverTrigger>
        <PopoverSurface className={styles.surface} aria-label="Enqueued date filter">
          <p className={styles.heading}>Enqueued ({timeZoneLabel(zone)})</p>
          <div className={styles.presets}>
            {dateRangePresets(undefined, zone).map((p) => (
              <Button
                key={p.id}
                size="small"
                className={styles.chip}
                onClick={() => {
                  onChange(p.range);
                  setFieldsKey((k) => k + 1);
                }}
              >
                {p.label}
              </Button>
            ))}
          </div>
          <DateRangeFields
            key={`${zone}:${fieldsKey}`}
            value={value}
            onChange={onChange}
            onIncompleteChange={setIncomplete}
            plainLabels
          />
          <p className={styles.hint}>Bounds are included. A purge on this entity starts from the same period.</p>
          <div className={styles.actions}>
            <Button size="small" disabled={!active && !incomplete} onClick={clear}>
              Clear
            </Button>
            <Button size="small" appearance="primary" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        </PopoverSurface>
      </Popover>
      {active && (
        <Tooltip content="Clear the date filter" relationship="label">
          <Button appearance="subtle" size="small" icon={<Dismiss16Regular />} onClick={clear} />
        </Tooltip>
      )}
    </span>
  );
}
