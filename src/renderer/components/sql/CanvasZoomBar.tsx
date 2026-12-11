// Shared pan-and-zoom hook and floating zoom toolbar for SQL schema diagrams (Model & Metro map).
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Button, Tooltip, makeStyles, tokens } from '@fluentui/react-components';
import { ZoomFit16Regular, ZoomIn16Regular, ZoomOut16Regular } from '@fluentui/react-icons';
import { DEFAULT_VIEWPORT, MAX_ZOOM, MIN_ZOOM, fitRect, stepZoom, zoomAt, type RectBox, type ViewportState } from './canvasViewport';

const PAN_THRESHOLD_PX = 4;

const useStyles = makeStyles({
  bar: {
    position: 'absolute',
    right: '12px',
    bottom: '12px',
    zIndex: 5,
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
    padding: '2px 4px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow8,
  },
  pct: {
    minWidth: '48px',
    fontVariantNumeric: 'tabular-nums',
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightRegular,
  },
});

interface Options {
  /** Resets viewport to 100% when this key changes (e.g. another database). */
  resetKey?: unknown;
  /** 'always' zooms on any wheel event; 'ctrl' zooms on Ctrl/Cmd+wheel (leaving page scroll untouched). */
  wheelZoom: 'always' | 'ctrl';
  /** Return false to ignore left-button pointerdown (e.g. clicking a card). Middle button & Space always pan. */
  canStartPan?: (e: ReactPointerEvent<HTMLElement>) => boolean;
  /** Bounds of the diagram content in world coordinates, used by Fit to view. */
  getFitBounds: () => RectBox | null;
  /** Called when a primary-button pointerdown without dragging ends on the background. */
  onBackgroundClick?: (e: PointerEvent) => void;
  /**
   * Draws the view while a drag pans it, on the DOM, in place of a render each frame: the diagram renders
   * once when the drag ends, with the view it ended on. It must write what the render writes from `view`.
   */
  onPanFrame?: (view: ViewportState) => void;
}

