// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  normalizeWikiContents,
  normalizeWikiStructure,
} from '../../background/normalizers/deepwikiNormalizer';
import {
  isAllowedHttpUrl,
  renderSafeWikiMarkdown,
  stripDuplicateLeadingHeading,
} from './markdownRenderer';
import { buildKnownFileSet, linkifyKnownBacktickPaths } from '../ask/askModel';

const FIXTURE_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../spikes/fixtures'
);

function loadDeepWikiFixturePair(
  suffix: string,
  contentsSubdir: 'deepwiki' | 'trimmed' = 'deepwiki'
): { structureText: string; contentsText: string } {
  const structJson = JSON.parse(
    readFileSync(resolve(FIXTURE_ROOT, 'deepwiki', `read_wiki_structure__${suffix}.json`), 'utf8')
  ) as { response: { structuredContent: { result: string } } };

  const contentsJson = JSON.parse(
    readFileSync(resolve(FIXTURE_ROOT, contentsSubdir, `read_wiki_contents__${suffix}.json`), 'utf8')
  ) as { response: { structuredContent: { result: string } } };

  return {
    structureText: structJson.response.structuredContent.result,
    contentsText: contentsJson.response.structuredContent.result,
  };
}

describe('markdownRenderer security and rendering', () => {
  it('validates external URLs strictly for http and https only', () => {
    expect(isAllowedHttpUrl('https://github.com/facebook/react')).toBe(
      'https://github.com/facebook/react'
    );
    expect(isAllowedHttpUrl('http://example.com/docs')).toBe('http://example.com/docs');
    expect(isAllowedHttpUrl('javascript:alert(1)')).toBeNull();
    expect(isAllowedHttpUrl('JaVaScRiPt:alert(1)')).toBeNull();
    expect(isAllowedHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(isAllowedHttpUrl('vbscript:msgbox(1)')).toBeNull();
    expect(isAllowedHttpUrl('file:///etc/passwd')).toBeNull();
    expect(isAllowedHttpUrl('//evil.example/steal')).toBeNull();
  });

  it('neutralizes hostile XSS payloads, event handlers, javascript/data links, SVG scripts, remote images, iframes, style injection, and nested details', () => {
    const hostileMarkdown = [
      '# Hostile Page',
      '',
      '<script>window.__xss = 1; alert("xss")</script>',
      '<img src="https://evil.example/leak.png" onerror="alert(2)">',
      '<div onclick="alert(3)" onmouseover="alert(4)">Click me</div>',
      '<svg onload="alert(5)"><script>alert(6)</script></svg>',
      '<iframe src="https://evil.example/frame" srcdoc="<script>alert(7)</script>"></iframe>',
      '',
      '<style>body { display: none; }</style>',
      '',
      '![remote tracker](https://tracker.example/pixel.png)',
      '',
      '![bad data](data:image/svg+xml,<svg onload=alert(1)>)',
      '',
      '[js link](javascript:alert(8)) | [data link](data:text/html,<script>alert(9)</script>) | [valid link](https://github.com/facebook/react)',
      '',
      '<details onclick="alert(10)">',
      '<summary onmouseover="alert(11)">Outer <img src=x onerror=alert(12)> summary</summary>',
      '',
      '- Safe item',
      '- [nested js](javascript:alert(13))',
      '',
      '<details>',
      '<summary>Inner summary</summary>',
      '',
      '<script>alert(14)</script>',
      '',
      '</details>',
      '</details>',
    ].join('\n');

    const { html } = renderSafeWikiMarkdown(hostileMarkdown, []);

    const host = document.createElement('div');
    host.innerHTML = html;

    expect(host.querySelector('script')).toBeNull();
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('svg')).toBeNull();
    expect(host.querySelector('iframe')).toBeNull();
    expect(host.querySelector('style')).toBeNull();

    // No inline event handlers or unsafe href attributes anywhere in rendered DOM
    const allElements = host.querySelectorAll('*');
    allElements.forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        expect(attr.name.toLowerCase()).not.toMatch(/^on/);
        if (attr.name === 'href') {
          expect(attr.value).toMatch(/^https?:\/\//i);
        }
        expect(attr.value.toLowerCase()).not.toContain('javascript:');
      }
    });

    // External image link rendered safely without <img>
    const links = Array.from(host.querySelectorAll('a'));
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(links.some((a) => a.getAttribute('href') === 'https://github.com/facebook/react')).toBe(
      true
    );
    expect(host.textContent).toContain('[Image: remote tracker]');

    // Both outer and nested <details>/<summary> survived safely without attributes
    const details = host.querySelectorAll('details');
    expect(details.length).toBe(2);
    expect(details[0].hasAttribute('onclick')).toBe(false);
    expect(host.querySelector('summary')?.hasAttribute('onmouseover')).toBe(false);
    expect(host.textContent).toContain('Safe item');
  });

  it('extracts mermaid and regular code blocks cleanly and wires internal wiki topic links', () => {
    const md = [
      'See [Child Topic](#1.1) or [Sibling](2) or [Anchor Section](#in-page-section).',
      '',
      '```mermaid',
      'graph TD',
      '  A --> B',
      '```',
      '',
      '```ts',
      'const x = "<tag>";',
      '```',
      '',
      '## In Page Section',
      '',
      'Use `refs/<tag>` with `<sha>`.',
    ].join('\n');

    const topics = [
      { number: '1', title: 'Overview', depth: 0 },
      { number: '1.1', title: 'Child Topic', depth: 1 },
      { number: '2', title: 'Sibling', depth: 0 },
    ];

    const res = renderSafeWikiMarkdown(md, topics);
    expect(res.mermaidBlocks).toEqual(['graph TD\n  A --> B']);
    expect(res.codeBlocks).toEqual(['const x = "<tag>";']);

    const container = document.createElement('div');
    container.innerHTML = res.html;

    const wikiBtns = container.querySelectorAll<HTMLButtonElement>('button[data-ca-wiki-page]');
    expect(wikiBtns).toHaveLength(2);
    expect(wikiBtns[0].getAttribute('data-ca-wiki-page')).toBe('1');
    expect(wikiBtns[1].getAttribute('data-ca-wiki-page')).toBe('2');

    expect(container.querySelector('button[data-ca-anchor="in-page-section"]')).not.toBeNull();
    expect(container.querySelector('h2[data-ca-heading="in-page-section"]')).not.toBeNull();
    expect(container.querySelector('div[data-ca-mermaid-idx="0"]')).not.toBeNull();
    expect(container.querySelector('button[data-ca-copy-idx="0"]')).not.toBeNull();
    expect(container.textContent).toContain('<sha>');
  });

  it('renders real CodeAtlas, trimmed facebook/react, and trimmed torvalds/linux fixture pages quickly with zero errors', () => {
    const cases: Array<[string, 'deepwiki' | 'trimmed', string, string, number | null]> = [
      ['JanavRana__CodeAtlas__post-generation', 'deepwiki', 'JanavRana', 'CodeAtlas', null],
      ['facebook__react', 'trimmed', 'facebook', 'react', 3],
    ];
    for (const [suffix, contentsSubdir, owner, repo, expectedCount] of cases) {
      const { structureText, contentsText } = loadDeepWikiFixturePair(suffix, contentsSubdir);
      const topics = normalizeWikiStructure(structureText);
      const pages = normalizeWikiContents(contentsText, { owner, repo });

      if (expectedCount === null) {
        expect(pages.length).toBe(topics.length);
      } else {
        expect(pages.length).toBe(expectedCount);
        expect(topics.length).toBeGreaterThanOrEqual(pages.length);
      }
      for (const page of pages) {
        const rendered = renderSafeWikiMarkdown(page.markdown, topics);
        expect(rendered.html.length).toBeGreaterThan(0);
        expect(rendered.html).not.toContain('<script');
        expect(rendered.html).not.toContain('<img');
      }
    }

    // Measure largest trimmed torvalds/linux page render timing
    const linux = loadDeepWikiFixturePair('torvalds__linux', 'trimmed');
    const linuxTopics = normalizeWikiStructure(linux.structureText);
    const linuxPages = normalizeWikiContents(linux.contentsText, {
      owner: 'torvalds',
      repo: 'linux',
    });
    expect(linuxPages.length).toBe(3);
    const largestPage = linuxPages.reduce((a, b) =>
      b.markdown.length > a.markdown.length ? b : a
    );
    const start = performance.now();
    const out = renderSafeWikiMarkdown(largestPage.markdown, linuxTopics);
    const elapsedMs = performance.now() - start;

    expect(out.html.length).toBeGreaterThan(1000);
    expect(elapsedMs).toBeLessThan(500);
  });

  it('strips duplicate leading page heading while keeping unrelated headings intact', () => {
    expect(
      stripDuplicateLeadingHeading(
        '# Overview\n\nBody text',
        'Overview'
      )
    ).toBe('Body text');

    // Matches DeepWiki's real minor typo case ("Sefltests" vs "Selftests")
    expect(
      stripDuplicateLeadingHeading(
        '# Testing, Sefltests, and Developer Tooling\n\nContent',
        'Testing, Selftests, and Developer Tooling'
      )
    ).toBe('Content');

    // Preserves non-matching headings
    expect(
      stripDuplicateLeadingHeading(
        '# Architecture Deep Dive\n\nBody',
        'Overview'
      )
    ).toBe('# Architecture Deep Dive\n\nBody');

    const rendered = renderSafeWikiMarkdown('# My Topic\n\nParagraph', [], {
      pageTitle: 'My Topic',
    });
    expect(rendered.html).not.toContain('<h1');
    expect(rendered.html).toContain('Paragraph');
  });

  it('moves Relevant source files details blocks to the bottom of the page while keeping other details inline', () => {
    const md = [
      '# Overview',
      '',
      '<details>',
      '<summary>Relevant source files</summary>',
      '',
      '- [src/main.ts](https://github.com/o/r/blob/HEAD/src/main.ts)',
      '',
      '</details>',
      '',
      'First body paragraph.',
      '',
      '<details>',
      '<summary>Advanced notes</summary>',
      '',
      'Mid-page note.',
      '',
      '</details>',
      '',
      'Final paragraph.',
    ].join('\n');

    const { html } = renderSafeWikiMarkdown(md, [], { pageTitle: 'Overview' });
    const firstBodyIdx = html.indexOf('First body paragraph.');
    const advancedIdx = html.indexOf('Advanced notes');
    const finalIdx = html.indexOf('Final paragraph.');
    const relevantIdx = html.indexOf('Relevant source files');

    expect(firstBodyIdx).toBeGreaterThan(-1);
    expect(advancedIdx).toBeGreaterThan(firstBodyIdx);
    expect(finalIdx).toBeGreaterThan(advancedIdx);
    expect(relevantIdx).toBeGreaterThan(finalIdx);
  });

  it('sanitizes hostile Q&A answers safely after path linkification', () => {
    const repo = { owner: 'facebook', repo: 'react' };
    const known = buildKnownFileSet(['packages/react/index.js']);
    const hostileAnswer = [
      'Check `packages/react/index.js` and `unknown/file.js`.',
      '',
      '<script>alert(1)</script>',
      '',
      '<img src="https://evil.com/leak.png" onerror="alert(2)">',
      '',
      '<iframe src="https://evil.com/embed"></iframe>',
      '',
      '[evil](javascript:alert(3)) and ![leak](https://evil.com/img.png)',
    ].join('\n');

    const linkified = linkifyKnownBacktickPaths(hostileAnswer, repo, known);
    const { html } = renderSafeWikiMarkdown(linkified, []);

    const box = document.createElement('div');
    box.innerHTML = html;

    expect(box.querySelector('script')).toBeNull();
    expect(box.querySelector('img')).toBeNull();
    expect(box.querySelector('iframe')).toBeNull();
    const links = Array.from(box.querySelectorAll('a'));
    expect(
      links.some(
        (a) =>
          a.getAttribute('href') ===
          'https://github.com/facebook/react/blob/HEAD/packages/react/index.js'
      )
    ).toBe(true);
    for (const a of links) {
      expect(a.getAttribute('href')).toMatch(/^https?:\/\//i);
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(html).not.toContain('javascript:');
  });
});
