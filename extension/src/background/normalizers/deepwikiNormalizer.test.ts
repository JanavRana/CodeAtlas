import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildGitHubSourceUrl,
  extractDeepWikiText,
  normalizeWikiAnswer,
  normalizeWikiContents,
  normalizeWikiStructure,
} from './deepwikiNormalizer';
import type { McpToolCallResult } from '../mcp/mcpParser';

function loadFixtureResponse(filename: string, subdir: 'deepwiki' | 'trimmed' = 'deepwiki'): McpToolCallResult {
  const url = new URL(`../../../../spikes/fixtures/${subdir}/${filename}`, import.meta.url);
  const raw = JSON.parse(readFileSync(url, 'utf8')) as {
    response: McpToolCallResult;
  };
  return raw.response;
}

describe('deepwikiNormalizer against real fixtures', () => {
  it('parses facebook/react wiki structure with nested topics', () => {
    const res = loadFixtureResponse('read_wiki_structure__facebook__react.json');
    const topics = normalizeWikiStructure(extractDeepWikiText(res));

    expect(topics.length).toBe(35);
    expect(topics[0]).toEqual({ number: '1', title: 'React Repository Overview', depth: 0 });
    expect(topics[1]).toEqual({
      number: '1.1',
      title: 'Repository Structure and Packages',
      depth: 1,
    });
    expect(topics[topics.length - 1]).toEqual({ number: '8', title: 'Glossary', depth: 0 });
  });

  it('parses 3-level nesting in torvalds/linux wiki structure', () => {
    const res = loadFixtureResponse('read_wiki_structure__torvalds__linux.json');
    const topics = normalizeWikiStructure(extractDeepWikiText(res));

    expect(topics.length).toBe(83);
    const deep = topics.find((t) => t.number === '7.2.1');
    expect(deep).toEqual({
      number: '7.2.1',
      title: 'Confidential Computing on x86: SEV/SEV-SNP and TDX',
      depth: 2,
    });
  });

  it('splits trimmed facebook/react contents into 3 pages and rewrites citations to HEAD URLs', () => {
    const res = loadFixtureResponse('read_wiki_contents__facebook__react.json', 'trimmed');
    const text = extractDeepWikiText(res);
    const pages = normalizeWikiContents(text, { owner: 'facebook', repo: 'react' });

    expect(pages.length).toBe(3);
    expect(pages[0].index).toBe(0);
    expect(pages[0].title).toBe('React Repository Overview');
    expect(pages[0].markdown).toContain(
      '[README.md](https://github.com/facebook/react/blob/HEAD/README.md)'
    );
    expect(pages[0].markdown).toContain(
      '[README.md:1-8](https://github.com/facebook/react/blob/HEAD/README.md#L1-L8)'
    );
    expect(pages[0].sources.some((s) => s.path === 'README.md' && s.startLine === 1 && s.endLine === 8)).toBe(true);
  });

  it('processes trimmed torvalds/linux fixture pages quickly without backtracking', () => {
    const res = loadFixtureResponse('read_wiki_contents__torvalds__linux.json', 'trimmed');
    const text = extractDeepWikiText(res);
    const t0 = performance.now();
    const pages = normalizeWikiContents(text, { owner: 'torvalds', repo: 'linux' });
    const elapsedMs = performance.now() - t0;

    expect(pages.length).toBe(3);
    expect(pages[0].markdown).toContain(
      'https://github.com/torvalds/linux/blob/HEAD/Makefile#L25-L39'
    );
    expect(elapsedMs).toBeLessThan(1000);
  });

  it('rewrites backticked Sources lines and preserves internal #anchor links in CodeAtlas fixture', () => {
    const res = loadFixtureResponse(
      'read_wiki_contents__JanavRana__CodeAtlas__post-generation.json'
    );
    const pages = normalizeWikiContents(extractDeepWikiText(res), {
      owner: 'JanavRana',
      repo: 'CodeAtlas',
    });

    expect(pages.length).toBe(10);
    expect(pages[0].markdown).toContain(
      '[README.md:1-3](https://github.com/JanavRana/CodeAtlas/blob/HEAD/README.md#L1-L3)'
    );
    // Internal anchor links inside <details> should remain untouched
    const legalPage = pages.find((p) => p.title === 'Licensing and Legal');
    expect(legalPage).toBeDefined();
    expect(legalPage!.markdown).not.toContain('blob/HEAD/#2.1');
  });

  it('extracts searchUrl from ask_wiki_question fixture', () => {
    const res = loadFixtureResponse('ask_wiki_question__facebook__react.json');
    const answer = normalizeWikiAnswer(extractDeepWikiText(res));

    expect(answer.searchUrl).toBe(
      'https://deepwiki.com/search/1773a521-edac-4447-a964-081e12fca974'
    );
    expect(answer.text).not.toContain('View this search on DeepWiki:');
    expect(answer.text).toContain('packages/react/index.js');
  });

  it('builds GitHub HEAD source URLs for single lines and ranges', () => {
    expect(buildGitHubSourceUrl({ owner: 'a', repo: 'b' }, 'src/app.ts', 10, 25)).toBe(
      'https://github.com/a/b/blob/HEAD/src/app.ts#L10-L25'
    );
    expect(buildGitHubSourceUrl({ owner: 'a', repo: 'b' }, 'package.json', 3)).toBe(
      'https://github.com/a/b/blob/HEAD/package.json#L3'
    );
  });
});
