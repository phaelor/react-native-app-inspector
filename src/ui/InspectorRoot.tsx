import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import type { ReactElement, ReactNode } from 'react';
import { AppInspector } from '../core';
import type { AppInspectorConfig, InspectorProblem } from '../core/types';
import {
  createNavigationTracker,
  type NavigationRefLike,
} from '../modules/navigation';
import { InspectorFpsBadge, type BadgeCorner } from './InspectorFpsBadge';
import { InspectorModal, type InspectorModalProps } from './InspectorModal';
import { InspectorProfiler } from './InspectorProfiler';
import { InspectorTapBoundary } from './InspectorTapBoundary';

export interface InspectorRootProps {
  children: ReactNode;
  /** Master switch. When `false` the children render untouched. Gate with `__DEV__`. */
  enabled?: boolean;
  /** React Navigation container ref; screen changes are then tracked automatically. */
  navigationRef?: NavigationRefLike;
  /** Whether the floating FPS badge starts visible. Defaults to `true`. */
  badge?: boolean;
  badgeCorner?: BadgeCorner;
  initialTab?: InspectorModalProps['initialTab'];
  /** Wrap the app in a root render profiler (id `App`). Defaults to `true`. */
  profileRoot?: boolean;
  /**
   * Auto-capture tap-to-response latency for every pressable child. Adds one
   * flex:1 View around the children. Defaults to `true`. Capture also honors
   * `modules.taps` — either switched off disables it.
   */
  autoCaptureTaps?: boolean;
  storage?: AppInspectorConfig['storage'];
  /** Stores to browse in the Storage tab (see `asyncStorageAdapter`). */
  storages?: AppInspectorConfig['storages'];
  clipboard?: AppInspectorConfig['clipboard'];
  modules?: AppInspectorConfig['modules'];
  network?: AppInspectorConfig['network'];
  maxEntries?: number;
  /**
   * Called for FPS drops, freezes, memory jumps and slow renders or taps. It
   * may be added, removed or replaced at any time; a new function identity on
   * re-render does not restart capture.
   */
  onProblem?: AppInspectorConfig['onProblem'];
}

/**
 * Single-wrapper integration: configuration, capture lifecycle, the FPS badge
 * and the panel (badge tap opens it), root render profiling, and — given a
 * `navigationRef` — automatic screen tracking.
 *
 * ```tsx
 * <InspectorRoot enabled={__DEV__} storage={AsyncStorage} navigationRef={navRef}>
 *   <App />
 * </InspectorRoot>
 * ```
 */
export function InspectorRoot({
  children,
  enabled = true,
  navigationRef,
  badge = true,
  badgeCorner,
  initialTab,
  profileRoot = true,
  autoCaptureTaps = true,
  storage,
  storages,
  clipboard,
  modules,
  network,
  maxEntries,
  onProblem,
}: InspectorRootProps): ReactElement {
  const [panelOpen, setPanelOpen] = useState(false);
  const [badgeVisible, setBadgeVisible] = useState(badge);

  // Read at start() time so inline object props don't restart capture.
  const configRef = useRef<AppInspectorConfig>({});
  configRef.current = {
    storage,
    storages,
    clipboard,
    modules,
    network,
    maxEntries,
  };

  // A stable function registered once; it always calls the latest prop.
  const onProblemRef = useRef(onProblem);
  onProblemRef.current = onProblem;
  const forwardProblem = useCallback((problem: InspectorProblem): void => {
    onProblemRef.current?.(problem);
  }, []);

  // Layout effect: runs before any child's passive effect, so requests fired
  // from children's mount effects are already captured.
  useLayoutEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const { storage, storages, clipboard, modules, network, maxEntries } =
      configRef.current;
    const config: AppInspectorConfig = { enabled: true };
    if (storage) config.storage = storage;
    if (storages) config.storages = storages;
    if (clipboard) config.clipboard = clipboard;
    if (modules) config.modules = modules;
    if (network) config.network = network;
    if (maxEntries !== undefined) config.maxEntries = maxEntries;
    if (onProblemRef.current) config.onProblem = forwardProblem;
    AppInspector.configure(config);
    AppInspector.start();
    return () => AppInspector.stop();
  }, [enabled, forwardProblem]);

  // The layout effect registers the handler only when it is set at start;
  // this follows the prop afterwards without restarting capture.
  const hasOnProblem = onProblem !== undefined;
  useEffect(() => {
    if (enabled) {
      AppInspector.setProblemHandler(hasOnProblem ? forwardProblem : null);
    }
  }, [enabled, hasOnProblem, forwardProblem]);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const sub = AppState.addEventListener('change', (state) => {
      AppInspector.notifyAppState(state);
    });
    // Launched into the background (silent push, background fetch). 'inactive'
    // is skipped: a normal iOS launch passes through it. No 'change' event
    // follows an app that is already 'active', so that is forwarded too.
    const current = AppState.currentState;
    if (current === 'background' || current === 'active') {
      AppInspector.notifyAppState(current);
    }
    return () => sub.remove();
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !navigationRef) {
      return undefined;
    }
    const tracker = createNavigationTracker(navigationRef);
    tracker.onReady();
    return navigationRef.addListener?.('state', (event) =>
      tracker.onStateChange(event.data?.state),
    );
  }, [enabled, navigationRef]);

  if (!enabled) {
    return <>{children}</>;
  }

  const content =
    autoCaptureTaps && modules?.taps !== false ? (
      <InspectorTapBoundary>{children}</InspectorTapBoundary>
    ) : (
      children
    );

  return (
    <>
      {profileRoot ? (
        <InspectorProfiler id="App">{content}</InspectorProfiler>
      ) : (
        content
      )}
      <InspectorFpsBadge
        visible={badgeVisible}
        initialCorner={badgeCorner}
        onPress={() => setPanelOpen((open) => !open)}
      />
      <InspectorModal
        visible={panelOpen}
        onClose={() => setPanelOpen(false)}
        initialTab={initialTab}
        badgeVisible={badgeVisible}
        onToggleBadge={() => setBadgeVisible((visible) => !visible)}
      />
    </>
  );
}
