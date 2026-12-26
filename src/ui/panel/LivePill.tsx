import type { ReactElement } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { ReplayMode } from '../replay/useReplay';
import { themed } from './themed';

const useStyles = themed((t) => ({
  touch: {
    minHeight: 44,
    justifyContent: 'center' as const,
    paddingHorizontal: 8,
  },
  pill: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 32,
    borderRadius: 16,
    paddingHorizontal: 12,
    gap: 6,
  },
  onGrouped: { backgroundColor: t.card },
  onList: { backgroundColor: t.cardOnList },
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: { color: t.label, fontSize: 15, fontWeight: '500' as const },
}));

/** The pause toggle: shows the mode and switches between live and frozen. */
export function LivePill({
  mode,
  onPress,
  onList = false,
}: {
  mode: ReplayMode;
  onPress: () => void;
  onList?: boolean;
}): ReactElement {
  const { styles, theme } = useStyles();
  const live = mode === 'live';
  const caption = live
    ? 'Live'
    : mode === 'paused'
      ? 'Paused'
      : 'Previous session';
  return (
    <Pressable
      testID="inspector-pause-toggle"
      accessibilityRole="button"
      accessibilityLabel={live ? 'Pause live updates' : 'Go live'}
      // The label is the action; the value carries the mode.
      accessibilityValue={{ text: caption }}
      onPress={onPress}
      style={styles.touch}
    >
      <View style={[styles.pill, onList ? styles.onList : styles.onGrouped]}>
        <View
          style={[
            styles.dot,
            { backgroundColor: live ? theme.goodText : theme.warnDot },
          ]}
        />
        <Text
          testID={live ? undefined : 'inspector-mode-caption'}
          style={styles.text}
          maxFontSizeMultiplier={1.3}
        >
          {caption}
        </Text>
      </View>
    </Pressable>
  );
}
