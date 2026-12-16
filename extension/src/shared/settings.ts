import {
  DEFAULT_WINDOW_OPACITY,
  MAX_WINDOW_OPACITY,
  clamp,
} from './windowLayout';

export const MIN_SETTINGS_OPACITY = 0.6;

export type ThemePreference = 'auto' | 'light' | 'dark';

export interface CodeAtlasSettings {
  defaultOpacity: number;
  themeOverride: ThemePreference;
  hideFloatingButtons: boolean;
}

export const SETTINGS_STORAGE_KEY = 'codeatlas.v2.settings';

export const DEFAULT_SETTINGS: CodeAtlasSettings = {
  defaultOpacity: DEFAULT_WINDOW_OPACITY,
  themeOverride: 'auto',
  hideFloatingButtons: false,
};

export function normalizeSettings(raw: unknown): CodeAtlasSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  const defaultOpacity =
    typeof obj.defaultOpacity === 'number' && Number.isFinite(obj.defaultOpacity)
      ? clamp(obj.defaultOpacity, MIN_SETTINGS_OPACITY, MAX_WINDOW_OPACITY)
      : DEFAULT_SETTINGS.defaultOpacity;

  const themeOverride: ThemePreference =
    obj.themeOverride === 'light' || obj.themeOverride === 'dark' || obj.themeOverride === 'auto'
      ? obj.themeOverride
      : DEFAULT_SETTINGS.themeOverride;

  const hideFloatingButtons =
    typeof obj.hideFloatingButtons === 'boolean'
      ? obj.hideFloatingButtons
      : DEFAULT_SETTINGS.hideFloatingButtons;

  return {
    defaultOpacity,
    themeOverride,
    hideFloatingButtons,
  };
}

