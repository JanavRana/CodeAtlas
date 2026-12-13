import type { RepoRef } from '../../shared/repoParser';
import { CACHE_SCHEMA_VERSION, type WikiPage } from '../../shared/types';
import {
  NEGATIVE_TTL_MS,
  POSITIVE_TTL_MS,
  buildCacheKey,
  estimateByteSize,
  evaluateCacheEntry,
  type CacheEntry,
  type CacheLookup,
} from './cacheCommon';

export const DEFAULT_WIKI_CACHE_MAX_BYTES = 50 * 1024 * 1024; // 50 MB
const DB_NAME = 'codeatlas_cache';
const DB_VERSION = 1;
const STORE_NAME = 'wiki';

export interface WikiIdbCacheOptions {
  idbFactory?: IDBFactory;
  dbName?: string;
  schemaVersion?: number;
  maxBytes?: number;
  now?: () => number;
  positiveTtlMs?: number;
  negativeTtlMs?: number;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class WikiIdbCache {
  private readonly idbFactory: IDBFactory;
  private readonly dbName: string;
  private readonly schemaVersion: number;
  private readonly maxBytes: number;
  private readonly now: () => number;
  private readonly positiveTtlMs: number;
  private readonly negativeTtlMs: number;

  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(options: WikiIdbCacheOptions = {}) {
    this.idbFactory = options.idbFactory ?? globalThis.indexedDB;
    this.dbName = options.dbName ?? DB_NAME;
    this.schemaVersion = options.schemaVersion ?? CACHE_SCHEMA_VERSION;
    this.maxBytes = options.maxBytes ?? DEFAULT_WIKI_CACHE_MAX_BYTES;
    this.now = options.now ?? (() => Date.now());
    this.positiveTtlMs = options.positiveTtlMs ?? POSITIVE_TTL_MS;
    this.negativeTtlMs = options.negativeTtlMs ?? NEGATIVE_TTL_MS;
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      const req = this.idbFactory.open(this.dbName, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('byLastAccessed', 'lastAccessedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        this.dbPromise = null;
        reject(req.error ?? new Error('Failed to open IndexedDB'));
      };
    });
    return this.dbPromise;
  }

  async get(provider: string, repo: RepoRef): Promise<CacheLookup<WikiPage[]>> {
    const key = buildCacheKey(provider, 'wiki', repo, this.schemaVersion);
    try {
      const db = await this.openDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const entry = (await requestToPromise(store.get(key))) as
        | CacheEntry<WikiPage[]>
        | undefined;
      const evaluated = evaluateCacheEntry(entry, this.now(), this.schemaVersion);

      if (evaluated.state === 'fresh' && entry) {
        entry.lastAccessedAt = this.now();
        store.put(entry);
      }

      await txDone(tx);
      return evaluated;
    } catch {
      return { state: 'miss' };
    }
  }

  async setReady(provider: string, repo: RepoRef, pages: WikiPage[]): Promise<number> {
    const now = this.now();
    const key = buildCacheKey(provider, 'wiki', repo, this.schemaVersion);
    const provisional: CacheEntry<WikiPage[]> = {
      key,
      schemaVersion: this.schemaVersion,
      kind: 'ready',
      data: pages,
      fetchedAt: now,
      expiresAt: now + this.positiveTtlMs,
      lastAccessedAt: now,
      byteSize: 0,
    };
    provisional.byteSize = estimateByteSize(provisional);

    try {
      await this.putWithEviction(provisional);
    } catch {
      // Cache write failure should not break provider response
    }
    return now;
  }

  async setNotAvailable(
    provider: string,
    repo: RepoRef,
    reason: string,
    actionUrl: string
  ): Promise<number> {
    const now = this.now();
    const key = buildCacheKey(provider, 'wiki', repo, this.schemaVersion);
    const provisional: CacheEntry<WikiPage[]> = {
      key,
      schemaVersion: this.schemaVersion,
      kind: 'not_available',
      reason,
      actionUrl,
      fetchedAt: now,
      expiresAt: now + this.negativeTtlMs,
      lastAccessedAt: now,
      byteSize: 0,
    };
    provisional.byteSize = estimateByteSize(provisional);

    try {
      await this.putWithEviction(provisional);
    } catch {
      // Ignore cache write errors
    }
    return now;
  }

  private async putWithEviction(entry: CacheEntry<WikiPage[]>): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);

    await requestToPromise(store.put(entry));

    const allEntries = (await requestToPromise(store.getAll())) as Array<
      CacheEntry<WikiPage[]>
    >;
    let totalBytes = allEntries.reduce((sum, item) => sum + (item.byteSize || 0), 0);

    if (totalBytes > this.maxBytes) {
      const candidates = allEntries
        .filter((item) => item.key !== entry.key)
        .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);

      for (const victim of candidates) {
        if (totalBytes <= this.maxBytes) break;
        await requestToPromise(store.delete(victim.key));
        totalBytes -= victim.byteSize || 0;
      }
    }

    await txDone(tx);
  }

  async getStats(): Promise<{ keys: string[]; totalBytes: number }> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const allEntries = (await requestToPromise(store.getAll())) as Array<
      CacheEntry<WikiPage[]>
    >;
    await txDone(tx);
    return {
      keys: allEntries.map((e) => e.key),
      totalBytes: allEntries.reduce((sum, e) => sum + (e.byteSize || 0), 0),
    };
  }

  async clear(): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    await requestToPromise(tx.objectStore(STORE_NAME).clear());
    await txDone(tx);
  }
}

