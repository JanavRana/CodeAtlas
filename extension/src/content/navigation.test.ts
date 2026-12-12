import { describe, expect, it, vi } from 'vitest';
import { observeGitHubNavigation, type NavigationEventDetail } from './navigation';

function createMockTarget() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    addEventListener(type: string, fn: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string) {
      for (const fn of listeners.get(type) ?? []) fn();
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

describe('observeGitHubNavigation', () => {
  it('emits initial URL and responds to turbo:load, popstate, navigatesuccess, and mutation fallback', () => {
    let href = 'https://github.com/facebook/react';
    const docTarget = createMockTarget();
    const winTarget = createMockTarget();
    const navTarget = createMockTarget();
    let mutationCb: () => void = () => {};
    const disconnect = vi.fn();

    const events: NavigationEventDetail[] = [];
    const cleanup = observeGitHubNavigation(
      (detail) => events.push(detail),
      {
        doc: {
          addEventListener: docTarget.addEventListener.bind(docTarget),
          removeEventListener: docTarget.removeEventListener.bind(docTarget),
          documentElement: {} as HTMLElement,
        },
        win: {
          addEventListener: winTarget.addEventListener.bind(winTarget),
          removeEventListener: winTarget.removeEventListener.bind(winTarget),
          navigation: {
            addEventListener: navTarget.addEventListener.bind(navTarget),
            removeEventListener: navTarget.removeEventListener.bind(navTarget),
          },
        },
        getHref: () => href,
        createObserver: (cb) => {
          mutationCb = cb;
          return { observe: vi.fn(), disconnect };
        },
      }
    );

    expect(events).toEqual([
      { url: 'https://github.com/facebook/react', trigger: 'initial' },
    ]);

    // Duplicate turbo:load on same URL should be deduplicated
    docTarget.dispatch('turbo:load');
    expect(events).toHaveLength(1);

    // Navigate via turbo:load
    href = 'https://github.com/vercel/next.js';
    docTarget.dispatch('turbo:load');
    expect(events[1]).toEqual({
      url: 'https://github.com/vercel/next.js',
      trigger: 'turbo:load',
    });

    // Navigate via popstate
    href = 'https://github.com/settings/profile';
    winTarget.dispatch('popstate');
    expect(events[2]).toEqual({
      url: 'https://github.com/settings/profile',
      trigger: 'popstate',
    });

    // Navigate via window.navigation navigatesuccess
    href = 'https://github.com/torvalds/linux';
    navTarget.dispatch('navigatesuccess');
    expect(events[3]).toEqual({
      url: 'https://github.com/torvalds/linux',
      trigger: 'navigatesuccess',
    });

    // Navigate via MutationObserver fallback (e.g. React tab route without Turbo)
    href = 'https://github.com/torvalds/linux/issues';
    mutationCb();
    expect(events[4]).toEqual({
      url: 'https://github.com/torvalds/linux/issues',
      trigger: 'mutation',
    });

    cleanup();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(docTarget.listenerCount('turbo:load')).toBe(0);
    expect(winTarget.listenerCount('popstate')).toBe(0);
    expect(navTarget.listenerCount('navigatesuccess')).toBe(0);
  });
});
