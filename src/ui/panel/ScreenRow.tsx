import { memo } from 'react';
import type { ReactElement } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Chevron } from './Chevron';
import { formatDuration } from './duration';
import { Separator } from './Separator';
import { themed } from './themed';
import { scoreTone, toneColor } from './tone';

const useStyles = themed((t) => ({
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 60,
    paddingVertical: 8,
    gap: 12,
  },
  ring: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: 18,
    borderWidth: 2,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  score: {
    fontSize: 15,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
  },
  main: { flex: 1, gap: 2 },
  name: { color: t.label, fontSize: 17, lineHeight: 22 },
  meta: { color: t.secondary, fontSize: 13, lineHeight: 16 },
}));

/** A screen in the list; takes primitives so an unchanged one stays still. */
function ScreenRowBase({
  screen,
  score,
  problems,
  loadMs,
  divided,
  onSelect,
}: {
  screen: string;
  score: number;
  problems: number;
  loadMs?: number;
  divided: boolean;
  onSelect: (screen: string) => void;
}): ReactElement {
  const { styles, theme } = useStyles();
  const color = toneColor(theme, scoreTone(score));
  const health =
    problems === 0
      ? 'Healthy'
      : `${problems} problem${problems > 1 ? 's' : ''}`;
  const meta =
    loadMs === undefined
      ? health
      : `${health} · loads in ${formatDuration(loadMs)}`;
  return (
    <>
      {divided ? <Separator inset={48} /> : null}
      <Pressable
        testID="inspector-screen-row"
        accessibilityRole="button"
        accessibilityLabel={`${screen}, score ${score}, ${meta}`}
        onPress={() => onSelect(screen)}
        style={styles.row}
      >
        <View style={[styles.ring, { borderColor: color }]}>
          <Text style={[styles.score, { color }]} maxFontSizeMultiplier={1.2}>
            {score}
          </Text>
        </View>
        <View style={styles.main}>
          <Text style={styles.name} numberOfLines={1}>
            {screen}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {meta}
          </Text>
        </View>
        <Chevron color={theme.chevron} />
      </Pressable>
    </>
  );
}

export const ScreenRow = memo(ScreenRowBase);
