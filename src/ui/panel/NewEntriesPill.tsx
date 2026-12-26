import type { ReactElement } from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { themed } from './themed';

const useStyles = themed((t) => ({
  pill: {
    position: 'absolute' as const,
    top: 8,
    alignSelf: 'center' as const,
    minHeight: 32,
    justifyContent: 'center' as const,
    backgroundColor: t.primary,
    borderRadius: 16,
    paddingHorizontal: 14,
  },
  text: { color: t.primaryText, fontSize: 13, fontWeight: '600' as const },
}));

/** "N new" chip floating over a held list; tapping it returns to the top. */
export function NewEntriesPill({
  count,
  onPress,
  testID,
}: {
  count: number;
  onPress: () => void;
  testID?: string;
}): ReactElement | null {
  const { styles } = useStyles();
  if (count <= 0) {
    return null;
  }
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={`${count} new, scroll to top`}
      testID={testID}
      onPress={onPress}
      hitSlop={6}
      style={styles.pill}
    >
      <Text style={styles.text}>{count} new</Text>
    </TouchableOpacity>
  );
}
