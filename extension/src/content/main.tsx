import React from 'react';
import { createRoot } from 'react-dom/client';
import { parseGitHubRepoUrl, type RepoRef } from '../shared/repoParser';
import { observeGitHubNavigation } from './navigation';
import { observeGitHubTheme, type ThemeMode } from './theme';
import { App } from './App';
import styles from './styles.css?inline';

const HOST_ID = 'codeatlas-root';

function mountCodeAtlas() {
  if (!document.body) return;

  // Avoid duplicate roots if content script is re-evaluated.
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
  let currentTheme: ThemeMode = 'light';

  const render = () => {
    reactRoot.render(
      <React.StrictMode>
        <App repo={currentRepo} theme={currentTheme} shadowRoot={shadowRoot} />
      </React.StrictMode>
    );
  };

  const stopTheme = observeGitHubTheme((nextTheme) => {
    currentTheme = nextTheme;
    host.classList.toggle('dark', nextTheme === 'dark');
    render();
  });

  const stopNav = observeGitHubNavigation(({ url }) => {
    currentRepo = parseGitHubRepoUrl(url);
    render();
  });

  window.addEventListener(
    'pagehide',
    () => {
      stopTheme();
      stopNav();
      reactRoot.unmount();
      host.remove();
    },
    { once: true }
  );
}

mountCodeAtlas();

