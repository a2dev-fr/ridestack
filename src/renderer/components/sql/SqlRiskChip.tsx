// A change's risk as a chip (lot 4, 12A): instant, online, locks the table, loses data, will fail.
import { makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import type { SqlRisk } from '../../../shared/types';
import { RISK_WORDS } from '../../../shared/sqlModel';

const riskStyles = makeStyles({
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '20px',
    padding: '0 8px',
    borderRadius: tokens.borderRadiusCircular,
    fontSize: '11px',
    fontWeight: tokens.fontWeightSemibold,
    whiteSpace: 'nowrap',
    ...shorthands.border('1px', 'solid', 'transparent'),
  },
  instant: { backgroundColor: tokens.colorPaletteGreenBackground1, color: tokens.colorPaletteGreenForeground1, ...shorthands.borderColor(tokens.colorPaletteGreenBorder1) },
  online: { backgroundColor: tokens.colorPaletteBlueBackground2, color: tokens.colorPaletteBlueForeground2, ...shorthands.borderColor(tokens.colorPaletteBlueBorderActive) },
  rewrite: { backgroundColor: tokens.colorPaletteMarigoldBackground1, color: tokens.colorPaletteMarigoldForeground1, ...shorthands.borderColor(tokens.colorPaletteMarigoldBorder2) },
  loss: { backgroundColor: tokens.colorPaletteDarkOrangeBackground1, color: tokens.colorPaletteDarkOrangeForeground1, ...shorthands.borderColor(tokens.colorPaletteDarkOrangeBorder1) },
  fail: { backgroundColor: tokens.colorPaletteRedBackground1, color: tokens.colorPaletteRedForeground1, ...shorthands.borderColor(tokens.colorPaletteRedBorder1) },
});

/** A risk as a chip: "2 locks the table". */
export function RiskChip({ risk, count }: { risk: SqlRisk; count?: number }) {
  const s = riskStyles();
  return <span className={mergeClasses(s.chip, s[risk])}>{count !== undefined ? `${count} ${RISK_WORDS[risk]}` : RISK_WORDS[risk]}</span>;
}

