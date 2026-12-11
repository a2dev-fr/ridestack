import { tokens } from '@fluentui/react-components';

/**
 * Ridestack's own colours, on top of the Fluent tokens. They read CSS
 * variables so the theme settings can change them; the fallbacks are the
 * defaults (Fluent's dark orange for dead-letters). App sets the variables
 * from Settings › Theme & colors (see theme/look.ts).
 */
export const appTokens = {
  /** Text of things that need attention: dead-letter counts, reasons. */
  attnForeground: `var(--br-attn-fg, ${tokens.colorPaletteDarkOrangeForeground1})`,
  attnBackground: `var(--br-attn-bg, ${tokens.colorPaletteDarkOrangeBackground1})`,
  attnBorder: `var(--br-attn-border, ${tokens.colorPaletteDarkOrangeBorder1})`,
  /** Service Bus transfer dead-letter counts: Fluent's Berry, beside the orange. */
  transferDlForeground: `var(--br-tdl-fg, ${tokens.colorPaletteBerryForeground1})`,
  /** Background of search matches. */
  hit: `var(--br-hit, ${tokens.colorBrandBackground2})`,
  /** JSON viewer: keys, strings, numbers, true / false. */
  jsonKey: `var(--br-j-key, ${tokens.colorBrandForeground2})`,
  jsonString: `var(--br-j-str, ${tokens.colorPaletteGreenForeground2})`,
  jsonNumber: `var(--br-j-num, ${tokens.colorPaletteBlueForeground2})`,
  jsonBool: `var(--br-j-bool, ${tokens.colorPaletteYellowForeground2})`,
} as const;
