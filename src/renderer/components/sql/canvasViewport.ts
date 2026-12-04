// Pure pan-and-zoom viewport math for SQL schema diagrams (Model & Metro map).
// Kept dependency-free so `npm test` can run it directly in Node.

export interface ViewportState {
  x: number;
  y: number;
  zoom: number;
}

export interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_VIEWPORT: ViewportState = { x: 0, y: 0, zoom: 1 };
export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 2.5;
export const ZOOM_STEPS = [0.25, 0.35, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 2.5] as const;

/** The CSS transform of a diagram's stage for a view: written by the render and by a pan drawn on the DOM. */
export const viewTransform = (v: ViewportState): string => `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/**
 * Returns the viewport after zooming to `nextZoom` while keeping the world point
 * under viewport-relative `(anchorX, anchorY)` stationary.
 */
export function zoomAt(view: ViewportState, nextZoom: number, anchorX: number, anchorY: number): ViewportState {
  const z = clampZoom(nextZoom);
  const wx = (anchorX - view.x) / view.zoom;
  const wy = (anchorY - view.y) / view.zoom;
  return {
    x: anchorX - wx * z,
    y: anchorY - wy * z,
    zoom: z,
  };
}

/** Next discrete zoom level up (`dir = 1`) or down (`dir = -1`). */
export function stepZoom(current: number, dir: 1 | -1): number {
  const eps = 0.005;
  if (dir > 0) {
    return ZOOM_STEPS.find((z) => z > current + eps) ?? MAX_ZOOM;
  }
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
    if (ZOOM_STEPS[i] < current - eps) return ZOOM_STEPS[i];
  }
  return MIN_ZOOM;
}

/**
 * Computes a viewport that fits `content` cleanly inside `viewportWidth × viewportHeight`
 * with `padding` on each side, capped at `maxZoom`.
 */
export function fitRect(
  content: RectBox,
  viewportWidth: number,
  viewportHeight: number,
  padding = 32,
  maxZoom = 1,
): ViewportState {
  if (content.width <= 0 || content.height <= 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return DEFAULT_VIEWPORT;
  }
  const availW = Math.max(40, viewportWidth - padding * 2);
  const availH = Math.max(40, viewportHeight - padding * 2);
  const zoom = Math.min(maxZoom, clampZoom(Math.min(availW / content.width, availH / content.height)));
  return {
    x: (viewportWidth - content.width * zoom) / 2 - content.x * zoom,
    y: (viewportHeight - content.height * zoom) / 2 - content.y * zoom,
    zoom,
  };
}

/** Tight bounding box around a list of rectangles, or null when empty. */
export function boundsOfRects(rects: readonly RectBox[]): RectBox | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}
