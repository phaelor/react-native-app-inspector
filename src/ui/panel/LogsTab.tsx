import { memo, useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import {
  FlatList,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { AppInspector } from '../../core';
import type { InspectorState } from '../../core';
import type { ConsoleLevel, ConsoleLogEntry } from '../../core/types';
import type { Theme } from '../theme';
import { Row } from './Row';
import { CopyButton } from './CopyButton';
import { NewEntriesPill } from './NewEntriesPill';
import { usePanelStyles } from './styles';
import { useSelection, type SelectionProps } from './useSelection';
import { useHeldList } from './useHeldList';
import { useScrollToNewest } from '../replay/useScrollToNewest';
import type { ReplayView } from '../replay/view';
import {
  EMPTY_LOGS,
  LEVEL_FILTERS,
  LEVEL_LABEL,
  filterLogs,
  formatClock,
  formatDateTime,
  formatLogsForCopy,
  isTextSaved,
  type LogLevelFilter,
} from './logsView';

function levelColor(level: ConsoleLevel, theme: Theme): string {
  switch (level) {
    case 'error':
      return theme.bad;
    case 'warn':
      return theme.warn;
    case 'info':
      return theme.accent;
    default:
      return theme.muted;
  }
}

const NOT_SAVED = 'Text not saved';

const keyOf = (entry: ConsoleLogEntry): string => entry.id;

function LogDetail({
  entry,
  saved,
  onBack,
}: {
  entry: ConsoleLogEntry | undefined;
  saved: boolean;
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
        <Text style={styles.backText}>‹ Back to logs</Text>
      </TouchableOpacity>
      {entry ? (
        <>
          <Row label="level" value={LEVEL_LABEL[entry.level]} />
          <Row label="at" value={formatDateTime(entry.timestamp)} />
          {entry.screen ? <Row label="screen" value={entry.screen} /> : null}
          {saved && !isTextSaved(entry) ? (
            <Text style={styles.empty}>{NOT_SAVED}</Text>
          ) : (
            <>
              <View style={styles.codeBlock}>
                <Text style={styles.codeText} selectable>
                  {entry.message}
                </Text>
              </View>
              <CopyButton
                label="Copy message"
                testID="inspector-logs-copy"
                getText={() => entry.message}
              />
            </>
          )}
        </>
      ) : (
        <Text style={styles.empty}>Entry rolled out of the buffer.</Text>
      )}
    </View>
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
  const { styles, theme } = usePanelStyles();
  const color = levelColor(entry.level, theme);
  const noText = saved && !isTextSaved(entry);
  return (
    <TouchableOpacity
      accessibilityRole="button"
      testID={`inspector-logs-row-${entry.id}`}
      onPress={() => onSelect(entry.id)}
      style={styles.logRow}
    >
      <Text style={styles.logTime}>{formatClock(entry.timestamp)}</Text>
      <View style={[styles.levelChip, { backgroundColor: theme.surface }]}>
        <Text style={[styles.levelChipText, { color }]}>
          {LEVEL_LABEL[entry.level]}
        </Text>
      </View>
      <Text
        style={[styles.logMessage, noText && { color: theme.muted }]}
        numberOfLines={2}
      >
        {noText ? NOT_SAVED : entry.message}
      </Text>
    </TouchableOpacity>
  );
});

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
 * Console output: newest first, level chips, search, tap for the full line.
 * Owns its scrolling (list and detail alike).
 */
export function LogsTab({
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
      <ScrollView
        style={[styles.body, styles.bodyFill]}
        contentContainerStyle={styles.bodyInner}
      >
        <LogDetail
          entry={logs.find((entry) => entry.id === selectedId)}
          saved={saved}
          onBack={() => setSelectedId(null)}
        />
      </ScrollView>
    );
  }

  return (
    <View style={[styles.body, styles.bodyFill]}>
      {logs.length === 0 ? null : (
        <>
          <View style={styles.logsToolbar}>
            {LEVEL_FILTERS.map((option) => (
              <TouchableOpacity
                key={option.key}
                accessibilityRole="button"
                accessibilityState={{ selected: level === option.key }}
                testID={`inspector-logs-filter-${option.key}`}
                onPress={() => setLevel(option.key)}
                style={[styles.chip, level === option.key && styles.chipActive]}
              >
                <Text
                  style={[
                    styles.chipText,
                    level === option.key && styles.chipTextActive,
                  ]}
                >
                  {option.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          {rows.length > 0 ? (
            <CopyButton
              label="Copy all"
              testID="inspector-logs-copy-all"
              getText={() => formatLogsForCopy(rows)}
            />
          ) : null}
        </>
      )}
      <View style={styles.bodyFill}>
        <FlatList
          ref={held.listRef}
          style={styles.bodyFill}
          contentContainerStyle={styles.bodyInner}
          testID="inspector-logs-list"
          data={held.data}
          keyExtractor={keyOf}
          renderItem={({ item }) => (
            <LogRow entry={item} saved={saved} onSelect={setSelectedId} />
          )}
          initialNumToRender={20}
          windowSize={7}
          maxToRenderPerBatch={20}
          onScroll={held.onScroll}
          scrollEventThrottle={32}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <Text style={styles.empty}>
              {logs.length > 0
                ? 'No log lines match this filter.'
                : view
                  ? emptyReplay(view)
                  : AppInspector.getConfig().modules.logs === false
                    ? 'Console capture is off. Enable modules.logs to record console output.'
                    : 'No console output yet. Calls to console.log/warn/error appear here.'}
            </Text>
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
