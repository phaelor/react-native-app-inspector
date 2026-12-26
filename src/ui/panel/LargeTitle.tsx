import { useContext, useLayoutEffect } from 'react';
import type { ReactElement } from 'react';
import { Text, View } from 'react-native';
import { HeaderClaimContext, HeaderNoteContext } from './headerContext';
import { ReplayNote } from './ReplayNote';
import { themed } from './themed';

const useStyles = themed((t) => ({
  wrap: { paddingTop: 4, paddingBottom: 2 },
  large: {
    color: t.label,
    fontSize: 34,
    lineHeight: 41,
    fontWeight: '700' as const,
    letterSpacing: -0.4,
  },
  detail: {
    color: t.label,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700' as const,
    letterSpacing: -0.3,
  },
  subtitle: {
    color: t.secondary,
    fontSize: 15,
    lineHeight: 20,
    marginTop: 2,
    fontVariant: ['tabular-nums' as const],
  },
}));

/** Screen title and subtitle. `detail` is the smaller title of a detail view. */
export function LargeTitle({
  title,
  subtitle,
  detail,
}: {
  title: string;
  subtitle?: string;
  detail?: boolean;
}): ReactElement {
  const { styles } = useStyles();
  const claim = useContext(HeaderClaimContext);
  const note = useContext(HeaderNoteContext);
  useLayoutEffect(() => claim?.(), [claim]);
  return (
    <View style={styles.wrap}>
      <Text
        accessibilityRole="header"
        style={detail ? styles.detail : styles.large}
        maxFontSizeMultiplier={1.4}
      >
        {title}
      </Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      {note ? <ReplayNote>{note}</ReplayNote> : null}
    </View>
  );
}
