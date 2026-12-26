import type { ReactElement, ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { themed } from './themed';

const useStyles = themed((t) => ({
  card: { borderRadius: 12, overflow: 'hidden' as const },
  onGrouped: { backgroundColor: t.card },
  onList: { backgroundColor: t.cardOnList },
}));

/** A grouped block of rows or content. `onList` when it sits on a list. */
export function Card({
  children,
  onList = false,
  style,
}: {
  children: ReactNode;
  onList?: boolean;
  style?: StyleProp<ViewStyle>;
}): ReactElement {
  const { styles } = useStyles();
  return (
    <View
      style={[styles.card, onList ? styles.onList : styles.onGrouped, style]}
    >
      {children}
    </View>
  );
}
