import type { WikiTopic } from '../../shared/types';
import { getMermaidRenderConfig, type DiagramThemeMode } from './mermaidTransform';

type FrameRequest =
  | {
      type: 'RENDER_MERMAID';
      requestId: number;
      source: string;
      theme: DiagramThemeMode;
    }
  | {
      type: 'RENDER_MARKDOWN';
      requestId: number;
      markdown: string;
      topics: WikiTopic[];
      pageTitle?: string;
    };

function serializeToWellFormedSvg(rawSvg: string): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = rawSvg;
  const svgEl = tpl.content.querySelector('svg');
  if (!svgEl) {
    throw new Error('Mermaid did not produce an SVG element.');
  }
  return new XMLSerializer().serializeToString(svgEl);
}

window.addEventListener('message', async (event: MessageEvent<FrameRequest>) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (event.origin !== 'https://github.com') return;

  if (data.type === 'RENDER_MERMAID') {
    try {
      const { default: mermaid } = await import('mermaid');
      const mode: DiagramThemeMode = data.theme === 'dark' ? 'dark' : 'default';
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        ...getMermaidRenderConfig(mode),
      });
      const { svg } = await mermaid.render(`ca-frame-${data.requestId}`, data.source);
      const wellFormedSvg = serializeToWellFormedSvg(svg);
      event.source?.postMessage(
        { type: 'RENDER_RESULT', requestId: data.requestId, ok: true, svg: wellFormedSvg },
        { targetOrigin: event.origin }
      );
    } catch (err) {
      event.source?.postMessage(
        {
          type: 'RENDER_RESULT',
          requestId: data.requestId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        },
        { targetOrigin: event.origin }
      );
    }
    return;
  }

  if (data.type === 'RENDER_MARKDOWN') {
    try {
      const { renderSafeWikiMarkdown } = await import('../overview/markdownRenderer');
      const result = renderSafeWikiMarkdown(data.markdown, data.topics ?? [], {
        pageTitle: data.pageTitle,
      });
      event.source?.postMessage(
        {
          type: 'RENDER_MARKDOWN_RESULT',
          requestId: data.requestId,
          ok: true,
          result,
        },
        { targetOrigin: event.origin }
      );
    } catch (err) {
      event.source?.postMessage(
        {
          type: 'RENDER_MARKDOWN_RESULT',
          requestId: data.requestId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        },
        { targetOrigin: event.origin }
      );
    }
  }
});
