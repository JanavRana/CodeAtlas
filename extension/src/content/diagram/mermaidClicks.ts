import type { RepoRef } from '../../shared/repoParser';

export interface ParsedMermaidClicks {
  cleanSource: string;
  links: Map<string, string>;
  rejectedUrls: string[];
}

/**
 * Validates that a URL points to https://github.com/{owner}/{repo}/... for the active repo.
 * Rejects other hosts, other repos, non-HTTPS protocols (including javascript:), and credentials.
 */
export function isAllowedGitHubRepoUrl(rawUrl: string, repo: RepoRef): boolean {
  const trimmed = rawUrl.trim();
  if (/(?:^|\/)\.\.?(?:\/|$|\?|#)/.test(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.hostname.toLowerCase() !== 'github.com') return false;
  if (parsed.username || parsed.password) return false;

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 3) return false;
  if (segments.some((s) => s === '.' || s === '..')) return false;

  return (
    segments[0].toLowerCase() === repo.owner.toLowerCase() &&
    segments[1].toLowerCase() === repo.repo.toLowerCase()
  );
}

const CLICK_LINE_RE =
  /^\s*click\s+([A-Za-z0-9_-]+)\s+(?:href\s+)?(?:"([^"]+)"|'([^']+)'|(\S+))(?:\s+.*)?;?\s*$/i;

/**
 * Extracts Mermaid `click` directives matching the active repo, strips all `click`
 * directives from the diagram source (since securityLevel: "strict" disables them),
 * and rejects any disallowed URLs.
 */
export function extractAndStripMermaidClicks(
  source: string,
  repo: RepoRef
): ParsedMermaidClicks {
  const links = new Map<string, string>();
  const rejectedUrls: string[] = [];
  const keptLines: string[] = [];

  for (const line of source.split(/\r?\n/)) {
    if (/^\s*click\s+[A-Za-z0-9_-]+\s+call\b/i.test(line)) {
      continue;
    }
    const match = line.match(CLICK_LINE_RE);
    if (!match) {
      // Also strip any non-URL `click nodeId call ...` directive for safety
      if (/^\s*click\s+[A-Za-z0-9_-]+\s+/i.test(line)) {
        continue;
      }
      keptLines.push(line);
      continue;
    }

    const nodeId = match[1];
    const url = (match[2] ?? match[3] ?? match[4] ?? '').trim();
    if (url && isAllowedGitHubRepoUrl(url, repo)) {
      links.set(nodeId, url);
    } else if (url) {
      rejectedUrls.push(url);
    }
  }

  return {
    cleanSource: keptLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    links,
    rejectedUrls,
  };
}
