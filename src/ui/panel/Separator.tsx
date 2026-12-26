import type { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { themed } from './themed';

const useStyles = themed((t) => ({
  line: { height: StyleSheet.hairlineWidth, backgroundColor: t.separator },
}));

export function Separator({ inset = 0 }: { inset?: number }): ReactElement {
  const { styles } = useStyles();
  return <View style={[styles.line, { marginLeft: inset }]} />;
}
