import { StyleSheet } from 'react-native';
import { useTheme } from '../theme';
import type { Theme } from '../theme';

/** Build the inspector stylesheet for a given theme. */
export function makePanelStyles(t: Theme) {
  return StyleSheet.create({
    // Body
    body: {
      paddingHorizontal: 14,
    },
    bodyInner: {
      paddingVertical: 10,
    },

    // Full-screen modal
    fullscreen: {
      flex: 1,
      backgroundColor: t.bg,
    },
    bodyFill: {
      flex: 1,
    },
  });
}

export type PanelStyles = ReturnType<typeof makePanelStyles>;

/** One stylesheet per theme, shared across every component instance. */
const styleCache = new Map<Theme, PanelStyles>();

export function panelStylesFor(theme: Theme): PanelStyles {
  let styles = styleCache.get(theme);
  if (!styles) {
    styles = makePanelStyles(theme);
    styleCache.set(theme, styles);
  }
  return styles;
}

/** Themed panel styles + the resolved theme. */
export function usePanelStyles(): { styles: PanelStyles; theme: Theme } {
  const theme = useTheme();
  return { styles: panelStylesFor(theme), theme };
}
