import {
  isContextInvalidatedError,
  isExtensionContextValid,
  markExtensionContextInvalidated,
} from '../content/extensionContext';
import type { RepoRef } from './repoParser';
import type {
  DiagramResult,
  ProviderResult,
  WikiAnswer,
  WikiPageSlice,
  WikiTopic,
} from './types';

export type WorkerRequest =
  | {
      type: 'PING';
      timestamp: number;
    }
  | {
      type: 'GET_STRUCTURE';
      repo: RepoRef;
      forceRefresh?: boolean;
    }
  | {
      type: 'GET_WIKI_PAGE';
      repo: RepoRef;
      pageIndex: number;
      forceRefresh?: boolean;
    }
  | {
      type: 'GET_DIAGRAM';
      repo: RepoRef;
      forceRefresh?: boolean;
      bypassCache?: boolean;
    }
  | {
      type: 'ASK_QUESTION';
      repo: RepoRef;
      question: string;
    }
  | {
      type: 'GET_WIKI_KNOWN_FILES';
      repo: RepoRef;
    }
  | {
      type: 'CLEAR_CACHES';
    };

export type PongResponse =
  | {
      ok: true;
      type: 'PONG';
      receivedAt: number;
      version: string;
    }
  | {
      ok: false;
      error: string;
    };

export type ProviderWorkerResponse<T> =
  | {
      ok: true;
      result: ProviderResult<T>;
    }
  | {
      ok: false;
      error: string;
    };

export type KnownFilesWorkerResponse =
  | {
      ok: true;
      paths: string[];
    }
  | {
      ok: false;
      error: string;
    };

export type ClearCachesWorkerResponse =
  | {
      ok: true;
      clearedStorageKeys: number;
    }
  | {
      ok: false;
      error: string;
    };

export type WorkerResponse =
  | PongResponse
  | ProviderWorkerResponse<WikiTopic[]>
  | ProviderWorkerResponse<WikiPageSlice>
  | ProviderWorkerResponse<DiagramResult>
  | ProviderWorkerResponse<WikiAnswer>
  | KnownFilesWorkerResponse
  | ClearCachesWorkerResponse;

export async function sendWorkerMessage(
  request: { type: 'PING'; timestamp: number }
): Promise<PongResponse>;
export async function sendWorkerMessage(
  request: { type: 'GET_STRUCTURE'; repo: RepoRef; forceRefresh?: boolean }
): Promise<ProviderWorkerResponse<WikiTopic[]>>;
export async function sendWorkerMessage(
  request: { type: 'GET_WIKI_PAGE'; repo: RepoRef; pageIndex: number; forceRefresh?: boolean }
): Promise<ProviderWorkerResponse<WikiPageSlice>>;
export async function sendWorkerMessage(
  request: { type: 'GET_DIAGRAM'; repo: RepoRef; forceRefresh?: boolean; bypassCache?: boolean }
): Promise<ProviderWorkerResponse<DiagramResult>>;
export async function sendWorkerMessage(
  request: { type: 'ASK_QUESTION'; repo: RepoRef; question: string }
): Promise<ProviderWorkerResponse<WikiAnswer>>;
export async function sendWorkerMessage(
  request: { type: 'GET_WIKI_KNOWN_FILES'; repo: RepoRef }
): Promise<KnownFilesWorkerResponse>;
export async function sendWorkerMessage(
  request: { type: 'CLEAR_CACHES' }
): Promise<ClearCachesWorkerResponse>;
export async function sendWorkerMessage(request: WorkerRequest): Promise<WorkerResponse> {
  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return {
      ok: false,
      error: 'CodeAtlas was updated or reloaded. Refresh the page to continue.',
    };
  }

  try {
    const response = (await chrome.runtime.sendMessage(request)) as WorkerResponse | undefined;
    if (!response) {
      return { ok: false, error: 'Empty response from background worker' };
    }
    return response;
  } catch (err) {
    if (isContextInvalidatedError(err)) {
      markExtensionContextInvalidated();
      return {
        ok: false,
        error: 'CodeAtlas was updated or reloaded. Refresh the page to continue.',
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
