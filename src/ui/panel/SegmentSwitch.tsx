import type { ReactElement } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { usePanelStyles } from './styles';

/** Two or three views of one tab, side by side. */
export function SegmentSwitch<K extends string>({
  segments,
  value,
  onChange,
  testID,
}: {
  segments: ReadonlyArray<{ key: K; label: string }>;
  value: K;
  onChange: (key: K) => void;
  /** Prefix of each segment's `testID`. */
  testID: string;
}): ReactElement {
  const { styles } = usePanelStyles();
  return (
    <View style={styles.segmentRow}>
      {segments.map(({ key, label }) => (
        <TouchableOpacity
          key={key}
          accessibilityRole="button"
          accessibilityState={{ selected: value === key }}
          testID={`${testID}-${key}`}
          onPress={() => onChange(key)}
          style={[styles.segment, value === key && styles.segmentActive]}
        >
          <Text
            style={[
              styles.segmentText,
              value === key && styles.segmentTextActive,
            ]}
          >
            {label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}
