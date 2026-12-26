import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import type { LayoutChangeEvent } from 'react-native';
import { AppInspector } from '../../core';
import type { InspectorState } from '../../core';
import type { SocketFrame, SocketLogEntry } from '../../core/types';
import type { ResolvedTheme } from '../theme';
import type { ReplayView } from '../replay/view';
import { useScrollToNewest } from '../replay/useScrollToNewest';
import { CodeCard } from './CodeCard';
import { CopyButton } from './CopyButton';
import { DetailRows } from './DetailRows';
import { EmptyState } from './EmptyState';
import { Footnote } from './Footnote';
import { LargeTitle } from './LargeTitle';
import { NewEntriesPill } from './NewEntriesPill';
import { splitUrl } from './requestInfo';
import { SearchField } from './SearchField';
import { SectionHeader } from './SectionHeader';
import { WideRowSeparator, useListHead } from './sectionParts';
import { Separator } from './Separator';
import { formatClock, formatDateTime } from './logsView';
import {
  DIRECTION_LABEL,
  EMPTY_SOCKETS,
  STATE_LABEL,
  filterSocketIds,
  frameSummary,
} from './socketFormat';
import { themed } from './themed';
import { useSelection, type SelectionProps } from './useSelection';
import { useHeldList } from './useHeldList';
import { MONO } from './mono';

function stateColor(
  state: SocketLogEntry['state'],
  theme: ResolvedTheme,
): string {
  if (state === 'error') {
    return theme.badText;
  }
  return state === 'open' ? theme.goodText : theme.secondary;
}

const useStyles = themed((t) => ({
  fill: { flex: 1 },
  head: { paddingHorizontal: 16 },
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 44,
    paddingVertical: 10,
    gap: 12,
  },
  state: { width: 44, fontSize: 12, fontWeight: '600' as const },
  main: { flex: 1, gap: 2 },
  title: { color: t.label, fontSize: 16, lineHeight: 21 },
  meta: { color: t.secondary, fontSize: 13, lineHeight: 16 },
  frame: { backgroundColor: t.card, paddingHorizontal: 16 },
  // Rounded ends of the frames card; the rows stay untouched by new frames.
  framesTop: {
    height: 12,
    marginTop: 8,
    backgroundColor: t.card,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  framesBottom: {
    height: 12,
    backgroundColor: t.card,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
  },
  direction: { width: 76, color: t.secondary, fontSize: 12 },
  summary: { flex: 1, color: t.label, fontSize: 15 },
  time: {
    color: t.secondary,
    fontSize: 13,
    fontVariant: ['tabular-nums' as const],
  },
  expanded: { paddingBottom: 8, gap: 8 },
  host: {
    color: t.secondary,
    fontFamily: MONO,
    fontSize: 14,
    lineHeight: 20,
  },
  card: { marginTop: 16, gap: 12 },
}));

const idOf = (id: string): string => id;
const frameKey = (frame: SocketFrame): string => String(frame.seq);

