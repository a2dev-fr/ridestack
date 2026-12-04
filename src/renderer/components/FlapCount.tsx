// Split-flap digits: a count that rolls from one number to the next, each digit flipping in as
// it changes, then settles green (a receipt whose counts came back as expected, a discovery
// finished). Shared by the action receipts and the Entra ID picker. Still without motion.
import { useEffect, useState } from 'react';
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';

/** How long the board takes to roll from one count to the next. */
const ROLL_MS = 900;

const useStyles = makeStyles({
  flaps: { display: 'inline-flex', alignItems: 'center', gap: '2px', flexShrink: 0 },
  // A split-flap digit: a tile with a line across its middle, flipping in when it changes.
  flap: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '16px',
    height: '24px',
    borderRadius: '3px',
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase400,
    fontWeight: tokens.fontWeightSemibold,
    fontVariantNumeric: 'tabular-nums',
    overflow: 'hidden',
    transitionProperty: 'background-color, color, box-shadow',
    transitionDuration: '300ms',
    '::after': {
      content: '""',
      position: 'absolute',
      left: 0,
      right: 0,
      top: '50%',
      height: '1px',
      backgroundColor: tokens.colorNeutralBackground3,
      opacity: 0.7,
    },
  },
  // Two classes, two keyframes: a digit that changes switches class, so its flip plays again.
  flapA: {
    animationName: { from: { transform: 'perspective(60px) rotateX(75deg)', opacity: 0.5 }, to: { transform: 'none', opacity: 1 } },
    animationDuration: '150ms',
    animationTimingFunction: 'ease-out',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  flapB: {
    animationName: { from: { transform: 'perspective(60px) rotateX(76deg)', opacity: 0.5 }, to: { transform: 'none', opacity: 1 } },
    animationDuration: '150ms',
    animationTimingFunction: 'ease-out',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  flapOk: {
    backgroundColor: tokens.colorPaletteGreenBackground1,
    color: tokens.colorPaletteGreenForeground1,
    boxShadow: `inset 0 0 0 1px ${tokens.colorPaletteGreenBorder1}`,
  },
  sep: { width: '4px', textAlign: 'center', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase300 },
});

/** The count shown while the board rolls from `from` to `to` (at once without motion). */
function useRoll(from: number, to: number): number {
  const [reduce] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false);
  const [shown, setShown] = useState<{ to: number; value: number } | null>(null);
  useEffect(() => {
    if (reduce || from === to) return;
    const start = performance.now();
    let frame = 0;
    const step = (now: number): void => {
      const k = Math.min(1, (now - start) / ROLL_MS);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown({ to, value: Math.round(from + (to - from) * eased) });
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [from, to, reduce]);
  if (reduce || from === to) return to;
  return shown?.to === to ? shown.value : from;
}

/**
 * `from` → `to`, rolling; green once `done` and the count shown is `to` and `expected`.
 * `format` writes the count otherwise (Optimize's seconds: 6080 → "6.1").
 */
export function FlapCount({ from, to, expected, done, format }: { from: number; to: number; expected: number; done: boolean; format?: (n: number) => string }) {
  const styles = useStyles();
  const value = useRoll(from, to);
  const text = format ? format(value) : value.toLocaleString();
  // Green only for an action that went to its end and left the count expected.
  const ok = done && value === to && to === expected;
  return (
    <span className={styles.flaps} aria-hidden>
      {text.split('').map((ch, i) => {
        // Keyed from the right: units stay units while the number shrinks.
        const key = text.length - i;
        return /\d/.test(ch) ? (
          <span key={key} className={mergeClasses(styles.flap, Number(ch) % 2 ? styles.flapA : styles.flapB, ok && styles.flapOk)}>
            {ch}
          </span>
        ) : (
          <span key={key} className={styles.sep}>
            {ch}
          </span>
        );
      })}
    </span>
  );
}
