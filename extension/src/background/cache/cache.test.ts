import { indexedDB } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import type { WikiPage } from '../../shared/types';
import { StorageCache, type StorageAreaLike } from './storageCache';
import { WikiIdbCache } from './wikiIdbCache';
import { SingleFlight } from '../resilience';

class MemoryStorageArea implements StorageAreaLike {
  readonly data = new Map<string, unknown>();

  async get(keys: string | string[]): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const k of Array.isArray(keys) ? keys : [keys]) {
      if (this.data.has(k)) out[k] = this.data.get(k);
    }
    return out;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    for (const [k, v] of Object.entries(items)) this.data.set(k, v);
  }

  async remove(keys: string | string[]): Promise<void> {
    for (const k of Array.isArray(keys) ? keys : [keys]) this.data.delete(k);
  }
}

describe('Caches and SingleFlight', () => {
  it('honors 24h positive TTL, 60s negative TTL, case-insensitive repo key, and schema version change', async () => {
    let now = 1_700_000_000_000;
    const storage = new MemoryStorageArea();
    const cacheV1 = new StorageCache<string[]>({ storage, schemaVersion: 1, now: () => now });

    await cacheV1.setReady('deepwiki', 'structure', { owner: 'Facebook', repo: 'React' }, ['1']);
    const hit = await cacheV1.get('deepwiki', 'structure', { owner: 'facebook', repo: 'react' });
    expect(hit.state).toBe('fresh');

    // Advance 25h -> stale
    now += 25 * 60 * 60 * 1000;
    const stale = await cacheV1.get('deepwiki', 'structure', { owner: 'facebook', repo: 'react' });
    expect(stale.state).toBe('stale');

    // Schema version bump -> miss
    const cacheV2 = new StorageCache<string[]>({ storage, schemaVersion: 2, now: () => now });
    const bumpMiss = await cacheV2.get('deepwiki', 'structure', {
      owner: 'facebook',
      repo: 'react',
    });
    expect(bumpMiss.state).toBe('miss');

    // Negative TTL = 60s
    await cacheV1.setNotAvailable(
      'deepwiki',
      'structure',
      { owner: 'a', repo: 'b' },
      'Not found',
      'https://deepwiki.com/a/b'
    );
    now += 30_000;
    expect((await cacheV1.get('deepwiki', 'structure', { owner: 'a', repo: 'b' })).state).toBe(
      'fresh'
    );
    now += 31_000;
    expect((await cacheV1.get('deepwiki', 'structure', { owner: 'a', repo: 'b' })).state).toBe(
      'miss'
    );
  });

  it('evicts least-recently-used wiki entries in IndexedDB when exceeding byte budget', async () => {
    let now = 1_000_000;
    const pagePayload = (label: string): WikiPage[] => [
      { index: 0, title: label, markdown: 'x'.repeat(400), sources: [] },
    ];

    // Each stored entry is ~600 bytes; cap at 1400 bytes so 2 fit and 3rd triggers LRU eviction
    const idb = new WikiIdbCache({
      idbFactory: indexedDB,
      dbName: `lru-test-${Math.random()}`,
      maxBytes: 1400,
      now: () => now,
    });

    await idb.setReady('deepwiki', { owner: 'org', repo: 'first' }, pagePayload('first'));
    now += 100;
    await idb.setReady('deepwiki', { owner: 'org', repo: 'second' }, pagePayload('second'));
    now += 100;

    // Access 'first' so 'second' becomes the LRU entry
    const firstLookup = await idb.get('deepwiki', { owner: 'org', repo: 'first' });
    expect(firstLookup.state).toBe('fresh');
    now += 100;

    // Adding 'third' should evict 'second', keeping 'first' and 'third'
    await idb.setReady('deepwiki', { owner: 'org', repo: 'third' }, pagePayload('third'));

    const stats = await idb.getStats();
    expect(stats.totalBytes).toBeLessThanOrEqual(1400);
    expect(stats.keys.some((k) => k.endsWith('org/first'))).toBe(true);
    expect(stats.keys.some((k) => k.endsWith('org/third'))).toBe(true);
    expect(stats.keys.some((k) => k.endsWith('org/second'))).toBe(false);
  });

  it('deduplicates concurrent identical requests with SingleFlight', async () => {
    const sf = new SingleFlight();
    let resolveFn: (v: string) => void = () => {};
    const factory = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveFn = resolve;
        })
    );

    const p1 = sf.run('k1', factory);
    const p2 = sf.run('k1', factory);
    expect(factory).toHaveBeenCalledTimes(1);

    resolveFn('done');
    expect(await Promise.all([p1, p2])).toEqual(['done', 'done']);

    // Subsequent call after completion runs fresh
    const factory2 = vi.fn(async () => 'second');
    expect(await sf.run('k1', factory2)).toBe('second');
  });
});

