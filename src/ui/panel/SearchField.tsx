import type { ReactElement } from 'react';
import { TextInput, View } from 'react-native';
import { LineIcon } from './LineIcon';
import { themed } from './themed';

const useStyles = themed((t) => ({
  field: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 36,
    borderRadius: 10,
    paddingHorizontal: 10,
    gap: 8,
    marginTop: 10,
    marginBottom: 4,
    backgroundColor: t.field,
  },
  grouped: { backgroundColor: t.fieldGrouped },
  input: { flex: 1, color: t.label, fontSize: 17, paddingVertical: 6 },
}));

export function SearchField({
  value,
  onChangeText,
  placeholder,
  testID,
  grouped,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  testID?: string;
  /** On the grouped background. */
  grouped?: boolean;
}): ReactElement {
  const { styles, theme } = useStyles();
  return (
    <View style={[styles.field, grouped && styles.grouped]}>
      <LineIcon name="search" color={theme.secondary} size={14} />
      <TextInput
        testID={testID}
        style={styles.input}
        placeholder={placeholder}
        placeholderTextColor={theme.secondary}
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChangeText}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
    </View>
  );
}
