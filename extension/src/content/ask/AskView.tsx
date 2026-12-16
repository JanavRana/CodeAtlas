import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  MutableRefObject,
  RefObject,
} from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RepoRef } from '../../shared/repoParser';
import type { ProviderError, ProviderResult, WikiTopic } from '../../shared/types';
import { workerClient } from '../../shared/workerClient';
import { renderMarkdownViaFrame } from '../diagram/mermaidBridge';
import type { RenderedMarkdownResult } from '../overview/markdownRenderer';
import { MermaidLightbox } from '../overview/MermaidLightbox';
import { WikiMermaidBlock } from '../overview/WikiMermaidBlock';
import type { ThemeMode } from '../theme';
import {
  MAX_FILES_MENTIONED_COLLAPSED,
  MAX_QUESTION_LENGTH,
  PRIVACY_README_URL,
  QUESTION_COUNTER_THRESHOLD,
  STARTER_QUESTIONS,
  buildKnownFileSet,
  canSubmitAskQuestion,
  extractMentionedKnownFiles,
  formatAskError,
  isAllowedDeepWikiSearchUrl,
  linkifyKnownBacktickPaths,
  mergeMentionedFiles,
  type AskHistoryEntry,
  type AskMentionedFile,
  type AskRepoSession,
} from './askModel';

interface AskViewProps {
  repo: RepoRef;
  theme: ThemeMode;
  structureRes: ProviderResult<WikiTopic[]> | null;
  structureLoading: boolean;
  knownFilesVersion?: number;
  onRefreshStructure: (forceRefresh: boolean) => void;
  session: AskRepoSession;
  onDraftChange: (draft: string) => void;
  onAddEntry: (entry: AskHistoryEntry) => void;
  onClearHistory: () => void;
  onClosePanel: () => void;
  escapeDismissRef?: MutableRefObject<(() => boolean) | null>;
}

interface AskAnswerCardProps {
  entry: AskHistoryEntry;
  repo: RepoRef;
  theme: ThemeMode;
  knownPaths: ReadonlySet<string>;
  scrollRootRef: RefObject<HTMLDivElement>;
  onViewLarger: (svgMarkup: string) => void;
}

