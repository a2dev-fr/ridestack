// Drag-and-drop column reordering shared by the SQL console's result grids and the Data tab.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { makeStyles, tokens } from '@fluentui/react-components';
import { dropGap, isOrderChanged, moveColumn, targetIndexForGap, type ColumnSlot } from './columnOrder';

const DRAG_THRESHOLD_PX = 5;

export interface ColumnDragState {
  from: number;
  gap: number;
  to: number;
}

export const useColumnDragStyles = makeStyles({
  dragging: {
    opacity: 0.55,
    backgroundColor: tokens.colorNeutralBackground3,
    cursor: 'grabbing',
  },
  dropLeft: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '-2px',
    width: '3px',
    backgroundColor: tokens.colorBrandStroke1,
    pointerEvents: 'none',
    zIndex: 4,
  },
  dropRight: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: '-2px',
    width: '3px',
    backgroundColor: tokens.colorBrandStroke1,
    pointerEvents: 'none',
    zIndex: 4,
  },
});

export function ColumnDropMarker({ side }: { side: 'left' | 'right' }) {
  const styles = useColumnDragStyles();
  return <span aria-hidden="true" className={side === 'left' ? styles.dropLeft : styles.dropRight} />;
}

/**
 * Keeps the user's column order for `resetKey`, updating it via header pointer drags
 * or explicit moves. Header elements inside `containerRef` must carry `[data-col-header]`,
 * valued with the column's place in the order when the grid draws only the headers in view.
 */
export function useColumnReorder<T>(
  resetKey: unknown,
  initialOrder: readonly T[],
  containerRef: RefObject<HTMLElement | null>,
) {
  const [state, setState] = useState<{ key: unknown; order: T[] }>(() => ({ key: resetKey, order: [...initialOrder] }));
  if (state.key !== resetKey) setState({ key: resetKey, order: [...initialOrder] });
  const order = useMemo(() => (state.key === resetKey ? state.order : [...initialOrder]), [state, resetKey, initialOrder]);

  const [drag, setDrag] = useState<ColumnDragState | null>(null);
  const dragRef = useRef<ColumnDragState | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);

  useEffect(() => () => cleanup.current?.(), []);

  const readSlots = useCallback((): ColumnSlot[] => {
    const root = containerRef.current;
    if (!root) return [];
    const nodes = root.querySelectorAll<HTMLElement>('[data-col-header]');
    const slots: ColumnSlot[] = [];
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      const place = el.getAttribute('data-col-header');
      slots.push(place ? { left: r.left, width: r.width, index: Number(place) } : { left: r.left, width: r.width });
    }
    return slots;
  }, [containerRef]);

  const start = useCallback(
    (from: number, e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement | null)?.closest('[role="separator"]')) return;
      cleanup.current?.();
      const startX = e.clientX;
      let active = false;

      const move = (ev: PointerEvent): void => {
        if (!active) {
          if (Math.abs(ev.clientX - startX) < DRAG_THRESHOLD_PX) return;
          active = true;
          suppressClick.current = true;
        }
        const slots = readSlots();
        if (slots.length === 0) return;
        const gap = dropGap(slots, ev.clientX);
        const to = targetIndexForGap(from, gap);
        const prev = dragRef.current;
        if (prev && prev.from === from && prev.gap === gap && prev.to === to) return;
        const next: ColumnDragState = { from, gap, to };
        dragRef.current = next;
        setDrag(next);
      };

      const stop = (commit: boolean): void => {
        const current = dragRef.current;
        dragRef.current = null;
        setDrag(null);
        if (commit && active && current && current.to !== current.from) {
          setState((s) => ({ key: s.key, order: moveColumn(s.order, current.from, current.to) }));
        }
        if (active) {
          window.setTimeout(() => {
            suppressClick.current = false;
          }, 0);
        }
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        cleanup.current = null;
      };

      const onUp = (): void => stop(true);
      const onCancel = (): void => stop(false);

      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      cleanup.current = () => stop(false);
    },
    [readSlots],
  );

  const moveBy = useCallback((from: number, to: number) => {
    setState((s) => ({ key: s.key, order: moveColumn(s.order, from, to) }));
  }, []);

  const resetOrder = useCallback(() => {
    setState((s) => ({ key: s.key, order: [...initialOrder] }));
  }, [initialOrder]);

  const consumeSuppressClick = useCallback((): boolean => {
    if (!suppressClick.current) return false;
    suppressClick.current = false;
    return true;
  }, []);

  const isReordered = useMemo(() => isOrderChanged(order, initialOrder), [order, initialOrder]);

  return { order, drag, start, moveBy, resetOrder, isReordered, consumeSuppressClick };
}
