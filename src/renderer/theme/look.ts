import {
  createDarkTheme,
  createLightTheme,
  type BrandVariants,
  type Theme,
} from '@fluentui/react-components';

/**
 * Settings › Theme & colors: one accent colour drives the whole Fluent brand
 * ramp; the rest tunes signals, the JSON viewer, backgrounds and density.
 */
export interface LookSettings {
  accent: string;
  /** Use the Windows accent colour (and follow its changes). */
  followWindows: boolean;
  /** Darken the accent where white text sits on it, to keep 4.5:1. */
  readable: boolean;
  tint: 'none' | 'subtle' | 'strong';
  contrast: 'standard' | 'high';
  /** Dead-letters and other things that need attention. */
  attn: string;
  /** Search matches. */
  hit: string;
  code: CodePaletteId;
  density: 'comfortable' | 'compact';
}

export type CodePaletteId = 'ridestack' | 'pastel' | 'contrast' | 'mono';

export const DEFAULT_LOOK: LookSettings = {
  accent: '#0f6cbd',
  followWindows: false,
  readable: true,
  tint: 'none',
  contrast: 'standard',
  attn: '#da3b01',
  hit: '#ffc400',
  code: 'ridestack',
  density: 'compact',
};

export const LOOK_PRESETS: { id: string; name: string; desc: string; look: LookSettings }[] = [
  { id: 'ridestack', name: 'Ridestack', desc: 'Blue on neutral grays', look: DEFAULT_LOOK },
  { id: 'azure', name: 'Azure', desc: 'Windows blue, light tint', look: { ...DEFAULT_LOOK, accent: '#0078d4', tint: 'subtle' } },
  {
    id: 'forest',
    name: 'Forest',
    desc: 'Green, soft code colors',
    look: { ...DEFAULT_LOOK, accent: '#107c41', tint: 'subtle', code: 'pastel' },
  },
  {
    id: 'grape',
    name: 'Grape',
    desc: 'Purple, cyan search',
    look: { ...DEFAULT_LOOK, accent: '#8764b8', tint: 'subtle', code: 'pastel', hit: '#00b7c3' },
  },
  { id: 'ember', name: 'Ember', desc: 'Orange, gold dead-letters', look: { ...DEFAULT_LOOK, accent: '#ca5010', tint: 'subtle', attn: '#c19c00' } },
  {
    id: 'graphite',
    name: 'Graphite',
    desc: 'No color, higher contrast',
    look: { ...DEFAULT_LOOK, accent: '#5c5c5c', code: 'mono', contrast: 'high' },
  },
];

export const ACCENTS: [string, string][] = [
  ['#0f6cbd', 'Ridestack blue'],
  ['#0078d4', 'Azure'],
  ['#038387', 'Teal'],
  ['#107c41', 'Green'],
  ['#498205', 'Moss'],
  ['#8764b8', 'Purple'],
  ['#c239b3', 'Orchid'],
  ['#e3008c', 'Magenta'],
  ['#ca5010', 'Orange'],
  ['#c19c00', 'Gold'],
  ['#d13438', 'Red'],
  ['#5c5c5c', 'Graphite'],
];

export const ATTN_COLORS: [string, string][] = [
  ['#da3b01', 'Orange'],
  ['#c19c00', 'Gold'],
  ['#d13438', 'Red'],
  ['#e3008c', 'Magenta'],
  ['#038387', 'Teal'],
];

export const HIT_COLORS: [string, string][] = [
  ['#ffc400', 'Yellow'],
  ['#00b7c3', 'Cyan'],
  ['#e3008c', 'Pink'],
  ['#54b054', 'Green'],
];

type CodeColors = { key: string; str: string; num: string; bool: string };
export const CODE_PALETTES: Record<CodePaletteId, { name: string; dark: CodeColors; light: CodeColors }> = {
  ridestack: {
    name: 'Ridestack',
    dark: { key: '#a9d3f2', str: '#54b054', num: '#fef7b2', bool: '#e9835e' },
    light: { key: '#004377', str: '#0e700e', num: '#6b6000', bool: '#b13200' },
  },
  pastel: {
    name: 'Soft',
    dark: { key: '#c5b3f2', str: '#9bd8a6', num: '#f5c08a', bool: '#f2a7c3' },
    light: { key: '#5b3fa3', str: '#2f7a3f', num: '#8a4b00', bool: '#a3305d' },
  },
  contrast: {
    name: 'High contrast',
    dark: { key: '#7cc8ff', str: '#7cff7c', num: '#ffff66', bool: '#ff9e5e' },
    light: { key: '#00387a', str: '#005c00', num: '#5c4d00', bool: '#a32b00' },
  },
  mono: {
    name: 'Monochrome',
    dark: { key: '#ffffff', str: '#c7c7c7', num: '#c7c7c7', bool: '#c7c7c7' },
    light: { key: '#242424', str: '#5c5c5c', num: '#5c5c5c', bool: '#5c5c5c' },
  },
};

