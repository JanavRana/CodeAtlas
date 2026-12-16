import type { ThemePreference } from '../shared/settings';

export type ThemeMode = 'light' | 'dark';

export function resolveEffectiveTheme(
  githubTheme: ThemeMode,
  override: ThemePreference = 'auto'
): ThemeMode {
  if (override === 'light' || override === 'dark') {
    return override;
  }
  return githubTheme;
}

export function resolveGitHubTheme(
  rootElement: HTMLElement = document.documentElement,
  matchDark: () => boolean = () => window.matchMedia('(prefers-color-scheme: dark)').matches
): ThemeMode {
  const colorMode = rootElement.getAttribute('data-color-mode');
  if (colorMode === 'dark') return 'dark';
  if (colorMode === 'light') return 'light';
  return matchDark() ? 'dark' : 'light';
}

export function observeGitHubTheme(onChange: (theme: ThemeMode) => void): () => void {
  const root = document.documentElement;
  let current = resolveGitHubTheme(root);
  onChange(current);

  const emitIfChanged = () => {
    const next = resolveGitHubTheme(root);
    if (next !== current) {
      current = next;
      onChange(next);
    }
  };

  const observer = new MutationObserver(emitIfChanged);
  observer.observe(root, {
    attributes: true,
    attributeFilter: ['data-color-mode', 'data-dark-theme', 'data-light-theme'],
  });

  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  mediaQuery.addEventListener('change', emitIfChanged);

  return () => {
    observer.disconnect();
    mediaQuery.removeEventListener('change', emitIfChanged);
  };
}

