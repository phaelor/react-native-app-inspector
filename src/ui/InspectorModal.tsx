import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  AccessibilityInfo,
  Keyboard,
  Modal,
  SafeAreaView,
  View,
} from 'react-native';
import { AppInspector } from '../core';
import { markQuiet } from '../core/quiet';
import { sessionSource } from '../core/stateAt';
import { shareLogs, shareSession } from '../export/share';
import type { NetworkLogEntry } from '../core/types';
import { PROBLEM_QUIET_MS } from '../modules/problems';
import { announce } from './announce';
import { useReplay } from './replay/useReplay';
import type { ReplayView } from './replay/view';
import { usePreviousSession } from './usePreviousSession';
import { useModalInsets } from './useModalInsets';
import { markInspectorUiRender } from './uiRenderMark';
import { Hub } from './panel/Hub';
import {
  NavigationContext,
  type InspectorNavigation,
  type SectionKey,
} from './panel/navigation';
import type { NetworkSegment } from './panel/NetworkSection';
import { ReplayCard } from './panel/ReplayCard';
import type { SavedSession } from './panel/replayWording';
import {
  SectionLayer,
  isListRoute,
  type ClearTarget,
  type Route,
} from './panel/SectionLayer';
import { SECTION_TITLES } from './panel/sections';
import { usePanelStyles } from './panel/styles';
import { themed } from './panel/themed';

const useStyles = themed((t) => ({
  list: { backgroundColor: t.listBg },
  grouped: { backgroundColor: t.groupedBg },
  screens: { flex: 1 },
}));

/** A screen the modal can open on. */
type InitialTab = SectionKey | 'overview';

