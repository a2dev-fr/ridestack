import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import {
  clampOffset,
  dropIndex,
  edgeSpeed,
  scrollToShow,
  shiftOf,
  slotAlong,
  spanAlong,
  stackDrop,
  type Axis,
  type StackSpan,
  type TabSlot,
} from '../tabDrag';

/** How far the pointer moves along the row (or the rail) before a press on a tab becomes a drag (px). */
const DRAG_THRESHOLD = 5;
/** Within this distance of either end of the row (or past it), a dragged tab scrolls the row (px). */
const SCROLL_ZONE = 32;
/** The fastest the row scrolls under a dragged tab (px per frame). */
const SCROLL_SPEED = 14;
/**
 * The width of the fade at an end of the row where tabs are hidden (TabStrip's CSS):
 * the tab shown, or dragged, is kept clear of it (px).
 */
const FADE = 24;

interface Drag {
  id: string;
  from: number;
  to: number;
  dx: number;
  width: number;
  /** Another stack it is over, which refuses it (7A). */
  over: string | null;
}

interface Press {
  id: string;
  pointerId: number;
  /** Where the pointer was pressed, and is now, along the strip's axis. */
  x: number;
  lastX: number;
  scroll: number;
  started: boolean;
  from: number;
  slots: TabSlot[];
  /** Its stack's tabs, from `start` to `end` (excluded) of `slots`, and every stack's span. */
  own: { key: string; start: number; end: number } | null;
  spans: StackSpan[];
  frame: number;
}

export interface TabStrip {
  /** The row of tabs (or the rail's list): the scrolling element, holding the `data-tab-id` elements. */
  ref: React.RefObject<HTMLDivElement | null>;
  /** The tab being dragged, if any. */
  draggedId: string | null;
  /** The other stack the dragged tab is over, which refuses it; null otherwise. */
  overStack: string | null;
  /** Tabs hidden before and after the part of the row shown. */
  more: { before: boolean; after: boolean };
  /** How far the tab at `index` is moved while a tab is dragged (px). */
  offsetOf: (index: number) => number;
  onTabPointerDown: (id: string, e: React.PointerEvent<HTMLElement>) => void;
  onWheel: (e: React.WheelEvent<HTMLDivElement>) => void;
}

interface Options {
  activate: (id: string) => void;
  move: (id: string, to: number) => void;
  /** Off while the tabs are hidden (the blocking screen of a required update). */
  enabled: boolean;
  /** Whether Ctrl+Shift+PageUp/PageDown reorders tabs globally (default: true). */
  keyboard?: boolean;
  /** The row runs along x (default); the vertical rail (8A) along y. */
  axis?: Axis;
  /**
   * Tabs stacked by environment (7A): a tab's stack. A tab then moves only within its stack;
   * dropped over another (or moved past its stack's end by the keyboard), it is refused.
   */
  stackOf?: (id: string) => string;
  /** A tab refused by another stack (`over`), dropped there or moved into it by the keyboard. */
  onRefuse?: (id: string, over: string) => void;
}

/**
 * Where each tab of the row is, and each stack (its label included), in the row's own coordinates
 * (its scroll included). Tabs may sit in stacks (`data-stack-key`) rather than right in the row.
 */
function measure(strip: HTMLElement, axis: Axis): { ids: string[]; slots: TabSlot[]; spans: StackSpan[] } {
  const base = contentStart(strip, axis);
  const tabs = [...strip.querySelectorAll<HTMLElement>('[data-tab-id]')];
  const stacks = [...strip.querySelectorAll<HTMLElement>('[data-stack-key]')];
  return {
    ids: tabs.map((el) => el.dataset.tabId ?? ''),
    slots: tabs.map((el) => slotAlong(el.getBoundingClientRect(), base, axis)),
    spans: stacks.map((el) => spanAlong(el.dataset.stackKey ?? '', el.getBoundingClientRect(), base, axis)),
  };
}

