import { useEffect, useReducer, useRef, useState } from 'react';
import { sendWorkerMessage } from '../shared/messages';
import type { RepoRef } from '../shared/repoParser';
import {
  DEFAULT_SETTINGS,
  type CodeAtlasSettings,
} from '../shared/settings';
import {
  V2_BUTTONS_KEY,
  V2_WINDOWS_KEY,
  loadPersistedAskHistory,
  loadPersistedUiState,
  saveButtonsState,
  savePersistedAskHistoryForRepo,
  saveWindowsState,
} from '../shared/storage';
import {
  DEFAULT_BUTTONS_STATE,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  VIEWPORT_MARGIN,
  bringWindowToFront,
  clampOpacity,
  clampWindowRect,
  getDefaultWindowRect,
  getDefaultWindowsState,
  normalizePersistedState,
  type ButtonPosition,
  type ButtonsState,
  type ViewportSize,
  type WindowId,
  type WindowRect,
  type WindowsState,
} from '../shared/windowLayout';
import {
  askSessionReducer,
  getRepoSession,
} from './ask/askModel';
import { DiagramView } from './components/DiagramView';
import { FloatingButton } from './components/FloatingButton';
import { FloatingWindow } from './components/FloatingWindow';
import { verifyExtensionContext } from './extensionContext';
import { OverviewView, type OverviewHeaderMeta } from './overview/OverviewView';
import type { ThemeMode } from './theme';

interface AppProps {
  repo: RepoRef | null;
  theme: ThemeMode;
  shadowRoot: ShadowRoot;
  settings?: CodeAtlasSettings;
}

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

