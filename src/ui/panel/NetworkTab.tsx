import { memo, useState } from 'react';
import type { ReactElement } from 'react';
import {
  FlatList,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import type { InspectorState } from '../../core';
import type { NetworkGraphqlInfo, NetworkLogEntry } from '../../core/types';
import { graphqlDetails, operationLabel } from '../../modules/network/graphql';
import { Row } from './Row';
import { CopyButton } from './CopyButton';
import { usePanelStyles } from './styles';
import { useSelection, type SelectionProps } from './useSelection';
import type { Theme } from '../theme';
import { useScrollToNewest } from '../replay/useScrollToNewest';
import type { ReplayView } from '../replay/view';
import { ReplayNote } from './ReplayNote';

/**
 * Entries are recorded on completion, so a missing status means no response.
 * A GraphQL server answers 200 with `errors`, which is a failure too.
 */
export function isFailedRequest(entry: NetworkLogEntry): boolean {
  return (
    entry.status === undefined ||
    entry.status >= 400 ||
    (entry.graphql?.errors ?? 0) > 0
  );
}

const isGraphql = (entry: NetworkLogEntry): boolean =>
  entry.graphql !== undefined;

function statusColor(status: number | undefined, theme: Theme): string {
  if (status === undefined || status >= 400) {
    return theme.bad;
  }
  if (status >= 300) {
    return theme.warn;
  }
  return theme.good;
}

function body(value: unknown): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

export function splitUrl(url: string): { host: string; path: string } {
  const match = /^[a-z][a-z\d+.-]*:\/\/([^/?#]*)(.*)$/i.exec(url);
  if (!match) {
    return { host: '', path: url };
  }
  return { host: match[1] ?? '', path: match[2] || '/' };
}

const shellQuote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

function headerLines(
  headers: Record<string, string> | undefined,
): string | null {
  if (!headers) {
    return null;
  }
  const lines = Object.entries(headers).map(
    ([name, value]) => `${name}: ${value}`,
  );
  return lines.length > 0 ? lines.join('\n') : null;
}

function asCurl(entry: NetworkLogEntry): string {
  const parts = [`curl -X ${entry.method} ${shellQuote(entry.url)}`];
  for (const [name, value] of Object.entries(entry.requestHeaders ?? {})) {
    parts.push(`  -H ${shellQuote(`${name}: ${value}`)}`);
  }
  const req = body(entry.requestBody);
  if (req) {
    parts.push(`  -d ${shellQuote(req)}`);
  }
  return parts.join(' \\\n');
}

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
  const { styles } = usePanelStyles();
  const { hash, message } = graphqlDetails(entry, info);
  return (
    <>
      <Text style={styles.sectionTitle}>GraphQL</Text>
      <Row label="operation" value={operationLabel(info)} />
      {info.field !== undefined && info.field !== info.name ? (
        <Row label="field" value={info.field} />
      ) : null}
      {info.count > 1 ? (
        <Row label="operations" value={String(info.count)} />
      ) : null}
      {info.persisted ? <Row label="persisted" value={hash ?? 'yes'} /> : null}
      {info.upload ? <Row label="upload" value="multipart" /> : null}
      {!pending && info.errors !== undefined ? (
        <Row label="errors" value={String(info.errors)} />
      ) : null}
      {!pending && info.errorCode !== undefined ? (
        <Row label="error code" value={info.errorCode} />
      ) : null}
      {!pending && message !== undefined ? (
        <Row label="message" value={message} />
      ) : null}
    </>
  );
}

function NetworkDetail({
  entry,
  onBack,
  pendingMs,
  saved = false,
}: {
  entry: NetworkLogEntry;
  onBack: () => void;
  /** Elapsed at the shown moment, when the request has not finished by it. */
  pendingMs?: number;
  /** Shown from a saved session, which keeps no headers or bodies. */
  saved?: boolean;
}): ReactElement {
  const { styles, theme } = usePanelStyles();
  const req = body(entry.requestBody);
  const res = body(entry.responseBody);
  const reqHeaders = headerLines(entry.requestHeaders);
  const resHeaders = headerLines(entry.responseHeaders);
  return (
    <View>
      <TouchableOpacity
        accessibilityRole="button"
        onPress={onBack}
        style={styles.back}
      >
        <Text style={styles.backText}>‹ Back to network</Text>
      </TouchableOpacity>
      <Row label="method" value={entry.method} />
      <Row label="url" value={entry.url} />
      <Row
        label="status"
        value={
          pendingMs !== undefined
            ? 'pending'
            : entry.status !== undefined
              ? String(entry.status)
              : 'no response'
        }
      />
      {pendingMs !== undefined ? (
        <Row label="duration" value={`${pendingMs} ms so far`} />
      ) : entry.durationMs !== undefined ? (
        <Row label="duration" value={`${Math.round(entry.durationMs)} ms`} />
      ) : null}

      {entry.graphql ? (
        <GraphqlSection
          entry={entry}
          info={entry.graphql}
          pending={pendingMs !== undefined}
        />
      ) : null}

      {saved ? (
        <ReplayNote>
          Headers and bodies are not saved with a session.
        </ReplayNote>
      ) : (
        <>
          <Text style={styles.sectionTitle}>cURL</Text>
          <View style={styles.codeBlock}>
            <Text style={styles.codeText} selectable>
              {asCurl(entry)}
            </Text>
          </View>
          <CopyButton label="Copy cURL" getText={() => asCurl(entry)} />
        </>
      )}

      {!saved && reqHeaders ? (
        <>
          <Text style={styles.sectionTitle}>Request headers</Text>
          <View style={styles.codeBlock}>
            <Text style={styles.codeText} selectable>
              {reqHeaders}
            </Text>
          </View>
        </>
      ) : null}

      {!saved && req ? (
        <>
          <Text style={styles.sectionTitle}>Request body</Text>
          <View style={styles.codeBlock}>
            <Text style={styles.codeText} selectable>
              {req}
            </Text>
          </View>
        </>
      ) : null}

      {!saved && pendingMs === undefined && resHeaders ? (
        <>
          <Text style={styles.sectionTitle}>Response headers</Text>
          <View style={styles.codeBlock}>
            <Text style={styles.codeText} selectable>
              {resHeaders}
            </Text>
          </View>
        </>
      ) : null}

      {saved ? null : pendingMs !== undefined ? (
        <Text style={styles.empty}>No response yet at this moment.</Text>
      ) : res ? (
        <>
          <Text style={styles.sectionTitle}>Response body</Text>
          <View style={styles.codeBlock}>
            <Text style={styles.codeText} selectable>
              {res}
            </Text>
          </View>
        </>
      ) : (
        <Text style={[styles.empty, { color: theme.muted }]}>
          No response body captured.
        </Text>
      )}
    </View>
  );
}

const NetworkRow = memo(function NetworkRow({
  entry,
  onSelect,
  pendingMs,
}: {
  entry: NetworkLogEntry;
  onSelect: (id: string) => void;
  pendingMs?: number;
}): ReactElement {
  const { styles, theme } = usePanelStyles();
  const { host, path } = splitUrl(entry.url);
  const graphql = entry.graphql;
  const message =
    graphql && pendingMs === undefined
      ? graphqlDetails(entry, graphql).message
      : undefined;
  return (
    <TouchableOpacity
      accessibilityRole="button"
      onPress={() => onSelect(entry.id)}
      style={styles.netRow}
    >
      <View style={styles.methodChip}>
        <Text style={styles.methodText}>{entry.method}</Text>
      </View>
      <View style={styles.netUrlCol}>
        <Text style={styles.netUrl} numberOfLines={1} ellipsizeMode="middle">
          {graphql ? operationLabel(graphql) : path}
        </Text>
        {graphql || host ? (
          <Text style={styles.netHost} numberOfLines={1}>
            {graphql ? `${host}${path.split(/[?#]/)[0]}` : host}
            {graphql?.upload ? ' · upload' : ''}
          </Text>
        ) : null}
        {message !== undefined ? (
          <Text
            style={[styles.netHost, { color: theme.bad }]}
            numberOfLines={1}
          >
            {message}
          </Text>
        ) : null}
      </View>
      {pendingMs !== undefined ? (
        <Text style={styles.netMeta}>{pendingMs}ms so far</Text>
      ) : entry.durationMs !== undefined ? (
        <Text style={styles.netMeta}>{Math.round(entry.durationMs)}ms</Text>
      ) : null}
      <Text
        style={[
          styles.netStatus,
          {
            color:
              pendingMs !== undefined
                ? theme.muted
                : isFailedRequest(entry)
                  ? theme.bad
                  : statusColor(entry.status, theme),
          },
        ]}
      >
        {pendingMs !== undefined ? 'pending' : (entry.status ?? 'ERR')}
      </Text>
    </TouchableOpacity>
  );
});

const NO_PENDING: readonly NetworkLogEntry[] = [];

/** Time since the request started, when it was still running at the moment. */
function elapsed(
  entry: NetworkLogEntry,
  t: number | undefined,
  pending: readonly NetworkLogEntry[],
): number | undefined {
  return t !== undefined && pending.includes(entry)
    ? Math.max(0, Math.round(t - entry.startedAt))
    : undefined;
}

/**
 * Captured HTTP requests: virtualized list with method, status and timing;
 * tap for request/response bodies. Owns its scrolling.
 */
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'failed', label: 'Failed' },
  { key: 'graphql', label: 'GraphQL' },
] as const;

