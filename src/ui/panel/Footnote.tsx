import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { themed } from './themed';

const useStyles = themed((t) => ({
  note: {
    color: t.secondary,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 8,
    paddingHorizontal: 14,
  },
}));

export function Footnote({ children }: { children: string }): ReactElement {
  const { styles } = useStyles();
  return <Text style={styles.note}>{children}</Text>;
}
