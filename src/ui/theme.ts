import { createContext, useContext } from 'react';
import { useColorScheme } from 'react-native';
import { useAppearance } from './appearance';

/** Panel colours. Optional in {@link Theme}: derived from the base tokens. */
interface PanelTokens {
  groupedBg: string;
  listBg: string;
  card: string;
  /** A card sitting on the list background. */
  cardOnList: string;
  label: string;
  secondary: string;
  separator: string;
  statDivider: string;
  link: string;
  /** Fill of primary buttons and chart lines. */
  primary: string;
  primaryText: string;
  goodText: string;
  warnText: string;
  warnDot: string;
  badText: string;
  neutralDot: string;
  chevron: string;
  field: string;
  /** A field on the grouped background. */
  fieldGrouped: string;
  iconTile: string;
  switchOn: string;
  segmentActive: string;
  shadow: string;
}

/** Semantic colour tokens shared across every inspector surface. */
export interface Theme extends Partial<PanelTokens> {
  scheme: 'light' | 'dark';
  bg: string;
  surface: string;
  divider: string;
  text: string;
  muted: string;
  faint: string;
  accent: string;
  accentText: string;
  /** Soft accent wash for chips and tags. */
  accentSoft: string;
  good: string;
  warn: string;
  bad: string;
  /** Soft danger wash for banners. */
  badSoft: string;
}

export const darkTheme: Theme = {
  scheme: 'dark',
  bg: 'rgba(13, 15, 18, 0.97)',
  surface: 'rgba(255, 255, 255, 0.04)',
  divider: 'rgba(255, 255, 255, 0.07)',
  text: '#e7e9ee',
  muted: '#878d9c',
  faint: '#5b606e',
  accent: '#6aa8ff',
  accentText: '#06203d',
  accentSoft: 'rgba(106, 168, 255, 0.14)',
  good: '#34d399',
  warn: '#fbbf24',
  bad: '#f87171',
  badSoft: 'rgba(248, 113, 113, 0.14)',
};

export const lightTheme: Theme = {
  scheme: 'light',
  bg: 'rgba(255, 255, 255, 0.98)',
  surface: 'rgba(0, 0, 0, 0.04)',
  divider: 'rgba(0, 0, 0, 0.08)',
  text: '#1a1d24',
  muted: '#5b606e',
  faint: '#9aa0ad',
  accent: '#2563eb',
  accentText: '#ffffff',
  accentSoft: 'rgba(37, 99, 235, 0.10)',
  good: '#059669',
  warn: '#d97706',
  bad: '#dc2626',
  badSoft: 'rgba(220, 38, 38, 0.10)',
};

export type ResolvedTheme = Required<Theme>;

const LIGHT_PANEL: PanelTokens = {
  groupedBg: '#F2F2F7',
  listBg: '#FFFFFF',
  card: '#FFFFFF',
  cardOnList: '#F2F2F7',
  label: '#1D1D1F',
  secondary: '#636366',
  separator: '#E5E5EA',
  statDivider: '#E0E0E5',
  link: '#0066CC',
  primary: '#0071E3',
  primaryText: '#FFFFFF',
  goodText: '#1F7D36',
  warnText: '#B25000',
  warnDot: '#E08600',
  badText: '#D70015',
  neutralDot: '#C7C7CC',
  chevron: '#AEAEB2',
  field: '#EEEEF0',
  fieldGrouped: '#E3E3E8',
  iconTile: '#F2F2F7',
  switchOn: '#34C759',
  segmentActive: '#FFFFFF',
  shadow: '#000000',
};

const DARK_PANEL: PanelTokens = {
  groupedBg: '#000000',
  listBg: '#000000',
  card: '#1C1C1E',
  cardOnList: '#1C1C1E',
  label: '#FFFFFF',
  secondary: '#AEAEB2',
  separator: '#38383A',
  statDivider: '#38383A',
  link: '#4DA3FF',
  primary: '#0071E3',
  primaryText: '#FFFFFF',
  goodText: '#30D158',
  warnText: '#FFB340',
  warnDot: '#FFB340',
  badText: '#FF6961',
  neutralDot: '#5A5A5F',
  chevron: '#5A5A5F',
  field: '#1C1C1E',
  fieldGrouped: '#1C1C1E',
  iconTile: '#2C2C2E',
  switchOn: '#30D158',
  segmentActive: '#636366',
  shadow: '#000000',
};

// A theme of the old shape, including a spread copy of a built-in one, keeps
// its own colours.
const derived = (t: Theme): PanelTokens => ({
  groupedBg: t.bg,
  listBg: t.bg,
  card: t.surface,
  cardOnList: t.surface,
  label: t.text,
  secondary: t.muted,
  separator: t.divider,
  statDivider: t.divider,
  link: t.accent,
  primary: t.accent,
  primaryText: t.accentText,
  goodText: t.good,
  warnText: t.warn,
  warnDot: t.warn,
  badText: t.bad,
  neutralDot: t.faint,
  chevron: t.faint,
  field: t.surface,
  fieldGrouped: t.surface,
  iconTile: t.surface,
  switchOn: t.good,
  segmentActive: t.accentSoft,
  shadow: '#000000',
});

const resolved = new WeakMap<Theme, ResolvedTheme>();

/** @internal Every token filled in; cached per theme object. */
export function resolveTheme(theme: Theme): ResolvedTheme {
  let full = resolved.get(theme);
  if (!full) {
    const base =
      theme === lightTheme
        ? LIGHT_PANEL
        : theme === darkTheme
          ? DARK_PANEL
          : derived(theme);
    full = { ...base, ...theme } as ResolvedTheme;
    resolved.set(theme, full);
  }
  return full;
}

const ThemeContext = createContext<Theme | null>(null);

/** @internal Whether the host forces a theme (the panel then offers none). */
export function useHasThemeOverride(): boolean {
  return useContext(ThemeContext) !== null;
}

/** Force a theme on the subtree, overriding the system colour scheme. */
export const ThemeProvider = ThemeContext.Provider;

/** Resolve the active theme: explicit override, else the system scheme. */
export function useTheme(): Theme {
  const override = useContext(ThemeContext);
  const system = useColorScheme();
  const appearance = useAppearance();
  if (override) {
    return override;
  }
  const scheme = appearance === 'system' ? system : appearance;
  return scheme === 'light' ? lightTheme : darkTheme;
}

/** Colour for an FPS reading against the usual 30/50 thresholds. */
export function fpsColor(theme: Theme, fps: number): string {
  if (fps <= 0) {
    return theme.muted;
  }
  if (fps < 30) {
    return theme.bad;
  }
  if (fps < 50) {
    return theme.warn;
  }
  return theme.good;
}

/** Colour for a 0–100 quality score (screens, etc). */
export function scoreColor(theme: Theme, score: number): string {
  if (score >= 80) {
    return theme.good;
  }
  if (score >= 50) {
    return theme.warn;
  }
  return theme.bad;
}
