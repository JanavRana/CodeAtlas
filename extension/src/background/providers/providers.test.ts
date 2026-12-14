import { indexedDB } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WikiPage, WikiTopic } from '../../shared/types';
import { StorageCache, type StorageAreaLike } from '../cache/storageCache';
import { WikiIdbCache } from '../cache/wikiIdbCache';
import { McpClient } from '../mcp/mcpClient';
import { CircuitBreaker, SingleFlight } from '../resilience';
import { DeepWikiMcpProvider } from './deepwikiProvider';
import { GitDiagramMcpProvider } from './gitdiagramProvider';

class MemoryStorageArea implements StorageAreaLike {
  private readonly map = new Map<string, unknown>();

  async get(keys: string | string[]): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const k of Array.isArray(keys) ? keys : [keys]) {
      if (this.map.has(k)) out[k] = this.map.get(k);
    }
    return out;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    for (const [k, v] of Object.entries(items)) this.map.set(k, v);
  }

  async remove(keys: string | string[]): Promise<void> {
    for (const k of Array.isArray(keys) ? keys : [keys]) this.map.delete(k);
  }
}

function makeRpcResponse(id: number | undefined, result: unknown) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('DeepWikiMcpProvider and GitDiagramMcpProvider', () => {
  let storage: MemoryStorageArea;
  let wikiCache: WikiIdbCache;
  let nowMs: number;

  beforeEach(async () => {
    storage = new MemoryStorageArea();
    nowMs = 1_700_000_000_000;
    wikiCache = new WikiIdbCache({
      idbFactory: indexedDB,
      dbName: `test-providers-${Math.random()}`,
      now: () => nowMs,
    });
  });

  it('retries 5xx on reads and succeeds on later attempt, while never retrying 429', async () => {
    let structureCalls = 0;
    const fetchMock: typeof fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        id?: number;
        method: string;
        params?: { name?: string };
      };
      if (body.method === 'initialize') return makeRpcResponse(body.id, {});
      if (body.method === 'notifications/initialized') return new Response('', { status: 202 });
      if (body.method === 'tools/list') {
        return makeRpcResponse(body.id, {
          tools: [
            {
              name: 'read_wiki_structure',
              inputSchema: { properties: { repoName: { type: 'string' } }, required: ['repoName'] },
            },
            {
              name: 'ask_question',
              inputSchema: {
                properties: { repoName: { type: 'string' }, question: { type: 'string' } },
                required: ['repoName', 'question'],
              },
            },
          ],
        });
      }
      if (body.params?.name === 'read_wiki_structure') {
        structureCalls += 1;
        if (structureCalls === 1) {
          return new Response('Bad Gateway', { status: 502 });
        }
        return makeRpcResponse(body.id, {
          structuredContent: { result: '- 1 Overview\n  - 1.1 Intro' },
          isError: false,
        });
      }
      return new Response('Rate limited', { status: 429, headers: { 'Retry-After': '10' } });
    });

    const provider = new DeepWikiMcpProvider({
      client: new McpClient({ endpoint: 'https://mcp.deepwiki.com/mcp', fetchImpl: fetchMock }),
      structureCache: new StorageCache<WikiTopic[]>({ storage, now: () => nowMs }),
      wikiCache,
      breaker: new CircuitBreaker({ now: () => nowMs }),
      singleFlight: new SingleFlight(),
      retryOptions: { maxRetries: 2, baseDelayMs: 1, sleep: async () => {} },
      now: () => nowMs,
    });

    const res = await provider.getStructure({ owner: 'facebook', repo: 'react' });
    expect(res.status).toBe('ready');
    expect(structureCalls).toBe(2);

    const askRes = await provider.ask({ owner: 'facebook', repo: 'react' }, 'How does it work?');
    expect(askRes.status).toBe('error');
    if (askRes.status === 'error') {
      expect(askRes.error.code).toBe('RateLimited');
      expect(askRes.error.retryAfterMs).toBe(10000);
    }
  });

  it('maps DeepWiki isError "Repository not found" to not_available and handles InvalidRepo', async () => {
    const fetchMock: typeof fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { id?: number; method: string };
      if (body.method === 'initialize') return makeRpcResponse(body.id, {});
      if (body.method === 'notifications/initialized') return new Response('', { status: 202 });
      if (body.method === 'tools/list') {
        return makeRpcResponse(body.id, {
          tools: [
            {
              name: 'read_wiki_structure',
              inputSchema: { properties: { repoName: { type: 'string' } }, required: ['repoName'] },
            },
          ],
        });
      }
      return makeRpcResponse(body.id, {
        isError: true,
        content: [
          {
            type: 'text',
            text: 'Error fetching wiki for JanavRana/CodeAtlas: Repository not found. Visit https://deepwiki.com/JanavRana/CodeAtlas to index it.',
          },
        ],
      });
    });

    const provider = new DeepWikiMcpProvider({
      client: new McpClient({ endpoint: 'https://mcp.deepwiki.com/mcp', fetchImpl: fetchMock }),
      structureCache: new StorageCache<WikiTopic[]>({ storage, now: () => nowMs }),
      wikiCache,
      now: () => nowMs,
    });

    const missing = await provider.getStructure({ owner: 'JanavRana', repo: 'CodeAtlas' });
    expect(missing.status).toBe('not_available');
    if (missing.status === 'not_available') {
      expect(missing.actionUrl).toBe('https://deepwiki.com/JanavRana/CodeAtlas');
    }

    const invalid = await provider.getStructure({ owner: 'settings', repo: 'profile' });
    expect(invalid.status).toBe('error');
    if (invalid.status === 'error') {
      expect(invalid.error.code).toBe('InvalidRepo');
    }
  });

  it('returns stale-while-error when cached wiki expires and refresh fails', async () => {
    const cachedPages: WikiPage[] = [
      { index: 0, title: 'Overview', markdown: 'Cached body', sources: [] },
    ];
    await wikiCache.setReady('deepwiki', { owner: 'facebook', repo: 'react' }, cachedPages);

    // Advance past 24h TTL
    nowMs += 25 * 60 * 60 * 1000;

    const failingFetch: typeof fetch = vi.fn(async () => new Response('Down', { status: 503 }));
    const provider = new DeepWikiMcpProvider({
      client: new McpClient({ endpoint: 'https://mcp.deepwiki.com/mcp', fetchImpl: failingFetch }),
      structureCache: new StorageCache<WikiTopic[]>({ storage, now: () => nowMs }),
      wikiCache,
      retryOptions: { maxRetries: 1, baseDelayMs: 1, sleep: async () => {} },
      now: () => nowMs,
    });

    const res = await provider.getWiki({ owner: 'facebook', repo: 'react' });
    expect(res.status).toBe('ready');
    if (res.status === 'ready') {
      expect(res.stale).toBe(true);
      expect(res.data[0].title).toBe('Overview');
      expect(res.refreshError?.code).toBe('Unavailable');
    }
  });

  it('handles GitDiagram missing and found states via _meta', async () => {
    const fetchMock: typeof fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        id?: number;
        method: string;
        params?: { arguments?: { repository?: string } };
      };
      if (body.method === 'initialize') return makeRpcResponse(body.id, {});
      if (body.method === 'notifications/initialized') return new Response('', { status: 202 });
      if (body.method === 'tools/list') {
        return makeRpcResponse(body.id, {
          tools: [
            {
              name: 'get_repository_diagram',
              inputSchema: {
                properties: { repository: { type: 'string' } },
                required: ['repository'],
              },
            },
          ],
        });
      }
      const repoArg = body.params?.arguments?.repository;
      if (repoArg === 'missing/repo') {
        return makeRpcResponse(body.id, {
          _meta: {
            'com.gitdiagram/diagram': {
              status: 'missing',
              diagramUrl: 'https://gitdiagram.com/missing/repo',
            },
          },
          content: [{ type: 'text', text: 'GitDiagram has no diagram of missing/repo yet.' }],
        });
      }
      return makeRpcResponse(body.id, {
        _meta: {
          'com.gitdiagram/diagram': {
            status: 'found',
            repository: 'facebook/react',
            diagramUrl: 'https://gitdiagram.com/facebook/react',
            githubUrl: 'https://github.com/facebook/react',
            stars: 252611,
            mermaid: 'flowchart TD\nA-->B',
          },
        },
        content: [{ type: 'text', text: '## Explanation\nReact arch.' }],
      });
    });

    const provider = new GitDiagramMcpProvider({
      client: new McpClient({ endpoint: 'https://gitdiagram.com/mcp', fetchImpl: fetchMock }),
      cache: new StorageCache({ storage, now: () => nowMs }),
      now: () => nowMs,
    });

    const missing = await provider.getDiagram({ owner: 'missing', repo: 'repo' });
    expect(missing.status).toBe('not_available');

    const ready = await provider.getDiagram({ owner: 'facebook', repo: 'react' });
    expect(ready.status).toBe('ready');
    if (ready.status === 'ready') {
      expect(ready.data.mermaid).toBe('flowchart TD\nA-->B');
    }
  });

  it('forceRefresh bypasses only the negative (not_available) cache and keeps fresh ready cache hits', async () => {
    let diagramCalls = 0;
    let isGeneratedNow = false;

    const fetchMock: typeof fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        id?: number;
        method: string;
      };
      if (body.method === 'initialize') return makeRpcResponse(body.id, {});
      if (body.method === 'notifications/initialized') return new Response('', { status: 202 });
      if (body.method === 'tools/list') {
        return makeRpcResponse(body.id, {
          tools: [
            {
              name: 'get_repository_diagram',
              inputSchema: {
                properties: { repository: { type: 'string' } },
                required: ['repository'],
              },
            },
          ],
        });
      }
      diagramCalls += 1;
      if (!isGeneratedNow) {
        return makeRpcResponse(body.id, {
          _meta: {
            'com.gitdiagram/diagram': {
              status: 'missing',
              diagramUrl: 'https://gitdiagram.com/sindresorhus/is-odd',
            },
          },
          content: [{ type: 'text', text: 'No diagram yet.' }],
        });
      }
      return makeRpcResponse(body.id, {
        _meta: {
          'com.gitdiagram/diagram': {
            status: 'found',
            repository: 'sindresorhus/is-odd',
            diagramUrl: 'https://gitdiagram.com/sindresorhus/is-odd',
            githubUrl: 'https://github.com/sindresorhus/is-odd',
            stars: 200,
            mermaid: 'flowchart TD\nA-->B',
          },
        },
        content: [{ type: 'text', text: '## Explanation\nisOdd.' }],
      });
    });

    const provider = new GitDiagramMcpProvider({
      client: new McpClient({ endpoint: 'https://gitdiagram.com/mcp', fetchImpl: fetchMock }),
      cache: new StorageCache({ storage, now: () => nowMs }),
      now: () => nowMs,
    });

    const repo = { owner: 'sindresorhus', repo: 'is-odd' };

    // 1. Initial call returns not_available and caches it for 60s
    const first = await provider.getDiagram(repo);
    expect(first.status).toBe('not_available');
    expect(diagramCalls).toBe(1);

    // 2. Normal call 10s later hits negative cache (no remote call)
    nowMs += 10_000;
    isGeneratedNow = true;
    const cachedMissing = await provider.getDiagram(repo);
    expect(cachedMissing.status).toBe('not_available');
    expect(diagramCalls).toBe(1);

    // 3. forceRefresh bypasses negative cache -> gets newly generated diagram
    const refreshed = await provider.getDiagram(repo, { forceRefresh: true });
    expect(refreshed.status).toBe('ready');
    expect(diagramCalls).toBe(2);

    // 4. forceRefresh does NOT bypass a fresh positive (ready) cache entry
    const stillCached = await provider.getDiagram(repo, { forceRefresh: true });
    expect(stillCached.status).toBe('ready');
    expect(diagramCalls).toBe(2);

    // 5. Explicit bypassCache: true bypasses a fresh ready cache entry (used by Reload button)
    const reloaded = await provider.getDiagram(repo, { forceRefresh: true, bypassCache: true });
    expect(reloaded.status).toBe('ready');
    expect(diagramCalls).toBe(3);
  });

  it('forceRefresh on DeepWiki getStructure and getWiki bypasses only negative cache', async () => {
    let structureCalls = 0;
    let wikiCalls = 0;
    let indexedNow = false;

    const fetchMock: typeof fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        id?: number;
        method: string;
        params?: { name?: string };
      };
      if (body.method === 'initialize') return makeRpcResponse(body.id, {});
      if (body.method === 'notifications/initialized') return new Response('', { status: 202 });
      if (body.method === 'tools/list') {
        return makeRpcResponse(body.id, {
          tools: [
            {
              name: 'read_wiki_structure',
              inputSchema: { properties: { repoName: { type: 'string' } }, required: ['repoName'] },
            },
            {
              name: 'read_wiki_contents',
              inputSchema: { properties: { repoName: { type: 'string' } }, required: ['repoName'] },
            },
          ],
        });
      }
      if (body.params?.name === 'read_wiki_structure') {
        structureCalls += 1;
        if (!indexedNow) {
          return makeRpcResponse(body.id, {
            content: [{ type: 'text', text: 'Error fetching wiki: Repository not found.' }],
            isError: true,
          });
        }
        return makeRpcResponse(body.id, {
          structuredContent: { result: '- 1 Overview\n  - 1.1 Details' },
          isError: false,
        });
      }
      wikiCalls += 1;
      if (!indexedNow) {
        return makeRpcResponse(body.id, {
          content: [{ type: 'text', text: 'Error fetching wiki: Repository not found.' }],
          isError: true,
        });
      }
      return makeRpcResponse(body.id, {
        structuredContent: { result: '# Page: Overview\n\nHi\n\n# Page: Details\n\nMore' },
        isError: false,
      });
    });

    const provider = new DeepWikiMcpProvider({
      client: new McpClient({ endpoint: 'https://mcp.deepwiki.com/mcp', fetchImpl: fetchMock }),
      structureCache: new StorageCache<WikiTopic[]>({ storage, now: () => nowMs }),
      wikiCache,
      now: () => nowMs,
    });

    const repo = { owner: 'sindresorhus', repo: 'is-odd' };

    expect((await provider.getStructure(repo)).status).toBe('not_available');
    expect((await provider.getWiki(repo)).status).toBe('not_available');
    expect(structureCalls).toBe(1);
    expect(wikiCalls).toBe(1);

    // 15s later (inside 60s negative TTL), normal read hits negative cache
    nowMs += 15_000;
    indexedNow = true;
    expect((await provider.getStructure(repo)).status).toBe('not_available');
    expect((await provider.getWiki(repo)).status).toBe('not_available');
    expect(structureCalls).toBe(1);
    expect(wikiCalls).toBe(1);

    // forceRefresh bypasses negative cache -> ready
    const freshStruct = await provider.getStructure(repo, { forceRefresh: true });
    const freshWiki = await provider.getWiki(repo, { forceRefresh: true });
    expect(freshStruct.status).toBe('ready');
    expect(freshWiki.status).toBe('ready');
    expect(structureCalls).toBe(2);
    expect(wikiCalls).toBe(2);

    // forceRefresh keeps fresh positive ready cache
    await provider.getStructure(repo, { forceRefresh: true });
    await provider.getWiki(repo, { forceRefresh: true });
    expect(structureCalls).toBe(2);
    expect(wikiCalls).toBe(2);
  });
});

