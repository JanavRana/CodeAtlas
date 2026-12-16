import type { WorkerRequest, WorkerResponse } from '../shared/messages';
import { StorageCache } from './cache/storageCache';
import { WikiIdbCache } from './cache/wikiIdbCache';
import { DeepWikiMcpProvider } from './providers/deepwikiProvider';
import { GitDiagramMcpProvider } from './providers/gitdiagramProvider';
import type { DiagramProvider, WikiProvider } from './providers/types';

const wikiIdbCache = new WikiIdbCache();
const wikiProvider: WikiProvider = new DeepWikiMcpProvider({
  structureCache: new StorageCache(),
  wikiCache: wikiIdbCache,
});
const diagramProvider: DiagramProvider = new GitDiagramMcpProvider({
  cache: new StorageCache(),
});

async function handleWorkerRequest(message: WorkerRequest): Promise<WorkerResponse> {
  if (!message || typeof message !== 'object') {
    return { ok: false, error: 'Malformed request' };
  }

  switch (message.type) {
    case 'PING': {
      const manifest = chrome.runtime.getManifest();
      return {
        ok: true,
        type: 'PONG',
        receivedAt: Date.now(),
        version: manifest.version,
      };
    }

    case 'GET_STRUCTURE': {
      const result = await wikiProvider.getStructure(message.repo, {
        forceRefresh: message.forceRefresh,
      });
      return { ok: true, result };
    }

    case 'GET_WIKI_PAGE': {
      const wikiRes = await wikiProvider.getWiki(message.repo, {
        forceRefresh: message.forceRefresh,
      });
      if (wikiRes.status !== 'ready') {
        return { ok: true, result: wikiRes };
      }

      const pages = wikiRes.data;
      const idx = Math.trunc(message.pageIndex);
      if (idx < 0 || idx >= pages.length) {
        return {
          ok: true,
          result: {
            status: 'error',
            error: {
              code: 'SchemaMismatch',
              message: `Wiki page index ${message.pageIndex} out of bounds (totalPages=${pages.length})`,
            },
          },
        };
      }

      return {
        ok: true,
        result: {
          status: 'ready',
          data: {
            page: pages[idx],
            totalPages: pages.length,
          },
          fetchedAt: wikiRes.fetchedAt,
          ...(wikiRes.stale ? { stale: true } : {}),
          ...(wikiRes.refreshError ? { refreshError: wikiRes.refreshError } : {}),
        },
      };
    }

    case 'GET_DIAGRAM': {
      const result = await diagramProvider.getDiagram(message.repo, {
        forceRefresh: message.forceRefresh,
        bypassCache: message.bypassCache,
      });
      return { ok: true, result };
    }

    case 'ASK_QUESTION': {
      // Privacy: never log user questions or model answers.
      const result = await wikiProvider.ask(message.repo, message.question);
      return { ok: true, result };
    }

    case 'GET_WIKI_KNOWN_FILES': {
      // Read-only cache lookup for known repo paths (never triggers a network call).
      const cached = await wikiIdbCache.get('deepwiki', message.repo);
      if (cached.state !== 'miss' && cached.entry.kind === 'ready') {
        const seen = new Set<string>();
        for (const page of cached.entry.data) {
          for (const source of page.sources) {
            if (source.path) seen.add(source.path);
          }
        }
        return { ok: true, paths: Array.from(seen) };
      }
      return { ok: true, paths: [] };
    }

    case 'CLEAR_CACHES': {
      await wikiIdbCache.clear();
      const all = await chrome.storage.local.get(null);
      const cacheKeys = Object.keys(all).filter((k) => k.startsWith('codeatlas:cache:'));
      if (cacheKeys.length > 0) {
        await chrome.storage.local.remove(cacheKeys);
      }
      return { ok: true, clearedStorageKeys: cacheKeys.length };
    }

    default:
      return { ok: false, error: 'Unsupported message type' };
  }
}

chrome.runtime.onMessage.addListener(
  (message: WorkerRequest, _sender, sendResponse: (res: WorkerResponse) => void) => {
    void handleWorkerRequest(message)
      .then(sendResponse)
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return true;
  }
);

if (import.meta.env.DEV) {
  const debugApi = {
    wikiProvider,
    diagramProvider,
    getStructure: (owner: string, repo: string) =>
      wikiProvider.getStructure({ owner, repo }),
    getWiki: (owner: string, repo: string) => wikiProvider.getWiki({ owner, repo }),
    ask: (owner: string, repo: string, question: string) =>
      wikiProvider.ask({ owner, repo }, question),
    getDiagram: (owner: string, repo: string) =>
      diagramProvider.getDiagram({ owner, repo }),
    clearWikiCache: () => wikiIdbCache.clear(),
  };
  (globalThis as Record<string, unknown>).codeatlasDebug = debugApi;
}
