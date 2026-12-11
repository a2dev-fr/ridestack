// Excel-style column header filter and sort popover shared by SqlDataTab and SqlResultGrid.
import { useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  Dropdown,
  Input,
  Option,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowDown12Regular,
  ArrowUp12Regular,
  Braces16Regular,
  Dismiss12Regular,
  Filter12Filled,
  Filter12Regular,
  Search16Regular,
} from '@fluentui/react-icons';
import type { SqlValue } from '../../../shared/types';
import { collectDistinctValues, type DistinctValueItem, type GridCondition, type GridFilterOp } from './resultFilter';

const useStyles = makeStyles({
  trigger: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    width: '18px',
    height: '18px',
    padding: 0,
    border: 'none',
    borderRadius: tokens.borderRadiusSmall,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground3,
    cursor: 'pointer',
    opacity: 0.65,
    ':hover': {
      opacity: 1,
      backgroundColor: tokens.colorSubtleBackgroundHover,
      color: tokens.colorNeutralForeground1,
    },
    ':focus-visible': {
      opacity: 1,
      outline: `2px solid ${tokens.colorStrokeFocus2}`,
      outlineOffset: '1px',
    },
  },
  triggerActive: {
    opacity: 1,
    color: tokens.colorBrandForeground1,
    backgroundColor: tokens.colorBrandBackground2,
    ':hover': {
      color: tokens.colorBrandForeground1,
      backgroundColor: tokens.colorBrandBackground2Hover,
    },
  },
  surface: {
    width: '276px',
    padding: '10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  sortRow: {
    display: 'flex',
    gap: '4px',
    flexWrap: 'wrap',
  },
  sortBtn: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'flex-start',
    fontWeight: tokens.fontWeightRegular,
  },
  sortOn: {
    fontWeight: tokens.fontWeightSemibold,
    backgroundColor: tokens.colorNeutralBackground1Selected,
  },
  divider: {
    height: '1px',
    backgroundColor: tokens.colorNeutralStroke2,
  },
  sectionLabel: {
    fontSize: '11px',
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground3,
    textTransform: 'uppercase',
    letterSpacing: '0.03em',
  },
  ruleRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: '5px',
  },
  ruleInputs: {
    display: 'flex',
    gap: '4px',
    alignItems: 'center',
  },
  ruleOp: {
    minWidth: 0,
    width: '100%',
  },
  ruleVal: {
    flex: 1,
    minWidth: 0,
  },
  chips: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '4px',
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    padding: '1px 4px 1px 7px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
    fontSize: '11.5px',
    maxWidth: '100%',
    overflow: 'hidden',
  },
  chipText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  list: {
    maxHeight: '176px',
    overflowY: 'auto',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: '3px 4px',
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
  },
  itemRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    minHeight: '24px',
    paddingRight: '4px',
  },
  itemCheck: {
    flex: 1,
    minWidth: 0,
    '& > label': {
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    },
  },
  nullText: {
    fontStyle: 'italic',
    color: tokens.colorNeutralForeground3,
  },
  count: {
    fontSize: '11px',
    color: tokens.colorNeutralForeground3,
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
  },
  muted: {
    fontSize: '11px',
    color: tokens.colorNeutralForeground3,
    padding: '4px 6px',
  },
  foot: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    paddingTop: '2px',
  },
  spacer: { flex: 1 },
});

const DEFAULT_OP_LABELS: Record<GridFilterOp, string> = {
  contains: 'contains',
  startsWith: 'starts with',
  is: 'equals',
  isNot: 'does not equal',
  gt: 'greater than',
  gte: 'greater or equal',
  lt: 'less than',
  lte: 'less or equal',
  isNull: 'is NULL',
  isNotNull: 'is not NULL',
};

const ALL_OPS: readonly GridFilterOp[] = ['contains', 'startsWith', 'is', 'isNot', 'gt', 'gte', 'lt', 'lte', 'isNull', 'isNotNull'];

export interface ActiveRuleSummary {
  id: string;
  text: string;
  onRemove: () => void;
}

