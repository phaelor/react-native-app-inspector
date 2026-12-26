import { useState } from 'react';
import type { ReactElement } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { NETWORK_ENTRY_ID_KEY } from '../../core';
import type {
  NetworkGraphqlInfo,
  NetworkLogEntry,
  TimelineEvent,
} from '../../core/types';
import { graphqlDetails, operationLabel } from '../../modules/network/graphql';
import { CodeCard } from './CodeCard';
import { CopyButton } from './CopyButton';
import { DetailRows } from './DetailRows';
import { Footnote } from './Footnote';
import { formatDuration } from './duration';
import { sessionTime } from './formatTime';
import { LargeTitle } from './LargeTitle';
import { ReplayNote } from './ReplayNote';
import {
  asCurl,
  bodyText,
  headerLines,
  headerValue,
  requestTone,
  sizeText,
  splitUrl,
} from './requestInfo';
import { SectionHeader } from './SectionHeader';
import { SegmentSwitch } from './SegmentSwitch';
import { StatCard, type Stat } from './StatCard';
import { themed } from './themed';
import { MONO } from './mono';

const useStyles = themed((t) => ({
  fill: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 32 },
  host: {
    color: t.secondary,
    fontFamily: MONO,
    fontSize: 14,
    lineHeight: 20,
  },
  stats: { marginTop: 16 },
  segments: { marginTop: 10, marginBottom: 4 },
  rows: { marginTop: 16 },
}));

type Part = 'response' | 'request' | 'headers';

const PARTS: ReadonlyArray<{ key: Part; label: string }> = [
  { key: 'response', label: 'Response' },
  { key: 'request', label: 'Request' },
  { key: 'headers', label: 'Headers' },
];

function GraphqlSection({
  entry,
  info,
  pending,
}: {
  entry: NetworkLogEntry;
  info: NetworkGraphqlInfo;
  /** Not answered at the shown moment, so its errors are not known yet. */
  pending: boolean;
}): ReactElement {
  const { hash, message } = graphqlDetails(entry, info);
  return (
    <>
      <SectionHeader>GraphQL</SectionHeader>
      <DetailRows
        rows={[
          { label: 'Operation', value: operationLabel(info) },
          info.field !== info.name && { label: 'Field', value: info.field },
          info.count > 1 && {
            label: 'Operations',
            value: String(info.count),
          },
          info.persisted && { label: 'Persisted', value: hash ?? 'yes' },
          info.upload && { label: 'Upload', value: 'multipart' },
          !pending &&
            info.errors !== undefined && {
              label: 'Errors',
              value: String(info.errors),
              tone: info.errors > 0 ? 'bad' : undefined,
            },
          !pending && { label: 'Error code', value: info.errorCode },
          !pending && { label: 'Message', value: message },
        ]}
      />
    </>
  );
}

function Exchange({
  entry,
  pending,
}: {
  entry: NetworkLogEntry;
  pending: boolean;
}): ReactElement {
  const { styles } = useStyles();
  const [part, setPart] = useState<Part>('response');
  const req = bodyText(entry.requestBody);
  const res = bodyText(entry.responseBody);
  const reqHeaders = headerLines(entry.requestHeaders);
  const resHeaders = pending ? null : headerLines(entry.responseHeaders);
  return (
    <>
      <View style={styles.segments}>
        <SegmentSwitch
          grouped
          testID="inspector-request-part"
          segments={PARTS}
          value={part}
          onChange={setPart}
        />
      </View>
      {part === 'response' ? (
        pending ? (
          <Footnote>No response yet at this moment.</Footnote>
        ) : res ? (
          <CodeCard text={res} />
        ) : (
          <Footnote>No response body captured.</Footnote>
        )
      ) : part === 'request' ? (
        req ? (
          <CodeCard text={req} />
        ) : (
          <Footnote>No request body captured.</Footnote>
        )
      ) : (
        <>
          {reqHeaders ? (
            <>
              <SectionHeader>Request headers</SectionHeader>
              <CodeCard text={reqHeaders} />
            </>
          ) : null}
          {resHeaders ? (
            <>
              <SectionHeader>Response headers</SectionHeader>
              <CodeCard text={resHeaders} />
            </>
          ) : null}
          {!reqHeaders && !resHeaders ? (
            <Footnote>No headers captured.</Footnote>
          ) : null}
        </>
      )}
    </>
  );
}

export function RequestDetail({
  entry,
  events,
  pendingMs,
  saved = false,
}: {
  entry: NetworkLogEntry;
  /** Timeline of the shown view, for the screen and the start time. */
  events: readonly TimelineEvent[];
  /** Elapsed at the shown moment, when the request has not finished by it. */
  pendingMs?: number;
  /** Shown from a saved session, which keeps no headers or bodies. */
  saved?: boolean;
}): ReactElement {
  const { styles } = useStyles();
  const pending = pendingMs !== undefined;
  const { host, path } = splitUrl(entry.url);
  const event = events.find((e) => e.data?.[NETWORK_ENTRY_ID_KEY] === entry.id);
  // Events carry both clocks; any one gives the wall time the session began.
  const clock = events[0];
  const startedMs = clock
    ? entry.startedAt - (clock.timestamp - clock.sinceStartMs)
    : -1;
  const stats: Stat[] = [
    {
      label: 'Status',
      value: pending
        ? 'pending'
        : entry.status !== undefined
          ? String(entry.status)
          : 'no response',
      tone: requestTone(entry, pending),
    },
  ];
  if (pending) {
    stats.push({ label: 'Duration', value: `${pendingMs} ms so far` });
  } else if (entry.durationMs !== undefined) {
    stats.push({
      label: 'Duration',
      value: formatDuration(Math.round(entry.durationMs)),
    });
  }
  if (event?.screen) {
    stats.push({ label: 'Screen', value: event.screen });
  }
  const headers = pending || saved ? undefined : entry.responseHeaders;

  return (
    <ScrollView style={styles.fill} contentContainerStyle={styles.content}>
      <LargeTitle
        detail
        title={`${entry.method} ${entry.graphql ? operationLabel(entry.graphql) : path}`}
      />
      {host ? (
        <Text style={styles.host} selectable>
          {host}
        </Text>
      ) : null}
      <View style={styles.stats}>
        <StatCard items={stats} />
      </View>
      {entry.graphql ? (
        <GraphqlSection entry={entry} info={entry.graphql} pending={pending} />
      ) : null}
      {saved ? (
        <ReplayNote>
          Headers and bodies are not saved with a session.
        </ReplayNote>
      ) : (
        <Exchange entry={entry} pending={pending} />
      )}
      <View style={styles.rows}>
        <DetailRows
          rows={[
            { label: 'Method', value: entry.method },
            { label: 'URL', value: entry.url, mono: true },
            {
              label: 'Content type',
              value: headerValue(headers, 'content-type'),
            },
            {
              label: 'Size',
              value: sizeText(headerValue(headers, 'content-length')),
            },
            startedMs >= 0 && {
              label: 'Started',
              value: `${sessionTime(startedMs)} into the session`,
            },
          ]}
        />
      </View>
      {saved ? (
        <CopyButton
          variant="primary"
          label="Copy URL"
          getText={() => entry.url}
        />
      ) : (
        <>
          <SectionHeader>cURL</SectionHeader>
          <CodeCard text={asCurl(entry)} />
          <CopyButton
            variant="primary"
            label="Copy as cURL"
            getText={() => asCurl(entry)}
          />
        </>
      )}
    </ScrollView>
  );
}
