import { describe, expect, it } from 'vitest';
import {
  MAX_SCALE,
  MIN_SCALE,
  RESET_TRANSFORM,
  clampScale,
  computeFitTransform,
  panBy,
  zoomAtPoint,
} from './panZoom';

describe('panZoom', () => {
  it('clamps scale within [MIN_SCALE, MAX_SCALE]', () => {
    expect(clampScale(0.05)).toBe(MIN_SCALE);
    expect(clampScale(10)).toBe(MAX_SCALE);
    expect(clampScale(Number.NaN)).toBe(1);
    expect(clampScale(1.5)).toBe(1.5);
  });

  it('pans linearly by delta', () => {
    expect(panBy({ x: 10, y: -5, scale: 1.5 }, 25, 15)).toEqual({
      x: 35,
      y: 10,
      scale: 1.5,
    });
  });

  it('zooms around the focal cursor point so that point remains fixed on screen', () => {
    const initial = { x: 40, y: 20, scale: 1 };
    const focalX = 240;
    const focalY = 120;
    // Content coordinate under cursor before zoom: (240 - 40)/1 = 200, (120 - 20)/1 = 100
    const zoomed = zoomAtPoint(initial, 2, focalX, focalY);
    expect(zoomed.scale).toBe(2);
    // Screen position of content coordinate (200, 100) after zoom must still equal (240, 120)
    expect(200 * zoomed.scale + zoomed.x).toBe(focalX);
    expect(100 * zoomed.scale + zoomed.y).toBe(focalY);

    // Clamps when zooming past MAX_SCALE
    const maxed = zoomAtPoint(zoomed, 99, focalX, focalY);
    expect(maxed.scale).toBe(MAX_SCALE);
  });

  it('computes centered fit transform with padding and handles zero sizes', () => {
    const fitLarge = computeFitTransform(800, 600, 1600, 1200, 24);
    // Available: 752 x 552 -> 552/1200 = 0.46
    expect(fitLarge.scale).toBeCloseTo(552 / 1200, 5);
    expect(fitLarge.x).toBeCloseTo((800 - 1600 * fitLarge.scale) / 2, 5);
    expect(fitLarge.y).toBeCloseTo((600 - 1200 * fitLarge.scale) / 2, 5);

    expect(computeFitTransform(0, 500, 100, 100)).toEqual(RESET_TRANSFORM);
    expect(computeFitTransform(800, 600, 0, 100)).toEqual(RESET_TRANSFORM);
  });
});

