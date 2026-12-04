// The vertical rail of tabs (8A): when it folds to its stops. Pure, so `npm test` runs it as it
// is (tests/tabRail.test.mjs).

/** The rail open, folded to its stops, and the width under which it folds by itself (px). */
export const RAIL_WIDTH = 236;
export const RAIL_MINI = 48;
export const RAIL_NARROW = 1100;

export interface RailFold {
  /** The user folded it (its foot button), kept between starts. */
  folded: boolean;
  /** Settings › What's shown › Fold the rail on narrow windows. */
  narrowFold: boolean;
  /** The window's width (px). */
  width: number;
  /** Unfolded by the user while the window is narrow: open until it is wide again. */
  keptOpen: boolean;
}

/** Whether the rail shows its stops only (48 px), opening over the tab on hover. */
export function railMini({ folded, narrowFold, width, keptOpen }: RailFold): boolean {
  if (folded) return true;
  return narrowFold && width < RAIL_NARROW && !keptOpen;
}

/** The fold kept in localStorage ('1' folded); anything else is open. */
export function readRailFolded(raw: string | null): boolean {
  return raw === '1';
}
