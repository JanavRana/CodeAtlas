export type WindowId = 'main' | 'diagram';
export type DockEdge = 'left' | 'right';

export interface ViewportSize {
  width: number;
  height: number;
}

export interface ButtonPosition {
  edge: DockEdge;
  /** Vertical center ratio (0..1) clamped to viewport bounds on render. */
  topRatio: number;
}

export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  rect: WindowRect;
  opacity: number;
  isOpen: boolean;
}

export type ButtonsState = Record<WindowId, ButtonPosition>;
export type WindowsState = Record<WindowId, WindowState>;

export const VIEWPORT_MARGIN = 12;
export const BUTTON_SIZE = 48;
export const BUTTON_MARGIN = 16;
export const MIN_WINDOW_WIDTH = 320;
export const MIN_WINDOW_HEIGHT = 280;
export const DEFAULT_WINDOW_OPACITY = 0.92;
export const MIN_WINDOW_OPACITY = 0.3;
export const MAX_WINDOW_OPACITY = 1.0;

export const DEFAULT_BUTTONS_STATE: ButtonsState = {
  main: { edge: 'right', topRatio: 0.56 },
  diagram: { edge: 'right', topRatio: 0.64 },
};

export function clamp(value: number, min: number, max: number): number {
  if (min > max) return min;
  return Math.min(max, Math.max(min, value));
}

export function clampOpacity(opacity: number): number {
  if (!Number.isFinite(opacity)) return DEFAULT_WINDOW_OPACITY;
  return Math.round(clamp(opacity, MIN_WINDOW_OPACITY, MAX_WINDOW_OPACITY) * 100) / 100;
}

export function clampButtonPosition(pos: ButtonPosition): ButtonPosition {
  return {
    edge: pos.edge === 'left' ? 'left' : 'right',
    topRatio: Number.isFinite(pos.topRatio) ? clamp(pos.topRatio, 0.05, 0.95) : 0.6,
  };
}

export function getButtonTopPx(topRatio: number, viewportHeight: number): number {
  const maxTop = Math.max(BUTTON_MARGIN, viewportHeight - BUTTON_SIZE - BUTTON_MARGIN);
  return clamp(topRatio * viewportHeight - BUTTON_SIZE / 2, BUTTON_MARGIN, maxTop);
}

export function getButtonLeftPx(edge: DockEdge, viewportWidth: number): number {
  return edge === 'left'
    ? BUTTON_MARGIN
    : Math.max(BUTTON_MARGIN, viewportWidth - BUTTON_SIZE - BUTTON_MARGIN);
}

export function snapButtonToEdge(
  centerX: number,
  centerY: number,
  viewport: ViewportSize
): ButtonPosition {
  const edge: DockEdge = centerX < viewport.width / 2 ? 'left' : 'right';
  const minCenterY = BUTTON_MARGIN + BUTTON_SIZE / 2;
  const maxCenterY = Math.max(minCenterY, viewport.height - BUTTON_MARGIN - BUTTON_SIZE / 2);
  const clampedCenterY = clamp(centerY, minCenterY, maxCenterY);
  const topRatio = clampedCenterY / Math.max(1, viewport.height);
  return clampButtonPosition({ edge, topRatio });
}

export function getDefaultWindowRect(id: WindowId, viewport: ViewportSize): WindowRect {
  const maxW = Math.max(MIN_WINDOW_WIDTH, viewport.width - VIEWPORT_MARGIN * 2);
  const maxH = Math.max(MIN_WINDOW_HEIGHT, viewport.height - VIEWPORT_MARGIN * 2);

  if (id === 'main') {
    const width = clamp(420, MIN_WINDOW_WIDTH, maxW);
    const height = clamp(560, MIN_WINDOW_HEIGHT, maxH);
    const x = clamp(viewport.width - width - 76, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, viewport.width - width - VIEWPORT_MARGIN));
    const y = clamp(Math.round((viewport.height - height) / 2), VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, viewport.height - height - VIEWPORT_MARGIN));
    return { x, y, width, height };
  }

  const width = clamp(Math.round(viewport.width * 0.6), MIN_WINDOW_WIDTH, maxW);
  const height = clamp(Math.round(viewport.height * 0.7), MIN_WINDOW_HEIGHT, maxH);
  const x = clamp(Math.round((viewport.width - width) / 2), VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, viewport.width - width - VIEWPORT_MARGIN));
  const y = clamp(Math.round((viewport.height - height) / 2), VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, viewport.height - height - VIEWPORT_MARGIN));
  return { x, y, width, height };
}

