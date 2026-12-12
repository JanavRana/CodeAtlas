import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BUTTONS_STATE,
  DEFAULT_WINDOW_OPACITY,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_OPACITY,
  MIN_WINDOW_WIDTH,
  VIEWPORT_MARGIN,
  bringWindowToFront,
  clampOpacity,
  clampWindowRect,
  getDefaultWindowRect,
  normalizePersistedState,
  snapButtonToEdge,
} from './windowLayout';

describe('windowLayout', () => {
  const desktop = { width: 1440, height: 900 };

  it('computes expected default sizes for main and diagram windows', () => {
    const main = getDefaultWindowRect('main', desktop);
    expect(main.width).toBe(420);
    expect(main.height).toBe(560);
    expect(main.x).toBeGreaterThanOrEqual(VIEWPORT_MARGIN);
    expect(main.x + main.width).toBeLessThanOrEqual(desktop.width - VIEWPORT_MARGIN);

    const diagram = getDefaultWindowRect('diagram', desktop);
    expect(diagram.width).toBe(Math.round(1440 * 0.6));
    expect(diagram.height).toBe(Math.round(900 * 0.7));
    expect(diagram.x).toBe(Math.round((1440 - diagram.width) / 2));
    expect(diagram.y).toBe(Math.round((900 - diagram.height) / 2));
  });

  it('clamps oversized and out-of-bounds rects inside shrinking viewports', () => {
    const shrunk = { width: 640, height: 480 };
    const clamped = clampWindowRect(
      { x: 500, y: 400, width: 900, height: 700 },
      shrunk
    );
    expect(clamped.width).toBe(640 - VIEWPORT_MARGIN * 2);
    expect(clamped.height).toBe(480 - VIEWPORT_MARGIN * 2);
    expect(clamped.x).toBe(VIEWPORT_MARGIN);
    expect(clamped.y).toBe(VIEWPORT_MARGIN);

    const tiny = clampWindowRect({ x: -50, y: -20, width: 100, height: 100 }, desktop);
    expect(tiny.width).toBe(MIN_WINDOW_WIDTH);
    expect(tiny.height).toBe(MIN_WINDOW_HEIGHT);
    expect(tiny.x).toBe(VIEWPORT_MARGIN);
    expect(tiny.y).toBe(VIEWPORT_MARGIN);
  });

  it('snaps floating buttons to nearest horizontal edge and clamps vertical ratio', () => {
    expect(snapButtonToEdge(200, 450, desktop)).toEqual({
      edge: 'left',
      topRatio: 0.5,
    });
    expect(snapButtonToEdge(1200, -100, desktop)).toEqual({
      edge: 'right',
      topRatio: 0.05,
    });
    expect(snapButtonToEdge(1200, 5000, desktop)).toEqual({
      edge: 'right',
      topRatio: 0.95,
    });
  });

  it('clamps opacity to [0.6, 1.0]', () => {
    expect(clampOpacity(0.2)).toBe(MIN_WINDOW_OPACITY);
    expect(clampOpacity(1.5)).toBe(1);
    expect(clampOpacity(Number.NaN)).toBe(DEFAULT_WINDOW_OPACITY);
  });

  it('brings target window to end of z-order list', () => {
    expect(bringWindowToFront(['main', 'diagram'], 'main')).toEqual(['diagram', 'main']);
    expect(bringWindowToFront(['diagram', 'main'], 'main')).toEqual(['diagram', 'main']);
  });

  it('migrates v1 storage keys into main window/button and ignores corrupt inputs', () => {
    const migrated = normalizePersistedState(
      {
        v1ButtonPosition: { edge: 'left', topRatio: 0.3 },
        v1PanelOpacity: 0.4, // below new 0.6 min -> clamped to 0.6
      },
      desktop
    );
    expect(migrated.migratedFromV1).toBe(true);
    expect(migrated.buttons.main).toEqual({ edge: 'left', topRatio: 0.3 });
    expect(migrated.buttons.diagram).toEqual(DEFAULT_BUTTONS_STATE.diagram);
    expect(migrated.windows.main.opacity).toBe(0.6);
    expect(migrated.windows.diagram.opacity).toBe(DEFAULT_WINDOW_OPACITY);

    const corrupt = normalizePersistedState(
      {
        v2Buttons: 'bad',
        v2Windows: {
          main: { rect: { x: 2000, y: 2000, width: 9999, height: 9999 }, opacity: 0.1, isOpen: true },
          diagram: null,
        },
      },
      { width: 800, height: 600 }
    );
    expect(corrupt.migratedFromV1).toBe(false);
    expect(corrupt.buttons).toEqual(DEFAULT_BUTTONS_STATE);
    expect(corrupt.windows.main.isOpen).toBe(true);
    expect(corrupt.windows.main.opacity).toBe(0.6);
    expect(corrupt.windows.main.rect.width).toBe(800 - VIEWPORT_MARGIN * 2);
    expect(corrupt.windows.diagram.isOpen).toBe(false);
  });
});