/** The strip's scroll, length shown and whole length along its axis. */
const scrollOf = (strip: HTMLElement, axis: Axis): number => (axis === 'x' ? strip.scrollLeft : strip.scrollTop);
const clientOf = (strip: HTMLElement, axis: Axis): number => (axis === 'x' ? strip.clientWidth : strip.clientHeight);
const lengthOf = (strip: HTMLElement, axis: Axis): number => (axis === 'x' ? strip.scrollWidth : strip.scrollHeight);
/** Where the strip's content starts on screen along its axis (its edge minus its scroll). */
function contentStart(strip: HTMLElement, axis: Axis): number {
  const r = strip.getBoundingClientRect();
  return (axis === 'x' ? r.left : r.top) - scrollOf(strip, axis);
}
/** A strip keeps its axis: the row and the rail are different TabStrips. */
const axisOf = (options: Options): Axis => options.axis ?? 'x';
const pointerAlong = (e: { clientX: number; clientY: number }, axis: Axis): number =>
  axis === 'x' ? e.clientX : e.clientY;

const modalOpen = (): boolean => !!document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]');

/**
 * The row of connection tabs (TabStrip): a tab dragged along it takes another place
 * (the others slide aside, it never leaves the row), Ctrl Shift PageUp / PageDown moves
 * the tab shown. Stacked by environment (`stackOf`), a tab lands only within its stack. Tabs that no longer fit scroll: with the wheel, under a tab dragged to
 * either end, and to the tab shown. The vertical rail (8A, `axis: 'y'`) does the same along y.
 */
