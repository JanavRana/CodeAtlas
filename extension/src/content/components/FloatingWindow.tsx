import type { MutableRefObject, PointerEvent, ReactNode, RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  MAX_WINDOW_OPACITY,
  clampWindowRect,
  type ViewportSize,
  type WindowId,
  type WindowRect,
} from '../../shared/windowLayout';

type ResizeDirection = 'e' | 's' | 'se';

const SLIDER_MIN_OPACITY = 0.3;

interface FloatingWindowProps {
  id: WindowId;
  title: string;
  repoLabel: string;
  titleBadge?: ReactNode;
  headerActions?: ReactNode;
  rect: WindowRect;
  viewport: ViewportSize;
  opacity: number;
  zIndex: number;
  subtitle?: string;
  windowRef: RefObject<HTMLElement>;
  closeButtonRef?: RefObject<HTMLButtonElement>;
  escapeDismissRef?: MutableRefObject<(() => boolean) | null>;
  headerTabs?: ReactNode;
  contentClassName?: string;
  children: ReactNode;
  onFocus: () => void;
  onClose: () => void;
  onRectCommit: (next: WindowRect) => void;
  onResetSize: () => void;
  onOpacityChange: (next: number) => void;
}

export function FloatingWindow({
  id,
  title,
  repoLabel,
  titleBadge,
  headerActions,
  rect,
  viewport,
  opacity,
  zIndex,
  subtitle,
  windowRef,
  closeButtonRef,
  escapeDismissRef,
  headerTabs,
  contentClassName = 'flex-1 overflow-y-auto p-4',
  children,
  onFocus,
  onClose,
  onRectCommit,
  onResetSize,
  onOpacityChange,
}: FloatingWindowProps) {
  const [liveRect, setLiveRect] = useState<WindowRect | null>(null);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const settingsBtnRef = useRef<HTMLButtonElement | null>(null);
  const settingsPopoverRef = useRef<HTMLDivElement | null>(null);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origRect: WindowRect;
  } | null>(null);
  const resizeRef = useRef<{
    pointerId: number;
    dir: ResizeDirection;
    startX: number;
    startY: number;
    origRect: WindowRect;
  } | null>(null);

  // Close settings popover on outside pointerdown using composedPath() for Shadow DOM accuracy
  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (e: Event) => {
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      const inPopover = settingsPopoverRef.current && path.includes(settingsPopoverRef.current);
      const inBtn = settingsBtnRef.current && path.includes(settingsBtnRef.current);
      if (!inPopover && !inBtn) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [settingsOpen]);

  if (escapeDismissRef) {
    escapeDismissRef.current = () => {
      if (settingsOpen) {
        setSettingsOpen(false);
        return true;
      }
      return false;
    };
  }

  const displayedRect = clampWindowRect(liveRect ?? rect, viewport);

  const handleTitlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    onFocus();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origRect: displayedRect,
    };
  };

  const handleTitlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    setLiveRect(
      clampWindowRect(
        {
          ...drag.origRect,
          x: drag.origRect.x + dx,
          y: drag.origRect.y + dy,
        },
        viewport
      )
    );
  };

  const finishTitleDrag = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const committed = liveRect ?? drag.origRect;
    setLiveRect(null);
    onRectCommit(clampWindowRect(committed, viewport));
  };

  const startResize = (dir: ResizeDirection) => (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onFocus();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeRef.current = {
      pointerId: e.pointerId,
      dir,
      startX: e.clientX,
      startY: e.clientY,
      origRect: displayedRect,
    };
  };

  const moveResize = (e: PointerEvent<HTMLDivElement>) => {
    const rs = resizeRef.current;
    if (!rs || rs.pointerId !== e.pointerId) return;
    const dx = e.clientX - rs.startX;
    const dy = e.clientY - rs.startY;
    const nextWidth = rs.dir === 's' ? rs.origRect.width : rs.origRect.width + dx;
    const nextHeight = rs.dir === 'e' ? rs.origRect.height : rs.origRect.height + dy;
    setLiveRect(
      clampWindowRect(
        {
          ...rs.origRect,
          width: nextWidth,
          height: nextHeight,
        },
        viewport
      )
    );
  };

  const finishResize = (e: PointerEvent<HTMLDivElement>) => {
    const rs = resizeRef.current;
    if (!rs || rs.pointerId !== e.pointerId) return;
    resizeRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const committed = liveRect ?? rs.origRect;
    setLiveRect(null);
    onRectCommit(clampWindowRect(committed, viewport));
  };

  const sliderId = `codeatlas-opacity-${id}`;

  return (
    <section
      ref={windowRef}
      tabIndex={-1}
      role="dialog"
      aria-label={`${title} for ${repoLabel}`}
      onPointerDown={onFocus}
      style={{
        left: `${displayedRect.x}px`,
        top: `${displayedRect.y}px`,
        width: `${displayedRect.width}px`,
        height: `${displayedRect.height}px`,
        zIndex,
        backgroundColor: `rgba(var(--ca-surface-rgb), ${opacity})`,
        borderColor: 'var(--ca-border)',
        color: 'var(--ca-text)',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
      }}
      className="codeatlas-interactive fixed flex flex-col rounded-xl border shadow-2xl overflow-hidden focus:outline-none"
    >
      <header
        onPointerDown={handleTitlePointerDown}
        onPointerMove={handleTitlePointerMove}
        onPointerUp={finishTitleDrag}
        onPointerCancel={finishTitleDrag}
        onDoubleClick={onResetSize}
        title="Drag to move • Double-click to reset size"
        style={{ borderColor: 'var(--ca-border)' }}
        className="relative flex items-center justify-between gap-2 px-3 py-2 border-b select-none cursor-move shrink-0"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold tracking-tight whitespace-nowrap">{title}</span>
            <span
              style={{
                backgroundColor: 'var(--ca-surface-subtle)',
                color: 'var(--ca-muted)',
                borderColor: 'var(--ca-border)',
              }}
              className="text-[11px] px-1.5 py-0.5 rounded border font-mono truncate"
            >
              {repoLabel}
            </span>
            {titleBadge}
          </div>
          {subtitle && (
            <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--ca-muted)' }}>
              {subtitle}
            </p>
          )}
        </div>

        <div
          className="flex items-center gap-1 shrink-0"
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {headerActions}
          <button
            ref={settingsBtnRef}
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            aria-label={`${title} opacity settings`}
            aria-expanded={settingsOpen}
            title="Window opacity"
            style={{
              color: settingsOpen ? 'var(--ca-accent)' : 'var(--ca-muted)',
              backgroundColor: settingsOpen ? 'var(--ca-hover)' : 'transparent',
            }}
            className="p-1.5 rounded-md hover:opacity-80 cursor-pointer flex items-center justify-center"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M2.5 4.5H13.5M2.5 11.5H13.5M6 2.5V6.5M10 9.5V13.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            title="Close (Esc)"
            style={{ color: 'var(--ca-muted)' }}
            className="px-1.5 py-1 text-xs rounded-md hover:opacity-80 cursor-pointer"
          >
            ✕
          </button>
        </div>

        {settingsOpen && (
          <div
            ref={settingsPopoverRef}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            role="region"
            aria-label="Window settings"
            style={{
              backgroundColor: 'var(--ca-surface-solid)',
              borderColor: 'var(--ca-border)',
              color: 'var(--ca-text)',
            }}
            className="absolute right-3 top-full mt-1.5 z-40 w-56 rounded-lg border shadow-xl p-3 text-xs cursor-default"
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor={sliderId} style={{ color: 'var(--ca-muted)' }} className="font-medium">
                Window opacity
              </label>
              <span className="font-mono text-[11px]" style={{ color: 'var(--ca-text)' }}>
                {Math.round(opacity * 100)}%
              </span>
            </div>
            <input
              id={sliderId}
              type="range"
              min={SLIDER_MIN_OPACITY}
              max={MAX_WINDOW_OPACITY}
              step={0.02}
              value={Math.max(SLIDER_MIN_OPACITY, opacity)}
              onChange={(e) => onOpacityChange(Number.parseFloat(e.target.value))}
              style={{ accentColor: 'var(--ca-accent)' }}
              className="w-full cursor-pointer"
            />
          </div>
        )}
      </header>

      {headerTabs}

      <main className={contentClassName}>{children}</main>

      {/* Edge & corner resize handles */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${title} width`}
        onPointerDown={startResize('e')}
        onPointerMove={moveResize}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        className="absolute top-10 right-0 bottom-3 w-1.5 cursor-ew-resize select-none"
      />
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={`Resize ${title} height`}
        onPointerDown={startResize('s')}
        onPointerMove={moveResize}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        className="absolute left-3 right-3 bottom-0 h-1.5 cursor-ns-resize select-none"
      />
      <div
        role="separator"
        aria-label={`Resize ${title}`}
        title="Drag to resize"
        onPointerDown={startResize('se')}
        onPointerMove={moveResize}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-0.5 select-none"
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          aria-hidden="true"
          style={{ color: 'var(--ca-muted)' }}
        >
          <path d="M9 3L3 9M9 6.5L6.5 9" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
        </svg>
      </div>
    </section>
  );
}
