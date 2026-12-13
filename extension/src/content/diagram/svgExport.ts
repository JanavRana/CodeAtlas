import { buildMermaidThemeCss, type DiagramThemeMode } from './mermaidTransform';

const TRANSIENT_INTERACTION_CLASSES = [
  'ca-diagram-has-active',
  'ca-is-highlighted',
  'ca-is-dimmed',
  'ca-is-pinned',
];

export function getStandaloneSvgBackground(theme: DiagramThemeMode): string {
  return theme === 'dark' ? '#0d1117' : '#ffffff';
}

function stripTransientClassesFromSvg(svgEl: SVGSVGElement): void {
  for (const cls of TRANSIENT_INTERACTION_CLASSES) {
    svgEl.classList.remove(cls);
  }
  const marked = svgEl.querySelectorAll(
    TRANSIENT_INTERACTION_CLASSES.map((c) => `.${c}`).join(',')
  );
  marked.forEach((el) => {
    for (const cls of TRANSIENT_INTERACTION_CLASSES) {
      el.classList.remove(cls);
    }
  });
}

function parseViewBoxCoords(
  openTag: string
): { x: string; y: string; width: string; height: string } | null {
  const vbMatch = openTag.match(/\bviewBox\s*=\s*["']([^"']+)["']/i);
  if (!vbMatch) return null;
  const parts = vbMatch[1].trim().split(/[\s,]+/);
  if (parts.length !== 4) return null;
  return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
}

/**
 * Pure post-processor turning serialized SVG markup into a self-contained `.svg`
 * document with XML declaration, required SVG namespaces, theme background rect,
 * and inlined typography/theme CSS.
 */
export function finalizeStandaloneSvgMarkup(
  rawSvgMarkup: string,
  theme: DiagramThemeMode
): string {
  const trimmed = rawSvgMarkup.trim();
  const svgTagMatch = trimmed.match(/^<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/i);
  if (!svgTagMatch) {
    throw new Error('Cannot export standalone SVG: root <svg> element not found.');
  }

  let attrs = svgTagMatch[1];
  let inner = svgTagMatch[2];

  // Strip any transient hover/pin interaction classes from serialized markup.
  for (const cls of TRANSIENT_INTERACTION_CLASSES) {
    const clsRe = new RegExp(`\\b${cls}\\b`, 'g');
    attrs = attrs.replace(clsRe, '');
    inner = inner.replace(clsRe, '');
  }

  if (!/\bxmlns\s*=/i.test(attrs)) {
    attrs += ' xmlns="http://www.w3.org/2000/svg"';
  }
  if (!/\bxmlns:xlink\s*=/i.test(attrs)) {
    attrs += ' xmlns:xlink="http://www.w3.org/1999/xlink"';
  }

  const bgColor = getStandaloneSvgBackground(theme);
  if (!/\bstyle\s*=/i.test(attrs)) {
    attrs += ` style="background-color: ${bgColor};"`;
  }

  const vb = parseViewBoxCoords(`<svg ${attrs}>`);
  const bgRect = vb
    ? `<rect data-ca-export-bg="true" x="${vb.x}" y="${vb.y}" width="${vb.width}" height="${vb.height}" fill="${bgColor}" />`
    : `<rect data-ca-export-bg="true" x="0" y="0" width="100%" height="100%" fill="${bgColor}" />`;

  // Ensure an explicit <style> block with active theme typography/shape rules is present.
  const hasExportStyle = inner.includes('data-ca-export-style="true"');
  const styleBlock = hasExportStyle
    ? ''
    : `<style data-ca-export-style="true"><![CDATA[\n${buildMermaidThemeCss(theme)}\n]]></style>`;

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg${attrs}>${styleBlock}${bgRect}${inner}</svg>`;
}

/**
 * Clones a live mounted SVG element without altering it and serializes it into a
 * standalone `.svg` file string with theme colors and styles inlined.
 */
export function serializeStandaloneSvg(
  svg: SVGSVGElement,
  theme: DiagramThemeMode
): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  stripTransientClassesFromSvg(clone);
  const rawMarkup = new XMLSerializer().serializeToString(clone);
  return finalizeStandaloneSvgMarkup(rawMarkup, theme);
}

