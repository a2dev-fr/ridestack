import { makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { ShieldFilled } from '@fluentui/react-icons';
import {
  PROD_ENVIRONMENT_ID,
  type ConnectionEnvironment,
  type EnvironmentColor,
} from '../../shared/types';

/**
 * Fluent palette colours (persona set: readable in both themes). Background
 * and foreground for tags and the top-bar chip; the border colour also draws
 * the line under the top bar once connected.
 */
export const ENVIRONMENT_COLOR_LOOK: Record<
  EnvironmentColor,
  { label: string; background: string; foreground: string; border: string }
> = {
  red: {
    label: 'Red',
    background: tokens.colorPaletteRedBackground2,
    foreground: tokens.colorPaletteRedForeground2,
    border: tokens.colorPaletteRedBorderActive,
  },
  darkOrange: {
    label: 'Orange',
    background: tokens.colorPaletteDarkOrangeBackground2,
    foreground: tokens.colorPaletteDarkOrangeForeground2,
    border: tokens.colorPaletteDarkOrangeBorderActive,
  },
  marigold: {
    label: 'Yellow',
    background: tokens.colorPaletteMarigoldBackground2,
    foreground: tokens.colorPaletteMarigoldForeground2,
    border: tokens.colorPaletteMarigoldBorderActive,
  },
  green: {
    label: 'Green',
    background: tokens.colorPaletteGreenBackground2,
    foreground: tokens.colorPaletteGreenForeground2,
    border: tokens.colorPaletteGreenBorderActive,
  },
  teal: {
    label: 'Teal',
    background: tokens.colorPaletteTealBackground2,
    foreground: tokens.colorPaletteTealForeground2,
    border: tokens.colorPaletteTealBorderActive,
  },
  blue: {
    label: 'Blue',
    background: tokens.colorPaletteBlueBackground2,
    foreground: tokens.colorPaletteBlueForeground2,
    border: tokens.colorPaletteBlueBorderActive,
  },
  purple: {
    label: 'Purple',
    background: tokens.colorPalettePurpleBackground2,
    foreground: tokens.colorPalettePurpleForeground2,
    border: tokens.colorPalettePurpleBorderActive,
  },
  pink: {
    label: 'Pink',
    background: tokens.colorPalettePinkBackground2,
    foreground: tokens.colorPalettePinkForeground2,
    border: tokens.colorPalettePinkBorderActive,
  },
  brown: {
    label: 'Brown',
    background: tokens.colorPaletteBrownBackground2,
    foreground: tokens.colorPaletteBrownForeground2,
    border: tokens.colorPaletteBrownBorderActive,
  },
  platinum: {
    label: 'Gray',
    background: tokens.colorPalettePlatinumBackground2,
    foreground: tokens.colorPalettePlatinumForeground2,
    border: tokens.colorPalettePlatinumBorderActive,
  },
};

const useStyles = makeStyles({
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    flexShrink: 0,
    maxWidth: '160px',
    height: '20px',
    padding: '0 6px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusMedium,
    ...shorthands.borderWidth('1px'),
    ...shorthands.borderStyle('solid'),
    fontSize: tokens.fontSizeBase100,
    lineHeight: tokens.lineHeightBase100,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.2px',
    whiteSpace: 'nowrap',
  },
  name: { overflow: 'hidden', textOverflow: 'ellipsis' },
  icon: { flexShrink: 0, fontSize: '12px' },
});

/** Environment tag (PROD carries a shield), in the environment's colour. */
export function EnvironmentBadge({
  environment,
  className,
}: {
  environment: Pick<ConnectionEnvironment, 'id' | 'name' | 'color'>;
  className?: string;
}) {
  const styles = useStyles();
  const look = ENVIRONMENT_COLOR_LOOK[environment.color] ?? ENVIRONMENT_COLOR_LOOK.platinum;
  const prod = environment.id === PROD_ENVIRONMENT_ID;
  return (
    <span
      className={mergeClasses(styles.badge, className)}
      title={prod ? 'Production' : `Environment: ${environment.name}`}
      style={{ backgroundColor: look.background, color: look.foreground, borderColor: look.border }}
    >
      {prod && <ShieldFilled className={styles.icon} />}
      <span className={styles.name}>{environment.name}</span>
    </span>
  );
}
