import { sendWorkerMessage } from './messages';
import type { RepoRef } from './repoParser';
import type {
  DiagramResult,
  ProviderResult,
  WikiAnswer,
  WikiPageSlice,
  WikiTopic,
} from './types';

function unwrap<T>(
  res: { ok: true; result: ProviderResult<T> } | { ok: false; error: string }
): ProviderResult<T> {
  if (!res.ok) {
    return {
      status: 'error',
      error: {
        code: 'Unavailable',
        message: res.error,
      },
    };
  }
  return res.result;
}

export const workerClient = {
  async getStructure(
    repo: RepoRef,
    options?: { forceRefresh?: boolean }
  ): Promise<ProviderResult<WikiTopic[]>> {
    return unwrap(
      await sendWorkerMessage({
        type: 'GET_STRUCTURE',
        repo,
        ...(options?.forceRefresh ? { forceRefresh: true } : {}),
      })
    );
  },

  async getWikiPage(
    repo: RepoRef,
    pageIndex: number,
    options?: { forceRefresh?: boolean }
  ): Promise<ProviderResult<WikiPageSlice>> {
    return unwrap(
      await sendWorkerMessage({
        type: 'GET_WIKI_PAGE',
        repo,
        pageIndex,
        ...(options?.forceRefresh ? { forceRefresh: true } : {}),
      })
    );
  },

  async getDiagram(
    repo: RepoRef,
    options?: { forceRefresh?: boolean; bypassCache?: boolean }
  ): Promise<ProviderResult<DiagramResult>> {
    return unwrap(
      await sendWorkerMessage({
        type: 'GET_DIAGRAM',
        repo,
        ...(options?.forceRefresh ? { forceRefresh: true } : {}),
        ...(options?.bypassCache ? { bypassCache: true } : {}),
      })
    );
  },

  async askQuestion(repo: RepoRef, question: string): Promise<ProviderResult<WikiAnswer>> {
    return unwrap(await sendWorkerMessage({ type: 'ASK_QUESTION', repo, question }));
  },

  async getKnownWikiFiles(repo: RepoRef): Promise<string[]> {
    const res = await sendWorkerMessage({ type: 'GET_WIKI_KNOWN_FILES', repo });
    return res.ok ? res.paths : [];
  },
};

