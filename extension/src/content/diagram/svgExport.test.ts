import { describe, expect, it } from 'vitest';
import { finalizeStandaloneSvgMarkup, getStandaloneSvgBackground } from './svgExport';

describe('svgExport', () => {
  it('produces a valid standalone XML SVG with inlined theme styles, background, and no transient classes', () => {
    const sampleSvg =
      '<svg id="ca-frame-1" class="ca-diagram-has-active" viewBox="-8 -8 320 240" width="320" height="240">' +
      '<g class="nodes"><g class="node ca-is-highlighted" data-id="node_a"><rect width="100" height="40"/></g>' +
      '<g class="node ca-is-dimmed" data-id="node_b"><rect width="100" height="40"/></g></g></svg>';

    const darkOut = finalizeStandaloneSvgMarkup(sampleSvg, 'dark');
    expect(darkOut.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(darkOut).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(darkOut).toContain(`fill="${getStandaloneSvgBackground('dark')}"`);
    expect(darkOut).toContain('x="-8" y="-8" width="320" height="240"');
    expect(darkOut).toContain('<style data-ca-export-style="true"><![CDATA[');
    expect(darkOut).toContain('.ca-node-title');
    expect(darkOut).not.toContain('ca-diagram-has-active');
    expect(darkOut).not.toContain('ca-is-highlighted');
    expect(darkOut).not.toContain('ca-is-dimmed');
    expect(darkOut.trim().endsWith('</svg>')).toBe(true);

    const lightOut = finalizeStandaloneSvgMarkup(sampleSvg, 'default');
    expect(lightOut).toContain(`fill="${getStandaloneSvgBackground('default')}"`);
  });

  it('rejects non-SVG markup clearly', () => {
    expect(() => finalizeStandaloneSvgMarkup('<div>not svg</div>', 'default')).toThrow(
      /root <svg> element not found/i
    );
  });
});

