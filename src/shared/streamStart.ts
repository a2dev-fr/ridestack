// Where the reading of a log starts, as the cursor of its first page: the
// renderer writes it, the provider reads it. A later page's cursor is the
// offset after the last message read.
import type { StreamStart } from './types';

export function startCursor(start: StreamStart): string {
  switch (start.from) {
    case 'first':
      return 'first';
    case 'last':
      return 'last';
    case 'time':
      return `time:${Math.floor(start.at)}`;
    case 'offset':
      return String(Math.max(0, Math.floor(start.offset)));
  }
}

/** A cursor as a start (no cursor: the first message). */
export function parseStartCursor(cursor: string | undefined): StreamStart {
  if (cursor === undefined || cursor === 'first') return { from: 'first' };
  if (cursor === 'last') return { from: 'last' };
  const time = /^time:(\d+)$/.exec(cursor);
  if (time) return { from: 'time', at: Number(time[1]) };
  if (/^\d+$/.test(cursor)) return { from: 'offset', offset: Number(cursor) };
  return { from: 'first' };
}
