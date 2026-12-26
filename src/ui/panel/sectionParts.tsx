import { memo } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { Separator } from './Separator';
import { themed } from './themed';

/** Shared by the Logs, Push and Taps lists and their details. */
export const useSectionStyles = themed((t) => ({
  fill: { flex: 1 },
  head: { paddingHorizontal: 16 },
  // The list content already has the side padding.
  headInside: { marginHorizontal: -16 },
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  titleRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: 12,
  },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 44,
    paddingVertical: 9,
    gap: 12,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  main: { flex: 1, gap: 2 },
  // Stacks under `main`: a title there must not take `flex`.
  title: { color: t.label, fontSize: 16, lineHeight: 21 },
  muted: { color: t.secondary },
  metaLine: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    columnGap: 8,
  },
  meta: { color: t.secondary, fontSize: 13, lineHeight: 16 },
  strongMeta: { fontWeight: '600' as const },
  trailing: {
    color: t.secondary,
    fontSize: 13,
    fontVariant: ['tabular-nums' as const],
  },
  value: {
    fontSize: 16,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
  },
  detail: { flexGrow: 1, paddingHorizontal: 16, paddingBottom: 24 },
  rows: { marginTop: 16 },
  search: { paddingTop: 4, paddingBottom: 6 },
  code: { marginTop: 12 },
  footer: { marginTop: 'auto' as const },
}));

const SHORT_WINDOW = 480;

/**
 * Where a list's title, search and filters go: above the list, or, in a short
 * window (a phone on its side), inside it, so that they scroll away.
 */
export function useListHead(): (head: ReactElement) => {
  above: ReactElement | null;
  inside: ReactElement | undefined;
} {
  const { styles } = useSectionStyles();
  const { height } = useWindowDimensions();
  return (head) =>
    height < SHORT_WINDOW
      ? { above: null, inside: <View style={styles.headInside}>{head}</View> }
      : { above: head, inside: undefined };
}

/** Memoized: a list re-renders every cell when a row is added or replayed. */
export const RowSeparator = memo(function RowSeparator(): ReactElement {
  return <Separator inset={20} />;
});

/** For rows with a wider leading slot. */
export const WideRowSeparator = memo(function WideRowSeparator(): ReactElement {
  return <Separator inset={56} />;
});

/** A scrolling detail view with its action pinned to the bottom when short. */
export function DetailScreen({
  children,
  footer,
}: {
  children: ReactNode;
  footer?: ReactNode;
}): ReactElement {
  const { styles } = useSectionStyles();
  return (
    <ScrollView style={styles.fill} contentContainerStyle={styles.detail}>
      {children}
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </ScrollView>
  );
}