export function useTabStrip(ids: readonly string[], activeId: string, options: Options): TabStrip {
  const ref = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [more, setMore] = useState({ before: false, after: false });
  const press = useRef<Press | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const optionsRef = useRef(options);
  const idsRef = useRef(ids);
  useEffect(() => {
    optionsRef.current = options;
    idsRef.current = ids;
  });
  const order = ids.join('\n');
  const draggedId = drag?.id ?? null;

  const measureMore = useCallback((): void => {
    const strip = ref.current;
    if (!strip) return;
    const axis = axisOf(optionsRef.current);
    const before = scrollOf(strip, axis) > 1;
    const after = scrollOf(strip, axis) + clientOf(strip, axis) < lengthOf(strip, axis) - 1;
    setMore((m) => (m.before === before && m.after === after ? m : { before, after }));
  }, []);

  /** Places the dragged tab under the pointer, the row's scroll included. */
  const follow = useCallback((): void => {
    const p = press.current;
    const strip = ref.current;
    if (!p?.started || !strip) return;
    // The tab stays in the part of the row shown, clear of a fade (which thins out as
    // the row reaches its end), while the row scrolls under it.
    const axis = axisOf(optionsRef.current);
    const left = scrollOf(strip, axis);
    const hiddenAfter = lengthOf(strip, axis) - clientOf(strip, axis) - left;
    const view = {
      start: left + Math.min(FADE, Math.max(0, left)),
      end: left + clientOf(strip, axis) - Math.min(FADE, Math.max(0, hiddenAfter)),
    };
    const dx = clampOffset(p.slots, p.from, p.lastX - p.x + (left - p.scroll), view);
    // Stacked, it follows the pointer over the whole row but lands only within its stack.
    const drop = p.own
      ? stackDrop(p.slots, p.from, dx, p.own, p.spans)
      : { to: dropIndex(p.slots, p.from, dx), over: null };
    const next: Drag = { id: p.id, from: p.from, to: drop.to, dx, width: p.slots[p.from].width, over: drop.over };
    const last = dragRef.current;
    // Nothing moved (the row's scroll tick, a pointer that stayed): nothing to draw again.
    if (
      last &&
      last.id === next.id &&
      last.from === next.from &&
      last.to === next.to &&
      last.dx === next.dx &&
      last.width === next.width &&
      last.over === next.over
    )
      return;
    dragRef.current = next;
    setDrag(next);
  }, []);

  // The row's edges: a fade where tabs are hidden, measured again as it scrolls or resizes.
  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const onScroll = (): void => {
      measureMore();
      follow();
    };
    strip.addEventListener('scroll', onScroll, { passive: true });
    const resized = new ResizeObserver(measureMore);
    resized.observe(strip);
    for (const el of strip.querySelectorAll('[data-tab-id], [data-stack-key]')) resized.observe(el);
    measureMore();
    return () => {
      strip.removeEventListener('scroll', onScroll);
      resized.disconnect();
    };
  }, [order, options.enabled, measureMore, follow]);

  // The tab shown is scrolled into view: opened, chosen, moved by the keyboard, or dropped.
  useEffect(() => {
    const strip = ref.current;
    if (!strip || draggedId) return;
    const tab = [...strip.querySelectorAll<HTMLElement>('[data-tab-id]')].find((el) => el.dataset.tabId === activeId);
    if (!tab) return;
    // In the row's coordinates: offsetLeft would be the tab's stack's.
    const axis = axisOf(optionsRef.current);
    const slot = slotAlong(tab.getBoundingClientRect(), contentStart(strip, axis), axis);
    const scroll = scrollOf(strip, axis);
    const target = scrollToShow(slot.left, slot.left + slot.width, scroll, clientOf(strip, axis), FADE);
    if (Math.abs(target - scroll) < 1) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    strip.scrollTo({ [axis === 'x' ? 'left' : 'top']: target, behavior: reduce ? 'auto' : 'smooth' });
  }, [activeId, order, draggedId, options.enabled]);

  // Ctrl Shift PageUp / PageDown: the tab shown moves one place left or right.
  useEffect(() => {
    if (!options.enabled || options.keyboard === false) return;
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return;
      if (e.key !== 'PageUp' && e.key !== 'PageDown') return;
      if (modalOpen() || press.current) return;
      e.preventDefault();
      const shown = idsRef.current;
      const index = shown.indexOf(activeId);
      const neighbour = shown[index + (e.key === 'PageUp' ? -1 : 1)];
      if (index < 0 || neighbour === undefined) return;
      const { stackOf, onRefuse, move } = optionsRef.current;
      // Stacked: the tab moves within its stack; past its end, the next stack refuses it.
      if (stackOf && stackOf(neighbour) !== stackOf(activeId)) onRefuse?.(activeId, stackOf(neighbour));
      else move(activeId, index + (e.key === 'PageUp' ? -1 : 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeId, options.enabled, options.keyboard]);

  // A press still held when the tabs are hidden ends with them, the tab put back.
  const endPress = useRef<((drop: boolean) => void) | null>(null);
  useEffect(() => {
    if (!options.enabled) endPress.current?.(false);
  }, [options.enabled]);

  const onTabPointerDown = useCallback(
    (id: string, e: React.PointerEvent<HTMLElement>): void => {
      const strip = ref.current;
      if (!strip || e.button !== 0 || press.current) return;
      // The close button and inline rename input handle their own clicks; they don't drag.
      if ((e.target as Element).closest('[data-tab-close], [data-tab-rename]')) return;
      const axis = axisOf(optionsRef.current);
      const p: Press = {
        id,
        pointerId: e.pointerId,
        x: pointerAlong(e, axis),
        lastX: pointerAlong(e, axis),
        scroll: scrollOf(strip, axis),
        started: false,
        from: -1,
        slots: [],
        own: null,
        spans: [],
        frame: 0,
      };
      press.current = p;

      // Near an end of the row, or past it, the row scrolls under the dragged tab: the
      // closer to the end, the faster. The tab itself stops at the first or last place.
      const scrollStep = (): void => {
        if (press.current !== p) return;
        const r = strip.getBoundingClientRect();
        const speed =
          axis === 'x'
            ? edgeSpeed(p.lastX, r.left, r.right, SCROLL_ZONE)
            : edgeSpeed(p.lastX, r.top, r.bottom, SCROLL_ZONE);
        if (speed !== 0) {
          if (axis === 'x') strip.scrollLeft += speed * SCROLL_SPEED;
          else strip.scrollTop += speed * SCROLL_SPEED;
        }
        p.frame = requestAnimationFrame(scrollStep);
      };

      const end = (drop: boolean): void => {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onCancel, true);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('selectstart', noSelect, true);
        cancelAnimationFrame(p.frame);
        if (press.current === p) press.current = null;
        if (endPress.current === end) endPress.current = null;
        if (!p.started) return;
        if (strip.hasPointerCapture(p.pointerId)) strip.releasePointerCapture(p.pointerId);
        const last = dragRef.current;
        dragRef.current = null;
        setDrag(null);
        if (!drop) return;
        if (last?.over) optionsRef.current.onRefuse?.(last.id, last.over);
        else if (last && last.to !== last.from) optionsRef.current.move(last.id, last.to);
        // The click that ends a drag isn't a click on a tab.
        const swallow = (ev: MouseEvent): void => {
          ev.stopPropagation();
          ev.preventDefault();
        };
        window.addEventListener('click', swallow, true);
        setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      };
      const onMove = (ev: PointerEvent): void => {
        if (ev.pointerId !== p.pointerId) return;
        p.lastX = pointerAlong(ev, axis);
        if (!p.started) {
          if (Math.abs(p.lastX - p.x) < DRAG_THRESHOLD) return;
          const { ids: shown, slots, spans } = measure(strip, axis);
          const from = shown.indexOf(id);
          if (from < 0) return end(false);
          p.started = true;
          p.slots = slots;
          p.from = from;
          const stackOf = optionsRef.current.stackOf;
          if (stackOf) {
            // Its stack's tabs are side by side in the row.
            const key = stackOf(id);
            let start = from;
            let stop = from + 1;
            while (start > 0 && stackOf(shown[start - 1]) === key) start--;
            while (stop < shown.length && stackOf(shown[stop]) === key) stop++;
            p.own = { key, start, end: stop };
            p.spans = spans;
          }
          strip.setPointerCapture(p.pointerId);
          // As in a browser: the tab taken is the tab shown.
          optionsRef.current.activate(id);
          p.frame = requestAnimationFrame(scrollStep);
        }
        follow();
      };
      const onUp = (ev: PointerEvent): void => {
        if (ev.pointerId === p.pointerId) end(true);
      };
      const onCancel = (ev: PointerEvent): void => {
        if (ev.pointerId === p.pointerId) end(false);
      };
      // Escape puts the tab back where it was.
      const onKey = (ev: KeyboardEvent): void => {
        if (ev.key !== 'Escape' || !p.started) return;
        ev.preventDefault();
        ev.stopPropagation();
        end(false);
      };
      const onBlur = (): void => end(false);
      const noSelect = (ev: Event): void => ev.preventDefault();
      endPress.current = end;
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onCancel, true);
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('blur', onBlur);
      window.addEventListener('selectstart', noSelect, true);
    },
    [follow],
  );

  const onWheel = useCallback((e: React.WheelEvent<HTMLDivElement>): void => {
    const strip = ref.current;
    // The rail scrolls with the wheel by itself.
    if (axisOf(optionsRef.current) === 'y') return;
    // Shift + wheel and sideways wheels already scroll the row.
    if (!strip || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    if (strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollLeft += e.deltaY;
  }, []);

  const offsetOf = useCallback(
    (index: number): number => {
      if (!drag) return 0;
      return index === drag.from ? drag.dx : shiftOf(index, drag.from, drag.to, drag.width);
    },
    [drag],
  );

  return { ref, draggedId, overStack: drag?.over ?? null, more, offsetOf, onTabPointerDown, onWheel };
}
