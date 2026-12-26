import {Platform, useColorScheme} from 'react-native';

export interface Palette {
  bg: string;
  surface: string;
  tile: string;
  ink: string;
  muted: string;
  hairline: string;
  accent: string;
  onAccent: string;
  positive: string;
}

const light: Palette = {
  bg: '#F4EFE6',
  surface: '#FBF8F2',
  tile: '#EAE2D4',
  ink: '#1E1A16',
  muted: '#685D52',
  hairline: '#DDD3C2',
  accent: '#A44A24',
  onAccent: '#FFF8F0',
  positive: '#55693F',
};

const dark: Palette = {
  bg: '#171411',
  surface: '#211D19',
  tile: '#2B2621',
  ink: '#F1EADF',
  muted: '#A2978A',
  hairline: '#352F29',
  accent: '#D9794E',
  onAccent: '#1B120C',
  positive: '#9DB08C',
};

export interface Theme {
  dark: boolean;
  colors: Palette;
}

export function useTheme(): Theme {
  const isDark = useColorScheme() === 'dark';
  return {dark: isDark, colors: isDark ? dark : light};
}

export const serif = Platform.select({ios: 'Georgia', default: 'serif'});

export const space = {xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32} as const;

export const radius = {sm: 8, md: 14, lg: 20, pill: 999} as const;