/** Windows' own accent, when the system can't tell. */
export const WINDOWS_ACCENT_FALLBACK = '#0078d4';

const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
const oneOf = <T extends string>(v: unknown, values: readonly T[], fallback: T): T =>
  values.includes(v as T) ? (v as T) : fallback;

/** A stored or imported look, with anything unknown back to the default. */
export function normalizeLook(input: unknown): LookSettings {
  const src = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof LookSettings, unknown>>;
  return {
    accent: isHex(src.accent) ? src.accent.toLowerCase() : DEFAULT_LOOK.accent,
    followWindows: typeof src.followWindows === 'boolean' ? src.followWindows : DEFAULT_LOOK.followWindows,
    readable: typeof src.readable === 'boolean' ? src.readable : DEFAULT_LOOK.readable,
    tint: oneOf(src.tint, ['none', 'subtle', 'strong'] as const, DEFAULT_LOOK.tint),
    contrast: oneOf(src.contrast, ['standard', 'high'] as const, DEFAULT_LOOK.contrast),
    attn: isHex(src.attn) ? src.attn.toLowerCase() : DEFAULT_LOOK.attn,
    hit: isHex(src.hit) ? src.hit.toLowerCase() : DEFAULT_LOOK.hit,
    // The default palette was called busrider before the rename: a saved look or theme file names it so.
    code: oneOf(src.code === 'busrider' ? 'ridestack' : src.code, ['ridestack', 'pastel', 'contrast', 'mono'] as const, DEFAULT_LOOK.code),
    density: oneOf(src.density, ['comfortable', 'compact'] as const, DEFAULT_LOOK.density),
  };
}

export const sameLook = (a: LookSettings, b: LookSettings): boolean =>
  (Object.keys(b) as (keyof LookSettings)[]).every((k) => a[k] === b[k]);

/** The same ready-made theme: its colours, whatever the density (a theme keeps the user's). */
export const sameTheme = (a: LookSettings, b: LookSettings): boolean => sameLook({ ...a, density: b.density }, b);

// --- Colour helpers -----------------------------------------------------------

const hexRgb = (h: string): [number, number, number] => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];
const rgbHex = (r: number, g: number, b: number): string =>
  '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

function luminance(hex: string): number {
  const c = hexRgb(hex).map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** WCAG contrast ratio of two colours. */
export function contrastRatio(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function toHsl(hex: string): [number, number, number] {
  const c = hexRgb(hex).map((v) => v / 255);
  const max = Math.max(c[0], c[1], c[2]);
  const min = Math.min(c[0], c[1], c[2]);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === c[0] ? (c[1] - c[2]) / d + (c[1] < c[2] ? 6 : 0) : max === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}

function fromHsl(h: number, s: number, l: number): string {
  if (s === 0) return rgbHex(l * 255, l * 255, l * 255);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t0: number): number => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return rgbHex(f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255);
}

/** The colour, darkened until white text on it reaches 4.5:1. */
export function readableOnWhiteText(hex: string): string {
  const [h, s, l0] = toHsl(hex);
  let l = l0;
  let out = hex;
  while (contrastRatio('#ffffff', out) < 4.5 && l > 0.05) {
    l -= 0.02;
    out = fromHsl(h, s, l);
  }
  return out;
}

export function mixColors(a: string, b: string, t: number): string {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return rgbHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
}

const rgba = (hex: string, a: number): string => `rgba(${hexRgb(hex).join(', ')}, ${a})`;

/** Two colours of nearly the same hue and lightness: one won't stand out from the other. */
export function nearColors(a: string, b: string): boolean {
  const x = toHsl(a);
  const y = toHsl(b);
  const dh = Math.min(Math.abs(x[0] - y[0]), 1 - Math.abs(x[0] - y[0]));
  return dh < 0.04 && Math.abs(x[2] - y[2]) < 0.12;
}

// --- Brand ramp and themes ------------------------------------------------------

const SHADES = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160] as const;

/**
 * Fluent's own ramp for its blue (brandWeb, behind webLightTheme and
 * webDarkTheme), the one the site and Ridestack 1.1 use. @fluentui/react-components
 * doesn't export it, hence the copy.
 */
const FLUENT_BRAND: BrandVariants = {
  10: '#061724',
  20: '#082338',
  30: '#0a2e4a',
  40: '#0c3b5e',
  50: '#0e4775',
  60: '#0f548c',
  70: '#115ea3',
  80: '#0f6cbd',
  90: '#2886de',
  100: '#479ef5',
  110: '#62abf5',
  120: '#77b7f7',
  130: '#96c6fa',
  140: '#b4d6fa',
  150: '#cfe4fa',
  160: '#ebf3fc',
};

/**
 * The 16 shades Fluent derives every brand token from, around the accent:
 * shade 80 is the accent (darkened to stay readable when asked), darker
 * shades below it, lighter ones above. The Ridestack blue keeps Fluent's
 * hand-tuned ramp (white text on it is already 5.4:1, nothing to darken).
 */
