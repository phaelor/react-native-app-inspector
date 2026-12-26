import { memo } from 'react';
import type { ReactElement } from 'react';
import { Pressable, Text, View } from 'react-native';
import { formatSize } from '../../modules/storage';
import { Chevron } from './Chevron';
import { themed } from './themed';
import { MONO } from './mono';

const useStyles = themed((t) => ({
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 44,
    paddingVertical: 9,
    gap: 12,
  },
  main: { flex: 1, gap: 2 },
  key: { color: t.label, fontFamily: MONO, fontSize: 15, lineHeight: 21 },
  own: { color: t.secondary },
  meta: { color: t.secondary, fontSize: 13, lineHeight: 16 },
  size: {
    color: t.secondary,
    fontSize: 13,
    fontVariant: ['tabular-nums' as const],
  },
}));

function StorageRowBase({
  name,
  preview,
  size,
  onSelect,
}: {
  name: string;
  preview: string;
  size: number;
  onSelect: (key: string) => void;
}): ReactElement {
  const { styles, theme } = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onSelect(name)}
      style={styles.row}
    >
      <View style={styles.main}>
        <Text
          // The inspector's own persistence keys are dimmed.
          style={[styles.key, name.startsWith('@app-inspector/') && styles.own]}
          numberOfLines={1}
        >
          {name}
        </Text>
        {preview !== '' ? (
          <Text style={styles.meta} numberOfLines={1}>
            {preview}
          </Text>
        ) : null}
      </View>
      <Text style={styles.size}>{formatSize(size)}</Text>
      <Chevron color={theme.chevron} />
    </Pressable>
  );
}

export const StorageRow = memo(StorageRowBase);
