import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  extractAndStripMermaidClicks,
  isAllowedGitHubRepoUrl,
} from './mermaidClicks';

function loadDiagramMermaid(fixtureFile: string): string {
  const url = new URL(
    `../../../../spikes/fixtures/gitdiagram/${fixtureFile}`,
    import.meta.url
  );
  const raw = JSON.parse(readFileSync(url, 'utf8')) as {
    response: { _meta: { 'com.gitdiagram/diagram': { mermaid: string } } };
  };
  return raw.response._meta['com.gitdiagram/diagram'].mermaid;
}

describe('mermaidClicks', () => {
  it('allows only https://github.com/{owner}/{repo}/... for the active repo', () => {
    const repo = { owner: 'facebook', repo: 'react' };
    expect(
      isAllowedGitHubRepoUrl('https://github.com/facebook/react/blob/main/README.md', repo)
    ).toBe(true);
    expect(
      isAllowedGitHubRepoUrl('https://github.com/Facebook/React/tree/main/packages', repo)
    ).toBe(true);

    expect(
      isAllowedGitHubRepoUrl('https://github.com/vercel/next.js/blob/main/package.json', repo)
    ).toBe(false);
    expect(
      isAllowedGitHubRepoUrl('https://evil.com/facebook/react/blob/main/a.js', repo)
    ).toBe(false);
    expect(isAllowedGitHubRepoUrl('javascript:alert(1)', repo)).toBe(false);
    expect(
      isAllowedGitHubRepoUrl('http://github.com/facebook/react/blob/main/a.js', repo)
    ).toBe(false);
    expect(
      isAllowedGitHubRepoUrl('https://github.com/facebook/react/blob/../other/file', repo)
    ).toBe(false);
  });

  it('extracts and strips click directives from real facebook/react and torvalds/linux fixtures', () => {
    const reactMermaid = loadDiagramMermaid('get_repository_diagram__facebook__react.json');
    const reactParsed = extractAndStripMermaidClicks(reactMermaid, {
      owner: 'facebook',
      repo: 'react',
    });

    expect(reactParsed.links.size).toBe(18);
    expect(reactParsed.links.get('node_react')).toBe(
      'https://github.com/facebook/react/blob/main/packages/react/src/ReactClient.js'
    );
    expect(reactParsed.rejectedUrls).toEqual([]);
    expect(reactParsed.cleanSource).not.toMatch(/^\s*click\s+/m);
    expect(reactParsed.cleanSource).toContain('flowchart TD');

    const linuxMermaid = loadDiagramMermaid('get_repository_diagram__torvalds__linux.json');
    const linuxParsed = extractAndStripMermaidClicks(linuxMermaid, {
      owner: 'torvalds',
      repo: 'linux',
    });

    expect(linuxParsed.links.size).toBe(28);
    expect(linuxParsed.rejectedUrls).toEqual([]);
    expect(linuxParsed.cleanSource).not.toMatch(/^\s*click\s+/m);
  });

  it('strips and rejects disallowed click URLs including javascript: and other repos', () => {
    const dirty = [
      'flowchart TD',
      '  A["Good"] --> B["BadJS"]',
      '  click A "https://github.com/JanavRana/CodeAtlas/blob/main/README.md"',
      '  click B "javascript:alert(1)"',
      '  click C "https://github.com/other/repo/blob/main/index.ts"',
      '  click D "https://evil.example/JanavRana/CodeAtlas/blob/main/x"',
      '  click E call callback()',
    ].join('\n');

    const parsed = extractAndStripMermaidClicks(dirty, {
      owner: 'JanavRana',
      repo: 'CodeAtlas',
    });

    expect(parsed.links.size).toBe(1);
    expect(parsed.links.get('A')).toBe(
      'https://github.com/JanavRana/CodeAtlas/blob/main/README.md'
    );
    expect(parsed.rejectedUrls).toEqual([
      'javascript:alert(1)',
      'https://github.com/other/repo/blob/main/index.ts',
      'https://evil.example/JanavRana/CodeAtlas/blob/main/x',
    ]);
    expect(parsed.cleanSource).not.toMatch(/\bclick\b/);
  });
});