function AskAnswerCard({
  entry,
  repo,
  theme,
  knownPaths,
  scrollRootRef,
  onViewLarger,
}: AskAnswerCardProps) {
  const [rendered, setRendered] = useState<RenderedMarkdownResult | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [copiedAnswer, setCopiedAnswer] = useState<boolean>(false);
  const [filesExpanded, setFilesExpanded] = useState<boolean>(false);
  const [mermaidSlots, setMermaidSlots] = useState<Array<{ idx: number; el: HTMLElement }>>([]);
  const proseRef = useRef<HTMLDivElement | null>(null);
  const timersRef = useRef<Set<number>>(new Set());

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

  const safeSearchUrl = isAllowedDeepWikiSearchUrl(entry.searchUrl);

  // Merge paths captured at answer time with any newly arrived knownPaths
  const mentionedFiles: AskMentionedFile[] = mergeMentionedFiles(
    entry.mentionedFiles,
    extractMentionedKnownFiles(entry.answerMarkdown, repo, knownPaths)
  );

  useEffect(() => {
    let cancelled = false;
    setRenderError(null);

    const preparedMarkdown = linkifyKnownBacktickPaths(
      entry.answerMarkdown,
      repo,
      knownPaths
    );

    void renderMarkdownViaFrame(preparedMarkdown, [])
      .then((res) => {
        if (cancelled) return;
        setRendered(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setRenderError(err instanceof Error ? err.message : 'Failed to render answer.');
      });

    return () => {
      cancelled = true;
    };
  }, [entry.answerMarkdown, repo.owner, repo.repo, knownPaths]);

  useEffect(() => {
    const container = proseRef.current;
    if (!container || !rendered) {
      setMermaidSlots([]);
      if (container) container.innerHTML = '';
      return;
    }

    container.innerHTML = rendered.html;
    const found: Array<{ idx: number; el: HTMLElement }> = [];
    container.querySelectorAll<HTMLElement>('[data-ca-mermaid-idx]').forEach((el) => {
      const idx = Number.parseInt(el.getAttribute('data-ca-mermaid-idx') ?? '', 10);
      if (Number.isInteger(idx) && idx >= 0 && idx < rendered.mermaidBlocks.length) {
        found.push({ idx, el });
      }
    });
    setMermaidSlots(found);

    return () => {
      setMermaidSlots([]);
      container.innerHTML = '';
    };
  }, [rendered]);

  const handleProseClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const copyBtn = (e.target as Element | null)?.closest<HTMLButtonElement>(
      'button[data-ca-copy-idx]'
    );
    if (!copyBtn || !rendered) return;
    const idx = Number.parseInt(copyBtn.getAttribute('data-ca-copy-idx') ?? '', 10);
    const codeText = rendered.codeBlocks[idx];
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
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(entry.answerMarkdown);
      setCopiedAnswer(true);
      scheduleTimer(() => setCopiedAnswer(false), 1800);
    } catch {
      // Clipboard write may fail if unfocused
    }
  };

  const visibleFiles = filesExpanded
    ? mentionedFiles
    : mentionedFiles.slice(0, MAX_FILES_MENTIONED_COLLAPSED);
  const hiddenCount = mentionedFiles.length - visibleFiles.length;

  return (
    <article
      className="rounded-xl border overflow-hidden"
      style={{
        borderColor: 'var(--ca-border)',
        backgroundColor: 'var(--ca-surface-solid)',
      }}
    >
      {/* Question Header */}
      <div
        className="px-3 py-2 border-b flex items-start justify-between gap-2"
        style={{
          borderColor: 'var(--ca-border)',
          backgroundColor: 'var(--ca-surface-subtle)',
        }}
      >
        <p className="text-xs font-semibold leading-snug whitespace-pre-wrap break-words" style={{ color: 'var(--ca-text)' }}>
          {entry.question}
        </p>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyMarkdown()}
            aria-label={copiedAnswer ? 'Copied answer Markdown' : 'Copy answer as Markdown'}
            title={copiedAnswer ? 'Copied Markdown!' : 'Copy answer as Markdown'}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: copiedAnswer ? 'var(--ca-accent)' : 'var(--ca-text)',
            }}
            className="p-1 rounded border hover:opacity-80 cursor-pointer flex items-center justify-center"
          >
            {copiedAnswer ? (
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M3.2 8.4L6.4 11.4L12.8 4.6"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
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

          {safeSearchUrl && (
            <a
              href={safeSearchUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open answer on DeepWiki"
              title="Open answer on DeepWiki"
              style={{
                borderColor: 'var(--ca-border)',
                backgroundColor: 'var(--ca-surface-solid)',
                color: 'var(--ca-text)',
              }}
              className="p-1 rounded border hover:opacity-80 flex items-center justify-center"
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M6.5 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9.5M9.5 2.5H13.5V6.5M13.3 2.7L7.5 8.5"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </a>
          )}
        </div>
      </div>

      {/* Answer Body */}
      <div className="p-3">
        {renderError && (
          <p className="text-xs" style={{ color: 'var(--ca-danger)' }}>
            {renderError}
          </p>
        )}
        {!rendered && !renderError && (
          <div className="space-y-2 animate-pulse py-1">
            <div className="h-3 w-4/5 rounded" style={{ backgroundColor: 'var(--ca-hover)' }} />
            <div className="h-3 w-full rounded" style={{ backgroundColor: 'var(--ca-hover)' }} />
            <div className="h-3 w-2/3 rounded" style={{ backgroundColor: 'var(--ca-hover)' }} />
          </div>
        )}
        {rendered && (
          <>
            <div ref={proseRef} onClick={handleProseClick} className="ca-wiki-prose" />
            {mermaidSlots.map((slot) =>
              createPortal(
                <WikiMermaidBlock
                  key={`${entry.id}-${slot.idx}`}
                  source={rendered.mermaidBlocks[slot.idx]}
                  repo={repo}
                  theme={theme}
                  scrollRootRef={scrollRootRef}
                  onViewLarger={onViewLarger}
                />,
                slot.el
              )
            )}
          </>
        )}

        {/* Deduplicated Files Mentioned */}
        {mentionedFiles.length > 0 && (
          <div
            className="mt-3 pt-2 border-t flex flex-wrap items-center gap-1.5 text-[11px]"
            style={{ borderColor: 'var(--ca-border)' }}
          >
            <span className="font-medium mr-0.5" style={{ color: 'var(--ca-muted)' }}>
              Files mentioned:
            </span>
            {visibleFiles.map((file) => (
              <a
                key={file.path}
                href={file.url}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  borderColor: 'var(--ca-border)',
                  backgroundColor: 'var(--ca-surface-subtle)',
                  color: 'var(--ca-accent)',
                }}
                className="px-1.5 py-0.5 rounded border font-mono text-[10.5px] hover:underline truncate max-w-full"
                title={file.path}
              >
                {file.path}
              </a>
            ))}
            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => setFilesExpanded(true)}
                style={{
                  borderColor: 'var(--ca-border)',
                  color: 'var(--ca-muted)',
                }}
                className="px-1.5 py-0.5 rounded border text-[10.5px] hover:opacity-80 cursor-pointer"
              >
                +{hiddenCount} more
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

export function AskView({
  repo,
  theme,
  structureRes,
  structureLoading,
  knownFilesVersion = 0,
  onRefreshStructure,
  session,
  onDraftChange,
  onAddEntry,
  onClearHistory,
  onClosePanel,
  escapeDismissRef,
}: AskViewProps) {
  const [knownPaths, setKnownPaths] = useState<Set<string>>(() => new Set());
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [failedAttempt, setFailedAttempt] = useState<{
    question: string;
    error: ProviderError;
    actionUrl?: string;
  } | null>(null);
  const [validationHint, setValidationHint] = useState<string | null>(null);
  const [lightboxSvg, setLightboxSvg] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');

  const scrollRootRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const lightboxReturnElRef = useRef<HTMLElement | null>(null);
  const hadLightboxRef = useRef<boolean>(false);
  const shouldAutoScrollRef = useRef<boolean>(true);
  const inFlightSeqRef = useRef<number>(0);
  const lastSubmittedAtRef = useRef<number>(0);
  const draftRef = useRef<string>(session.draft);
  draftRef.current = session.draft;

  const isIndexed = structureRes?.status === 'ready';
  const isNotAvailable = structureRes?.status === 'not_available';

  // Fetch cached known repo files from IndexedDB (never triggers a remote wiki fetch)
  const refreshKnownFiles = useCallback(async () => {
    const paths = await workerClient.getKnownWikiFiles(repo);
    const next = buildKnownFileSet(paths);
    setKnownPaths(next);
    return next;
  }, [repo.owner, repo.repo]);

  useEffect(() => {
    setPendingQuestion(null);
    setFailedAttempt(null);
    setValidationHint(null);
    setLightboxSvg(null);
    inFlightSeqRef.current += 1;
    void refreshKnownFiles();
    return () => {
      inFlightSeqRef.current += 1;
    };
  }, [repo.owner, repo.repo, refreshKnownFiles]);

  // Re-linkify existing answers whenever background wiki fetch finishes populating known files
  useEffect(() => {
    if (knownFilesVersion > 0) {
      void refreshKnownFiles();
    }
  }, [knownFilesVersion, refreshKnownFiles]);

  // Auto-grow textarea height smoothly (1 to ~5 lines)
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    const nextH = Math.min(112, Math.max(36, ta.scrollHeight));
    ta.style.height = `${nextH}px`;
  }, [session.draft]);

  // Focus textarea when opening Ask on an indexed repo, otherwise focus the panel header button
  useEffect(() => {
    if (isIndexed) {
      textareaRef.current?.focus();
    } else {
      closeBtnRef.current?.focus();
    }
  }, [isIndexed]);

  // Return focus to "View larger" trigger when Mermaid lightbox closes
  useEffect(() => {
    const isOpenNow = lightboxSvg !== null;
    if (hadLightboxRef.current && !isOpenNow) {
      lightboxReturnElRef.current?.focus();
      lightboxReturnElRef.current = null;
    }
    hadLightboxRef.current = isOpenNow;
  }, [lightboxSvg]);

  // Escape order: close Mermaid lightbox first, otherwise collapse Ask back to Overview
  if (escapeDismissRef) {
    escapeDismissRef.current = () => {
      if (lightboxSvg !== null) {
        setLightboxSvg(null);
        return true;
      }
      onClosePanel();
      return true;
    };
  }

  // Elapsed timer while in-flight
  useEffect(() => {
    if (!pendingQuestion) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [pendingQuestion]);

  // Smart autoscroll: follow newest messages unless user scrolled up
  const handleScroll = () => {
    const el = scrollRootRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distFromBottom < 48;
  };

  useEffect(() => {
    const el = scrollRootRef.current;
    if (!el || !shouldAutoScrollRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [session.entries.length, pendingQuestion, failedAttempt]);

  const submitQuestion = async (rawText: string, fromInput: boolean) => {
    const check = canSubmitAskQuestion({
      raw: rawText,
      indexed: isIndexed,
      inFlight: pendingQuestion !== null,
      lastSubmittedAt: lastSubmittedAtRef.current,
      now: Date.now(),
    });

    if (!check.ok) {
      if (check.reason !== 'in_flight') {
        setValidationHint(check.message ?? 'Cannot submit question right now.');
      }
      return;
    }

    const question = check.question;
    const seq = ++inFlightSeqRef.current;
    lastSubmittedAtRef.current = Date.now();
    shouldAutoScrollRef.current = true;
    setFailedAttempt(null);
    setValidationHint(null);
    setPendingQuestion(question);
    setElapsedSec(0);
    setLiveAnnouncement(`Sending question for ${repo.owner}/${repo.repo}`);

    if (fromInput) {
      onDraftChange('');
    }

    const [res, latestKnown] = await Promise.all([
      workerClient.askQuestion(repo, question),
      refreshKnownFiles(),
    ]);

    // Note: chrome.runtime.sendMessage cannot abort an in-flight worker fetch;
    // Cancel invalidates inFlightSeqRef and ignores any late response here.
    if (seq !== inFlightSeqRef.current) return;

    setPendingQuestion(null);

    if (res.status === 'ready') {
      const mentionedFiles = extractMentionedKnownFiles(res.data.text, repo, latestKnown);
      onAddEntry({
        id: `${Date.now()}-${seq}`,
        question,
        answerMarkdown: res.data.text,
        searchUrl: res.data.searchUrl,
        mentionedFiles,
        createdAt: Date.now(),
      });
      setLiveAnnouncement('Answer received.');
      return;
    }

    if (res.status === 'not_available') {
      setFailedAttempt({
        question,
        error: {
          code: 'Unavailable',
          message:
            res.reason ||
            `DeepWiki has not indexed ${repo.owner}/${repo.repo} for Q&A yet.`,
        },
        actionUrl: res.actionUrl,
      });
      if (fromInput && !draftRef.current.trim()) {
        onDraftChange(question);
      }
      onRefreshStructure(true);
      setLiveAnnouncement('Repository is not indexed for Q&A on DeepWiki.');
      return;
    }

    setFailedAttempt({ question, error: res.error });
    if (fromInput && !draftRef.current.trim()) {
      onDraftChange(question);
    }
    setLiveAnnouncement(formatAskError(res.error));
  };

  const handleCancelInFlight = () => {
    if (!pendingQuestion) return;
    const canceledQuestion = pendingQuestion;
    // Note: chrome.runtime.sendMessage cannot abort the service worker's fetch;
    // incrementing the sequence drops any late reply when it returns.
    inFlightSeqRef.current += 1;
    setPendingQuestion(null);
    setLiveAnnouncement('Question canceled.');
    if (!draftRef.current.trim()) {
      onDraftChange(canceledQuestion);
    }
    textareaRef.current?.focus();
  };

  const handleTextareaKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitQuestion(session.draft, true);
    }
  };

  const showCounter =
    session.draft.length >= QUESTION_COUNTER_THRESHOLD ||
    session.draft.trim().length > MAX_QUESTION_LENGTH;
  const trimmedLen = session.draft.trim().length;
  const isOverLimit = trimmedLen > MAX_QUESTION_LENGTH;

  return (
    <div
      role="dialog"
      aria-label={`Ask about ${repo.owner}/${repo.repo}`}
      className="absolute inset-0 z-20 flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--ca-surface-solid)', color: 'var(--ca-text)' }}
    >
      {/* Top Ask Header Bar */}
      <header
        className="flex items-center justify-between gap-2 px-3 py-2 border-b shrink-0"
        style={{
          borderColor: 'var(--ca-border)',
          backgroundColor: 'var(--ca-surface-subtle)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClosePanel}
            aria-label="Back to Overview"
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border hover:opacity-85 cursor-pointer shrink-0"
          >
            ← Overview
          </button>
          <span className="text-xs font-semibold truncate">Ask {repo.owner}/{repo.repo}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={session.entries.length === 0}
            onClick={() => {
              onClearHistory();
              setFailedAttempt(null);
            }}
            aria-label="Clear Q&A history"
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-2 py-1 text-[11px] rounded border hover:opacity-85 disabled:opacity-40 cursor-pointer"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={onClosePanel}
            aria-label="Close Ask panel"
            title="Close Ask (Esc)"
            style={{ color: 'var(--ca-muted)' }}
            className="px-1.5 py-1 text-xs rounded hover:opacity-80 cursor-pointer"
          >
            ✕
          </button>
        </div>
      </header>

      {/* Single AI Notice */}
      <div
        className="px-3 py-1 border-b text-[11px] shrink-0"
        style={{ borderColor: 'var(--ca-border)', color: 'var(--ca-muted)' }}
      >
        AI-generated by DeepWiki, may be wrong; check the source files.
      </div>

      {/* Aria-live status announcer */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Main Scrollable Conversation / States */}
      <div
        ref={scrollRootRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3"
      >
        {structureLoading && !structureRes && (
          <div className="flex flex-col items-center justify-center h-full gap-2 py-8 text-center">
            <div
              className="w-6 h-6 rounded-full border-2 animate-spin"
              style={{ borderColor: 'var(--ca-border)', borderTopColor: 'var(--ca-accent)' }}
            />
            <p className="text-xs" style={{ color: 'var(--ca-muted)' }}>
              Checking DeepWiki indexing status…
            </p>
          </div>
        )}

        {isNotAvailable && structureRes && (
          <div className="flex flex-col items-center justify-center h-full gap-3 py-8 px-4 text-center">
            <p className="text-sm font-semibold" style={{ color: 'var(--ca-text)' }}>
              DeepWiki hasn&apos;t indexed this repository yet
            </p>
            <p className="text-xs max-w-[340px]" style={{ color: 'var(--ca-muted)' }}>
              Open DeepWiki in a new tab to request indexing, then come back and click Check again.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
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
                onClick={() => onRefreshStructure(true)}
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
        )}

        {structureRes?.status === 'error' && (
          <div className="flex flex-col items-center justify-center h-full gap-2.5 py-8 px-4 text-center">
            <p className="text-sm font-semibold" style={{ color: 'var(--ca-danger)' }}>
              Unable to check repository indexing
            </p>
            <p className="text-xs max-w-[340px]" style={{ color: 'var(--ca-muted)' }}>
              {formatAskError(structureRes.error)}
            </p>
            <button
              type="button"
              disabled={structureLoading}
              onClick={() => onRefreshStructure(false)}
              style={{
                backgroundColor: 'var(--ca-accent-fill)',
                color: 'var(--ca-accent-fg)',
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Indexed Conversation View & Starter Chips */}
        {isIndexed && (
          <>
            {session.entries.length === 0 && !pendingQuestion && !failedAttempt && (
              <div className="py-4 space-y-3">
                <p className="text-xs" style={{ color: 'var(--ca-muted)' }}>
                  Ask a question about <span className="font-mono">{repo.owner}/{repo.repo}</span> or start with one of these:
                </p>
                <div className="flex flex-wrap gap-2">
                  {STARTER_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void submitQuestion(q, false)}
                      style={{
                        borderColor: 'var(--ca-border)',
                        backgroundColor: 'var(--ca-surface-subtle)',
                        color: 'var(--ca-text)',
                      }}
                      className="px-3 py-1.5 rounded-lg border text-xs text-left hover:opacity-85 cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {session.entries.map((entry) => (
              <AskAnswerCard
                key={entry.id}
                entry={entry}
                repo={repo}
                theme={theme}
                knownPaths={knownPaths}
                scrollRootRef={scrollRootRef}
                onViewLarger={(svg) => {
                  const active = (scrollRootRef.current?.getRootNode() as ShadowRoot | undefined)?.activeElement;
                  lightboxReturnElRef.current = active instanceof HTMLElement ? active : null;
                  setLightboxSvg(svg);
                }}
              />
            ))}

            {pendingQuestion && (
              <div
                className="rounded-xl border p-3 space-y-2"
                style={{
                  borderColor: 'var(--ca-border)',
                  backgroundColor: 'var(--ca-surface-subtle)',
                }}
              >
                <p className="text-xs font-semibold" style={{ color: 'var(--ca-text)' }}>
                  {pendingQuestion}
                </p>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2" style={{ color: 'var(--ca-muted)' }}>
                    <span
                      className="w-4 h-4 rounded-full border-2 animate-spin shrink-0"
                      style={{
                        borderColor: 'var(--ca-border)',
                        borderTopColor: 'var(--ca-accent)',
                      }}
                    />
                    <span>Asking DeepWiki… ({elapsedSec}s)</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelInFlight}
                    style={{
                      borderColor: 'var(--ca-border)',
                      backgroundColor: 'var(--ca-surface-solid)',
                      color: 'var(--ca-text)',
                    }}
                    className="px-2.5 py-1 rounded border text-[11px] hover:opacity-85 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {failedAttempt && (
              <div
                className="rounded-xl border p-3 space-y-2 text-xs"
                style={{
                  borderColor: 'var(--ca-border)',
                  backgroundColor: 'var(--ca-surface-subtle)',
                }}
              >
                <p className="font-semibold" style={{ color: 'var(--ca-danger)' }}>
                  {failedAttempt.actionUrl
                    ? 'DeepWiki could not answer for this repository'
                    : 'Could not answer question'}
                </p>
                <p style={{ color: 'var(--ca-muted)' }}>
                  {failedAttempt.actionUrl
                    ? failedAttempt.error.message
                    : formatAskError(failedAttempt.error)}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {failedAttempt.actionUrl && (
                    <a
                      href={failedAttempt.actionUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        borderColor: 'var(--ca-border)',
                        backgroundColor: 'var(--ca-surface-solid)',
                        color: 'var(--ca-text)',
                      }}
                      className="px-3 py-1 rounded border font-medium hover:opacity-90"
                    >
                      Open on deepwiki.com
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void submitQuestion(failedAttempt.question, false)}
                    style={{
                      backgroundColor: 'var(--ca-accent-fill)',
                      color: 'var(--ca-accent-fg)',
                    }}
                    className="px-3 py-1 rounded font-medium cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Pinned Bottom Input Form & Privacy Notice */}
      <footer
        className="border-t p-2.5 shrink-0 space-y-1.5"
        style={{
          borderColor: 'var(--ca-border)',
          backgroundColor: 'var(--ca-surface-subtle)',
        }}
      >
        {(validationHint || showCounter) && (
          <div className="flex items-center justify-between gap-2 text-[11px] px-0.5">
            <span style={{ color: 'var(--ca-danger)' }}>{validationHint ?? ''}</span>
            {showCounter && (
              <span
                className="font-mono ml-auto"
                style={{ color: isOverLimit ? 'var(--ca-danger)' : 'var(--ca-muted)' }}
              >
                {trimmedLen}/{MAX_QUESTION_LENGTH}
              </span>
            )}
          </div>
        )}

        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuestion(session.draft, true);
          }}
        >
          <textarea
            ref={textareaRef}
            rows={1}
            disabled={!isIndexed}
            value={session.draft}
            onChange={(e) => {
              onDraftChange(e.target.value);
              if (validationHint) setValidationHint(null);
            }}
            onKeyDown={handleTextareaKeyDown}
            placeholder={
              isIndexed
                ? `Ask about ${repo.owner}/${repo.repo}… (Enter to send, Shift+Enter for newline)`
                : 'Repository must be indexed on DeepWiki first…'
            }
            aria-label="Ask a question about this repository"
            style={{
              borderColor: isOverLimit ? 'var(--ca-danger)' : 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg border resize-none focus:outline-none focus:ring-2 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!isIndexed || pendingQuestion !== null || trimmedLen === 0 || isOverLimit}
            style={{
              backgroundColor: 'var(--ca-accent-fill)',
              color: 'var(--ca-accent-fg)',
            }}
            className="px-3 py-1.5 text-xs font-medium rounded-lg disabled:opacity-50 cursor-pointer shrink-0 h-[34px]"
          >
            {pendingQuestion ? 'Asking…' : 'Send'}
          </button>
        </form>

        <p className="text-[10.5px] leading-snug px-0.5" style={{ color: 'var(--ca-muted)' }}>
          Questions are sent to DeepWiki (Cognition), which may retain them. CodeAtlas has no server and never stores your questions externally; Q&amp;A history is cached locally for 24h (Clear deletes it).{' '}
          <a
            href={PRIVACY_README_URL}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'var(--ca-accent)' }}
            className="hover:underline"
          >
            Privacy
          </a>
        </p>
      </footer>

      {lightboxSvg !== null && (
        <MermaidLightbox svgMarkup={lightboxSvg} onClose={() => setLightboxSvg(null)} />
      )}
    </div>
  );
}
