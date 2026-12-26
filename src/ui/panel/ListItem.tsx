import type { ReactElement, ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { themed } from './themed';
import { toneColor, type Tone } from './tone';

const useStyles = themed((t) => ({
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 44,
    paddingVertical: 9,
    gap: 12,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  main: { flex: 1, gap: 2 },
  title: { color: t.label, fontSize: 16, lineHeight: 21 },
  meta: { color: t.secondary, fontSize: 13, lineHeight: 16 },
  trailing: {
    fontSize: 13,
    fontVariant: ['tabular-nums' as const],
  },
}));

/**
 * A two-line list row: dot or leading slot, title and meta, trailing value.
 * The list owns the horizontal padding; separate rows with `Separator`.
 */
export function ListItem({
  title,
  meta,
  dotColor,
  leading,
  trailing,
  trailingTone = 'secondary',
  onPress,
  testID,
  dotTestID,
  accessibilityLabel,
}: {
  title: string;
  meta?: string;
  dotColor?: string;
  leading?: ReactNode;
  trailing?: string;
  trailingTone?: Tone;
  onPress?: () => void;
  testID?: string;
  dotTestID?: string;
  accessibilityLabel?: string;
}): ReactElement {
  const { styles, theme } = useStyles();
  return (
    <Pressable
      testID={testID}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel}
      disabled={!onPress}
      onPress={onPress}
      style={styles.row}
    >
      {dotColor ? (
        <View
          testID={dotTestID}
          style={[styles.dot, { backgroundColor: dotColor }]}
        />
      ) : null}
      {leading}
      <View style={styles.main}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {meta ? (
          <Text style={styles.meta} numberOfLines={1}>
            {meta}
          </Text>
        ) : null}
      </View>
      {trailing ? (
        <Text
          style={[styles.trailing, { color: toneColor(theme, trailingTone) }]}
        >
          {trailing}
        </Text>
      ) : null}
    </Pressable>
  );
}
