import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import type { LayoutChangeEvent } from 'react-native';
import { AppInspector } from '../../core';
import type { InspectorState } from '../../core';
import type { SocketFrame, SocketLogEntry } from '../../core/types';
import type { Theme } from '../theme';
import type { ReplayView } from '../replay/view';
import { useScrollToNewest } from '../replay/useScrollToNewest';
import { Row } from './Row';
import { CopyButton } from './CopyButton';
import { NewEntriesPill } from './NewEntriesPill';
import { splitUrl } from './NetworkTab';
import { formatClock, formatDateTime } from './logsView';
import {
  DIRECTION_LABEL,
  EMPTY_SOCKETS,
  STATE_LABEL,
  filterSocketIds,
  frameSummary,
} from './socketFormat';
import { usePanelStyles } from './styles';
import { useSelection, type SelectionProps } from './useSelection';
import { useHeldList } from './useHeldList';

function stateColor(state: SocketLogEntry['state'], theme: Theme): string {
  if (state === 'error') {
    return theme.bad;
  }
  return state === 'open' ? theme.good : theme.muted;
}

const idOf = (id: string): string => id;
const frameKey = (frame: SocketFrame): string => String(frame.seq);

const SocketRow = memo(function SocketRow({
  entry,
  onSelect,
}: {
  entry: SocketLogEntry;
  onSelect: (id: string) => void;
}): ReactElement {
  const { styles, theme } = usePanelStyles();
  const color = stateColor(entry.state, theme);
  const { host, path } = splitUrl(entry.url);
  return (
    <TouchableOpacity
      accessibilityRole="button"
      testID={`inspector-sockets-row-${entry.id}`}
      onPress={() => onSelect(entry.id)}
      style={styles.netRow}
    >
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.socketState, { color }]}>
        {STATE_LABEL[entry.state]}
      </Text>
      <View style={styles.netUrlCol}>
        <Text style={styles.netUrl} numberOfLines={1} ellipsizeMode="middle">
          {path}
        </Text>
        {host ? (
          <Text style={styles.netHost} numberOfLines={1}>
            {host}
          </Text>
        ) : null}
        <Text style={styles.netHost}>
          {entry.sentCount} sent / {entry.receivedCount} received
        </Text>
      </View>
    </TouchableOpacity>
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
  view,
  onSelect,
}: {
  sockets: readonly SocketLogEntry[];
  search: string;
  view?: ReplayView;
  onSelect: (id: string) => void;
}): ReactElement {
  const { styles } = usePanelStyles();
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

  return (
    <View style={[styles.body, styles.bodyFill]}>
      <FlatList
        ref={held.listRef}
        style={styles.bodyFill}
        contentContainerStyle={styles.bodyInner}
        testID="inspector-sockets-list"
        data={held.data}
        extraData={byId}
        keyExtractor={idOf}
        renderItem={({ item }) => {
          const entry = byId.get(item);
          return entry ? <SocketRow entry={entry} onSelect={onSelect} /> : null;
        }}
        initialNumToRender={20}
        onScroll={held.onScroll}
        scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text style={styles.empty}>{emptyText(sockets, view)}</Text>
        }
      />
      <NewEntriesPill
        count={held.pending}
        onPress={held.jumpToTop}
        testID="inspector-sockets-new"
      />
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
  const { styles } = usePanelStyles();
  const { preview } = frame;
  return (
    <View>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={preview ? { expanded } : undefined}
        testID={`inspector-sockets-frame-${frame.seq}`}
        disabled={!preview}
        onPress={() => onToggle(frame.seq)}
        style={styles.logRow}
      >
        <Text style={styles.logTime}>{formatClock(frame.timestamp)}</Text>
        <Text style={styles.frameDirection}>
          {DIRECTION_LABEL[frame.direction]}
        </Text>
        <Text style={styles.logMessage} numberOfLines={1}>
          {frameSummary(frame)}
        </Text>
      </TouchableOpacity>
      {expanded && preview ? (
        <>
          <View style={styles.codeBlock}>
            <Text style={styles.codeText} selectable>
              {preview}
            </Text>
          </View>
          <Text style={styles.netHost}>{frame.bytes} bytes</Text>
          <CopyButton
            label="Copy frame"
            testID="inspector-sockets-copy-frame"
            getText={() => preview}
          />
        </>
      ) : null}
      {missingBelow > 0 ? (
        <Text style={styles.frameGap}>
          {missingBelow} {missingBelow === 1 ? 'frame' : 'frames'} not kept
        </Text>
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
  const { styles } = usePanelStyles();
  return (
    <View testID="inspector-sockets-summary" onLayout={onLayout}>
      <Row label="state" value={STATE_LABEL[entry.state]} />
      <Row label="url" value={entry.url} />
      {entry.openedAt === undefined ? (
        <Row label="first seen" value={formatDateTime(entry.firstSeenAt)} />
      ) : (
        <Row label="opened" value={formatDateTime(entry.openedAt)} />
      )}
      {entry.closedAt !== undefined ? (
        <Row label="closed" value={formatDateTime(entry.closedAt)} />
      ) : null}
      {entry.closeCode !== undefined ? (
        <Row label="close code" value={String(entry.closeCode)} />
      ) : null}
      {entry.closeReason ? (
        <Row label="reason" value={entry.closeReason} />
      ) : null}
      <Row
        label="sent"
        value={`${entry.sentCount} frames, ${entry.sentBytes} bytes`}
      />
      <Row
        label="received"
        value={`${entry.receivedCount} frames, ${entry.receivedBytes} bytes`}
      />
      <CopyButton
        label="Copy URL"
        testID="inspector-sockets-copy-url"
        getText={() => entry.url}
      />
      <Text style={styles.sectionTitle}>Frames</Text>
      {saved ? null : (
        <Text style={styles.netHost}>
          Newest first. The first 20 and latest 180 frames of a connection are
          kept.
          {entry.dropped > 0 ? ` Not kept: ${entry.dropped}.` : ''}
        </Text>
      )}
    </View>
  );
}

function SocketDetail({
  entry,
  view,
  onBack,
}: {
  entry: SocketLogEntry | undefined;
  view?: ReplayView;
  onBack: () => void;
}): ReactElement {
  const { styles } = usePanelStyles();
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

  return (
    <View style={[styles.body, styles.bodyFill]}>
      <TouchableOpacity
        accessibilityRole="button"
        testID="inspector-sockets-back"
        onPress={onBack}
        style={styles.back}
      >
        <Text style={styles.backText}>‹ Back to sockets</Text>
      </TouchableOpacity>
      {entry ? (
        <View style={styles.bodyFill}>
          <FlatList
            ref={held.listRef}
            style={styles.bodyFill}
            contentContainerStyle={styles.bodyInner}
            testID="inspector-sockets-frames"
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
            ListEmptyComponent={
              <Text style={styles.empty}>
                {view?.previous
                  ? 'Frames are not saved with a session.'
                  : view
                    ? 'No frames kept before this moment.'
                    : 'No frames kept.'}
              </Text>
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
      ) : (
        <Text style={styles.empty}>Entry rolled out of the buffer.</Text>
      )}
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
  view,
  ...selection
}: {
  state: InspectorState;
  search?: string;
  view?: ReplayView;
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
        onBack={() => setSelectedId(null)}
      />
    );
  }
  return (
    <SocketList
      sockets={sockets}
      search={search}
      view={view}
      onSelect={setSelectedId}
    />
  );
}
