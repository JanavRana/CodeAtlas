import React, { useEffect, useRef, useState } from 'react';
import { type ButtonPosition, type DockEdge } from '../../shared/storage';

interface FloatingButtonProps {
  position: ButtonPosition;
  isOpen: boolean;
  onToggle: () => void;
  onPositionChange: (next: ButtonPosition) => void;
}

const BUTTON_SIZE = 48;
const EDGE_MARGIN = 16;
const DRAG_THRESHOLD_PX = 4;

function clampTop(rawTop: number, viewportHeight: number): number {
  return Math.min(
    Math.max(EDGE_MARGIN, rawTop),
    Math.max(EDGE_MARGIN, viewportHeight - BUTTON_SIZE - EDGE_MARGIN)
  );
}

export function FloatingButton({
  position,
  isOpen,
  onToggle,
  onPositionChange,
}: FloatingButtonProps) {
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const [dragCoords, setDragCoords] = useState<{ left: number; top: number } | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const dockedLeft =
    position.edge === 'left' ? EDGE_MARGIN : Math.max(EDGE_MARGIN, viewport.width - BUTTON_SIZE - EDGE_MARGIN);
  const dockedTop = clampTop(position.topRatio * viewport.height - BUTTON_SIZE / 2, viewport.height);

  const currentLeft = dragCoords ? dragCoords.left : dockedLeft;
  const currentTop = dragCoords ? dragCoords.top : dockedTop;

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origLeft: dockedLeft,
      origTop: dockedTop,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      drag.moved = true;
    }
    if (!drag.moved) return;

    const nextLeft = Math.min(
      Math.max(EDGE_MARGIN, drag.origLeft + dx),
      Math.max(EDGE_MARGIN, viewport.width - BUTTON_SIZE - EDGE_MARGIN)
    );
    const nextTop = clampTop(drag.origTop + dy, viewport.height);
    setDragCoords({ left: nextLeft, top: nextTop });
  };

  const finishPointer = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStateRef.current = null;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (!drag.moved) {
      setDragCoords(null);
      onToggle();
      return;
    }

    const finalLeft = dragCoords?.left ?? drag.origLeft;
    const finalTop = dragCoords?.top ?? drag.origTop;
    const centerX = finalLeft + BUTTON_SIZE / 2;
    const edge: DockEdge = centerX < viewport.width / 2 ? 'left' : 'right';
    const topRatio = (finalTop + BUTTON_SIZE / 2) / Math.max(1, viewport.height);

    setDragCoords(null);
    onPositionChange({ edge, topRatio });
  };

  return (
    <button
      type="button"
      aria-label={isOpen ? 'Close CodeAtlas overlay' : 'Open CodeAtlas overlay'}
      aria-expanded={isOpen}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      style={{
        left: `${currentLeft}px`,
        top: `${currentTop}px`,
        width: `${BUTTON_SIZE}px`,
        height: `${BUTTON_SIZE}px`,
      }}
      className={[
        'codeatlas-interactive fixed z-20 flex items-center justify-center rounded-full shadow-lg border select-none cursor-grab active:cursor-grabbing',
        dragCoords ? '' : 'transition-[left,top] duration-150 ease-out',
        isOpen
          ? 'bg-blue-600 text-white border-blue-500 ring-2 ring-blue-400/50'
          : 'bg-white text-slate-900 border-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-100 dark:border-slate-700 dark:hover:bg-slate-800',
      ].join(' ')}
    >
      <span className="text-xs font-bold tracking-tight pointer-events-none">CA</span>
    </button>
  );
}