export function brandRamp(accent: string, keepReadable: boolean): BrandVariants {
  if (accent.toLowerCase() === FLUENT_BRAND[80]) return { ...FLUENT_BRAND };
  const base = keepReadable ? readableOnWhiteText(accent) : accent;
  const [h, s, l] = toHsl(base);
  const ramp = {} as Record<(typeof SHADES)[number], string>;
  for (const shade of SHADES) {
    if (shade === 80) ramp[shade] = base;
    else if (shade < 80) ramp[shade] = fromHsl(h, s, 0.06 + (l - 0.06) * ((shade - 10) / 70) * 0.92);
    else ramp[shade] = fromHsl(h, s, l + (0.96 - l) * ((shade - 80) / 80));
  }
  if (keepReadable) ramp[70] = readableOnWhiteText(ramp[70]);
  return ramp as BrandVariants;
}

const TINT = { subtle: { dark: 0.07, light: 0.04 }, strong: { dark: 0.14, light: 0.08 } };
const HIGH_CONTRAST = {
  dark: {
    colorNeutralForeground2: '#e6e6e6',
    colorNeutralForeground3: '#c7c7c7',
    colorNeutralForeground4: '#b3b3b3',
    colorNeutralStroke1: '#858585',
    colorNeutralStroke2: '#6b6b6b',
    colorNeutralStroke3: '#4d4d4d',
  },
  light: {
    colorNeutralForeground2: '#242424',
    colorNeutralForeground3: '#424242',
    colorNeutralForeground4: '#555555',
    colorNeutralStroke1: '#8a8a8a',
    colorNeutralStroke2: '#b3b3b3',
    colorNeutralStroke3: '#d1d1d1',
  },
};

/** The look as Fluent themes and app CSS variables, for both modes. */
export interface BuiltLook {
  dark: Theme;
  light: Theme;
  vars: { dark: Record<string, string>; light: Record<string, string> };
  ramp: BrandVariants;
}

export function buildLook(look: LookSettings, accent: string): BuiltLook {
  const ramp = brandRamp(accent, look.readable);
  const themes = {
    // Dark: Fluent's advice for readable brand text on dark backgrounds.
    dark: { ...createDarkTheme(ramp), colorBrandForeground1: ramp[110], colorBrandForeground2: ramp[120] } as Theme,
    light: createLightTheme(ramp) as Theme,
  };
  const vars = { dark: {} as Record<string, string>, light: {} as Record<string, string> };
  for (const mode of ['dark', 'light'] as const) {
    const theme = themes[mode] as unknown as Record<string, string>;
    // Backgrounds take a touch of the accent, like Mica.
    if (look.tint !== 'none') {
      const t = TINT[look.tint][mode];
      for (const key of Object.keys(theme)) {
        if (
          (key.startsWith('colorNeutralBackground') || key.startsWith('colorSubtleBackground')) &&
          !/Inverted|Disabled|Alpha|Static|Transparent/.test(key) &&
          /^#[0-9a-fA-F]{6}$/.test(theme[key])
        ) {
          theme[key] = mixColors(theme[key], ramp[80], t);
        }
      }
    }
    if (look.contrast === 'high') Object.assign(theme, HIGH_CONTRAST[mode]);
    const [ah, as] = toHsl(look.attn);
    const code = CODE_PALETTES[look.code][mode];
    vars[mode] = {
      '--br-attn-fg': mode === 'dark' ? fromHsl(ah, as, 0.66) : fromHsl(ah, as, 0.33),
      '--br-attn-bg': mode === 'dark' ? fromHsl(ah, as * 0.85, 0.12) : fromHsl(ah, as, 0.97),
      '--br-attn-border': mode === 'dark' ? fromHsl(ah, as, 0.42) : fromHsl(ah, as, 0.82),
      '--br-hit': rgba(look.hit, mode === 'dark' ? 0.32 : 0.45),
      '--br-j-key': code.key,
      '--br-j-str': code.str,
      '--br-j-num': code.num,
      '--br-j-bool': code.bool,
    };
  }
  return { ...themes, vars, ramp };
}

/** Row heights of the entity and message lists. */
/** Message list rows: 36 px, or 28 px when compact. */
export function rowHeight(look: LookSettings): number {
  return look.density === 'compact' ? 28 : 36;
}

/** Entity list (sidebar) rows: 32 px, or 26 px when compact. */
export function entityRowHeight(look: LookSettings): number {
  return look.density === 'compact' ? 26 : 32;
}

/**
 * A mode's Fluent theme with the app's own colours in it, for a nested
 * FluentProvider (an environment's tabs): Fluent writes every key as a CSS
 * variable on the provider's class, which its portals (dialogs, menus,
 * popovers) carry too, so `--br-*` follow there like the tokens.
 */
export function themeWithVars(built: BuiltLook, dark: boolean): Theme {
  const mode = dark ? 'dark' : 'light';
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(built.vars[mode])) vars[name.replace(/^--/, '')] = value;
  return { ...built[mode], ...vars } as Theme;
}
