import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { themed } from './themed';

const useStyles = themed((t) => ({
  header: {
    color: t.secondary,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600' as const,
    marginTop: 20,
    marginBottom: 8,
  },
}));

export function SectionHeader({
  children,
}: {
  children: string;
}): ReactElement {
  const { styles } = useStyles();
  return (
    <Text accessibilityRole="header" style={styles.header}>
      {children}
    </Text>
  );
}
