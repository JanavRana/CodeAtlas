export type ErrorCode =
  | 'InvalidRepo'
  | 'RateLimited'
  | 'Timeout'
  | 'Unavailable'
  | 'SchemaMismatch'
  | 'Unknown';

export interface ProviderError {
  code: ErrorCode;
  message: string;
  retryAfterMs?: number;
  statusCode?: number;
}

export type ProviderResult<T> =
  | {
      status: 'ready';
      data: T;
      fetchedAt: number;
      stale?: boolean;
      refreshError?: ProviderError;
    }
  | {
      status: 'not_available';
      reason: string;
      actionUrl: string;
      fetchedAt: number;
      stale?: boolean;
    }
  | {
      status: 'error';
      error: ProviderError;
    };

export interface WikiTopic {
  number: string;
  title: string;
  depth: number;
}

export interface SourceRef {
  path: string;
  url: string;
  startLine?: number;
  endLine?: number;
}

export interface WikiPage {
  index: number;
  title: string;
  markdown: string;
  sources: SourceRef[];
}

export interface WikiPageSlice {
  page: WikiPage;
  totalPages: number;
}

export interface WikiAnswer {
  text: string;
  searchUrl?: string;
}

export interface DiagramResult {
  repository: string;
  diagramUrl: string;
  githubUrl: string;
  stars: number | null;
  mermaid: string;
  explanation?: string;
  componentsText?: string;
}

export const CACHE_SCHEMA_VERSION = 1;

