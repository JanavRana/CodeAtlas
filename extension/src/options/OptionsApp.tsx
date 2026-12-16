import { useEffect, useId, useState } from 'react';
import { sendWorkerMessage } from '../shared/messages';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  normalizeSettings,
  type CodeAtlasSettings,
  type ThemePreference,
} from '../shared/settings';
import {
  loadSettings,
  resetWindowLayoutStorage,
  saveSettings,
} from '../shared/storage';
import { MAX_WINDOW_OPACITY, clampOpacity } from '../shared/windowLayout';

const SLIDER_MIN_OPACITY = 0.3;

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'auto', label: 'Auto (match GitHub)' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function OptionsApp() {
  const [settings, setSettings] = useState<CodeAtlasSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState<boolean>(false);
  const [clearing, setClearing] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const opacityId = useId();
  const hideBtnsId = useId();

  useEffect(() => {
    let cancelled = false;
    void loadSettings().then((initial) => {
      if (cancelled) return;
      setSettings(initial);
      setLoaded(true);
    });

    const onStorageChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (changes[SETTINGS_STORAGE_KEY]) {
        setSettings(normalizeSettings(changes[SETTINGS_STORAGE_KEY].newValue));
      }
    };

    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged?.addListener) {
      chrome.storage.onChanged.addListener(onStorageChanged);
      return () => {
        cancelled = true;
        chrome.storage.onChanged.removeListener(onStorageChanged);
      };
    }

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const applyDocTheme = () => {
      const dark =
        settings.themeOverride === 'dark' ||
        (settings.themeOverride === 'auto' && mq.matches);
      document.documentElement.classList.toggle('dark', dark);
    };
    applyDocTheme();
    mq.addEventListener('change', applyDocTheme);
    return () => mq.removeEventListener('change', applyDocTheme);
  }, [settings.themeOverride]);

  const updateSettings = async (
    patch: Partial<CodeAtlasSettings>,
    options?: { syncWindowOpacity?: boolean; status?: string }
  ) => {
    const next = normalizeSettings({ ...settings, ...patch });
    setSettings(next);
    await saveSettings(next, { syncWindowOpacity: options?.syncWindowOpacity });
    if (options?.status) {
      setStatusMessage(options.status);
    }
  };

  const handleResetLayout = async () => {
    await resetWindowLayoutStorage();
    setStatusMessage('Window positions and sizes reset across open GitHub tabs.');
  };

  const handleClearCaches = async () => {
    setClearing(true);
    const res = await sendWorkerMessage({ type: 'CLEAR_CACHES' });
    setClearing(false);
    if (res.ok) {
      setStatusMessage(
        `Wiki and diagram caches cleared (${res.clearedStorageKeys} metadata entries removed).`
      );
    } else {
      setStatusMessage(`Could not clear caches: ${res.error}`);
    }
  };

  return (
    <main className="ca-opt-wrap" aria-labelledby="ca-opt-title">
      <header className="ca-opt-header">
        <div>
          <h1 id="ca-opt-title" className="ca-opt-title">
            CodeAtlas Options
          </h1>
          <p className="ca-opt-subtitle">
            Changes apply immediately to open GitHub repository tabs.
          </p>
        </div>
      </header>

      <div className="ca-opt-body">
        <div className="ca-opt-row">
          <div className="ca-opt-label-row">
            <label htmlFor={opacityId} className="ca-opt-label">
              Default window opacity
            </label>
            <span className="ca-opt-hint">
              {Math.round(settings.defaultOpacity * 100)}%
            </span>
          </div>
          <input
            id={opacityId}
            className="ca-opt-range"
            type="range"
            disabled={!loaded}
            min={SLIDER_MIN_OPACITY}
            max={MAX_WINDOW_OPACITY}
            step={0.02}
            value={Math.max(SLIDER_MIN_OPACITY, settings.defaultOpacity)}
            onChange={(e) => {
              const val = clampOpacity(Number.parseFloat(e.target.value));
              void updateSettings(
                { defaultOpacity: val },
                { syncWindowOpacity: true, status: 'Opacity updated.' }
              );
            }}
          />
          <p className="ca-opt-hint">
            Applies to new windows and syncs open windows between 30% and 100%.
          </p>
        </div>

        <div className="ca-opt-row">
          <span className="ca-opt-label" id="ca-opt-theme-label">
            Theme
          </span>
          <div
            className="ca-opt-segmented"
            role="group"
            aria-labelledby="ca-opt-theme-label"
          >
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className="ca-opt-seg-btn"
                aria-pressed={settings.themeOverride === opt.value}
                disabled={!loaded}
                onClick={() =>
                  void updateSettings(
                    { themeOverride: opt.value },
                    { status: `Theme set to ${opt.label}.` }
                  )
                }
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="ca-opt-row">
          <label htmlFor={hideBtnsId} className="ca-opt-check-row">
            <input
              id={hideBtnsId}
              type="checkbox"
              disabled={!loaded}
              checked={settings.hideFloatingButtons}
              onChange={(e) =>
                void updateSettings(
                  { hideFloatingButtons: e.target.checked },
                  {
                    status: e.target.checked
                      ? 'Floating launcher buttons hidden on GitHub tabs.'
                      : 'Floating launcher buttons shown on GitHub tabs.',
                  }
                )
              }
            />
            <span>
              <span className="ca-opt-label" style={{ display: 'block' }}>
                Hide floating launcher buttons
              </span>
              <span className="ca-opt-hint">
                Hides the floating CA and Diagram buttons when windows are closed. Uncheck here anytime to restore them.
              </span>
            </span>
          </label>
        </div>

        <div className="ca-opt-actions">
          <button
            type="button"
            className="ca-opt-btn"
            disabled={!loaded}
            onClick={() => void handleResetLayout()}
          >
            Reset window positions and sizes
          </button>

          <button
            type="button"
            className="ca-opt-btn ca-opt-btn-danger"
            disabled={!loaded || clearing}
            onClick={() => void handleClearCaches()}
          >
            {clearing ? 'Clearing caches…' : 'Clear wiki and diagram caches'}
          </button>
        </div>

        <p className="ca-opt-status" role="status" aria-live="polite">
          {statusMessage}
        </p>
      </div>
    </main>
  );
}