const SocketRow = memo(function SocketRow({
  entry,
  onSelect,
}: {
  entry: SocketLogEntry;
  onSelect: (id: string) => void;
}): ReactElement {
  const { styles, theme } = useStyles();
  const { host, path } = splitUrl(entry.url);
  return (
    <Pressable
      accessibilityRole="button"
      testID={`inspector-sockets-row-${entry.id}`}
      onPress={() => onSelect(entry.id)}
      style={styles.row}
    >
      <Text
        style={[styles.state, { color: stateColor(entry.state, theme) }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1.3}
      >
        {STATE_LABEL[entry.state]}
      </Text>
      <View style={styles.main}>
        <Text style={styles.title} numberOfLines={1} ellipsizeMode="middle">
          {path}
        </Text>
        {host ? (
          <Text style={styles.meta} numberOfLines={1}>
            {host}
          </Text>
        ) : null}
        <Text style={styles.meta}>
          {entry.sentCount} sent / {entry.receivedCount} received
        </Text>
      </View>
    </Pressable>
  );
});

const CAPTURE_OFF =
  'Network capture is off. Enable modules.network to record WebSocket traffic.';

function emptyText(
  sockets: readonly SocketLogEntry[],
  view: ReplayView | undefined,
): string {
  if (sockets.length > 0) {
    return 'No sockets match this search.';
  }
  if (!view) {
    if (AppInspector.getConfig().modules.network === false) {
      return CAPTURE_OFF;
    }
    return AppInspector.socketCaptureUnavailable()
      ? "WebSocket traffic is not recorded: this app's WebSocket cannot be observed."
      : 'No WebSocket connections yet.';
  }
  if (view.total.sockets > 0) {
    return 'No WebSocket connections before this moment.';
  }
  if (!view.previous) {
    return view.present.sockets
      ? 'No WebSocket connections before the pause.'
      : CAPTURE_OFF;
  }
  return view.present.sockets
    ? 'No WebSocket connections in this saved session.'
    : 'WebSocket connections were not saved with this session.';
}

function SocketList({
  sockets,
  search,
  onSearchChange,
  view,
  onSelect,
  switcher,
}: {
  sockets: readonly SocketLogEntry[];
  search: string;
  onSearchChange?: (text: string) => void;
  view?: ReplayView;
  switcher?: ReactNode;
  onSelect: (id: string) => void;
}): ReactElement {
  const { styles } = useStyles();
  const placeHead = useListHead();
  const byId = useMemo(
    () => new Map(sockets.map((entry) => [entry.id, entry])),
    [sockets],
  );
  const ids = useMemo(
    () => filterSocketIds(sockets, search),
    [sockets, search],
  );
  // Ids are held, not entries: counters and state stay live while scrolled.
  const moment =
    view && sockets.length < view.total.sockets ? sockets.length : 'end';
  const held = useHeldList(
    ids,
    idOf,
    `${view?.previous === true}/${moment}/${search.trim()}`,
  );
  useScrollToNewest(view, ids[0], held.listRef);

  const { release } = held;
  const emptied = sockets.length === 0;
  useEffect(() => {
    if (emptied) {
      release();
    }
  }, [emptied, release]);

  const head = placeHead(
    <View style={styles.head}>
      <LargeTitle
        title="Network"
        subtitle={
          sockets.length === 0
            ? undefined
            : `${sockets.length} ${sockets.length === 1 ? 'connection' : 'connections'}`
        }
      />
      {onSearchChange ? (
        <SearchField
          testID="inspector-sockets-search"
          placeholder="Search sockets…"
          value={search}
          onChangeText={onSearchChange}
        />
      ) : null}
      {switcher}
    </View>,
  );

  return (
    <View style={styles.fill}>
      {head.above}
      <View style={styles.fill}>
        <FlatList
          ref={held.listRef}
          style={styles.fill}
          contentContainerStyle={styles.content}
          testID="inspector-sockets-list"
          data={held.data}
          extraData={byId}
          keyExtractor={idOf}
          renderItem={({ item }) => {
            const entry = byId.get(item);
            return entry ? (
              <SocketRow entry={entry} onSelect={onSelect} />
            ) : null;
          }}
          ItemSeparatorComponent={WideRowSeparator}
          initialNumToRender={20}
          onScroll={held.onScroll}
          scrollEventThrottle={32}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={head.inside}
          ListEmptyComponent={<EmptyState message={emptyText(sockets, view)} />}
        />
        <NewEntriesPill
          count={held.pending}
          onPress={held.jumpToTop}
          testID="inspector-sockets-new"
        />
      </View>
    </View>
  );
}

const FrameRow = memo(function FrameRow({
  frame,
  missingBelow,
  expanded,
  onToggle,
}: {
  frame: SocketFrame;
  /** Frames between this one and the next older one that were not kept. */
  missingBelow: number;
  expanded: boolean;
  onToggle: (seq: number) => void;
}): ReactElement {
  const { styles } = useStyles();
  const { preview } = frame;
  return (
    <View style={styles.frame}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={preview ? { expanded } : undefined}
        testID={`inspector-sockets-frame-${frame.seq}`}
        disabled={!preview}
        onPress={() => onToggle(frame.seq)}
        style={styles.row}
      >
        <Text style={styles.direction}>{DIRECTION_LABEL[frame.direction]}</Text>
        <Text style={styles.summary} numberOfLines={1}>
          {frameSummary(frame)}
        </Text>
        <Text style={styles.time}>{formatClock(frame.timestamp)}</Text>
      </Pressable>
      {expanded && preview ? (
        <View style={styles.expanded}>
          <CodeCard text={preview} />
          <Footnote>{`${frame.bytes} bytes`}</Footnote>
          <CopyButton
            variant="secondary"
            label="Copy frame"
            testID="inspector-sockets-copy-frame"
            getText={() => preview}
          />
        </View>
      ) : null}
      {missingBelow > 0 ? (
        <Footnote>
          {`${missingBelow} ${missingBelow === 1 ? 'frame' : 'frames'} not kept`}
        </Footnote>
      ) : null}
    </View>
  );
});

function SocketSummary({
  entry,
  saved,
  onLayout,
}: {
  entry: SocketLogEntry;
  /** From a saved session, which holds no frames. */
  saved: boolean;
  onLayout: (event: LayoutChangeEvent) => void;
}): ReactElement {
  const { styles } = useStyles();
  const { host, path } = splitUrl(entry.url);
  return (
    <View testID="inspector-sockets-summary" onLayout={onLayout}>
      <LargeTitle detail title={path} />
      {host ? <Text style={styles.host}>{host}</Text> : null}
      <View style={styles.card}>
        <DetailRows
          rows={[
            { label: 'State', value: STATE_LABEL[entry.state] },
            { label: 'URL', value: entry.url, mono: true },
            entry.openedAt === undefined
              ? {
                  label: 'First seen',
                  value: formatDateTime(entry.firstSeenAt),
                }
              : { label: 'Opened', value: formatDateTime(entry.openedAt) },
            entry.closedAt !== undefined && {
              label: 'Closed',
              value: formatDateTime(entry.closedAt),
            },
            entry.closeCode !== undefined && {
              label: 'Close code',
              value: String(entry.closeCode),
            },
            { label: 'Reason', value: entry.closeReason },
            {
              label: 'Sent',
              value: `${entry.sentCount} frames, ${entry.sentBytes} bytes`,
            },
            {
              label: 'Received',
              value: `${entry.receivedCount} frames, ${entry.receivedBytes} bytes`,
            },
          ]}
        />
        <CopyButton
          variant="secondary"
          label="Copy URL"
          testID="inspector-sockets-copy-url"
          getText={() => entry.url}
        />
      </View>
      <SectionHeader>Frames</SectionHeader>
      {saved ? null : (
        <Footnote>
          {`Newest first. The first 20 and latest 180 frames of a connection are kept.${
            entry.dropped > 0 ? ` Not kept: ${entry.dropped}.` : ''
          }`}
        </Footnote>
      )}
      {entry.frames.length > 0 ? <View style={styles.framesTop} /> : null}
    </View>
  );
}

function SocketDetail({
  entry,
  view,
}: {
  entry: SocketLogEntry | undefined;
  view?: ReplayView;
}): ReactElement {
  const { styles } = useStyles();
  const frames = useMemo(
    () => (entry ? entry.frames.slice().reverse() : []),
    [entry],
  );
  const [summaryHeight, setSummaryHeight] = useState(0);
  // Frozen frames survive a pause, but not a move of the cursor.
  const top = frames[0]?.seq;
  const [seen, setSeen] = useState({ view, top });
  const start = seen.view === view ? seen : { view, top };
  if (start !== seen) {
    setSeen(start);
  }
  const moment = view && top !== start.top ? (top ?? 'none') : 'end';
  const held = useHeldList(
    frames,
    frameKey,
    `${entry?.id ?? ''}/${moment}`,
    summaryHeight,
  );
  useScrollToNewest(view, top?.toString(), held.listRef);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const { pin, unpin } = held;
  const toggle = useCallback(
    (seq: number) => {
      const next = new Set(expanded);
      if (!next.delete(seq)) {
        next.add(seq);
        pin();
      } else if (next.size === 0) {
        unpin();
      }
      setExpanded(next);
    },
    [expanded, pin, unpin],
  );

  if (!entry) {
    return <EmptyState message="Entry rolled out of the buffer." />;
  }
  return (
    <View style={styles.fill}>
      <FlatList
        ref={held.listRef}
        style={styles.fill}
        contentContainerStyle={styles.content}
        testID="inspector-sockets-frames"
        ListFooterComponent={
          held.data.length > 0 ? (
            <View style={styles.framesBottom} />
          ) : undefined
        }
        data={held.data}
        extraData={expanded}
        keyExtractor={frameKey}
        ListHeaderComponent={
          <SocketSummary
            entry={entry}
            saved={view?.previous === true}
            onLayout={(event) =>
              setSummaryHeight(event.nativeEvent.layout.height)
            }
          />
        }
        renderItem={({ item, index }) => (
          <FrameRow
            frame={item}
            missingBelow={item.seq - (held.data[index + 1]?.seq ?? 0) - 1}
            expanded={expanded.has(item.seq)}
            onToggle={toggle}
          />
        )}
        ItemSeparatorComponent={Separator}
        ListEmptyComponent={
          <EmptyState
            message={
              view?.previous
                ? 'Frames are not saved with a session.'
                : view
                  ? 'No frames kept before this moment.'
                  : 'No frames kept.'
            }
          />
        }
        initialNumToRender={20}
        windowSize={7}
        maxToRenderPerBatch={20}
        onScroll={held.onScroll}
        scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled"
      />
      <NewEntriesPill
        count={held.pending}
        onPress={held.jumpToTop}
        testID="inspector-sockets-frames-new"
      />
    </View>
  );
}

/**
 * WebSocket connections, newest first; tap for one connection's frames. Both
 * lists own their scrolling.
 */
export function SocketsView({
  state,
  search = '',
  onSearchChange,
  view,
  switcher,
  ...selection
}: {
  state: InspectorState;
  search?: string;
  onSearchChange?: (text: string) => void;
  view?: ReplayView;
  /** Drawn under the search field of the list. */
  switcher?: ReactNode;
} & SelectionProps): ReactElement {
  const sockets = state.sockets ?? EMPTY_SOCKETS;
  // An evicted connection keeps its detail open, which then says so; a move of
  // the cursor to before the connection closes it.
  const [selectedId, setSelectedId] = useSelection(
    selection,
    (id) => !view || sockets.some((entry) => entry.id === id),
  );

  if (selectedId !== null) {
    return (
      <SocketDetail
        entry={sockets.find((entry) => entry.id === selectedId)}
        view={view}
      />
    );
  }
  return (
    <SocketList
      sockets={sockets}
      search={search}
      onSearchChange={onSearchChange}
      view={view}
      onSelect={setSelectedId}
      switcher={switcher}
    />
  );
}
