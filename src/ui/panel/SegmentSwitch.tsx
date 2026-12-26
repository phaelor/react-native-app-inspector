import type { ReactElement } from 'react';
import { Pressable, Text, View } from 'react-native';
import { themed } from './themed';

const useStyles = themed((t) => ({
  track: {
    flexDirection: 'row' as const,
    backgroundColor: t.field,
    borderRadius: 9,
    padding: 2,
    marginVertical: 6,
  },
  grouped: { backgroundColor: t.fieldGrouped },
  segment: {
    flex: 1,
    minHeight: 30,
    borderRadius: 7,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingHorizontal: 4,
  },
  active: {
    backgroundColor: t.segmentActive,
    shadowColor: t.shadow,
    shadowOpacity: 0.12,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  text: { color: t.label, fontSize: 13, fontWeight: '500' as const },
  activeText: { fontWeight: '600' as const },
}));

/** Two or three views of one tab, side by side. */
export function SegmentSwitch<K extends string>({
  segments,
  value,
  onChange,
  testID,
  grouped,
}: {
  segments: ReadonlyArray<{ key: K; label: string }>;
  value: K;
  onChange: (key: K) => void;
  /** Prefix of each segment's `testID`. */
  testID: string;
  /** On the grouped background. */
  grouped?: boolean;
}): ReactElement {
  const { styles } = useStyles();
  return (
    <View style={[styles.track, grouped && styles.grouped]}>
      {segments.map(({ key, label }) => (
        <Pressable
          key={key}
          accessibilityRole="button"
          accessibilityState={{ selected: value === key }}
          testID={`${testID}-${key}`}
          hitSlop={{ top: 7, bottom: 7 }}
          onPress={() => onChange(key)}
          style={[styles.segment, value === key && styles.active]}
        >
          <Text
            style={[styles.text, value === key && styles.activeText]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
          >
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
