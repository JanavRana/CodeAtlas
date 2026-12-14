import type { WikiTopic } from '../../shared/types';
import type { RenderedMarkdownResult } from '../overview/markdownRenderer';

let framePromise: Promise<{
  iframe: HTMLIFrameElement;
  extOrigin: string;
}> | null = null;

let nextRequestId = 1;

function ensureRenderFrame(): Promise<{ iframe: HTMLIFrameElement; extOrigin: string }> {
  if (framePromise) return framePromise;

  framePromise = new Promise((resolve, reject) => {
    const extOrigin = new URL(chrome.runtime.getURL('')).origin;
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '-9999px';
    iframe.style.width = '1024px';
    iframe.style.height = '768px';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.border = '0';

    const timer = window.setTimeout(() => {
      framePromise = null;
      iframe.remove();
      reject(new Error('Diagram renderer timed out while loading.'));
    }, 15_000);

    iframe.addEventListener(
      'load',
      () => {
        window.clearTimeout(timer);
        resolve({ iframe, extOrigin });
      },
      { once: true }
    );

    iframe.addEventListener(
      'error',
      () => {
        window.clearTimeout(timer);
        framePromise = null;
        iframe.remove();
        reject(new Error('Failed to load diagram renderer frame.'));
      },
      { once: true }
    );

    iframe.src = chrome.runtime.getURL('diagram-frame.html');
    (document.body ?? document.documentElement).appendChild(iframe);
  });

  return framePromise;
}

async function postToRenderFrame<T>(
  requestPayload: Record<string, unknown>,
  responseType: string,
  timeoutMs: number,
  timeoutMessage: string,
  fallbackError: string,
  extractResult: (msg: Record<string, unknown>) => T | undefined
): Promise<T> {
  const { iframe, extOrigin } = await ensureRenderFrame();
  const requestId = nextRequestId++;

  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error(timeoutMessage));
    }, timeoutMs);

    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== extOrigin || ev.source !== iframe.contentWindow) return;
      const msg = ev.data as Record<string, unknown> | undefined;
      if (!msg || msg.type !== responseType || msg.requestId !== requestId) return;

      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);

      const extracted = msg.ok ? extractResult(msg) : undefined;
      if (extracted !== undefined) {
        resolve(extracted);
      } else {
        reject(new Error(typeof msg.error === 'string' ? msg.error : fallbackError));
      }
    };

    window.addEventListener('message', onMessage);
    iframe.contentWindow?.postMessage(
      {
        ...requestPayload,
        requestId,
      },
      extOrigin
    );
  });
}

export async function renderMermaidViaFrame(
  source: string,
  theme: 'default' | 'dark',
  timeoutMs: number = 15_000
): Promise<string> {
  return postToRenderFrame<string>(
    { type: 'RENDER_MERMAID', source, theme },
    'RENDER_RESULT',
    timeoutMs,
    'Diagram rendering timed out.',
    'Mermaid failed to render this diagram.',
    (msg) => (typeof msg.svg === 'string' ? msg.svg : undefined)
  );
}

export async function renderMarkdownViaFrame(
  markdown: string,
  topics: readonly WikiTopic[],
  pageTitle?: string,
  timeoutMs: number = 15_000
): Promise<RenderedMarkdownResult> {
  return postToRenderFrame<RenderedMarkdownResult>(
    { type: 'RENDER_MARKDOWN', markdown, topics, ...(pageTitle ? { pageTitle } : {}) },
    'RENDER_MARKDOWN_RESULT',
    timeoutMs,
    'Markdown rendering timed out.',
    'Failed to render wiki Markdown.',
    (msg) =>
      msg.result && typeof msg.result === 'object'
        ? (msg.result as RenderedMarkdownResult)
        : undefined
  );
}

