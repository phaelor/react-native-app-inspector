import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  AccessibilityInfo,
  Modal,
  SafeAreaView,
  ScrollView,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { AppInspector } from '../core';
import { markQuiet } from '../core/quiet';
import { sessionSource } from '../core/stateAt';
import { shareLogs, shareSession } from '../export/share';
import type { NetworkLogEntry } from '../core/types';
import { PROBLEM_QUIET_MS } from '../modules/problems';
import type { PreviousSessionStatus } from '../modules/persistence';
import { formatTime } from './replay/format';
import { announce } from './announce';
import { useReplay, type ReplayMode } from './replay/useReplay';
import type { ReplayView } from './replay/view';
import { usePreviousSession } from './usePreviousSession';
import { useInspectorState } from './useInspectorState';
import { useModalInsets } from './useModalInsets';
import { markInspectorUiRender } from './uiRenderMark';
import { TimelineTab } from './panel/TimelineTab';
import { isFailedRequest } from './panel/NetworkTab';
import { NetworkSection, type NetworkSegment } from './panel/NetworkSection';
import { LogsTab } from './panel/LogsTab';
import { EMPTY_LOGS, countProblems } from './panel/logsView';
import { PushTab } from './panel/PushTab';
import { InteractionsTab } from './panel/InteractionsTab';
import { PerformanceTab } from './panel/PerformanceTab';
import { ScreensTab } from './panel/ScreensTab';
import { StorageTab } from './panel/StorageTab';
import { StartupTab } from './panel/StartupTab';
import { StatusStrip } from './panel/StatusStrip';
import { ReplayCard } from './panel/ReplayCard';
import { ReplayNote } from './panel/ReplayNote';
import { TabOverflowHint, useTabOverflow } from './panel/TabOverflowHint';
import { usePanelStyles } from './panel/styles';

type Tab =
  | 'timeline'
  | 'network'
  | 'logs'
  | 'interactions'
  | 'performance'
  | 'screens'
  | 'push'
  | 'storage'
  | 'startup'
  | 'settings';

const TABS: Array<{ key: Tab; label: string; searchPlaceholder?: string }> = [
  { key: 'timeline', label: 'Timeline', searchPlaceholder: 'Search events…' },
  { key: 'network', label: 'Network', searchPlaceholder: 'Search requests…' },
  { key: 'logs', label: 'Logs', searchPlaceholder: 'Search logs' },
  { key: 'interactions', label: 'Taps', searchPlaceholder: 'Search taps…' },
  { key: 'performance', label: 'Perf' },
  { key: 'screens', label: 'Screens' },
  { key: 'push', label: 'Push' },
  { key: 'storage', label: 'Storage', searchPlaceholder: 'Search keys…' },
  { key: 'startup', label: 'Startup' },
  { key: 'settings', label: 'Settings' },
];

/** How a tab reads while the panel replays a moment (Paused or Previous). */
const TAB_REPLAY: Record<Tab, 'asOf' | 'session' | 'live'> = {
  timeline: 'asOf',
  network: 'asOf',
  logs: 'asOf',
  interactions: 'asOf',
  performance: 'asOf',
  screens: 'session',
  push: 'asOf',
  storage: 'live',
  startup: 'session',
  settings: 'live',
};

interface SavedSession {
  crashed: boolean;
  at: number;
  present: ReplayView['present'];
}

function replayNote(
  tab: Tab,
  onSockets: boolean,
  mode: ReplayMode,
  saved: SavedSession | null,
  recorded: boolean,
): string | null {
  if (mode === 'live' || tab === 'settings') {
    return null;
  }
  if (tab === 'timeline') {
    return mode === 'previous' && saved && !saved.crashed
      ? `This session ends at its last save, ${formatTime(saved.at)}. A native crash or a kill after that is not recorded.`
      : null;
  }
  if (onSockets) {
    if (mode === 'paused') {
      return recorded ? 'Counts are totals up to the pause.' : null;
    }
    return saved?.present.sockets
      ? 'Frames are not saved. Counts are totals for the whole session.'
      : null;
  }
  if (tab === 'network') {
    return mode === 'previous'
      ? 'Requests still pending when the session ended were not recorded.'
      : 'Requests still pending at pause are not shown.';
  }
  if (tab === 'logs') {
    return mode === 'previous' && saved?.present.logs
      ? 'Only warnings and errors are saved with their text.'
      : null;
  }
  if (tab === 'push') {
    return mode === 'previous' && saved?.present.pushes
      ? 'Notifications are saved without title, body and data.'
      : null;
  }
  if (TAB_REPLAY[tab] === 'live') {
    return 'Live data: read from the device now, not from the selected moment.';
  }
  if (TAB_REPLAY[tab] === 'session') {
    if (
      mode === 'previous' &&
      saved &&
      !saved.present[tab === 'startup' ? 'startup' : 'screens']
    ) {
      return null;
    }
    if (tab === 'startup') {
      return mode === 'previous' ? 'Startup of the previous session.' : null;
    }
    return 'Totals for the whole session, not the selected moment.';
  }
  return null;
}

