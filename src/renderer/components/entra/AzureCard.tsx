import { Checkbox, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import type { PickerKind } from '../../../shared/azurePicker';
import { BrokerLogo } from '../../brokers/BrokerIdentity';
import type { AccessRead } from './discovery';
import { RolePips } from './RolePips';

const useStyles = makeStyles({
  card: {
    position: 'relative',
    display: 'flex',
    minWidth: 0,
    borderRadius: tokens.borderRadiusLarge,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow2,
    transitionProperty: 'transform, border-color, background-color, box-shadow',
    transitionDuration: '120ms',
    // The cards land as their directory is read.
    animationName: {
      from: { opacity: 0, transform: 'translateY(8px) scale(0.98)' },
      to: { opacity: 1, transform: 'none' },
    },
    animationDuration: '320ms',
    animationTimingFunction: 'cubic-bezier(.2,.8,.2,1)',
    animationFillMode: 'both',
    ':hover': {
      backgroundColor: tokens.colorNeutralBackground1Hover,
      ...shorthands.borderColor(tokens.colorNeutralStroke1Hover),
      transform: 'translateY(-1px)',
      boxShadow: tokens.shadow4,
    },
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none', transitionDuration: '0s', ':hover': { transform: 'none' } },
  },
  saved: { ...shorthands.borderStyle('dashed') },
  on: {
    backgroundColor: tokens.colorBrandBackground2,
    ...shorthands.borderColor(tokens.colorBrandStroke1),
    boxShadow: `inset 0 0 0 1px ${tokens.colorBrandStroke1}`,
    ':hover': { backgroundColor: tokens.colorBrandBackground2Hover, ...shorthands.borderColor(tokens.colorBrandStroke1) },
  },
  typed: { ...shorthands.borderStyle('dashed'), ...shorthands.borderColor(tokens.colorBrandStroke2) },
  body: {
    flexGrow: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '12px 40px 12px 14px',
    border: 'none',
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground1,
    font: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' },
  },
  // No checkbox to make room for.
  noCheck: { paddingRight: '14px' },
  compactBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '12px',
    padding: '6px 40px 6px 10px',
  },
  top: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 },
  compactTop: { flexGrow: 1, flexShrink: 1 },
  logo: {
    flexShrink: 0,
    width: '34px',
    height: '34px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  compactLogo: { width: '26px', height: '26px' },
  text: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  compactText: { flexDirection: 'row', alignItems: 'baseline', gap: '12px' },
  name: {
    fontWeight: tokens.fontWeightSemibold,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  meta: {
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  foot: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginTop: 'auto' },
  compactFoot: { marginTop: 0, flexShrink: 0 },
  savedNote: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, whiteSpace: 'nowrap' },
  check: { position: 'absolute', top: '6px', right: '4px' },
  compactCheck: { top: '50%', transform: 'translateY(-50%)' },
});

interface Props {
  kind: PickerKind;
  name: string;
  meta: string;
  /** Its roles (undefined: not asked yet; null: not read here, but once connected). */
  read: AccessRead | undefined | null;
  /** The label it is saved under, if it is. */
  savedAs?: string;
  /** Typed, not found in the list. */
  typed?: boolean;
  /** Picked (left out: the card opens something instead, the start page's Your Azure). */
  selected?: boolean;
  compact: boolean;
  /** Picks this card alone. */
  onPick: () => void;
  /** Adds it to the selection, or takes it out (several at once). */
  onToggle?: () => void;
  /** Its element, to read its roles once it shows. */
  seenRef?: (el: HTMLElement | null) => void;
}

/** A namespace or storage account the account sees: its kind, where it is, and the keys its roles give. */
export function AzureCard({ kind, name, meta, read, savedAs, typed, selected, compact, onPick, onToggle, seenRef }: Props) {
  const styles = useStyles();
  return (
    <div
      ref={seenRef}
      className={mergeClasses(styles.card, savedAs !== undefined && styles.saved, typed && styles.typed, selected && styles.on)}
    >
      <button
        type="button"
        className={mergeClasses(styles.body, compact && styles.compactBody, !onToggle && styles.noCheck)}
        aria-pressed={selected}
        title={savedAs !== undefined ? `Saved as ${savedAs}` : undefined}
        onClick={onPick}
      >
        <span className={mergeClasses(styles.top, compact && styles.compactTop)}>
          <span className={mergeClasses(styles.logo, compact && styles.compactLogo)}>
            <BrokerLogo broker={kind} size={compact ? 16 : 20} />
          </span>
          <span className={mergeClasses(styles.text, compact && styles.compactText)}>
            <span className={styles.name}>{name}</span>
            <span className={styles.meta}>{meta}</span>
          </span>
        </span>
        <span className={mergeClasses(styles.foot, compact && styles.compactFoot)}>
          {read !== null && <RolePips kind={kind} read={read} compact={compact} />}
          {savedAs !== undefined && <span className={styles.savedNote}>Saved</span>}
        </span>
      </button>
      {onToggle && (
        <Checkbox
          className={mergeClasses(styles.check, compact && styles.compactCheck)}
          checked={selected}
          aria-label={selected ? `Take ${name} out of the selection` : `Add ${name} to the selection`}
          title="Pick several to add them at once"
          onChange={onToggle}
        />
      )}
    </div>
  );
}
