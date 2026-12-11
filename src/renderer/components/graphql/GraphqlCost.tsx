// The cost gauge on the ticket and its stalactites (design canvas « Ridestack — Module GraphQL »,
// decisions 11A and 3A, lot ②): before the run, the depth and the worst number of objects
// (shared/gqlCost.ts), as a three-bar gauge; a click opens the stalactites, an icicle of the
// operation where the width of each branch is what it brings back, row by row; Escape closes them.
// A list without first counts as 1, and the gauge says so. The palette's first four slots, by
// branch; with reduced motion nothing moves.
import { useEffect, useMemo, useRef } from 'react';
import { Button, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ChevronDown12Regular, ChevronUp12Regular, Dismiss16Regular } from '@fluentui/react-icons';
import { costStory, gaugeText, icicle, type CostEstimate } from '../../../shared/gqlCost';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';

/** The categorical palette's first four slots (dataviz reference), light and dark: those of the SQL charts. */
const SLOTS = {
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100'],
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500'],
} as const;

const useStyles = makeStyles({
  gaugeBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '22px',
    padding: '0 8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusCircular,
    background: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground2,
    fontSize: '11px',
    fontVariantNumeric: 'tabular-nums',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
  },
  bars: { display: 'inline-flex', alignItems: 'flex-end', gap: '2px', height: '10px' },
  bar: { width: '3px', borderRadius: '1px', backgroundColor: tokens.colorNeutralStroke1 },
  barOn: { backgroundColor: tokens.colorPaletteGreenForeground1 },
  barWarn: { backgroundColor: tokens.colorPaletteMarigoldForeground1 },
  barHot: { backgroundColor: tokens.colorPaletteRedForeground1 },
  panel: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 12px', borderTop: `1px solid ${tokens.colorNeutralStroke3}`, borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, backgroundColor: tokens.colorNeutralBackground2 },
  head: { display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  spacer: { flex: 1 },
  ici: { display: 'flex', flexDirection: 'column', gap: '3px' },
  row: { position: 'relative', height: '34px' },
  cell: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    gap: '1px',
    padding: '0 6px',
    overflow: 'hidden',
    borderRadius: '4px',
    border: 'none',
    color: '#ffffff',
    fontSize: '11px',
    textAlign: 'left',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
  },
  own: { backgroundColor: tokens.colorNeutralBackground5, color: tokens.colorNeutralForeground1 },
  cellName: { fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis' },
  cellNum: { opacity: 0.9, overflow: 'hidden', textOverflow: 'ellipsis', fontVariantNumeric: 'tabular-nums' },
});

/** The three bars: one lit when light, two medium, three heavy. */
export function CostGauge({ estimate, open, onToggle }: { estimate: CostEstimate; open: boolean; onToggle: () => void }) {
  const styles = useStyles();
  const lit = estimate.level === 'light' ? 1 : estimate.level === 'medium' ? 2 : 3;
  const tone = estimate.level === 'light' ? styles.barOn : estimate.level === 'medium' ? styles.barWarn : styles.barHot;
  const tip = `Where the nodes come from (a click opens the stalactites).${estimate.unbounded.length ? ` ${estimate.unbounded.length} list${estimate.unbounded.length === 1 ? '' : 's'} without first counted as 1: ${estimate.unbounded.slice(0, 3).join(', ')}.` : ''}`;
  return (
    <Tooltip content={tip} relationship="description">
      <button type="button" className={styles.gaugeBtn} aria-expanded={open} onClick={onToggle}>
        <span className={styles.bars} aria-hidden>
          {[4, 7, 10].map((h, i) => (
            <span key={h} className={mergeClasses(styles.bar, i < lit && tone)} style={{ height: `${h}px` }} />
          ))}
        </span>
        {gaugeText(estimate)}
        {estimate.unbounded.length > 0 ? ` · ${estimate.unbounded.length} without first` : ''}
        {open ? <ChevronUp12Regular /> : <ChevronDown12Regular />}
      </button>
    </Tooltip>
  );
}

/** Behind the gauge: each branch as wide as what it brings back. */
export function Stalactites({ estimate, onClose, onReveal }: { estimate: CostEstimate; onClose: () => void; onReveal: (offset: number) => void }) {
  const styles = useStyles();
  const dark = useResolvedTheme() === 'dark';
  const root = useRef<HTMLElement | null>(null);
  const { cells, rows } = useMemo(() => icicle(estimate), [estimate]);
  const story = useMemo(() => costStory(estimate), [estimate]);
  const n = (x: number): string => x.toLocaleString('en-US');

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && root.current?.contains(document.activeElement)) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const aria = `Where the ${n(estimate.nodes)} nodes come from: ${estimate.roots.map((r) => `${r.name} ${n(r.total)}`).join(', ')}`;
  return (
    <section ref={root} className={styles.panel} aria-label="Where the nodes come from">
      <div className={styles.head}>
        <b>Where the ≈ {n(estimate.nodes)} nodes come from</b>
        <span className={styles.muted}>{story.multiplies.length ? `Lists multiply: ${story.multiplies.join(', ')}.` : 'No list multiplies.'}</span>
        <span className={styles.spacer} />
        <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Close" title="Close · Esc" onClick={onClose} />
      </div>
      <div className={styles.ici} role="img" aria-label={aria}>
        {Array.from({ length: rows }, (_, r) => (
          <div key={r} className={styles.row}>
            {cells
              .filter((c) => c.row === r)
              .map((c) => (
                <Tooltip key={c.key} content={c.tip} relationship="description">
                  <button
                    type="button"
                    className={mergeClasses(styles.cell, c.own && styles.own)}
                    style={{ left: `${c.x}%`, width: `calc(${Math.max(c.w, 0.4)}% - 3px)`, ...(c.own ? {} : { backgroundColor: SLOTS[dark ? 'dark' : 'light'][c.slot] }) }}
                    onClick={() => c.start !== undefined && onReveal(c.start)}
                  >
                    {c.w >= 7 && <span className={styles.cellName}>{c.name}</span>}
                    {c.w >= 7 && <span className={styles.cellNum}>{c.label}</span>}
                  </button>
                </Tooltip>
              ))}
          </div>
        ))}
      </div>
      <span className={styles.muted}>
        {story.heaviest ? `Heaviest branch: ${story.heaviest.name}, ${n(story.heaviest.total)} of the ${n(estimate.nodes)} nodes. ` : ''}
        The gauge counts the worst case: a list without first counts as 1{estimate.unbounded.length ? ` (${estimate.unbounded.join(', ')})` : ''}.
      </span>
    </section>
  );
}
