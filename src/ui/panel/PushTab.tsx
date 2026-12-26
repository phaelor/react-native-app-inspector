import { memo, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import type { InspectorState } from '../../core';
import type { PushEvent, PushLogEntry } from '../../core/types';
import type { ResolvedTheme } from '../theme';
import { markInspectorUiRender } from '../uiRenderMark';
import { CodeCard } from './CodeCard';
import { CopyButton } from './CopyButton';
import { DetailRows } from './DetailRows';
import { EmptyState } from './EmptyState';
import { LargeTitle } from './LargeTitle';
import { NewEntriesPill } from './NewEntriesPill';
import {
  DetailScreen,
  RowSeparator,
  useListHead,
  useSectionStyles,
} from './sectionParts';
import { SectionHeader } from './SectionHeader';
import { ScreenActiveContext } from './headerContext';
import { useSelection, type SelectionProps } from './useSelection';
import { useHeldList } from './useHeldList';
import { useScrollToNewest } from '../replay/useScrollToNewest';
import type { ReplayView } from '../replay/view';
import { formatClock, formatDateTime } from './logsView';
import {
  APP_STATE_LABEL,
  EMPTY_PUSHES,
  EVENT_LABEL,
  formatAge,
  formatDataKeys,
  isTextNotSaved,
  rowTitle,
} from './pushView';

/** How often the relative times are brought up to date. */
const AGE_REFRESH_MS = 10_000;

function eventColor(event: PushEvent, theme: ResolvedTheme): string {
  switch (event) {
    case 'received':
      return theme.link;
    case 'opened':
      return theme.goodText;
    default:
      return theme.neutralDot;
  }
}

const keyOf = (entry: PushLogEntry): string => entry.id;

function Block({ title, text }: { title: string; text: string }): ReactElement {
  return (
    <>
      <SectionHeader>{title}</SectionHeader>
      <CodeCard text={text} />
    </>
  );
}

function PushContent({ entry }: { entry: PushLogEntry }): ReactElement {
  if (isTextNotSaved(entry)) {
    return <EmptyState message="Title, body and data: not saved." />;
  }
  const { title, body, data } = entry;
  return (
    <>
      {title !== undefined ? <Block title="Title" text={title} /> : null}
      {body !== undefined ? <Block title="Body" text={body} /> : null}
      {data !== undefined ? (
        <Block
          title="Data"
          text={typeof data === 'string' ? data : JSON.stringify(data, null, 2)}
        />
      ) : null}
    </>
  );
}

function PushDetail({
  entry,
}: {
  entry: PushLogEntry | undefined;
}): ReactElement {
  const { styles } = useSectionStyles();
  if (!entry) {
    return (
      <DetailScreen>
        <EmptyState message="Entry rolled out of the buffer." />
      </DetailScreen>
    );
  }
  return (
    <DetailScreen
      footer={
        <CopyButton
          variant="primary"
          label="Copy notification"
          testID="inspector-push-copy"
          getText={() => JSON.stringify(entry, null, 2)}
        />
      }
    >
      <LargeTitle detail title="Notification" />
      <View style={styles.rows}>
        <DetailRows
          rows={[
            { label: 'Event', value: EVENT_LABEL[entry.event] },
            { label: 'Time', value: formatDateTime(entry.timestamp) },
            {
              label: 'App state',
              value: entry.appState ? APP_STATE_LABEL[entry.appState] : '-',
            },
            { label: 'Source', value: entry.source },
            {
              label: 'Sent',
              value:
                entry.sentAt !== undefined
                  ? formatDateTime(entry.sentAt)
                  : undefined,
            },
            { label: 'Message ID', value: entry.messageId },
            { label: 'Screen', value: entry.screen },
            { label: 'Truncated', value: entry.truncated ? 'yes' : undefined },
            // Saved sessions keep the names of the data, not the data.
            isTextNotSaved(entry) &&
              entry.dataKeyCount > 0 && {
                label: 'Data keys',
                value: formatDataKeys(entry),
              },
          ]}
        />
      </View>
      <PushContent entry={entry} />
    </DetailScreen>
  );
}

const PushRow = memo(function PushRow({
  entry,
  age,
  onSelect,
}: {
  entry: PushLogEntry;
  age: string;
  onSelect: (id: string) => void;
}): ReactElement {
  const { styles, theme } = useSectionStyles();
  return (
    <TouchableOpacity
      accessibilityRole="button"
      testID={`inspector-push-row-${entry.id}`}
      onPress={() => onSelect(entry.id)}
      style={styles.row}
    >
      <View
        style={[
          styles.dot,
          { backgroundColor: eventColor(entry.event, theme) },
        ]}
      />
      {/* Event and state under the title: beside it they squeeze it out at large font. */}
      <View style={styles.main}>
        <Text style={styles.title} numberOfLines={2}>
          {rowTitle(entry)}
        </Text>
        <View style={styles.metaLine}>
          <Text style={styles.meta}>{EVENT_LABEL[entry.event]}</Text>
          <Text style={styles.meta}>
            {entry.appState ? APP_STATE_LABEL[entry.appState] : '-'}
          </Text>
        </View>
      </View>
      <Text style={styles.trailing}>{age}</Text>
    </TouchableOpacity>
  );
});

function emptyText(view: ReplayView | undefined): string {
  if (!view) {
    return 'No notifications reported. Call AppInspector.trackPush from your notification handler. See "Push log" in the README.';
  }
  if (view.total.pushes > 0) {
    return 'No notifications before this moment.';
  }
  if (!view.previous) {
    return 'No notifications before the pause.';
  }
  return view.present.pushes
    ? 'No notifications in this saved session.'
    : 'Notifications were not saved with this session.';
}

/**
 * Notifications reported through `trackPush`: newest first, tap for title,
 * body and data. Owns its scrolling (list and detail alike).
 */
export function PushTab({
  state,
  view,
  ...selection
}: {
  state: InspectorState;
  view?: ReplayView;
} & SelectionProps): ReactElement {
  // The age refresh re-renders without the modal, and is not the app's commit.
  markInspectorUiRender();
  const { styles } = useSectionStyles();
  const placeHead = useListHead();
  const pushes = state.pushes ?? EMPTY_PUSHES;
  // As in the Logs tab: eviction keeps a live detail open, a move of the
  // cursor to before the notification closes it.
  const [selectedId, setSelectedId] = useSelection(
    selection,
    (id) => !view || pushes.some((entry) => entry.id === id),
  );
  const rows = useMemo(() => [...pushes].reverse(), [pushes]);
  const moment =
    view && pushes.length < view.total.pushes ? pushes.length : 'end';
  const held = useHeldList(rows, keyOf, `${view?.previous === true}/${moment}`);
  useScrollToNewest(view, rows[0]?.id, held.listRef);

  const { release } = held;
  const listGone = pushes.length === 0 || selectedId !== null;
  useEffect(() => {
    if (listGone) {
      release();
    }
  }, [listGone, release]);

  const [, setTick] = useState(0);
  const active = useContext(ScreenActiveContext);
  const ticking = active && !listGone && !view;
  useEffect(() => {
    if (!ticking) {
      return undefined;
    }
    const timer = setInterval(() => setTick((n) => n + 1), AGE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [ticking]);

  if (selectedId !== null) {
    return (
      <PushDetail entry={pushes.find((entry) => entry.id === selectedId)} />
    );
  }

  const now = Date.now();
  const head = placeHead(
    <View style={styles.head}>
      <LargeTitle
        title="Push"
        subtitle={
          pushes.length === 0
            ? undefined
            : `${pushes.length} notification${pushes.length === 1 ? '' : 's'}`
        }
      />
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
          testID="inspector-push-list"
          data={held.data}
          keyExtractor={keyOf}
          renderItem={({ item }) => (
            <PushRow
              entry={item}
              // "5m ago" says nothing next to a moment in the past.
              age={
                view
                  ? formatClock(item.timestamp)
                  : formatAge(now - item.timestamp)
              }
              onSelect={setSelectedId}
            />
          )}
          ItemSeparatorComponent={RowSeparator}
          initialNumToRender={20}
          windowSize={7}
          maxToRenderPerBatch={20}
          onScroll={held.onScroll}
          scrollEventThrottle={32}
          ListHeaderComponent={head.inside}
          ListEmptyComponent={<EmptyState message={emptyText(view)} />}
        />
        <NewEntriesPill
          count={held.pending}
          onPress={held.jumpToTop}
          testID="inspector-push-new"
        />
      </View>
    </View>
  );
}
