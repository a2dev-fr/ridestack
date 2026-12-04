// How a broker shows itself: its icon, and a Beta badge for every broker but
// Service Bus. Colour stays the environments' (PROD, DEV…): icons keep their
// own colours, but no surface takes a broker's colour.
import { Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import type { BrokerKind } from '../../shared/types';
import { BROKER_NAMES } from '../../shared/connections';
import { brokerUi } from '.';

// Ridestack's own broker icons (assets/brokers/README.md), never the brokers'
// logos: Microsoft, Broadcom and the ASF don't license theirs to other apps.
// Each size is drawn apart, in colour and in monochrome. The window bundles
// the sizes it shows; the 32 and 48 px files are for the website and the Store.
const COLOR = import.meta.glob<string>('../assets/brokers/*-{16,20,24}-color.svg', { eager: true, import: 'default' });
// Data URLs: a CSS mask loads its image like a CORS request, which a file:// page can't make.
const MONO = import.meta.glob<string>('../assets/brokers/*-{16,20,24}-mono.svg', { eager: true, query: '?inline', import: 'default' });
const DRAWN_SIZES = [16, 20, 24];

/** The drawing for this size: the smallest one at least as big, else the largest. */
function iconUrl(broker: BrokerKind, size: number, variant: 'color' | 'mono'): string {
  const drawn = DRAWN_SIZES.find((s) => s >= size) ?? 24;
  return (variant === 'color' ? COLOR : MONO)[`../assets/brokers/${broker}-${drawn}-${variant}.svg`];
}

const useStyles = makeStyles({
  logo: { display: 'block', flexShrink: 0 },
  // Windows' contrast themes show the monochrome drawing in the text's colour,
  // as Fluent's own icons do: an <img> can't take a colour from the page.
  color: {
    display: 'block',
    width: '100%',
    height: '100%',
    '@media (forced-colors: active)': { display: 'none' },
  },
  mono: {
    display: 'none',
    width: '100%',
    height: '100%',
    backgroundColor: 'currentColor',
    maskRepeat: 'no-repeat',
    maskPosition: 'center',
    maskSize: 'contain',
    // The text's forced colour (CanvasText, HighlightText…), the background left as set.
    '@media (forced-colors: active)': { display: 'block', forcedColorAdjust: 'preserve-parent-color' },
  },
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    flexShrink: 0,
    height: '18px',
    padding: '0 6px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorBrandStroke2}`,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
    fontSize: '10px',
    lineHeight: '14px',
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.4px',
    textTransform: 'uppercase',
    whiteSpace: 'nowrap',
    cursor: 'default',
    verticalAlign: 'middle',
  },
  small: { height: '16px', padding: '0 5px', fontSize: '9px' },
});

interface LogoProps {
  broker: BrokerKind;
  /** Square size in pixels. */
  size?: number;
  className?: string;
  /** Says the broker's name to screen readers; decorative when absent. */
  labelled?: boolean;
}

export function BrokerLogo({ broker, size = 16, className, labelled }: LogoProps) {
  const styles = useStyles();
  const name = labelled ? BROKER_NAMES[broker] : undefined;
  return (
    <span className={mergeClasses(styles.logo, className)} style={{ width: size, height: size }}>
      <img src={iconUrl(broker, size, 'color')} alt={name ?? ''} className={styles.color} draggable={false} />
      <span
        role={name ? 'img' : undefined}
        aria-label={name}
        aria-hidden={name ? undefined : true}
        className={styles.mono}
        style={{ maskImage: `url("${iconUrl(broker, size, 'mono')}")` }}
      />
    </span>
  );
}

interface BetaProps {
  broker: BrokerKind;
  size?: 'small' | 'medium';
  /** The tooltip; off where a tooltip would sit on another (a menu item…). */
  tooltip?: boolean;
}

/** "Beta" next to the name of a broker whose support is new; nothing for Service Bus. */
export function BetaBadge({ broker, size = 'medium', tooltip = true }: BetaProps) {
  const styles = useStyles();
  const ui = brokerUi(broker);
  if (!ui.beta) return null;
  const badge = <span className={mergeClasses(styles.badge, size === 'small' && styles.small)}>Beta</span>;
  if (!tooltip) return badge;
  return (
    <Tooltip
      content={`Support for ${BROKER_NAMES[broker] ?? ui.product} is new. Tell us what is missing in Feedback & roadmap, on the start page.`}
      relationship="description"
    >
      {badge}
    </Tooltip>
  );
}
