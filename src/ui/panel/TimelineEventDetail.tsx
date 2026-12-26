import type { ReactElement } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { NETWORK_ENTRY_ID_KEY } from '../../core';
import {
  DEFAULT_CORRELATION_WINDOW_MS,
  causeName,
  correlateEvents,
} from '../../core/correlate';
import type { NetworkLogEntry, TimelineEvent } from '../../core/types';
import { graphqlDetails } from '../../modules/network/graphql';
import { Card } from './Card';
import { CopyButton } from './CopyButton';
import { DetailRows, type DetailRow } from './DetailRows';
import { formatDuration } from './duration';
import { sessionTime } from './formatTime';
import { LargeTitle } from './LargeTitle';
import { useInspectorNavigation } from './navigation';
import { SectionHeader } from './SectionHeader';
import { StatCard, type Stat } from './StatCard';
import { themed } from './themed';
import { EVENT_TYPE_NAMES } from './timelineWording';
import type { Tone } from './tone';

const useStyles = themed((t) => ({
  fill: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 32 },
  stats: { marginTop: 16 },
  around: { marginTop: 16, paddingHorizontal: 16, paddingVertical: 14 },
  aroundTitle: {
    color: t.secondary,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600' as const,
    marginBottom: 6,
  },
  aroundText: { color: t.label, fontSize: 16, lineHeight: 22 },
}));

const SEVERITY: Record<
  TimelineEvent['severity'],
  { label: string; tone: Tone }
> = {
  info: { label: 'Info', tone: 'default' },
  warn: { label: 'Warning', tone: 'warn' },
  error: { label: 'Error', tone: 'bad' },
};

/** The id that links the event to its request is not shown or copied. */
function visibleData(event: TimelineEvent): Array<[string, unknown]> {
  return Object.entries(event.data ?? {}).filter(
    ([key, value]) => key !== NETWORK_ENTRY_ID_KEY && value !== undefined,
  );
}

function eventJson(event: TimelineEvent): string {
  const data = visibleData(event);
  return JSON.stringify(
    {
      ...event,
      data: data.length > 0 ? Object.fromEntries(data) : undefined,
    },
    null,
    2,
  );
}

const SHOWN_CAUSES = 3;

/** By type: a severe FPS drop or render is also `error` severity. */
const isFailure = (event: TimelineEvent): boolean =>
  event.type === 'error' ||
  (event.type === 'network' && event.severity === 'error');

/** The main causes, one per line: failures first, then the slowest. */
function causeText(
  causes: readonly TimelineEvent[],
  event: TimelineEvent,
): string {
  // A request that succeeded does not explain an error.
  const blamed = isFailure(event)
    ? causes.filter((c) => c.type !== 'network' || c.severity !== 'info')
    : causes;
  const lines = [...blamed]
    .sort(
      (a, b) =>
        Number(isFailure(b)) - Number(isFailure(a)) ||
        (b.durationMs ?? 0) - (a.durationMs ?? 0),
    )
    .slice(0, SHOWN_CAUSES)
    .map((cause) =>
      cause.durationMs === undefined
        ? causeName(cause)
        : `${causeName(cause)} (${formatDuration(Math.round(cause.durationMs))})`,
    );
  if (lines.length === 0) {
    return 'No correlated causes for this event.';
  }
  if (blamed.length === 1) {
    return `Possible cause: ${lines[0]}`;
  }
  const more = blamed.length - lines.length;
  return [
    'Possible causes:',
    ...lines,
    ...(more > 0 ? [`and ${more} more`] : []),
  ].join('\n');
}

/** Why the linked request failed, where the event's own data does not say. */
function failureMessage(
  event: TimelineEvent,
  request: NetworkLogEntry | undefined,
): string | undefined {
  if (event.severity !== 'error' || !request || event.data?.error) {
    return undefined;
  }
  return request.graphql && graphqlDetails(request, request.graphql).message;
}

function dataRow(key: string, value: unknown, failed: boolean): DetailRow {
  const text =
    value !== null && typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
  const isUrl = key === 'url';
  return {
    label: isUrl ? 'URL' : key.charAt(0).toUpperCase() + key.slice(1),
    value: text,
    mono: isUrl,
    tone:
      key === 'status' && typeof value === 'number' && (failed || value >= 400)
        ? 'bad'
        : undefined,
  };
}

export function TimelineEventDetail({
  event,
  events,
  network,
}: {
  event: TimelineEvent;
  events: readonly TimelineEvent[];
  /** Requests of the shown view: the link needs its entry to be among them. */
  network: readonly NetworkLogEntry[];
}): ReactElement {
  const { styles } = useStyles();
  const { openRequest } = useInspectorNavigation();
  const correlation = correlateEvents(
    events,
    event,
    DEFAULT_CORRELATION_WINDOW_MS,
  );
  const id = event.data?.[NETWORK_ENTRY_ID_KEY];
  const request =
    typeof id === 'string' ? network.find((e) => e.id === id) : undefined;
  const severity = SEVERITY[event.severity];
  const failure = failureMessage(event, request);
  const stats: Stat[] = [
    { label: 'Severity', value: severity.label, tone: severity.tone },
  ];
  if (event.durationMs !== undefined) {
    stats.push({
      label: 'Duration',
      value: formatDuration(Math.round(event.durationMs)),
    });
  }
  if (event.screen) {
    stats.push({ label: 'Screen', value: event.screen });
  }

  return (
    <ScrollView style={styles.fill} contentContainerStyle={styles.content}>
      <LargeTitle
        detail
        title={event.label}
        subtitle={`${EVENT_TYPE_NAMES[event.type]} event · ${sessionTime(event.sinceStartMs)} into the session`}
      />
      <View style={styles.stats}>
        <StatCard items={stats} />
      </View>
      <Card style={styles.around}>
        <Text style={styles.aroundTitle}>What happened around it</Text>
        <Text style={styles.aroundText}>
          {causeText(correlation?.causes ?? [], event)}
        </Text>
      </Card>
      <SectionHeader>Details</SectionHeader>
      <DetailRows
        rows={[
          request && { label: 'Method', value: request.method },
          ...visibleData(event).map(([key, value]) =>
            dataRow(key, value, event.severity === 'error'),
          ),
          failure !== undefined && {
            label: 'Error',
            value: failure,
            tone: 'bad',
          },
          request && {
            label: 'Open request',
            testID: 'inspector-event-open-request',
            onPress: () => openRequest(request.id),
          },
        ]}
      />
      <CopyButton
        variant="primary"
        label="Copy event"
        getText={() => eventJson(event)}
      />
    </ScrollView>
  );
}
