import { useId } from 'react';
import {
  Button,
  Input,
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Textarea,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { Add16Regular, Dismiss16Regular } from '@fluentui/react-icons';
import { CORRELATION_FIELDS } from '../../../shared/ruleFilters';
import { correlationLine, fieldLabel, filterProblem, type FilterDraft, type FilterKind } from './ruleDraft';

const useStyles = makeStyles({
  box: { display: 'flex', flexDirection: 'column', gap: '10px' },
  kinds: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '28px',
    padding: '0 10px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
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
  form: {
    display: 'grid',
    gridTemplateColumns: '150px minmax(0, 1fr) auto',
    gap: '8px 10px',
    alignItems: 'center',
    padding: '10px 12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontSize: tokens.fontSizeBase300,
  },
  label: { color: tokens.colorNeutralForeground2 },
  wide: { gridColumn: '2 / -1' },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  hint: { gridColumn: '1 / -1', fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  problem: { gridColumn: '1 / -1', fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteDarkOrangeForeground1 },
  plain: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  add: { gridColumn: '2 / -1', justifySelf: 'start' },
});

const KINDS: { kind: FilterKind; label: string }[] = [
  { kind: 'all', label: 'All messages' },
  { kind: 'correlation', label: 'Matching properties' },
  { kind: 'sql', label: 'SQL filter' },
];

interface Props {
  draft: FilterDraft;
  onChange: (draft: FilterDraft) => void;
  /** Names the subscription it filters, for screen readers. */
  label: string;
}

/**
 * Which messages a new subscription takes: all of them (the catch-all
 * $Default), those whose properties match (a correlation filter, the
 * fastest), or a SQL filter with its parameters and an optional action. The
 * rule is created with the subscription, in the same call.
 */
export function FilterEditor({ draft, onChange, label }: Props) {
  const styles = useStyles();
  const id = useId();
  const set = (patch: Partial<FilterDraft>): void => onChange({ ...draft, ...patch });
  const problem = filterProblem(draft);
  const unused = CORRELATION_FIELDS.filter(([k]) => !draft.lines.some((l) => l.field === k));

  return (
    <div className={styles.box}>
      <div className={styles.kinds} role="group" aria-label={`Which messages ${label} takes`}>
        {KINDS.map((k) => (
          <button
            key={k.kind}
            type="button"
            className={mergeClasses(styles.chip, draft.kind === k.kind && styles.chipOn)}
            aria-pressed={draft.kind === k.kind}
            onClick={() => set({ kind: k.kind })}
          >
            {k.label}
          </button>
        ))}
      </div>

      {draft.kind === 'all' && (
        <p className={styles.plain}>Every message sent to the topic: the service’s catch-all rule ($Default). Rules can be added later.</p>
      )}

      {draft.kind === 'correlation' && (
        <div className={styles.form}>
          {draft.lines.map((line) => (
            <Line key={line.id} draft={draft} lineId={line.id} onChange={onChange} />
          ))}
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Button className={styles.add} appearance="transparent" size="small" icon={<Add16Regular />}>
                Add a field
              </Button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                {unused.map(([key, text]) => (
                  <MenuItem key={key} onClick={() => set({ lines: [...draft.lines, correlationLine(key)] })}>
                    {text}
                  </MenuItem>
                ))}
                <MenuItem onClick={() => set({ lines: [...draft.lines, correlationLine('property')] })}>
                  Application property…
                </MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
          <label className={styles.label} htmlFor={`${id}-rule`}>
            Rule name
          </label>
          <Input id={`${id}-rule`} className={styles.wide} size="small" value={draft.ruleName} onChange={(_, d) => set({ ruleName: d.value })} />
          {problem ? (
            <span className={styles.problem}>{problem}</span>
          ) : (
            <span className={styles.hint}>A message matches when every value given is equal (a correlation filter, the fastest kind).</span>
          )}
        </div>
      )}

      {draft.kind === 'sql' && (
        <div className={styles.form}>
          <label className={styles.label} htmlFor={`${id}-sql`}>
            SQL filter
          </label>
          <Textarea
            id={`${id}-sql`}
            className={styles.wide}
            textarea={{ className: styles.mono }}
            rows={2}
            resize="vertical"
            value={draft.sql}
            placeholder="amount > @min AND region = 'eu'"
            onChange={(_, d) => set({ sql: d.value })}
          />
          <label className={styles.label} htmlFor={`${id}-params`}>
            Parameters
          </label>
          <Textarea
            id={`${id}-params`}
            className={styles.wide}
            textarea={{ className: styles.mono }}
            rows={1}
            resize="vertical"
            value={draft.params}
            placeholder="@min = 1000"
            onChange={(_, d) => set({ params: d.value })}
          />
          <label className={styles.label} htmlFor={`${id}-action`}>
            Then set (optional)
          </label>
          <Input
            id={`${id}-action`}
            className={mergeClasses(styles.wide)}
            input={{ className: styles.mono }}
            size="small"
            value={draft.action}
            placeholder="SET sys.Label = 'big'"
            onChange={(_, d) => set({ action: d.value })}
          />
          <label className={styles.label} htmlFor={`${id}-rule`}>
            Rule name
          </label>
          <Input id={`${id}-rule`} className={styles.wide} size="small" value={draft.ruleName} onChange={(_, d) => set({ ruleName: d.value })} />
          {problem ? (
            <span className={styles.problem}>{problem}</span>
          ) : (
            <span className={styles.hint}>
              System properties take sys. (sys.Label, sys.MessageId). The service checks the expression when it creates the rule.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function Line({ draft, lineId, onChange }: { draft: FilterDraft; lineId: number; onChange: (draft: FilterDraft) => void }) {
  const styles = useStyles();
  const id = useId();
  const line = draft.lines.find((l) => l.id === lineId);
  if (!line) return null;
  const update = (patch: Partial<typeof line>): void =>
    onChange({ ...draft, lines: draft.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)) });
  const name = line.field === 'property' ? line.property.trim() || 'the property' : fieldLabel(line.field);
  return (
    <>
      {line.field === 'property' ? (
        <Input
          size="small"
          aria-label="Application property name"
          placeholder="Property name"
          value={line.property}
          onChange={(_, d) => update({ property: d.value })}
        />
      ) : (
        <label className={styles.label} htmlFor={id}>
          {fieldLabel(line.field)}
        </label>
      )}
      <Input
        id={id}
        size="small"
        aria-label={line.field === 'property' ? `Value of ${name}` : undefined}
        placeholder="Value to match"
        value={line.value}
        onChange={(_, d) => update({ value: d.value })}
      />
      <Button
        appearance="subtle"
        size="small"
        icon={<Dismiss16Regular />}
        aria-label={`Remove ${name}`}
        disabled={draft.lines.length === 1}
        onClick={() => onChange({ ...draft, lines: draft.lines.filter((l) => l.id !== lineId) })}
      />
    </>
  );
}
