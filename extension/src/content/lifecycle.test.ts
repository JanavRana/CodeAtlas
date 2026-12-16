// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  isExtensionContextValid,
  onExtensionContextInvalidated,
  resetExtensionContextStateForTest,
  verifyExtensionContext,
} from './extensionContext';
import { sendWorkerMessage } from '../shared/messages';
import { observeGitHubNavigation } from './navigation';
import { observeGitHubTheme } from './theme';
import { destroyRenderFrame, renderMermaidViaFrame } from './diagram/mermaidBridge';

describe('extension lifecycle and context invalidation', () => {
  it('detects invalidated chrome.runtime.id, runs cleanup once, and returns friendly message error', async () => {
    resetExtensionContextStateForTest();
    const g = globalThis as unknown as { chrome?: unknown };
    const prevChrome = g.chrome;

    const runtimeObj: { id?: string; sendMessage: () => Promise<unknown>; getURL: (p: string) => string } = {
      id: 'ext-abc',
      sendMessage: () => Promise.resolve({ ok: true, type: 'PONG', receivedAt: 1, version: '0.1.0' }),
      getURL: (p: string) => `chrome-extension://ext-abc/${p}`,
    };
    g.chrome = { runtime: runtimeObj };

    try {
      expect(isExtensionContextValid()).toBe(true);
      const onInvalidated = vi.fn();
      const unsub = onExtensionContextInvalidated(onInvalidated);

      // Simulate Chrome reloading/uninstalling extension while tab stays open
      runtimeObj.id = undefined;

      expect(verifyExtensionContext()).toBe(false);
      expect(onInvalidated).toHaveBeenCalledTimes(1);

      const res = await sendWorkerMessage({ type: 'PING', timestamp: Date.now() });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/refresh the page/i);
      }
      // Subsequent calls never double-fire teardown callbacks
      expect(onInvalidated).toHaveBeenCalledTimes(1);
      unsub();
    } finally {
      g.chrome = prevChrome;
      resetExtensionContextStateForTest();
    }
  });

  it('detects thrown Extension context invalidated from sendMessage', async () => {
    resetExtensionContextStateForTest();
    const g = globalThis as unknown as { chrome?: unknown };
    const prevChrome = g.chrome;

    g.chrome = {
      runtime: {
        id: 'ext-abc',
        sendMessage: () => Promise.reject(new Error('Extension context invalidated.')),
      },
    };

    try {
      const onInvalidated = vi.fn();
      onExtensionContextInvalidated(onInvalidated);
      const res = await sendWorkerMessage({ type: 'PING', timestamp: Date.now() });
      expect(res.ok).toBe(false);
      expect(onInvalidated).toHaveBeenCalledTimes(1);
    } finally {
      g.chrome = prevChrome;
      resetExtensionContextStateForTest();
    }
  });

  it('keeps listeners, observers, and iframes flat across 20 SPA navigations and cleans up completely', () => {
    const addWinSpy = vi.spyOn(window, 'addEventListener');
    const remWinSpy = vi.spyOn(window, 'removeEventListener');
    const addDocSpy = vi.spyOn(document, 'addEventListener');
    const remDocSpy = vi.spyOn(document, 'removeEventListener');

    let currentUrl = 'https://github.com/facebook/react';
    const docListeners = new Map<string, Set<() => void>>();
    const winListeners = new Map<string, Set<() => void>>();
    let activeMutationObservers = 0;

    const fakeEnv = {
      doc: {
        documentElement: document.documentElement,
        addEventListener(type: string, fn: () => void) {
          if (!docListeners.has(type)) docListeners.set(type, new Set());
          docListeners.get(type)!.add(fn);
        },
        removeEventListener(type: string, fn: () => void) {
          docListeners.get(type)?.delete(fn);
        },
      },
      win: {
        addEventListener(type: string, fn: () => void) {
          if (!winListeners.has(type)) winListeners.set(type, new Set());
          winListeners.get(type)!.add(fn);
        },
        removeEventListener(type: string, fn: () => void) {
          winListeners.get(type)?.delete(fn);
        },
      },
      getHref: () => currentUrl,
      createObserver: (cb: () => void) => {
        activeMutationObservers += 1;
        return {
          observe: () => {
            void cb;
          },
          disconnect: () => {
            activeMutationObservers -= 1;
          },
        };
      },
    };

    const navEvents: string[] = [];
    const stopNav = observeGitHubNavigation(({ url }) => navEvents.push(url), fakeEnv);
    const stopTheme = observeGitHubTheme(() => {});

    // Simulate 20 SPA navigations (between repos and non-repo pages)
    for (let i = 1; i <= 20; i++) {
      currentUrl =
        i % 4 === 0
          ? `https://github.com/settings/profile?step=${i}`
          : `https://github.com/org${i}/repo-${i}/tree/main`;
      for (const fn of docListeners.get('turbo:load') ?? []) fn();
    }

    expect(navEvents).toHaveLength(21);
    expect(activeMutationObservers).toBe(1);
    expect(docListeners.get('turbo:load')?.size ?? 0).toBe(1);
    expect(winListeners.get('popstate')?.size ?? 0).toBe(1);
    expect(document.querySelectorAll('iframe').length).toBe(0);

    // Tear down everything and confirm listener/observer counts drop back to baseline
    stopNav();
    stopTheme();
    destroyRenderFrame();

    expect(activeMutationObservers).toBe(0);
    expect(docListeners.get('turbo:load')?.size ?? 0).toBe(0);
    expect(winListeners.get('popstate')?.size ?? 0).toBe(0);
    expect(addWinSpy.mock.calls.length - remWinSpy.mock.calls.length).toBeLessThanOrEqual(1);
    expect(addDocSpy.mock.calls.length - remDocSpy.mock.calls.length).toBe(0);

    addWinSpy.mockRestore();
    remWinSpy.mockRestore();
    addDocSpy.mockRestore();
    remDocSpy.mockRestore();
  });

  it('destroys any mounted renderer iframe cleanly when destroyRenderFrame is called', async () => {
    resetExtensionContextStateForTest();
    const g = globalThis as unknown as { chrome?: unknown };
    const prevChrome = g.chrome;
    g.chrome = {
      runtime: {
        id: 'ext-abc',
        getURL: (p: string) => `chrome-extension://ext-abc/${p}`,
      },
    };

    const origCreateElement = document.createElement.bind(document);
    // Use empty srcdoc so happy-dom doesn't throw NotSupportedError for chrome-extension:// src
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'iframe') {
        el.setAttribute('srcdoc', '');
      }
      return el;
    }) as typeof document.createElement);

    try {
      const pending = renderMermaidViaFrame('graph TD; A-->B;', 'default').catch((e) => e);
      expect(document.querySelectorAll('iframe').length).toBe(1);

      destroyRenderFrame();
      expect(document.querySelectorAll('iframe').length).toBe(0);
      const err = await pending;
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/destroyed/i);
    } finally {
      createSpy.mockRestore();
      g.chrome = prevChrome;
      resetExtensionContextStateForTest();
    }
  });
});

