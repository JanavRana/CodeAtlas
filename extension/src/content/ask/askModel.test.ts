import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { normalizeWikiContents } from '../../background/normalizers/deepwikiNormalizer';
import {
  ASK_CACHE_TTL_MS,
  MAX_QUESTION_LENGTH,
  askSessionReducer,
  buildKnownFileSet,
  canSubmitAskQuestion,
  extractMentionedKnownFiles,
  formatAskError,
  getRepoSession,
  isAllowedDeepWikiSearchUrl,
  linkifyKnownBacktickPaths,
  mergeMentionedFiles,
  normalizePersistedAskHistory,
  updatePersistedAskHistoryMap,
  validateQuestionInput,
} from './askModel';

const SPIKES_DEEPWIKI_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../spikes/fixtures/deepwiki'
);

function loadDeepWikiText(file: string): string {
  const json = JSON.parse(readFileSync(resolve(SPIKES_DEEPWIKI_DIR, file), 'utf8')) as {
    response: { structuredContent: { result: string } };
  };
  return json.response.structuredContent.result;
}

describe('askModel', () => {
  it('validates question length, trims whitespace, and enforces single-flight and 1s throttle', () => {
    expect(validateQuestionInput('   \n\t  ').ok).toBe(false);
    const overLimit = 'a'.repeat(MAX_QUESTION_LENGTH + 1);
    const over = validateQuestionInput(overLimit);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.reason).toBe('too_long');

    const nearLimit = validateQuestionInput('x'.repeat(1650));
    expect(nearLimit.ok).toBe(true);
    expect(nearLimit.showCounter).toBe(true);

    // Single-flight lock rejects while inFlight is true
    expect(
      canSubmitAskQuestion({
        raw: 'How does Fiber work?',
        indexed: true,
        inFlight: true,
        lastSubmittedAt: 0,
        now: 10_000,
      })
    ).toMatchObject({ ok: false, reason: 'in_flight' });

    // Unindexed repo rejects even with valid text
    expect(
      canSubmitAskQuestion({
        raw: 'How does Fiber work?',
        indexed: false,
        inFlight: false,
        lastSubmittedAt: 0,
        now: 10_000,
      })
    ).toMatchObject({ ok: false, reason: 'not_indexed' });

    // Throttles consecutive submissions within 1000ms
    expect(
      canSubmitAskQuestion({
        raw: 'Follow up',
        indexed: true,
        inFlight: false,
        lastSubmittedAt: 10_000,
        now: 10_400,
      })
    ).toMatchObject({ ok: false, reason: 'throttled' });

    expect(
      canSubmitAskQuestion({
        raw: '  Follow up  ',
        indexed: true,
        inFlight: false,
        lastSubmittedAt: 10_000,
        now: 11_100,
      })
    ).toEqual({ ok: true, question: 'Follow up' });
  });

  it('strictly validates DeepWiki search URLs', () => {
    expect(
      isAllowedDeepWikiSearchUrl('https://deepwiki.com/search/1773a521-edac-4447-a964-081e12fca974')
    ).toBe('https://deepwiki.com/search/1773a521-edac-4447-a964-081e12fca974');

    expect(isAllowedDeepWikiSearchUrl('https://deepwiki.com/facebook/react')).toBeNull();
    expect(isAllowedDeepWikiSearchUrl('http://deepwiki.com/search/abc')).toBeNull();
    expect(isAllowedDeepWikiSearchUrl('https://evil.com/search/abc')).toBeNull();
    expect(isAllowedDeepWikiSearchUrl('javascript:alert(1)')).toBeNull();
    expect(isAllowedDeepWikiSearchUrl('https://deepwiki.com/search/abc?x=1')).toBeNull();
  });

  it('builds known file set from real react fixture and linkifies only verified paths', () => {
    const repo = { owner: 'facebook', repo: 'react' };
    const wikiText = loadDeepWikiText('read_wiki_contents__facebook__react.json');
    const answerText = loadDeepWikiText('ask_wiki_question__facebook__react.json');

    const pages = normalizeWikiContents(wikiText, repo);
    const known = buildKnownFileSet(pages.flatMap((p) => p.sources.map((s) => s.path)));

    expect(known.has('packages/react/index.js')).toBe(true);
    expect(known.has('react-dom/server')).toBe(false);

    const linkified = linkifyKnownBacktickPaths(answerText, repo, known);
    expect(linkified).toContain(
      '[`packages/react/index.js`](https://github.com/facebook/react/blob/HEAD/packages/react/index.js)'
    );
    expect(linkified).toContain(
      '[`packages/react/package.json`](https://github.com/facebook/react/blob/HEAD/packages/react/package.json)'
    );
    expect(linkified).toContain(
      '[`scripts/rollup/bundles.js`](https://github.com/facebook/react/blob/HEAD/scripts/rollup/bundles.js)'
    );
    // Unverified subpath & repo slug stay plain code
    expect(linkified).toContain('`react-dom/server`');
    expect(linkified).not.toContain('(https://github.com/facebook/react/blob/HEAD/react-dom/server)');
    expect(linkified).toContain('`facebook/react`');

    // Code fences must not be touched
    const withFence = 'Look at `packages/react/index.js`:\n\n```js\nimport "packages/react/index.js";\n`packages/react/index.js`\n```';
    const fenceOut = linkifyKnownBacktickPaths(withFence, repo, known);
    expect(fenceOut).toContain(
      'Look at [`packages/react/index.js`](https://github.com/facebook/react/blob/HEAD/packages/react/index.js):'
    );
    expect(fenceOut).toContain('```js\nimport "packages/react/index.js";\n`packages/react/index.js`\n```');

    const mentioned = extractMentionedKnownFiles(answerText, repo, known);
    expect(mentioned.map((m) => m.path)).toEqual([
      'packages/react/index.js',
      'packages/react/package.json',
      'scripts/rollup/bundles.js',
    ]);
  });

  it('maintains session-only history and drafts per repo cleanly with Clear support', () => {
    const react = { owner: 'Facebook', repo: 'React' };
    const codeatlas = { owner: 'JanavRana', repo: 'CodeAtlas' };

    let state = {};
    state = askSessionReducer(state, { type: 'SET_DRAFT', repo: react, draft: 'Unsent draft' });
    state = askSessionReducer(state, {
      type: 'ADD_ENTRY',
      repo: react,
      entry: {
        id: '1',
        question: 'What is Fiber?',
        answerMarkdown: 'Reconciler',
        mentionedFiles: [],
        createdAt: 1000,
      },
    });
    state = askSessionReducer(state, {
      type: 'ADD_ENTRY',
      repo: codeatlas,
      entry: {
        id: '2',
        question: 'What is CodeAtlas?',
        answerMarkdown: 'Extension',
        mentionedFiles: [],
        createdAt: 2000,
      },
    });

    // Case-insensitive lookup preserves history & draft per repo
    expect(getRepoSession(state, { owner: 'facebook', repo: 'react' }).draft).toBe('Unsent draft');
    expect(getRepoSession(state, { owner: 'facebook', repo: 'react' }).entries).toHaveLength(1);
    expect(getRepoSession(state, codeatlas).entries).toHaveLength(1);

    // Clear resets only target repo's entries
    state = askSessionReducer(state, { type: 'CLEAR_REPO', repo: react });
    expect(getRepoSession(state, react).entries).toHaveLength(0);
    expect(getRepoSession(state, react).draft).toBe('Unsent draft');
    expect(getRepoSession(state, codeatlas).entries).toHaveLength(1);
  });

  it('formats friendly non-stack-trace error messages for every ErrorCode', () => {
    expect(formatAskError({ code: 'RateLimited', message: '429', retryAfterMs: 12_000 })).toContain(
      '12s'
    );
    expect(formatAskError({ code: 'RateLimited', message: '429' })).toContain('rate-limiting');
    expect(formatAskError({ code: 'Timeout', message: 'timed out' })).toContain('timed out');
    expect(formatAskError({ code: 'Unavailable', message: 'network fail' })).toContain('offline');
    expect(formatAskError({ code: 'SchemaMismatch', message: 'bad shape' })).toContain('unexpected');
    expect(formatAskError({ code: 'InvalidRepo', message: 'bad repo' })).toContain('valid GitHub');
    expect(formatAskError({ code: 'Unknown', message: 'Error stack...' })).not.toContain('Error stack');
  });

  it('persists Ask responses with a 24h TTL, prunes expired items, and clears cleanly', () => {
    const react = { owner: 'Facebook', repo: 'React' };
    const now = 1_700_000_000_000;
    const freshEntry = {
      id: 'e1',
      question: 'How does hooks work?',
      answerMarkdown: 'Hooks live in fiber.',
      mentionedFiles: [],
      createdAt: now - 1000,
    };
    const expiredEntry = {
      id: 'e0',
      question: 'Old question',
      answerMarkdown: 'Old answer',
      mentionedFiles: [],
      createdAt: now - ASK_CACHE_TTL_MS - 1000,
    };

    const updated = updatePersistedAskHistoryMap(
      {},
      react,
      [expiredEntry, freshEntry],
      now
    );
    expect(updated['facebook/react']?.entries.map((e) => e.id)).toEqual(['e1']);

    // Still present at 23h59m
    const beforeExpiry = normalizePersistedAskHistory(
      updated,
      now + ASK_CACHE_TTL_MS - 5000
    );
    expect(beforeExpiry['facebook/react']?.entries).toHaveLength(1);

    // Expired after 24h
    const afterExpiry = normalizePersistedAskHistory(
      updated,
      now + ASK_CACHE_TTL_MS + 1000
    );
    expect(afterExpiry['facebook/react']).toBeUndefined();

    // Hydrates cleanly while preserving unsent drafts
    let state = askSessionReducer({}, { type: 'SET_DRAFT', repo: react, draft: 'WIP draft' });
    state = askSessionReducer(state, { type: 'HYDRATE_SESSIONS', stored: beforeExpiry });
    expect(getRepoSession(state, react).entries).toHaveLength(1);
    expect(getRepoSession(state, react).draft).toBe('WIP draft');

    // Clearing repo empties persisted entries
    const clearedMap = updatePersistedAskHistoryMap(updated, react, [], now);
    expect(clearedMap['facebook/react']).toBeUndefined();
  });

  it('re-linkifies existing answers and merges mentioned files when known wiki paths arrive later', () => {
    const react = { owner: 'facebook', repo: 'react' };
    const answerMarkdown = 'Entry points live in `src/index.ts` and `src/worker.ts`.';
    const initialKnown = buildKnownFileSet([]);
    expect(linkifyKnownBacktickPaths(answerMarkdown, react, initialKnown)).toBe(answerMarkdown);
    const initialFiles = extractMentionedKnownFiles(answerMarkdown, react, initialKnown);
    expect(initialFiles).toEqual([]);

    const lateKnown = buildKnownFileSet(['src/index.ts', 'src/worker.ts']);
    const relinkified = linkifyKnownBacktickPaths(answerMarkdown, react, lateKnown);
    expect(relinkified).toContain(
      '[`src/index.ts`](https://github.com/facebook/react/blob/HEAD/src/index.ts)'
    );
    expect(relinkified).toContain(
      '[`src/worker.ts`](https://github.com/facebook/react/blob/HEAD/src/worker.ts)'
    );

    const lateFiles = extractMentionedKnownFiles(answerMarkdown, react, lateKnown);
    const merged = mergeMentionedFiles(initialFiles, lateFiles);
    expect(merged.map((f) => f.path)).toEqual(['src/index.ts', 'src/worker.ts']);
    expect(mergeMentionedFiles(merged, lateFiles)).toHaveLength(2);
  });
});

