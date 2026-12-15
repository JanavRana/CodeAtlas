import type { RepoRef } from './repoParser';
import {
  ASK_HISTORY_STORAGE_KEY,
  normalizePersistedAskHistory,
  updatePersistedAskHistoryMap,
  type AskHistoryEntry,
  type PersistedAskHistoryMap,
} from '../content/ask/askModel';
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

const V2_BUTTONS_KEY = 'codeatlas.v2.buttons';
const V2_WINDOWS_KEY = 'codeatlas.v2.windows';
const V1_POSITION_KEY = 'codeatlas.v1.buttonPosition';
const V1_OPACITY_KEY = 'codeatlas.v1.panelOpacity';

export async function loadPersistedUiState(
  viewport: ViewportSize
): Promise<{ buttons: ButtonsState; windows: WindowsState }> {
  try {
    const raw = await chrome.storage.local.get([
      V2_BUTTONS_KEY,
      V2_WINDOWS_KEY,
      V1_POSITION_KEY,
      V1_OPACITY_KEY,
    ]);
    const normalized = normalizePersistedState(
      {
        v2Buttons: raw[V2_BUTTONS_KEY],
        v2Windows: raw[V2_WINDOWS_KEY],
        v1ButtonPosition: raw[V1_POSITION_KEY],
        v1PanelOpacity: raw[V1_OPACITY_KEY],
      },
      viewport
    );

    if (normalized.migratedFromV1) {
      await chrome.storage.local.set({
        [V2_BUTTONS_KEY]: normalized.buttons,
        [V2_WINDOWS_KEY]: normalized.windows,
      });
    }

    return { buttons: normalized.buttons, windows: normalized.windows };
  } catch {
    return {
      buttons: DEFAULT_BUTTONS_STATE,
      windows: getDefaultWindowsState(viewport),
    };
  }
}

export async function saveButtonsState(buttons: ButtonsState): Promise<void> {
  try {
    await chrome.storage.local.set({ [V2_BUTTONS_KEY]: buttons });
  } catch {
    // Ignore storage write errors
  }
}

export async function saveWindowsState(windows: WindowsState): Promise<void> {
  try {
    await chrome.storage.local.set({ [V2_WINDOWS_KEY]: windows });
  } catch {
    // Ignore storage write errors
  }
}

export async function loadLastWikiPage(repo: RepoRef): Promise<number> {
  try {
    const raw = await chrome.storage.local.get([OVERVIEW_PAGES_STORAGE_KEY]);
    return getPersistedOverviewPage(raw[OVERVIEW_PAGES_STORAGE_KEY], repo);
  } catch {
    return 0;
  }
}

export async function saveLastWikiPage(repo: RepoRef, pageIndex: number): Promise<void> {
  try {
    const raw = await chrome.storage.local.get([OVERVIEW_PAGES_STORAGE_KEY]);
    const next = updateOverviewPageMap(raw[OVERVIEW_PAGES_STORAGE_KEY], repo, pageIndex);
    await chrome.storage.local.set({ [OVERVIEW_PAGES_STORAGE_KEY]: next });
  } catch {
    // Ignore storage write errors
  }
}

export async function loadPersistedAskHistory(): Promise<PersistedAskHistoryMap> {
  try {
    const raw = await chrome.storage.local.get([ASK_HISTORY_STORAGE_KEY]);
    return normalizePersistedAskHistory(raw[ASK_HISTORY_STORAGE_KEY]);
  } catch {
    return {};
  }
}

export async function savePersistedAskHistoryForRepo(
  repo: RepoRef,
  entries: readonly AskHistoryEntry[]
): Promise<void> {
  try {
    const raw = await chrome.storage.local.get([ASK_HISTORY_STORAGE_KEY]);
    const next = updatePersistedAskHistoryMap(raw[ASK_HISTORY_STORAGE_KEY], repo, entries);
    await chrome.storage.local.set({ [ASK_HISTORY_STORAGE_KEY]: next });
  } catch {
    // Ignore storage write errors
  }
}
