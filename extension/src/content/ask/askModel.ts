import type { RepoRef } from '../../shared/repoParser';
import type { ErrorCode, ProviderError } from '../../shared/types';

export const MAX_QUESTION_LENGTH = 2000;
export const QUESTION_COUNTER_THRESHOLD = 1600;
export const MIN_ASK_INTERVAL_MS = 1000;
export const MAX_FILES_MENTIONED_COLLAPSED = 8;
export const ASK_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const ASK_HISTORY_STORAGE_KEY = 'codeatlas.v2.askHistory';
export const MAX_CACHED_ASK_REPOS = 30;
export const MAX_CACHED_ENTRIES_PER_REPO = 25;

export const PRIVACY_README_URL = 'https://github.com/JanavRana/CodeAtlas#privacy';

export const STARTER_QUESTIONS: readonly string[] = [
  'What does this repository do?',
  'How is the codebase organized?',
  'What are the main entry points?',
  'How do I build and run it locally?',
];

export interface AskMentionedFile {
  path: string;
  url: string;
}

export interface AskHistoryEntry {
  id: string;
  question: string;
  answerMarkdown: string;
  searchUrl?: string;
  mentionedFiles: AskMentionedFile[];
  createdAt: number;
}

export interface AskRepoSession {
  entries: AskHistoryEntry[];
  draft: string;
}

export type AskSessionsState = Record<string, AskRepoSession>;

export type AskSessionAction =
  | { type: 'SET_DRAFT'; repo: RepoRef; draft: string }
  | { type: 'ADD_ENTRY'; repo: RepoRef; entry: AskHistoryEntry }
  | { type: 'CLEAR_REPO'; repo: RepoRef }
  | { type: 'HYDRATE_SESSIONS'; stored: PersistedAskHistoryMap };

export interface PersistedAskRepoRecord {
  entries: AskHistoryEntry[];
  updatedAt: number;
}

export type PersistedAskHistoryMap = Record<string, PersistedAskRepoRecord>;

export type QuestionValidationResult =
  | { ok: true; question: string; length: number; showCounter: boolean }
  | {
      ok: false;
      reason: 'empty' | 'too_long';
      message: string;
      length: number;
      showCounter: boolean;
    };

export type SubmitEligibilityResult =
  | { ok: true; question: string }
  | {
      ok: false;
      reason: 'not_indexed' | 'in_flight' | 'throttled' | 'empty' | 'too_long';
      waitMs?: number;
      message?: string;
    };

export function normalizeRepoFilePath(rawPath: string): string {
  return rawPath.trim().replace(/^\.\//, '').replace(/^\/+/, '');
}

export function buildKnownFileSet(paths: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const p of paths) {
    const clean = normalizeRepoFilePath(p);
    if (clean) out.add(clean);
  }
  return out;
}

export function buildGitHubBlobUrl(repo: RepoRef, filePath: string): string {
  const clean = normalizeRepoFilePath(filePath);
  const encodedSegments = clean
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/blob/HEAD/${encodedSegments}`;
}

/**
 * Validates DeepWiki search attribution URLs strictly:
 * only https://deepwiki.com/search/<id> without credentials, queries, or hashes.
 */
export function isAllowedDeepWikiSearchUrl(rawUrl?: string): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.hostname.toLowerCase() !== 'deepwiki.com') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;
  if (!/^\/search\/[A-Za-z0-9_-]+\/?$/.test(parsed.pathname)) return null;

  return parsed.toString();
}

export function validateQuestionInput(raw: string): QuestionValidationResult {
  const trimmed = raw.trim();
  const length = trimmed.length;
  const showCounter = raw.length >= QUESTION_COUNTER_THRESHOLD || length > MAX_QUESTION_LENGTH;

  if (length === 0) {
    return {
      ok: false,
      reason: 'empty',
      message: 'Enter a question before sending.',
      length,
      showCounter,
    };
  }

  if (length > MAX_QUESTION_LENGTH) {
    return {
      ok: false,
      reason: 'too_long',
      message: `Questions must be ${MAX_QUESTION_LENGTH} characters or fewer (${length}/${MAX_QUESTION_LENGTH}).`,
      length,
      showCounter: true,
    };
  }

  return { ok: true, question: trimmed, length, showCounter };
}

export function canSubmitAskQuestion(params: {
  raw: string;
  indexed: boolean;
  inFlight: boolean;
  lastSubmittedAt: number;
  now: number;
}): SubmitEligibilityResult {
  if (!params.indexed) {
    return {
      ok: false,
      reason: 'not_indexed',
      message: 'Repository must be indexed on DeepWiki before asking questions.',
    };
  }
  if (params.inFlight) {
    return {
      ok: false,
      reason: 'in_flight',
      message: 'A question is already in progress.',
    };
  }
  const elapsed = params.now - params.lastSubmittedAt;
  if (params.lastSubmittedAt > 0 && elapsed < MIN_ASK_INTERVAL_MS) {
    const waitMs = MIN_ASK_INTERVAL_MS - elapsed;
    return {
      ok: false,
      reason: 'throttled',
      waitMs,
      message: 'Please wait a moment before sending another question.',
    };
  }

  const validated = validateQuestionInput(params.raw);
  if (!validated.ok) {
    return {
      ok: false,
      reason: validated.reason,
      message: validated.message,
    };
  }
  return { ok: true, question: validated.question };
}

function splitByFencedCodeBlocks(
  markdown: string
): Array<{ inCode: boolean; text: string }> {
  const segments: Array<{ inCode: boolean; text: string }> = [];
  const lines = markdown.split(/(\r?\n)/);
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let buf = '';

  const flush = (inCode: boolean) => {
    if (buf) {
      segments.push({ inCode, text: buf });
      buf = '';
    }
  };

  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    const eol = lines[i + 1] ?? '';
    const trimmed = line.trimStart();
    const openMatch = trimmed.match(/^(`{3,}|~{3,})/);

    if (fenceChar === null) {
      if (openMatch) {
        flush(false);
        fenceChar = openMatch[1][0] as '`' | '~';
        fenceLen = openMatch[1].length;
        buf += line + eol;
      } else {
        buf += line + eol;
      }
    } else {
      buf += line + eol;
      const closeMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        flush(true);
        fenceChar = null;
        fenceLen = 0;
      }
    }
  }

  flush(fenceChar !== null);
  return segments;
}

