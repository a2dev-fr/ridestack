import { useState } from 'react';
import { Button, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { BookQuestionMark20Regular, Checkmark16Regular, CircleHalfFill16Regular, Info16Regular, Subtract16Regular } from '@fluentui/react-icons';
import type { BrokerCapabilities, BrokerKind } from '../../shared/types';
import { passport, type CapabilityKey } from '../brokers/passport';

const useStyles = makeStyles({
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '16px 20px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow4,
  },
  head: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  title: { flex: '1 1 auto', margin: 0, fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold },
  chips: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '28px',
    padding: '0 10px 0 8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: 'inherit',
    fontSize: tokens.fontSizeBase200,
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover, ...shorthands.borderColor(tokens.colorNeutralStroke1Hover) },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
  },
  ok: { '& svg': { color: tokens.colorPaletteGreenForeground1 } },
  part: { '& svg': { color: tokens.colorCompoundBrandForeground1 } },
  no: { ...shorthands.borderStyle('dashed'), color: tokens.colorNeutralForeground3, '& svg': { color: tokens.colorNeutralForeground3 } },
  pressed: { ...shorthands.borderColor(tokens.colorCompoundBrandStroke), backgroundColor: tokens.colorBrandBackground2 },
  note: { color: tokens.colorNeutralForeground3 },
  explain: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    padding: '10px 12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    '& svg': { flexShrink: 0, marginTop: '2px', color: tokens.colorNeutralForeground3 },
  },
  explainText: { color: tokens.colorNeutralForeground2 },
});

interface Props {
  broker: BrokerKind;
  caps: BrokerCapabilities;
  onGlossary: () => void;
}

/**
 * What can be done on this broker (design D5): one chip per capability, the
 * sentence of the chosen one below. Shown where something is missing.
 */
export function BrokerPassport({ broker, caps, onGlossary }: Props) {
  const styles = useStyles();
  const items = passport(broker, caps);
  // The first one that isn't plainly there is explained to start with.
  const [shown, setShown] = useState<CapabilityKey | null>(() => items.find((i) => i.state !== 'ok')?.key ?? null);
  if (items.every((i) => i.state === 'ok')) return null;
  const current = items.find((i) => i.key === shown);

  return (
    <section className={styles.card} aria-labelledby="passport-title">
      <div className={styles.head}>
        <h2 id="passport-title" className={styles.title}>
          What you can do on this broker
        </h2>
        <Button appearance="transparent" size="small" icon={<BookQuestionMark20Regular />} onClick={onGlossary}>
          Same idea, different words
        </Button>
      </div>
      <div className={styles.chips} role="group" aria-label="Capabilities">
        {items.map((i) => (
          <button
            key={i.key}
            type="button"
            className={mergeClasses(styles.chip, styles[i.state], i.key === shown && styles.pressed)}
            aria-pressed={i.key === shown}
            title={i.state === 'ok' ? 'Available' : i.state === 'part' ? 'On some entities' : 'Not available'}
            onClick={() => setShown(i.key === shown ? null : i.key)}
          >
            {i.state === 'ok' ? <Checkmark16Regular /> : i.state === 'part' ? <CircleHalfFill16Regular /> : <Subtract16Regular />}
            {i.label}
            {i.note && <span className={styles.note}>{i.note}</span>}
          </button>
        ))}
      </div>
      {current && current.text && (
        <div className={styles.explain} aria-live="polite">
          <Info16Regular />
          <span>
            <strong>{current.label}.</strong> <span className={styles.explainText}>{current.text}</span>
          </span>
        </div>
      )}
    </section>
  );
}
