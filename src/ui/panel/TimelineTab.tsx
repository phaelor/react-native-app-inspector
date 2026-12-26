import { memo, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { FlatList, Text, View } from 'react-native';
import type { InspectorState } from '../../core';
import {
  DEFAULT_CORRELATION_WINDOW_MS,
  correlateEvents,
  latestProblem,
} from '../../core/correlate';
import type { TimelineEvent, TimelineSeverity } from '../../core/types';
import { useScrollToNewest } from '../replay/useScrollToNewest';
import type { ReplayView } from '../replay/view';
import type { ResolvedTheme } from '../theme';
import { Card } from './Card';
import { causeText } from './causeText';
import { EmptyState } from './EmptyState';
import { sessionTime } from './formatTime';
import { LargeTitle } from './LargeTitle';
import { ListItem } from './ListItem';
import { SearchField } from './SearchField';
import { RowSeparator, useListHead } from './sectionParts';
import { SegmentSwitch } from './SegmentSwitch';
import { themed } from './themed';
import { TimelineEventDetail } from './TimelineEventDetail';
import { eventMeta } from './timelineWording';
import { useSelection, type SelectionProps } from './useSelection';

const useStyles = themed((t) => ({
  fill: { flex: 1 },
  head: { paddingHorizontal: 16 },
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  cause: { paddingHorizontal: 14, paddingVertical: 12, marginVertical: 6 },
  causeText: { color: t.label, fontSize: 15, lineHeight: 20 },
}));

type Filter = 'all' | Exclude<TimelineSeverity, 'info'>;

function severityColor(
  theme: ResolvedTheme,
  severity: TimelineSeverity,
): string {
  switch (severity) {
    case 'error':
      return theme.badText;
    case 'warn':
      return theme.warnDot;
    default:
      return theme.neutralDot;
  }
}

const counted = (label: string, count: number): string =>
  count > 0 ? `${label} · ${count}` : label;

const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

const TimelineEventRow = memo(function TimelineEventRow({
  event,
  onSelect,
}: {
  event: TimelineEvent;
  onSelect: (id: string) => void;
}): ReactElement {
  const { theme } = useStyles();
  return (
    <ListItem
      title={event.label}
      meta={eventMeta(event)}
      dotColor={severityColor(theme, event.severity)}
      dotTestID={`inspector-event-dot-${event.id}`}
      trailing={sessionTime(event.sinceStartMs)}
      onPress={() => onSelect(event.id)}
    />
  );
});

function TimelineList({
  events,
  search,
  onSearchChange,
  view,
  filter,
  onFilterChange,
  onSelect,
}: {
  events: readonly TimelineEvent[];
  search: string;
  onSearchChange?: (text: string) => void;
  view?: ReplayView;
  filter: Filter;
  onFilterChange: (filter: Filter) => void;
  onSelect: (id: string) => void;
}): ReactElement {
  const { styles } = useStyles();
  const placeHead = useListHead();
  const query = search.trim().toLowerCase();
  const rows = useMemo(
    () =>
      events
        .filter((event) => filter === 'all' || event.severity === filter)
        .filter(
          (event) => query === '' || event.label.toLowerCase().includes(query),
        )
        .reverse(),
    [events, filter, query],
  );
  const cause = useMemo(() => {
    const problem = latestProblem(events);
    return problem
      ? causeText(
          correlateEvents(events, problem, DEFAULT_CORRELATION_WINDOW_MS)
            .causes,
          problem,
        )
      : null;
  }, [events]);
  const warnings = events.filter((event) => event.severity === 'warn').length;
  const errors = events.filter((event) => event.severity === 'error').length;

  const list = useScrollToNewest<TimelineEvent>(view, rows[0]?.id);

  const head = placeHead(
    <View style={styles.head}>
      <LargeTitle
        title="Timeline"
        subtitle={
          events.length === 0
            ? undefined
            : errors > 0
              ? `${plural(events.length, 'event')} · ${plural(errors, 'error')}`
              : plural(events.length, 'event')
        }
      />
      {onSearchChange ? (
        <SearchField
          testID="inspector-timeline-search"
          placeholder="Search events…"
          value={search}
          onChangeText={onSearchChange}
        />
      ) : null}
      {events.length > 0 ? (
        <SegmentSwitch<Filter>
          testID="inspector-timeline-filter"
          value={filter}
          onChange={onFilterChange}
          segments={[
            { key: 'all', label: 'All' },
            { key: 'warn', label: counted('Warnings', warnings) },
            { key: 'error', label: counted('Errors', errors) },
          ]}
        />
      ) : null}
    </View>,
  );

  return (
    <View style={styles.fill}>
      {head.above}
      <FlatList
        ref={list}
        style={styles.fill}
        contentContainerStyle={styles.content}
        data={rows}
        keyExtractor={(event) => event.id}
        renderItem={({ item }) => (
          <TimelineEventRow event={item} onSelect={onSelect} />
        )}
        ItemSeparatorComponent={RowSeparator}
        initialNumToRender={20}
        windowSize={7}
        maxToRenderPerBatch={20}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <>
            {head.inside}
            {cause ? (
              <Card onList style={styles.cause}>
                <Text style={styles.causeText}>{cause}</Text>
              </Card>
            ) : null}
          </>
        }
        ListEmptyComponent={
          <EmptyState
            message={
              events.length > 0
                ? 'No events match this filter.'
                : !view
                  ? 'No events yet. Track actions / navigation, or trigger a slow render or FPS drop.'
                  : view.previous && view.total.timeline === 0
                    ? 'No events in this saved session.'
                    : 'No events before this moment.'
            }
          />
        }
      />
    </View>
  );
}

/**
 * Unified timeline: virtualized event list with severity filter, correlation
 * banner and tap-to-detail. Owns its scrolling (list and detail alike).
 */
function TimelineTabBase({
  state,
  search = '',
  onSearchChange,
  view,
  ...selection
}: {
  state: InspectorState;
  search?: string;
  onSearchChange?: (text: string) => void;
  view?: ReplayView;
} & SelectionProps): ReactElement {
  const [filter, setFilter] = useState<Filter>('all');
  const events = state.timeline;
  const [selectedId, setSelectedId] = useSelection(selection, (id) =>
    events.some((event) => event.id === id),
  );

  const selected = selectedId
    ? events.find((event) => event.id === selectedId)
    : undefined;
  return selected ? (
    <TimelineEventDetail
      event={selected}
      events={events}
      network={state.network}
    />
  ) : (
    <TimelineList
      events={events}
      search={search}
      onSearchChange={onSearchChange}
      view={view}
      filter={filter}
      onFilterChange={setFilter}
      onSelect={setSelectedId}
    />
  );
}

export const TimelineTab = memo(TimelineTabBase);
