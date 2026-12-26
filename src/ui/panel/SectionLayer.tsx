import { memo, useCallback, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { InspectorState } from '../../core';
import type { NetworkLogEntry, PerformanceSample } from '../../core/types';
import type { ReplayMode } from '../replay/useReplay';
import type { ReplayView } from '../replay/view';
import { markInspectorUiRender } from '../uiRenderMark';
import { useStoreState } from '../useStoreState';
import {
  HeaderActionContext,
  HeaderClaimContext,
  HeaderNoteContext,
  ScreenActiveContext,
} from './headerContext';
import { InteractionsTab } from './InteractionsTab';
import { LargeTitle } from './LargeTitle';
import { LivePill } from './LivePill';
import { LogsTab } from './LogsTab';
import { NavBar, type NavAction } from './NavBar';
import type { SectionKey } from './navigation';
import { NetworkSection, type NetworkSegment } from './NetworkSection';
import { PerformanceTab } from './PerformanceTab';
import { PushTab } from './PushTab';
import { ReplayNote } from './ReplayNote';
import { replayNote, type SavedSession } from './replayWording';
import { ScreensTab } from './ScreensTab';
import { SearchField } from './SearchField';
import { SECTION_TITLES } from './sections';
import { Settings, type SettingsProps } from './Settings';
import { StartupTab } from './StartupTab';
import { StorageTab } from './StorageTab';
import { themed } from './themed';
import { TimelineTab } from './TimelineTab';
import { usePanelStyles } from './styles';

const useStyles = themed((t) => ({
  layer: {
    position: 'absolute' as const,
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  covered: { opacity: 0 },
  list: { backgroundColor: t.listBg },
  grouped: { backgroundColor: t.groupedBg },
  head: { paddingHorizontal: 16 },
}));

/** Sections that render their own virtualized list (no outer ScrollView). */
const LIST_SECTIONS: readonly SectionKey[] = [
  'timeline',
  'network',
  'logs',
  'interactions',
  'push',
  'storage',
];

const PLACEHOLDERS: Partial<Record<SectionKey, string>> = {
  timeline: 'Search events…',
  network: 'Search requests…',
  logs: 'Search logs…',
  interactions: 'Search taps…',
  storage: 'Search keys…',
};

export const isListRoute = (
  section: SectionKey,
  detailId: string | null,
): boolean => detailId === null && LIST_SECTIONS.includes(section);

export interface Route {
  key: number;
  section: SectionKey;
  /** The network segment a detail was opened from. */
  segment?: NetworkSegment;
  detailId: string | null;
}

export interface SectionLayerProps {
  route: Route;
  top: boolean;
  visible: boolean;
  backLabel: string;
  onBack: () => void;
  mode: ReplayMode;
  onTogglePause: () => void;
  /** The replayed state; `null` while live. */
  replayState: InspectorState | null;
  view?: ReplayView;
  pending: readonly NetworkLogEntry[];
  t?: number;
  sample: PerformanceSample | null;
  saved: SavedSession | null;
  search: string;
  onSearchChange: (section: SectionKey, text: string) => void;
  segment: NetworkSegment;
  onSegmentChange: (segment: NetworkSegment) => void;
  onSelect: (id: string | null) => void;
  onClear: (target: ClearTarget) => void;
  storeIndex: number;
  onStoreIndexChange: (index: number) => void;
  reloadKey: number;
  settings: Omit<SettingsProps, 'mode' | 'onTogglePause'>;
}

/** What a header "Clear" can empty; the sockets share the Network screen. */
export type ClearTarget =
  'timeline' | 'network' | 'sockets' | 'logs' | 'interactions';

const CLEAR_LABELS: Record<ClearTarget, string> = {
  timeline: 'Clear timeline',
  network: 'Clear network',
  sockets: 'Clear sockets',
  logs: 'Clear logs',
  interactions: 'Clear taps',
};

const clearTarget = (
  section: SectionKey,
  onSockets: boolean,
): ClearTarget | null =>
  onSockets
    ? 'sockets'
    : section === 'timeline' ||
        section === 'network' ||
        section === 'logs' ||
        section === 'interactions'
      ? section
      : null;

function SectionContexts({
  claim,
  note,
  action,
  top,
  children,
}: {
  claim: () => () => void;
  note: string | null;
  action: (action: NavAction | null) => void;
  top: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    <HeaderClaimContext.Provider value={claim}>
      <HeaderNoteContext.Provider value={note}>
        <HeaderActionContext.Provider value={action}>
          <ScreenActiveContext.Provider value={top}>
            {children}
          </ScreenActiveContext.Provider>
        </HeaderActionContext.Provider>
      </HeaderNoteContext.Provider>
    </HeaderClaimContext.Provider>
  );
}

/**
 * One screen of the stack. Covered screens stay laid out, so lists keep their
 * scroll, but hidden, unsubscribed and frozen.
 */
function SectionLayerBase({
  route,
  top,
  visible,
  backLabel,
  onBack,
  mode,
  onTogglePause,
  replayState,
  view,
  pending,
  t,
  sample,
  saved,
  search,
  onSearchChange,
  segment,
  onSegmentChange,
  onSelect,
  onClear,
  storeIndex,
  onStoreIndexChange,
  reloadKey,
  settings,
}: SectionLayerProps): ReactElement {
  if (visible) {
    markInspectorUiRender();
  }
  const { styles } = useStyles();
  const { styles: panel } = usePanelStyles();
  const live = useStoreState(visible && top && mode === 'live');
  const state = replayState ?? live;

  // A section drawing its own `LargeTitle` owns the title and the search.
  const [claims, setClaims] = useState(0);
  const claim = useCallback(() => {
    setClaims((n) => n + 1);
    return () => setClaims((n) => n - 1);
  }, []);

  const [ownAction, setOwnAction] = useState<NavAction | null>(null);

  const { section, detailId } = route;
  const shownSegment = route.segment ?? segment;
  const onSockets = section === 'network' && shownSegment === 'sockets';
  const list = isListRoute(section, detailId);
  const fallback = claims === 0 && detailId === null;
  // The request note is about what the list leaves out.
  const note =
    section === 'network' && !onSockets && detailId !== null
      ? null
      : replayNote(
          section,
          onSockets,
          mode,
          saved,
          view?.present.sockets === true,
        );
  const placeholder = onSockets ? 'Search sockets…' : PLACEHOLDERS[section];
  const changeSearch = useCallback(
    (text: string) => onSearchChange(section, text),
    [onSearchChange, section],
  );
  const target =
    detailId === null && mode === 'live'
      ? clearTarget(section, onSockets)
      : null;
  const action: NavAction | undefined = target
    ? {
        label: 'Clear',
        testID: 'inspector-section-clear',
        accessibilityLabel: CLEAR_LABELS[target],
        onPress: () => onClear(target),
      }
    : (ownAction ?? undefined);
  const selection = { selectedId: detailId, onSelect };

  return (
    <View
      testID={top ? `inspector-screen-${section}` : undefined}
      style={[
        styles.layer,
        list ? styles.list : styles.grouped,
        !top && styles.covered,
      ]}
      pointerEvents={top ? 'auto' : 'none'}
      accessibilityElementsHidden={!top}
      importantForAccessibility={top ? 'auto' : 'no-hide-descendants'}
    >
      <NavBar
        back={{
          label: backLabel,
          onPress: onBack,
          testID:
            onSockets && detailId !== null
              ? 'inspector-sockets-back'
              : undefined,
        }}
        center={<LivePill mode={mode} onPress={onTogglePause} onList={list} />}
        wideCenter={mode === 'previous'}
        action={action}
      />
      {fallback ? (
        <View style={styles.head}>
          <LargeTitle title={SECTION_TITLES[section]} />
          {placeholder ? (
            <SearchField
              testID={`inspector-${onSockets ? 'sockets' : section}-search`}
              placeholder={placeholder}
              value={search}
              onChangeText={changeSearch}
              grouped={!list}
            />
          ) : null}
        </View>
      ) : null}
      {note && claims === 0 ? (
        <View style={styles.head}>
          <ReplayNote>{note}</ReplayNote>
        </View>
      ) : null}
      <SectionContexts
        claim={claim}
        note={note}
        action={setOwnAction}
        top={top}
      >
        {section === 'timeline' ? (
          <TimelineTab
            state={state}
            search={search}
            onSearchChange={changeSearch}
            view={view}
            {...selection}
          />
        ) : section === 'network' ? (
          <NetworkSection
            state={state}
            search={search}
            onSearchChange={changeSearch}
            view={view}
            pending={pending}
            // Only an unfinished row depends on the exact moment; the tab
            // stays still for the rest.
            t={pending.length > 0 ? t : undefined}
            segment={shownSegment}
            onSegmentChange={onSegmentChange}
            {...selection}
          />
        ) : section === 'logs' ? (
          <LogsTab
            state={state}
            search={search}
            onSearchChange={changeSearch}
            view={view}
            {...selection}
          />
        ) : section === 'interactions' ? (
          <InteractionsTab
            state={state}
            search={search}
            onSearchChange={changeSearch}
            view={view}
          />
        ) : section === 'push' ? (
          <PushTab state={state} view={view} {...selection} />
        ) : section === 'storage' ? (
          <StorageTab
            search={search}
            onSearchChange={changeSearch}
            storeIndex={storeIndex}
            onStoreIndexChange={onStoreIndexChange}
            reloadKey={reloadKey}
            {...selection}
          />
        ) : (
          <ScrollView
            style={[panel.body, panel.bodyFill]}
            contentContainerStyle={panel.bodyInner}
            keyboardShouldPersistTaps="handled"
          >
            {section === 'performance' ? (
              <PerformanceTab
                state={state}
                view={view}
                sample={sample}
                t={sample ? undefined : t}
              />
            ) : section === 'screens' ? (
              <ScreensTab state={state} view={view} {...selection} />
            ) : section === 'startup' ? (
              <StartupTab state={state} view={view} />
            ) : (
              <Settings
                {...settings}
                mode={mode}
                onTogglePause={onTogglePause}
              />
            )}
          </ScrollView>
        )}
      </SectionContexts>
    </View>
  );
}

export const SectionLayer = memo(
  SectionLayerBase,
  (prev, next) =>
    // A covered screen waits until it is on top again.
    (!prev.top && !next.top) ||
    (Object.keys(next) as Array<keyof SectionLayerProps>).every((key) =>
      Object.is(prev[key], next[key]),
    ),
);
