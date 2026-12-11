// Columns resized by dragging the edge of their header (the console's results, the Data tab): the
// width each column was given, kept while the same result or table shows, and the handle itself.
// A double-click on the handle gives the column back its own width.
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { makeStyles, tokens } from '@fluentui/react-components';

const MIN = 40;
const MAX = 2000;

const useStyles = makeStyles({
  handle: {
    position: 'absolute',
    top: 0,
    right: '-4px',
    bottom: 0,
    width: '8px',
    zIndex: 3,
    cursor: 'col-resize',
    touchAction: 'none',
    '::after': {
      content: '""',
      position: 'absolute',
      top: '4px',
      bottom: '4px',
      left: '3px',
      width: '2px',
      borderRadius: '1px',
      backgroundColor: 'transparent',
    },
    ':hover::after': { backgroundColor: tokens.colorBrandStroke1 },
  },
});

/** The widths given by hand, by column key; emptied when `resetKey` changes (another result, another table). */
export function useColumnWidths(resetKey: unknown) {
  const [state, setState] = useState<{ key: unknown; widths: Record<string, number> }>({ key: resetKey, widths: {} });
  if (state.key !== resetKey) setState({ key: resetKey, widths: {} });
  const widths = state.key === resetKey ? state.widths : {};
  const drag = useRef<{ key: string; x: number; width: number; limit: number; moved: boolean } | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);

  useEffect(() => () => cleanup.current?.(), []);

  const commit = useCallback((key: string, w: number) => {
    setState((s) => (s.widths[key] === w ? s : { key: s.key, widths: { ...s.widths, [key]: w } }));
  }, []);

  /**
   * `preview` draws the width while the handle moves (once per animation frame, the grid changing the column itself)
   * and the width is kept in the state when the pointer is released; without it the state follows every frame.
   */
  const start = useCallback((key: string, width: number, e: ReactPointerEvent<HTMLElement>, limit = Math.max(MAX, width), preview?: (width: number) => void) => {
    e.preventDefault();
    e.stopPropagation();
    cleanup.current?.();
    drag.current = { key, x: e.clientX, width, limit, moved: false };
    const el = e.currentTarget;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // No active pointer (a synthetic event): window listeners still track the drag.
    }
    let frame = 0;
    let latest: number | null = null;
    const flush = (): void => {
      frame = 0;
      if (latest === null) return;
      if (preview) preview(latest);
      else commit(key, latest);
    };
    const move = (ev: PointerEvent): void => {
      const d = drag.current;
      if (!d) return;
      if (Math.abs(ev.clientX - d.x) >= 2) d.moved = true;
      latest = Math.round(Math.min(d.limit, Math.max(MIN, d.width + ev.clientX - d.x)));
      if (!frame) frame = window.requestAnimationFrame(flush);
    };
    const up = (): void => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      if (drag.current?.moved) {
        suppressClick.current = true;
        window.setTimeout(() => {
          suppressClick.current = false;
        }, 0);
      }
      if (latest !== null) commit(key, latest);
      drag.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      cleanup.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    cleanup.current = up;
  }, [commit]);

  const reset = useCallback((key: string) => {
    setState((s) => {
      if (!(key in s.widths)) return s;
      const widths = { ...s.widths };
      delete widths[key];
      return { key: s.key, widths };
    });
  }, []);

  const resetAll = useCallback(() => {
    setState((s) => (Object.keys(s.widths).length === 0 ? s : { key: s.key, widths: {} }));
  }, []);

  const consumeSuppressClick = useCallback((): boolean => {
    if (!suppressClick.current) return false;
    suppressClick.current = false;
    return true;
  }, []);

  return { widths, start, reset, resetAll, consumeSuppressClick };
}

/** The drag handle on a header cell's right edge (the cell must be positioned). */
export function ColumnResizer({ label, onStart, onReset }: { label: string; onStart: (e: ReactPointerEvent<HTMLElement>) => void; onReset: () => void }) {
  const styles = useStyles();
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label}`}
      title="Drag to resize · double-click: its own width"
      className={styles.handle}
      onPointerDown={onStart}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onReset();
      }}
    />
  );
}
