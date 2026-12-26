import { memo, useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { AppInspector } from '../../core';
import type { InspectorState } from '../../core';
import type { ConsoleLevel, ConsoleLogEntry } from '../../core/types';
import type { ResolvedTheme } from '../theme';
import { CodeCard } from './CodeCard';
import { CopyButton } from './CopyButton';
import { DetailRows } from './DetailRows';
import { EmptyState } from './EmptyState';
import { LargeTitle } from './LargeTitle';
import { NewEntriesPill } from './NewEntriesPill';
import { SearchField } from './SearchField';
import {
  DetailScreen,
  RowSeparator,
  useListHead,
  useSectionStyles,
} from './sectionParts';
import { SegmentSwitch } from './SegmentSwitch';
import type { Tone } from './tone';
import { useSelection, type SelectionProps } from './useSelection';
import { useHeldList } from './useHeldList';
import { useScrollToNewest } from '../replay/useScrollToNewest';
import type { ReplayView } from '../replay/view';
import {
  EMPTY_LOGS,
  LEVEL_FILTERS,
  LEVEL_LABEL,
  countProblems,
  filterLogs,
  formatClock,
  formatDateTime,
  formatLogsForCopy,
  isTextSaved,
  type LogLevelFilter,
} from './logsView';

const LEVEL_TONE: Record<ConsoleLevel, Tone> = {
  log: 'secondary',
  debug: 'secondary',
  info: 'link',
  warn: 'warn',
  error: 'bad',
};

function levelColors(
  level: ConsoleLevel,
  theme: ResolvedTheme,
): { dot: string; text: string } {
  switch (level) {
    case 'error':
      return { dot: theme.badText, text: theme.badText };
    case 'warn':
      return { dot: theme.warnDot, text: theme.warnText };
    case 'info':
      return { dot: theme.link, text: theme.link };
    default:
      return { dot: theme.neutralDot, text: theme.secondary };
  }
}

const NOT_SAVED = 'Text not saved';

const keyOf = (entry: ConsoleLogEntry): string => entry.id;

const ignore = (): void => {};

function LogDetail({
  entry,
  saved,
}: {
  entry: ConsoleLogEntry | undefined;
  saved: boolean;
}): ReactElement {
  const { styles } = useSectionStyles();
  if (!entry) {
    return (
      <DetailScreen>
        <EmptyState message="Entry rolled out of the buffer." />
      </DetailScreen>
    );
  }
  const noText = saved && !isTextSaved(entry);
  return (
    <DetailScreen
      footer={
        noText ? undefined : (
          <CopyButton
            variant="primary"
            label="Copy message"
            testID="inspector-logs-copy"
            getText={() => entry.message}
          />
        )
      }
    >
      <LargeTitle detail title={`console.${entry.level}`} />
      <View style={styles.rows}>
        <DetailRows
          rows={[
            {
              label: 'Level',
              value: LEVEL_LABEL[entry.level],
              tone: LEVEL_TONE[entry.level],
            },
            { label: 'Time', value: formatDateTime(entry.timestamp) },
            { label: 'Screen', value: entry.screen },
          ]}
        />
      </View>
      {noText ? (
        <EmptyState message={NOT_SAVED} />
      ) : (
        <View style={styles.code}>
          <CodeCard text={entry.message} />
        </View>
      )}
    </DetailScreen>
  );
}

const LogRow = memo(function LogRow({
  entry,
  saved,
  onSelect,
}: {
  entry: ConsoleLogEntry;
  saved: boolean;
  onSelect: (id: string) => void;
}): ReactElement {
  const { styles, theme } = useSectionStyles();
  const colors = levelColors(entry.level, theme);
  const noText = saved && !isTextSaved(entry);
  return (
    <TouchableOpacity
      accessibilityRole="button"
      testID={`inspector-logs-row-${entry.id}`}
      onPress={() => onSelect(entry.id)}
      style={styles.row}
    >
      <View style={[styles.dot, { backgroundColor: colors.dot }]} />
      <View style={styles.main}>
        <Text style={[styles.title, noText && styles.muted]} numberOfLines={2}>
          {noText ? NOT_SAVED : entry.message}
        </Text>
        <View style={styles.metaLine}>
          <Text
            style={[styles.meta, styles.strongMeta, { color: colors.text }]}
          >
            {LEVEL_LABEL[entry.level]}
          </Text>
          {entry.screen ? (
            <Text style={styles.meta} numberOfLines={1}>
              {entry.screen}
            </Text>
          ) : null}
        </View>
      </View>
      <Text style={styles.trailing}>{formatClock(entry.timestamp)}</Text>
    </TouchableOpacity>
  );
});

const count = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? '' : 's'}`;

function emptyReplay(view: ReplayView): string {
  if (view.total.logs > 0) {
    return 'No console output before this moment.';
  }
  if (view.previous) {
    return view.present.logs
      ? 'No console output in this saved session.'
      : 'Console output was not saved with this session.';
  }
  return view.present.logs
    ? 'No console output before the pause.'
    : 'Console capture is off.';
}

/**
 * Console output: newest first, level segments, search, tap for the full line.
 * Owns its scrolling (list and detail alike).
 */
export function LogsTab({
  state,
  search = '',
  onSearchChange = ignore,
  view,
  ...selection
}: {
  state: InspectorState;
  search?: string;
  onSearchChange?: (text: string) => void;
  view?: ReplayView;
} & SelectionProps): ReactElement {
  const { styles } = useSectionStyles();
  const placeHead = useListHead();
  const [level, setLevel] = useState<LogLevelFilter>('all');
  const logs = state.logs ?? EMPTY_LOGS;
  // A live line may be evicted while its detail is open: the detail says so
  // instead of closing. In replay the cursor moved before the line.
  const [selectedId, setSelectedId] = useSelection(
    selection,
    (id) => !view || logs.some((entry) => entry.id === id),
  );
  const rows = useMemo(
    () => filterLogs(logs, level, search),
    [logs, level, search],
  );
  // Frozen rows survive a pause, but not a move of the cursor.
  const moment = view && logs.length < view.total.logs ? logs.length : 'end';
  const saved = view?.previous === true;
  const held = useHeldList(
    rows,
    keyOf,
    [saved, moment, level, search.trim()].join('\u0000'),
  );
  useScrollToNewest(view, rows[0]?.id, held.listRef);

  // Cleared, or replaced by a detail: the list comes back at the top.
  const { release } = held;
  const listGone = logs.length === 0 || selectedId !== null;
  useEffect(() => {
    if (listGone) {
      release();
    }
  }, [listGone, release]);

  if (selectedId !== null) {
    return (
      <LogDetail
        entry={logs.find((entry) => entry.id === selectedId)}
        saved={saved}
      />
    );
  }

  const problems = countProblems(logs);
  const head = placeHead(
    <View style={styles.head}>
      <View style={styles.titleRow}>
        <View style={styles.fill}>
          <LargeTitle
            title="Logs"
            subtitle={
              logs.length === 0
                ? undefined
                : problems === 0
                  ? count(logs.length, 'line')
                  : `${count(logs.length, 'line')} · ${count(problems, 'problem')}`
            }
          />
        </View>
        {rows.length > 0 ? (
          <CopyButton
            label="Copy all"
            testID="inspector-logs-copy-all"
            getText={() => formatLogsForCopy(rows)}
          />
        ) : null}
      </View>
      <SearchField
        testID="inspector-logs-search"
        placeholder="Search logs…"
        value={search}
        onChangeText={onSearchChange}
      />
      {logs.length === 0 ? null : (
        <SegmentSwitch
          testID="inspector-logs-filter"
          segments={LEVEL_FILTERS}
          value={level}
          onChange={setLevel}
        />
      )}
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
          testID="inspector-logs-list"
          data={held.data}
          keyExtractor={keyOf}
          renderItem={({ item }) => (
            <LogRow entry={item} saved={saved} onSelect={setSelectedId} />
          )}
          ItemSeparatorComponent={RowSeparator}
          initialNumToRender={20}
          windowSize={7}
          maxToRenderPerBatch={20}
          onScroll={held.onScroll}
          scrollEventThrottle={32}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={head.inside}
          ListEmptyComponent={
            <EmptyState
              message={
                logs.length > 0
                  ? 'No log lines match this filter.'
                  : view
                    ? emptyReplay(view)
                    : AppInspector.getConfig().modules.logs === false
                      ? 'Console capture is off. Enable modules.logs to record console output.'
                      : 'No console output yet. Calls to console.log/warn/error appear here.'
              }
            />
          }
        />
        <NewEntriesPill
          count={held.pending}
          onPress={held.jumpToTop}
          testID="inspector-logs-new"
        />
      </View>
    </View>
  );
}