interface Props {
  column: string;
  numeric: boolean;
  /** The column's values in the current grid/page: read when the popover opens, never before (a grid has hundreds of these). */
  getValues: () => readonly SqlValue[];
  /** Current sort direction on this column, if sorted. */
  sortDir: 'asc' | 'desc' | null;
  onSort: (dir: 'asc' | 'desc' | null) => void;
  /** Whether any filter is currently active on this column. */
  filtered: boolean;
  /** Pre-selected keys from an existing checklist filter, if any: read when the popover opens. */
  getSelectedKeys?: (values: readonly SqlValue[]) => ReadonlySet<string> | undefined;
  /** Active condition chips shown inside the popover (optional). */
  activeRules?: readonly ActiveRuleSummary[];
  /** Operator choices and labels (defaults to standard Excel operators). */
  ops?: readonly GridFilterOp[];
  opLabel?: (op: GridFilterOp) => string;
  /** Applies a rule condition (e.g. contains, >, is NULL). */
  onApplyRule: (cond: GridCondition) => void;
  /** Applies the distinct-value checklist (`keys` is the checked subset of `items`). */
  onApplyValues: (allItems: readonly { key: string; value: SqlValue }[], checkedKeys: ReadonlySet<string>) => void;
  /** Clears all filters on this column. */
  onClearFilter: () => void;
  onBuildJson?: () => void;
  /** Whether the column holds JSON documents, so that Build JSON query shows (read when the popover opens; absent: it shows). */
  canBuildJson?: (values: readonly SqlValue[]) => boolean;
}

const NO_ITEMS: { items: DistinctValueItem[]; truncated: boolean; json: boolean } = { items: [], truncated: false, json: false };

