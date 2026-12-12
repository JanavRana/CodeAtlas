import { useEffect, useRef, useState } from 'react';
import { sendWorkerMessage } from '../shared/messages';
import type { RepoRef } from '../shared/repoParser';
import {
  loadPersistedUiState,
  saveButtonsState,
  saveWindowsState,
} from '../shared/storage';
import {
  DEFAULT_BUTTONS_STATE,
  bringWindowToFront,
  clampOpacity,
  clampWindowRect,
  getDefaultWindowRect,
  getDefaultWindowsState,
  type ButtonPosition,
  type ButtonsState,
  type ViewportSize,
  type WindowId,
  type WindowRect,
  type WindowsState,
} from '../shared/windowLayout';
import { FloatingButton } from './components/FloatingButton';
import { FloatingWindow } from './components/FloatingWindow';
import {
  TabPlaceholder,
  type MainTab,
  type PlaceholderState,
} from './components/TabPlaceholder';
import type { ThemeMode } from './theme';

interface AppProps {
  repo: RepoRef | null;
  theme: ThemeMode;
  shadowRoot: ShadowRoot;
}

const MAIN_TABS: Array<{ id: MainTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'ask', label: 'Ask' },
];

const DEV_STATES: PlaceholderState[] = ['empty', 'loading', 'not-available', 'error'];

function getViewportSize(): ViewportSize {
  return { width: window.innerWidth, height: window.innerHeight };
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target instanceof HTMLElement && target.isContentEditable;
}

function DiagramIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="5" rx="1.2" />
      <rect x="14" y="3" width="7" height="5" rx="1.2" />
      <rect x="8.5" y="16" width="7" height="5" rx="1.2" />
      <path d="M6.5 8v3a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V8M12 12v4" />
    </svg>
  );
}

