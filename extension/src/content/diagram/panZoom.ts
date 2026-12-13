export interface Transform {
  x: number;
  y: number;
  scale: number;
}

export const MIN_SCALE = 0.2;
export const MAX_SCALE = 4.0;
export const RESET_TRANSFORM: Transform = { x: 0, y: 0, scale: 1 };

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

export function panBy(transform: Transform, dx: number, dy: number): Transform {
  return {
    x: transform.x + dx,
    y: transform.y + dy,
    scale: transform.scale,
  };
}

export function zoomAtPoint(
  transform: Transform,
  nextScale: number,
  focalX: number,
  focalY: number
): Transform {
  const clamped = clampScale(nextScale);
  const currentScale = transform.scale > 0 ? transform.scale : 1;
  const ratio = clamped / currentScale;
  return {
    x: focalX - (focalX - transform.x) * ratio,
    y: focalY - (focalY - transform.y) * ratio,
    scale: clamped,
  };
}

export function computeFitTransform(
  viewportWidth: number,
  viewportHeight: number,
  contentWidth: number,
  contentHeight: number,
  padding: number = 24
): Transform {
  if (
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    contentWidth <= 0 ||
    contentHeight <= 0
  ) {
    return RESET_TRANSFORM;
  }

  const availW = Math.max(1, viewportWidth - padding * 2);
  const availH = Math.max(1, viewportHeight - padding * 2);
  const rawScale = Math.min(availW / contentWidth, availH / contentHeight, 1.5);
  const scale = clampScale(rawScale);

  const x = (viewportWidth - contentWidth * scale) / 2;
  const y = (viewportHeight - contentHeight * scale) / 2;

  return { x, y, scale };
}

