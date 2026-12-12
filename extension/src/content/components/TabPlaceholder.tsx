import { useState } from 'react';
import type { RepoRef } from '../../shared/repoParser';

export type OverlayTab = 'overview' | 'diagram' | 'ask';
export type PlaceholderState = 'empty' | 'loading' | 'not-available' | 'error';

interface TabPlaceholderProps {
  tab: OverlayTab;
  repo: RepoRef;
  state: PlaceholderState;
}

const TAB_LABELS: Record<OverlayTab, string> = {
  overview: 'Overview',
  diagram: 'Diagram',
  ask: 'Ask',
};

export function TabPlaceholder({ tab, repo, state }: TabPlaceholderProps) {
  const [questionDraft, setQuestionDraft] = useState('');
  const [submittedNotice, setSubmittedNotice] = useState(false);

  if (state === 'loading') {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3 text-center px-4">
        <div className="w-7 h-7 rounded-full border-2 border-slate-300 border-t-blue-600 dark:border-slate-700 dark:border-t-blue-400 animate-spin" />
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Loading {TAB_LABELS[tab]} for <span className="font-mono">{repo.owner}/{repo.repo}</span>…
        </p>
      </div>
    );
  }

  if (state === 'not-available') {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-2 text-center px-6">
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
          {TAB_LABELS[tab]} not available yet
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          No indexed {TAB_LABELS[tab].toLowerCase()} data is loaded for {repo.owner}/{repo.repo} in Phase 1.
        </p>
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-2 text-center px-6">
        <p className="text-sm font-semibold text-red-600 dark:text-red-400">
          Unable to load {TAB_LABELS[tab]}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Placeholder error state for {repo.owner}/{repo.repo}.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col justify-between h-full min-h-[256px] gap-4">
      <div className="flex flex-col items-center justify-center flex-1 gap-2 text-center px-6 py-8 rounded-lg border border-dashed border-slate-300 dark:border-slate-700">
        <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
          {TAB_LABELS[tab]} tab
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Phase 1 skeleton for <span className="font-mono">{repo.owner}/{repo.repo}</span>. Live provider data connects in Phase 2+.
        </p>
      </div>

      {tab === 'ask' && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!questionDraft.trim()) return;
            setSubmittedNotice(true);
          }}
        >
          <input
            type="text"
            value={questionDraft}
            onChange={(e) => {
              setQuestionDraft(e.target.value);
              if (submittedNotice) setSubmittedNotice(false);
            }}
            placeholder={`Ask about ${repo.owner}/${repo.repo}...`}
            aria-label="Ask a question about this repository"
            className="flex-1 px-3 py-2 text-xs rounded-md border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
          />
          <button
            type="submit"
            className="px-3 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            disabled={!questionDraft.trim()}
          >
            Ask
          </button>
        </form>
      )}
      {tab === 'ask' && submittedNotice && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 -mt-2">
          Q&amp;A queries are disabled in Phase 1 (no network/MCP calls).
        </p>
      )}
    </div>
  );
}
