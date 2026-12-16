import type { MouseEvent as ReactMouseEvent, MutableRefObject } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RepoRef } from '../../shared/repoParser';
import { loadLastWikiPage, saveLastWikiPage } from '../../shared/storage';
import type {
  ErrorCode,
  ProviderError,
  ProviderResult,
  WikiPageSlice,
  WikiTopic,
} from '../../shared/types';
import { workerClient } from '../../shared/workerClient';
import { AskView } from '../ask/AskView';
import type { AskHistoryEntry, AskRepoSession } from '../ask/askModel';
import { renderMarkdownViaFrame } from '../diagram/mermaidBridge';
import type { ThemeMode } from '../theme';
import type { RenderedMarkdownResult } from './markdownRenderer';
import { MermaidLightbox } from './MermaidLightbox';
import { WikiMermaidBlock } from './WikiMermaidBlock';
import {
  buildWikiTocTree,
  getAdjacentPageIndices,
  type WikiTocNode,
} from './wikiNavigation';

export interface OverviewHeaderMeta {
  showDrawerToggle: boolean;
  currentNumber: number;
  totalPages: number;
  drawerOpen: boolean;
}

interface OverviewViewProps {
  repo: RepoRef;
  theme: ThemeMode;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  onHeaderMetaChange?: (meta: OverviewHeaderMeta) => void;
  toggleDrawerRef?: MutableRefObject<(() => void) | null>;
  escapeDismissRef?: MutableRefObject<(() => boolean) | null>;
  askOpen: boolean;
  onAskOpenChange: (open: boolean) => void;
  askSession: AskRepoSession;
  onAskDraftChange: (draft: string) => void;
  onAskAddEntry: (entry: AskHistoryEntry) => void;
  onAskClearHistory: () => void;
}

const AUTO_CHECK_THROTTLE_MS = 10_000;
const SIDEBAR_BREAKPOINT_PX = 640;

function formatWikiError(error: ProviderError): string {
  const map: Record<ErrorCode, string> = {
    RateLimited: error.retryAfterMs
      ? `DeepWiki is rate-limiting requests. Try again in about ${Math.ceil(error.retryAfterMs / 1000)}s.`
      : 'DeepWiki is rate-limiting requests right now. Please try again shortly.',
    Timeout: 'The DeepWiki request timed out. Please try again.',
    Unavailable: 'DeepWiki is currently unreachable or offline.',
    SchemaMismatch: 'Received an unexpected response from DeepWiki.',
    InvalidRepo: 'This page does not point to a valid GitHub repository.',
    Unknown: 'Unable to load DeepWiki documentation.',
  };
  return map[error.code] ?? map.Unknown;
}

