// What a grid that draws only what its scroller shows needs to know of it: where it is scrolled and how big it is.
// Read from the scroller itself (an external store: its scroll and size events), to the nearest `step` pixels, so a
// grid draws again when what it shows can change and not at every pixel of a scroll.
import { useCallback, useMemo, useSyncExternalStore } from 'react';

export interface ScrollSpan {
  /** Pixels scrolled down and to the right, down to a multiple of the step (0 on an axis that isn't followed). */
  top: number;
  left: number;
  /** The scroller's visible size: 0 until it is known. */
  width: number;
  height: number;
}

const UNKNOWN: ScrollSpan = { top: 0, left: 0, width: 0, height: 0 };

export function useScrollSpan(scroller: HTMLElement | null, axes: 'x' | 'both', step = 100): ScrollSpan {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!scroller) return () => undefined;
      scroller.addEventListener('scroll', notify, { passive: true });
      const resized = new ResizeObserver(notify);
      resized.observe(scroller);
      return () => {
        scroller.removeEventListener('scroll', notify);
        resized.disconnect();
      };
    },
    [scroller],
  );
  const read = useCallback(
    () => (scroller ? `${axes === 'both' ? Math.floor(scroller.scrollTop / step) * step : 0}|${Math.floor(scroller.scrollLeft / step) * step}|${scroller.clientWidth}|${axes === 'both' ? scroller.clientHeight : 0}` : ''),
    [scroller, axes, step],
  );
  const key = useSyncExternalStore(subscribe, read);
  return useMemo(() => {
    if (!key) return UNKNOWN;
    const [top, left, width, height] = key.split('|').map(Number);
    return { top, left, width, height };
  }, [key]);
}
