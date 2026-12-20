import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { usePanelStyles } from './styles';

/** What a tab does or does not show for the moment being replayed. */
export function ReplayNote({ children }: { children: string }): ReactElement {
  const { styles } = usePanelStyles();
  return (
    <Text
      testID="inspector-replay-note"
      style={styles.replayNote}
      maxFontSizeMultiplier={1.3}
    >
      {children}
    </Text>
  );
}