/**
 * Linkifies backticked tokens (`path`) outside fenced code blocks ONLY when the
 * normalized path exists in `knownPaths`. Tokens inside existing `[...](...)` links
 * or absent from `knownPaths` remain plain inline code so we never produce guessed 404 URLs.
 */
export function linkifyKnownBacktickPaths(
  markdown: string,
  repo: RepoRef,
  knownPaths: ReadonlySet<string>
): string {
  if (!markdown || knownPaths.size === 0) return markdown;

  const segments = splitByFencedCodeBlocks(markdown);
  return segments
    .map((seg) => {
      if (seg.inCode) return seg.text;

      let out = '';
      let cursor = 0;
      const text = seg.text;
      // Match single-backtick inline spans without crossing newlines or multi-backtick spans
      const backtickRe = /(?<!`)`([^`\r\n]+?)`(?!`)/g;
      let m: RegExpExecArray | null;

      while ((m = backtickRe.exec(text)) !== null) {
        const matchStart = m.index;
        const matchEnd = matchStart + m[0].length;
        const inner = m[1];
        const prevChar = matchStart > 0 ? text[matchStart - 1] : '';
        const nextTwo = text.slice(matchEnd, matchEnd + 2);
        const insideMarkdownLinkLabel = prevChar === '[' || nextTwo === '](';

        out += text.slice(cursor, matchStart);
        const normalized = normalizeRepoFilePath(inner);

        if (
          !insideMarkdownLinkLabel &&
          normalized &&
          !/\s/.test(normalized) &&
          knownPaths.has(normalized)
        ) {
          const url = buildGitHubBlobUrl(repo, normalized);
          out += `[\`${inner.trim()}\`](${url})`;
        } else {
          out += m[0];
        }
        cursor = matchEnd;
      }

      out += text.slice(cursor);
      return out;
    })
    .join('');
}

/**
 * Extracts deduplicated repo file references mentioned in backticks that belong to
 * `knownPaths` (in order of first appearance).
 */
export function extractMentionedKnownFiles(
  markdown: string,
  repo: RepoRef,
  knownPaths: ReadonlySet<string>
): AskMentionedFile[] {
  if (!markdown || knownPaths.size === 0) return [];

  const seen = new Set<string>();
  const files: AskMentionedFile[] = [];

  for (const seg of splitByFencedCodeBlocks(markdown)) {
    if (seg.inCode) continue;
    const backtickRe = /(?<!`)`([^`\r\n]+?)`(?!`)/g;
    let m: RegExpExecArray | null;
    while ((m = backtickRe.exec(seg.text)) !== null) {
      const normalized = normalizeRepoFilePath(m[1]);
      if (!normalized || /\s/.test(normalized)) continue;
      if (!knownPaths.has(normalized) || seen.has(normalized)) continue;
      seen.add(normalized);
      files.push({
        path: normalized,
        url: buildGitHubBlobUrl(repo, normalized),
      });
    }
  }

  return files;
}

/**
 * Merges cached entry mentioned files with any newly resolved paths after
 * known wiki files arrive asynchronously, preserving order without duplicates.
 */
export function mergeMentionedFiles(
  existing: readonly AskMentionedFile[],
  refreshed: readonly AskMentionedFile[]
): AskMentionedFile[] {
  if (refreshed.length === 0) return [...existing];
  if (existing.length === 0) return [...refreshed];
  const merged = [...existing];
  const seen = new Set(existing.map((f) => f.path));
  for (const file of refreshed) {
    if (!seen.has(file.path)) {
      seen.add(file.path);
      merged.push(file);
    }
  }
  return merged;
}

export function getRepoSessionKey(repo: RepoRef): string {
  return `${repo.owner.toLowerCase()}/${repo.repo.toLowerCase()}`;
}

const EMPTY_SESSION: AskRepoSession = { entries: [], draft: '' };

export function getRepoSession(
  state: AskSessionsState,
  repo: RepoRef
): AskRepoSession {
  return state[getRepoSessionKey(repo)] ?? EMPTY_SESSION;
}

export function askSessionReducer(
  state: AskSessionsState,
  action: AskSessionAction
): AskSessionsState {
  if (action.type === 'HYDRATE_SESSIONS') {
    const next: AskSessionsState = { ...state };
    for (const [repoKey, record] of Object.entries(action.stored)) {
      const existing = next[repoKey];
      if (!existing) {
        next[repoKey] = { entries: record.entries, draft: '' };
        continue;
      }
      // Merge stored entries ahead of any in-session entries created before hydration finished
      const seenIds = new Set(existing.entries.map((e) => e.id));
      const merged = [
        ...record.entries.filter((e) => !seenIds.has(e.id)),
        ...existing.entries,
      ];
      next[repoKey] = { ...existing, entries: merged };
    }
    return next;
  }

  const key = getRepoSessionKey(action.repo);
  const current = state[key] ?? EMPTY_SESSION;

  switch (action.type) {
    case 'SET_DRAFT':
      if (current.draft === action.draft) return state;
      return {
        ...state,
        [key]: { ...current, draft: action.draft },
      };

    case 'ADD_ENTRY':
      return {
        ...state,
        [key]: {
          ...current,
          entries: [...current.entries, action.entry],
        },
      };

    case 'CLEAR_REPO':
      if (!state[key]) return state;
      return {
        ...state,
        [key]: { ...current, entries: [] },
      };

    default:
      return state;
  }
}

function isValidAskEntry(raw: unknown, now: number, ttlMs: number): raw is AskHistoryEntry {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    typeof obj.question !== 'string' ||
    typeof obj.answerMarkdown !== 'string' ||
    typeof obj.createdAt !== 'number' ||
    !Number.isFinite(obj.createdAt)
  ) {
    return false;
  }
  if (now - obj.createdAt >= ttlMs) return false;
  if (obj.searchUrl !== undefined && typeof obj.searchUrl !== 'string') return false;
  if (!Array.isArray(obj.mentionedFiles)) return false;
  return true;
}

/**
 * Normalizes persisted 24h Ask history from storage, dropping malformed or expired entries.
 */
export function normalizePersistedAskHistory(
  raw: unknown,
  now: number = Date.now(),
  ttlMs: number = ASK_CACHE_TTL_MS
): PersistedAskHistoryMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const clean: PersistedAskHistoryMap = {};
  for (const [rawKey, rawRec] of Object.entries(raw as Record<string, unknown>)) {
    if (!rawRec || typeof rawRec !== 'object') continue;
    const rec = rawRec as Record<string, unknown>;
    if (!Array.isArray(rec.entries)) continue;

    const validEntries = rec.entries
      .filter((e): e is AskHistoryEntry => isValidAskEntry(e, now, ttlMs))
      .slice(-MAX_CACHED_ENTRIES_PER_REPO);

    if (validEntries.length === 0) continue;

    const updatedAt =
      typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt)
        ? rec.updatedAt
        : validEntries[validEntries.length - 1].createdAt;

    clean[rawKey.toLowerCase()] = { entries: validEntries, updatedAt };
  }
  return clean;
}

/**
 * Updates the persisted Ask history map for a repository, pruning expired entries and
 * capping total repos/entries so chrome.storage.local stays bounded.
 */
export function updatePersistedAskHistoryMap(
  rawMap: unknown,
  repo: RepoRef,
  entries: readonly AskHistoryEntry[],
  now: number = Date.now(),
  ttlMs: number = ASK_CACHE_TTL_MS
): PersistedAskHistoryMap {
  const map = normalizePersistedAskHistory(rawMap, now, ttlMs);
  const key = getRepoSessionKey(repo);
  const freshEntries = entries
    .filter((e) => now - e.createdAt < ttlMs)
    .slice(-MAX_CACHED_ENTRIES_PER_REPO);

  delete map[key];
  if (freshEntries.length > 0) {
    map[key] = { entries: freshEntries, updatedAt: now };
  }

  const ordered = Object.entries(map).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
  if (ordered.length > MAX_CACHED_ASK_REPOS) {
    const trimmed = ordered.slice(ordered.length - MAX_CACHED_ASK_REPOS);
    return Object.fromEntries(trimmed);
  }
  return map;
}

export function formatAskError(error: ProviderError): string {
  const map: Record<ErrorCode, string> = {
    RateLimited: error.retryAfterMs
      ? `DeepWiki is rate-limiting requests. Try again in about ${Math.ceil(error.retryAfterMs / 1000)}s.`
      : 'DeepWiki is rate-limiting requests right now. Please try again shortly.',
    Timeout: 'The question timed out after waiting on DeepWiki. Please try again.',
    Unavailable: 'DeepWiki is currently unreachable or offline.',
    SchemaMismatch: 'Received an unexpected answer format from DeepWiki.',
    InvalidRepo: 'This page does not point to a valid GitHub repository.',
    Unknown: 'Unable to get an answer from DeepWiki.',
  };
  return map[error.code] ?? map.Unknown;
}

