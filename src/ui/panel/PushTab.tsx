import { memo, useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import {
  FlatList,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import type { InspectorState } from '../../core';
import type { PushEvent, PushLogEntry } from '../../core/types';
import type { Theme } from '../theme';
import { markInspectorUiRender } from '../uiRenderMark';
import { Row } from './Row';
import { CopyButton } from './CopyButton';
import { NewEntriesPill } from './NewEntriesPill';
import { usePanelStyles } from './styles';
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

function eventColor(event: PushEvent, theme: Theme): string {
  switch (event) {
    case 'received':
      return theme.accent;
    case 'opened':
      return theme.good;
    default:
      return theme.muted;
  }
}

const keyOf = (entry: PushLogEntry): string => entry.id;

function Section({
  title,
  text,
}: {
  title: string;
  text: string;
}): ReactElement {
  const { styles } = usePanelStyles();
  return (
    <>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.codeBlock}>
        <Text style={styles.codeText} selectable>
          {text}
        </Text>
      </View>
    </>
  );
}

function PushContent({ entry }: { entry: PushLogEntry }): ReactElement {
  const { styles } = usePanelStyles();
  if (isTextNotSaved(entry)) {
    return (
      <>
        {entry.dataKeyCount > 0 ? (
          <Row label="data keys" value={formatDataKeys(entry)} />
        ) : null}
        <Text style={styles.empty}>Title, body and data: not saved.</Text>
      </>
    );
  }
  const { title, body, data } = entry;
  return (
    <>
      {title !== undefined ? <Section title="title" text={title} /> : null}
      {body !== undefined ? <Section title="body" text={body} /> : null}
      {data !== undefined ? (
        <Section
          title="data"
          text={typeof data === 'string' ? data : JSON.stringify(data, null, 2)}
        />
      ) : null}
    </>
  );
}

function PushDetail({
  entry,
  onBack,
}: {
  entry: PushLogEntry | undefined;
  onBack: () => void;
}): ReactElement {
  const { styles } = usePanelStyles();
  return (
    <View>
      <TouchableOpacity
        accessibilityRole="button"
        onPress={onBack}
        style={styles.back}
      >
        <Text style={styles.backText}>‹ Back to notifications</Text>
      </TouchableOpacity>
      {entry ? (
        <>
          <Row label="event" value={EVENT_LABEL[entry.event]} />
          <Row label="at" value={formatDateTime(entry.timestamp)} />
          <Row
            label="app state"
            value={entry.appState ? APP_STATE_LABEL[entry.appState] : '-'}
          />
          {entry.source ? <Row label="source" value={entry.source} /> : null}
          {entry.sentAt !== undefined ? (
            <Row label="sent" value={formatDateTime(entry.sentAt)} />
          ) : null}
          {entry.messageId ? (
            <Row label="message id" value={entry.messageId} />
          ) : null}
          {entry.screen ? <Row label="screen" value={entry.screen} /> : null}
          {entry.truncated ? <Row label="truncated" value="yes" /> : null}
          <PushContent entry={entry} />
          <CopyButton
            label="Copy notification"
            testID="inspector-push-copy"
            getText={() => JSON.stringify(entry, null, 2)}
          />
        </>
      ) : (
        <Text style={styles.empty}>Entry rolled out of the buffer.</Text>
      )}
    </View>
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
  const { styles, theme } = usePanelStyles();
  return (
    <TouchableOpacity
      accessibilityRole="button"
      testID={`inspector-push-row-${entry.id}`}
      onPress={() => onSelect(entry.id)}
      style={styles.logRow}
    >
      <Text style={styles.logTime}>{age}</Text>
      {/* Chips under the title: beside it they squeeze it out at large font. */}
      <View style={styles.pushMain}>
        <Text style={styles.pushTitle} numberOfLines={2}>
          {rowTitle(entry)}
        </Text>
        <View style={styles.pushChips}>
          <View style={[styles.levelChip, { backgroundColor: theme.surface }]}>
            <Text
              style={[
                styles.levelChipText,
                { color: eventColor(entry.event, theme) },
              ]}
            >
              {EVENT_LABEL[entry.event]}
            </Text>
          </View>
          <View style={[styles.levelChip, { backgroundColor: theme.surface }]}>
            <Text style={[styles.levelChipText, { color: theme.muted }]}>
              {entry.appState ? APP_STATE_LABEL[entry.appState] : '-'}
            </Text>
          </View>
        </View>
      </View>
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
  const { styles } = usePanelStyles();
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
  const ticking = !listGone && !view;
  useEffect(() => {
    if (!ticking) {
      return undefined;
    }
    const timer = setInterval(() => setTick((n) => n + 1), AGE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [ticking]);

  if (selectedId !== null) {
    return (
      <ScrollView
        style={[styles.body, styles.bodyFill]}
        contentContainerStyle={styles.bodyInner}
      >
        <PushDetail
          entry={pushes.find((entry) => entry.id === selectedId)}
          onBack={() => setSelectedId(null)}
        />
      </ScrollView>
    );
  }

  const now = Date.now();
  return (
    <View style={[styles.body, styles.bodyFill]}>
      <FlatList
        ref={held.listRef}
        style={styles.bodyFill}
        contentContainerStyle={styles.bodyInner}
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
        initialNumToRender={20}
        windowSize={7}
        maxToRenderPerBatch={20}
        onScroll={held.onScroll}
        scrollEventThrottle={32}
        ListEmptyComponent={<Text style={styles.empty}>{emptyText(view)}</Text>}
      />
      <NewEntriesPill
        count={held.pending}
        onPress={held.jumpToTop}
        testID="inspector-push-new"
      />
    </View>
  );
}
