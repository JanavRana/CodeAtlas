import type { RepoRef } from '../../shared/repoParser';
import type { DiagramResult, ProviderResult } from '../../shared/types';
import { buildCacheKey } from '../cache/cacheCommon';
import { StorageCache } from '../cache/storageCache';
import { McpClient } from '../mcp/mcpClient';
import { normalizeGitDiagramResult } from '../normalizers/gitdiagramNormalizer';
import {
  CircuitBreaker,
  SingleFlight,
  TIMEOUT_DIAGRAM_MS,
  type RetryOptions,
} from '../resilience';
import { executeCachedRead } from './cachedRead';
import type { DiagramProvider } from './types';

export const GITDIAGRAM_ENDPOINT = 'https://gitdiagram.com/mcp';

const DIAGRAM_ALIASES = ['get_repository_diagram'];

export interface GitDiagramProviderOptions {
  client?: McpClient;
  cache?: StorageCache<DiagramResult>;
  breaker?: CircuitBreaker;
  singleFlight?: SingleFlight;
  retryOptions?: RetryOptions;
  now?: () => number;
}

export class GitDiagramMcpProvider implements DiagramProvider {
  private readonly client: McpClient;
  private readonly cache: StorageCache<DiagramResult>;
  private readonly breaker: CircuitBreaker;
  private readonly singleFlight: SingleFlight;
  private readonly retryOptions?: RetryOptions;
  private readonly now: () => number;

  constructor(options: GitDiagramProviderOptions = {}) {
    this.client = options.client ?? new McpClient({ endpoint: GITDIAGRAM_ENDPOINT });
    this.cache = options.cache ?? new StorageCache<DiagramResult>();
    this.breaker = options.breaker ?? new CircuitBreaker();
    this.singleFlight = options.singleFlight ?? new SingleFlight();
    this.retryOptions = options.retryOptions;
    this.now = options.now ?? (() => Date.now());
  }

  async getDiagram(
    repo: RepoRef,
    options?: { forceRefresh?: boolean; bypassCache?: boolean }
  ): Promise<ProviderResult<DiagramResult>> {
    const repoKey = `${repo.owner}/${repo.repo}`;
    return executeCachedRead({
      repo,
      flightKey: buildCacheKey('gitdiagram', 'diagram', repo),
      singleFlight: this.singleFlight,
      breaker: this.breaker,
      retryOptions: this.retryOptions,
      forceRefresh: options?.forceRefresh,
      bypassCache: options?.bypassCache,
      cache: {
        get: () => this.cache.get('gitdiagram', 'diagram', repo),
        setReady: (data) => this.cache.setReady('gitdiagram', 'diagram', repo, data),
        setNotAvailable: (reason, actionUrl) =>
          this.cache.setNotAvailable('gitdiagram', 'diagram', repo, reason, actionUrl),
      },
      fetchRemote: async () => {
        const res = await this.client.callTool({
          aliases: DIAGRAM_ALIASES,
          repoValue: repoKey,
          timeoutMs: TIMEOUT_DIAGRAM_MS,
        });
        if (res.isError) {
          const msg = res.content?.[0]?.text ?? 'GitDiagram returned an error result';
          return {
            status: 'error',
            error: { code: 'Unavailable', message: msg },
          };
        }
        return normalizeGitDiagramResult(res, repo, this.now());
      },
    });
  }
}

