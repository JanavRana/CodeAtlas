import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeGitDiagramResult } from './gitdiagramNormalizer';
import type { McpToolCallResult } from '../mcp/mcpParser';

function loadFixtureResponse(filename: string): McpToolCallResult {
  const url = new URL(`../../../../spikes/fixtures/gitdiagram/${filename}`, import.meta.url);
  const raw = JSON.parse(readFileSync(url, 'utf8')) as {
    response: McpToolCallResult;
  };
  return raw.response;
}

describe('gitdiagramNormalizer against real fixtures', () => {
  it('parses facebook/react diagram via _meta["com.gitdiagram/diagram"]', () => {
    const res = loadFixtureResponse('get_repository_diagram__facebook__react.json');
    const normalized = normalizeGitDiagramResult(res, { owner: 'facebook', repo: 'react' }, 1000);

    expect(normalized.status).toBe('ready');
    if (normalized.status !== 'ready') return;
    expect(normalized.data.stars).toBe(252611);
    expect(normalized.data.diagramUrl).toBe('https://gitdiagram.com/facebook/react');
    expect(normalized.data.mermaid).toContain('flowchart TD');
    expect(normalized.data.explanation).toContain('JavaScript UI library');
    expect(normalized.data.componentsText).toContain('React UI Runtime');
  });

  it('parses torvalds/linux diagram via _meta["com.gitdiagram/diagram"]', () => {
    const res = loadFixtureResponse('get_repository_diagram__torvalds__linux.json');
    const normalized = normalizeGitDiagramResult(res, { owner: 'torvalds', repo: 'linux' }, 1000);

    expect(normalized.status).toBe('ready');
    if (normalized.status !== 'ready') return;
    expect(normalized.data.stars).toBe(257664);
    expect(normalized.data.mermaid).toContain('Core kernel services');
  });

  it('returns not_available for never-diagrammed JanavRana/CodeAtlas fixture', () => {
    const res = loadFixtureResponse('get_repository_diagram__JanavRana__CodeAtlas.json');
    const normalized = normalizeGitDiagramResult(
      res,
      { owner: 'JanavRana', repo: 'CodeAtlas' },
      1000
    );

    expect(normalized.status).toBe('not_available');
    if (normalized.status !== 'not_available') return;
    expect(normalized.actionUrl).toBe('https://gitdiagram.com/janavrana/codeatlas');
    expect(normalized.reason).toContain('no diagram of JanavRana/CodeAtlas yet');
  });

  it('falls back to Markdown parsing when _meta is absent', () => {
    const real = loadFixtureResponse('get_repository_diagram__facebook__react.json');
    const withoutMeta: McpToolCallResult = { content: real.content };
    const normalized = normalizeGitDiagramResult(
      withoutMeta,
      { owner: 'facebook', repo: 'react' },
      2000
    );

    expect(normalized.status).toBe('ready');
    if (normalized.status !== 'ready') return;
    expect(normalized.data.stars).toBe(252611);
    expect(normalized.data.diagramUrl).toBe('https://gitdiagram.com/facebook/react');
    expect(normalized.data.mermaid).toContain('flowchart TD');

    const realMissing = loadFixtureResponse('get_repository_diagram__JanavRana__CodeAtlas.json');
    const missingWithoutMeta = normalizeGitDiagramResult(
      { content: realMissing.content },
      { owner: 'JanavRana', repo: 'CodeAtlas' },
      2000
    );
    expect(missingWithoutMeta.status).toBe('not_available');
    if (missingWithoutMeta.status === 'not_available') {
      expect(missingWithoutMeta.actionUrl).toBe('https://gitdiagram.com/janavrana/codeatlas');
    }
  });
});
