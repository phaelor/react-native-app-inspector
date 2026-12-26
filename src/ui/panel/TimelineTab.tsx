import { memo, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import {
  FlatList,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import type { InspectorState } from '../../core';
import {
  DEFAULT_CORRELATION_WINDOW_MS,
  correlateEvents,
  latestProblem,
} from '../../core/correlate';
import type { TimelineEvent, TimelineSeverity } from '../../core/types';
import { Row } from './Row';
import { CopyButton } from './CopyButton';
import { usePanelStyles } from './styles';
import { useSelection, type SelectionProps } from './useSelection';
import type { Theme } from '../theme';
import { useScrollToNewest } from '../replay/useScrollToNewest';
import type { ReplayView } from '../replay/view';

const TYPE_TAG: Record<TimelineEvent['type'], string> = {
  lifecycle: 'LIFE',
  action: 'ACT',
  navigation: 'NAV',
  render: 'RND',
  network: 'NET',
  fps: 'FPS',
  memory: 'MEM',
  error: 'ERR',
  interaction: 'TAP',
};

const SEVERITY_FILTERS: Array<{
  key: 'all' | TimelineSeverity;
  label: string;
}> = [
  { key: 'all', label: 'All' },
  { key: 'warn', label: 'Warn' },
  { key: 'error', label: 'Error' },
];

function severityColor(theme: Theme, severity: TimelineSeverity): string {
  switch (severity) {
    case 'error':
      return theme.bad;
    case 'warn':
      return theme.warn;
    default:
      return theme.muted;
  }
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) {
    return String(value);
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(2)}s`;

/**
 * Correlation banner. The leading badge is a styled view, not an emoji —
 * emoji glyphs are missing on some devices and render as "?".
 */
function CauseBanner({ summary }: { summary: string }): ReactElement {
  const { styles } = usePanelStyles();
  return (
    <View style={styles.cause}>
      <View style={styles.causeIcon}>
        <Text style={styles.causeIconText}>!</Text>
      </View>
      <Text style={styles.causeText}>{summary}</Text>
    </View>
  );
}

function TimelineDetail({
  event,
  events,
  onBack,
}: {
  event: TimelineEvent;
  events: readonly TimelineEvent[];
  onBack: () => void;
}): ReactElement {
  const { styles } = usePanelStyles();
  const correlation = correlateEvents(
    events,
    event,
    DEFAULT_CORRELATION_WINDOW_MS,
  );
  const dataEntries = event.data ? Object.entries(event.data) : [];

  return (
    <View>
      <TouchableOpacity
        accessibilityRole="button"
        onPress={onBack}
        style={styles.back}
      >
        <Text style={styles.backText}>‹ Back to timeline</Text>
      </TouchableOpacity>
      <Row label="type" value={event.type} />
      <Row label="event" value={event.label} />
      <Row label="at" value={seconds(event.sinceStartMs)} />
      {event.durationMs !== undefined ? (
        <Row label="duration" value={`${event.durationMs} ms`} />
      ) : null}
      {event.screen ? <Row label="screen" value={event.screen} /> : null}
      <Row label="severity" value={event.severity} />
      {dataEntries.map(([key, value]) => (
        <Row key={key} label={key} value={formatValue(value)} />
      ))}
      {correlation?.summary ? (
        <CauseBanner summary={correlation.summary} />
      ) : (
        <Text style={styles.empty}>No correlated causes for this event.</Text>
      )}
      <CopyButton
        label="Copy event"
        getText={() => JSON.stringify(event, null, 2)}
      />
    </View>
  );
}

const TimelineEventRow = memo(function TimelineEventRow({
  event,
  onSelect,
}: {
  event: TimelineEvent;
  onSelect: (id: string) => void;
}): ReactElement {
  const { styles, theme } = usePanelStyles();
  return (
    <TouchableOpacity
      accessibilityRole="button"
      onPress={() => onSelect(event.id)}
      style={styles.eventRow}
    >
      <View
        testID={`inspector-event-dot-${event.id}`}
        style={[
          styles.dot,
          { backgroundColor: severityColor(theme, event.severity) },
        ]}
      />
      <Text style={styles.eventTime}>{seconds(event.sinceStartMs)}</Text>
      <View style={styles.tagChip}>
        <Text style={styles.tagText}>{TYPE_TAG[event.type]}</Text>
      </View>
      <Text style={styles.eventLabel} numberOfLines={1}>
        {event.label}
      </Text>
      {event.durationMs !== undefined ? (
        <Text style={styles.eventMeta}>{event.durationMs}ms</Text>
      ) : null}
    </TouchableOpacity>
  );
});

/**
 * Unified timeline: virtualized event list with severity filter, correlation
 * banner and tap-to-detail. Owns its scrolling (list and detail alike).
 */
function TimelineTabBase({
  state,
  search = '',
  view,
  ...selection
}: {
  state: InspectorState;
  search?: string;
  view?: ReplayView;
} & SelectionProps): ReactElement {
  const { styles } = usePanelStyles();
  const [filter, setFilter] = useState<'all' | TimelineSeverity>('all');
  const events = state.timeline;
  const [selectedId, setSelectedId] = useSelection(selection, (id) =>
    events.some((event) => event.id === id),
  );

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
  const correlation = useMemo(() => {
    const problem = latestProblem(events);
    return problem
      ? correlateEvents(events, problem, DEFAULT_CORRELATION_WINDOW_MS)
      : null;
  }, [events]);

  const list = useScrollToNewest<TimelineEvent>(view, rows[0]?.id);

  const selected = selectedId
    ? events.find((event) => event.id === selectedId)
    : undefined;
  if (selected) {
    return (
      <ScrollView
        style={[styles.body, styles.bodyFill]}
        contentContainerStyle={styles.bodyInner}
      >
        <TimelineDetail
          event={selected}
          events={events}
          onBack={() => setSelectedId(null)}
        />
      </ScrollView>
    );
  }

  return (
    <FlatList
      ref={list}
      style={[styles.body, styles.bodyFill]}
      contentContainerStyle={styles.bodyInner}
      data={rows}
      keyExtractor={(event) => event.id}
      renderItem={({ item }) => (
        <TimelineEventRow event={item} onSelect={setSelectedId} />
      )}
      initialNumToRender={20}
      windowSize={7}
      maxToRenderPerBatch={20}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        events.length === 0 ? undefined : (
          <>
            {correlation?.summary ? (
              <CauseBanner summary={correlation.summary} />
            ) : null}
            <View style={styles.filterRow}>
              {SEVERITY_FILTERS.map((option) => (
                <TouchableOpacity
                  key={option.key}
                  accessibilityRole="button"
                  onPress={() => setFilter(option.key)}
                  style={[
                    styles.chip,
                    filter === option.key && styles.chipActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      filter === option.key && styles.chipTextActive,
                    ]}
                  >
                    {option.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )
      }
      ListEmptyComponent={
        <Text style={styles.empty}>
          {events.length > 0
            ? 'No events match this filter.'
            : !view
              ? 'No events yet. Track actions / navigation, or trigger a slow render or FPS drop.'
              : view.previous && view.total.timeline === 0
                ? 'No events in this saved session.'
                : 'No events before this moment.'}
        </Text>
      }
    />
  );
}

export const TimelineTab = memo(TimelineTabBase);
