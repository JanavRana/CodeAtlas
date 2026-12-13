import type { PointerEvent as ReactPointerEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RepoRef } from '../../shared/repoParser';
import type { DiagramResult, ErrorCode, ProviderError, ProviderResult } from '../../shared/types';
import { workerClient } from '../../shared/workerClient';
import {
  extractAndStripMermaidClicks,
  isAllowedGitHubRepoUrl,
} from '../diagram/mermaidClicks';
import { renderMermaidViaFrame } from '../diagram/mermaidBridge';
import {
  RESET_TRANSFORM,
  computeFitTransform,
  panBy,
  zoomAtPoint,
  type Transform,
} from '../diagram/panZoom';
import type { ThemeMode } from '../theme';

interface DiagramViewProps {
  repo: RepoRef;
  theme: ThemeMode;
}

type SvgRenderState =
  | { status: 'idle' }
  | { status: 'rendering' }
  | { status: 'ready' }
  | { status: 'error'; message: string };

const AUTO_CHECK_THROTTLE_MS = 10_000;
const ZOOM_STEP = 1.25;
const DRAG_THRESHOLD_PX = 4;

function formatProviderError(error: ProviderError): string {
  const map: Record<ErrorCode, string> = {
    RateLimited: error.retryAfterMs
      ? `GitDiagram is rate-limiting requests. Try again in about ${Math.ceil(error.retryAfterMs / 1000)}s.`
      : 'GitDiagram is rate-limiting requests right now. Please try again shortly.',
    Timeout: 'The diagram request timed out. Please try again.',
    Unavailable: 'GitDiagram is currently unreachable or offline.',
    SchemaMismatch: 'Received an unexpected diagram response from GitDiagram.',
    InvalidRepo: 'This page does not point to a valid GitHub repository.',
    Unknown: 'Unable to load the repository diagram.',
  };
  return map[error.code] ?? map.Unknown;
}

function findLinkForSvgId(id: string, links: Map<string, string>): string | undefined {
  if (links.has(id)) return links.get(id);
  for (const [nodeId, url] of links.entries()) {
    const prefix = `flowchart-${nodeId}-`;
    if (id.startsWith(prefix) && /^\d+$/.test(id.slice(prefix.length))) {
      return url;
    }
  }
  return undefined;
}

function measureSvgDimensions(svg: SVGSVGElement): { width: number; height: number } {
  const vb = svg.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) {
    return { width: vb.width, height: vb.height };
  }
  const attrW = Number.parseFloat(svg.getAttribute('width') ?? '');
  const attrH = Number.parseFloat(svg.getAttribute('height') ?? '');
  if (Number.isFinite(attrW) && Number.isFinite(attrH) && attrW > 0 && attrH > 0) {
    return { width: attrW, height: attrH };
  }
  const rect = svg.getBoundingClientRect();
  return {
    width: rect.width > 0 ? rect.width : 800,
    height: rect.height > 0 ? rect.height : 500,
  };
}

