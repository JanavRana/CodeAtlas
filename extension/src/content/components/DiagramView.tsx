
import type {
  MouseEvent as ReactMouseEvent,
  MutableRefObject,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RepoRef } from '../../shared/repoParser';
import type { DiagramResult, ErrorCode, ProviderError, ProviderResult } from '../../shared/types';
import { workerClient } from '../../shared/workerClient';
import { renderMermaidViaFrame } from '../diagram/mermaidBridge';
import { extractAndStripMermaidClicks, isAllowedGitHubRepoUrl } from '../diagram/mermaidClicks';
import {
  getDirectHighlight,
  getPathHighlight,
  transformGitDiagramMermaid,
  type DiagramThemeMode,
  type HighlightSet,
  type TransformedDiagram,
} from '../diagram/mermaidTransform';
import { clamp } from '../../shared/windowLayout';
import {
  RESET_TRANSFORM,
  computeFitTransform,
  panBy,
  zoomAtPoint,
  type Transform,
} from '../diagram/panZoom';
import { serializeStandaloneSvg } from '../diagram/svgExport';
import type { ThemeMode } from '../theme';

interface DiagramViewProps {
  repo: RepoRef;
  theme: ThemeMode;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  onStarsChange?: (stars: number | null) => void;
  escapeDismissRef?: MutableRefObject<(() => boolean) | null>;
}

type SvgRenderState =
  | { status: 'idle' }
  | { status: 'rendering' }
  | { status: 'ready' }
  | { status: 'error'; message: string };

interface LocalPoint {
  lx: number;
  ly: number;
}

interface LocalBox {
  lx: number;
  ly: number;
  lw: number;
  lh: number;
}

interface SvgDomIndex {
  svgEl: SVGSVGElement;
  nodeEls: Map<string, Element>;
  clusterEls: Map<string, Element>;
  edgeEls: Map<string, Element>;
  edgeLabelEls: Map<string, Element>;
  edgeMidpoints: Map<string, LocalPoint>;
  nodeBoxes: Map<string, LocalBox>;
}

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

function extractNodeIdFromEl(el: Element): string | null {
  const cached = el.getAttribute('data-ca-node');
  if (cached) return cached;
  const direct = el.getAttribute('data-id');
  if (direct) return direct;
  const match = el.id.match(/^(?:.*?-)?flowchart-(.+)-\d+$/);
  return match ? match[1] : null;
}

function extractClusterIdFromEl(el: Element, knownSubgraphIds: Iterable<string>): string | null {
  const direct = el.getAttribute('data-id');
  if (direct) return direct;
  if (!el.id) return null;
  for (const sgId of knownSubgraphIds) {
    if (el.id === sgId || el.id.endsWith(`-${sgId}`)) {
      return sgId;
    }
  }
  return null;
}

function extractRepoFilePath(url: string | undefined, fallbackHint: string | undefined): string | null {
  if (url) {
    try {
      const parsed = new URL(url);
      const parts = parsed.pathname.split('/').filter(Boolean);
      // /{owner}/{repo}/(blob|tree)/{branch}/...rest
      if (parts.length > 4 && (parts[2] === 'blob' || parts[2] === 'tree')) {
        return parts.slice(4).join('/');
      }
      if (parts.length > 2) {
        return parts.slice(2).join('/');
      }
    } catch {
      // Fall back to hint
    }
  }
  return fallbackHint ?? null;
}

