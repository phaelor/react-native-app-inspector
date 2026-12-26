import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { themed } from './themed';

const useStyles = themed((t) => ({
  note: {
    color: t.secondary,
    fontSize: 13,
    lineHeight: 18,
    paddingVertical: 8,
  },
}));

/** What a tab does or does not show for the moment being replayed. */
export function ReplayNote({ children }: { children: string }): ReactElement {
  const { styles } = useStyles();
  return (
    <Text
      testID="inspector-replay-note"
      style={styles.note}
      maxFontSizeMultiplier={1.3}
    >
      {children}
    </Text>
  );
}
