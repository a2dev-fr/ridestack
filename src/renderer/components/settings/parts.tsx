import type { ReactElement, ReactNode } from 'react';
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { CheckmarkCircle16Filled } from '@fluentui/react-icons';

/** Shared look of the settings page: Windows 11 cards on a slightly darker page. */
export const useSettingsStyles = makeStyles({
  card: {
    display: 'flex',
    flexDirection: 'column',
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  cardHead: {
    display: 'flex',
    alignItems: 'center',
    gap: '16px',
    minHeight: '64px',
    boxSizing: 'border-box',
    padding: '12px 16px',
  },
  cardIcon: { flexShrink: 0, fontSize: '20px', color: tokens.colorNeutralForeground2 },
  cardText: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' },
  cardTitle: { fontSize: tokens.fontSizeBase300, color: tokens.colorNeutralForeground1 },
  cardDesc: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  cardControl: { flexShrink: 0, display: 'flex', alignItems: 'center', gap: '8px' },
  cardBody: {
    padding: '4px 16px 16px 52px',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  cardBodyFlush: { paddingLeft: '16px' },
  stack: { display: 'flex', flexDirection: 'column', gap: '4px' },
  groupTitle: {
    margin: '20px 0 8px',
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  tiles: { display: 'flex', flexWrap: 'wrap', gap: '12px' },
  tile: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    width: '168px',
    padding: '8px 8px 10px',
    boxSizing: 'border-box',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
  },
  tileOn: {
    border: `2px solid ${tokens.colorCompoundBrandStroke}`,
    padding: '7px 7px 9px',
  },
  tilePreview: {
    height: '84px',
    borderRadius: tokens.borderRadiusMedium,
    overflow: 'hidden',
    backgroundColor: tokens.colorNeutralBackground3,
  },
  tileLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
  },
  tileCheck: { color: tokens.colorCompoundBrandForeground1 },
  tileSub: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  hint: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  error: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteRedForeground1 },
});

interface CardProps {
  icon?: ReactElement;
  title: ReactNode;
  description?: ReactNode;
  /** On the right of the head: a switch, a button, a value. */
  control?: ReactNode;
  /** Under the head (choices, details). */
  children?: ReactNode;
  /** Children start under the title (true) or at the card's edge. */
  indent?: boolean;
  id?: string;
}

/** One setting: icon, title and description, its control on the right. */
export function SettingCard({ icon, title, description, control, children, indent = true, id }: CardProps) {
  const s = useSettingsStyles();
  return (
    <div className={s.card} id={id} data-setting-card="">
      <div className={s.cardHead}>
        {icon && <span className={s.cardIcon}>{icon}</span>}
        <div className={s.cardText}>
          <span className={s.cardTitle} data-setting-title="">{title}</span>
          {description && <span className={s.cardDesc}>{description}</span>}
        </div>
        {control && <div className={s.cardControl}>{control}</div>}
      </div>
      {children && (
        <div className={mergeClasses(s.cardBody, (!indent || !icon) && s.cardBodyFlush)}>{children}</div>
      )}
    </div>
  );
}

interface TileProps {
  selected: boolean;
  onClick: () => void;
  label: string;
  sublabel?: string;
  /** A small drawing of the choice. */
  preview: ReactNode;
}

/** A choice shown as a picture (mode, layout, message details…). */
export function Tile({ selected, onClick, label, sublabel, preview }: TileProps) {
  const s = useSettingsStyles();
  return (
    <button type="button" className={mergeClasses(s.tile, selected && s.tileOn)} aria-pressed={selected} onClick={onClick}>
      <span className={s.tilePreview} aria-hidden="true">
        {preview}
      </span>
      <span className={s.tileLabel}>
        {label}
        {selected && <CheckmarkCircle16Filled className={s.tileCheck} />}
      </span>
      {sublabel && <span className={s.tileSub}>{sublabel}</span>}
    </button>
  );
}

/** Tiny window drawings for the tiles. */
export const useMiniStyles = makeStyles({
  win: {
    display: 'grid',
    height: '100%',
    gap: '3px',
    padding: '5px',
    boxSizing: 'border-box',
  },
  bar: { borderRadius: '2px', backgroundColor: tokens.colorNeutralStroke1 },
  side: { borderRadius: '2px', backgroundColor: tokens.colorNeutralBackground5 },
  main: { borderRadius: '2px', backgroundColor: tokens.colorNeutralBackground1 },
  accent: { borderRadius: '2px', backgroundColor: tokens.colorBrandBackground },
  soft: { borderRadius: '2px', backgroundColor: tokens.colorBrandBackground2 },
});