export function clampWindowRect(rect: WindowRect, viewport: ViewportSize): WindowRect {
  const maxW = Math.max(1, viewport.width - VIEWPORT_MARGIN * 2);
  const maxH = Math.max(1, viewport.height - VIEWPORT_MARGIN * 2);
  const effectiveMinW = Math.min(MIN_WINDOW_WIDTH, maxW);
  const effectiveMinH = Math.min(MIN_WINDOW_HEIGHT, maxH);

  const width = Math.round(
    clamp(Number.isFinite(rect.width) ? rect.width : effectiveMinW, effectiveMinW, maxW)
  );
  const height = Math.round(
    clamp(Number.isFinite(rect.height) ? rect.height : effectiveMinH, effectiveMinH, maxH)
  );

  const maxX = Math.max(VIEWPORT_MARGIN, viewport.width - width - VIEWPORT_MARGIN);
  const maxY = Math.max(VIEWPORT_MARGIN, viewport.height - height - VIEWPORT_MARGIN);

  const x = Math.round(
    clamp(Number.isFinite(rect.x) ? rect.x : VIEWPORT_MARGIN, VIEWPORT_MARGIN, maxX)
  );
  const y = Math.round(
    clamp(Number.isFinite(rect.y) ? rect.y : VIEWPORT_MARGIN, VIEWPORT_MARGIN, maxY)
  );

  return { x, y, width, height };
}

export function getDefaultWindowsState(viewport: ViewportSize): WindowsState {
  return {
    main: {
      rect: getDefaultWindowRect('main', viewport),
      opacity: DEFAULT_WINDOW_OPACITY,
      isOpen: false,
    },
    diagram: {
      rect: getDefaultWindowRect('diagram', viewport),
      opacity: DEFAULT_WINDOW_OPACITY,
      isOpen: false,
    },
  };
}

export function bringWindowToFront(order: WindowId[], target: WindowId): WindowId[] {
  const filtered = order.filter((id) => id !== target);
  return [...filtered, target];
}

export interface RawStorageSnapshot {
  v2Buttons?: unknown;
  v2Windows?: unknown;
  v1ButtonPosition?: unknown;
  v1PanelOpacity?: unknown;
}

function isValidButtonShape(val: unknown): val is ButtonPosition {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    (obj.edge === 'left' || obj.edge === 'right') &&
    typeof obj.topRatio === 'number' &&
    Number.isFinite(obj.topRatio)
  );
}

function normalizeWindowEntry(
  raw: unknown,
  fallback: WindowState,
  viewport: ViewportSize
): WindowState {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;

  const rawRect = obj.rect as Record<string, unknown> | undefined;
  const rect =
    rawRect &&
      typeof rawRect.x === 'number' &&
      typeof rawRect.y === 'number' &&
      typeof rawRect.width === 'number' &&
      typeof rawRect.height === 'number'
      ? clampWindowRect(
        {
          x: rawRect.x,
          y: rawRect.y,
          width: rawRect.width,
          height: rawRect.height,
        },
        viewport
      )
      : fallback.rect;

  const opacity =
    typeof obj.opacity === 'number' ? clampOpacity(obj.opacity) : fallback.opacity;
  const isOpen = typeof obj.isOpen === 'boolean' ? obj.isOpen : fallback.isOpen;

  return { rect, opacity, isOpen };
}

/**
 * Normalizes v2 storage records and gracefully migrates legacy Phase 1 v1 keys
 * (`codeatlas.v1.buttonPosition`, `codeatlas.v1.panelOpacity`) when v2 keys are absent.
 */
export function normalizePersistedState(
  raw: RawStorageSnapshot,
  viewport: ViewportSize
): { buttons: ButtonsState; windows: WindowsState; migratedFromV1: boolean } {
  const defaultWindows = getDefaultWindowsState(viewport);
  const v2ButtonsObj =
    raw.v2Buttons && typeof raw.v2Buttons === 'object'
      ? (raw.v2Buttons as Record<string, unknown>)
      : null;
  const v2WindowsObj =
    raw.v2Windows && typeof raw.v2Windows === 'object'
      ? (raw.v2Windows as Record<string, unknown>)
      : null;

  let migratedFromV1 = false;

  const mainButton = isValidButtonShape(v2ButtonsObj?.main)
    ? clampButtonPosition(v2ButtonsObj.main)
    : isValidButtonShape(raw.v1ButtonPosition)
      ? ((migratedFromV1 = true), clampButtonPosition(raw.v1ButtonPosition))
      : DEFAULT_BUTTONS_STATE.main;

  const diagramButton = isValidButtonShape(v2ButtonsObj?.diagram)
    ? clampButtonPosition(v2ButtonsObj.diagram)
    : DEFAULT_BUTTONS_STATE.diagram;

  const mainWindow = v2WindowsObj?.main
    ? normalizeWindowEntry(v2WindowsObj.main, defaultWindows.main, viewport)
    : typeof raw.v1PanelOpacity === 'number' && Number.isFinite(raw.v1PanelOpacity)
      ? ((migratedFromV1 = true),
      {
        ...defaultWindows.main,
        opacity: clampOpacity(raw.v1PanelOpacity),
      })
      : defaultWindows.main;

  const diagramWindow = v2WindowsObj?.diagram
    ? normalizeWindowEntry(v2WindowsObj.diagram, defaultWindows.diagram, viewport)
    : defaultWindows.diagram;

  return {
    buttons: { main: mainButton, diagram: diagramButton },
    windows: { main: mainWindow, diagram: diagramWindow },
    migratedFromV1,
  };
}