/** Tabs that render their own virtualized list (must not nest in ScrollView). */
const LIST_TABS: ReadonlyArray<Tab> = [
  'timeline',
  'network',
  'logs',
  'interactions',
  'push',
  'storage',
];

export interface InspectorModalProps {
  /** Whether the modal is shown. */
  visible?: boolean;
  /** Called when the user dismisses the modal (Close button or system back). */
  onClose?: () => void;
  /** Tab to show first. Defaults to `timeline`. */
  initialTab?: Tab;
  /** Current badge visibility, for the toggle's label. */
  badgeVisible?: boolean;
  /** When set, shows a control that toggles the floating badge. */
  onToggleBadge?: () => void;
}

function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    // Optional-chain the module too: it's undefined in some jest environments.
    const query = AccessibilityInfo?.isReduceMotionEnabled?.();
    if (query && typeof query.then === 'function') {
      void query.then((v) => {
        if (alive) setReduce(v);
      });
    }
    const sub = AccessibilityInfo?.addEventListener?.(
      'reduceMotionChanged',
      setReduce,
    );
    return () => {
      alive = false;
      sub?.remove?.();
    };
  }, []);
  return reduce;
}

const NO_PENDING: readonly NetworkLogEntry[] = [];

interface PreviousRow {
  label: string;
  value: string;
  crashed?: boolean;
  onPress?: () => void;
}

function previousRowFor(
  status: PreviousSessionStatus,
  mode: ReplayMode,
  saved: { crashed: boolean; at: number } | null,
  open: () => void,
): PreviousRow {
  if (mode === 'previous') {
    return { label: 'Previous session', value: 'Viewing' };
  }
  if (status === 'ready' && saved) {
    return {
      label: 'Open previous session',
      value: `${saved.crashed ? 'Crashed' : 'Saved'} · ${formatTime(saved.at)}`,
      crashed: saved.crashed,
      onPress: open,
    };
  }
  const value: Record<PreviousSessionStatus, string> = {
    loading: 'Loading…',
    none: 'None',
    unreadable: 'Unreadable',
    off: 'Off · no storage',
    ready: 'None',
  };
  return { label: 'Previous session', value: value[status] };
}

function SettingsView({
  mode,
  onTogglePause,
  onClear,
  previousRow,
  onShare,
  badgeVisible,
  onToggleBadge,
}: {
  mode: ReplayMode;
  onTogglePause: () => void;
  onClear: () => void;
  previousRow: PreviousRow;
  onShare: () => void;
  badgeVisible: boolean;
  onToggleBadge?: () => void;
}): ReactElement {
  const { styles, theme } = usePanelStyles();
  const replaying = mode !== 'live';
  const previous = mode === 'previous';
  return (
    <View>
      <Text style={styles.sectionTitle}>Session</Text>
      <TouchableOpacity
        accessibilityRole="button"
        onPress={onTogglePause}
        style={styles.settingRow}
      >
        <Text style={styles.settingLabel}>
          {replaying ? 'Resume live updates' : 'Pause live updates'}
        </Text>
        <Text style={styles.settingValue}>
          {previous ? 'Previous session' : replaying ? 'Paused' : 'Live'}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        testID="inspector-previous-session-row"
        accessibilityRole="button"
        accessibilityLabel={`${previousRow.label}, ${previousRow.value}`}
        accessibilityState={{ disabled: !previousRow.onPress }}
        disabled={!previousRow.onPress}
        onPress={previousRow.onPress}
        style={styles.settingRow}
      >
        <Text style={styles.settingLabel}>{previousRow.label}</Text>
        <Text
          style={[
            styles.settingValue,
            previousRow.crashed && { color: theme.bad },
          ]}
        >
          {previousRow.value}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={
          previous ? 'Share previous session' : 'Share inspector session'
        }
        onPress={onShare}
        style={styles.settingRow}
      >
        <Text style={styles.settingLabel}>
          {previous ? 'Share previous session' : 'Share session'}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        testID="inspector-clear-session"
        accessibilityRole="button"
        accessibilityState={{ disabled: previous }}
        disabled={previous}
        onPress={onClear}
        style={styles.settingRow}
      >
        <Text
          style={[
            styles.settingLabel,
            { color: previous ? theme.muted : theme.bad },
          ]}
        >
          Clear session
        </Text>
        {previous ? (
          <Text style={styles.settingValue}>Live session only</Text>
        ) : null}
      </TouchableOpacity>
      {AppInspector.socketCaptureUnavailable() ? (
        <Text style={styles.empty}>
          WebSocket traffic is not recorded: this app's WebSocket cannot be
          observed.
        </Text>
      ) : null}

      {onToggleBadge ? (
        <>
          <Text style={styles.sectionTitle}>Display</Text>
          <View style={styles.settingRow}>
            <Text style={styles.settingLabel}>Floating badge</Text>
            <Switch
              accessibilityLabel="Toggle floating badge"
              value={badgeVisible}
              onValueChange={onToggleBadge}
              trackColor={{ true: theme.accent }}
            />
          </View>
        </>
      ) : null}
    </View>
  );
}