export function DiagramView({ repo, theme }: DiagramViewProps) {
  const [result, setResult] = useState<ProviderResult<DiagramResult> | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [svgState, setSvgState] = useState<SvgRenderState>({ status: 'idle' });
  const [transform, setTransform] = useState<Transform>(RESET_TRANSFORM);
  const [copied, setCopied] = useState<boolean>(false);
  const [showExplanation, setShowExplanation] = useState<boolean>(false);

  const requestSeqRef = useRef<number>(0);
  const lastAutoCheckRef = useRef<number>(0);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const svgMountRef = useRef<HTMLDivElement | null>(null);
  const contentSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const didDragRef = useRef<boolean>(false);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);

  const fetchDiagram = useCallback(
    async (forceRefresh: boolean) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setElapsedSec(0);
      if (forceRefresh) {
        lastAutoCheckRef.current = Date.now();
      }

      const res = await workerClient.getDiagram(repo, { forceRefresh });
      if (seq !== requestSeqRef.current) return;
      setResult(res);
      setLoading(false);
    },
    [repo.owner, repo.repo]
  );

  // Initial load and repo-change reload
  useEffect(() => {
    setResult(null);
    setSvgState({ status: 'idle' });
    setTransform(RESET_TRANSFORM);
    setShowExplanation(false);
    void fetchDiagram(false);
  }, [fetchDiagram]);

  // Elapsed seconds counter while loading
  useEffect(() => {
    if (!loading) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [loading]);

  // Auto re-check when returning from gitdiagram.com (throttled to <= 1 / 10s)
  useEffect(() => {
    if (loading || result?.status !== 'not_available') return;

    const maybeAutoCheck = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastAutoCheckRef.current < AUTO_CHECK_THROTTLE_MS) return;
      void fetchDiagram(true);
    };

    window.addEventListener('focus', maybeAutoCheck);
    document.addEventListener('visibilitychange', maybeAutoCheck);
    return () => {
      window.removeEventListener('focus', maybeAutoCheck);
      document.removeEventListener('visibilitychange', maybeAutoCheck);
    };
  }, [loading, result?.status, fetchDiagram]);

  const fitToViewport = useCallback(() => {
    const vp = viewportRef.current;
    const content = contentSizeRef.current;
    if (!vp || content.width <= 0 || content.height <= 0) {
      setTransform(RESET_TRANSFORM);
      return;
    }
    const rect = vp.getBoundingClientRect();
    setTransform(computeFitTransform(rect.width, rect.height, content.width, content.height));
  }, []);

  // Render Mermaid SVG lazily in extension iframe when diagram data or theme changes
  useEffect(() => {
    if (result?.status !== 'ready') {
      if (svgMountRef.current) svgMountRef.current.replaceChildren();
      return;
    }

    let cancelled = false;
    const { cleanSource, links } = extractAndStripMermaidClicks(result.data.mermaid, repo);
    setSvgState({ status: 'rendering' });

    const rafId = window.requestAnimationFrame(() => {
      void (async () => {
        try {
          const svgString = await renderMermaidViaFrame(
            cleanSource,
            theme === 'dark' ? 'dark' : 'default'
          );
          if (cancelled) return;

          const parsed = new DOMParser().parseFromString(svgString, 'image/svg+xml');
          const parserErr = parsed.querySelector('parsererror');
          const rootEl = parsed.documentElement;
          if (parserErr || rootEl.tagName.toLowerCase() !== 'svg') {
            throw new Error('Rendered diagram was not valid SVG.');
          }

          const imported = document.importNode(rootEl, true) as unknown as SVGSVGElement;
          const dims = measureSvgDimensions(imported);
          imported.setAttribute('width', String(dims.width));
          imported.setAttribute('height', String(dims.height));
          imported.style.maxWidth = 'none';
          imported.style.display = 'block';

          if (links.size > 0) {
            const openRepoLink = (url: string) => {
              if (!isAllowedGitHubRepoUrl(url, repo)) return;
              window.open(url, '_blank', 'noopener,noreferrer');
            };

            const candidates = imported.querySelectorAll<SVGGraphicsElement>('[id]');
            candidates.forEach((el) => {
              const url = findLinkForSvgId(el.id, links);
              if (!url) return;
              el.style.cursor = 'pointer';
              el.setAttribute('role', 'link');
              el.setAttribute('tabindex', '0');
              el.setAttribute('aria-label', `Open ${url} on GitHub`);

              el.addEventListener('click', (ev) => {
                if (didDragRef.current) return;
                ev.stopPropagation();
                openRepoLink(url);
              });
              el.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault();
                  ev.stopPropagation();
                  openRepoLink(url);
                }
              });
            });
          }

          const mount = svgMountRef.current;
          if (!mount) return;
          mount.replaceChildren(imported);
          contentSizeRef.current = dims;
          setSvgState({ status: 'ready' });
          fitToViewport();
        } catch (err) {
          if (cancelled) return;
          setSvgState({
            status: 'error',
            message:
              err instanceof Error && err.message
                ? err.message
                : 'Mermaid failed to render this diagram.',
          });
        }
      })();
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [result, theme, repo.owner, repo.repo, fitToViewport]);

  // Non-passive wheel zoom around cursor position
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    const onWheel = (e: WheelEvent) => {
      if (svgState.status !== 'ready') return;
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
  }, [svgState.status]);

  const zoomByCenter = (factor: number) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    setTransform((prev) =>
      zoomAtPoint(prev, prev.scale * factor, rect.width / 2, rect.height / 2)
    );
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (svgState.status !== 'ready') return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      didDragRef.current = false;
      dragOriginRef.current = { x: e.clientX, y: e.clientY };
      pinchStartRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      pinchStartRef.current = {
        dist: Math.hypot(p2.x - p1.x, p2.y - p1.y),
        scale: transform.scale,
      };
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prevPt = pointersRef.current.get(e.pointerId);
    if (!prevPt) return;

    const nextPt = { x: e.clientX, y: e.clientY };
    pointersRef.current.set(e.pointerId, nextPt);

    if (pointersRef.current.size === 1) {
      const dx = nextPt.x - prevPt.x;
      const dy = nextPt.y - prevPt.y;
      const origin = dragOriginRef.current;
      if (
        origin &&
        !didDragRef.current &&
        Math.hypot(nextPt.x - origin.x, nextPt.y - origin.y) > DRAG_THRESHOLD_PX
      ) {
        didDragRef.current = true;
      }
      if (didDragRef.current) {
        setTransform((prev) => panBy(prev, dx, dy));
      }
    } else if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const vp = viewportRef.current;
      if (!vp) return;
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (pinchStartRef.current.dist > 0) {
        const rect = vp.getBoundingClientRect();
        const midX = (p1.x + p2.x) / 2 - rect.left;
        const midY = (p1.y + p2.y) / 2 - rect.top;
        const targetScale =
          pinchStartRef.current.scale * (dist / pinchStartRef.current.dist);
        setTransform((prev) => zoomAtPoint(prev, targetScale, midX, midY));
      }
    }
  };

  const finishPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    if (pointersRef.current.size === 0) {
      dragOriginRef.current = null;
      // Clear didDrag after current click event tick completes
      window.setTimeout(() => {
        didDragRef.current = false;
      }, 0);
    }
  };

  if (loading && !result) {
    return (
      <div className="flex flex-col items-center justify-center flex-1 gap-3 p-6 text-center">
        <div
          className="w-7 h-7 rounded-full border-2 animate-spin"
          style={{ borderColor: 'var(--ca-border)', borderTopColor: 'var(--ca-accent)' }}
        />
        <p className="text-sm font-medium" style={{ color: 'var(--ca-text)' }}>
          Loading architecture diagram… ({elapsedSec}s)
        </p>
        <p className="text-xs" style={{ color: 'var(--ca-muted)' }}>
          First lookup for {repo.owner}/{repo.repo} can take ~10 seconds.
        </p>
      </div>
    );
  }

  if (result?.status === 'not_available') {
    return (
      <div className="flex flex-col items-center justify-center flex-1 gap-3 p-6 text-center">
        <p className="text-sm font-semibold" style={{ color: 'var(--ca-text)' }}>
          No diagram has been generated for this repository yet
        </p>
        <p className="text-xs max-w-[360px]" style={{ color: 'var(--ca-muted)' }}>
          Generate the architecture diagram on GitDiagram in a new tab (usually takes under a minute), then click Check again.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
          <a
            href={result.actionUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              backgroundColor: 'var(--ca-accent-fill)',
              color: 'var(--ca-accent-fg)',
            }}
            className="px-3 py-1.5 text-xs font-medium rounded-md hover:opacity-90"
          >
            Generate on gitdiagram.com
          </a>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchDiagram(true)}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-3 py-1.5 text-xs font-medium rounded-md border disabled:opacity-50"
          >
            {loading ? `Checking (${elapsedSec}s)…` : 'Check again'}
          </button>
        </div>
      </div>
    );
  }

  if (result?.status === 'error') {
    return (
      <div className="flex flex-col items-center justify-center flex-1 gap-3 p-6 text-center">
        <p className="text-sm font-semibold" style={{ color: 'var(--ca-danger)' }}>
          Unable to load diagram
        </p>
        <p className="text-xs max-w-[360px]" style={{ color: 'var(--ca-muted)' }}>
          {formatProviderError(result.error)}
        </p>
        <button
          type="button"
          disabled={loading}
          onClick={() => void fetchDiagram(false)}
          style={{
            backgroundColor: 'var(--ca-accent-fill)',
            color: 'var(--ca-accent-fg)',
          }}
          className="px-3 py-1.5 text-xs font-medium rounded-md disabled:opacity-50"
        >
          {loading ? `Retrying (${elapsedSec}s)…` : 'Retry'}
        </button>
      </div>
    );
  }

  if (!result || result.status !== 'ready') {
    return null;
  }

  const { data } = result;

  const handleCopyMermaid = async () => {
    try {
      await navigator.clipboard.writeText(data.mermaid);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard write may fail if document isn't focused
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Toolbar */}
      <div
        style={{
          borderColor: 'var(--ca-border)',
          backgroundColor: 'var(--ca-surface-subtle)',
        }}
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b text-xs select-none"
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => zoomByCenter(1 / ZOOM_STEP)}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-2 py-1 rounded border hover:opacity-80"
          >
            −
          </button>
          <span
            className="px-1.5 font-mono text-[11px] min-w-[44px] text-center"
            style={{ color: 'var(--ca-muted)' }}
          >
            {Math.round(transform.scale * 100)}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => zoomByCenter(ZOOM_STEP)}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-2 py-1 rounded border hover:opacity-80"
          >
            +
          </button>
          <button
            type="button"
            aria-label="Fit diagram to window"
            title="Fit to window"
            onClick={fitToViewport}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-2 py-1 rounded border hover:opacity-80 ml-1"
          >
            Fit
          </button>
          <button
            type="button"
            aria-label="Reset zoom and pan"
            title="Reset 100%"
            onClick={() => setTransform(RESET_TRANSFORM)}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-2 py-1 rounded border hover:opacity-80"
          >
            Reset
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data.stars !== null && (
            <span
              className="text-[11px] px-1.5 py-0.5 rounded border"
              style={{
                borderColor: 'var(--ca-border)',
                color: 'var(--ca-muted)',
              }}
              title="GitHub stars recorded by GitDiagram"
            >
              ★ {data.stars.toLocaleString()}
            </span>
          )}
          {result.stale && (
            <span
              className="text-[11px] px-1.5 py-0.5 rounded border"
              style={{
                borderColor: 'var(--ca-border)',
                color: 'var(--ca-danger)',
              }}
              title={result.refreshError?.message ?? 'Serving cached diagram'}
            >
              Stale cache
            </span>
          )}
          <button
            type="button"
            aria-label="Copy Mermaid source"
            onClick={() => void handleCopyMermaid()}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-2 py-1 rounded border hover:opacity-80"
          >
            {copied ? 'Copied' : 'Copy Mermaid'}
          </button>
          <a
            href={data.diagramUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'var(--ca-accent)' }}
            className="px-1.5 py-1 font-medium hover:underline"
          >
            Open on gitdiagram.com
          </a>
        </div>
      </div>

      {/* Collapsible Explanation */}
      {data.explanation && (
        <div style={{ borderColor: 'var(--ca-border)' }} className="border-b px-3 py-1.5 text-xs">
          <button
            type="button"
            aria-expanded={showExplanation}
            onClick={() => setShowExplanation((prev) => !prev)}
            style={{ color: 'var(--ca-text)' }}
            className="flex items-center gap-1.5 font-medium w-full text-left py-0.5"
          >
            <span>{showExplanation ? '▾' : '▸'}</span>
            <span>Explanation</span>
          </button>
          {showExplanation && (
            <p
              className="mt-1.5 mb-1 leading-relaxed max-h-28 overflow-y-auto whitespace-pre-wrap"
              style={{ color: 'var(--ca-muted)' }}
            >
              {data.explanation}
            </p>
          )}
        </div>
      )}

      {/* Diagram Viewport */}
      <div
        ref={viewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        style={{ touchAction: 'none' }}
        className="relative flex-1 min-h-0 overflow-hidden select-none cursor-grab active:cursor-grabbing"
      >
        {(svgState.status === 'idle' || svgState.status === 'rendering') && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 z-10 pointer-events-none">
            <div
              className="w-6 h-6 rounded-full border-2 animate-spin"
              style={{ borderColor: 'var(--ca-border)', borderTopColor: 'var(--ca-accent)' }}
            />
            <span className="text-xs" style={{ color: 'var(--ca-muted)' }}>
              Rendering Mermaid diagram…
            </span>
          </div>
        )}

        {svgState.status === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center z-10">
            <p className="text-sm font-semibold" style={{ color: 'var(--ca-danger)' }}>
              Could not render Mermaid diagram
            </p>
            <p className="text-xs max-w-[360px]" style={{ color: 'var(--ca-muted)' }}>
              {svgState.message}
            </p>
          </div>
        )}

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

