import { Button, Input, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { Add16Regular, Dismiss16Regular, Filter12Regular, Warning16Regular } from '@fluentui/react-icons';
import { EntityIcon } from '../../components/EntityIcon';
import { FilterEditor } from './FilterEditor';
import { checkName } from './entitySettings';
import { emptyFilter, filterProblem, filterSummary, type FilterDraft } from './ruleDraft';

const useStyles = makeStyles({
  list: { display: 'flex', flexDirection: 'column', gap: '6px' },
  row: {
    display: 'grid',
    gridTemplateColumns: '20px minmax(0, 1fr) auto 28px',
    alignItems: 'center',
    gap: '8px',
    padding: '6px 6px 6px 10px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  rowOpen: { ...shorthands.borderColor(tokens.colorCompoundBrandStroke) },
  icon: { color: tokens.colorNeutralForeground3 },
  filter: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    maxWidth: '260px',
    height: '28px',
    padding: '0 10px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover, color: tokens.colorNeutralForeground1 },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
  },
  filterSet: { ...shorthands.borderColor(tokens.colorCompoundBrandStroke), color: tokens.colorBrandForeground1 },
  filterBad: { ...shorthands.borderColor(tokens.colorPaletteDarkOrangeBorder1), color: tokens.colorPaletteDarkOrangeForeground1 },
  editor: { margin: '0 0 6px 28px' },
  nameError: { gridColumn: '2 / -1', fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteRedForeground1 },
  warn: {
    display: 'grid',
    gridTemplateColumns: '16px minmax(0, 1fr)',
    gap: '8px',
    padding: '8px 10px',
    border: `1px solid ${tokens.colorPaletteDarkOrangeBorder1}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteDarkOrangeBackground1,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
  },
  warnIcon: { color: tokens.colorPaletteDarkOrangeForeground1 },
  add: { alignSelf: 'flex-start' },
});

/** A subscription to create with a new topic. */
export interface SubscriptionDraft {
  key: number;
  name: string;
  filter: FilterDraft;
}

let nextKey = 1;

/** The subscriptions offered with a new topic: one taking every message. */
export function defaultSubscriptions(): SubscriptionDraft[] {
  return [{ key: nextKey++, name: 'all', filter: emptyFilter() }];
}

/** Why a topic's subscriptions can't be created as they are, or null. */
export function subscriptionsProblem(subs: SubscriptionDraft[]): string | null {
  for (const s of subs) {
    const c = checkName('subscription', s.name.trim(), []);
    if (c.state !== 'ok') return `Subscription ${s.name.trim() || '(no name)'}: ${c.text}`;
    if (subs.some((o) => o !== s && o.name.trim().toLowerCase() === s.name.trim().toLowerCase())) {
      return `Two subscriptions are named ${s.name.trim()}.`;
    }
    const p = filterProblem(s.filter);
    if (p) return `Subscription ${s.name.trim()}: ${p}`;
  }
  return null;
}

const SUGGESTED = ['all', 'billing', 'audit', 'archive', 'notifications'];

interface Props {
  topicName: string;
  subs: SubscriptionDraft[];
  onChange: (subs: SubscriptionDraft[]) => void;
  /** The row whose filter is open. */
  openKey: number | null;
  onOpenKey: (key: number | null) => void;
}

/**
 * A new topic's subscriptions, created with it, each with the rule it starts
 * with. Without one, every message sent to the topic is dropped: it says so.
 */
export function SubscriptionsSection({ topicName, subs, onChange, openKey, onOpenKey }: Props) {
  const styles = useStyles();
  const update = (key: number, patch: Partial<SubscriptionDraft>): void =>
    onChange(subs.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const add = (): void => {
    const name = SUGGESTED.find((n) => !subs.some((s) => s.name.trim().toLowerCase() === n)) ?? `subscription-${subs.length + 1}`;
    const draft = { key: nextKey++, name, filter: emptyFilter() };
    onChange([...subs, draft]);
    onOpenKey(draft.key);
  };

  return (
    <div className={styles.list}>
      {subs.map((s) => {
        const check = checkName('subscription', s.name.trim(), []);
        const twin = subs.some((o) => o !== s && o.name.trim().toLowerCase() === s.name.trim().toLowerCase());
        const problem = filterProblem(s.filter);
        const open = openKey === s.key;
        const label = s.name.trim() || 'this subscription';
        return (
          <div key={s.key}>
            <div className={mergeClasses(styles.row, open && styles.rowOpen)}>
              <EntityIcon kind="subscription" className={styles.icon} />
              <Input
                size="small"
                aria-label="Subscription name"
                value={s.name}
                onChange={(_, d) => update(s.key, { name: d.value })}
              />
              <button
                type="button"
                className={mergeClasses(styles.filter, s.filter.kind !== 'all' && styles.filterSet, !!problem && styles.filterBad)}
                aria-expanded={open}
                title={`Which messages ${label} takes`}
                onClick={() => onOpenKey(open ? null : s.key)}
              >
                <Filter12Regular />
                {filterSummary(s.filter)}
              </button>
              <Button
                appearance="subtle"
                size="small"
                icon={<Dismiss16Regular />}
                aria-label={`Remove ${label}`}
                onClick={() => {
                  onChange(subs.filter((o) => o.key !== s.key));
                  if (open) onOpenKey(null);
                }}
              />
              {(check.state === 'invalid' || check.state === 'empty' || twin) && (
                <span className={styles.nameError}>
                  {twin ? `Another subscription is named ${s.name.trim()}.` : check.state === 'empty' ? 'Name it.' : check.text}
                </span>
              )}
            </div>
            {open && (
              <div className={styles.editor}>
                <FilterEditor label={label} draft={s.filter} onChange={(filter) => update(s.key, { filter })} />
              </div>
            )}
          </div>
        );
      })}
      {subs.length === 0 && (
        <div className={styles.warn} role="status">
          <Warning16Regular className={styles.warnIcon} />
          <span>
            Without a subscription, every message sent to <b>{topicName || 'the topic'}</b> is dropped. You can still create
            it and add them later.
          </span>
        </div>
      )}
      <Button className={styles.add} appearance="subtle" size="small" icon={<Add16Regular />} onClick={add}>
        Add a subscription
      </Button>
    </div>
  );
}