function indexMountedSvg(
  svgEl: SVGSVGElement,
  dims: { width: number; height: number },
  transformed: TransformedDiagram
): SvgDomIndex {
  const nodeEls = new Map<string, Element>();
  const clusterEls = new Map<string, Element>();
  const edgeEls = new Map<string, Element>();
  const edgeLabelEls = new Map<string, Element>();
  const edgeMidpoints = new Map<string, LocalPoint>();
  const nodeBoxes = new Map<string, LocalBox>();

  const svgRect = svgEl.getBoundingClientRect();
  const scaleToSvg = svgRect.width > 0 ? dims.width / svgRect.width : 1;

  svgEl.querySelectorAll<SVGGElement>('g.node').forEach((nodeEl) => {
    const id = extractNodeIdFromEl(nodeEl);
    if (!id) return;
    nodeEl.setAttribute('data-ca-node', id);
    nodeEls.set(id, nodeEl);

    const info = transformed.nodes.get(id);
    nodeEl.setAttribute('role', 'button');
    nodeEl.setAttribute('tabindex', '0');
    nodeEl.setAttribute('aria-pressed', 'false');
    nodeEl.setAttribute(
      'aria-label',
      info?.fileHint ? `${info.title} (${info.fileHint}) — press Enter to pin path` : `${info?.title ?? id} — press Enter to pin path`
    );

    const nRect = nodeEl.getBoundingClientRect();
    if (nRect.width > 0 && svgRect.width > 0) {
      nodeBoxes.set(id, {
        lx: (nRect.left - svgRect.left) * scaleToSvg,
        ly: (nRect.top - svgRect.top) * scaleToSvg,
        lw: nRect.width * scaleToSvg,
        lh: nRect.height * scaleToSvg,
      });
    }
  });

  const subgraphIds = Array.from(transformed.subgraphs.keys());
  svgEl.querySelectorAll<SVGGElement>('g.cluster').forEach((clusterEl) => {
    const id = extractClusterIdFromEl(clusterEl, subgraphIds);
    if (id) clusterEls.set(id, clusterEl);
  });

  const rootCtm = svgEl.getScreenCTM();
  const rootCtmInv = rootCtm ? rootCtm.inverse() : null;
  const vb = svgEl.viewBox?.baseVal;
  const vbX = vb && vb.width > 0 ? vb.x : 0;
  const vbY = vb && vb.height > 0 ? vb.y : 0;

  // Pair rendered edge <path> elements with transformed.edges
  const unmatchedPaths: Array<{ dataId: string | null; el: SVGPathElement }> = [];
  svgEl.querySelectorAll<SVGPathElement>('path[data-et="edge"]').forEach((pathEl) => {
    const dataId = pathEl.getAttribute('data-id');
    unmatchedPaths.push({ dataId, el: pathEl });
  });

  const usedPaths = new Set<SVGPathElement>();
  for (const edge of transformed.edges) {
    let matched = unmatchedPaths.find(
      (p) => !usedPaths.has(p.el) && p.dataId === edge.id
    );
    if (!matched) {
      const prefix = `L_${edge.source}_${edge.target}_`;
      matched = unmatchedPaths.find(
        (p) => !usedPaths.has(p.el) && Boolean(p.dataId?.startsWith(prefix))
      );
    }
    if (!matched) continue;

    usedPaths.add(matched.el);
    edgeEls.set(edge.id, matched.el);

    if (rootCtmInv && typeof matched.el.getTotalLength === 'function') {
      try {
        const len = matched.el.getTotalLength();
        const pt = matched.el.getPointAtLength(len / 2);
        const pathCtm = matched.el.getScreenCTM();
        if (pathCtm) {
          const svgPt = new DOMPoint(pt.x, pt.y)
            .matrixTransform(pathCtm)
            .matrixTransform(rootCtmInv);
          edgeMidpoints.set(edge.id, {
            lx: svgPt.x - vbX,
            ly: svgPt.y - vbY,
          });
        }
      } catch {
        // Ignore unmeasurable hidden paths
      }
    }
  }

  // Pair Mermaid's native .edgeLabel elements when showAllLabels is true
  svgEl.querySelectorAll<SVGGElement>('.edgeLabels .edgeLabel').forEach((labelEl) => {
    const inner = labelEl.querySelector('[data-id]');
    const dataId = inner?.getAttribute('data-id');
    if (dataId) {
      edgeLabelEls.set(dataId, labelEl);
    }
  });

  return {
    svgEl,
    nodeEls,
    clusterEls,
    edgeEls,
    edgeLabelEls,
    edgeMidpoints,
    nodeBoxes,
  };
}

