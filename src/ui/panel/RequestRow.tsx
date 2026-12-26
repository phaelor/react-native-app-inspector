import { memo } from 'react';
import type { ReactElement } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { NetworkLogEntry } from '../../core/types';
import { graphqlDetails, operationLabel } from '../../modules/network/graphql';
import { formatDuration } from './duration';
import { requestTone, splitUrl } from './requestInfo';
import { themed } from './themed';
import { toneColor } from './tone';

const SLOW_MS = 1000;

const useStyles = themed((t) => ({
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 44,
    paddingVertical: 10,
    gap: 12,
  },
  method: {
    width: 44,
    color: t.secondary,
    fontSize: 12,
    fontWeight: '600' as const,
    letterSpacing: 0.3,
  },
  main: { flex: 1, gap: 2 },
  title: { color: t.label, fontSize: 16, lineHeight: 21 },
  meta: { color: t.secondary, fontSize: 13, lineHeight: 16 },
  bad: { color: t.badText },
  side: { alignItems: 'flex-end' as const, gap: 2 },
  status: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
  },
  time: {
    color: t.secondary,
    fontSize: 13,
    lineHeight: 16,
    fontVariant: ['tabular-nums' as const],
  },
  slow: { color: t.warnText },
}));

export const RequestRow = memo(function RequestRow({
  entry,
  screen,
  onSelect,
  pendingMs,
}: {
  entry: NetworkLogEntry;
  screen?: string;
  onSelect: (id: string) => void;
  /** Elapsed at the shown moment, when the request has not finished by it. */
  pendingMs?: number;
}): ReactElement {
  const { styles, theme } = useStyles();
  const { host, path } = splitUrl(entry.url);
  const graphql = entry.graphql;
  const pending = pendingMs !== undefined;
  const message =
    graphql && !pending ? graphqlDetails(entry, graphql).message : undefined;
  const tone = requestTone(entry, pending);
  const meta = [
    graphql ? `${host}${path.split(/[?#]/)[0]}` : host,
    graphql?.upload ? 'upload' : '',
    screen ?? '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onSelect(entry.id)}
      style={styles.row}
    >
      <Text
        style={[styles.method, tone === 'bad' && styles.bad]}
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1.3}
      >
        {entry.method}
      </Text>
      <View style={styles.main}>
        <Text style={styles.title} numberOfLines={1}>
          {graphql ? operationLabel(graphql) : path}
        </Text>
        {meta ? (
          <Text style={styles.meta} numberOfLines={1}>
            {meta}
          </Text>
        ) : null}
        {message !== undefined ? (
          <Text style={[styles.meta, styles.bad]} numberOfLines={1}>
            {message}
          </Text>
        ) : null}
      </View>
      <View style={styles.side}>
        <Text style={[styles.status, { color: toneColor(theme, tone) }]}>
          {pending ? 'pending' : (entry.status ?? 'ERR')}
        </Text>
        {pending ? (
          <Text style={styles.time}>{pendingMs}ms so far</Text>
        ) : entry.durationMs !== undefined ? (
          <Text
            style={[styles.time, entry.durationMs >= SLOW_MS && styles.slow]}
          >
            {formatDuration(Math.round(entry.durationMs))}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
});
