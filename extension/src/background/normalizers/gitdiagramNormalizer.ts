import type { RepoRef } from '../../shared/repoParser';
import type { DiagramResult, ProviderResult } from '../../shared/types';
import { McpClientError, type McpToolCallResult } from '../mcp/mcpParser';

interface GitDiagramMeta {
  status?: string;
  repository?: string;
  diagramUrl?: string;
  githubUrl?: string;
  stars?: number | null;
  mermaid?: string | null;
}

function defaultDiagramUrl(repo: RepoRef): string {
  return `https://gitdiagram.com/${repo.owner.toLowerCase()}/${repo.repo.toLowerCase()}`;
}

function defaultGitHubUrl(repo: RepoRef): string {
  return `https://github.com/${repo.owner}/${repo.repo}`;
}

function extractSection(text: string, heading: string): string | undefined {
  const lines = text.split(/\r?\n/);
  const prefix = `## ${heading}`;
  const startIdx = lines.findIndex(
    (line) => line === prefix || line.startsWith(`${prefix} `)
  );
  if (startIdx === -1) return undefined;

  const collected: string[] = [];
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (lines[i].startsWith('## ')) break;
    collected.push(lines[i]);
  }
  const val = collected.join('\n').trim();
  return val ? val : undefined;
}

export function normalizeGitDiagramResult(
  result: McpToolCallResult,
  repo: RepoRef,
  fetchedAt: number = Date.now()
): ProviderResult<DiagramResult> {
  const rawText = result.content?.[0]?.text ?? '';
  const meta = result._meta?.['com.gitdiagram/diagram'] as GitDiagramMeta | undefined;

  if (meta && typeof meta === 'object') {
    const diagramUrl = meta.diagramUrl || defaultDiagramUrl(repo);
    if (meta.status === 'missing') {
      return {
        status: 'not_available',
        reason: rawText.trim() || `No GitDiagram diagram exists for ${repo.owner}/${repo.repo} yet.`,
        actionUrl: diagramUrl,
        fetchedAt,
      };
    }

    if (meta.status === 'found' && typeof meta.mermaid === 'string' && meta.mermaid.trim()) {
      return {
        status: 'ready',
        fetchedAt,
        data: {
          repository: meta.repository || `${repo.owner}/${repo.repo}`,
          diagramUrl,
          githubUrl: meta.githubUrl || defaultGitHubUrl(repo),
          stars: typeof meta.stars === 'number' ? meta.stars : null,
          mermaid: meta.mermaid,
          explanation: extractSection(rawText, 'Explanation'),
          componentsText: extractSection(rawText, 'Components'),
        },
      };
    }
  }

  // Fallback when _meta["com.gitdiagram/diagram"] is absent
  if (!rawText.trim()) {
    throw new McpClientError(
      'SchemaMismatch',
      'GitDiagram response missing both _meta["com.gitdiagram/diagram"] and text content'
    );
  }

  if (/has no diagram of .+ yet/i.test(rawText)) {
    const linkMatch = rawText.match(/https:\/\/gitdiagram\.com\/[^\s)]+/i);
    return {
      status: 'not_available',
      reason: rawText.trim(),
      actionUrl: linkMatch?.[0] ?? defaultDiagramUrl(repo),
      fetchedAt,
    };
  }

  const mermaidMatch = rawText.match(/```mermaid\s*\r?\n([\s\S]*?)\r?\n```/i);
  if (!mermaidMatch || !mermaidMatch[1].trim()) {
    throw new McpClientError(
      'SchemaMismatch',
      'GitDiagram fallback response did not contain a valid Mermaid block'
    );
  }

  const diagramLinkMatch = rawText.match(/Interactive diagram:\s*(https:\/\/gitdiagram\.com\/\S+)/i);
  const githubLinkMatch = rawText.match(/Repository:\s*(https:\/\/github\.com\/\S+)/i);
  const starsMatch = rawText.match(/★\s*([\d,]+)/);
  const parsedStars = starsMatch ? Number.parseInt(starsMatch[1].replace(/,/g, ''), 10) : null;

  return {
    status: 'ready',
    fetchedAt,
    data: {
      repository: `${repo.owner}/${repo.repo}`,
      diagramUrl: diagramLinkMatch?.[1] ?? defaultDiagramUrl(repo),
      githubUrl: githubLinkMatch?.[1] ?? defaultGitHubUrl(repo),
      stars: Number.isNaN(parsedStars) ? null : parsedStars,
      mermaid: mermaidMatch[1].trim(),
      explanation: extractSection(rawText, 'Explanation'),
      componentsText: extractSection(rawText, 'Components'),
    },
  };
}
