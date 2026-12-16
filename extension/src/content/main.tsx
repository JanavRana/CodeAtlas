import React from 'react';
import { createRoot } from 'react-dom/client';
import { parseGitHubRepoUrl, type RepoRef } from '../shared/repoParser';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  normalizeSettings,
  type CodeAtlasSettings,
} from '../shared/settings';
import { App } from './App';
import { destroyRenderFrame } from './diagram/mermaidBridge';
import {
  onExtensionContextInvalidated,
  verifyExtensionContext,
} from './extensionContext';
import { observeGitHubNavigation } from './navigation';
import styles from './styles.css?inline';
import { observeGitHubTheme, resolveEffectiveTheme, type ThemeMode } from './theme';

const HOST_ID = 'codeatlas-root';

function renderInvalidatedNotice(
  mountEl: HTMLElement,
  host: HTMLElement,
  cleanupAll: () => void
): void {
  mountEl.replaceChildren();

  const card = document.createElement('div');
  card.setAttribute('role', 'status');
  card.setAttribute('aria-live', 'polite');
  card.className = 'codeatlas-interactive ca-context-notice';

  const msg = document.createElement('span');
  msg.textContent = 'CodeAtlas was updated. Refresh this page to reconnect.';
  card.appendChild(msg);

  const actions = document.createElement('div');
  actions.className = 'ca-context-notice-actions';

  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.textContent = 'Refresh';
  refreshBtn.className = 'ca-context-notice-refresh';
  refreshBtn.addEventListener('click', () => {
    window.location.reload();
  });

  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.textContent = '✕';
  dismissBtn.setAttribute('aria-label', 'Dismiss notice');
  dismissBtn.className = 'ca-context-notice-dismiss';
  dismissBtn.addEventListener('click', () => {
    cleanupAll();
    host.remove();
  });

  actions.appendChild(refreshBtn);
  actions.appendChild(dismissBtn);
  card.appendChild(actions);
  mountEl.appendChild(card);
}

function mountCodeAtlas() {
  if (!document.body) return;

  const existing = document.getElementById(HOST_ID);
  if (existing) {
    existing.remove();
  }

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.position = 'fixed';
  host.style.inset = '0';
  host.style.zIndex = '2147483647';
  host.style.pointerEvents = 'none';
  document.body.appendChild(host);

  const shadowRoot = host.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = styles;
  shadowRoot.appendChild(styleEl);

  const mountEl = document.createElement('div');
  shadowRoot.appendChild(mountEl);

  const reactRoot = createRoot(mountEl);

  let currentRepo: RepoRef | null = parseGitHubRepoUrl(window.location.href);
  let githubTheme: ThemeMode = 'light';
  let currentSettings: CodeAtlasSettings = { ...DEFAULT_SETTINGS };
  let tornDown = false;

  const getEffectiveTheme = (): ThemeMode =>
    resolveEffectiveTheme(githubTheme, currentSettings.themeOverride);

  const render = () => {
    if (tornDown) return;
    const effective = getEffectiveTheme();
    host.classList.toggle('dark', effective === 'dark');
    reactRoot.render(
      <React.StrictMode>
        <App
          repo={currentRepo}
          theme={effective}
          shadowRoot={shadowRoot}
          settings={currentSettings}
        />
      </React.StrictMode>
    );
  };

  const stopTheme = observeGitHubTheme((nextTheme) => {
    if (!verifyExtensionContext()) return;
    githubTheme = nextTheme;
    render();
  });

  const stopNav = observeGitHubNavigation(({ url }) => {
    if (!verifyExtensionContext()) return;
    currentRepo = parseGitHubRepoUrl(url);
    render();
  });

  const onStorageChanged = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ) => {
    if (areaName !== 'local') return;
    if (changes[SETTINGS_STORAGE_KEY]) {
      currentSettings = normalizeSettings(changes[SETTINGS_STORAGE_KEY].newValue);
      render();
    }
  };

  const hasStorageEvents =
    typeof chrome === 'object' &&
    chrome !== null &&
    Boolean(chrome.storage?.onChanged?.addListener);
  if (hasStorageEvents) {
    chrome.storage.onChanged.addListener(onStorageChanged);
    void chrome.storage.local
      .get([SETTINGS_STORAGE_KEY])
      .then((raw) => {
        if (tornDown) return;
        currentSettings = normalizeSettings(raw[SETTINGS_STORAGE_KEY]);
        render();
      })
      .catch(() => {
        verifyExtensionContext();
      });
  }

  const checkContextOnActivity = () => {
    verifyExtensionContext();
  };
  shadowRoot.addEventListener('pointerdown', checkContextOnActivity, true);
  window.addEventListener('focus', checkContextOnActivity);

  const cleanupRuntimeListeners = () => {
    stopTheme();
    stopNav();
    shadowRoot.removeEventListener('pointerdown', checkContextOnActivity, true);
    window.removeEventListener('focus', checkContextOnActivity);
    if (hasStorageEvents) {
      try {
        chrome.storage.onChanged.removeListener(onStorageChanged);
      } catch {
        // Runtime already invalidated
      }
    }
  };

  const stopInvalidation = onExtensionContextInvalidated(() => {
    if (tornDown) return;
    tornDown = true;
    cleanupRuntimeListeners();
    destroyRenderFrame();
    reactRoot.unmount();
    renderInvalidatedNotice(mountEl, host, cleanupRuntimeListeners);
  });

  window.addEventListener(
    'pagehide',
    () => {
      if (tornDown) return;
      tornDown = true;
      stopInvalidation();
      cleanupRuntimeListeners();
      destroyRenderFrame();
      reactRoot.unmount();
      host.remove();
    },
    { once: true }
  );
}

mountCodeAtlas();
