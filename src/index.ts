// Public API. Import from 'react-native-app-inspector', not from subpaths.
//
// This file also wires the react-native-dependent pieces (native metrics,
// device info) into the controller, which keeps `core` runtime-free.

import { TurboModuleRegistry, type TurboModule } from 'react-native';
import { AppInspector } from './core';
import { NativeMetricsModule } from './native';
import { withoutConsoleCapture } from './modules/console';
import { getDeviceInfo } from './modules/deviceInfo';
import { installCommitHook } from './ui/commitHook';

interface SourceCodeModule extends TurboModule {
  getConstants(): { scriptURL?: string };
}

installCommitHook(
  globalThis as unknown as Record<string, unknown>,
  typeof __DEV__ !== 'undefined' && __DEV__,
  () => {
    if (AppInspector.isRunning()) {
      AppInspector.getInteractionTracker().notifyCommit();
    }
  },
);

AppInspector.setNativeMetricsProvider(NativeMetricsModule);
AppInspector.setDeviceInfoProvider(getDeviceInfo);
AppInspector.setSocketEnvironment({
  // Both read at start(): `WebSocket` is a lazy polyfill a disabled inspector
  // must not evaluate.
  getWebSocket: () => (globalThis as { WebSocket?: unknown }).WebSocket,
  getDevContext: () => ({
    scriptUrl:
      TurboModuleRegistry.get<SourceCodeModule>('SourceCode')?.getConstants()
        .scriptURL,
    devToolsPort: (globalThis as { __REACT_DEVTOOLS_PORT__?: unknown })
      .__REACT_DEVTOOLS_PORT__,
  }),
});
AppInspector.setClipboardProvider({
  // Lazy so RN's deprecation warning fires only if the fallback is used;
  // hosts silence it by passing `clipboard` to configure().
  setString: (text) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const rn = require('react-native') as {
      Clipboard?: { setString(value: string): void };
    };
    // Reading `rn.Clipboard` is what warns; a copy made from the panel must
    // not add a line to the logs being copied.
    withoutConsoleCapture(() => {
      if (!rn.Clipboard) {
        throw new Error('Clipboard unavailable');
      }
      rn.Clipboard.setString(text);
    });
  },
});

export { AppInspector } from './core';

// Components + state hook
export {
  InspectorRoot,
  InspectorModal,
  InspectorFpsBadge,
  InspectorTapBoundary,
  InspectorProfiler,
  InspectorScreen,
  useInspectorState,
  ThemeProvider,
} from './ui';
export type {
  InspectorRootProps,
  InspectorModalProps,
  InspectorFpsBadgeProps,
  BadgeCorner,
  InspectorTapBoundaryProps,
  InspectorProfilerProps,
  InspectorScreenProps,
  Theme,
} from './ui';

// React Navigation integration
export {
  createNavigationTracker,
  getActiveRouteName,
} from './modules/navigation';
export type {
  NavigationTracker,
  NavigationStateLike,
  NavigationRefLike,
} from './modules/navigation';

export { asyncStorageAdapter, mmkvAdapter } from './modules/storage';
export type { AsyncStorageLike, MmkvLike } from './modules/storage';

// Export / sharing
export { exportLogs } from './export';
export { shareLogs } from './export/share';
export type { ExportFormat } from './export';

// Types
export type { InspectorState } from './core';
export type {
  AppInspectorConfig,
  ModuleFlags,
  NetworkCaptureOptions,
  PersistenceAdapter,
  ClipboardAdapter,
  StorageInspectorAdapter,
  InspectorProblem,
  InspectorSnapshot,
  NetworkLogEntry,
  NetworkGraphqlInfo,
  SocketLogEntry,
  SocketFrame,
  ActionLogEntry,
  ConsoleLevel,
  ConsoleLogEntry,
  PushAppState,
  PushEvent,
  PushInput,
  PushLogEntry,
  DeviceInfoSnapshot,
  NativeNetworkEvent,
  PerformanceSample,
  RenderStat,
  StartupMark,
  StartupTimings,
  ScreenProfile,
  ScreenProblem,
  TimelineEvent,
  TimelineEventType,
  TimelineSeverity,
  TimelineCorrelation,
} from './core/types';
export type { NetworkEventInput } from './modules/timeline';
export type { PersistedSession } from './modules/persistence';
