import type { ReactElement } from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { usePanelStyles } from './styles';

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
  const { styles } = usePanelStyles();
  if (count <= 0) {
    return null;
  }
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={`${count} new, scroll to top`}
      testID={testID}
      onPress={onPress}
      style={styles.newPill}
    >
      <Text style={styles.newPillText}>{count} new</Text>
    </TouchableOpacity>
  );
}
