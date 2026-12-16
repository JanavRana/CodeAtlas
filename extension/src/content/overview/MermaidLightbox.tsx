import type { PointerEvent as ReactPointerEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RESET_TRANSFORM,
  computeFitTransform,
  panBy,
  zoomAtPoint,
  type Transform,
} from '../diagram/panZoom';

interface MermaidLightboxProps {
  svgMarkup: string;
  onClose: () => void;
}

const ZOOM_STEP = 1.25;

function measureSvgSize(svg: SVGSVGElement): { width: number; height: number } {
  const vb = svg.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) {
    return { width: vb.width, height: vb.height };
  }
  const w = Number.parseFloat(svg.getAttribute('width') ?? '');
  const h = Number.parseFloat(svg.getAttribute('height') ?? '');
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    return { width: w, height: h };
  }
  const rect = svg.getBoundingClientRect();
  return {
    width: rect.width > 0 ? rect.width : 640,
    height: rect.height > 0 ? rect.height : 420,
  };
}

export function MermaidLightbox({ svgMarkup, onClose }: MermaidLightboxProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const svgMountRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const contentSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const dragRef = useRef<{ pointerId: number; lastX: number; lastY: number } | null>(null);
  const [transform, setTransform] = useState<Transform>(RESET_TRANSFORM);

  useEffect(() => {
    closeBtnRef.current?.focus();
  }, []);

  const fit = useCallback(() => {
    const vp = viewportRef.current;
    const content = contentSizeRef.current;
    if (!vp || content.width <= 0 || content.height <= 0) {
      setTransform(RESET_TRANSFORM);
      return;
    }
    const rect = vp.getBoundingClientRect();
    setTransform(computeFitTransform(rect.width, rect.height, content.width, content.height));
  }, []);

  useEffect(() => {
    const mount = svgMountRef.current;
    if (!mount) return;
    const parsed = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
    const root = parsed.documentElement;
    if (parsed.querySelector('parsererror') || root.tagName.toLowerCase() !== 'svg') {
      return;
    }
    const imported = document.importNode(root, true) as unknown as SVGSVGElement;
    const dims = measureSvgSize(imported);
    imported.setAttribute('width', String(dims.width));
    imported.setAttribute('height', String(dims.height));
    imported.style.maxWidth = 'none';
    imported.style.display = 'block';
    mount.replaceChildren(imported);
    contentSizeRef.current = dims;
    const raf = window.requestAnimationFrame(fit);
    return () => window.cancelAnimationFrame(raf);
  }, [svgMarkup, fit]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = vp.getBoundingClientRect();
      const focalX = e.clientX - rect.left;
      const focalY = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      setTransform((prev) => zoomAtPoint(prev, prev.scale * factor, focalX, focalY));
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, []);

  const zoomCenter = (factor: number) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    setTransform((prev) =>
      zoomAtPoint(prev, prev.scale * factor, rect.width / 2, rect.height / 2)
    );
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.lastX;
    const dy = e.clientY - d.lastY;
    d.lastX = e.clientX;
    d.lastY = e.clientY;
    setTransform((prev) => panBy(prev, dx, dy));
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Expanded Mermaid diagram viewer"
      className="absolute inset-0 z-30 flex flex-col"
      style={{ backgroundColor: 'var(--ca-surface-solid)' }}
    >
      <div
        className="flex items-center justify-between gap-2 px-3 py-2 border-b text-xs shrink-0"
        style={{ borderColor: 'var(--ca-border)', backgroundColor: 'var(--ca-surface-subtle)' }}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => zoomCenter(1 / ZOOM_STEP)}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-2 py-0.5 rounded border hover:opacity-80 cursor-pointer"
          >
            −
          </button>
          <span className="font-mono text-[11px] min-w-[42px] text-center" style={{ color: 'var(--ca-muted)' }}>
            {Math.round(transform.scale * 100)}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => zoomCenter(ZOOM_STEP)}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-2 py-0.5 rounded border hover:opacity-80 cursor-pointer"
          >
            +
          </button>
          <button
            type="button"
            onClick={fit}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-2 py-0.5 rounded border hover:opacity-80 ml-1 cursor-pointer"
          >
            Fit
          </button>
          <button
            type="button"
            onClick={() => setTransform(RESET_TRANSFORM)}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-2 py-0.5 rounded border hover:opacity-80 cursor-pointer"
          >
            Reset
          </button>
        </div>

        <button
          ref={closeBtnRef}
          type="button"
          onClick={onClose}
          aria-label="Close enlarged diagram"
          style={{
            borderColor: 'var(--ca-border)',
            backgroundColor: 'var(--ca-surface-solid)',
            color: 'var(--ca-text)',
          }}
          className="px-2 py-0.5 rounded border hover:opacity-80 cursor-pointer"
        >
          Close ✕
        </button>
      </div>

      <div
        ref={viewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        style={{ touchAction: 'none' }}
        className="ca-diagram-viewport relative flex-1 min-h-0 overflow-hidden select-none cursor-grab active:cursor-grabbing"
      >
        <div
          ref={svgMountRef}
          style={{
            transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
            transformOrigin: '0 0',
          }}
          className="inline-block will-change-transform"
        />
      </div>
    </div>
  );
}

