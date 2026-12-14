import type { RepoRef } from '../../shared/repoParser';
import type { WikiTopic } from '../../shared/types';

export interface WikiTocNode {
  pageIndex: number;
  number: string;
  title: string;
  depth: number;
  children: WikiTocNode[];
}

export const OVERVIEW_PAGES_STORAGE_KEY = 'codeatlas.v2.overviewPages';
const MAX_STORED_OVERVIEW_REPOS = 200;

export function buildRepoStorageKey(repo: RepoRef): string {
  return `${repo.owner.toLowerCase()}/${repo.repo.toLowerCase()}`;
}

/**
 * Builds a hierarchical TOC tree from DeepWiki's flat depth-annotated topic list,
 * preserving each item's 0-based `pageIndex` matching `read_wiki_contents` split order.
 */
export function buildWikiTocTree(topics: readonly WikiTopic[]): WikiTocNode[] {
  const roots: WikiTocNode[] = [];
  const stack: WikiTocNode[] = [];

  for (let i = 0; i < topics.length; i++) {
    const topic = topics[i];
    const node: WikiTocNode = {
      pageIndex: i,
      number: topic.number,
      title: topic.title,
      depth: Math.max(0, topic.depth),
      children: [],
    };

    while (stack.length > 0 && stack[stack.length - 1].depth >= node.depth) {
      stack.pop();
    }

    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].children.push(node);
    }

    stack.push(node);
  }

  return roots;
}

export function getAdjacentPageIndices(
  currentIndex: number,
  totalPages: number
): { prevIndex: number | null; nextIndex: number | null } {
  if (totalPages <= 0) {
    return { prevIndex: null, nextIndex: null };
  }
  const safe = Math.max(0, Math.min(totalPages - 1, Math.trunc(currentIndex)));
  return {
    prevIndex: safe > 0 ? safe - 1 : null,
    nextIndex: safe < totalPages - 1 ? safe + 1 : null,
  };
}

function normalizeTitleText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Resolves internal DeepWiki link targets observed in fixtures:
 * - Hash section numbers: `#1.1`, `#4`
 * - Bare numeric targets: `2.1`, `3`
 * - Number-drifted links whose link text matches an exact topic title
 * - Heading/topic slugs: `#core-reconciler-architecture`
 */
export function resolveInternalWikiTarget(
  rawHref: string,
  linkText: string,
  topics: readonly WikiTopic[]
): number | null {
  const href = rawHref.trim();
  if (!href || topics.length === 0) return null;

  // Reject schemes like http:, https:, javascript:, mailto:, data:
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) {
    return null;
  }

  const normalizedLabel = normalizeTitleText(linkText);
  const labelMatchIdx = normalizedLabel
    ? topics.findIndex((t) => normalizeTitleText(t.title) === normalizedLabel)
    : -1;

  // Pattern A/B: `#1.1` or `1.1`
  const numMatch = href.match(/^#?(\d+(?:\.\d+)*)$/);
  if (numMatch) {
    const targetNum = numMatch[1];
    const numIdx = topics.findIndex((t) => t.number === targetNum);
    if (numIdx !== -1) {
      // Handle LLM section-number drift (e.g. `[Installation and Setup](#3.1)` when 3.1 is another topic)
      if (
        labelMatchIdx !== -1 &&
        normalizeTitleText(topics[numIdx].title) !== normalizedLabel
      ) {
        return labelMatchIdx;
      }
      return numIdx;
    }
    if (labelMatchIdx !== -1) {
      return labelMatchIdx;
    }
    return null;
  }

  // Pattern C: `#slug` matching a topic title or `${number}-${title}`
  if (href.startsWith('#')) {
    const slug = slugifyHeading(href.slice(1));
    if (!slug) return null;
    for (let i = 0; i < topics.length; i++) {
      const t = topics[i];
      if (
        slugifyHeading(t.title) === slug ||
        (t.number && slugifyHeading(`${t.number}-${t.title}`) === slug)
      ) {
        return i;
      }
    }
    if (labelMatchIdx !== -1) {
      return labelMatchIdx;
    }
  }

  return null;
}

export function normalizeOverviewPageMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof val === 'number' && Number.isInteger(val) && val >= 0) {
      out[key.toLowerCase()] = val;
    }
  }
  return out;
}

export function getPersistedOverviewPage(
  rawMap: unknown,
  repo: RepoRef,
  totalPages?: number
): number {
  const map = normalizeOverviewPageMap(rawMap);
  const saved = map[buildRepoStorageKey(repo)];
  if (saved === undefined) return 0;
  if (totalPages !== undefined && totalPages > 0) {
    return Math.max(0, Math.min(totalPages - 1, saved));
  }
  return saved;
}

export function updateOverviewPageMap(
  rawMap: unknown,
  repo: RepoRef,
  pageIndex: number
): Record<string, number> {
  const map = normalizeOverviewPageMap(rawMap);
  const key = buildRepoStorageKey(repo);
  const safeIndex = Math.max(0, Math.trunc(pageIndex));

  // Move updated repo to end (simple LRU order) and bound total stored repos
  delete map[key];
  map[key] = safeIndex;

  const keys = Object.keys(map);
  if (keys.length > MAX_STORED_OVERVIEW_REPOS) {
    const overflow = keys.length - MAX_STORED_OVERVIEW_REPOS;
    for (let i = 0; i < overflow; i++) {
      delete map[keys[i]];
    }
  }
  return map;
}