function NetworkTabBase({
  state,
  search = '',
  view,
  pending = NO_PENDING,
  t,
  ...selection
}: {
  state: InspectorState;
  search?: string;
  view?: ReplayView;
  /** Requests started by the shown moment and not finished at it. */
  pending?: readonly NetworkLogEntry[];
  /** The shown moment; needed only with `pending`. */
  t?: number;
} & SelectionProps): ReactElement {
  const { styles } = usePanelStyles();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const [selectedId, setSelectedId] = useSelection(
    selection,
    (id) =>
      state.network.some((e) => e.id === id) ||
      pending.some((e) => e.id === id),
  );

  const query = search.trim().toLowerCase();
  const matches = (e: NetworkLogEntry): boolean =>
    query === '' ||
    e.url.toLowerCase().includes(query) ||
    e.method.toLowerCase().includes(query) ||
    (e.graphql !== undefined &&
      operationLabel(e.graphql).toLowerCase().includes(query));
  const finished = state.network
    .filter(
      (e) =>
        filter === 'all' ||
        (filter === 'failed' ? isFailedRequest(e) : isGraphql(e)),
    )
    .filter(matches)
    .reverse();
  // Not finished at the shown moment, so neither failed nor counted as such.
  const waiting =
    filter === 'failed'
      ? NO_PENDING
      : pending
          .filter((e) => filter === 'all' || isGraphql(e))
          .filter(matches)
          .reverse();
  const rows = [...waiting, ...finished];
  const filters = FILTERS.filter(
    (option) =>
      option.key !== 'graphql' ||
      filter === 'graphql' ||
      state.network.some(isGraphql) ||
      pending.some(isGraphql),
  );

  const list = useScrollToNewest<NetworkLogEntry>(view, rows[0]?.id);

  const selected = selectedId
    ? (state.network.find((e) => e.id === selectedId) ??
      pending.find((e) => e.id === selectedId))
    : undefined;
  if (selected) {
    return (
      <ScrollView
        style={[styles.body, styles.bodyFill]}
        contentContainerStyle={styles.bodyInner}
      >
        <NetworkDetail
          entry={selected}
          onBack={() => setSelectedId(null)}
          pendingMs={elapsed(selected, t, pending)}
          saved={view?.previous}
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
      keyExtractor={(entry) => entry.id}
      renderItem={({ item }) => (
        <NetworkRow
          entry={item}
          onSelect={setSelectedId}
          pendingMs={elapsed(item, t, pending)}
        />
      )}
      initialNumToRender={20}
      windowSize={7}
      maxToRenderPerBatch={20}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        state.network.length === 0 && pending.length === 0 ? undefined : (
          <View style={styles.filterRow}>
            {filters.map((option) => (
              <TouchableOpacity
                key={option.key}
                accessibilityRole="button"
                accessibilityState={{ selected: filter === option.key }}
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
        )
      }
      ListEmptyComponent={
        <Text style={styles.empty}>
          {state.network.length === 0 && pending.length === 0
            ? !view
              ? 'No requests captured yet. `fetch` and XMLHttpRequest are logged automatically.'
              : view.previous && view.total.network === 0
                ? 'No network requests in this saved session. Finished requests are on the Timeline tab.'
                : !view.previous && !view.present.network
                  ? 'Network capture is off.'
                  : 'No requests before this moment.'
            : filter === 'failed' && query === ''
              ? 'No failed requests.'
              : filter === 'graphql' && query === ''
                ? 'No GraphQL requests.'
                : 'No requests match this search.'}
        </Text>
      }
    />
  );
}

export const NetworkTab = memo(NetworkTabBase);
