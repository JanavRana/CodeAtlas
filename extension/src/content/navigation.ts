export type NavigationTrigger = 'initial' | 'turbo:load' | 'popstate' | 'navigatesuccess' | 'mutation';

export interface NavigationEventDetail {
  url: string;
  trigger: NavigationTrigger;
}

export interface EventTargetLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface NavigationEnv {
  doc?: EventTargetLike & { documentElement: Node | null };
  win?: EventTargetLike & {
    navigation?: EventTargetLike;
  };
  getHref?: () => string;
  createObserver?: (callback: () => void) => {
    observe(target: Node, options: MutationObserverInit): void;
    disconnect(): void;
  };
}

/**
 * Watches GitHub single-page-app navigation without patching page-world History APIs.
 * Primary signals: `turbo:load` (bubbles across isolated world), `popstate`, and
 * `window.navigation` `navigatesuccess` when supported; backed by a MutationObserver
 * fallback that compares `location.href` for React-rendered tabs that skip Turbo.
 */
export function observeGitHubNavigation(
  onNavigate: (detail: NavigationEventDetail) => void,
  env: NavigationEnv = {}
): () => void {
  const doc = env.doc ?? document;
  const win = env.win ?? (window as NavigationEnv['win']);
  const getHref = env.getHref ?? (() => window.location.href);
  const createObserver =
    env.createObserver ?? ((cb: () => void) => new MutationObserver(cb));

  let lastUrl = getHref();
  onNavigate({ url: lastUrl, trigger: 'initial' });

  const checkUrlChange = (trigger: NavigationTrigger) => {
    const nextUrl = getHref();
    if (nextUrl === lastUrl) return;
    lastUrl = nextUrl;
    onNavigate({ url: nextUrl, trigger });
  };

  const onTurboLoad = () => checkUrlChange('turbo:load');
  const onPopState = () => checkUrlChange('popstate');
  const onNavigateSuccess = () => checkUrlChange('navigatesuccess');
  const onMutation = () => checkUrlChange('mutation');

  doc.addEventListener('turbo:load', onTurboLoad);
  win?.addEventListener('popstate', onPopState);
  win?.navigation?.addEventListener('navigatesuccess', onNavigateSuccess);

  const observer = createObserver(onMutation);
  if (doc.documentElement) {
    observer.observe(doc.documentElement, { childList: true, subtree: true });
  }

  return () => {
    doc.removeEventListener('turbo:load', onTurboLoad);
    win?.removeEventListener('popstate', onPopState);
    win?.navigation?.removeEventListener('navigatesuccess', onNavigateSuccess);
    observer.disconnect();
  };
}
