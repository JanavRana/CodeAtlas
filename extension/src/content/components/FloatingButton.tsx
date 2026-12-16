import type { MouseEvent, PointerEvent, ReactNode, Ref } from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  BUTTON_MARGIN,
  BUTTON_SIZE,
  clamp,
  getButtonLeftPx,
  getButtonTopPx,
  snapButtonToEdge,
  type ButtonPosition,
  type ViewportSize,
} from '../../shared/windowLayout';

interface FloatingButtonProps {
  buttonRef?: Ref<HTMLButtonElement>;
  position: ButtonPosition;
  viewport: ViewportSize;
  isOpen: boolean;
  ariaLabel: string;
  title: string;
  onToggle: () => void;
  onPositionChange: (next: ButtonPosition) => void;
  children: ReactNode;
}

const DRAG_THRESHOLD_PX = 4;

export function FloatingButton({
  buttonRef,
  position,
  viewport,
  isOpen,
  ariaLabel,
  title,
  onToggle,
  onPositionChange,
  children,
}: FloatingButtonProps) {
  const [dragCoords, setDragCoords] = useState<{ left: number; top: number } | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);
  const resetTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const dockedLeft = getButtonLeftPx(position.edge, viewport.width);
  const dockedTop = getButtonTopPx(position.topRatio, viewport.height);

  const currentLeft = dragCoords ? dragCoords.left : dockedLeft;
  const currentTop = dragCoords ? dragCoords.top : dockedTop;

  const scheduleClickUnsuppress = () => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      resetTimerRef.current = null;
      suppressNextClickRef.current = false;
    }, 50);
  };

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origLeft: dockedLeft,
      origTop: dockedTop,
      moved: false,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      drag.moved = true;
    }
    if (!drag.moved) return;

    const maxLeft = Math.max(BUTTON_MARGIN, viewport.width - BUTTON_SIZE - BUTTON_MARGIN);
    const maxTop = Math.max(BUTTON_MARGIN, viewport.height - BUTTON_SIZE - BUTTON_MARGIN);
    setDragCoords({
      left: clamp(drag.origLeft + dx, BUTTON_MARGIN, maxLeft),
      top: clamp(drag.origTop + dy, BUTTON_MARGIN, maxTop),
    });
  };

  const finishPointer = (e: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    suppressNextClickRef.current = true;
    scheduleClickUnsuppress();

    if (!drag.moved) {
      setDragCoords(null);
      onToggle();
      return;
    }

    const finalLeft = dragCoords?.left ?? drag.origLeft;
    const finalTop = dragCoords?.top ?? drag.origTop;
    const nextPos = snapButtonToEdge(
      finalLeft + BUTTON_SIZE / 2,
      finalTop + BUTTON_SIZE / 2,
      viewport
    );
    setDragCoords(null);
    onPositionChange(nextPos);
  };

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    // Keyboard activation (Enter/Space) arrives as click with detail === 0 without pointerdown/pointerup.
    if (suppressNextClickRef.current && e.detail > 0) {
      suppressNextClickRef.current = false;
      return;
    }
    suppressNextClickRef.current = false;
    onToggle();
  };

  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={ariaLabel}
      aria-expanded={isOpen}
      title={title}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      onClick={handleClick}
      style={{
        left: `${currentLeft}px`,
        top: `${currentTop}px`,
        width: `${BUTTON_SIZE}px`,
        height: `${BUTTON_SIZE}px`,
        backgroundColor: isOpen ? 'var(--ca-accent-fill)' : 'var(--ca-surface-solid)',
        color: isOpen ? 'var(--ca-accent-fg)' : 'var(--ca-text)',
        borderColor: isOpen ? 'var(--ca-accent)' : 'var(--ca-border)',
      }}
      className={[
        'codeatlas-interactive fixed z-30 flex items-center justify-center rounded-full shadow-lg border select-none cursor-grab active:cursor-grabbing',
        dragCoords ? '' : 'transition-[left,top] duration-150 ease-out',
      ].join(' ')}
    >
      <span className="pointer-events-none flex items-center justify-center">
        {children}
      </span>
    </button>
  );
}
