import type { ReactElement } from 'react';
import { Platform, Switch } from 'react-native';
import { themed } from './themed';

const useStyles = themed(() => ({
  // React Native pins the iOS switch to the top of its row.
  centred: { alignSelf: 'center' as const },
}));

export function Toggle({
  value,
  onValueChange,
  accessibilityLabel,
  testID,
}: {
  value: boolean;
  onValueChange: (value: boolean) => void;
  accessibilityLabel: string;
  testID?: string;
}): ReactElement {
  const { styles, theme } = useStyles();
  return (
    <Switch
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      value={value}
      onValueChange={onValueChange}
      trackColor={{ true: theme.switchOn }}
      thumbColor={Platform.OS === 'android' ? theme.primaryText : undefined}
      style={styles.centred}
    />
  );
}
