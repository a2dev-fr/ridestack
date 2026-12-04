import { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import type { SqlValue } from '../../../shared/types';
import { addRowsToFit, addRowsToFits, MAX_PAYLOAD_COLUMN_WIDTH, startFits, type ColumnHead, type ValueFit } from './columnSizing';
import { filterRowIndices, sortedPositions, type GridColumnFilter, type GridSort } from './resultFilter';
import type { SortJob, SortReply } from './sqlResultSort.worker';
import ResultSortWorker from './sqlResultSort.worker?worker';

const SYNC_FIT_CELLS = 4000;
const FIRST_FIT_CELLS = 512;
const FIT_BATCH_ROWS = 128;
const FIT_SLICE_MS = 5;
const SORT_WORKER_ROWS = 3000;

const cell = (row: readonly SqlValue[], column: number): SqlValue => row[column] ?? null;

/** Small results fit at once. For wide or long results let the first rows paint, then finish in slices. */
export function useResultColumnFits(heads: readonly ColumnHead[], rows: readonly SqlValue[][]): readonly ValueFit[] {
  const sampled = useMemo(() => {
    const end = rows.length * heads.length <= SYNC_FIT_CELLS
      ? rows.length
      : Math.max(1, Math.floor(FIRST_FIT_CELLS / heads.length));
    return { end, fits: addRowsToFits(startFits(heads), rows, cell, 0, end) };
  }, [heads, rows]);
  const [finished, setFinished] = useState<{ sampled: typeof sampled; fits: ValueFit[] }>();

  useEffect(() => {
    if (sampled.end >= rows.length) return;
    const fits = [...sampled.fits];
    let column = 0;
    let from = sampled.end;
    let timer = 0;

    const fitSlice = () => {
      const deadline = performance.now() + FIT_SLICE_MS;
      do {
        const to = Math.min(from + FIT_BATCH_ROWS, rows.length);
        const fit = addRowsToFit(fits[column], rows, cell, column, from, to);
        fits[column] = fit;
        if (to === rows.length || (fit.capped && fit.width >= MAX_PAYLOAD_COLUMN_WIDTH)) {
          column++;
          from = sampled.end;
        } else {
          from = to;
        }
      } while (column < fits.length && performance.now() < deadline);

      if (column < fits.length) timer = window.setTimeout(fitSlice, 0);
      else if (fits.some((fit, i) => fit !== sampled.fits[i])) {
        startTransition(() => setFinished({ sampled, fits }));
      }
    };
    const frame = requestAnimationFrame(() => { timer = window.setTimeout(fitSlice, 0); });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [rows, sampled]);

  return finished?.sampled === sampled ? finished.fits : sampled.fits;
}

export function useResultRowOrder(
  rows: readonly SqlValue[][],
  filters: Readonly<Record<number, GridColumnFilter>>,
  sort: GridSort | null,
  numeric: readonly boolean[],
): { indices: number[]; sorting: boolean } {
  const filtered = useMemo(() => filterRowIndices(rows, filters, numeric), [rows, filters, numeric]);
  const job = useMemo<Omit<SortJob, 'id'> | null>(() => {
    if (!sort) return null;
    return {
      values: filtered.map((index) => cell(rows[index], sort.column)),
      numeric: !!numeric[sort.column],
      dir: sort.desc ? -1 : 1,
    };
  }, [rows, filtered, sort, numeric]);
  const syncOrder = useMemo(() => {
    if (!job) return filtered;
    if (filtered.length < SORT_WORKER_ROWS) {
      return sortedPositions(job.values, job.numeric, job.dir).map((position) => filtered[position]);
    }
    return null;
  }, [job, filtered]);
  const [finished, setFinished] = useState<{ job: typeof job; filtered: number[]; indices: number[] }>();
  const worker = useRef<Worker | null>(null);
  const nextId = useRef(0);

  useEffect(() => () => {
    worker.current?.terminate();
    worker.current = null;
  }, []);

  useEffect(() => {
    if (!job || syncOrder) return;
    const id = ++nextId.current;
    const receive = ({ data }: MessageEvent<SortReply>) => {
      if (data.id !== id) return;
      setFinished({ job, filtered, indices: Array.from(data.positions, (position) => filtered[position]) });
    };
    const fallback = () => {
      worker.current?.terminate();
      worker.current = null;
      const indices = sortedPositions(job.values, job.numeric, job.dir).map((position) => filtered[position]);
      setFinished({ job, filtered, indices });
    };

    try {
      const active = worker.current ??= new ResultSortWorker();
      active.addEventListener('message', receive);
      active.addEventListener('error', fallback);
      active.addEventListener('messageerror', fallback);
      active.postMessage({ id, ...job } satisfies SortJob);
      return () => {
        active.removeEventListener('message', receive);
        active.removeEventListener('error', fallback);
        active.removeEventListener('messageerror', fallback);
      };
    } catch {
      fallback();
      return;
    }
  }, [job, syncOrder, filtered]);

  if (syncOrder) return { indices: syncOrder, sorting: false };
  if (finished?.job === job) return { indices: finished.indices, sorting: false };
  return { indices: finished?.filtered === filtered ? finished.indices : filtered, sorting: true };
}
