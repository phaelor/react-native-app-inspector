import type { ReactElement, ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Chevron } from './Chevron';
import { themed } from './themed';

const useStyles = themed((t) => ({
  bar: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    minHeight: 44,
    paddingHorizontal: 8,
    gap: 8,
  },
  side: {
    flexShrink: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
  },
  half: { flex: 1 },
  end: { justifyContent: 'flex-end' as const },
  back: {
    flexShrink: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 44,
    paddingHorizontal: 8,
    gap: 6,
  },
  link: { color: t.link, fontSize: 17 },
  label: { flexShrink: 1 },
  strong: { fontWeight: '600' as const },
  action: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 8,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
}));

export interface NavAction {
  label: string;
  onPress?: () => void;
  testID?: string;
  accessibilityLabel?: string;
  strong?: boolean;
}

/** Back on the left (with the parent's name), one text action on the right. */
export function NavBar({
  back,
  action,
  leading,
  center,
  wideCenter = false,
  trailing,
}: {
  back?: { label: string; onPress: () => void; testID?: string };
  action?: NavAction;
  /** Shown instead of the back button. */
  leading?: ReactNode;
  center?: ReactNode;
  /** Too wide to stay in the middle without cutting the parent's name. */
  wideCenter?: boolean;
  /** Shown before the action. */
  trailing?: ReactNode;
}): ReactElement {
  const { styles, theme } = useStyles();
  const halves = center !== undefined && !wideCenter;
  return (
    <View style={styles.bar}>
      <View style={[styles.side, halves && styles.half]}>
        {back ? (
          <Pressable
            testID={back.testID ?? 'inspector-nav-back'}
            accessibilityRole="button"
            accessibilityLabel={`Back to ${back.label}`}
            onPress={back.onPress}
            style={styles.back}
          >
            <Chevron color={theme.link} direction="left" size={10} />
            <Text
              style={[styles.link, styles.label]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.3}
            >
              {back.label}
            </Text>
          </Pressable>
        ) : (
          leading
        )}
      </View>
      {center}
      <View style={[styles.side, halves && [styles.half, styles.end]]}>
        {trailing}
        {action ? (
          <Pressable
            testID={action.testID}
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel ?? action.label}
            onPress={action.onPress}
            style={styles.action}
          >
            <Text
              style={[styles.link, action.strong && styles.strong]}
              maxFontSizeMultiplier={1.3}
            >
              {action.label}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
