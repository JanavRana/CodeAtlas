import type { RepoRef } from '../../shared/repoParser';
import type {
  DiagramResult,
  ProviderResult,
  WikiAnswer,
  WikiPage,
  WikiTopic,
} from '../../shared/types';

export interface WikiProvider {
  getStructure(repo: RepoRef): Promise<ProviderResult<WikiTopic[]>>;
  getWiki(repo: RepoRef): Promise<ProviderResult<WikiPage[]>>;
  ask(repo: RepoRef, question: string): Promise<ProviderResult<WikiAnswer>>;
}

export interface DiagramProvider {
  getDiagram(
    repo: RepoRef,
    options?: { forceRefresh?: boolean }
  ): Promise<ProviderResult<DiagramResult>>;
}