export interface InspectorModalProps {
  /** Whether the modal is shown. */
  visible?: boolean;
  /** Called when the user dismisses the modal (Done button or system back). */
  onClose?: () => void;
  /**
   * Screen to show first: `overview` (the default) or a section, which opens
   * with the overview beneath it.
   */
  initialTab?: InitialTab;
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

const readState = () => AppInspector.getStore().getState();

/** A callback that never changes identity and always runs the latest body. */
function useStable<A extends unknown[]>(
  body: (...args: A) => void,
): (...args: A) => void {
  const ref = useRef(body);
  ref.current = body;
  return useCallback((...args: A) => ref.current(...args), []);
}

const DETAIL_NAMES: Partial<Record<SectionKey, string>> = {
  timeline: 'Event',
  network: 'Request',
  logs: 'Log',
};

const routeName = (route: Route | undefined): string =>
  !route
    ? 'Inspector'
    : ((route.detailId !== null ? DETAIL_NAMES[route.section] : undefined) ??
      SECTION_TITLES[route.section]);

let routeKey = 0;
const makeRoute = (
  section: SectionKey,
  detailId: string | null = null,
  segment?: NetworkSegment,
): Route => ({ key: ++routeKey, section, detailId, segment });

/**
 * Full-screen inspector covering the app: an overview leading to the timeline,
 * network, logs, performance, screens, startup, storage and settings screens.
 * Toggle with `visible`; the host decides when to show it.
 */
export function InspectorModal({
  visible = false,
  onClose,
  initialTab = 'overview',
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
  // The shell does not re-render on new data, so the mark is renewed here.
  useEffect(
    () =>
      visible
        ? AppInspector.getStore().subscribe(() => markQuiet(PROBLEM_QUIET_MS))
        : undefined,
    [visible],
  );
  const { styles: panel } = usePanelStyles();
  const { styles } = useStyles();
  const safeArea = useModalInsets(visible);
  // Only reached on iOS without the native module; guarded because React
  // Native has announced SafeAreaView's removal.
  const Root = safeArea.useLegacySafeArea ? (SafeAreaView ?? View) : View;
  const reduceMotion = useReduceMotion();

  const [stack, setStack] = useState<readonly Route[]>(() =>
    initialTab === 'overview' ? [] : [makeRoute(initialTab)],
  );
  const [searches, setSearches] = useState<Partial<Record<SectionKey, string>>>(
    {},
  );
  const [segment, setSegment] = useState<NetworkSegment>('requests');
  const [storeIndex, setStoreIndex] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const top = stack[stack.length - 1];
  const onList = top ? isListRoute(top.section, top.detailId) : false;

  // A search or a detail belongs to the session it was made in.
  const previous = usePreviousSession();
  const replay = useReplay(
    readState(),
    previous.session,
    () => {
      setStack([makeRoute('timeline')]);
      setSearches({});
    },
    readState,
  );
  const { mode } = replay;
  const replayState = replay.replay ? replay.state : null;
  const saved = useMemo<SavedSession | null>(() => {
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

  const open = useStable((section: SectionKey) => {
    setSearches((all) => ({ ...all, [section]: '' }));
    setStack([makeRoute(section)]);
  });

  // Leaving a key's detail may follow an edit or a delete.
  const remove = (key: number): void => {
    const route = stack.find((r) => r.key === key);
    if (!route) {
      return;
    }
    if (route.section === 'storage' && route.detailId !== null) {
      setReloadKey((n) => n + 1);
    }
    setStack((routes) => routes.filter((r) => r.key !== key));
  };

  // Also Android back: detail, then section, then the overview, then close.
  const back = useStable(() => {
    if (top) {
      remove(top.key);
    } else {
      onClose?.();
    }
  });

  const select = useStable((key: number, id: string | null) => {
    if (id === null) {
      remove(key);
      return;
    }
    const from = stack.find((r) => r.key === key);
    if (!from) {
      return;
    }
    // The covered screen stays mounted, so its search would keep the keyboard.
    Keyboard.dismiss();
    setStack((routes) => {
      const last = routes[routes.length - 1];
      return last?.section === from.section && last.detailId === id
        ? routes
        : [...routes, makeRoute(from.section, id, segment)];
    });
  });
  const selectors = useRef(new Map<number, (id: string | null) => void>());
  const selectorFor = (key: number): ((id: string | null) => void) => {
    let selector = selectors.current.get(key);
    if (!selector) {
      selector = (id) => select(key, id);
      selectors.current.set(key, selector);
    }
    return selector;
  };

  const openRequest = useStable((id: string) => {
    const state = replayState ?? readState();
    const has = (entry: NetworkLogEntry): boolean => entry.id === id;
    if (state.network.some(has) || pending.some(has)) {
      Keyboard.dismiss();
      setStack((routes) => [...routes, makeRoute('network', id, 'requests')]);
    }
  });
  const navigation = useMemo<InspectorNavigation>(
    () => ({ openRequest }),
    [openRequest],
  );

  const setSearch = useStable((section: SectionKey, text: string) => {
    setSearches((all) => ({ ...all, [section]: text }));
  });

  // Requests and sockets share the search field.
  const selectSegment = useStable((key: NetworkSegment) => {
    setSegment(key);
    setSearch('network', '');
  });

  // Live only, so the wipe is visible; the whole session is Settings' job.
  const clearSection = useStable((target: ClearTarget) => {
    if (target === 'timeline') {
      AppInspector.clearTimeline();
    } else if (target === 'network') {
      AppInspector.clearNetwork();
    } else if (target === 'sockets') {
      AppInspector.clearSockets();
    } else if (target === 'logs') {
      AppInspector.clearLogs();
    } else {
      AppInspector.clearInteractions();
    }
  });

  // Resume on clear so the wipe is visible immediately, not after Resume.
  const handleClear = useStable(() => {
    AppInspector.clear();
    replay.goLive();
  });

  const togglePause = useStable(() => {
    if (mode === 'live') {
      replay.pause();
    } else {
      replay.goLive();
    }
  });

  const openPrevious = useStable(() => replay.openPrevious());
  const close = useStable(() => onClose?.());
  const toggleBadge = useStable(() => onToggleBadge?.());

  const share = useStable(() => {
    if (mode === 'previous' && previous.session) {
      void shareSession(previous.session);
    } else {
      void shareLogs();
    }
  });

  const showBanner =
    mode === 'live' &&
    !replay.openedPrevious &&
    previous.status === 'ready' &&
    crashed;
  const showPrevious =
    !showBanner &&
    mode !== 'previous' &&
    previous.status === 'ready' &&
    saved !== null;

  const hasBadgeToggle = onToggleBadge !== undefined;
  const settings = useMemo(
    () => ({
      previousStatus: previous.status,
      saved,
      onOpenPrevious: openPrevious,
      onClear: handleClear,
      onShare: share,
      badgeVisible,
      onToggleBadge: hasBadgeToggle ? toggleBadge : undefined,
    }),
    [
      previous.status,
      saved,
      openPrevious,
      handleClear,
      share,
      badgeVisible,
      hasBadgeToggle,
      toggleBadge,
    ],
  );

  return (
    <Modal
      visible={visible}
      animationType={reduceMotion ? 'fade' : 'slide'}
      onRequestClose={back}
    >
      <Root
        testID="inspector-panel-root"
        style={[
          panel.fullscreen,
          onList ? styles.list : styles.grouped,
          safeArea.padding,
        ]}
        onLayout={safeArea.onLayout}
      >
        <NavigationContext.Provider value={navigation}>
          <View style={styles.screens}>
            {top ? null : (
              <Hub
                mode={mode}
                replay={replay.replay}
                replayState={replayState}
                saved={saved}
                showBanner={showBanner}
                showPrevious={showPrevious}
                onOpen={open}
                onOpenPrevious={openPrevious}
                onTogglePause={togglePause}
                onShare={share}
                onClose={close}
              />
            )}
            {stack.map((route, i) => (
              <SectionLayer
                key={route.key}
                route={route}
                top={route === top}
                visible={visible}
                backLabel={routeName(stack[i - 1])}
                onBack={back}
                mode={mode}
                onTogglePause={togglePause}
                replayState={replayState}
                view={view}
                pending={pending}
                t={t}
                sample={sample}
                saved={saved}
                search={searches[route.section] ?? ''}
                onSearchChange={setSearch}
                segment={segment}
                onSegmentChange={selectSegment}
                onSelect={selectorFor(route.key)}
                onClear={clearSection}
                storeIndex={storeIndex}
                onStoreIndexChange={setStoreIndex}
                reloadKey={reloadKey}
                settings={settings}
              />
            ))}
          </View>
        </NavigationContext.Provider>
        {replay.replay ? (
          <ReplayCard
            key={mode}
            replay={replay.replay}
            onCommit={replay.setT}
            onList={onList}
          />
        ) : null}
      </Root>
    </Modal>
  );
}
