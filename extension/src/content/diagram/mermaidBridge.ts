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

export async function renderMermaidViaFrame(
  source: string,
  theme: 'default' | 'dark',
  timeoutMs: number = 15_000
): Promise<string> {
  const { iframe, extOrigin } = await ensureRenderFrame();
  const requestId = nextRequestId++;

  return new Promise<string>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error('Diagram rendering timed out.'));
    }, timeoutMs);

    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== extOrigin || ev.source !== iframe.contentWindow) return;
      const msg = ev.data as {
        type?: string;
        requestId?: number;
        ok?: boolean;
        svg?: string;
        error?: string;
      };
      if (!msg || msg.type !== 'RENDER_RESULT' || msg.requestId !== requestId) return;

      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);

      if (msg.ok && typeof msg.svg === 'string') {
        resolve(msg.svg);
      } else {
        reject(new Error(msg.error || 'Mermaid failed to render this diagram.'));
      }
    };

    window.addEventListener('message', onMessage);
    iframe.contentWindow?.postMessage(
      {
        type: 'RENDER_MERMAID',
        requestId,
        source,
        theme,
      },
      extOrigin
    );
  });
}

