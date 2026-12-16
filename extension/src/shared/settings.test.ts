import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings } from './settings';

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(parseHexRgb(hexA));
  const lumB = relativeLuminance(parseHexRgb(hexB));
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('settings normalization', () => {
  it('returns defaults for missing or invalid payloads', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings([])).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings('bad')).toEqual(DEFAULT_SETTINGS);
  });

  it('clamps opacity and sanitizes themeOverride and hideFloatingButtons', () => {
    expect(
      normalizeSettings({
        defaultOpacity: 0.2,
        themeOverride: 'dark',
        hideFloatingButtons: true,
      })
    ).toEqual({
      defaultOpacity: 0.3,
      themeOverride: 'dark',
      hideFloatingButtons: true,
    });

    expect(
      normalizeSettings({
        defaultOpacity: 1.5,
        themeOverride: 'sepia',
        hideFloatingButtons: 'yes',
      })
    ).toEqual({
      defaultOpacity: 1,
      themeOverride: 'auto',
      hideFloatingButtons: false,
    });
  });
});

describe('WCAG AA text contrast in light and dark palettes', () => {
  it('meets >= 4.5:1 contrast for primary, muted, accent, danger, and button pairs', () => {
    // Light theme tokens from styles.css & options.css
    expect(contrastRatio('#1f2328', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#59636e', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#59636e', '#f6f8fa')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#0969da', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#cf222e', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', '#0969da')).toBeGreaterThanOrEqual(4.5);

    // Dark theme tokens from styles.css & options.css
    expect(contrastRatio('#e6edf3', '#161b22')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#9198a1', '#161b22')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#4493f8', '#161b22')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#f85149', '#161b22')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', '#1f6feb')).toBeGreaterThanOrEqual(4.5);
  });
});

