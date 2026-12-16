import type { RepoRef } from './repoParser';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  normalizeSettings,
  type CodeAtlasSettings,
} from './settings';
import {
  ASK_HISTORY_STORAGE_KEY,
  normalizePersistedAskHistory,
  updatePersistedAskHistoryMap,
  type AskHistoryEntry,
  type PersistedAskHistoryMap,
} from '../content/ask/askModel';
import {
  isContextInvalidatedError,
  isExtensionContextValid,
  markExtensionContextInvalidated,
} from '../content/extensionContext';
import {
  OVERVIEW_PAGES_STORAGE_KEY,
  getPersistedOverviewPage,
  updateOverviewPageMap,
} from '../content/overview/wikiNavigation';
import {
  DEFAULT_BUTTONS_STATE,
  getDefaultWindowsState,
  normalizePersistedState,
  type ButtonsState,
  type ViewportSize,
  type WindowsState,
} from './windowLayout';

export const V2_BUTTONS_KEY = 'codeatlas.v2.buttons';
export const V2_WINDOWS_KEY = 'codeatlas.v2.windows';
const V1_POSITION_KEY = 'codeatlas.v1.buttonPosition';
const V1_OPACITY_KEY = 'codeatlas.v1.panelOpacity';

function checkStorageError(err: unknown): void {
  if (isContextInvalidatedError(err)) {
    markExtensionContextInvalidated();
  }
}

export async function loadPersistedUiState(
  viewport: ViewportSize
): Promise<{ buttons: ButtonsState; windows: WindowsState }> {
  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return {
      buttons: DEFAULT_BUTTONS_STATE,
      windows: getDefaultWindowsState(viewport),
    };
  }
  try {
    const raw = await chrome.storage.local.get([
      V2_BUTTONS_KEY,
      V2_WINDOWS_KEY,
      V1_POSITION_KEY,
      V1_OPACITY_KEY,
      SETTINGS_STORAGE_KEY,
    ]);
    const hasSavedWindows = Boolean(raw[V2_WINDOWS_KEY]) || typeof raw[V1_OPACITY_KEY] === 'number';
    const settings = normalizeSettings(raw[SETTINGS_STORAGE_KEY]);
    const normalized = normalizePersistedState(
      {
        v2Buttons: raw[V2_BUTTONS_KEY],
        v2Windows: raw[V2_WINDOWS_KEY],
        v1ButtonPosition: raw[V1_POSITION_KEY],
        v1PanelOpacity: raw[V1_OPACITY_KEY],
      },
      viewport
    );

    if (!hasSavedWindows) {
      normalized.windows.main.opacity = settings.defaultOpacity;
      normalized.windows.diagram.opacity = settings.defaultOpacity;
    }

    if (normalized.migratedFromV1) {
      await chrome.storage.local.set({
        [V2_BUTTONS_KEY]: normalized.buttons,
        [V2_WINDOWS_KEY]: normalized.windows,
      });
    }

    return { buttons: normalized.buttons, windows: normalized.windows };
  } catch (err) {
    checkStorageError(err);
    return {
      buttons: DEFAULT_BUTTONS_STATE,
      windows: getDefaultWindowsState(viewport),
    };
  }
}

export async function saveButtonsState(buttons: ButtonsState): Promise<void> {
  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return;
  }
  try {
    await chrome.storage.local.set({ [V2_BUTTONS_KEY]: buttons });
  } catch (err) {
    checkStorageError(err);
  }
}

export async function saveWindowsState(windows: WindowsState): Promise<void> {
  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return;
  }
  try {
    await chrome.storage.local.set({ [V2_WINDOWS_KEY]: windows });
  } catch (err) {
    checkStorageError(err);
  }
}

export async function loadSettings(): Promise<CodeAtlasSettings> {
  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return { ...DEFAULT_SETTINGS };
  }
  try {
    const raw = await chrome.storage.local.get([SETTINGS_STORAGE_KEY]);
    return normalizeSettings(raw[SETTINGS_STORAGE_KEY]);
  } catch (err) {
    checkStorageError(err);
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(
  next: CodeAtlasSettings,
  options?: { syncWindowOpacity?: boolean }
): Promise<void> {
  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return;
  }
  const clean = normalizeSettings(next);
  try {
    const payload: Record<string, unknown> = { [SETTINGS_STORAGE_KEY]: clean };
    if (options?.syncWindowOpacity) {
      const raw = await chrome.storage.local.get([V2_WINDOWS_KEY]);
      if (raw[V2_WINDOWS_KEY] && typeof raw[V2_WINDOWS_KEY] === 'object') {
        const winMap = raw[V2_WINDOWS_KEY] as Record<string, Record<string, unknown>>;
        payload[V2_WINDOWS_KEY] = {
          main: { ...(winMap.main ?? {}), opacity: clean.defaultOpacity },
          diagram: { ...(winMap.diagram ?? {}), opacity: clean.defaultOpacity },
        };
      }
    }
    await chrome.storage.local.set(payload);
  } catch (err) {
    checkStorageError(err);
  }
}

export async function resetWindowLayoutStorage(): Promise<void> {
  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return;
  }
  try {
    await chrome.storage.local.remove([V2_WINDOWS_KEY]);
    await chrome.storage.local.set({
      [V2_BUTTONS_KEY]: DEFAULT_BUTTONS_STATE,
    });
  } catch (err) {
    checkStorageError(err);
  }
}

export async function loadLastWikiPage(repo: RepoRef): Promise<number> {
  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return 0;
  }
  try {
    const raw = await chrome.storage.local.get([OVERVIEW_PAGES_STORAGE_KEY]);
    return getPersistedOverviewPage(raw[OVERVIEW_PAGES_STORAGE_KEY], repo);
  } catch (err) {
    checkStorageError(err);
    return 0;
  }
}

export async function saveLastWikiPage(repo: RepoRef, pageIndex: number): Promise<void> {
  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return;
  }
  try {
    const raw = await chrome.storage.local.get([OVERVIEW_PAGES_STORAGE_KEY]);
    const next = updateOverviewPageMap(raw[OVERVIEW_PAGES_STORAGE_KEY], repo, pageIndex);
    await chrome.storage.local.set({ [OVERVIEW_PAGES_STORAGE_KEY]: next });
  } catch (err) {
    checkStorageError(err);
  }
}

export async function loadPersistedAskHistory(): Promise<PersistedAskHistoryMap> {
  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return {};
  }
  try {
    const raw = await chrome.storage.local.get([ASK_HISTORY_STORAGE_KEY]);
    return normalizePersistedAskHistory(raw[ASK_HISTORY_STORAGE_KEY]);
  } catch (err) {
    checkStorageError(err);
    return {};
  }
}

export async function savePersistedAskHistoryForRepo(
  repo: RepoRef,
  entries: readonly AskHistoryEntry[]
): Promise<void> {
  if (!isExtensionContextValid()) {
    markExtensionContextInvalidated();
    return;
  }
  try {
    const raw = await chrome.storage.local.get([ASK_HISTORY_STORAGE_KEY]);
    const next = updatePersistedAskHistoryMap(raw[ASK_HISTORY_STORAGE_KEY], repo, entries);
    await chrome.storage.local.set({ [ASK_HISTORY_STORAGE_KEY]: next });
  } catch (err) {
    checkStorageError(err);
  }
}
