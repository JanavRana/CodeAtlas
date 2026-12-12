import { useEffect, useState } from 'react';
import type { RepoRef } from '../shared/repoParser';
import { sendWorkerMessage } from '../shared/messages';
import {
  DEFAULT_BUTTON_POSITION,
  DEFAULT_PANEL_OPACITY,
  loadButtonPosition,
  loadPanelOpacity,
  saveButtonPosition,
  savePanelOpacity,
  type ButtonPosition,
} from '../shared/storage';
import type { ThemeMode } from './theme';
import { FloatingButton } from './components/FloatingButton';
import { OverlayPanel } from './components/OverlayPanel';

interface AppProps {
  repo: RepoRef | null;
  theme: ThemeMode;
  shadowRoot: ShadowRoot;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target instanceof HTMLElement && target.isContentEditable;
}

export function App({ repo, theme, shadowRoot }: AppProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<ButtonPosition>(DEFAULT_BUTTON_POSITION);
  const [opacity, setOpacity] = useState<number>(DEFAULT_PANEL_OPACITY);
  const [workerStatus, setWorkerStatus] = useState<string>('checking...');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [savedPos, savedOpacity, pingRes] = await Promise.all([
        loadButtonPosition(),
        loadPanelOpacity(),
        sendWorkerMessage({ type: 'PING', timestamp: Date.now() }),
      ]);
      if (cancelled) return;
      setPosition(savedPos);
      setOpacity(savedOpacity);
      setWorkerStatus(
        pingRes.ok ? `pong (v${pingRes.version})` : `error (${pingRes.error})`
      );
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!repo) {
      setIsOpen(false);
    }
  }, [repo]);

  // Only handle Escape (and stop propagation) while the panel is open on a repo page.
  useEffect(() => {
    if (!isOpen || !repo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, repo]);

  // Prevent key events from bubbling out of the shadow root while an input inside our panel is focused.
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

  const handlePositionChange = (next: ButtonPosition) => {
    setPosition(next);
    void saveButtonPosition(next);
  };

  const handleOpacityChange = (next: number) => {
    setOpacity(next);
    void savePanelOpacity(next);
  };

  return (
    <div className={theme === 'dark' ? 'dark' : ''}>
      {isOpen && (
        <OverlayPanel
          repo={repo}
          edge={position.edge}
          opacity={opacity}
          workerStatus={workerStatus}
          onOpacityChange={handleOpacityChange}
          onClose={() => setIsOpen(false)}
        />
      )}
      <FloatingButton
        position={position}
        isOpen={isOpen}
        onToggle={() => setIsOpen((prev) => !prev)}
        onPositionChange={handlePositionChange}
      />
    </div>
  );
}
