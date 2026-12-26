import type { ReactElement } from 'react';
import { Pressable, Text } from 'react-native';
import { themed } from './themed';

const useStyles = themed((t) => ({
  button: {
    flexGrow: 1,
    minHeight: 44,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingHorizontal: 16,
    backgroundColor: t.card,
  },
  text: { color: t.link, fontSize: 17 },
  bad: { color: t.badText },
}));

/** A card-filled button; side by side in a row they share the width. */
export function SecondaryButton({
  label,
  onPress,
  destructive,
  testID,
}: {
  label: string;
  onPress: () => void;
  destructive?: boolean;
  testID?: string;
}): ReactElement {
  const { styles } = useStyles();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={styles.button}
    >
      <Text style={[styles.text, destructive && styles.bad]}>{label}</Text>
    </Pressable>
  );
}
