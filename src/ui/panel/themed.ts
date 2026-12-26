import { resolveTheme, useTheme, type ResolvedTheme } from '../theme';

/** A style factory cached per theme object, and the hook that reads it. */
export function themed<T>(
  create: (theme: ResolvedTheme) => T,
): () => { styles: T; theme: ResolvedTheme } {
  const cache = new WeakMap<ResolvedTheme, T>();
  return () => {
    const theme = resolveTheme(useTheme());
    let styles = cache.get(theme);
    if (!styles) {
      styles = create(theme);
      cache.set(theme, styles);
    }
    return { styles, theme };
  };
}
