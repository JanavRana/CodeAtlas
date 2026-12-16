import type { WikiTopic } from '../../shared/types';
import {
  isContextInvalidatedError,
  isExtensionContextValid,
  markExtensionContextInvalidated,
} from '../extensionContext';
import type { RenderedMarkdownResult } from '../overview/markdownRenderer';

interface FrameHandle {
  iframe: HTMLIFrameElement;
  extOrigin: string;
}

let framePromise: Promise<FrameHandle> | null = null;
let activeIframe: HTMLIFrameElement | null = null;
let frameBootAbort: (() => void) | null = null;
const pendingCleanup = new Set<() => void>();

let nextRequestId = 1;

function ensureRenderFrame(): Promise<FrameHandle> {
  if (framePromise) return framePromise;

  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return Promise.reject(
      new Error('CodeAtlas was updated or reloaded. Refresh the page to continue.')
    );
  }

  framePromise = new Promise((resolve, reject) => {
    let extOrigin: string;
    let frameUrl: string;
    try {
      extOrigin = new URL(chrome.runtime.getURL('')).origin;
      frameUrl = chrome.runtime.getURL('diagram-frame.html');
    } catch (err) {
      framePromise = null;
      if (isContextInvalidatedError(err)) {
        markExtensionContextInvalidated();
      }
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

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
    activeIframe = iframe;

    let settled = false;
    const cleanupBoot = () => {
      window.clearTimeout(timer);
      iframe.removeEventListener('load', onLoad);
      iframe.removeEventListener('error', onError);
      frameBootAbort = null;
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanupBoot();
      framePromise = null;
      activeIframe = null;
      iframe.remove();
      reject(new Error('Diagram renderer timed out while loading.'));
    }, 15_000);

    const onLoad = () => {
      if (settled) return;
      settled = true;
      cleanupBoot();
      resolve({ iframe, extOrigin });
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanupBoot();
      framePromise = null;
      activeIframe = null;
      iframe.remove();
      reject(new Error('Failed to load diagram renderer frame.'));
    };

    frameBootAbort = () => {
      if (settled) return;
      settled = true;
      cleanupBoot();
      reject(new Error('Diagram renderer destroyed.'));
    };

    iframe.addEventListener('load', onLoad, { once: true });
    iframe.addEventListener('error', onError, { once: true });

    iframe.src = frameUrl;
    (document.body ?? document.documentElement).appendChild(iframe);
  });

  return framePromise;
}

export function destroyRenderFrame(): void {
  frameBootAbort?.();
  frameBootAbort = null;
  for (const abortPending of Array.from(pendingCleanup)) {
    abortPending();
  }
  pendingCleanup.clear();
  if (activeIframe) {
    activeIframe.remove();
    activeIframe = null;
  }
  framePromise = null;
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
    let settled = false;

    const finish = () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
      pendingCleanup.delete(onDestroy);
    };

    const onDestroy = () => {
      if (settled) return;
      settled = true;
      finish();
      reject(new Error('Diagram renderer destroyed.'));
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      finish();
      reject(new Error(timeoutMessage));
    }, timeoutMs);

    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== extOrigin || ev.source !== iframe.contentWindow) return;
      const msg = ev.data as Record<string, unknown> | undefined;
      if (!msg || msg.type !== responseType || msg.requestId !== requestId) return;

      if (settled) return;
      settled = true;
      finish();

      const extracted = msg.ok ? extractResult(msg) : undefined;
      if (extracted !== undefined) {
        resolve(extracted);
      } else {
        reject(new Error(typeof msg.error === 'string' ? msg.error : fallbackError));
      }
    };

    pendingCleanup.add(onDestroy);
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