/**
 * Full-screen inspector covering the app: timeline, network, performance,
 * screens and startup views, plus a settings tab with pause / clear / share
 * and the badge switch. Toggle with `visible`; the host decides when to show
 * it.
 */
export function InspectorModal({
  visible = false,
  onClose,
  initialTab = 'timeline',
  badgeVisible = true,
  onToggleBadge,
}: InspectorModalProps): ReactElement {
  if (visible) {
    markInspectorUiRender();
  }
  // The panel's own renders and the frames lost closing it must not reach
  // onProblem; the hiding render still marks, so the close is covered too.
  const wasVisible = useRef(false);
  useEffect(() => {
    if (visible || wasVisible.current) {
      markQuiet(PROBLEM_QUIET_MS);
    }
    wasVisible.current = visible;
  });
  const { styles, theme } = usePanelStyles();
  const live = useInspectorState(visible);
  const safeArea = useModalInsets(visible);
  // Only reached on iOS without the native module; guarded because React
  // Native has announced SafeAreaView's removal.
  const Root = safeArea.useLegacySafeArea ? (SafeAreaView ?? View) : View;
  const reduceMotion = useReduceMotion();

  const [tab, setTab] = useState<Tab>(initialTab);
  const [search, setSearch] = useState('');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [segment, setSegment] = useState<NetworkSegment>('requests');
  const tabStrip = useTabOverflow(tab, visible);

  // A search or a detail belongs to the session it was made in.
  const previous = usePreviousSession();
  const replay = useReplay(live, previous.session, () => {
    setTab('timeline');
    setSearch('');
    setDetailId(null);
  });
  const { mode, state } = replay;
  const saved = useMemo(() => {
    if (!previous.session) {
      return null;
    }
    const { descriptor } = sessionSource(previous.session);
    return {
      crashed: descriptor.crash !== null,
      at: descriptor.crash?.at ?? descriptor.savedAt ?? descriptor.t1,
      present: descriptor.present,
    };
  }, [previous.session]);

  const source = replay.replay?.source;
  const view = useMemo<ReplayView | undefined>(
    () =>
      source && {
        previous: mode === 'previous',
        present: source.descriptor.present,
        total: {
          timeline: source.data.timeline.length,
          network: source.data.network.length,
          performance: source.data.performance.length,
          logs: source.data.logs.length,
          pushes: source.data.pushes.length,
          sockets: source.data.sockets.length,
        },
      },
    [source, mode],
  );
  const inFlightIds = replay.replay?.at.inFlightIds;
  const pending = useMemo<readonly NetworkLogEntry[]>(
    () =>
      source && inFlightIds && inFlightIds.size > 0
        ? source.data.network.filter((entry) => inFlightIds.has(entry.id))
        : NO_PENDING,
    [source, inFlightIds],
  );
  const t = replay.replay?.t;
  const sample = replay.replay?.at.sample ?? null;

  const crashed = saved?.crashed === true;
  const lastMode = useRef(mode);
  useEffect(() => {
    if (lastMode.current === mode) {
      return;
    }
    lastMode.current = mode;
    announce(
      mode === 'live'
        ? 'Live'
        : mode === 'paused'
          ? 'Paused'
          : crashed
            ? 'Previous session, at the crash'
            : 'Previous session',
    );
  }, [mode, crashed]);

  const selectTab = (key: Tab): void => {
    setTab(key);
    setSearch('');
    setDetailId(null);
  };

  // Requests and sockets share the selection and the search field.
  const selectSegment = (key: NetworkSegment): void => {
    setSegment(key);
    setSearch('');
    setDetailId(null);
  };

  // Android back steps out of a detail view before closing the whole modal.
  const handleRequestClose = (): void => {
    if (detailId !== null) {
      setDetailId(null);
    } else {
      onClose?.();
    }
  };

  // Resume on clear so the wipe is visible immediately, not after Resume.
  const handleClear = (): void => {
    AppInspector.clear();
    replay.goLive();
  };

  const togglePause = (): void => {
    if (mode === 'live') {
      replay.pause();
    } else {
      replay.goLive();
    }
  };

  const handleShare = (): void => {
    if (mode === 'previous' && previous.session) {
      void shareSession(previous.session);
    } else {
      void shareLogs();
    }
  };

  const searchable =
    LIST_TABS.includes(tab) && tab !== 'push' && detailId === null;
  const onSockets = tab === 'network' && segment === 'sockets';
  const note = replayNote(
    tab,
    onSockets,
    mode,
    saved,
    view?.present.sockets === true,
  );
  const showBanner =
    mode === 'live' &&
    tab === 'timeline' &&
    detailId === null &&
    !replay.openedPrevious &&
    previous.status === 'ready' &&
    crashed;
  const logs = state.logs ?? EMPTY_LOGS;
  const logProblems = useMemo(() => countProblems(logs), [logs]);
  const tabCounts: Partial<Record<Tab, number>> = {
    timeline: state.timeline.filter((e) => e.severity === 'error').length,
    network: state.network.filter(isFailedRequest).length,
    logs: logProblems,
  };

  return (
    <Modal
      visible={visible}
      animationType={reduceMotion ? 'fade' : 'slide'}
      onRequestClose={handleRequestClose}
    >
      <Root
        testID="inspector-panel-root"
        style={[styles.fullscreen, safeArea.padding]}
        onLayout={safeArea.onLayout}
      >
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.title} numberOfLines={1}>
              Inspector
            </Text>
            {mode !== 'live' ? (
              <View testID="inspector-mode-caption" style={styles.modeCaption}>
                <View style={styles.modeCaptionDot} />
                <Text
                  style={styles.modeCaptionText}
                  maxFontSizeMultiplier={1.3}
                >
                  {mode === 'paused' ? 'Paused' : 'Previous session'}
                </Text>
              </View>
            ) : null}
          </View>
          <TouchableOpacity
            testID="inspector-pause-toggle"
            accessibilityRole="button"
            accessibilityLabel={
              mode === 'live' ? 'Pause live updates' : 'Go live'
            }
            hitSlop={mode === 'live' ? undefined : { top: 6, bottom: 6 }}
            onPress={togglePause}
            style={mode === 'live' ? styles.headerBtn : styles.headerPrimaryBtn}
          >
            <Text
              style={
                mode === 'live'
                  ? styles.headerBtnText
                  : styles.headerPrimaryBtnText
              }
              maxFontSizeMultiplier={1.3}
            >
              {mode === 'live' ? 'Pause' : 'Go live'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={onClose}
            style={styles.headerBtn}
          >
            <Text style={styles.headerBtnText} maxFontSizeMultiplier={1.3}>
              Close
            </Text>
          </TouchableOpacity>
        </View>

        {replay.replay ? (
          <ReplayCard
            key={mode}
            replay={replay.replay}
            onCommit={replay.setT}
          />
        ) : (
          <View style={styles.statusCard}>
            <StatusStrip
              latest={state.performance[state.performance.length - 1]}
            />
          </View>
        )}

        <View style={styles.tabsRow}>
          <ScrollView
            ref={tabStrip.scrollRef}
            testID="inspector-tabs"
            horizontal
            showsHorizontalScrollIndicator={false}
            onLayout={tabStrip.onLayout}
            onContentSizeChange={tabStrip.onContentSizeChange}
            onScroll={tabStrip.onScroll}
            scrollEventThrottle={32}
          >
            {TABS.map(({ key, label }) => {
              const count = tabCounts[key] ?? 0;
              return (
                <TouchableOpacity
                  key={key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: tab === key }}
                  onPress={() => selectTab(key)}
                  onLayout={tabStrip.onItemLayout(key)}
                  style={[styles.tabPill, tab === key && styles.tabPillActive]}
                >
                  <Text
                    style={[
                      styles.tabPillText,
                      tab === key && styles.tabPillTextActive,
                    ]}
                  >
                    {label}
                  </Text>
                  {count > 0 ? (
                    <View style={styles.tabCount}>
                      <Text style={styles.tabCountText}>{count}</Text>
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          {tabStrip.edges.start ? <TabOverflowHint edge="start" /> : null}
          {tabStrip.edges.end ? <TabOverflowHint edge="end" /> : null}
        </View>

        {searchable ? (
          <View style={styles.body}>
            <TextInput
              style={styles.search}
              testID={`inspector-${onSockets ? 'sockets' : tab}-search`}
              placeholder={
                onSockets
                  ? 'Search sockets…'
                  : TABS.find((entry) => entry.key === tab)?.searchPlaceholder
              }
              placeholderTextColor={theme.muted}
              value={search}
              onChangeText={setSearch}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
        ) : null}

        {showBanner ? (
          <View style={styles.body}>
            <TouchableOpacity
              testID="inspector-crash-banner"
              accessibilityRole="button"
              accessibilityLabel={`Previous session crashed at ${formatTime(saved.at)}. Open it.`}
              onPress={replay.openPrevious}
              style={[styles.cause, styles.crashBanner]}
            >
              <View style={styles.causeIcon}>
                <Text style={styles.causeIconText}>!</Text>
              </View>
              <Text style={styles.crashBannerText} maxFontSizeMultiplier={1.3}>
                {`Previous session crashed at ${formatTime(saved.at)}.`}
              </Text>
              <Text style={styles.crashBannerAction}>Open</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {note && LIST_TABS.includes(tab) ? (
          <View style={styles.body}>
            <ReplayNote>{note}</ReplayNote>
          </View>
        ) : null}

        {/* List tabs own their scrolling (FlatList must not nest in a ScrollView). */}
        {tab === 'timeline' && (
          <TimelineTab
            state={state}
            search={search}
            view={view}
            selectedId={detailId}
            onSelect={setDetailId}
          />
        )}
        {tab === 'network' && (
          <NetworkSection
            state={state}
            search={search}
            view={view}
            pending={pending}
            // Only an unfinished row depends on the exact moment; the tab
            // stays still for the rest.
            t={pending.length > 0 ? t : undefined}
            segment={segment}
            onSegmentChange={selectSegment}
            selectedId={detailId}
            onSelect={setDetailId}
          />
        )}
        {tab === 'logs' && (
          <LogsTab
            state={state}
            search={search}
            view={view}
            selectedId={detailId}
            onSelect={setDetailId}
          />
        )}
        {tab === 'interactions' && (
          <InteractionsTab state={state} search={search} view={view} />
        )}
        {tab === 'push' && (
          <PushTab
            state={state}
            view={view}
            selectedId={detailId}
            onSelect={setDetailId}
          />
        )}
        {tab === 'storage' && (
          <StorageTab
            search={search}
            selectedId={detailId}
            onSelect={setDetailId}
          />
        )}
        {!LIST_TABS.includes(tab) ? (
          <ScrollView
            style={[styles.body, styles.bodyFill]}
            contentContainerStyle={styles.bodyInner}
            keyboardShouldPersistTaps="handled"
          >
            {note ? <ReplayNote>{note}</ReplayNote> : null}
            {tab === 'performance' && (
              <PerformanceTab
                state={state}
                view={view}
                sample={sample}
                t={sample ? undefined : t}
              />
            )}
            {tab === 'screens' && (
              <ScreensTab
                state={state}
                view={view}
                selectedId={detailId}
                onSelect={setDetailId}
              />
            )}
            {tab === 'startup' && <StartupTab state={state} view={view} />}
            {tab === 'settings' && (
              <SettingsView
                mode={mode}
                onTogglePause={togglePause}
                onClear={handleClear}
                previousRow={previousRowFor(
                  previous.status,
                  mode,
                  saved,
                  replay.openPrevious,
                )}
                onShare={handleShare}
                badgeVisible={badgeVisible}
                onToggleBadge={onToggleBadge}
              />
            )}
          </ScrollView>
        ) : null}
      </Root>
    </Modal>
  );
}
