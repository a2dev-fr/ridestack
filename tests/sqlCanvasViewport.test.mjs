// Unit tests for SQL diagram pan-and-zoom math (src/renderer/components/sql/canvasViewport.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  boundsOfRects,
  clampZoom,
  fitRect,
  stepZoom,
  viewTransform,
  zoomAt,
} from '../src/renderer/components/sql/canvasViewport.ts';

describe('clampZoom', () => {
  it('keeps zoom within MIN_ZOOM and MAX_ZOOM', () => {
    assert.equal(clampZoom(0.01), MIN_ZOOM);
    assert.equal(clampZoom(10), MAX_ZOOM);
    assert.equal(clampZoom(1.25), 1.25);
    assert.equal(clampZoom(Number.NaN), 1);
  });
});

describe('zoomAt', () => {
  it('keeps the world point under the anchor stationary', () => {
    const start = { x: 40, y: 20, zoom: 1 };
    const anchorX = 240;
    const anchorY = 120;
    // World point under anchor: (200, 100).
    const zoomed = zoomAt(start, 2, anchorX, anchorY);
    assert.equal(zoomed.zoom, 2);
    assert.equal(zoomed.x + 200 * zoomed.zoom, anchorX);
    assert.equal(zoomed.y + 100 * zoomed.zoom, anchorY);
  });
});

describe('stepZoom', () => {
  it('steps up and down through discrete zoom stops', () => {
    assert.equal(stepZoom(1, 1), 1.25);
    assert.equal(stepZoom(1, -1), 0.9);
    assert.equal(stepZoom(MAX_ZOOM, 1), MAX_ZOOM);
    assert.equal(stepZoom(MIN_ZOOM, -1), MIN_ZOOM);
  });
});

describe('fitRect', () => {
  it('centers and scales content inside the viewport without exceeding maxZoom', () => {
    const v = fitRect({ x: 20, y: 20, width: 1000, height: 500 }, 564, 364, 32, 1);
    assert.equal(v.zoom, 0.5);
    // Content center (520, 270) maps to viewport center (282, 182).
    assert.equal(v.x + 520 * v.zoom, 282);
    assert.equal(v.y + 270 * v.zoom, 182);
  });

  it('caps at 100% when content already fits', () => {
    const v = fitRect({ x: 0, y: 0, width: 200, height: 100 }, 800, 600, 32, 1);
    assert.equal(v.zoom, 1);
    assert.equal(v.x, 300);
    assert.equal(v.y, 250);
  });
});

describe('boundsOfRects', () => {
  it('returns the tight bounding box or null when empty', () => {
    assert.equal(boundsOfRects([]), null);
    assert.deepEqual(
      boundsOfRects([
        { x: 24, y: 50, width: 230, height: 120 },
        { x: 300, y: 20, width: 230, height: 200 },
      ]),
      { x: 24, y: 20, width: 506, height: 200 },
    );
  });
});

describe('viewTransform', () => {
  it('writes the stage transform the render and a pan drawn on the DOM share', () => {
    assert.equal(viewTransform({ x: 12, y: -30.5, zoom: 0.75 }), 'translate(12px, -30.5px) scale(0.75)');
    assert.equal(viewTransform({ x: 0, y: 0, zoom: 1 }), 'translate(0px, 0px) scale(1)');
  });
});
