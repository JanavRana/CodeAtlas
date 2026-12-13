import mermaid from 'mermaid';
import { getMermaidRenderConfig, type DiagramThemeMode } from './mermaidTransform';

interface RenderRequest {
  type: 'RENDER_MERMAID';
  requestId: number;
  source: string;
  theme: DiagramThemeMode;
}

function serializeToWellFormedSvg(rawSvg: string): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = rawSvg;
  const svgEl = tpl.content.querySelector('svg');
  if (!svgEl) {
    throw new Error('Mermaid did not produce an SVG element.');
  }
  return new XMLSerializer().serializeToString(svgEl);
}

window.addEventListener('message', async (event: MessageEvent<RenderRequest>) => {
  const data = event.data;
  if (!data || data.type !== 'RENDER_MERMAID') return;
  if (event.origin !== 'https://github.com') return;

  try {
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
});