export function App({
  repo,
  theme,
  shadowRoot,
  settings = DEFAULT_SETTINGS,
}: AppProps) {
  const [viewport, setViewport] = useState<ViewportSize>(getViewportSize);
  const [buttons, setButtons] = useState<ButtonsState>(DEFAULT_BUTTONS_STATE);
  const [windows, setWindows] = useState<WindowsState>(() =>
    getDefaultWindowsState(getViewportSize())
  );
  const [zOrder, setZOrder] = useState<WindowId[]>(['diagram', 'main']);
  const [workerStatus, setWorkerStatus] = useState<string>('checking...');
  const [mainMaximized, setMainMaximized] = useState<boolean>(false);
  const [askOpen, setAskOpen] = useState<boolean>(false);
  const [askSessions, dispatchAskSession] = useReducer(askSessionReducer, {});
  const [overviewMeta, setOverviewMeta] = useState<OverviewHeaderMeta>({
    showDrawerToggle: false,
    currentNumber: 0,
    totalPages: 0,
    drawerOpen: false,
  });
  const [diagramMaximized, setDiagramMaximized] = useState<boolean>(false);
  const [diagramStars, setDiagramStars] = useState<number | null>(null);

  const mainWindowRef = useRef<HTMLElement>(null);
  const diagramWindowRef = useRef<HTMLElement>(null);
  const mainCloseBtnRef = useRef<HTMLButtonElement>(null);
  const diagramCloseBtnRef = useRef<HTMLButtonElement>(null);
  const mainLauncherRef = useRef<HTMLButtonElement>(null);
  const diagramLauncherRef = useRef<HTMLButtonElement>(null);
  const pendingFocusOpenRef = useRef<WindowId | null>(null);
  const prevMainOpenRef = useRef<boolean>(false);
  const prevDiagramOpenRef = useRef<boolean>(false);
  const mainEscapeRef = useRef<(() => boolean) | null>(null);
  const mainInnerEscapeRef = useRef<(() => boolean) | null>(null);
  const toggleOverviewDrawerRef = useRef<(() => void) | null>(null);
  const diagramEscapeRef = useRef<(() => boolean) | null>(null);
  const diagramInnerEscapeRef = useRef<(() => boolean) | null>(null);

  const defaultOpacityRef = useRef<number>(settings.defaultOpacity);
  defaultOpacityRef.current = settings.defaultOpacity;

  // Sync live defaultOpacity changes from Options even before any window state was saved
  useEffect(() => {
    setWindows((prev) => {
      if (
        prev.main.opacity === settings.defaultOpacity &&
        prev.diagram.opacity === settings.defaultOpacity
      ) {
        return prev;
      }
      return {
        main: { ...prev.main, opacity: settings.defaultOpacity },
        diagram: { ...prev.diagram, opacity: settings.defaultOpacity },
      };
    });
  }, [settings.defaultOpacity]);

  useEffect(() => {
    let cancelled = false;
    const initialVp = getViewportSize();
    void (async () => {
      const [persisted, persistedAsk, pingRes] = await Promise.all([
        loadPersistedUiState(initialVp),
        loadPersistedAskHistory(),
        import.meta.env.DEV
          ? sendWorkerMessage({ type: 'PING', timestamp: Date.now() })
          : Promise.resolve(null),
      ]);
      if (cancelled) return;
      setButtons(persisted.buttons);
      setWindows(persisted.windows);
      dispatchAskSession({ type: 'HYDRATE_SESSIONS', stored: persistedAsk });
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

  // Apply live Options updates (opacity sync, reset layout) across open GitHub tabs
  useEffect(() => {
    if (
      typeof chrome !== 'object' ||
      chrome === null ||
      !chrome.storage?.onChanged?.addListener
    ) {
      return;
    }

    const onStorageChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (!verifyExtensionContext()) return;
      const vp = getViewportSize();

      if (changes[V2_BUTTONS_KEY]) {
        const nextBtns = normalizePersistedState(
          { v2Buttons: changes[V2_BUTTONS_KEY].newValue },
          vp
        ).buttons;
        setButtons(nextBtns);
      }

      if (changes[V2_WINDOWS_KEY]) {
        const newWin = changes[V2_WINDOWS_KEY].newValue;
        if (newWin === undefined) {
          const fresh = getDefaultWindowsState(vp);
          fresh.main.opacity = defaultOpacityRef.current;
          fresh.diagram.opacity = defaultOpacityRef.current;
          setMainMaximized(false);
          setDiagramMaximized(false);
          setWindows(fresh);
        } else {
          const nextWins = normalizePersistedState({ v2Windows: newWin }, vp).windows;
          setWindows(nextWins);
        }
      }
    };

    chrome.storage.onChanged.addListener(onStorageChanged);
    return () => {
      try {
        chrome.storage.onChanged.removeListener(onStorageChanged);
      } catch {
        // Runtime already invalidated
      }
    };
  }, []);

  // Move focus into a window when opened via launcher, and back to launcher on close
  useEffect(() => {
    const mainNow = windows.main.isOpen;
    if (mainNow && !prevMainOpenRef.current && pendingFocusOpenRef.current === 'main') {
      pendingFocusOpenRef.current = null;
      mainCloseBtnRef.current?.focus();
    } else if (!mainNow && prevMainOpenRef.current) {
      mainLauncherRef.current?.focus();
    }
    prevMainOpenRef.current = mainNow;
  }, [windows.main.isOpen]);

  useEffect(() => {
    const diagNow = windows.diagram.isOpen;
    if (diagNow && !prevDiagramOpenRef.current && pendingFocusOpenRef.current === 'diagram') {
      pendingFocusOpenRef.current = null;
      diagramCloseBtnRef.current?.focus();
    } else if (!diagNow && prevDiagramOpenRef.current) {
      diagramLauncherRef.current?.focus();
    }
    prevDiagramOpenRef.current = diagNow;
  }, [windows.diagram.isOpen]);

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
    setDiagramStars(null);
    setOverviewMeta({
      showDrawerToggle: false,
      currentNumber: 0,
      totalPages: 0,
      drawerOpen: false,
    });
  }, [repo?.owner, repo?.repo]);

  const anyWindowOpen = windows.main.isOpen || windows.diagram.isOpen;

  // Escape dismisses inner popovers / pins before closing the focused or topmost open window.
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
      if (targetToClose === 'main') {
        if (mainEscapeRef.current?.()) return;
        if (mainInnerEscapeRef.current?.()) return;
      }
      if (targetToClose === 'diagram') {
        if (diagramEscapeRef.current?.()) return;
        if (diagramInnerEscapeRef.current?.()) return;
      }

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
    const opening = !windows[id].isOpen;
    if (opening) {
      pendingFocusOpenRef.current = id;
    }
    setWindows((prev) => {
      const next: WindowsState = {
        ...prev,
        [id]: {
          ...prev[id],
          isOpen: !prev[id].isOpen,
          rect: clampWindowRect(prev[id].rect, viewport),
        },
      };
      void saveWindowsState(next);
      return next;
    });
    if (opening) {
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

  return (
    <div className={theme === 'dark' ? 'dark' : ''}>
      {windows.main.isOpen && (
        <FloatingWindow
          id="main"
          title="Overview"
          repoLabel={repoLabel}
          headerActions={
            overviewMeta.showDrawerToggle ? (
              <button
                type="button"
                onClick={() => toggleOverviewDrawerRef.current?.()}
                aria-expanded={overviewMeta.drawerOpen}
                aria-label="Toggle table of contents"
                title="Table of contents"
                style={{
                  borderColor: overviewMeta.drawerOpen ? 'var(--ca-accent)' : 'var(--ca-border)',
                  backgroundColor: overviewMeta.drawerOpen
                    ? 'var(--ca-hover)'
                    : 'var(--ca-surface-subtle)',
                  color: overviewMeta.drawerOpen ? 'var(--ca-accent)' : 'var(--ca-text)',
                }}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border font-mono cursor-pointer hover:opacity-85"
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M2.5 4h11M2.5 8h11M2.5 12h7.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
                <span>
                  {overviewMeta.currentNumber}/{overviewMeta.totalPages}
                </span>
              </button>
            ) : undefined
          }
          rect={
            mainMaximized
              ? {
                x: VIEWPORT_MARGIN,
                y: VIEWPORT_MARGIN,
                width: Math.max(MIN_WINDOW_WIDTH, viewport.width - VIEWPORT_MARGIN * 2),
                height: Math.max(MIN_WINDOW_HEIGHT, viewport.height - VIEWPORT_MARGIN * 2),
              }
              : windows.main.rect
          }
          viewport={viewport}
          opacity={windows.main.opacity}
          zIndex={zIndexFor('main')}
          subtitle={import.meta.env.DEV ? `Worker: ${workerStatus}` : undefined}
          windowRef={mainWindowRef}
          closeButtonRef={mainCloseBtnRef}
          escapeDismissRef={mainEscapeRef}
          contentClassName="flex-1 min-h-0 flex flex-col overflow-hidden"
          onFocus={() => focusWindow('main')}
          onClose={() => closeWindow('main')}
          onRectCommit={(r) => {
            setMainMaximized(false);
            commitWindowRect('main', r);
          }}
          onResetSize={() => {
            setMainMaximized(false);
            resetWindowSize('main');
          }}
          onOpacityChange={(val) => changeWindowOpacity('main', val)}
        >
          <OverviewView
            repo={repo}
            theme={theme}
            isMaximized={mainMaximized}
            onToggleMaximize={() => setMainMaximized((m) => !m)}
            onHeaderMetaChange={setOverviewMeta}
            toggleDrawerRef={toggleOverviewDrawerRef}
            escapeDismissRef={mainInnerEscapeRef}
            askOpen={askOpen}
            onAskOpenChange={setAskOpen}
            askSession={getRepoSession(askSessions, repo)}
            onAskDraftChange={(draft) =>
              dispatchAskSession({ type: 'SET_DRAFT', repo, draft })
            }
            onAskAddEntry={(entry) => {
              const current = getRepoSession(askSessions, repo).entries;
              dispatchAskSession({ type: 'ADD_ENTRY', repo, entry });
              void savePersistedAskHistoryForRepo(repo, [...current, entry]);
            }}
            onAskClearHistory={() => {
              dispatchAskSession({ type: 'CLEAR_REPO', repo });
              void savePersistedAskHistoryForRepo(repo, []);
            }}
          />
        </FloatingWindow>
      )}

      {windows.diagram.isOpen && (
        <FloatingWindow
          id="diagram"
          title="Architecture Diagram"
          repoLabel={repoLabel}
          titleBadge={
            diagramStars !== null ? (
              <span
                className="text-[11px] px-1.5 py-0.5 rounded border whitespace-nowrap"
                style={{
                  borderColor: 'var(--ca-border)',
                  backgroundColor: 'var(--ca-surface-subtle)',
                  color: 'var(--ca-muted)',
                }}
                title="GitHub stars recorded by GitDiagram"
              >
                ★ {diagramStars.toLocaleString()}
              </span>
            ) : undefined
          }
          rect={
            diagramMaximized
              ? {
                x: VIEWPORT_MARGIN,
                y: VIEWPORT_MARGIN,
                width: Math.max(MIN_WINDOW_WIDTH, viewport.width - VIEWPORT_MARGIN * 2),
                height: Math.max(MIN_WINDOW_HEIGHT, viewport.height - VIEWPORT_MARGIN * 2),
              }
              : windows.diagram.rect
          }
          viewport={viewport}
          opacity={windows.diagram.opacity}
          zIndex={zIndexFor('diagram')}
          windowRef={diagramWindowRef}
          closeButtonRef={diagramCloseBtnRef}
          escapeDismissRef={diagramEscapeRef}
          contentClassName="flex-1 min-h-0 flex flex-col overflow-hidden"
          onFocus={() => focusWindow('diagram')}
          onClose={() => closeWindow('diagram')}
          onRectCommit={(r) => {
            setDiagramMaximized(false);
            commitWindowRect('diagram', r);
          }}
          onResetSize={() => {
            setDiagramMaximized(false);
            resetWindowSize('diagram');
          }}
          onOpacityChange={(val) => changeWindowOpacity('diagram', val)}
        >
          <DiagramView
            repo={repo}
            theme={theme}
            isMaximized={diagramMaximized}
            onToggleMaximize={() => setDiagramMaximized((m) => !m)}
            onStarsChange={setDiagramStars}
            escapeDismissRef={diagramInnerEscapeRef}
          />
        </FloatingWindow>
      )}

      {!settings.hideFloatingButtons && !windows.main.isOpen && (
        <FloatingButton
          buttonRef={mainLauncherRef}
          position={buttons.main}
          viewport={viewport}
          isOpen={windows.main.isOpen}
          ariaLabel="Open CodeAtlas Overview and Ask window"
          title="CodeAtlas (Overview & Ask)"
          onToggle={() => toggleWindow('main')}
          onPositionChange={(nextPos) => updateButton('main', nextPos)}
        >
          <span className="text-xs font-bold tracking-tight">CA</span>
        </FloatingButton>
      )}

      {!settings.hideFloatingButtons && !windows.diagram.isOpen && (
        <FloatingButton
          buttonRef={diagramLauncherRef}
          position={buttons.diagram}
          viewport={viewport}
          isOpen={windows.diagram.isOpen}
          ariaLabel="Open Architecture Diagram window"
          title="CodeAtlas Diagram"
          onToggle={() => toggleWindow('diagram')}
          onPositionChange={(nextPos) => updateButton('diagram', nextPos)}
        >
          <DiagramIcon />
        </FloatingButton>
      )}
    </div>
  );
}
