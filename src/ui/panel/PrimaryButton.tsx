import type { ReactElement } from 'react';
import { Pressable, Text } from 'react-native';
import { themed } from './themed';

const useStyles = themed((t) => ({
  button: {
    minHeight: 50,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingHorizontal: 16,
    marginTop: 16,
    backgroundColor: t.primary,
  },
  text: { color: t.primaryText, fontSize: 17, fontWeight: '600' as const },
}));

export function PrimaryButton({
  label,
  onPress,
  testID,
}: {
  label: string;
  onPress: () => void;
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
      <Text style={styles.text}>{label}</Text>
    </Pressable>
  );
}
