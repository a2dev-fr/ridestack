// What the values of a column ask of its width, added as rows come (the Data tab reads a page at a time) or all at
// once (a result). Pure and on its own, so `npm test` can run it: the grids' canvas measures the text and says what a
// JSON document is (columnSizing.ts); nothing here imports a module.
import type { SqlValue } from '../../../shared/types';

export const MIN_AUTO_COLUMN_WIDTH = 52;
export const MAX_PAYLOAD_COLUMN_WIDTH = 360;

/** A value longer than this makes its column a payload column: only a prefix of it is measured. */
export const LONG_VALUE_LENGTH = 512;

/** A column whose name says it holds a payload. */
const PAYLOAD_NAME = /payload|^(?:body|messagebody|message_body)$/i;

/** What the values seen so far ask of a column: the widest cell (its chrome included), and whether it is a payload column. */
export interface ValueFit {
  width: number;
  capped: boolean;
}

export interface FitMeasure {
  /** The width of a cell showing `sample` (`isNull`: NULL in its own font), padding and border included. */
  cell(sample: string, isNull: boolean): number;
  isJson(value: SqlValue): boolean;
}

/** Nothing seen yet; `payload` says the column is one by what it is (a heavy column), whatever its values. */
export function startValueFit(name: string, payload: boolean): ValueFit {
  return { width: 0, capped: payload || PAYLOAD_NAME.test(name) };
}

/**
 * The fit once `at(from)` … `at(to - 1)` are seen too. The result depends on the values seen, not on the order
 * (or the batches) they came in: stopping when a payload column is already at its largest changes nothing.
 */
export function addValuesToFit(fit: ValueFit, at: (index: number) => SqlValue, from: number, to: number, measure: FitMeasure): ValueFit {
  let { width, capped } = fit;
  for (let i = from; i < to; i++) {
    const value = at(i);
    const text = value === null ? 'NULL' : String(value);
    if (text.length > LONG_VALUE_LENGTH) capped = true;
    if (capped && width >= MAX_PAYLOAD_COLUMN_WIDTH) break;
    // Very long values already qualify as payloads. Only measure a prefix for their preview.
    const sample = text.slice(0, LONG_VALUE_LENGTH).replace(/[ \t\n\f\r]+/g, ' ').replace(/^ | $/g, '');
    const cellWidth = measure.cell(sample, value === null);
    if (!capped && cellWidth > MAX_PAYLOAD_COLUMN_WIDTH && (sample.startsWith('{') || sample.startsWith('[')) && measure.isJson(value)) capped = true;
    if (cellWidth > width) width = cellWidth;
  }
  return width === fit.width && capped === fit.capped ? fit : { width, capped };
}

export interface ColumnFit {
  width: number;
  payload: boolean;
}

/** A column's width: what its header needs (the label, the type, the controls), or what the values ask for. */
export function fitColumn(headWidth: number, fit: ValueFit): ColumnFit {
  const width = Math.max(MIN_AUTO_COLUMN_WIDTH, headWidth, fit.width);
  return { width: Math.ceil(fit.capped ? Math.min(width, MAX_PAYLOAD_COLUMN_WIDTH) : width), payload: fit.capped };
}