export function useCanvasViewport({ resetKey, wheelZoom, canStartPan, getFitBounds, onBackgroundClick, onPanFrame }: Options) {
  const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null);
  const viewportElRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useCallback((el: HTMLDivElement | null) => {
    viewportElRef.current = el;
    setViewportEl(el);
  }, []);
  const [state, setState] = useState<{ key: unknown; view: ViewportState }>({ key: resetKey, view: DEFAULT_VIEWPORT });
  if (state.key !== resetKey) setState({ key: resetKey, view: DEFAULT_VIEWPORT });
  const view = state.key === resetKey ? state.view : DEFAULT_VIEWPORT;

  const viewNow = useRef(view);
  useLayoutEffect(() => {
    viewNow.current = view;
  }, [view]);

  const setView = useCallback((updater: ViewportState | ((prev: ViewportState) => ViewportState)) => {
    setState((s) => ({
      key: s.key,
      view: typeof updater === 'function' ? updater(s.view) : updater,
    }));
  }, []);

  const [panning, setPanning] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const spaceRef = useRef(false);
  const cleanupPan = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);

  // Track Space key to let users pan from anywhere on the visible diagram (when not on a field or interactive control).
  useEffect(() => {
    const isInteractiveOrInput = (t: EventTarget | null): boolean => {
      if (!(t instanceof HTMLElement)) return false;
      const tag = t.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || t.isContentEditable) {
        return true;
      }
      return !!t.closest('[role="button"], [role="tab"], [role="treeitem"], [role="menuitem"], [role="checkbox"], [role="option"]');
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      const el = viewportElRef.current;
      if (!el || el.offsetParent === null) return;
      if (e.code === 'Space' && !e.repeat && !isInteractiveOrInput(e.target)) {
        spaceRef.current = true;
        setSpaceDown(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.code === 'Space') {
        spaceRef.current = false;
        setSpaceDown(false);
      }
    };
    const onBlur = (): void => {
      spaceRef.current = false;
      setSpaceDown(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  useEffect(() => () => cleanupPan.current?.(), []);

  // Native non-passive wheel listener so zoom never triggers browser zoom or passive-listener warnings.
  useEffect(() => {
    const el = viewportEl;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      if (wheelZoom === 'ctrl' && !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const anchorX = e.clientX - rect.left;
      const anchorY = e.clientY - rect.top;
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const clamped = Math.max(-200, Math.min(200, delta));
      const factor = Math.exp(-clamped * 0.0022);
      setView((v) => zoomAt(v, v.zoom * factor, anchorX, anchorY));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [viewportEl, wheelZoom, setView]);

  const onBgClickRef = useRef(onBackgroundClick);
  const onPanFrameRef = useRef(onPanFrame);
  useLayoutEffect(() => {
    onBgClickRef.current = onBackgroundClick;
    onPanFrameRef.current = onPanFrame;
  });

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if ((e.target as HTMLElement | null)?.closest('[data-zoom-bar]')) return;
      const middle = e.button === 1;
      const primary = e.button === 0;
      if (!middle && !primary) return;
      if (primary && !spaceRef.current && canStartPan && !canStartPan(e)) return;

      if (middle) e.preventDefault();
      cleanupPan.current?.();

      const startX = e.clientX;
      const startY = e.clientY;
      const startView = viewNow.current;
      let moved = false;
      let frame = 0;
      let last = { x: startX, y: startY };

      // The view the drag has reached, with the zoom the viewport has now.
      const reached = (): ViewportState => ({
        ...viewNow.current,
        x: startView.x + (last.x - startX),
        y: startView.y + (last.y - startY),
      });

      const move = (ev: PointerEvent): void => {
        last = { x: ev.clientX, y: ev.clientY };
        if (!moved && Math.hypot(last.x - startX, last.y - startY) >= PAN_THRESHOLD_PX) {
          moved = true;
          suppressClick.current = true;
          setPanning(true);
        }
        if (!moved || frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          const draw = onPanFrameRef.current;
          if (draw) {
            const v = reached();
            viewNow.current = v;
            draw(v);
            return;
          }
          setView((v) => ({
            ...v,
            x: startView.x + (last.x - startX),
            y: startView.y + (last.y - startY),
          }));
        });
      };

      const stop = (ev?: PointerEvent): void => {
        if (frame) cancelAnimationFrame(frame);
        // A drag drawn on the DOM renders once, where it ended.
        if (moved && onPanFrameRef.current) {
          const v = reached();
          viewNow.current = v;
          onPanFrameRef.current(v);
          setView(v);
        }
        setPanning(false);
        if (moved) {
          window.setTimeout(() => {
            suppressClick.current = false;
          }, 0);
        } else if (primary && ev && onBgClickRef.current) {
          onBgClickRef.current(ev);
        }
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        cleanupPan.current = null;
      };

      const onUp = (ev: PointerEvent): void => stop(ev);
      const onCancel = (): void => stop();

      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      cleanupPan.current = () => stop();
    },
    [canStartPan, setView],
  );

  const zoomAroundCenter = useCallback(
    (nextZoomFor: (current: number) => number) => {
      const el = viewportElRef.current;
      const cx = el ? el.clientWidth / 2 : 0;
      const cy = el ? el.clientHeight / 2 : 0;
      setView((v) => zoomAt(v, nextZoomFor(v.zoom), cx, cy));
    },
    [setView],
  );

  const zoomIn = useCallback(() => zoomAroundCenter((z) => stepZoom(z, 1)), [zoomAroundCenter]);
  const zoomOut = useCallback(() => zoomAroundCenter((z) => stepZoom(z, -1)), [zoomAroundCenter]);
  const resetZoom = useCallback(() => setView(DEFAULT_VIEWPORT), [setView]);

  const fitToView = useCallback(() => {
    const el = viewportElRef.current;
    const bounds = getFitBounds();
    if (!el || !bounds) {
      setView(DEFAULT_VIEWPORT);
      return;
    }
    setView(fitRect(bounds, el.clientWidth, el.clientHeight));
  }, [getFitBounds, setView]);

  const consumeSuppressClick = useCallback((): boolean => {
    if (!suppressClick.current) return false;
    suppressClick.current = false;
    return true;
  }, []);

  const onViewportKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLElement>): void => {
      if (e.target !== e.currentTarget) return;
      const PAN_STEP = 48;
      switch (e.key) {
        case '+':
        case '=':
          e.preventDefault();
          zoomIn();
          break;
        case '-':
          e.preventDefault();
          zoomOut();
          break;
        case '0':
          e.preventDefault();
          fitToView();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          setView((v) => ({ ...v, x: v.x + PAN_STEP }));
          break;
        case 'ArrowRight':
          e.preventDefault();
          setView((v) => ({ ...v, x: v.x - PAN_STEP }));
          break;
        case 'ArrowUp':
          e.preventDefault();
          setView((v) => ({ ...v, y: v.y + PAN_STEP }));
          break;
        case 'ArrowDown':
          e.preventDefault();
          setView((v) => ({ ...v, y: v.y - PAN_STEP }));
          break;
      }
    },
    [fitToView, setView, zoomIn, zoomOut],
  );

  return {
    viewportRef,
    /** The element `viewportRef` is on, for what draws a pan on the DOM (`onPanFrame`). */
    viewportElRef,
    view,
    viewNow,
    panning,
    spaceDown,
    onPointerDown,
    onKeyDown: onViewportKeyDown,
    zoomIn,
    zoomOut,
    resetZoom,
    fitToView,
    consumeSuppressClick,
  };
}

export const CanvasZoomBar = memo(function CanvasZoomBar({
  zoom,
  onZoomOut,
  onZoomIn,
  onReset,
  onFit,
}: {
  zoom: number;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onReset: () => void;
  onFit: () => void;
}) {
  const styles = useStyles();
  const pct = Math.round(zoom * 100);
  return (
    <div
      data-zoom-bar=""
      className={styles.bar}
      role="toolbar"
      aria-label="Diagram zoom"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <Tooltip relationship="label" content="Zoom out">
        <Button size="small" appearance="subtle" icon={<ZoomOut16Regular />} aria-label="Zoom out" disabled={zoom <= MIN_ZOOM + 0.005} onClick={onZoomOut} />
      </Tooltip>
      <Tooltip relationship="label" content="Reset view (100%)">
        <Button size="small" appearance="subtle" className={styles.pct} onClick={onReset}>
          {pct}%
        </Button>
      </Tooltip>
      <Tooltip relationship="label" content="Zoom in">
        <Button size="small" appearance="subtle" icon={<ZoomIn16Regular />} aria-label="Zoom in" disabled={zoom >= MAX_ZOOM - 0.005} onClick={onZoomIn} />
      </Tooltip>
      <Tooltip relationship="label" content="Fit diagram to view">
        <Button size="small" appearance="subtle" icon={<ZoomFit16Regular />} aria-label="Fit diagram to view" onClick={onFit} />
      </Tooltip>
    </div>
  );
});
