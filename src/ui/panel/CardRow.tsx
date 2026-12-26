import type { ReactElement, ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Chevron } from './Chevron';
import { themed } from './themed';
import { toneColor, type Tone } from './tone';

const useStyles = themed((t) => ({
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 6,
    gap: 12,
  },
  tile: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: t.iconTile,
  },
  title: { flex: 1, color: t.label, fontSize: 17 },
  centered: { textAlign: 'center' as const },
  value: {
    flexShrink: 1,
    // The title has no basis of its own: an uncapped value would squeeze it out.
    maxWidth: '50%' as const,
    fontSize: 15,
    fontVariant: ['tabular-nums' as const],
  },
}));

/** A settings-style row of a grouped card. */
export function CardRow({
  title,
  titleTone = 'default',
  centered,
  value,
  valueTone = 'secondary',
  icon,
  right,
  chevron,
  onPress,
  disabled,
  testID,
  accessibilityLabel,
}: {
  title: string;
  titleTone?: Tone;
  centered?: boolean;
  value?: string;
  valueTone?: Tone;
  /** Shown in a 30 pt tile before the title. */
  icon?: ReactNode;
  right?: ReactNode;
  chevron?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  testID?: string;
  /** Defaults to the title and value. */
  accessibilityLabel?: string;
}): ReactElement {
  const { styles, theme } = useStyles();
  const content = (
    <>
      {icon ? <View style={styles.tile}>{icon}</View> : null}
      <Text
        style={[
          styles.title,
          { color: toneColor(theme, titleTone) },
          centered && styles.centered,
        ]}
      >
        {title}
      </Text>
      {value ? (
        <Text
          style={[styles.value, { color: toneColor(theme, valueTone) }]}
          numberOfLines={1}
          ellipsizeMode="middle"
        >
          {value}
        </Text>
      ) : null}
      {right}
      {chevron ? <Chevron color={theme.chevron} /> : null}
    </>
  );
  // A row holding a control of its own is not itself a button.
  if (!onPress && !disabled) {
    return (
      <View testID={testID} style={styles.row}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={
        accessibilityLabel ?? (value ? `${title}, ${value}` : title)
      }
      accessibilityState={{ disabled: disabled === true }}
      disabled={disabled}
      onPress={onPress}
      style={styles.row}
    >
      {content}
    </Pressable>
  );
}
