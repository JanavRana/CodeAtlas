export type DockEdge = 'left' | 'right';

export interface ButtonPosition {
  edge: DockEdge;
  /** Vertical center ratio (0..1) clamped to viewport bounds on render. */
  topRatio: number;
}

const POSITION_KEY = 'codeatlas.v1.buttonPosition';
const OPACITY_KEY = 'codeatlas.v1.panelOpacity';

export const DEFAULT_BUTTON_POSITION: ButtonPosition = {
  edge: 'right',
  topRatio: 0.72,
};

export const DEFAULT_PANEL_OPACITY = 0.85;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export async function loadButtonPosition(): Promise<ButtonPosition> {
  try {
    const data = await chrome.storage.local.get(POSITION_KEY);
    const saved = data[POSITION_KEY] as Partial<ButtonPosition> | undefined;
    if (
      saved &&
      (saved.edge === 'left' || saved.edge === 'right') &&
      typeof saved.topRatio === 'number' &&
      Number.isFinite(saved.topRatio)
    ) {
      return { edge: saved.edge, topRatio: clamp(saved.topRatio, 0.05, 0.95) };
    }
  } catch {
    // Fallback to defaults if storage is unavailable
  }
  return DEFAULT_BUTTON_POSITION;
}

export async function saveButtonPosition(position: ButtonPosition): Promise<void> {
  try {
    await chrome.storage.local.set({
      [POSITION_KEY]: {
        edge: position.edge,
        topRatio: clamp(position.topRatio, 0.05, 0.95),
      },
    });
  } catch {
    // Ignore storage write errors in skeleton
  }
}

export async function loadPanelOpacity(): Promise<number> {
  try {
    const data = await chrome.storage.local.get(OPACITY_KEY);
    const saved = data[OPACITY_KEY];
    if (typeof saved === 'number' && Number.isFinite(saved)) {
      return clamp(saved, 0.35, 1);
    }
  } catch {
    // Fallback to default
  }
  return DEFAULT_PANEL_OPACITY;
}

export async function savePanelOpacity(opacity: number): Promise<void> {
  try {
    await chrome.storage.local.set({
      [OPACITY_KEY]: clamp(opacity, 0.35, 1),
    });
  } catch {
    // Ignore storage write errors
  }
}