function TocTreeList({
  nodes,
  activePageIndex,
  onSelect,
}: {
  nodes: readonly WikiTocNode[];
  activePageIndex: number;
  onSelect: (pageIndex: number) => void;
}) {
  return (
    <ul className="space-y-0.5">
      {nodes.map((node) => {
        const isActive = node.pageIndex === activePageIndex;
        const isRoot = node.depth === 0;
        return (
          <li key={node.pageIndex}>
            <button
              type="button"
              onClick={() => onSelect(node.pageIndex)}
              aria-current={isActive ? 'page' : undefined}
              style={{
                backgroundColor: isActive ? 'var(--ca-hover)' : 'transparent',
                color: isActive ? 'var(--ca-accent)' : 'var(--ca-text)',
                borderColor: isActive ? 'var(--ca-accent)' : 'transparent',
              }}
              className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs border-l-2 transition-colors flex items-baseline gap-1.5 cursor-pointer hover:opacity-90 ${
                isRoot ? 'font-semibold' : 'font-normal'
              }`}
            >
              {node.number && (
                <span
                  className="font-mono text-[10.5px] shrink-0"
                  style={{ color: isActive ? 'var(--ca-accent)' : 'var(--ca-muted)' }}
                >
                  {node.number}
                </span>
              )}
              <span className="truncate">{node.title}</span>
            </button>
            {node.children.length > 0 && (
              <div className="pl-3 mt-0.5">
                <TocTreeList
                  nodes={node.children}
                  activePageIndex={activePageIndex}
                  onSelect={onSelect}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function PageContentSkeleton() {
  return (
    <div className="space-y-3 animate-pulse py-2" aria-label="Loading wiki page">
      <div className="h-5 w-2/3 rounded" style={{ backgroundColor: 'var(--ca-hover)' }} />
      <div className="h-3 w-full rounded" style={{ backgroundColor: 'var(--ca-hover)' }} />
      <div className="h-3 w-5/6 rounded" style={{ backgroundColor: 'var(--ca-hover)' }} />
      <div className="h-3 w-4/5 rounded" style={{ backgroundColor: 'var(--ca-hover)' }} />
      <div
        className="h-28 w-full rounded-lg border mt-4"
        style={{
          borderColor: 'var(--ca-border)',
          backgroundColor: 'var(--ca-surface-subtle)',
        }}
      />
      <div className="h-3 w-3/4 rounded" style={{ backgroundColor: 'var(--ca-hover)' }} />
      <div className="h-3 w-5/6 rounded" style={{ backgroundColor: 'var(--ca-hover)' }} />
    </div>
  );
}

export function OverviewView({
  repo,
  theme,
  isMaximized = false,
  onToggleMaximize,
  onHeaderMetaChange,
  toggleDrawerRef,
  escapeDismissRef,
  askOpen,
  onAskOpenChange,
  askSession,
  onAskDraftChange,
  onAskAddEntry,
  onAskClearHistory,
}: OverviewViewProps) {
  const [structureRes, setStructureRes] = useState<ProviderResult<WikiTopic[]> | null>(null);
  const [structureLoading, setStructureLoading] = useState<boolean>(true);
  const [pageRes, setPageRes] = useState<ProviderResult<WikiPageSlice> | null>(null);
  const [pageLoading, setPageLoading] = useState<boolean>(false);
  const [activePageIndex, setActivePageIndex] = useState<number>(0);
  const [isWide, setIsWide] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [copiedMarkdown, setCopiedMarkdown] = useState<boolean>(false);
  const [lightboxSvg, setLightboxSvg] = useState<string | null>(null);
  const [renderedPage, setRenderedPage] = useState<RenderedMarkdownResult | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [mermaidSlots, setMermaidSlots] = useState<Array<{ idx: number; el: HTMLElement }>>([]);
  const [knownFilesVersion, setKnownFilesVersion] = useState<number>(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollRootRef = useRef<HTMLDivElement | null>(null);
  const proseRef = useRef<HTMLDivElement | null>(null);
  const askTriggerRef = useRef<HTMLButtonElement | null>(null);
  const wasAskOpenRef = useRef<boolean>(false);
  const lightboxReturnElRef = useRef<HTMLElement | null>(null);
  const hadLightboxRef = useRef<boolean>(false);
  const timersRef = useRef<Set<number>>(new Set());
  const askEscapeRef = useRef<(() => boolean) | null>(null);
  const structSeqRef = useRef<number>(0);
  const pageSeqRef = useRef<number>(0);
  const lastAutoCheckRef = useRef<number>(0);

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

  // Return focus to the floating Ask button when the Ask drawer closes
  useEffect(() => {
    if (wasAskOpenRef.current && !askOpen) {
      askTriggerRef.current?.focus();
    }
    wasAskOpenRef.current = askOpen;
  }, [askOpen]);

  // Return focus to "View larger" trigger when Mermaid lightbox closes
  useEffect(() => {
    const isOpenNow = lightboxSvg !== null;
    if (hadLightboxRef.current && !isOpenNow) {
      lightboxReturnElRef.current?.focus();
      lightboxReturnElRef.current = null;
    }
    hadLightboxRef.current = isOpenNow;
  }, [lightboxSvg]);

  const deepWikiRepoUrl = `https://deepwiki.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`;

  const fetchPage = useCallback(
    async (targetIndex: number, forceRefresh: boolean) => {
      const seq = ++pageSeqRef.current;
      setPageLoading(true);
      const res = await workerClient.getWikiPage(repo, targetIndex, { forceRefresh });
      if (seq !== pageSeqRef.current) return;
      setPageRes(res);
      setPageLoading(false);
      if (res.status === 'ready') {
        setKnownFilesVersion((v) => v + 1);
      }
    },
    [repo.owner, repo.repo]
  );

  const loadRepoOverview = useCallback(
    async (forceRefresh: boolean) => {
      const seq = ++structSeqRef.current;
      setStructureLoading(true);
      if (forceRefresh) {
        lastAutoCheckRef.current = Date.now();
      }

      const [savedIdx, struct] = await Promise.all([
        loadLastWikiPage(repo),
        workerClient.getStructure(repo, { forceRefresh }),
      ]);
      if (seq !== structSeqRef.current) return;

      setStructureRes(struct);
      setStructureLoading(false);

      if (struct.status === 'ready' && struct.data.length > 0) {
        const clamped = Math.max(0, Math.min(struct.data.length - 1, savedIdx));
        setActivePageIndex(clamped);
        void fetchPage(clamped, forceRefresh);
      } else {
        setPageRes(null);
        setPageLoading(false);
      }
    },
    [repo.owner, repo.repo, fetchPage]
  );

  useEffect(() => {
    setStructureRes(null);
    setPageRes(null);
    setDrawerOpen(false);
    setLightboxSvg(null);
    setActivePageIndex(0);
    void loadRepoOverview(false);
  }, [loadRepoOverview]);

  // Responsive sidebar vs collapsible drawer (~640px breakpoint)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) {
        setIsWide(w >= SIDEBAR_BREAKPOINT_PX);
      }
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Re-check automatically when returning from deepwiki.com (<= 1 per 10s)
  useEffect(() => {
    if (structureLoading || structureRes?.status !== 'not_available') return;
    const maybeAutoCheck = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastAutoCheckRef.current < AUTO_CHECK_THROTTLE_MS) return;
      void loadRepoOverview(true);
    };
    window.addEventListener('focus', maybeAutoCheck);
    document.addEventListener('visibilitychange', maybeAutoCheck);
    return () => {
      window.removeEventListener('focus', maybeAutoCheck);
      document.removeEventListener('visibilitychange', maybeAutoCheck);
    };
  }, [structureLoading, structureRes?.status, loadRepoOverview]);

  // Escape order: close Ask panel (or its lightbox) first, then Overview lightbox, then mobile Contents drawer, before window closes
  if (escapeDismissRef) {
    escapeDismissRef.current = () => {
      if (askOpen) {
        if (askEscapeRef.current?.()) return true;
        onAskOpenChange(false);
        return true;
      }
      if (lightboxSvg !== null) {
        setLightboxSvg(null);
        return true;
      }
      if (drawerOpen && !isWide) {
        setDrawerOpen(false);
        return true;
      }
      return false;
    };
  }

  if (toggleDrawerRef) {
    toggleDrawerRef.current = () => setDrawerOpen((prev) => !prev);
  }

  const topics = useMemo(
    () => (structureRes?.status === 'ready' ? structureRes.data : []),
    [structureRes]
  );
  const tocTree = useMemo(() => buildWikiTocTree(topics), [topics]);

  useEffect(() => {
    onHeaderMetaChange?.({
      showDrawerToggle: !isWide && topics.length > 0,
      currentNumber: activePageIndex + 1,
      totalPages: topics.length,
      drawerOpen,
    });
  }, [isWide, topics.length, activePageIndex, drawerOpen, onHeaderMetaChange]);

  const selectPage = useCallback(
    (nextIndex: number) => {
      if (topics.length === 0) return;
      const clamped = Math.max(0, Math.min(topics.length - 1, nextIndex));
      setActivePageIndex(clamped);
      setDrawerOpen(false);
      setLightboxSvg(null);
      void saveLastWikiPage(repo, clamped);
      if (scrollRootRef.current) {
        scrollRootRef.current.scrollTop = 0;
      }
      void fetchPage(clamped, false);
    },
    [topics.length, repo.owner, repo.repo, fetchPage]
  );

  // Compile & sanitize only the currently active page lazily via extension frame
  useEffect(() => {
    if (pageRes?.status !== 'ready') {
      setRenderedPage(null);
      setRenderError(null);
      return;
    }

    let cancelled = false;
    setRenderedPage(null);
    setRenderError(null);

    const activeTopicTitle =
      pageRes.data.page.title || topics[activePageIndex]?.title || undefined;

    void renderMarkdownViaFrame(pageRes.data.page.markdown, topics, activeTopicTitle)
      .then((res) => {
        if (cancelled) return;
        setRenderedPage(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setRenderError(err instanceof Error ? err.message : 'Failed to render page content.');
      });

    return () => {
      cancelled = true;
    };
  }, [pageRes, topics, activePageIndex]);

  // Mount sanitized HTML and collect lazy Mermaid portal slots
  useEffect(() => {
    const container = proseRef.current;
    if (!container || !renderedPage) {
      setMermaidSlots([]);
      if (container) container.innerHTML = '';
      return;
    }

    container.innerHTML = renderedPage.html;
    const found: Array<{ idx: number; el: HTMLElement }> = [];
    container.querySelectorAll<HTMLElement>('[data-ca-mermaid-idx]').forEach((el) => {
      const idx = Number.parseInt(el.getAttribute('data-ca-mermaid-idx') ?? '', 10);
      if (Number.isInteger(idx) && idx >= 0 && idx < renderedPage.mermaidBlocks.length) {
        found.push({ idx, el });
      }
    });
    setMermaidSlots(found);

    return () => {
      setMermaidSlots([]);
      container.innerHTML = '';
    };
  }, [renderedPage]);

  const handleProseClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target as Element | null;
    if (!target) return;

    const wikiBtn = target.closest<HTMLElement>('button[data-ca-wiki-page]');
    if (wikiBtn) {
      const idx = Number.parseInt(wikiBtn.getAttribute('data-ca-wiki-page') ?? '', 10);
      if (Number.isInteger(idx)) {
        selectPage(idx);
      }
      return;
    }

    const anchorBtn = target.closest<HTMLElement>('button[data-ca-anchor]');
    if (anchorBtn && proseRef.current) {
      const slug = anchorBtn.getAttribute('data-ca-anchor');
      if (slug) {
        const heading = proseRef.current.querySelector(
          `[data-ca-heading="${CSS.escape(slug)}"]`
        );
        const reduceMotion =
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        heading?.scrollIntoView({
          behavior: reduceMotion ? 'auto' : 'smooth',
          block: 'start',
        });
      }
      return;
    }

    const copyBtn = target.closest<HTMLButtonElement>('button[data-ca-copy-idx]');
    if (copyBtn && renderedPage) {
      const idx = Number.parseInt(copyBtn.getAttribute('data-ca-copy-idx') ?? '', 10);
      const codeText = renderedPage.codeBlocks[idx];
      if (typeof codeText === 'string') {
        void navigator.clipboard.writeText(codeText).then(() => {
          copyBtn.textContent = 'Copied';
          scheduleTimer(() => {
            if (copyBtn.isConnected) {
              copyBtn.textContent = 'Copy';
            }
          }, 1500);
        });
      }
    }
  };

  const handleCopyMarkdown = async () => {
    if (pageRes?.status !== 'ready') return;
    try {
      await navigator.clipboard.writeText(pageRes.data.page.markdown);
      setCopiedMarkdown(true);
      scheduleTimer(() => setCopiedMarkdown(false), 1800);
    } catch {
      // Clipboard write may fail if unfocused
    }
  };

  if (structureLoading && !structureRes) {
    return (
      <div
        ref={containerRef}
        className="flex flex-col items-center justify-center flex-1 gap-3 p-6 text-center"
      >
        <div
          className="w-7 h-7 rounded-full border-2 animate-spin"
          style={{ borderColor: 'var(--ca-border)', borderTopColor: 'var(--ca-accent)' }}
        />
        <p className="text-sm font-medium" style={{ color: 'var(--ca-text)' }}>
          Loading DeepWiki structure…
        </p>
        <p className="text-xs" style={{ color: 'var(--ca-muted)' }}>
          Fetching topics for {repo.owner}/{repo.repo}
        </p>
      </div>
    );
  }

  if (structureRes?.status === 'not_available') {
    return (
      <div
        ref={containerRef}
        className="flex flex-col items-center justify-center flex-1 gap-3 p-6 text-center"
      >
        <p className="text-sm font-semibold" style={{ color: 'var(--ca-text)' }}>
          DeepWiki hasn&apos;t indexed this repository yet
        </p>
        <p className="text-xs max-w-[360px]" style={{ color: 'var(--ca-muted)' }}>
          Open DeepWiki in a new tab to request indexing, then come back and click Check again.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
          <a
            href={structureRes.actionUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              backgroundColor: 'var(--ca-accent-fill)',
              color: 'var(--ca-accent-fg)',
            }}
            className="px-3 py-1.5 text-xs font-medium rounded-md hover:opacity-90"
          >
            Index on deepwiki.com
          </a>
          <button
            type="button"
            disabled={structureLoading}
            onClick={() => void loadRepoOverview(true)}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-3 py-1.5 text-xs font-medium rounded-md border disabled:opacity-50 cursor-pointer"
          >
            {structureLoading ? 'Checking…' : 'Check again'}
          </button>
        </div>
      </div>
    );
  }

  if (structureRes?.status === 'error') {
    return (
      <div
        ref={containerRef}
        className="flex flex-col items-center justify-center flex-1 gap-3 p-6 text-center"
      >
        <p className="text-sm font-semibold" style={{ color: 'var(--ca-danger)' }}>
          Unable to load repository overview
        </p>
        <p className="text-xs max-w-[360px]" style={{ color: 'var(--ca-muted)' }}>
          {formatWikiError(structureRes.error)}
        </p>
        <button
          type="button"
          disabled={structureLoading}
          onClick={() => void loadRepoOverview(false)}
          style={{
            backgroundColor: 'var(--ca-accent-fill)',
            color: 'var(--ca-accent-fg)',
          }}
          className="px-3 py-1.5 text-xs font-medium rounded-md disabled:opacity-50 cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const totalPages = topics.length;
  const activeTopic = topics[activePageIndex];
  const currentTitle =
    pageRes?.status === 'ready'
      ? pageRes.data.page.title || activeTopic?.title || 'Overview'
      : activeTopic?.title || 'Overview';
  const { prevIndex, nextIndex } = getAdjacentPageIndices(activePageIndex, totalPages);

  return (
    <div ref={containerRef} className="relative flex flex-col flex-1 min-h-0 overflow-hidden">
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Desktop TOC Sidebar (>= 640px) */}
        {isWide && (
          <aside
            aria-label="Wiki table of contents"
            className="w-60 shrink-0 border-r overflow-y-auto p-2.5"
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-subtle)',
            }}
          >
            <TocTreeList
              nodes={tocTree}
              activePageIndex={activePageIndex}
              onSelect={selectPage}
            />
          </aside>
        )}

        {/* Narrow Collapsible TOC Drawer (< 640px) */}
        {!isWide && drawerOpen && (
          <div className="absolute inset-0 z-20 flex">
            <aside
              aria-label="Wiki table of contents"
              className="w-64 max-w-[82%] h-full border-r overflow-y-auto p-2.5 shadow-xl"
              style={{
                borderColor: 'var(--ca-border)',
                backgroundColor: 'var(--ca-surface-solid)',
              }}
            >
              <div
                className="flex items-center justify-between px-2 pb-2 mb-2 border-b text-xs font-semibold"
                style={{ borderColor: 'var(--ca-border)', color: 'var(--ca-text)' }}
              >
                <span>Contents ({totalPages})</span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close contents drawer"
                  style={{ color: 'var(--ca-muted)' }}
                  className="px-1 cursor-pointer"
                >
                  ✕
                </button>
              </div>
              <TocTreeList
                nodes={tocTree}
                activePageIndex={activePageIndex}
                onSelect={selectPage}
              />
            </aside>
            <div
              onClick={() => setDrawerOpen(false)}
              className="flex-1 bg-black/25"
              aria-hidden="true"
            />
          </div>
        )}

        {/* Main Page Scroll Pane */}
        <div ref={scrollRootRef} className="flex-1 min-w-0 overflow-y-auto px-4 pt-3 pb-16">
          {/* Compact Single-Title Header & Attribution */}
          <header
            className="pb-2.5 mb-3 border-b"
            style={{ borderColor: 'var(--ca-border)' }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-[15px] font-semibold leading-snug" style={{ color: 'var(--ca-text)' }}>
                  {currentTitle}
                </h2>
                <p className="text-[11px] mt-0.5" style={{ color: 'var(--ca-muted)' }}>
                  AI-generated by{' '}
                  <a
                    href={deepWikiRepoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: 'var(--ca-accent)' }}
                    className="hover:underline font-medium"
                  >
                    DeepWiki
                  </a>
                  , may contain errors.
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={pageRes?.status !== 'ready'}
                  onClick={() => void handleCopyMarkdown()}
                  aria-label={copiedMarkdown ? 'Copied page Markdown' : 'Copy page as Markdown'}
                  title={copiedMarkdown ? 'Copied Markdown!' : 'Copy page as Markdown'}
                  style={{
                    borderColor: 'var(--ca-border)',
                    backgroundColor: 'var(--ca-surface-solid)',
                    color: copiedMarkdown ? 'var(--ca-accent)' : 'var(--ca-text)',
                  }}
                  className="p-1.5 rounded border hover:opacity-80 disabled:opacity-40 cursor-pointer flex items-center justify-center"
                >
                  {copiedMarkdown ? (
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path
                        d="M3.2 8.4L6.4 11.4L12.8 4.6"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  ) : (
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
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

                <a
                  href={deepWikiRepoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open repository on DeepWiki"
                  title="Open on DeepWiki"
                  style={{
                    borderColor: 'var(--ca-border)',
                    backgroundColor: 'var(--ca-surface-solid)',
                    color: 'var(--ca-text)',
                  }}
                  className="p-1.5 rounded border hover:opacity-80 flex items-center justify-center"
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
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
                    aria-label={isMaximized ? 'Restore overview window' : 'Maximize overview window'}
                    title={isMaximized ? 'Restore window size' : 'Maximize window'}
                    onClick={onToggleMaximize}
                    style={{
                      borderColor: 'var(--ca-border)',
                      backgroundColor: 'var(--ca-surface-solid)',
                      color: 'var(--ca-text)',
                    }}
                    className="p-1.5 rounded border hover:opacity-80 cursor-pointer flex items-center justify-center"
                  >
                    {isMaximized ? (
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path
                          d="M6 2.5V6H2.5M10 13.5V10H13.5M13.5 6H10V2.5M2.5 10H6V13.5"
                          stroke="currentColor"
                          strokeWidth="1.35"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    ) : (
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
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
            </div>

            {((structureRes?.status === 'ready' && structureRes.stale) ||
              (pageRes?.status === 'ready' && pageRes.stale)) && (
              <div
                className="mt-2 px-2.5 py-1.5 rounded border text-[11px] flex items-center justify-between gap-2"
                style={{
                  borderColor: 'var(--ca-border)',
                  backgroundColor: 'var(--ca-surface-subtle)',
                  color: 'var(--ca-danger)',
                }}
              >
                <span>Showing cached wiki copy (refresh failed).</span>
                <button
                  type="button"
                  onClick={() => void loadRepoOverview(true)}
                  style={{ color: 'var(--ca-accent)' }}
                  className="font-medium hover:underline cursor-pointer shrink-0"
                >
                  Retry
                </button>
              </div>
            )}
          </header>

          {/* Content Area States */}
          {(pageLoading || (pageRes?.status === 'ready' && !renderedPage && !renderError)) && (
            <PageContentSkeleton />
          )}

          {!pageLoading && pageRes?.status === 'ready' && renderError && (
            <div
              className="rounded-lg border p-4 space-y-2 text-xs"
              style={{
                borderColor: 'var(--ca-border)',
                backgroundColor: 'var(--ca-surface-subtle)',
              }}
            >
              <p className="font-semibold" style={{ color: 'var(--ca-danger)' }}>
                Failed to render wiki page
              </p>
              <p style={{ color: 'var(--ca-muted)' }}>{renderError}</p>
            </div>
          )}

          {!pageLoading && pageRes?.status === 'not_available' && (
            <div className="py-6 text-center space-y-2.5">
              <p className="text-sm font-medium" style={{ color: 'var(--ca-text)' }}>
                DeepWiki page contents are not indexed yet
              </p>
              <div className="flex items-center justify-center gap-2">
                <a
                  href={pageRes.actionUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    backgroundColor: 'var(--ca-accent-fill)',
                    color: 'var(--ca-accent-fg)',
                  }}
                  className="px-3 py-1.5 text-xs font-medium rounded-md hover:opacity-90"
                >
                  Index on deepwiki.com
                </a>
                <button
                  type="button"
                  onClick={() => void loadRepoOverview(true)}
                  style={{
                    borderColor: 'var(--ca-border)',
                    backgroundColor: 'var(--ca-surface-solid)',
                    color: 'var(--ca-text)',
                  }}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer"
                >
                  Check again
                </button>
              </div>
            </div>
          )}

          {!pageLoading && pageRes?.status === 'error' && (
            <div
              className="rounded-lg border p-4 space-y-2 text-xs"
              style={{
                borderColor: 'var(--ca-border)',
                backgroundColor: 'var(--ca-surface-subtle)',
              }}
            >
              <p className="font-semibold" style={{ color: 'var(--ca-danger)' }}>
                Failed to load wiki page content
              </p>
              <p style={{ color: 'var(--ca-muted)' }}>{formatWikiError(pageRes.error)}</p>
              <button
                type="button"
                onClick={() => void fetchPage(activePageIndex, false)}
                style={{
                  backgroundColor: 'var(--ca-accent-fill)',
                  color: 'var(--ca-accent-fg)',
                }}
                className="px-3 py-1 rounded font-medium cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {!pageLoading && pageRes?.status === 'ready' && renderedPage && (
            <>
              <div
                ref={proseRef}
                onClick={handleProseClick}
                className="ca-wiki-prose"
              />

              {mermaidSlots.map((slot) =>
                createPortal(
                  <WikiMermaidBlock
                    key={`${activePageIndex}-${slot.idx}`}
                    source={renderedPage.mermaidBlocks[slot.idx]}
                    repo={repo}
                    theme={theme}
                    scrollRootRef={scrollRootRef}
                    onViewLarger={(svgMarkup) => {
                      const active = (scrollRootRef.current?.getRootNode() as ShadowRoot | undefined)?.activeElement;
                      lightboxReturnElRef.current = active instanceof HTMLElement ? active : null;
                      setLightboxSvg(svgMarkup);
                    }}
                  />,
                  slot.el
                )
              )}
            </>
          )}

          {/* Bottom Previous / Next Navigation */}
          {totalPages > 1 && (
            <nav
              aria-label="Wiki page navigation"
              className="mt-6 pt-3 border-t flex items-center justify-between gap-2 text-xs"
              style={{ borderColor: 'var(--ca-border)' }}
            >
              {prevIndex !== null ? (
                <button
                  type="button"
                  onClick={() => selectPage(prevIndex)}
                  style={{
                    borderColor: 'var(--ca-border)',
                    backgroundColor: 'var(--ca-surface-solid)',
                    color: 'var(--ca-text)',
                  }}
                  className="px-2.5 py-1.5 rounded-md border hover:opacity-85 truncate max-w-[48%] cursor-pointer text-left"
                  title={topics[prevIndex]?.title}
                >
                  ← {topics[prevIndex]?.title ?? 'Previous'}
                </button>
              ) : (
                <span />
              )}

              {nextIndex !== null ? (
                <button
                  type="button"
                  onClick={() => selectPage(nextIndex)}
                  style={{
                    borderColor: 'var(--ca-border)',
                    backgroundColor: 'var(--ca-surface-solid)',
                    color: 'var(--ca-text)',
                  }}
                  className="px-2.5 py-1.5 rounded-md border hover:opacity-85 truncate max-w-[48%] cursor-pointer text-right ml-auto"
                  title={topics[nextIndex]?.title}
                >
                  {topics[nextIndex]?.title ?? 'Next'} →
                </button>
              ) : (
                <span />
              )}
            </nav>
          )}
        </div>
      </div>

      {/* Bottom-right Ask floating circle / full Ask panel */}
      {!askOpen ? (
        <button
          ref={askTriggerRef}
          type="button"
          onClick={() => onAskOpenChange(true)}
          aria-label={`Ask about ${repo.owner}/${repo.repo}`}
          aria-expanded={false}
          title={`Ask about ${repo.owner}/${repo.repo}`}
          style={{
            backgroundColor: 'var(--ca-accent-fill)',
            color: 'var(--ca-accent-fg)',
            borderColor: 'var(--ca-border)',
          }}
          className="absolute bottom-4 right-6 z-20 w-10 h-10 rounded-full border shadow-lg flex items-center justify-center hover:opacity-95 active:scale-95 transition-transform cursor-pointer"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M3 4.5A2 2 0 0 1 5 2.5h6a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7l-3 2.2v-2.2A2 2 0 0 1 3 9.5v-5Z"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path
              d="M8 5.2a1.2 1.2 0 0 1 1 1.9c-.4.3-.6.5-.6.9M8 9.6h.01"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
        </button>
      ) : (
        <AskView
          repo={repo}
          theme={theme}
          structureRes={structureRes}
          structureLoading={structureLoading}
          knownFilesVersion={knownFilesVersion}
          onRefreshStructure={(forceRefresh) => void loadRepoOverview(forceRefresh)}
          session={askSession}
          onDraftChange={onAskDraftChange}
          onAddEntry={onAskAddEntry}
          onClearHistory={onAskClearHistory}
          onClosePanel={() => onAskOpenChange(false)}
          escapeDismissRef={askEscapeRef}
        />
      )}

      {/* Expanded Pan/Zoom Mermaid Overlay */}
      {lightboxSvg !== null && (
        <MermaidLightbox svgMarkup={lightboxSvg} onClose={() => setLightboxSvg(null)} />
      )}
    </div>
  );
}

