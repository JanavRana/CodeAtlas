import { useEffect, useRef, useState, type RefObject } from 'react';
import type { RepoRef } from '../../shared/repoParser';
import { renderMermaidViaFrame } from '../diagram/mermaidBridge';
import { extractAndStripMermaidClicks } from '../diagram/mermaidClicks';
import type { ThemeMode } from '../theme';

const MAX_CONCURRENT_MERMAID_RENDERS = 2;

class MermaidRenderLimiter {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const execute = () => {
        this.active += 1;
        task()
          .then(resolve, reject)
          .finally(() => {
            this.active -= 1;
            const next = this.queue.shift();
            if (next) next();
          });
      };

      if (this.active < MAX_CONCURRENT_MERMAID_RENDERS) {
        execute();
      } else {
        this.queue.push(execute);
      }
    });
  }
}

const renderLimiter = new MermaidRenderLimiter();

interface WikiMermaidBlockProps {
  source: string;
  repo: RepoRef;
  theme: ThemeMode;
  scrollRootRef: RefObject<HTMLDivElement>;
  onViewLarger: (svgMarkup: string, source: string) => void;
}

type RenderStatus =
  | { state: 'waiting' }
  | { state: 'loading' }
  | { state: 'ready'; svgMarkup: string }
  | { state: 'error' };

export function WikiMermaidBlock({
  source,
  repo,
  theme,
  scrollRootRef,
  onViewLarger,
}: WikiMermaidBlockProps) {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const svgHostRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState<boolean>(
    () => typeof IntersectionObserver === 'undefined'
  );
  const [status, setStatus] = useState<RenderStatus>({ state: 'waiting' });

  // Reset visibility trigger cleanly when page content changes; observe scrolling lazily
  useEffect(() => {
    if (visible) return;
    const el = slotRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      {
        root: scrollRootRef.current ?? null,
        rootMargin: '220px 0px',
      }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [visible, scrollRootRef]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setStatus({ state: 'loading' });

    const { cleanSource } = extractAndStripMermaidClicks(source, repo);
    const mermaidTheme = theme === 'dark' ? 'dark' : 'default';

    void renderLimiter
      .run(() => renderMermaidViaFrame(cleanSource, mermaidTheme))
      .then((svgMarkup) => {
        if (cancelled) return;
        setStatus({ state: 'ready', svgMarkup });
      })
      .catch(() => {
        if (cancelled) return;
        setStatus({ state: 'error' });
      });

    return () => {
      cancelled = true;
    };
  }, [visible, source, theme, repo.owner, repo.repo]);

  useEffect(() => {
    const host = svgHostRef.current;
    if (!host) return;
    if (status.state !== 'ready') {
      host.replaceChildren();
      return;
    }

    const parsed = new DOMParser().parseFromString(status.svgMarkup, 'image/svg+xml');
    const parserErr = parsed.querySelector('parsererror');
    const rootEl = parsed.documentElement;
    if (parserErr || rootEl.tagName.toLowerCase() !== 'svg') {
      setStatus({ state: 'error' });
      return;
    }

    const imported = document.importNode(rootEl, true) as unknown as SVGSVGElement;
    imported.style.maxWidth = '100%';
    imported.style.height = 'auto';
    imported.style.display = 'block';
    imported.style.margin = '0 auto';
    host.replaceChildren(imported);
  }, [status]);

  if (status.state === 'error') {
    return (
      <div
        ref={slotRef}
        className="rounded-lg border overflow-hidden my-3"
        style={{
          borderColor: 'var(--ca-border)',
          backgroundColor: 'var(--ca-surface-subtle)',
        }}
      >
        <div
          className="px-3 py-1.5 text-[11px] border-b flex items-center justify-between"
          style={{ borderColor: 'var(--ca-border)', color: 'var(--ca-muted)' }}
        >
          <span>Could not render Mermaid diagram — showing source</span>
          <span className="font-mono">mermaid</span>
        </div>
        <pre className="ca-md-pre">
          <code>{source}</code>
        </pre>
      </div>
    );
  }

  return (
    <div
      ref={slotRef}
      className="rounded-lg border overflow-hidden my-3"
      style={{
        borderColor: 'var(--ca-border)',
        backgroundColor: 'var(--ca-surface-subtle)',
      }}
    >
      <div
        className="px-3 py-1.5 border-b flex items-center justify-between text-[11px]"
        style={{ borderColor: 'var(--ca-border)', color: 'var(--ca-muted)' }}
      >
        <span className="font-medium">Mermaid diagram</span>
        {status.state === 'ready' && (
          <button
            type="button"
            onClick={() => onViewLarger(status.svgMarkup, source)}
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="px-2 py-0.5 rounded border text-[11px] font-medium hover:opacity-80 cursor-pointer"
          >
            View larger
          </button>
        )}
      </div>

      <div className="p-3 overflow-x-auto">
        {status.state !== 'ready' && (
          <div className="flex items-center justify-center gap-2 py-6 text-xs" style={{ color: 'var(--ca-muted)' }}>
            {status.state === 'loading' ? (
              <>
                <span
                  className="w-4 h-4 rounded-full border-2 animate-spin"
                  style={{ borderColor: 'var(--ca-border)', borderTopColor: 'var(--ca-accent)' }}
                />
                <span>Rendering diagram…</span>
              </>
            ) : (
              <span>Diagram queued (scroll into view to render)</span>
            )}
          </div>
        )}
        <div ref={svgHostRef} className={status.state === 'ready' ? 'block' : 'hidden'} />
      </div>
    </div>
  );
}

