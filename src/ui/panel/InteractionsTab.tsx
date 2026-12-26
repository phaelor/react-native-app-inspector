import { memo } from 'react';
import type { ReactElement } from 'react';
import { FlatList, Text, View } from 'react-native';
import type { InspectorState } from '../../core';
import type { TimelineEvent } from '../../core/types';
import { EmptyState } from './EmptyState';
import { sessionTime } from './formatTime';
import { LargeTitle } from './LargeTitle';
import { RowSeparator, useSectionStyles } from './sectionParts';
import { SearchField } from './SearchField';
import { StatCard } from './StatCard';
import type { Tone } from './tone';
import type { ResolvedTheme } from '../theme';
import { useScrollToNewest } from '../replay/useScrollToNewest';
import type { ReplayView } from '../replay/view';

const SEVERITY_TONE: Record<TimelineEvent['severity'], Tone> = {
  info: 'default',
  warn: 'warn',
  error: 'bad',
};

function latencyColors(
  theme: ResolvedTheme,
  severity: TimelineEvent['severity'],
): { dot: string; text: string } {
  if (severity === 'error') {
    return { dot: theme.badText, text: theme.badText };
  }
  if (severity === 'warn') {
    return { dot: theme.warnDot, text: theme.warnText };
  }
  return { dot: theme.goodText, text: theme.goodText };
}

const InteractionRow = memo(function InteractionRow({
  event,
}: {
  event: TimelineEvent;
}): ReactElement {
  const { styles, theme } = useSectionStyles();
  const colors = latencyColors(theme, event.severity);
  const at = sessionTime(event.sinceStartMs);
  return (
    <View style={styles.row} accessible>
      <View
        testID={`inspector-taps-dot-${event.id}`}
        style={[styles.dot, { backgroundColor: colors.dot }]}
      />
      <View style={styles.main}>
        <Text style={styles.title} numberOfLines={1}>
          {event.label}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {event.screen ? `${event.screen} · ${at}` : at}
        </Text>
      </View>
      <Text style={[styles.value, { color: colors.text }]}>
        {`${event.durationMs ?? 0} ms`}
      </Text>
    </View>
  );
});

const keyOf = (event: TimelineEvent): string => event.id;

const renderItem = ({ item }: { item: TimelineEvent }): ReactElement => (
  <InteractionRow event={item} />
);

const ignore = (): void => {};

/**
 * Tap-to-response latency: RAIL-scored summary plus the recent measured
 * interactions (auto-captured taps / `beginInteraction`). Owns its scrolling.
 */
function InteractionsTabBase({
  state,
  search = '',
  onSearchChange = ignore,
  view,
}: {
  state: InspectorState;
  search?: string;
  onSearchChange?: (text: string) => void;
  view?: ReplayView;
}): ReactElement {
  const { styles } = useSectionStyles();
  const query = search.trim().toLowerCase();
  const all = state.timeline.filter((e) => e.type === 'interaction');
  const rows = all
    .filter((e) => query === '' || e.label.toLowerCase().includes(query))
    .reverse();

  const list = useScrollToNewest<TimelineEvent>(view, rows[0]?.id);

  let sum = 0;
  let slow = 0;
  let worst: TimelineEvent | undefined;
  for (const event of all) {
    sum += event.durationMs ?? 0;
    if (event.severity !== 'info') {
      slow += 1;
    }
    if (!worst || (event.durationMs ?? 0) > (worst.durationMs ?? 0)) {
      worst = event;
    }
  }

  const header = (
    <>
      <LargeTitle
        title="Taps"
        subtitle={
          worst
            ? `${all.length} measured · time from tap to response`
            : undefined
        }
      />
      {worst ? (
        <View style={styles.rows}>
          <StatCard
            onList
            items={[
              {
                label: 'Average',
                value: `${Math.round(sum / all.length)} ms`,
                testID: 'inspector-taps-average',
              },
              {
                label: 'Worst',
                value: `${worst.durationMs ?? 0} ms`,
                tone: SEVERITY_TONE[worst.severity],
                testID: 'inspector-taps-worst',
              },
              {
                label: 'Slow, over 100 ms',
                value: String(slow),
                tone: slow > 0 ? 'warn' : 'default',
                testID: 'inspector-taps-slow',
              },
            ]}
          />
        </View>
      ) : null}
      <View style={styles.search}>
        <SearchField
          testID="inspector-interactions-search"
          placeholder="Search taps…"
          value={search}
          onChangeText={onSearchChange}
        />
      </View>
    </>
  );

  return (
    <FlatList
      ref={list}
      style={styles.fill}
      contentContainerStyle={styles.content}
      data={rows}
      keyExtractor={keyOf}
      renderItem={renderItem}
      ItemSeparatorComponent={RowSeparator}
      initialNumToRender={20}
      windowSize={7}
      maxToRenderPerBatch={20}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={header}
      ListEmptyComponent={
        <EmptyState
          message={
            all.length > 0
              ? 'No taps match this search.'
              : view
                ? 'No taps before this moment.'
                : 'No taps measured yet. Tap any button in the app, or call AppInspector.beginInteraction(label).'
          }
        />
      }
    />
  );
}

export const InteractionsTab = memo(InteractionsTabBase);