export function App({ repo, theme, shadowRoot }: AppProps) {
  const [viewport, setViewport] = useState<ViewportSize>(getViewportSize);
  const [buttons, setButtons] = useState<ButtonsState>(DEFAULT_BUTTONS_STATE);
  const [windows, setWindows] = useState<WindowsState>(() =>
    getDefaultWindowsState(getViewportSize())
  );
  const [zOrder, setZOrder] = useState<WindowId[]>(['diagram', 'main']);
  const [mainTab, setMainTab] = useState<MainTab>('overview');
  const [mainDevState, setMainDevState] = useState<PlaceholderState>('empty');
  const [diagramDevState, setDiagramDevState] = useState<PlaceholderState>('empty');
  const [workerStatus, setWorkerStatus] = useState<string>('checking...');

  const mainWindowRef = useRef<HTMLElement>(null);
  const diagramWindowRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let cancelled = false;
    const initialVp = getViewportSize();
    void (async () => {
      const [persisted, pingRes] = await Promise.all([
        loadPersistedUiState(initialVp),
        import.meta.env.DEV
          ? sendWorkerMessage({ type: 'PING', timestamp: Date.now() })
          : Promise.resolve(null),
      ]);
      if (cancelled) return;
      setButtons(persisted.buttons);
      setWindows(persisted.windows);
      if (pingRes) {
        setWorkerStatus(
          pingRes.ok ? `pong (v${pingRes.version})` : `error (${pingRes.error})`
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onResize = () => {
      const nextVp = getViewportSize();
      setViewport(nextVp);
      setWindows((prev) => ({
        main: { ...prev.main, rect: clampWindowRect(prev.main.rect, nextVp) },
        diagram: { ...prev.diagram, rect: clampWindowRect(prev.diagram.rect, nextVp) },
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    setMainTab('overview');
  }, [repo?.owner, repo?.repo]);

  const anyWindowOpen = windows.main.isOpen || windows.diagram.isOpen;

  // Escape closes only the focused or topmost open window, and only when one is open.
  useEffect(() => {
    if (!repo || !anyWindowOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();

      const active = shadowRoot.activeElement;
      let targetToClose: WindowId | null = null;
      if (active && mainWindowRef.current?.contains(active) && windows.main.isOpen) {
        targetToClose = 'main';
      } else if (
        active &&
        diagramWindowRef.current?.contains(active) &&
        windows.diagram.isOpen
      ) {
        targetToClose = 'diagram';
      } else {
        for (let i = zOrder.length - 1; i >= 0; i--) {
          const candidate = zOrder[i];
          if (windows[candidate].isOpen) {
            targetToClose = candidate;
            break;
          }
        }
      }

      if (!targetToClose) return;
      setWindows((prev) => {
        const next: WindowsState = {
          ...prev,
          [targetToClose]: { ...prev[targetToClose], isOpen: false },
        };
        void saveWindowsState(next);
        return next;
      });
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [repo, anyWindowOpen, windows, zOrder, shadowRoot]);

  // Prevent key events from bubbling out of the shadow root while any input inside a window is focused.
  useEffect(() => {
    const stopIfPanelInput = (e: Event) => {
      const active = shadowRoot.activeElement;
      if (isEditableElement(active) || isEditableElement(e.target)) {
        e.stopPropagation();
      }
    };
    shadowRoot.addEventListener('keydown', stopIfPanelInput);
    shadowRoot.addEventListener('keyup', stopIfPanelInput);
    shadowRoot.addEventListener('keypress', stopIfPanelInput);
    return () => {
      shadowRoot.removeEventListener('keydown', stopIfPanelInput);
      shadowRoot.removeEventListener('keyup', stopIfPanelInput);
      shadowRoot.removeEventListener('keypress', stopIfPanelInput);
    };
  }, [shadowRoot]);

  if (!repo) {
    return null;
  }

  const repoLabel = `${repo.owner}/${repo.repo}`;

  const updateButton = (id: WindowId, nextPos: ButtonPosition) => {
    setButtons((prev) => {
      const next = { ...prev, [id]: nextPos };
      void saveButtonsState(next);
      return next;
    });
  };

  const focusWindow = (id: WindowId) => {
    setZOrder((prev) => bringWindowToFront(prev, id));
  };

  const toggleWindow = (id: WindowId) => {
    setWindows((prev) => {
      const opening = !prev[id].isOpen;
      const next: WindowsState = {
        ...prev,
        [id]: {
          ...prev[id],
          isOpen: opening,
          rect: clampWindowRect(prev[id].rect, viewport),
        },
      };
      void saveWindowsState(next);
      return next;
    });
    if (!windows[id].isOpen) {
      focusWindow(id);
    }
  };

  const closeWindow = (id: WindowId) => {
    setWindows((prev) => {
      const next: WindowsState = {
        ...prev,
        [id]: { ...prev[id], isOpen: false },
      };
      void saveWindowsState(next);
      return next;
    });
  };

  const commitWindowRect = (id: WindowId, nextRect: WindowRect) => {
    setWindows((prev) => {
      const next: WindowsState = {
        ...prev,
        [id]: { ...prev[id], rect: clampWindowRect(nextRect, viewport) },
      };
      void saveWindowsState(next);
      return next;
    });
  };

  const resetWindowSize = (id: WindowId) => {
    const defaultRect = getDefaultWindowRect(id, viewport);
    setWindows((prev) => {
      const next: WindowsState = {
        ...prev,
        [id]: {
          ...prev[id],
          rect: clampWindowRect(
            {
              x: prev[id].rect.x,
              y: prev[id].rect.y,
              width: defaultRect.width,
              height: defaultRect.height,
            },
            viewport
          ),
        },
      };
      void saveWindowsState(next);
      return next;
    });
  };

  const changeWindowOpacity = (id: WindowId, rawOpacity: number) => {
    const nextOpacity = clampOpacity(rawOpacity);
    setWindows((prev) => {
      const next: WindowsState = {
        ...prev,
        [id]: { ...prev[id], opacity: nextOpacity },
      };
      void saveWindowsState(next);
      return next;
    });
  };

  const zIndexFor = (id: WindowId) => (zOrder[zOrder.length - 1] === id ? 20 : 10);

  const renderDevStateBar = (
    current: PlaceholderState,
    onSelect: (next: PlaceholderState) => void
  ) =>
    import.meta.env.DEV ? (
      <div
        style={{
          borderColor: 'var(--ca-border)',
          backgroundColor: 'var(--ca-surface-subtle)',
        }}
        className="flex items-center gap-1.5 px-3 py-1.5 border-b"
      >
        <span className="text-[11px] font-medium mr-1" style={{ color: 'var(--ca-muted)' }}>
          Dev state:
        </span>
        {DEV_STATES.map((stateName) => {
          const selected = current === stateName;
          return (
            <button
              key={stateName}
              type="button"
              onClick={() => onSelect(stateName)}
              style={{
                backgroundColor: selected ? 'var(--ca-accent-fill)' : 'var(--ca-surface-solid)',
                color: selected ? 'var(--ca-accent-fg)' : 'var(--ca-text)',
                borderColor: selected ? 'var(--ca-accent)' : 'var(--ca-border)',
              }}
              className="px-2 py-0.5 text-[11px] rounded border"
            >
              {stateName}
            </button>
          );
        })}
      </div>
    ) : null;

  return (
    <div className={theme === 'dark' ? 'dark' : ''}>
      {windows.main.isOpen && (
        <FloatingWindow
          id="main"
          title="CodeAtlas"
          repoLabel={repoLabel}
          rect={windows.main.rect}
          viewport={viewport}
          opacity={windows.main.opacity}
          zIndex={zIndexFor('main')}
          subtitle={import.meta.env.DEV ? `Worker: ${workerStatus}` : undefined}
          windowRef={mainWindowRef}
          onFocus={() => focusWindow('main')}
          onClose={() => closeWindow('main')}
          onRectCommit={(r) => commitWindowRect('main', r)}
          onResetSize={() => resetWindowSize('main')}
          onOpacityChange={(val) => changeWindowOpacity('main', val)}
          headerTabs={
            <>
              <nav
                aria-label="CodeAtlas main tabs"
                style={{ borderColor: 'var(--ca-border)' }}
                className="flex items-center gap-1 px-3 pt-2 border-b"
              >
                {MAIN_TABS.map((tab) => {
                  const selected = mainTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setMainTab(tab.id)}
                      style={{
                        borderColor: selected ? 'var(--ca-accent)' : 'transparent',
                        color: selected ? 'var(--ca-accent)' : 'var(--ca-muted)',
                      }}
                      className="px-3 py-1.5 text-xs font-medium border-b-2 transition-colors"
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </nav>
              {renderDevStateBar(mainDevState, setMainDevState)}
            </>
          }
        >
          <TabPlaceholder
            key={repoLabel}
            tab={mainTab}
            repo={repo}
            state={import.meta.env.DEV ? mainDevState : 'empty'}
          />
        </FloatingWindow>
      )}

      {windows.diagram.isOpen && (
        <FloatingWindow
          id="diagram"
          title="Architecture Diagram"
          repoLabel={repoLabel}
          rect={windows.diagram.rect}
          viewport={viewport}
          opacity={windows.diagram.opacity}
          zIndex={zIndexFor('diagram')}
          windowRef={diagramWindowRef}
          onFocus={() => focusWindow('diagram')}
          onClose={() => closeWindow('diagram')}
          onRectCommit={(r) => commitWindowRect('diagram', r)}
          onResetSize={() => resetWindowSize('diagram')}
          onOpacityChange={(val) => changeWindowOpacity('diagram', val)}
          headerTabs={renderDevStateBar(diagramDevState, setDiagramDevState)}
        >
          <TabPlaceholder
            key={repoLabel}
            tab="diagram"
            repo={repo}
            state={import.meta.env.DEV ? diagramDevState : 'empty'}
          />
        </FloatingWindow>
      )}

      <FloatingButton
        position={buttons.main}
        viewport={viewport}
        isOpen={windows.main.isOpen}
        ariaLabel={windows.main.isOpen ? 'Close CodeAtlas window' : 'Open CodeAtlas window'}
        title="CodeAtlas (Overview & Ask)"
        onToggle={() => toggleWindow('main')}
        onPositionChange={(nextPos) => updateButton('main', nextPos)}
      >
        <span className="text-xs font-bold tracking-tight">CA</span>
      </FloatingButton>

      <FloatingButton
        position={buttons.diagram}
        viewport={viewport}
        isOpen={windows.diagram.isOpen}
        ariaLabel={
          windows.diagram.isOpen ? 'Close Architecture Diagram window' : 'Open Architecture Diagram window'
        }
        title="CodeAtlas Diagram"
        onToggle={() => toggleWindow('diagram')}
        onPositionChange={(nextPos) => updateButton('diagram', nextPos)}
      >
        <DiagramIcon />
      </FloatingButton>
    </div>
  );
}
