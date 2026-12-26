import type { ReactElement } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { themed } from './themed';
import { toneColor, type Tone } from './tone';

const useStyles = themed((t) => ({
  card: {
    flexDirection: 'row' as const,
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 6,
  },
  onGrouped: { backgroundColor: t.card },
  onList: { backgroundColor: t.cardOnList },
  cell: { flex: 1, alignItems: 'center' as const, paddingHorizontal: 2 },
  divided: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: t.statDivider,
  },
  value: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
  },
  large: { fontSize: 26, lineHeight: 30 },
  unit: { fontSize: 15, fontWeight: '500' as const },
  label: { color: t.secondary, fontSize: 12, marginTop: 2 },
}));

export interface Stat {
  label: string;
  value: string;
  unit?: string;
  tone?: Tone;
  testID?: string;
}

/** Up to four figures side by side. `large` is the hub's size. */
export function StatCard({
  items,
  large,
  onList = false,
}: {
  items: readonly Stat[];
  large?: boolean;
  onList?: boolean;
}): ReactElement {
  const { styles, theme } = useStyles();
  return (
    <View style={[styles.card, onList ? styles.onList : styles.onGrouped]}>
      {items.map(({ label, value, unit, tone = 'default', testID }, i) => (
        <View
          key={label}
          testID={testID}
          accessible
          accessibilityLabel={`${label}, ${value}${unit ?? ''}`}
          style={[styles.cell, i > 0 && styles.divided]}
        >
          <Text
            style={[
              styles.value,
              large && styles.large,
              { color: toneColor(theme, tone) },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {value}
            {unit ? <Text style={styles.unit}>{unit}</Text> : null}
          </Text>
          <Text style={styles.label} numberOfLines={2}>
            {label}
          </Text>
        </View>
      ))}
    </View>
  );
}
