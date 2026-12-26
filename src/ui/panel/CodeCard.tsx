import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { Card } from './Card';
import { themed } from './themed';
import { MONO } from './mono';

const useStyles = themed((t) => ({
  card: { paddingHorizontal: 16, paddingVertical: 14 },
  code: { color: t.label, fontFamily: MONO, fontSize: 13, lineHeight: 19 },
}));

/** Selectable monospaced text. */
export function CodeCard({
  text,
  testID,
}: {
  text: string;
  testID?: string;
}): ReactElement {
  const { styles } = useStyles();
  return (
    <Card style={styles.card}>
      <Text testID={testID} style={styles.code} selectable>
        {text}
      </Text>
    </Card>
  );
}
