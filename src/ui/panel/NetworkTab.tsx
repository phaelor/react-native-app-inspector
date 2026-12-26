import { memo, useMemo, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { FlatList, View } from 'react-native';
import { NETWORK_ENTRY_ID_KEY } from '../../core';
import type { InspectorState } from '../../core';
import type { NetworkLogEntry, TimelineEvent } from '../../core/types';
import { operationLabel } from '../../modules/network/graphql';
import { useScrollToNewest } from '../replay/useScrollToNewest';
import type { ReplayView } from '../replay/view';
import { EmptyState } from './EmptyState';
import { formatDuration } from './duration';
import { LargeTitle } from './LargeTitle';
import { RequestDetail } from './RequestDetail';
import { isFailedRequest } from './requestInfo';
import { RequestRow } from './RequestRow';
import { SearchField } from './SearchField';
import { SegmentSwitch } from './SegmentSwitch';
import { WideRowSeparator, useListHead } from './sectionParts';
import { themed } from './themed';
import { useSelection, type SelectionProps } from './useSelection';

export { isFailedRequest, splitUrl } from './requestInfo';

const useStyles = themed(() => ({
  fill: { flex: 1 },
  head: { paddingHorizontal: 16 },
  content: { paddingHorizontal: 16, paddingBottom: 24 },
}));

type Filter = 'all' | 'failed' | 'graphql';

const NO_PENDING: readonly NetworkLogEntry[] = [];

const isGraphql = (entry: NetworkLogEntry): boolean =>
  entry.graphql !== undefined;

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

/** The screen each request finished on, by entry id. */
function screensByEntry(
  events: readonly TimelineEvent[],
): ReadonlyMap<string, string> {
  const screens = new Map<string, string>();
  for (const event of events) {
    const id = event.data?.[NETWORK_ENTRY_ID_KEY];
    if (typeof id === 'string' && event.screen) {
      screens.set(id, event.screen);
    }
  }
  return screens;
}

function summary(
  finished: readonly NetworkLogEntry[],
  waiting: number,
): string | undefined {
  const count = finished.length + waiting;
  if (count === 0) {
    return undefined;
  }
  const total = `${count} ${count === 1 ? 'request' : 'requests'}`;
  let sum = 0;
  let timed = 0;
  for (const { durationMs } of finished) {
    if (durationMs !== undefined) {
      sum += durationMs;
      timed += 1;
    }
  }
  return timed > 0
    ? `${total} · ${formatDuration(Math.round(sum / timed))} average`
    : total;
}

function RequestList({
  state,
  search,
  onSearchChange,
  view,
  pending,
  t,
  filter,
  onFilterChange,
  onSelect,
  switcher,
}: {
  state: InspectorState;
  search: string;
  onSearchChange?: (text: string) => void;
  view?: ReplayView;
  pending: readonly NetworkLogEntry[];
  t?: number;
  filter: Filter;
  onFilterChange: (filter: Filter) => void;
  onSelect: (id: string) => void;
  switcher?: ReactNode;
}): ReactElement {
  const { styles } = useStyles();
  const placeHead = useListHead();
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
  const empty = state.network.length === 0 && pending.length === 0;
  const failed = state.network.filter(isFailedRequest).length;
  const segments: Array<{ key: Filter; label: string }> = [
    { key: 'all', label: 'All' },
    { key: 'failed', label: failed > 0 ? `Failed · ${failed}` : 'Failed' },
  ];
  if (
    filter === 'graphql' ||
    state.network.some(isGraphql) ||
    pending.some(isGraphql)
  ) {
    segments.push({ key: 'graphql', label: 'GraphQL' });
  }
  const screens = useMemo(
    () => screensByEntry(state.timeline),
    [state.timeline],
  );

  const list = useScrollToNewest<NetworkLogEntry>(view, rows[0]?.id);

  const head = placeHead(
    <View style={styles.head}>
      <LargeTitle
        title="Network"
        subtitle={summary(state.network, pending.length)}
      />
      {onSearchChange ? (
        <SearchField
          testID="inspector-network-search"
          placeholder="Search requests…"
          value={search}
          onChangeText={onSearchChange}
        />
      ) : null}
      {switcher}
      {empty ? null : (
        <SegmentSwitch<Filter>
          testID="inspector-network-filter"
          segments={segments}
          value={filter}
          onChange={onFilterChange}
        />
      )}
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
        keyExtractor={(entry) => entry.id}
        renderItem={({ item }) => (
          <RequestRow
            entry={item}
            screen={screens.get(item.id)}
            onSelect={onSelect}
            pendingMs={elapsed(item, t, pending)}
          />
        )}
        ItemSeparatorComponent={WideRowSeparator}
        initialNumToRender={20}
        windowSize={7}
        maxToRenderPerBatch={20}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={head.inside}
        ListEmptyComponent={
          <EmptyState
            message={
              empty
                ? !view
                  ? 'No requests captured yet. `fetch` and XMLHttpRequest are logged automatically.'
                  : view.previous && view.total.network === 0
                    ? 'No network requests in this saved session. Finished requests are on the Timeline screen.'
                    : !view.previous && !view.present.network
                      ? 'Network capture is off.'
                      : 'No requests before this moment.'
                : filter === 'failed' && query === ''
                  ? 'No failed requests.'
                  : filter === 'graphql' && query === ''
                    ? 'No GraphQL requests.'
                    : 'No requests match this search.'
            }
          />
        }
      />
    </View>
  );
}

/**
 * Captured HTTP requests: virtualized list with method, status and timing;
 * tap for request/response bodies. Owns its scrolling.
 */
function NetworkTabBase({
  state,
  search = '',
  onSearchChange,
  view,
  pending = NO_PENDING,
  t,
  switcher,
  ...selection
}: {
  state: InspectorState;
  search?: string;
  onSearchChange?: (text: string) => void;
  view?: ReplayView;
  /** Requests started by the shown moment and not finished at it. */
  pending?: readonly NetworkLogEntry[];
  /** The shown moment; needed only with `pending`. */
  t?: number;
  /** Drawn under the search field of the list. */
  switcher?: ReactNode;
} & SelectionProps): ReactElement {
  const [filter, setFilter] = useState<Filter>('all');
  const [selectedId, setSelectedId] = useSelection(
    selection,
    (id) =>
      state.network.some((e) => e.id === id) ||
      pending.some((e) => e.id === id),
  );

  const selected = selectedId
    ? (state.network.find((e) => e.id === selectedId) ??
      pending.find((e) => e.id === selectedId))
    : undefined;
  return selected ? (
    <RequestDetail
      entry={selected}
      events={state.timeline}
      pendingMs={elapsed(selected, t, pending)}
      saved={view?.previous}
    />
  ) : (
    <RequestList
      state={state}
      search={search}
      onSearchChange={onSearchChange}
      view={view}
      pending={pending}
      t={t}
      filter={filter}
      onFilterChange={setFilter}
      onSelect={setSelectedId}
      switcher={switcher}
    />
  );
}

export const NetworkTab = memo(NetworkTabBase);
