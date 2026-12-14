import type { RepoRef } from '../../shared/repoParser';
import type {
  DiagramResult,
  ProviderResult,
  WikiAnswer,
  WikiPage,
  WikiTopic,
} from '../../shared/types';

export interface WikiProvider {
  getStructure(
    repo: RepoRef,
    options?: { forceRefresh?: boolean }
  ): Promise<ProviderResult<WikiTopic[]>>;
  getWiki(
    repo: RepoRef,
    options?: { forceRefresh?: boolean }
  ): Promise<ProviderResult<WikiPage[]>>;
  ask(repo: RepoRef, question: string): Promise<ProviderResult<WikiAnswer>>;
}

export interface DiagramProvider {
  getDiagram(
    repo: RepoRef,
    options?: { forceRefresh?: boolean; bypassCache?: boolean }
  ): Promise<ProviderResult<DiagramResult>>;
}

