import type { SqlValue } from '../../../shared/types';
import { sortedPositions } from './resultFilter';

export interface SortJob {
  id: number;
  values: SqlValue[];
  numeric: boolean;
  dir: 1 | -1;
}

export interface SortReply {
  id: number;
  positions: Uint32Array<ArrayBuffer>;
}

self.onmessage = ({ data: { id, values, numeric, dir } }: MessageEvent<SortJob>) => {
  const positions = Uint32Array.from(sortedPositions(values, numeric, dir));
  self.postMessage({ id, positions } satisfies SortReply, { transfer: [positions.buffer] });
};
