import type { ReactElement } from 'react';
import { Text, View } from 'react-native';
import { themed } from './themed';

const useStyles = themed((t) => ({
  wrap: {
    alignItems: 'center' as const,
    paddingVertical: 32,
    paddingHorizontal: 24,
    gap: 6,
  },
  title: {
    color: t.label,
    fontSize: 17,
    fontWeight: '600' as const,
    textAlign: 'center' as const,
  },
  message: {
    color: t.secondary,
    fontSize: 15,
    lineHeight: 20,
    textAlign: 'center' as const,
  },
}));

export function EmptyState({
  title,
  message,
}: {
  title?: string;
  message: string;
}): ReactElement {
  const { styles } = useStyles();
  return (
    <View style={styles.wrap}>
      {title ? <Text style={styles.title}>{title}</Text> : null}
      <Text style={styles.message}>{message}</Text>
    </View>
  );
}