export function ColumnFilterPopover({
  column,
  numeric,
  getValues,
  sortDir,
  onSort,
  filtered,
  getSelectedKeys,
  activeRules,
  ops = ALL_OPS,
  opLabel = (op) => DEFAULT_OP_LABELS[op],
  onApplyRule,
  onApplyValues,
  onClearFilter,
  onBuildJson,
  canBuildJson,
}: Props) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [op, setOp] = useState<GridFilterOp>(ops.includes('contains') ? 'contains' : ops[0]);
  const [ruleValue, setRuleValue] = useState('');

  // The distinct values, read when the popover opens (it lists the values the grid holds at that moment).
  const [{ items, truncated, json }, setDistinct] = useState(NO_ITEMS);

  // Local checklist state initialized each time the popover opens.
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const handleOpenChange = (nextOpen: boolean): void => {
    if (nextOpen) {
      const values = getValues();
      const distinct = collectDistinctValues(values, numeric);
      setDistinct({ ...distinct, json: !!onBuildJson && (canBuildJson ? canBuildJson(values) : true) });
      setSearch('');
      setRuleValue('');
      setOp(ops.includes('contains') ? 'contains' : ops[0]);
      const selected = getSelectedKeys?.(values);
      setChecked(selected ? new Set(selected) : new Set(distinct.items.map((x) => x.key)));
    } else {
      setDistinct(NO_ITEMS);
    }
    setOpen(nextOpen);
  };

  const visibleItems = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) => item.label.toLowerCase().includes(needle));
  }, [items, search]);

  const allVisibleChecked = visibleItems.length > 0 && visibleItems.every((x) => checked.has(x.key));
  const someVisibleChecked = visibleItems.some((x) => checked.has(x.key));
  const selectAllState: boolean | 'mixed' = allVisibleChecked ? true : someVisibleChecked ? 'mixed' : false;

  const toggleAllVisible = (want: boolean): void => {
    setChecked((prev) => {
      const next = new Set(prev);
      for (const item of visibleItems) {
        if (want) next.add(item.key);
        else next.delete(item.key);
      }
      return next;
    });
  };

  const needsRuleValue = op !== 'isNull' && op !== 'isNotNull';
  const applyRule = (): void => {
    if (needsRuleValue && !ruleValue) return;
    onApplyRule(needsRuleValue ? { op, value: ruleValue } : { op });
    setOpen(false);
  };

  const applyChecklist = (): void => {
    onApplyValues(items, checked);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={(_, d) => handleOpenChange(d.open)} positioning="below-end" trapFocus>
      <PopoverTrigger disableButtonEnhancement>
        <button
          type="button"
          className={mergeClasses(styles.trigger, filtered && styles.triggerActive)}
          aria-label={`Filter ${column}`}
          title={filtered ? `Filtered on ${column} · click to edit` : `Filter & sort ${column}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {filtered ? <Filter12Filled /> : <Filter12Regular />}
        </button>
      </PopoverTrigger>
      <PopoverSurface
        className={styles.surface}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.sortRow}>
          <Button
            size="small"
            appearance="subtle"
            className={mergeClasses(styles.sortBtn, sortDir === 'asc' && styles.sortOn)}
            icon={<ArrowUp12Regular />}
            onClick={() => {
              onSort(sortDir === 'asc' ? null : 'asc');
              setOpen(false);
            }}
          >
            {numeric ? 'Smallest → Largest' : 'A → Z'}
          </Button>
          <Button
            size="small"
            appearance="subtle"
            className={mergeClasses(styles.sortBtn, sortDir === 'desc' && styles.sortOn)}
            icon={<ArrowDown12Regular />}
            onClick={() => {
              onSort(sortDir === 'desc' ? null : 'desc');
              setOpen(false);
            }}
          >
            {numeric ? 'Largest → Smallest' : 'Z → A'}
          </Button>
        </div>

        {onBuildJson && json && (
          <Button size="small" appearance="subtle" icon={<Braces16Regular />} onClick={() => { setOpen(false); onBuildJson(); }}>
            Build JSON query
          </Button>
        )}
        <div className={styles.divider} />

        {activeRules && activeRules.length > 0 && (
          <div className={styles.chips}>
            {activeRules.map((r) => (
              <span key={r.id} className={styles.chip} title={r.text}>
                <span className={styles.chipText}>{r.text}</span>
                <Button
                  size="small"
                  appearance="transparent"
                  style={{ minWidth: '16px', height: '16px', padding: 0 }}
                  icon={<Dismiss12Regular />}
                  aria-label={`Remove ${r.text}`}
                  onClick={r.onRemove}
                />
              </span>
            ))}
          </div>
        )}

        <div className={styles.ruleRow}>
          <span className={styles.sectionLabel}>Filter by rule</span>
          <Dropdown
            size="small"
            className={styles.ruleOp}
            value={opLabel(op)}
            selectedOptions={[op]}
            onOptionSelect={(_, d) => setOp((d.optionValue as GridFilterOp) ?? ops[0])}
            aria-label="Filter operator"
          >
            {ops.map((o) => (
              <Option key={o} value={o} text={opLabel(o)}>
                {opLabel(o)}
              </Option>
            ))}
          </Dropdown>
          <div className={styles.ruleInputs}>
            {needsRuleValue && (
              <Input
                size="small"
                className={styles.ruleVal}
                placeholder="Value…"
                value={ruleValue}
                onChange={(_, d) => setRuleValue(d.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyRule();
                  }
                }}
                aria-label="Filter value"
              />
            )}
            <Button
              size="small"
              appearance="secondary"
              disabled={needsRuleValue && !ruleValue}
              onClick={applyRule}
            >
              Apply rule
            </Button>
          </div>
        </div>

        <div className={styles.divider} />

        <span className={styles.sectionLabel}>Values</span>
        <Input
          size="small"
          contentBefore={<Search16Regular />}
          placeholder="Search values…"
          value={search}
          onChange={(_, d) => setSearch(d.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && items.length > 0 && checked.size > 0) {
              e.preventDefault();
              applyChecklist();
            }
          }}
          aria-label={`Search values in ${column}`}
        />
        <div className={styles.list}>
          {items.length === 0 ? (
            <span className={styles.muted}>No values loaded</span>
          ) : (
            <>
              <div className={styles.itemRow}>
                <Checkbox
                  size="medium"
                  className={styles.itemCheck}
                  label={search.trim() ? '(Select all matching)' : '(Select All)'}
                  checked={selectAllState}
                  onChange={(_, d) => toggleAllVisible(d.checked === true)}
                />
              </div>
              {visibleItems.map((item) => (
                <div key={item.key} className={styles.itemRow}>
                  <Checkbox
                    size="medium"
                    className={styles.itemCheck}
                    label={item.value === null ? <span className={styles.nullText}>NULL</span> : item.label}
                    title={item.label}
                    checked={checked.has(item.key)}
                    onChange={(_, d) =>
                      setChecked((prev) => {
                        const next = new Set(prev);
                        if (d.checked) next.add(item.key);
                        else next.delete(item.key);
                        return next;
                      })
                    }
                  />
                  <span className={styles.count}>{item.count.toLocaleString('en-US')}</span>
                </div>
              ))}
              {visibleItems.length === 0 && <span className={styles.muted}>No matching value</span>}
              {truncated && <span className={styles.muted}>Showing first {items.length} distinct values</span>}
            </>
          )}
        </div>

        <div className={styles.foot}>
          <Button
            size="small"
            appearance="subtle"
            disabled={!filtered}
            onClick={() => {
              onClearFilter();
              setOpen(false);
            }}
          >
            Clear
          </Button>
          <span className={styles.spacer} />
          <Button size="small" appearance="subtle" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            size="small"
            appearance="primary"
            disabled={items.length === 0 || checked.size === 0}
            onClick={applyChecklist}
          >
            OK
          </Button>
        </div>
      </PopoverSurface>
    </Popover>
  );
}
