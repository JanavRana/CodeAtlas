import { useEffect, useState } from 'react';
import type { RepoRef } from '../../shared/repoParser';
import type { DockEdge } from '../../shared/storage';
import {
  TabPlaceholder,
  type OverlayTab,
  type PlaceholderState,
} from './TabPlaceholder';

interface OverlayPanelProps {
  repo: RepoRef;
  edge: DockEdge;
  opacity: number;
  workerStatus: string;
  onOpacityChange: (value: number) => void;
  onClose: () => void;
}

const TABS: Array<{ id: OverlayTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'diagram', label: 'Diagram' },
  { id: 'ask', label: 'Ask' },
];

const DEV_STATES: PlaceholderState[] = ['empty', 'loading', 'not-available', 'error'];

export function OverlayPanel({
  repo,
  edge,
  opacity,
  workerStatus,
  onOpacityChange,
  onClose,
}: OverlayPanelProps) {
  const [activeTab, setActiveTab] = useState<OverlayTab>('overview');
  const [devState, setDevState] = useState<PlaceholderState>('empty');

  useEffect(() => {
    setActiveTab('overview');
  }, [repo.owner, repo.repo]);

  const sideClass = edge === 'left' ? 'left-4' : 'right-4';
  const activeState: PlaceholderState = import.meta.env.DEV ? devState : 'empty';

  return (
    <section
      role="dialog"
      aria-label={`CodeAtlas overlay for ${repo.owner}/${repo.repo}`}
      style={{ opacity }}
      className={[
        'codeatlas-interactive fixed z-10 top-16 bottom-20 w-[420px] max-w-[calc(100vw-32px)] flex flex-col rounded-xl border shadow-2xl backdrop-blur-md overflow-hidden',
        'bg-white text-slate-900 border-slate-200 dark:bg-slate-900 dark:text-slate-100 dark:border-slate-700',
        sideClass,
      ].join(' ')}
    >
      <header className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold tracking-tight">CodeAtlas</span>
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 font-mono truncate">
              {repo.owner}/{repo.repo}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            Worker: {workerStatus}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close CodeAtlas panel"
          className="px-2 py-1 text-xs rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800"
        >
          Esc ✕
        </button>
      </header>

      <nav
        aria-label="CodeAtlas sections"
        className="flex items-center gap-1 px-3 pt-2 border-b border-slate-200 dark:border-slate-800"
      >
        {TABS.map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.id)}
              className={[
                'px-3 py-1.5 text-xs font-medium rounded-t-md border-b-2 transition-colors',
                selected
                  ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                  : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200',
              ].join(' ')}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {import.meta.env.DEV && (
        <div className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
            Dev state:
          </span>
          {DEV_STATES.map((stateName) => (
            <button
              key={stateName}
              type="button"
              onClick={() => setDevState(stateName)}
              className={[
                'px-2 py-0.5 text-[11px] rounded border',
                devState === stateName
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
              ].join(' ')}
            >
              {stateName}
            </button>
          ))}
        </div>
      )}

      <main className="flex-1 overflow-y-auto p-4">
        <TabPlaceholder tab={activeTab} repo={repo} state={activeState} />
      </main>

      <footer className="flex items-center justify-between gap-3 px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 text-xs">
        <label
          htmlFor="codeatlas-opacity-slider"
          className="text-slate-600 dark:text-slate-400 whitespace-nowrap"
        >
          Opacity ({Math.round(opacity * 100)}%)
        </label>
        <input
          id="codeatlas-opacity-slider"
          type="range"
          min={0.35}
          max={1}
          step={0.05}
          value={opacity}
          onChange={(e) => onOpacityChange(Number.parseFloat(e.target.value))}
          className="w-40 accent-blue-600 cursor-pointer"
        />
      </footer>
    </section>
  );
}
