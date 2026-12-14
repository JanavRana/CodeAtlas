import type { RepoRef } from '../../shared/repoParser';
import type {
  ProviderResult,
  WikiAnswer,
  WikiPage,
  WikiTopic,
} from '../../shared/types';
import { buildCacheKey } from '../cache/cacheCommon';
import { StorageCache } from '../cache/storageCache';
import { WikiIdbCache } from '../cache/wikiIdbCache';
import { McpClient } from '../mcp/mcpClient';
import {
  extractDeepWikiText,
  isDeepWikiNotFoundText,
  normalizeWikiAnswer,
  normalizeWikiContents,
  normalizeWikiStructure,
} from '../normalizers/deepwikiNormalizer';
import {
  CircuitBreaker,
  SingleFlight,
  TIMEOUT_ASK_MS,
  TIMEOUT_STRUCTURE_MS,
  TIMEOUT_WIKI_MS,
  toProviderError,
  type RetryOptions,
} from '../resilience';
import { executeCachedRead, validateRepoRef } from './cachedRead';
import type { WikiProvider } from './types';

export const DEEPWIKI_ENDPOINT = 'https://mcp.deepwiki.com/mcp';

const STRUCTURE_ALIASES = ['read_wiki_structure'];
const CONTENTS_ALIASES = ['read_wiki_contents'];
const ASK_ALIASES = ['ask_wiki_question', 'ask_question'];

export interface DeepWikiProviderOptions {
  client?: McpClient;
  structureCache?: StorageCache<WikiTopic[]>;
  wikiCache?: WikiIdbCache;
  breaker?: CircuitBreaker;
  singleFlight?: SingleFlight;
  retryOptions?: RetryOptions;
  now?: () => number;
}

export class DeepWikiMcpProvider implements WikiProvider {
  private readonly client: McpClient;
  private readonly structureCache: StorageCache<WikiTopic[]>;
  private readonly wikiCache: WikiIdbCache;
  private readonly breaker: CircuitBreaker;
  private readonly singleFlight: SingleFlight;
  private readonly retryOptions?: RetryOptions;
  private readonly now: () => number;

  constructor(options: DeepWikiProviderOptions = {}) {
    this.client = options.client ?? new McpClient({ endpoint: DEEPWIKI_ENDPOINT });
    this.structureCache = options.structureCache ?? new StorageCache<WikiTopic[]>();
    this.wikiCache = options.wikiCache ?? new WikiIdbCache();
    this.breaker = options.breaker ?? new CircuitBreaker();
    this.singleFlight = options.singleFlight ?? new SingleFlight();
    this.retryOptions = options.retryOptions;
    this.now = options.now ?? (() => Date.now());
  }

  private actionUrl(repo: RepoRef): string {
    return `https://deepwiki.com/${repo.owner}/${repo.repo}`;
  }

  async getStructure(
    repo: RepoRef,
    options?: { forceRefresh?: boolean }
  ): Promise<ProviderResult<WikiTopic[]>> {
    const repoKey = `${repo.owner}/${repo.repo}`;
    return executeCachedRead({
      repo,
      flightKey: buildCacheKey('deepwiki', 'structure', repo),
      singleFlight: this.singleFlight,
      breaker: this.breaker,
      retryOptions: this.retryOptions,
      forceRefresh: options?.forceRefresh,
      cache: {
        get: () => this.structureCache.get('deepwiki', 'structure', repo),
        setReady: (data) => this.structureCache.setReady('deepwiki', 'structure', repo, data),
        setNotAvailable: (reason, actionUrl) =>
          this.structureCache.setNotAvailable('deepwiki', 'structure', repo, reason, actionUrl),
      },
      fetchRemote: async () => {
        const res = await this.client.callTool({
          aliases: STRUCTURE_ALIASES,
          repoValue: repoKey,
          timeoutMs: TIMEOUT_STRUCTURE_MS,
        });
        const text = extractDeepWikiText(res);
        if (res.isError) {
          if (isDeepWikiNotFoundText(text)) {
            return {
              status: 'not_available',
              reason: text,
              actionUrl: this.actionUrl(repo),
              fetchedAt: this.now(),
            };
          }
          return {
            status: 'error',
            error: { code: 'Unavailable', message: text },
          };
        }

        const topics = normalizeWikiStructure(text);
        return {
          status: 'ready',
          data: topics,
          fetchedAt: this.now(),
        };
      },
    });
  }

  async getWiki(
    repo: RepoRef,
    options?: { forceRefresh?: boolean }
  ): Promise<ProviderResult<WikiPage[]>> {
    const repoKey = `${repo.owner}/${repo.repo}`;
    return executeCachedRead({
      repo,
      flightKey: buildCacheKey('deepwiki', 'wiki', repo),
      singleFlight: this.singleFlight,
      breaker: this.breaker,
      retryOptions: this.retryOptions,
      forceRefresh: options?.forceRefresh,
      cache: {
        get: () => this.wikiCache.get('deepwiki', repo),
        setReady: (data) => this.wikiCache.setReady('deepwiki', repo, data),
        setNotAvailable: (reason, actionUrl) =>
          this.wikiCache.setNotAvailable('deepwiki', repo, reason, actionUrl),
      },
      fetchRemote: async () => {
        const res = await this.client.callTool({
          aliases: CONTENTS_ALIASES,
          repoValue: repoKey,
          timeoutMs: TIMEOUT_WIKI_MS,
        });
        const text = extractDeepWikiText(res);
        if (res.isError) {
          if (isDeepWikiNotFoundText(text)) {
            return {
              status: 'not_available',
              reason: text,
              actionUrl: this.actionUrl(repo),
              fetchedAt: this.now(),
            };
          }
          return {
            status: 'error',
            error: { code: 'Unavailable', message: text },
          };
        }

        const pages = normalizeWikiContents(text, repo);
        return {
          status: 'ready',
          data: pages,
          fetchedAt: this.now(),
        };
      },
    });
  }

  async ask(repo: RepoRef, question: string): Promise<ProviderResult<WikiAnswer>> {
    const invalid = validateRepoRef(repo);
    if (invalid) {
      return { status: 'error', error: invalid };
    }
    const trimmedQuestion = question.trim();
    if (!trimmedQuestion) {
      return {
        status: 'error',
        error: { code: 'SchemaMismatch', message: 'Question must not be empty' },
      };
    }

    if (!this.breaker.canExecute()) {
      return {
        status: 'error',
        error: {
          code: 'Unavailable',
          message: `DeepWiki circuit breaker is open (retry in ${Math.ceil(this.breaker.remainingOpenMs() / 1000)}s)`,
        },
      };
    }

    const repoKey = `${repo.owner}/${repo.repo}`;
    try {
      const res = await this.client.callTool({
        aliases: ASK_ALIASES,
        repoValue: repoKey,
        extraArgs: { question: trimmedQuestion },
        timeoutMs: TIMEOUT_ASK_MS,
      });
      const text = extractDeepWikiText(res);
      if (res.isError) {
        if (isDeepWikiNotFoundText(text)) {
          this.breaker.recordSuccess();
          return {
            status: 'not_available',
            reason: text,
            actionUrl: this.actionUrl(repo),
            fetchedAt: this.now(),
          };
        }
        this.breaker.recordFailure();
        return {
          status: 'error',
          error: { code: 'Unavailable', message: text },
        };
      }

      this.breaker.recordSuccess();
      return {
        status: 'ready',
        data: normalizeWikiAnswer(text),
        fetchedAt: this.now(),
      };
    } catch (err) {
      this.breaker.recordFailure();
      return { status: 'error', error: toProviderError(err) };
    }
  }
}

