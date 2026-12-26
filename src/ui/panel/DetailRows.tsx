import { Fragment } from 'react';
import type { ReactElement } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Card } from './Card';
import { Chevron } from './Chevron';
import { Separator } from './Separator';
import { themed } from './themed';
import { toneColor, type Tone } from './tone';
import { MONO } from './mono';

const useStyles = themed((t) => ({
  card: { paddingHorizontal: 16 },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    minHeight: 44,
    paddingVertical: 8,
    gap: 16,
  },
  label: { color: t.label, fontSize: 16 },
  link: { color: t.link },
  value: {
    flexShrink: 1,
    fontSize: 16,
    textAlign: 'right' as const,
    fontVariant: ['tabular-nums' as const],
  },
  mono: { fontFamily: MONO, fontSize: 14 },
}));

export interface DetailRow {
  label: string;
  /** A row without a value or an `onPress` is left out. */
  value?: string;
  tone?: Tone;
  mono?: boolean;
  /** Makes the row a link with a chevron. */
  onPress?: () => void;
  testID?: string;
}

/** The label / value card of a detail view. */
export function DetailRows({
  rows,
}: {
  rows: ReadonlyArray<DetailRow | null | undefined | false>;
}): ReactElement | null {
  const { styles, theme } = useStyles();
  const shown = rows.filter((row): row is DetailRow =>
    Boolean(row && (row.value || row.onPress)),
  );
  if (shown.length === 0) {
    return null;
  }
  return (
    <Card style={styles.card}>
      {shown.map(({ label, value, tone, mono, onPress, testID }, i) => {
        const content = (
          <>
            <Text style={[styles.label, onPress && styles.link]}>{label}</Text>
            {value ? (
              <Text
                selectable={!onPress}
                style={[
                  styles.value,
                  mono && styles.mono,
                  { color: toneColor(theme, tone ?? 'secondary') },
                ]}
              >
                {value}
              </Text>
            ) : null}
            {onPress ? <Chevron color={theme.chevron} /> : null}
          </>
        );
        return (
          <Fragment key={`${label}-${i}`}>
            {i > 0 ? <Separator /> : null}
            {onPress ? (
              <Pressable
                testID={testID}
                accessibilityRole="button"
                onPress={onPress}
                style={styles.row}
              >
                {content}
              </Pressable>
            ) : (
              <View testID={testID} style={styles.row}>
                {content}
              </View>
            )}
          </Fragment>
        );
      })}
    </Card>
  );
}
