import { useState } from 'react';
import type { RepoRef } from '../../shared/repoParser';

export type MainTab = 'overview' | 'ask';
export type ContentTab = MainTab | 'diagram';
export type PlaceholderState = 'empty' | 'loading' | 'not-available' | 'error';

interface TabPlaceholderProps {
  tab: ContentTab;
  repo: RepoRef;
  state: PlaceholderState;
}

const TAB_LABELS: Record<ContentTab, string> = {
  overview: 'Overview',
  diagram: 'Diagram',
  ask: 'Ask',
};

export function TabPlaceholder({ tab, repo, state }: TabPlaceholderProps) {
  const [questionDraft, setQuestionDraft] = useState('');
  const [submittedNotice, setSubmittedNotice] = useState(false);

  if (state === 'loading') {
    return (
      <div className="flex flex-col items-center justify-center h-56 gap-3 text-center px-4">
        <div
          className="w-7 h-7 rounded-full border-2 animate-spin"
          style={{
            borderColor: 'var(--ca-border)',
            borderTopColor: 'var(--ca-accent)',
          }}
        />
        <p className="text-sm" style={{ color: 'var(--ca-muted)' }}>
          Loading {TAB_LABELS[tab]} for{' '}
          <span className="font-mono" style={{ color: 'var(--ca-text)' }}>
            {repo.owner}/{repo.repo}
          </span>
          …
        </p>
      </div>
    );
  }

  if (state === 'not-available') {
    return (
      <div className="flex flex-col items-center justify-center h-56 gap-2 text-center px-6">
        <p className="text-sm font-semibold" style={{ color: 'var(--ca-text)' }}>
          {TAB_LABELS[tab]} not available yet
        </p>
        <p className="text-xs" style={{ color: 'var(--ca-muted)' }}>
          No indexed {TAB_LABELS[tab].toLowerCase()} data is loaded for {repo.owner}/{repo.repo} in Phase 1b.
        </p>
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div className="flex flex-col items-center justify-center h-56 gap-2 text-center px-6">
        <p className="text-sm font-semibold" style={{ color: 'var(--ca-danger)' }}>
          Unable to load {TAB_LABELS[tab]}
        </p>
        <p className="text-xs" style={{ color: 'var(--ca-muted)' }}>
          Placeholder error state for {repo.owner}/{repo.repo}.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col justify-between h-full min-h-[220px] gap-4">
      <div
        className="flex flex-col items-center justify-center flex-1 gap-2 text-center px-6 py-8 rounded-lg border border-dashed"
        style={{
          borderColor: 'var(--ca-border)',
          backgroundColor: 'var(--ca-surface-subtle)',
        }}
      >
        <p className="text-sm font-medium" style={{ color: 'var(--ca-text)' }}>
          {TAB_LABELS[tab]} {tab === 'diagram' ? 'window' : 'tab'}
        </p>
        <p className="text-xs" style={{ color: 'var(--ca-muted)' }}>
          Phase 1b skeleton for{' '}
          <span className="font-mono" style={{ color: 'var(--ca-text)' }}>
            {repo.owner}/{repo.repo}
          </span>
          . Live provider data connects in Phase 2+.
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
            style={{
              borderColor: 'var(--ca-border)',
              backgroundColor: 'var(--ca-surface-solid)',
              color: 'var(--ca-text)',
            }}
            className="flex-1 px-3 py-2 text-xs rounded-md border focus:outline-none focus:ring-2"
          />
          <button
            type="submit"
            disabled={!questionDraft.trim()}
            style={{
              backgroundColor: 'var(--ca-accent-fill)',
              color: 'var(--ca-accent-fg)',
            }}
            className="px-3 py-2 text-xs font-medium rounded-md disabled:opacity-50"
          >
            Ask
          </button>
        </form>
      )}
      {tab === 'ask' && submittedNotice && (
        <p className="text-[11px] -mt-2" style={{ color: 'var(--ca-muted)' }}>
          Q&amp;A queries are disabled in Phase 1b (no network/MCP calls).
        </p>
      )}
    </div>
  );
}
