import type { RepoRef } from '../../shared/repoParser';
import type { SourceRef, WikiAnswer, WikiPage, WikiTopic } from '../../shared/types';
import { McpClientError, type McpToolCallResult } from '../mcp/mcpParser';

export function extractDeepWikiText(result: McpToolCallResult): string {
  const structured = result.structuredContent?.result;
  if (typeof structured === 'string') {
    return structured;
  }
  const firstText = result.content?.[0]?.text;
  if (typeof firstText === 'string') {
    return firstText;
  }
  throw new McpClientError(
    'SchemaMismatch',
    'DeepWiki tool result missing structuredContent.result and content[0].text'
  );
}

export function isDeepWikiNotFoundText(text: string): boolean {
  return /repository not found/i.test(text);
}

export function normalizeWikiStructure(rawText: string): WikiTopic[] {
  const topics: WikiTopic[] = [];
  const lines = rawText.split(/\r?\n/);

  for (const line of lines) {
    const numbered = line.match(/^(\s*)-\s+(\d+(?:\.\d+)*)\s+(.+)$/);
    if (numbered) {
      topics.push({
        depth: Math.floor(numbered[1].length / 2),
        number: numbered[2],
        title: numbered[3].trim(),
      });
      continue;
    }

    const plain = line.match(/^(\s*)-\s+(.+)$/);
    if (plain) {
      topics.push({
        depth: Math.floor(plain[1].length / 2),
        number: '',
        title: plain[2].trim(),
      });
    }
  }

  return topics;
}

function encodeRepoPath(filePath: string): string {
  const cleaned = filePath.replace(/^\.\//, '').replace(/^\/+/, '');
  return cleaned
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function buildGitHubSourceUrl(
  repo: RepoRef,
  filePath: string,
  startLine?: number,
  endLine?: number
): string {
  const base = `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/blob/HEAD/${encodeRepoPath(filePath)}`;
  if (startLine !== undefined && endLine !== undefined) {
    return `${base}#L${startLine}-L${endLine}`;
  }
  if (startLine !== undefined) {
    return `${base}#L${startLine}`;
  }
  return base;
}

function isRelativeRepoFileTarget(target: string): boolean {
  const trimmed = target.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return false;
  return true;
}

function rewriteDetailsBlock(
  markdown: string,
  repo: RepoRef,
  addSource: (ref: SourceRef) => void
): string {
  let cursor = 0;
  let output = '';

  while (cursor < markdown.length) {
    const startIdx = markdown.indexOf('<details>', cursor);
    if (startIdx === -1) {
      output += markdown.slice(cursor);
      break;
    }
    const endIdx = markdown.indexOf('</details>', startIdx);
    if (endIdx === -1) {
      output += markdown.slice(cursor);
      break;
    }

    output += markdown.slice(cursor, startIdx);
    const blockEnd = endIdx + '</details>'.length;
    const block = markdown.slice(startIdx, blockEnd);

    if (block.includes('Relevant source files')) {
      const rewritten = block.replace(
        /\[([^\]]+)\]\(([^)]+)\)/g,
        (full, label: string, target: string) => {
          if (!isRelativeRepoFileTarget(target)) {
            return full;
          }
          const cleanPath = target.trim().replace(/^\.\//, '').replace(/^\/+/, '');
          const url = buildGitHubSourceUrl(repo, cleanPath);
          addSource({ path: cleanPath, url });
          return `[${label}](${url})`;
        }
      );
      output += rewritten;
    } else {
      output += block;
    }

    cursor = blockEnd;
  }

  return output;
}

function rewritePageMarkdown(
  rawBody: string,
  repo: RepoRef
): { markdown: string; sources: SourceRef[] } {
  const seen = new Map<string, SourceRef>();
  const addSource = (ref: SourceRef) => {
    if (!seen.has(ref.url)) {
      seen.set(ref.url, ref);
    }
  };

  let markdown = rewriteDetailsBlock(rawBody, repo, addSource);

  // Rewrite empty-target citations like [README.md:1-8]() or [package.json:3]()
  markdown = markdown.replace(
    /\[([^\[\]\s:]+):(\d+)(?:-(\d+))?\]\(\)/g,
    (_full, rawPath: string, startStr: string, endStr?: string) => {
      const cleanPath = rawPath.replace(/^\.\//, '').replace(/^\/+/, '');
      const startLine = Number.parseInt(startStr, 10);
      const endLine = endStr ? Number.parseInt(endStr, 10) : undefined;
      const url = buildGitHubSourceUrl(repo, cleanPath, startLine, endLine);
      addSource({
        path: cleanPath,
        url,
        startLine,
        ...(endLine !== undefined ? { endLine } : {}),
      });
      return `[${rawPath}:${startStr}${endStr ? `-${endStr}` : ''}](${url})`;
    }
  );

  // Rewrite backticked citations on Sources: lines (e.g. Sources: `README.md:1-3`, `LICENSE:1-22`)
  markdown = markdown.replace(/^Sources:\s*(.+)$/gm, (_line, rest: string) => {
    const rewrittenRest = rest.replace(
      /`([^\s`:]+):(\d+)(?:-(\d+))?`/g,
      (_m, rawPath: string, startStr: string, endStr?: string) => {
        const cleanPath = rawPath.replace(/^\.\//, '').replace(/^\/+/, '');
        const startLine = Number.parseInt(startStr, 10);
        const endLine = endStr ? Number.parseInt(endStr, 10) : undefined;
        const url = buildGitHubSourceUrl(repo, cleanPath, startLine, endLine);
        addSource({
          path: cleanPath,
          url,
          startLine,
          ...(endLine !== undefined ? { endLine } : {}),
        });
        return `[${rawPath}:${startStr}${endStr ? `-${endStr}` : ''}](${url})`;
      }
    );
    return `Sources: ${rewrittenRest}`;
  });

  return {
    markdown: markdown.trim(),
    sources: Array.from(seen.values()),
  };
}

export function normalizeWikiContents(rawText: string, repo: RepoRef): WikiPage[] {
  const chunks = rawText.split(/^# Page:\s+/m);
  const pages: WikiPage[] = [];

  for (const chunk of chunks) {
    if (!chunk.trim()) continue;
    const newlineIdx = chunk.search(/\r?\n/);
    const title = (newlineIdx === -1 ? chunk : chunk.slice(0, newlineIdx)).trim();
    const body = newlineIdx === -1 ? '' : chunk.slice(newlineIdx).replace(/^\r?\n+/, '');

    const { markdown, sources } = rewritePageMarkdown(body, repo);
    pages.push({
      index: pages.length,
      title,
      markdown,
      sources,
    });
  }

  return pages;
}

export function normalizeWikiAnswer(rawText: string): WikiAnswer {
  const searchMatch = rawText.match(
    /\n*View this search on DeepWiki:\s*(https:\/\/deepwiki\.com\/search\/\S+)\s*$/i
  );
  if (searchMatch) {
    const text = rawText.slice(0, searchMatch.index).trim();
    return {
      text,
      searchUrl: searchMatch[1],
    };
  }
  return {
    text: rawText.trim(),
  };
}
