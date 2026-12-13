import type { RepoRef } from '../../shared/repoParser';
import { CACHE_SCHEMA_VERSION } from '../../shared/types';
import {
  NEGATIVE_TTL_MS,
  POSITIVE_TTL_MS,
  buildCacheKey,
  estimateByteSize,
  evaluateCacheEntry,
  type CacheEntry,
  type CacheLookup,
} from './cacheCommon';

export interface StorageAreaLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export interface StorageCacheOptions {
  storage?: StorageAreaLike;
  schemaVersion?: number;
  now?: () => number;
  positiveTtlMs?: number;
  negativeTtlMs?: number;
}

export class StorageCache<T> {
  private readonly storage: StorageAreaLike;
  private readonly schemaVersion: number;
  private readonly now: () => number;
  private readonly positiveTtlMs: number;
  private readonly negativeTtlMs: number;

  constructor(options: StorageCacheOptions = {}) {
    this.storage = options.storage ?? chrome.storage.local;
    this.schemaVersion = options.schemaVersion ?? CACHE_SCHEMA_VERSION;
    this.now = options.now ?? (() => Date.now());
    this.positiveTtlMs = options.positiveTtlMs ?? POSITIVE_TTL_MS;
    this.negativeTtlMs = options.negativeTtlMs ?? NEGATIVE_TTL_MS;
  }

  async get(provider: string, kind: string, repo: RepoRef): Promise<CacheLookup<T>> {
    const key = buildCacheKey(provider, kind, repo, this.schemaVersion);
    try {
      const result = await this.storage.get(key);
      const entry = result[key] as CacheEntry<T> | undefined;
      return evaluateCacheEntry(entry, this.now(), this.schemaVersion);
    } catch {
      return { state: 'miss' };
    }
  }

  async setReady(provider: string, kind: string, repo: RepoRef, data: T): Promise<number> {
    const now = this.now();
    const key = buildCacheKey(provider, kind, repo, this.schemaVersion);
    const entry: CacheEntry<T> = {
      key,
      schemaVersion: this.schemaVersion,
      kind: 'ready',
      data,
      fetchedAt: now,
      expiresAt: now + this.positiveTtlMs,
      lastAccessedAt: now,
      byteSize: estimateByteSize(data),
    };
    try {
      await this.storage.set({ [key]: entry });
    } catch {
      // Cache write failure should not break provider response
    }
    return now;
  }

  async setNotAvailable(
    provider: string,
    kind: string,
    repo: RepoRef,
    reason: string,
    actionUrl: string
  ): Promise<number> {
    const now = this.now();
    const key = buildCacheKey(provider, kind, repo, this.schemaVersion);
    const entry: CacheEntry<T> = {
      key,
      schemaVersion: this.schemaVersion,
      kind: 'not_available',
      reason,
      actionUrl,
      fetchedAt: now,
      expiresAt: now + this.negativeTtlMs,
      lastAccessedAt: now,
      byteSize: estimateByteSize({ reason, actionUrl }),
    };
    try {
      await this.storage.set({ [key]: entry });
    } catch {
      // Ignore cache write errors
    }
    return now;
  }
}

