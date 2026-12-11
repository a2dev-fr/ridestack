import { webLightTheme } from '@fluentui/react-components';
import type { SqlValue } from '../../../shared/types';
import { isJsonValue } from '../../../shared/sqlExport';
import { addValuesToFit, fitColumn, startValueFit, MAX_PAYLOAD_COLUMN_WIDTH, MIN_AUTO_COLUMN_WIDTH, type ColumnFit, type FitMeasure, type ValueFit } from './columnFit';

export const GRID_FONT_SIZE = 12.5;
export const GRID_TYPE_FONT_SIZE = 10.5;
export { MAX_PAYLOAD_COLUMN_WIDTH, MIN_AUTO_COLUMN_WIDTH };
export type { ColumnFit, ValueFit };

const CELL_CHROME = 23; // Padding, border and a pixel of rounding at each edge.
const HEADER_CHROME = 41; // Padding, border, gap and the filter button.
const SORT_CHROME = 16;

/** What a column is called and typed, and whether it holds payloads: the header's side of its width. */
export interface ColumnHead {
  name: string;
  typeLabel?: string;
  sorted?: boolean;
  payload?: boolean;
}

interface Column extends ColumnHead {
  values: readonly SqlValue[];
}

const { fontFamilyBase, fontFamilyMonospace, fontWeightSemibold } = webLightTheme;
const CELL_FONT = `${GRID_FONT_SIZE}px ${fontFamilyBase}`;
const HEAD_FONT = `${fontWeightSemibold} ${CELL_FONT}`;
const TYPE_FONT = `${GRID_TYPE_FONT_SIZE}px ${fontFamilyMonospace}`;
const NULL_FONT = `italic ${CELL_FONT}`;

let canvas: CanvasRenderingContext2D | null | undefined;
let activeFont = '';
/** Widths already measured by their text: a column repeats its values. */
const cache = new Map<string, number>();

function measureText(value: string, font: string): number {
  if (canvas === undefined) canvas = document.createElement('canvas').getContext('2d');
  if (!canvas) return value.length * 7;
  if (activeFont !== font) {
    canvas.font = font;
    activeFont = font;
  }
  return canvas.measureText(value).width;
}

/** Measures the text that the grids actually render, including the header controls. */
const measure: FitMeasure = {
  cell(sample, isNull) {
    const key = isNull ? '\0NULL' : sample;
    let width = cache.get(key);
    if (width === undefined) {
      width = measureText(sample, isNull ? NULL_FONT : CELL_FONT) + CELL_CHROME;
      if (cache.size < 4000 && sample.length <= 200) cache.set(key, width);
    }
    return width;
  },
  isJson: (value) => isJsonValue(value),
};

/** The width a column's header needs. */
function headWidth({ name, typeLabel, sorted }: ColumnHead): number {
  const labelWidth = measureText(name, HEAD_FONT) + (sorted ? SORT_CHROME : 0);
  const typeWidth = typeLabel ? measureText(typeLabel, TYPE_FONT) : 0;
  return Math.max(labelWidth, typeWidth) + HEADER_CHROME;
}

/** What the columns' values ask for, nothing seen yet: add rows to it with `addRowsToFits`. */
export function startFits(heads: readonly ColumnHead[]): ValueFit[] {
  return heads.map((head) => startValueFit(head.name, !!head.payload));
}

/** The fits once `rows[from]` … `rows[to - 1]` are seen too (the ones given are left as they are). */
export function addRowsToFits<R>(fits: readonly ValueFit[], rows: readonly R[], cell: (row: R, column: number) => SqlValue, from = 0, to = rows.length): ValueFit[] {
  if (from >= to) return [...fits];
  return fits.map((fit, column) => addRowsToFit(fit, rows, cell, column, from, to));
}

/** One column's fit over part of the result. */
export function addRowsToFit<R>(fit: ValueFit, rows: readonly R[], cell: (row: R, column: number) => SqlValue, column: number, from: number, to: number): ValueFit {
  return addValuesToFit(fit, (i) => cell(rows[i], column), from, to, measure);
}

/** One column's fit once more values are seen. */
export function addValuesToColumnFit(fit: ValueFit, values: readonly SqlValue[]): ValueFit {
  return addValuesToFit(fit, (i) => values[i], 0, values.length, measure);
}

/** The columns' widths from their headers and what their values ask for. */
export function fitColumns(heads: readonly ColumnHead[], fits: readonly ValueFit[]): ColumnFit[] {
  return heads.map((head, column) => fitColumn(headWidth(head), fits[column]));
}

/** The same for columns whose values are all at hand. */
export function fitSqlColumns(columns: readonly Column[]): ColumnFit[] {
  const fits = startFits(columns).map((fit, column) => addValuesToColumnFit(fit, columns[column].values));
  return fitColumns(columns, fits);
}

/** What a column's labels (value mappings) add to its width: the longest of them, its gap, at most 240 px. */
export function labelsExtraWidth(labels: Iterable<string>): number {
  let max = 0;
  for (const l of labels) max = Math.max(max, measureText(l, CELL_FONT));
  return max ? Math.min(240, Math.ceil(max) + 6) : 0;
}
