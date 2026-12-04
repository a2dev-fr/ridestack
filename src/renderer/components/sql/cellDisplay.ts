// How much of a cell's text a grid puts in the page. Pure, so `npm test` can run it.

/**
 * A cell is a few hundred pixels wide: past this many characters a text only weighs on the page (the console
 * keeps up to 64 KB of one), so the cell and its tooltip show that much. The value itself stays in the rows.
 */
export const CELL_TEXT_LIMIT = 500;

/** The text a cell shows for `text`: as it is, or its first characters and an ellipsis. */
export function cellDisplay(text: string): string {
  if (text.length <= CELL_TEXT_LIMIT) return text;
  // Not between the two halves of a character.
  const high = text.charCodeAt(CELL_TEXT_LIMIT - 1);
  const end = high >= 0xd800 && high <= 0xdbff ? CELL_TEXT_LIMIT - 1 : CELL_TEXT_LIMIT;
  return `${text.slice(0, end)}…`;
}

/** What a grid cell's tooltip says for a text: the text when it may not fit, as much of it as a cell shows. */
export function cellTip(text: string): string | undefined {
  return text.length > 40 ? cellDisplay(text) : undefined;
}
