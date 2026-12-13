import type { RepoRef } from '../../shared/repoParser';
import { CACHE_SCHEMA_VERSION } from '../../shared/types';

export const POSITIVE_TTL_MS = 24 * 60 * 60 * 1000;
export const NEGATIVE_TTL_MS = 60 * 1000;

export type CacheEntry<T> =
  | {
      key: string;
      schemaVersion: number;
      kind: 'ready';
      data: T;
      fetchedAt: number;
      expiresAt: number;
      lastAccessedAt: number;
      byteSize: number;
    }
  | {
      key: string;
      schemaVersion: number;
      kind: 'not_available';
      reason: string;
      actionUrl: string;
      fetchedAt: number;
      expiresAt: number;
      lastAccessedAt: number;
      byteSize: number;
    };

export type CacheLookup<T> =
  | { state: 'miss' }
  | { state: 'fresh'; entry: CacheEntry<T> }
  | { state: 'stale'; entry: Extract<CacheEntry<T>, { kind: 'ready' }> };

export function buildCacheKey(
  provider: string,
  kind: string,
  repo: RepoRef,
  schemaVersion: number = CACHE_SCHEMA_VERSION
): string {
  return `codeatlas:cache:v${schemaVersion}:${provider.toLowerCase()}:${kind.toLowerCase()}:${repo.owner.toLowerCase()}/${repo.repo.toLowerCase()}`;
}

export function estimateByteSize(value: unknown): number {
  const json = JSON.stringify(value);
  return new TextEncoder().encode(json).byteLength;
}

export function evaluateCacheEntry<T>(
  entry: CacheEntry<T> | undefined,
  now: number,
  expectedSchemaVersion: number = CACHE_SCHEMA_VERSION
): CacheLookup<T> {
  if (!entry || typeof entry !== 'object') return { state: 'miss' };
  if (entry.schemaVersion !== expectedSchemaVersion) return { state: 'miss' };

  if (now < entry.expiresAt) {
    return { state: 'fresh', entry };
  }

  if (entry.kind === 'ready') {
    return { state: 'stale', entry };
  }

  return { state: 'miss' };
}

