import { parseGitHubRepoUrl, type RepoRef } from '../../shared/repoParser';
import type { ProviderError, ProviderResult } from '../../shared/types';
import type { CacheLookup } from '../cache/cacheCommon';
import {
  CircuitBreaker,
  SingleFlight,
  toProviderError,
  withReadRetry,
  type RetryOptions,
} from '../resilience';

export interface CacheAdapter<T> {
  get(): Promise<CacheLookup<T>>;
  setReady(data: T): Promise<number>;
  setNotAvailable(reason: string, actionUrl: string): Promise<number>;
}

export function validateRepoRef(repo: RepoRef): ProviderError | null {
  if (!repo || typeof repo.owner !== 'string' || typeof repo.repo !== 'string') {
    return { code: 'InvalidRepo', message: 'Repository owner and name are required' };
  }
  const parsed = parseGitHubRepoUrl(`https://github.com/${repo.owner}/${repo.repo}`);
  if (
    !parsed ||
    parsed.owner !== repo.owner ||
    parsed.repo !== repo.repo
  ) {
    return {
      code: 'InvalidRepo',
      message: `Invalid GitHub repository reference: ${repo.owner}/${repo.repo}`,
    };
  }
  return null;
}

export async function executeCachedRead<T>(params: {
  repo: RepoRef;
  flightKey: string;
  singleFlight: SingleFlight;
  breaker: CircuitBreaker;
  cache: CacheAdapter<T>;
  retryOptions?: RetryOptions;
  forceRefresh?: boolean;
  bypassCache?: boolean;
  fetchRemote: () => Promise<ProviderResult<T>>;
}): Promise<ProviderResult<T>> {
  const invalid = validateRepoRef(params.repo);
  if (invalid) {
    return { status: 'error', error: invalid };
  }

  return params.singleFlight.run(params.flightKey, async () => {
    const cached = await params.cache.get();
    if (cached.state === 'fresh') {
      if (cached.entry.kind === 'ready') {
        if (!params.bypassCache) {
          return {
            status: 'ready',
            data: cached.entry.data,
            fetchedAt: cached.entry.fetchedAt,
          };
        }
      } else if (!params.forceRefresh && !params.bypassCache) {
        // forceRefresh bypasses negative (not_available) cache entries; bypassCache bypasses all fresh entries.
        return {
          status: 'not_available',
          reason: cached.entry.reason,
          actionUrl: cached.entry.actionUrl,
          fetchedAt: cached.entry.fetchedAt,
        };
      }
    }

    const staleFallback =
      cached.state === 'stale'
        ? cached.entry
        : cached.state === 'fresh' && cached.entry.kind === 'ready'
          ? cached.entry
          : null;

    if (!params.breaker.canExecute()) {
      const openError: ProviderError = {
        code: 'Unavailable',
        message: `Provider circuit breaker is open (retry in ${Math.ceil(params.breaker.remainingOpenMs() / 1000)}s)`,
      };
      if (staleFallback) {
        return {
          status: 'ready',
          data: staleFallback.data,
          fetchedAt: staleFallback.fetchedAt,
          stale: true,
          refreshError: openError,
        };
      }
      return { status: 'error', error: openError };
    }

    try {
      const remote = await withReadRetry(params.fetchRemote, params.retryOptions);
      if (remote.status === 'ready') {
        params.breaker.recordSuccess();
        const fetchedAt = await params.cache.setReady(remote.data);
        return { ...remote, fetchedAt };
      }
      if (remote.status === 'not_available') {
        params.breaker.recordSuccess();
        const fetchedAt = await params.cache.setNotAvailable(remote.reason, remote.actionUrl);
        return { ...remote, fetchedAt };
      }

      // Unexpected error returned as union
      params.breaker.recordFailure();
      if (staleFallback) {
        return {
          status: 'ready',
          data: staleFallback.data,
          fetchedAt: staleFallback.fetchedAt,
          stale: true,
          refreshError: remote.error,
        };
      }
      return remote;
    } catch (err) {
      const providerErr = toProviderError(err);
      params.breaker.recordFailure();
      if (staleFallback) {
        return {
          status: 'ready',
          data: staleFallback.data,
          fetchedAt: staleFallback.fetchedAt,
          stale: true,
          refreshError: providerErr,
        };
      }
      return { status: 'error', error: providerErr };
    }
  });
}