export function DiagramView({
  repo,
  theme,
  isMaximized = false,
  onToggleMaximize,
  onStarsChange,
  escapeDismissRef,
}: DiagramViewProps) {
  const [result, setResult] = useState<ProviderResult<DiagramResult> | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [svgState, setSvgState] = useState<SvgRenderState>({ status: 'idle' });
  const [transform, setTransform] = useState<Transform>(RESET_TRANSFORM);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 600,
    height: 450,
  });
  const [copied, setCopied] = useState<boolean>(false);
  const [showExplanation, setShowExplanation] = useState<boolean>(false);
  const [showAllLabels, setShowAllLabels] = useState<boolean>(false);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [pinnedNodeId, setPinnedNodeId] = useState<string | null>(null);

  const requestSeqRef = useRef<number>(0);
  const lastAutoCheckRef = useRef<number>(0);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const svgMountRef = useRef<HTMLDivElement | null>(null);
  const explanationRef = useRef<HTMLDivElement | null>(null);
  const explanationBtnRef = useRef<HTMLButtonElement | null>(null);
  const contentSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const didDragRef = useRef<boolean>(false);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const svgIndexRef = useRef<SvgDomIndex | null>(null);
  const activeDomElsRef = useRef<Element[]>([]);
  const pinnedElRef = useRef<Element | null>(null);
  const timersRef = useRef<Set<number>>(new Set());
  const wasExplanationOpenRef = useRef<boolean>(false);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
  }, []);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) {
        window.clearTimeout(id);
      }
      timersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (wasExplanationOpenRef.current && !showExplanation) {
      explanationBtnRef.current?.focus();
    }
    wasExplanationOpenRef.current = showExplanation;
  }, [showExplanation]);

  const fetchDiagram = useCallback(
    async (forceRefresh: boolean, bypassCache: boolean = false) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setElapsedSec(0);
      if (forceRefresh || bypassCache) {
        lastAutoCheckRef.current = Date.now();
      }

      const res = await workerClient.getDiagram(repo, { forceRefresh, bypassCache });
      if (seq !== requestSeqRef.current) return;
      setResult(res);
      setLoading(false);
    },
    [repo.owner, repo.repo]
  );

  useEffect(() => {
    setResult(null);
    setSvgState({ status: 'idle' });
    setTransform(RESET_TRANSFORM);
    setShowExplanation(false);
    setHoveredNodeId(null);
    setPinnedNodeId(null);
    onStarsChange?.(null);
    void fetchDiagram(false);
  }, [fetchDiagram, onStarsChange]);

  useEffect(() => {
    if (!result || result.status !== 'ready') {
      onStarsChange?.(null);
    } else {
      onStarsChange?.(result.data.stars);
    }
  }, [result, onStarsChange]);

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

  // Close Explanation card on outside click using composedPath() for Shadow DOM accuracy
  useEffect(() => {
    if (!showExplanation) return;
    const onPointerDown = (e: Event) => {
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      const inCard = explanationRef.current && path.includes(explanationRef.current);
      const inBtn = explanationBtnRef.current && path.includes(explanationBtnRef.current);
      if (!inCard && !inBtn) {
        setShowExplanation(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [showExplanation]);

  // Escape order: close Explanation card first, then unpin active node, before window closes
  if (escapeDismissRef) {
    escapeDismissRef.current = () => {
      if (showExplanation) {
        setShowExplanation(false);
        return true;
      }
      if (pinnedNodeId !== null) {
        setPinnedNodeId(null);
        return true;
      }
      return false;
    };
  }

  // Track viewport size for clamping pinned node card and Fit calculations
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const updateSize = () => {
      const r = vp.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setViewportSize({ width: r.width, height: r.height });
      }
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(vp);
    return () => ro.disconnect();
  }, [result?.status]);

  const parsedDiagram = useMemo(() => {
    if (result?.status !== 'ready') return null;
    const { cleanSource, links } = extractAndStripMermaidClicks(result.data.mermaid, repo);
    const mermaidTheme: DiagramThemeMode = theme === 'dark' ? 'dark' : 'default';
    const transformed = transformGitDiagramMermaid(cleanSource, {
      theme: mermaidTheme,
      showAllLabels,
    });
    return { links, transformed, mermaidTheme };
  }, [result, repo.owner, repo.repo, theme, showAllLabels]);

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

  // Re-fit gently when toggling maximize so the newly expanded canvas frames cleanly
  useEffect(() => {
    if (svgState.status !== 'ready') return;
    const raf = window.requestAnimationFrame(fitToViewport);
    return () => window.cancelAnimationFrame(raf);
  }, [isMaximized, fitToViewport, svgState.status]);

  // Render Mermaid SVG lazily in extension iframe when diagram data, theme, or label toggle changes
  useEffect(() => {
    if (!parsedDiagram) {
      if (svgMountRef.current) svgMountRef.current.replaceChildren();
      svgIndexRef.current = null;
      return;
    }

    let cancelled = false;
    setSvgState({ status: 'rendering' });
    setHoveredNodeId(null);

    const rafId = window.requestAnimationFrame(() => {
      void (async () => {
        try {
          const svgString = await renderMermaidViaFrame(
            parsedDiagram.transformed.source,
            parsedDiagram.mermaidTheme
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
          imported.classList.add('ca-diagram-canvas');
          imported.style.maxWidth = 'none';
          imported.style.display = 'block';

          const mount = svgMountRef.current;
          if (!mount) return;
          activeDomElsRef.current = [];
          pinnedElRef.current = null;
          mount.replaceChildren(imported);

          svgIndexRef.current = indexMountedSvg(imported, dims, parsedDiagram.transformed);
          contentSizeRef.current = dims;
          setSvgState({ status: 'ready' });
          fitToViewport();
        } catch (err) {
          if (cancelled) return;
          svgIndexRef.current = null;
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
  }, [parsedDiagram, fitToViewport]);

  // Active highlight set: pinned node takes precedence with full upstream/downstream path;
  // otherwise hovered node shows direct incoming/outgoing neighbors.
  const activeHighlight: HighlightSet | null = useMemo(() => {
    if (!parsedDiagram) return null;
    if (pinnedNodeId && parsedDiagram.transformed.nodes.has(pinnedNodeId)) {
      return getPathHighlight(parsedDiagram.transformed.adjacency, pinnedNodeId);
    }
    if (hoveredNodeId && parsedDiagram.transformed.nodes.has(hoveredNodeId)) {
      return getDirectHighlight(parsedDiagram.transformed.adjacency, hoveredNodeId);
    }
    return null;
  }, [parsedDiagram, pinnedNodeId, hoveredNodeId]);

  // Apply fast container CSS classes without re-rendering SVG or attaching per-element listeners
  useEffect(() => {
    const idx = svgIndexRef.current;
    if (!idx || !parsedDiagram) return;

    for (const prevEl of activeDomElsRef.current) {
      prevEl.classList.remove('ca-is-highlighted');
    }
    activeDomElsRef.current = [];

    if (pinnedElRef.current) {
      pinnedElRef.current.classList.remove('ca-is-pinned');
      pinnedElRef.current.setAttribute('aria-pressed', 'false');
      pinnedElRef.current = null;
    }

    if (!activeHighlight) {
      idx.svgEl.classList.remove('ca-diagram-has-active');
      return;
    }

    idx.svgEl.classList.add('ca-diagram-has-active');
    const touched: Element[] = [];
    const highlightedClusters = new Set<string>();

    for (const nodeId of activeHighlight.nodeIds) {
      const nodeEl = idx.nodeEls.get(nodeId);
      if (nodeEl) {
        nodeEl.classList.add('ca-is-highlighted');
        touched.push(nodeEl);
      }
      const sgId = parsedDiagram.transformed.nodes.get(nodeId)?.subgraphId;
      if (sgId) highlightedClusters.add(sgId);
    }

    for (const sgId of highlightedClusters) {
      const clusterEl = idx.clusterEls.get(sgId);
      if (clusterEl) {
        clusterEl.classList.add('ca-is-highlighted');
        touched.push(clusterEl);
      }
    }

    for (const edgeId of activeHighlight.edgeIds) {
      const edgeEl = idx.edgeEls.get(edgeId);
      if (edgeEl) {
        edgeEl.classList.add('ca-is-highlighted');
        touched.push(edgeEl);
      }
      const labelEl = idx.edgeLabelEls.get(edgeId);
      if (labelEl) {
        labelEl.classList.add('ca-is-highlighted');
        touched.push(labelEl);
      }
    }

    if (pinnedNodeId) {
      const pEl = idx.nodeEls.get(pinnedNodeId);
      if (pEl) {
        pEl.classList.add('ca-is-pinned');
        pEl.setAttribute('aria-pressed', 'true');
        pinnedElRef.current = pEl;
      }
    }

    activeDomElsRef.current = touched;
  }, [activeHighlight, pinnedNodeId, parsedDiagram, svgState.status]);

  // Dynamic floating edge labels for highlighted edges when "Show all labels" is OFF
  const activeEdgeOverlayLabels = useMemo(() => {
    if (showAllLabels || !activeHighlight || !parsedDiagram || svgState.status !== 'ready') {
      return [];
    }
    const idx = svgIndexRef.current;
    if (!idx) return [];

    const items: Array<{ id: string; text: string; vx: number; vy: number }> = [];
    for (const edgeId of activeHighlight.edgeIds) {
      const text = parsedDiagram.transformed.edgeLabels.get(edgeId);
      const pt = idx.edgeMidpoints.get(edgeId);
      if (!text || !pt) continue;
      const vx = pt.lx * transform.scale + transform.x;
      const vy = pt.ly * transform.scale + transform.y;
      if (
        vx < -80 ||
        vy < -40 ||
        vx > viewportSize.width + 80 ||
        vy > viewportSize.height + 40
      ) {
        continue;
      }
      items.push({ id: edgeId, text, vx, vy });
    }
    return items;
  }, [showAllLabels, activeHighlight, parsedDiagram, svgState.status, transform, viewportSize]);

  // Pinned node card metadata & clamped viewport coordinates
  const pinnedCardData = useMemo(() => {
    if (!pinnedNodeId || !parsedDiagram || svgState.status !== 'ready') return null;
    const nodeInfo = parsedDiagram.transformed.nodes.get(pinnedNodeId);
    if (!nodeInfo) return null;

    const rawUrl = parsedDiagram.links.get(pinnedNodeId);
    const gitHubUrl = rawUrl && isAllowedGitHubRepoUrl(rawUrl, repo) ? rawUrl : undefined;
    const filePath = extractRepoFilePath(gitHubUrl, nodeInfo.fileHint);
    const box = svgIndexRef.current?.nodeBoxes.get(pinnedNodeId);

    const CARD_WIDTH = 248;
    const CARD_EST_HEIGHT = 92;
    let left = (viewportSize.width - CARD_WIDTH) / 2;
    let top = viewportSize.height - CARD_EST_HEIGHT - 16;

    if (box) {
      const nodeCenterX = (box.lx + box.lw / 2) * transform.scale + transform.x;
      const nodeBottomY = (box.ly + box.lh) * transform.scale + transform.y;
      const nodeTopY = box.ly * transform.scale + transform.y;

      left = clamp(nodeCenterX - CARD_WIDTH / 2, 10, Math.max(10, viewportSize.width - CARD_WIDTH - 10));
      const belowY = nodeBottomY + 10;
      const aboveY = nodeTopY - CARD_EST_HEIGHT - 10;
      top =
        belowY + CARD_EST_HEIGHT <= viewportSize.height - 10
          ? belowY
          : clamp(aboveY, 10, Math.max(10, viewportSize.height - CARD_EST_HEIGHT - 10));
    }

    return {
      nodeId: pinnedNodeId,
      title: nodeInfo.title,
      filePath,
      gitHubUrl,
      left,
      top,
      width: CARD_WIDTH,
    };
  }, [pinnedNodeId, parsedDiagram, svgState.status, repo, viewportSize, transform]);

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
      scheduleTimer(() => {
        didDragRef.current = false;
      }, 0);
    }
  };

  // Delegated SVG interaction handlers (fast on large graphs like torvalds/linux)
  const handleCanvasPointerOver = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.size > 0) return;
    const fromNode = (e.relatedTarget as Element | null)?.closest?.('g.node');
    const toNode = (e.target as Element | null)?.closest?.('g.node');
    if (toNode === fromNode) return;
    const id = toNode ? extractNodeIdFromEl(toNode) : null;
    if (id !== hoveredNodeId) {
      setHoveredNodeId(id);
    }
  };

  const handleCanvasPointerOut = (e: ReactPointerEvent<HTMLDivElement>) => {
    const toNode = (e.relatedTarget as Element | null)?.closest?.('g.node');
    const fromNode = (e.target as Element | null)?.closest?.('g.node');
    if (toNode === fromNode) return;
    if (!toNode && hoveredNodeId !== null) {
      setHoveredNodeId(null);
    }
  };

  const handleViewportClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (didDragRef.current) return;
    const nodeEl = (e.target as Element | null)?.closest?.('g.node');
    if (nodeEl) {
      const id = extractNodeIdFromEl(nodeEl);
      if (id) {
        setPinnedNodeId((prev) => (prev === id ? null : id));
        return;
      }
    }
    if (pinnedNodeId !== null) {
      setPinnedNodeId(null);
    }
  };

  const handleCanvasKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const nodeEl = (e.target as Element | null)?.closest?.('g.node');
    if (!nodeEl) return;
    const id = extractNodeIdFromEl(nodeEl);
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    setPinnedNodeId((prev) => (prev === id ? null : id));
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
      scheduleTimer(() => setCopied(false), 2000);
    } catch {
      // Clipboard write may fail if document isn't focused
    }
  };

  const handleDownloadSvg = () => {
    const svgEl = svgIndexRef.current?.svgEl;
    if (!svgEl) return;
    const standalone = serializeStandaloneSvg(svgEl, theme === 'dark' ? 'dark' : 'default');
    const blob = new Blob([standalone], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${repo.owner}-${repo.repo}-architecture.svg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const stopOverlayPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    e.stopPropagation();
  };

  return (
    <div
      ref={viewportRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      onPointerLeave={() => {
        if (hoveredNodeId !== null) setHoveredNodeId(null);
      }}
      onClick={handleViewportClick}
      style={{ touchAction: 'none' }}
      className="ca-diagram-viewport relative flex-1 min-h-0 overflow-hidden select-none cursor-grab active:cursor-grabbing"
    >
      {(svgState.status === 'idle' || svgState.status === 'rendering') && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 z-20 pointer-events-none">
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
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center z-20">
          <p className="text-sm font-semibold" style={{ color: 'var(--ca-danger)' }}>
            Could not render Mermaid diagram
          </p>
          <p className="text-xs max-w-[360px]" style={{ color: 'var(--ca-muted)' }}>
            {svgState.message}
          </p>
        </div>
      )}

      {/* Transformed SVG Mount Layer */}
      <div
        ref={svgMountRef}
        onPointerOver={handleCanvasPointerOver}
        onPointerOut={handleCanvasPointerOut}
        onKeyDown={handleCanvasKeyDown}
        style={{
          transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
          transformOrigin: '0 0',
        }}
        className="inline-block will-change-transform"
      />

      {/* Dynamic crisp edge labels for hovered/pinned edges (when Show all labels is OFF) */}
      {activeEdgeOverlayLabels.length > 0 && (
        <div className="absolute inset-0 pointer-events-none overflow-hidden z-10">
          {activeEdgeOverlayLabels.map((item) => (
            <span
              key={item.id}
              style={{
                left: `${item.vx}px`,
                top: `${item.vy}px`,
                transform: 'translate(-50%, -50%)',
                backgroundColor: 'var(--ca-surface-solid)',
                borderColor: 'var(--ca-accent)',
                color: 'var(--ca-text)',
              }}
              className="absolute px-2 py-0.5 text-[11px] font-medium rounded-full border shadow-sm whitespace-nowrap"
            >
              {item.text}
            </span>
          ))}
        </div>
      )}

      {/* Pinned node info card with title, repo path, and Open on GitHub link */}
      {pinnedCardData && (
        <div
          onPointerDown={stopOverlayPointerDown}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-label={`Details for ${pinnedCardData.title}`}
          style={{
            left: `${pinnedCardData.left}px`,
            top: `${pinnedCardData.top}px`,
            width: `${pinnedCardData.width}px`,
            backgroundColor: 'var(--ca-surface-solid)',
            borderColor: 'var(--ca-border)',
            color: 'var(--ca-text)',
          }}
          className="absolute z-20 rounded-lg border shadow-xl p-2.5 text-xs select-text"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold text-xs leading-snug truncate">
                {pinnedCardData.title}
              </div>
              {pinnedCardData.filePath && (
                <div
                  className="font-mono text-[11px] truncate mt-0.5"
                  style={{ color: 'var(--ca-muted)' }}
                  title={pinnedCardData.filePath}
                >
                  {pinnedCardData.filePath}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPinnedNodeId(null)}
              aria-label="Clear pinned node"
              style={{ color: 'var(--ca-muted)' }}
              className="px-1 text-[11px] rounded hover:opacity-80 shrink-0 cursor-pointer"
            >
              ✕
            </button>
          </div>
          {pinnedCardData.gitHubUrl && (
            <div className="mt-2 pt-2 border-t flex justify-end" style={{ borderColor: 'var(--ca-border)' }}>
              <a
                href={pinnedCardData.gitHubUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  backgroundColor: 'var(--ca-accent-fill)',
                  color: 'var(--ca-accent-fg)',
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium hover:opacity-90"
              >
                Open on GitHub ↗
              </a>
            </div>
          )}
        </div>
      )}

      {/* Optional top-left stale-cache indicator */}
      {result.stale && (
        <span
          onPointerDown={stopOverlayPointerDown}
          className="absolute top-3 left-3 z-20 text-[11px] px-2 py-0.5 rounded-full border shadow-sm"
          style={{
            backgroundColor: 'var(--ca-surface-solid)',
            borderColor: 'var(--ca-border)',
            color: 'var(--ca-danger)',
          }}
          title={result.refreshError?.message ?? 'Serving cached diagram'}
        >
          Stale cache
        </span>
      )}

      {/* Top-right floating action icon pill */}
      <div
        onPointerDown={stopOverlayPointerDown}
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'var(--ca-surface-solid)',
          borderColor: 'var(--ca-border)',
          color: 'var(--ca-text)',
        }}
        className="absolute top-3 right-3 z-20 flex items-center gap-0.5 p-1 rounded-lg border shadow-md text-xs"
      >
        <button
          type="button"
          aria-label={showAllLabels ? 'Hide static edge labels' : 'Show all edge labels'}
          aria-pressed={showAllLabels}
          title={showAllLabels ? 'Show all edge labels (on)' : 'Show all edge labels (off)'}
          onClick={() => setShowAllLabels((prev) => !prev)}
          style={{
            backgroundColor: showAllLabels ? 'var(--ca-accent-fill)' : 'transparent',
            color: showAllLabels ? 'var(--ca-accent-fg)' : 'var(--ca-text)',
          }}
          className="p-1.5 rounded hover:opacity-80 cursor-pointer flex items-center justify-center"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M2.5 8.5L8.2 2.8A1.5 1.5 0 0 1 9.3 2.3H13a1 1 0 0 1 1 1v3.7a1.5 1.5 0 0 1-.44 1.06L7.86 13.76a1.5 1.5 0 0 1-2.12 0L2.5 10.62a1.5 1.5 0 0 1 0-2.12Z"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinejoin="round"
            />
            <circle cx="11.2" cy="5.2" r="1" fill="currentColor" />
          </svg>
        </button>

        {data.explanation && (
          <button
            ref={explanationBtnRef}
            type="button"
            aria-label="Toggle diagram explanation"
            aria-expanded={showExplanation}
            title="Architecture explanation"
            onClick={() => setShowExplanation((prev) => !prev)}
            style={{
              backgroundColor: showExplanation ? 'var(--ca-accent-fill)' : 'transparent',
              color: showExplanation ? 'var(--ca-accent-fg)' : 'var(--ca-text)',
            }}
            className="p-1.5 rounded hover:opacity-80 cursor-pointer flex items-center justify-center"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.35" />
              <path
                d="M8 7.2V11.2M8 5.2H8.01"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}

        <button
          type="button"
          aria-label="Reload diagram from GitDiagram"
          title={loading ? 'Reloading diagram…' : 'Reload diagram'}
          disabled={loading}
          onClick={() => void fetchDiagram(true, true)}
          className="p-1.5 rounded hover:opacity-80 disabled:opacity-40 cursor-pointer flex items-center justify-center"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            className={loading ? 'animate-spin' : ''}
          >
            <path
              d="M13.2 8A5.2 5.2 0 1 1 11.7 4.3M13.5 2.5v2.7h-2.7"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        <button
          type="button"
          aria-label={copied ? 'Copied Mermaid source' : 'Copy Mermaid source'}
          title={copied ? 'Copied Mermaid!' : 'Copy Mermaid source'}
          onClick={() => void handleCopyMermaid()}
          style={{ color: copied ? 'var(--ca-accent)' : 'var(--ca-text)' }}
          className="p-1.5 rounded hover:opacity-80 cursor-pointer flex items-center justify-center"
        >
          {copied ? (
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M3.2 8.4L6.4 11.4L12.8 4.6"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect
                x="5.5"
                y="5.5"
                width="8"
                height="8.5"
                rx="1.5"
                stroke="currentColor"
                strokeWidth="1.35"
              />
              <path
                d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
              />
            </svg>
          )}
        </button>

        <button
          type="button"
          aria-label="Download standalone SVG"
          title="Download SVG"
          disabled={svgState.status !== 'ready'}
          onClick={handleDownloadSvg}
          className="p-1.5 rounded hover:opacity-80 disabled:opacity-40 cursor-pointer flex items-center justify-center"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M8 2.5V10.2M8 10.2L5 7.2M8 10.2L11 7.2M3 12.8H13"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        <a
          href={data.diagramUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Open diagram on gitdiagram.com"
          title="Open on gitdiagram.com"
          className="p-1.5 rounded hover:opacity-80 flex items-center justify-center"
          style={{ color: 'var(--ca-text)' }}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M6.5 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9.5M9.5 2.5H13.5V6.5M13.3 2.7L7.5 8.5"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </a>

        {onToggleMaximize && (
          <button
            type="button"
            aria-label={isMaximized ? 'Restore diagram window' : 'Maximize diagram window'}
            title={isMaximized ? 'Restore window size' : 'Maximize window'}
            onClick={onToggleMaximize}
            className="p-1.5 rounded hover:opacity-80 cursor-pointer flex items-center justify-center"
          >
            {isMaximized ? (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M6 2.5V6H2.5M10 13.5V10H13.5M13.5 6H10V2.5M2.5 10H6V13.5"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M2.5 6V2.5H6M10 2.5H13.5V6M13.5 10V13.5H10M6 13.5H2.5V10"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </button>
        )}
      </div>

      {/* Scrollable Explanation corner card */}
      {showExplanation && data.explanation && (
        <div
          ref={explanationRef}
          onPointerDown={stopOverlayPointerDown}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-label="Diagram explanation"
          style={{
            backgroundColor: 'var(--ca-surface-solid)',
            borderColor: 'var(--ca-border)',
            color: 'var(--ca-text)',
          }}
          className="absolute top-12 right-3 z-30 w-80 max-w-[calc(100%-24px)] max-h-[55%] flex flex-col rounded-lg border shadow-xl text-xs select-text"
        >
          <div
            className="flex items-center justify-between px-3 py-2 border-b shrink-0"
            style={{ borderColor: 'var(--ca-border)' }}
          >
            <span className="font-semibold">Architecture Explanation</span>
            <button
              type="button"
              onClick={() => setShowExplanation(false)}
              aria-label="Close explanation"
              style={{ color: 'var(--ca-muted)' }}
              className="px-1 rounded hover:opacity-80 cursor-pointer"
            >
              ✕
            </button>
          </div>
          <div
            className="p-3 overflow-y-auto leading-relaxed whitespace-pre-wrap"
            style={{ color: 'var(--ca-muted)' }}
          >
            {data.explanation}
          </div>
        </div>
      )}

      {/* Bottom-right floating zoom pill */}
      <div
        onPointerDown={stopOverlayPointerDown}
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'var(--ca-surface-solid)',
          borderColor: 'var(--ca-border)',
          color: 'var(--ca-text)',
        }}
        className="absolute bottom-3 right-3 z-20 flex items-center gap-0.5 p-1 rounded-lg border shadow-md text-xs"
      >
        <button
          type="button"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => zoomByCenter(1 / ZOOM_STEP)}
          className="px-2 py-1 rounded hover:opacity-80 cursor-pointer font-medium"
        >
          −
        </button>
        <span
          className="px-1.5 font-mono text-[11px] min-w-[42px] text-center"
          style={{ color: 'var(--ca-muted)' }}
        >
          {Math.round(transform.scale * 100)}%
        </span>
        <button
          type="button"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => zoomByCenter(ZOOM_STEP)}
          className="px-2 py-1 rounded hover:opacity-80 cursor-pointer font-medium"
        >
          +
        </button>
        <span className="w-px h-4 mx-0.5" style={{ backgroundColor: 'var(--ca-border)' }} />
        <button
          type="button"
          aria-label="Fit diagram to window"
          title="Fit to window"
          onClick={fitToViewport}
          className="px-2 py-1 rounded hover:opacity-80 cursor-pointer font-medium"
        >
          Fit
        </button>
        <button
          type="button"
          aria-label="Reset zoom and pan"
          title="Reset zoom to 100%"
          onClick={() => setTransform(RESET_TRANSFORM)}
          className="px-2 py-1 rounded hover:opacity-80 cursor-pointer font-medium"
        >
          Reset
        </button>
      </div>
    </div>
  );
}
