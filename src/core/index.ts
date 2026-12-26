import type {
  AppInspectorConfig,
  ClipboardAdapter,
  DeviceInfoSnapshot,
  InspectorSnapshot,
  NativeMetrics,
  NativeNetworkEvent,
  NetworkCaptureOptions,
  NetworkLogEntry,
  PerformanceSample,
  PersistenceAdapter,
  PushInput,
  PushLogEntry,
  TimelineCorrelation,
  TimelineEvent,
} from './types';
import { InspectorStore, type InspectorState } from './store';
import { PerformanceMonitor } from '../modules/performance';
import { RenderTracker } from '../modules/render';
import { StartupTracker } from '../modules/startup';
import { Timeline, type NetworkEventInput } from '../modules/timeline';
import { NetworkLogger } from '../modules/network';
import {
  annotate,
  endpointOf,
  operationLabel,
  scanOperation,
} from '../modules/network/graphql';
import {
  DEFAULT_MAX_BODY_BYTES,
  redactHeaders,
  redactRecord,
  redactUrl,
  redactUrlLike,
  sanitizeBody,
} from '../modules/network/redact';
import { ActionLogger } from '../modules/actions';
import { ErrorTracker } from '../modules/errors';
import { ConsoleLogger } from '../modules/console';
import { PushLogger } from '../modules/push';
import {
  SocketLogger,
  type SocketEnvironment,
  type SocketLifecycle,
} from '../modules/websocket';
import {
  SessionPersistence,
  toPersistedSession,
  type ParsedSession,
  type PersistedSession,
  type PersistReason,
  type PreviousSessionStatus,
  type SessionInput,
} from '../modules/persistence';
import {
  asyncStorageAdapter,
  isAsyncStorageLike,
  type StorageInspectorAdapter,
} from '../modules/storage';
import { ScreenMonitor } from '../modules/screens';
import { ProblemReporter, describeProblemCauses } from '../modules/problems';
import { InteractionTracker } from '../modules/interactions';
import { uid } from './uid';

export * from './types';
export { NETWORK_ENTRY_ID_KEY } from './eventData';
export type { InspectorState } from './store';

/** FPS at/below which a drop is recorded on the timeline. */
const FPS_DROP_THRESHOLD = 45;
/** FPS at/above which a thread is considered healthy (baseline). */
const FPS_HEALTHY = 50;
/** Memory jump (MB) that lands on the timeline. */
const MEMORY_JUMP_MB = 50;

const PUSH_LABELS: Record<PushLogEntry['event'], string> = {
  received: 'Push received',
  opened: 'Push opened',
  dismissed: 'Push dismissed',
};

/** Header names and values are case-insensitive; a 101 answers only an upgrade. */
function isUpgrade({
  status,
  requestHeaders,
  upgrade,
}: NativeNetworkEvent): boolean {
  return (
    upgrade === true ||
    status === 101 ||
    Object.entries(requestHeaders ?? {}).some(
      ([name, value]) =>
        name.toLowerCase() === 'upgrade' &&
        String(value).toLowerCase() === 'websocket',
    )
  );
}

/** Detect an FPS drop on either the JS or UI thread between two samples. */
function detectFpsDrop(
  prev: PerformanceSample,
  next: PerformanceSample,
): { from: number; to: number } | null {
  const dropped = (prevFps: number, nextFps: number): boolean =>
    prevFps >= FPS_HEALTHY && nextFps > 0 && nextFps <= FPS_DROP_THRESHOLD;

  if (dropped(prev.jsFps, next.jsFps)) {
    return { from: prev.jsFps, to: next.jsFps };
  }
  if (dropped(prev.uiFps, next.uiFps)) {
    return { from: prev.uiFps, to: next.uiFps };
  }
  return null;
}

/**
 * Bridge to the native module (UI-thread FPS, resident memory, process start).
 * Implemented by `src/native` and registered from the package entry point so
 * that `core` stays free of any `react-native` import.
 */
export interface NativeMetricsProvider {
  isAvailable(): boolean;
  start(intervalMs: number): void;
  stop(): void;
  getLatest(): NativeMetrics;
  getProcessStartTime(): Promise<number | undefined>;
  /** Next presented frame's timestamp (ms, OS monotonic clock), or `null`. */
  watchNextFrame(): Promise<number | null>;
  /** Whether the native layer can capture network traffic. */
  supportsNetworkCapture?(): boolean;
  /** Begin native capture; `onEntry` fires once per completed request. */
  startNetworkCapture?(
    onEntry: (event: NativeNetworkEvent) => void,
    options?: NetworkCaptureOptions,
  ): void;
  stopNetworkCapture?(): void;
}

/** Config with all module flags resolved; adapters are held separately. */
type ResolvedConfig = Required<
  Omit<
    AppInspectorConfig,
    'storage' | 'clipboard' | 'storages' | 'network' | 'onProblem'
  >
> & { network: Required<NetworkCaptureOptions> };

const DEFAULT_CONFIG: ResolvedConfig = {
  enabled: true,
  maxEntries: 500,
  modules: {
    network: true,
    actions: true,
    deviceInfo: true,
    performance: true,
    errors: true,
    slowScreens: true,
    taps: true,
    logs: true,
  },
  network: {
    captureBodies: true,
    maxBodyBytes: DEFAULT_MAX_BODY_BYTES,
    captureHeaders: true,
  },
};

/**
 * Central controller for the in-app debug panel.
 *
 * Owns the shared {@link InspectorStore}, orchestrates the capture modules
 * based on config, and exposes a snapshot for export. The UI subscribes via
 * {@link AppInspectorController.subscribe}.
 */
class AppInspectorController {
  private config: ResolvedConfig = DEFAULT_CONFIG;
  private persistence: SessionPersistence | null = null;
  private persistenceAdapter: PersistenceAdapter | null = null;
  private readonly previousListeners = new Set<() => void>();
  private previousPublic: {
    parsed: ParsedSession;
    value: PersistedSession;
  } | null = null;
  private storages: StorageInspectorAdapter[] = [];
  private clipboard: ClipboardAdapter | null = null;
  private clipboardFallback: ClipboardAdapter | null = null;
  private running = false;
  private readonly store = new InspectorStore(DEFAULT_CONFIG.maxEntries);
  private perf: PerformanceMonitor | null = null;
  private readonly timeline = new Timeline({
    onChange: (events, added) => {
      this.store.setTimeline(events);
      // `added`, not the last event: a removal can leave an old error last.
      if (added?.severity === 'error') {
        this.persistence?.noteProblem();
      }
      if (added && this.running) {
        this.problems.observe(added);
      }
    },
  });
  private readonly problems = new ProblemReporter({
    describeCause: (event) => this.describeProblemCause(event),
    onHandlerError: (kind) =>
      this.timeline.trackError('onProblem handler threw', 'warn', { kind }),
  });
  private readonly screenMonitor = new ScreenMonitor({
    onChange: (reports) => this.store.setScreens(reports),
  });
  private readonly renderTracker = new RenderTracker({
    onChange: (stats) => this.store.setRenders(stats),
    onCommit: (id, phase, ms) => {
      this.timeline.trackRender(id, ms, phase);
      if (this.config.modules.slowScreens) {
        this.screenMonitor.recordRender(id, ms);
      }
      this.interactionTracker.notifyCommit();
    },
  });
  private readonly interactionTracker = new InteractionTracker({
    watchFramePresentation: () =>
      this.nativeMetrics?.watchNextFrame() ?? Promise.resolve(null),
    captureContext: () => this.timeline.getCurrentScreen(),
    onComplete: ({ label, latencyMs, context }) => {
      // Attribute to the screen that was active at begin, not at completion.
      const screen = typeof context === 'string' ? context : undefined;
      this.timeline.trackInteraction(label, latencyMs, screen);
      if (this.config.modules.slowScreens) {
        this.screenMonitor.recordInteraction(label, latencyMs, screen);
      }
    },
  });
  private readonly startupTracker = new StartupTracker({
    onChange: (timings) => this.store.setStartup(timings),
  });
  private nativeMetrics: NativeMetricsProvider | null = null;
  private deviceInfoProvider: (() => DeviceInfoSnapshot) | null = null;
  private lastSample: PerformanceSample | null = null;
  private networkLogger: NetworkLogger | null = null;
  private readonly actionLogger = new ActionLogger({
    onEntry: (entry) => {
      this.store.pushAction(entry);
      this.timeline.trackAction(entry.type, { payload: entry.payload });
    },
  });
  private readonly errorTracker = new ErrorTracker({
    onEntry: (entry) => {
      this.timeline.trackError(entry.message, entry.severity, {
        source: entry.source,
        fatal: entry.fatal,
      });
      // Persist before a fatal error takes the process down, so the session is
      // inspectable after relaunch.
      if (entry.fatal) {
        this.consoleLogger.flush();
        this.socketLogger.flush();
        void this.save('fatal');
      }
    },
  });
  private readonly consoleLogger = new ConsoleLogger({
    onEntries: (entries) => this.store.pushLogs(entries),
    getScreen: () => this.timeline.getCurrentScreen(),
    getCapacity: () => this.config.maxEntries,
  });
  private lastAppState: string | null = null;
  private readonly pushLogger = new PushLogger({
    onEntry: (entry) => {
      this.store.pushNotification(entry);
      // Label only: nothing from the notification reaches the timeline.
      this.timeline.trackLifecycle(PUSH_LABELS[entry.event]);
      // The save made on leaving the foreground is past, and the checkpoint
      // timer may not run again before the process is killed.
      if (this.lastAppState !== null && this.lastAppState !== 'active') {
        void this.save('background');
      }
    },
    getScreen: () => this.timeline.getCurrentScreen(),
    // Only `active` is certain: `inactive` or no change yet stays unset.
    getAppState: () =>
      this.lastAppState === 'active' ? 'foreground' : undefined,
  });
  private readonly socketLogger = new SocketLogger({
    onEntries: (sockets) => this.store.setSockets(sockets),
    onLifecycle: (kind, url) => this.recordSocketLifecycle(kind, url),
  });
  private socketEnvironment: SocketEnvironment | null = null;
  private socketCaptureFailed = false;
  private readonly appStateListeners = new Set<(state: string) => void>();
  private unsubscribeLogsFlush: (() => void) | null = null;
  private unsubscribeSocketsFlush: (() => void) | null = null;

  /** Register the native metrics bridge (called from the package entry point). */
  setNativeMetricsProvider(provider: NativeMetricsProvider | null): void {
    this.nativeMetrics = provider;
  }

  /**
   * Register the device-info source (called from the package entry point so
   * that `core` stays free of any `react-native` import).
   */
  setDeviceInfoProvider(provider: (() => DeviceInfoSnapshot) | null): void {
    this.deviceInfoProvider = provider;
  }

  /** @internal Where `WebSocket` comes from (wired by the package entry point). */
  setSocketEnvironment(environment: SocketEnvironment | null): void {
    this.socketEnvironment = environment;
  }

  /**
   * Merge user options over the defaults. Call once, early in app startup.
   * Changing module flags after `start()` only takes effect on the next
   * `start()`.
   */
  configure(config: AppInspectorConfig = {}): void {
    const { storage, clipboard, storages, onProblem, ...rest } = config;
    this.config = {
      ...DEFAULT_CONFIG,
      ...rest,
      modules: { ...DEFAULT_CONFIG.modules, ...config.modules },
      network: { ...DEFAULT_CONFIG.network, ...config.network },
    };
    this.store.setMaxEntries(this.config.maxEntries);
    this.setPersistence(storage ?? null);
    this.storages =
      storages ??
      (isAsyncStorageLike(storage) ? [asyncStorageAdapter(storage)] : []);
    this.clipboard = clipboard ?? null;
    this.problems.setHandler(onProblem ?? null);
  }

  /** Render, navigation and memory events just before a problem. */
  private describeProblemCause(event: TimelineEvent): string | undefined {
    return describeProblemCauses(this.timeline.correlate(event)?.causes ?? []);
  }

  /**
   * Keep the same instance for the same adapter object, so a second
   * `configure()` does not forget the previous session it already loaded.
   */
  private setPersistence(adapter: PersistenceAdapter | null): void {
    if (adapter === this.persistenceAdapter) {
      return;
    }
    this.persistence?.dispose();
    this.previousPublic = null;
    this.persistenceAdapter = adapter;
    this.persistence = adapter
      ? new SessionPersistence(adapter, {
          getSessionId: () => this.timeline.getSessionId(),
          read: () => this.readSession(),
          onStatusChange: () => this.emitPreviousStatus(),
        })
      : null;
    if (this.running) {
      // start() has already run and will not run again: without this the new
      // adapter would be written to before its stored session was ever read.
      void this.persistence?.load();
      this.persistence?.startCheckpoints();
    }
    this.emitPreviousStatus();
  }

  private emitPreviousStatus(): void {
    for (const listener of this.previousListeners) {
      listener();
    }
  }

  private readSession(): SessionInput {
    const state = this.store.getState();
    const { modules } = this.config;
    return {
      session: this.timeline.getSessionId(),
      startedAt: this.timeline.getStartedAt(),
      events: state.timeline,
      performance: modules.performance ? state.performance : undefined,
      network: modules.network ? state.network : undefined,
      sockets: modules.network ? state.sockets : undefined,
      logs: modules.logs ? state.logs : undefined,
      pushes: state.pushes,
      screens: modules.slowScreens ? state.screens : undefined,
      startup: state.startup,
      device: state.device,
    };
  }

  private save(reason: PersistReason): Promise<void> {
    return this.persistence?.save(reason) ?? Promise.resolve();
  }

  getStorages(): StorageInspectorAdapter[] {
    return this.storages;
  }

  /** Fallback clipboard wired from the package entry point (RN core). */
  setClipboardProvider(provider: ClipboardAdapter | null): void {
    this.clipboardFallback = provider;
  }

  /** Whether a clipboard is available (configured adapter or RN fallback). */
  canCopy(): boolean {
    return this.clipboard !== null || this.clipboardFallback !== null;
  }

  /** Copy `text` via the configured adapter or the RN fallback. */
  copyToClipboard(text: string): boolean {
    const target = this.clipboard ?? this.clipboardFallback;
    if (!target) {
      return false;
    }
    try {
      target.setString(text);
      return true;
    } catch {
      return false;
    }
  }

  /** Start the enabled capture modules. No-op while disabled or running. */
  start(): void {
    if (!this.config.enabled || this.running) {
      return;
    }
    this.running = true;
    this.lastSample = null;

    void this.persistence?.load();
    this.persistence?.startCheckpoints();

    if (this.config.modules.deviceInfo && this.deviceInfoProvider) {
      this.store.setDevice(this.deviceInfoProvider());
    }

    if (this.config.modules.network) {
      if (this.nativeMetrics?.supportsNetworkCapture?.()) {
        const { captureBodies, maxBodyBytes, captureHeaders } =
          this.config.network;
        this.nativeMetrics?.startNetworkCapture?.(
          (event) =>
            this.recordNetwork({
              id: uid('net'),
              method: event.method,
              // A WebSocket handshake carries its token as a socket URL does.
              url: isUpgrade(event)
                ? redactUrlLike(event.url)
                : redactUrl(event.url),
              status: event.status > 0 ? event.status : undefined,
              startedAt: event.startedAt,
              durationMs: event.durationMs,
              requestBody: sanitizeBody(event.requestBody, maxBodyBytes),
              responseBody: sanitizeBody(event.responseBody, maxBodyBytes),
              requestHeaders: captureHeaders
                ? redactHeaders(event.requestHeaders)
                : undefined,
              responseHeaders: captureHeaders
                ? redactHeaders(event.responseHeaders)
                : undefined,
            }),
          { captureBodies, maxBodyBytes, captureHeaders },
        );
      } else {
        this.networkLogger = new NetworkLogger({
          onEntry: (entry) => this.recordNetwork(entry),
          onLateBody: (id, responseBody) => {
            const known = this.store
              .getState()
              .network.find((entry) => entry.id === id);
            const graphql = annotate(known?.graphql, responseBody);
            this.store.patchNetwork(
              id,
              graphql ? { responseBody, graphql } : { responseBody },
            );
          },
          captureBodies: this.config.network.captureBodies,
          maxBodyBytes: this.config.network.maxBodyBytes,
          captureHeaders: this.config.network.captureHeaders,
        });
        this.networkLogger.start();
      }
    }

    if (this.config.modules.network) {
      this.startSocketCapture();
    }

    if (this.config.modules.errors) {
      this.errorTracker.start();
    }

    if (this.config.modules.logs) {
      this.consoleLogger.start();
      this.unsubscribeLogsFlush = this.subscribeAppState((state) => {
        if (state !== 'active') {
          this.consoleLogger.flush();
        }
      });
    }

    if (this.config.modules.performance) {
      const native = this.nativeMetrics;
      const useNative = native?.isAvailable() ?? false;

      if (useNative && native) {
        native.start(1000);
        native
          .getProcessStartTime()
          .then((startedAt) => {
            if (startedAt !== undefined) {
              this.startupTracker.setBaseline(startedAt);
            }
          })
          .catch(() => {
            /* native start time is best-effort */
          });
      }

      this.perf = new PerformanceMonitor({
        maxSamples: this.config.maxEntries,
        readNative: useNative && native ? () => native.getLatest() : undefined,
        onSample: (sample) => this.handlePerfSample(sample),
        onFreeze: (stallMs) => this.handleFreeze(stallMs),
      });
      this.perf.start();
    }
  }

  private startSocketCapture(): void {
    if (!this.socketEnvironment) {
      return;
    }
    this.socketCaptureFailed = !this.socketLogger.start(
      this.socketEnvironment,
      this.config.network.captureBodies,
    );
    this.unsubscribeSocketsFlush = this.subscribeAppState((state) => {
      if (state !== 'active') {
        this.socketLogger.flush();
      }
    });
  }

  private recordSocketLifecycle(kind: SocketLifecycle, url: string): void {
    this.timeline.add({
      type: 'network',
      label: `WS:${kind} ${url}`,
      severity: kind === 'error' ? 'error' : 'info',
      data: { url },
    });
  }

  /** Store a sample and raise timeline events for FPS drops / memory jumps. */
  private handlePerfSample(sample: PerformanceSample): void {
    const screen = this.timeline.getCurrentScreen();
    const stamped = screen === undefined ? sample : { ...sample, screen };
    this.store.pushPerformance(stamped);

    if (this.config.modules.slowScreens) {
      this.screenMonitor.recordSample({
        fps: sample.uiFps > 0 ? sample.uiFps : sample.jsFps,
        jank: sample.jankyFrames,
        memoryMb: sample.usedMemoryMb,
      });
    }

    const prev = this.lastSample;
    if (prev) {
      // A drop on either thread is notable: the JS thread catches blocking
      // work / heavy renders, the UI thread catches native-side jank.
      const drop = detectFpsDrop(prev, sample);
      if (drop) {
        this.timeline.trackFpsDrop(drop.from, drop.to);
        if (this.config.modules.slowScreens) {
          this.screenMonitor.recordFpsDrop();
        }
      }

      if (
        sample.usedMemoryMb !== undefined &&
        prev.usedMemoryMb !== undefined &&
        Math.abs(sample.usedMemoryMb - prev.usedMemoryMb) >= MEMORY_JUMP_MB
      ) {
        this.timeline.trackMemory(prev.usedMemoryMb, sample.usedMemoryMb);
      }
    }
    this.lastSample = stamped;
  }

  private handleFreeze(stallMs: number): void {
    this.timeline.trackFreeze(stallMs);
    if (this.config.modules.slowScreens) {
      this.screenMonitor.recordFreeze();
    }
  }

  /**
   * Tell the monitor the app just returned to the foreground, so the frame gap
   * spent in the background is not reported as a freeze. `InspectorRoot` does
   * this via AppState.
   */
  notifyAppActive(): void {
    this.perf?.resume();
  }

  /**
   * @internal `InspectorRoot` follows its `onProblem` prop with this, so a
   * handler that appears or disappears after mount needs no capture restart.
   */
  setProblemHandler(handler: AppInspectorConfig['onProblem'] | null): void {
    this.problems.setHandler(handler ?? null);
  }

  /** @internal Forwarded by `InspectorRoot` for every AppState change. */
  notifyAppState(state: string): void {
    this.lastAppState = state;
    for (const listener of [...this.appStateListeners]) {
      try {
        listener(state);
      } catch {
        // One module failing must not skip the others or the save below.
      }
    }
    if (state === 'active') {
      this.notifyAppActive();
    } else {
      this.perf?.pause();
      void this.save('background');
    }
  }

  /**
   * @internal Runs on every AppState change, before the session is saved, so
   * a module can hand over what it still holds in memory.
   */
  subscribeAppState(listener: (state: string) => void): () => void {
    this.appStateListeners.add(listener);
    return () => {
      this.appStateListeners.delete(listener);
    };
  }

  /** Stop all capture modules. Retains captured data (use {@link clear}). */
  stop(): void {
    this.perf?.stop();
    this.perf = null;
    this.nativeMetrics?.stop();
    this.nativeMetrics?.stopNetworkCapture?.();
    this.networkLogger?.stop();
    this.networkLogger = null;
    this.errorTracker.stop();
    this.problems.reset();
    this.unsubscribeLogsFlush?.();
    this.unsubscribeLogsFlush = null;
    this.consoleLogger.stop();
    this.unsubscribeSocketsFlush?.();
    this.unsubscribeSocketsFlush = null;
    this.socketLogger.stop();
    this.socketCaptureFailed = false;
    void this.save('stop');
    this.persistence?.stopCheckpoints();
    this.lastAppState = null;
    this.running = false;
  }

  /**
   * The session saved by the previous run, if any. It is present after most
   * launches, not only after a crash: check `reason`.
   */
  getPreviousSession(): PersistedSession | null {
    const parsed = this.getPreviousParsedSession();
    if (!parsed) {
      this.previousPublic = null;
      return null;
    }
    if (this.previousPublic?.parsed !== parsed) {
      this.previousPublic = { parsed, value: toPersistedSession(parsed) };
    }
    return this.previousPublic.value;
  }

  /** @internal */
  getPreviousSessionStatus(): PreviousSessionStatus {
    return this.persistence?.getStatus() ?? 'off';
  }

  /** @internal The validated previous session, with its slices as saved. */
  getPreviousParsedSession(): ParsedSession | null {
    return this.persistence?.getPrevious() ?? null;
  }

  /** @internal Fires on every change of the previous-session status. */
  subscribePreviousSession(listener: () => void): () => void {
    this.previousListeners.add(listener);
    return () => {
      this.previousListeners.delete(listener);
    };
  }

  /** Save the current session now (best-effort; no-op without `storage`). */
  persist(): Promise<void> {
    return this.save('manual');
  }

  isRunning(): boolean {
    return this.running;
  }

  /** Current, resolved configuration (read-only). */
  getConfig(): Readonly<ResolvedConfig> {
    return this.config;
  }

  /** Subscribe to live state changes. Returns an unsubscribe function. */
  subscribe(listener: (state: InspectorState) => void): () => void {
    return this.store.subscribe(listener);
  }

  /** The current live state (read-only). */
  getState(): Readonly<InspectorState> {
    return this.store.getState();
  }

  /** The shared store — capture modules push into it. */
  getStore(): InspectorStore {
    return this.store;
  }

  /** The render tracker — used by {@link InspectorProfiler}. */
  getRenderTracker(): RenderTracker {
    return this.renderTracker;
  }

  /** The interaction tracker — used by the auto tap capture. */
  getInteractionTracker(): InteractionTracker {
    return this.interactionTracker;
  }

  /**
   * Start measuring a tap-to-response interaction manually; call the returned
   * function when the UI has visibly responded. Pass the triggering touch's
   * `e.nativeEvent.timestamp` for native-accurate timing.
   */
  beginInteraction(label: string, nativeTimestampMs?: number): () => void {
    return this.interactionTracker.begin(label, { nativeTimestampMs });
  }

  /** The unified performance timeline. */
  getTimeline(): Timeline {
    return this.timeline;
  }

  /** The action logger — exposes a Redux middleware via `.middleware()`. */
  getActionLogger(): ActionLogger {
    return this.actionLogger;
  }

  /** Record a user action (lands in the action log and on the timeline). */
  trackAction(name: string, data?: Record<string, unknown>): void {
    const safe = redactRecord(data);
    this.store.pushAction({
      id: uid('act'),
      type: name,
      payload: safe,
      timestamp: Date.now(),
    });
    this.timeline.trackAction(name, safe);
  }

  /** Record a screen transition and set the active screen for later events. */
  trackNavigation(to: string, transitionMs?: number): void {
    this.timeline.trackNavigation(to, transitionMs);
    if (this.config.modules.slowScreens) {
      this.screenMonitor.enter(to);
    }
  }

  /** Manually record an error on the timeline. */
  trackError(message: string, data?: Record<string, unknown>): void {
    this.timeline.trackError(message, 'error', redactRecord(data));
  }

  /** Record a completed network request (manual; auto-capture also uses this). */
  trackNetwork(input: NetworkEventInput): void {
    const durationMs = Number.isFinite(input.durationMs)
      ? Math.max(0, input.durationMs)
      : 0;
    this.recordNetwork({
      id: uid('net'),
      method: input.method,
      url: redactUrl(input.url),
      status: input.status,
      startedAt: Date.now() - durationMs,
      durationMs,
    });
  }

  /**
   * Record a notification the app received, opened or dismissed. Ignored
   * while the inspector is not running; never throws.
   */
  trackPush(input: PushInput): void {
    // First, so that a stopped inspector reads nothing from `input`.
    if (!this.running) {
      return;
    }
    this.pushLogger.record(input);
  }

  /** Push a network entry into both the store buffer and the timeline. */
  private recordNetwork(captured: NetworkLogEntry): void {
    // A GET carries its operation in the URL, which is captured either way.
    const graphql =
      this.config.network.captureBodies ||
      captured.method.toUpperCase() === 'GET'
        ? annotate(scanOperation(captured), captured.responseBody)
        : undefined;
    const entry = graphql ? { ...captured, graphql } : captured;
    this.store.pushNetwork(entry);
    // The query string of a GraphQL GET is the operation and its variables.
    const url = graphql ? endpointOf(entry.url) : entry.url;
    this.timeline.trackNetwork(
      {
        method: entry.method,
        url,
        status: entry.status,
        durationMs: entry.durationMs ?? 0,
      },
      graphql && {
        label: operationLabel(graphql),
        failed: (graphql.errors ?? 0) > 0,
      },
      entry.id,
    );
    if (this.config.modules.slowScreens) {
      this.screenMonitor.recordNetwork(url, entry.durationMs ?? 0);
    }
  }

  /** Explain a problem event (defaults to the latest) via its likely causes. */
  correlate(event?: TimelineEvent): TimelineCorrelation | null {
    return this.timeline.correlate(event);
  }

  /** Export the timeline session as a portable object. */
  exportTimeline(): ReturnType<Timeline['export']> {
    return this.timeline.export();
  }

  /** Record a startup / navigation timing mark (also lands on the timeline). */
  mark(name: string): void {
    this.startupTracker.mark(name);
    this.timeline.trackLifecycle(name);
  }

  /** Mark the app interactive (records time-to-interactive). */
  markInteractive(): void {
    this.startupTracker.markInteractive();
    if (this.config.modules.slowScreens) {
      this.screenMonitor.markInteractive();
    }
  }

  /** Set the startup baseline (e.g. native process-start timestamp). */
  setStartupBaseline(epochMs: number): void {
    this.startupTracker.setBaseline(epochMs);
  }

  /** Build an export-ready snapshot of the current state. */
  getSnapshot(): InspectorSnapshot {
    const state = this.store.getState();
    return {
      network: [...state.network],
      actions: [...state.actions],
      device: state.device,
      performance: [...state.performance],
      renders: [...state.renders],
      startup: { ...state.startup, marks: [...state.startup.marks] },
      timeline: [...state.timeline],
      screens: [...state.screens],
      logs: [...(state.logs ?? [])],
      pushes: [...(state.pushes ?? [])],
      sockets: [...(state.sockets ?? [])],
      exportedAt: Date.now(),
    };
  }

  /** @internal Empties the Logs tab only. */
  clearLogs(): void {
    this.consoleLogger.clear();
    this.store.clearLogs();
  }

  /** @internal Whether console calls are being recorded right now. */
  capturesLogs(): boolean {
    return this.running && this.config.modules.logs === true;
  }

  /** @internal Empties the socket list only. */
  clearSockets(): void {
    this.socketLogger.clear();
    this.store.clearSockets();
  }

  /**
   * @internal Empties the timeline; taps are timeline events, so they go too.
   * The session clock keeps running.
   */
  clearTimeline(): void {
    this.timeline.removeEvents();
  }

  /** @internal Empties the request list only. */
  clearNetwork(): void {
    this.store.clearNetwork();
  }

  /** @internal Empties the measured taps, on the timeline as well. */
  clearInteractions(): void {
    this.interactionTracker.clear();
    this.timeline.removeEvents('interaction');
  }

  /** @internal Whether `WebSocket` capture was wanted and could not be installed. */
  socketCaptureUnavailable(): boolean {
    return this.socketCaptureFailed;
  }

  /** Clear all captured buffers. */
  clear(): void {
    this.timeline.clear();
    this.problems.reset();
    this.screenMonitor.clear();
    this.interactionTracker.clear();
    this.consoleLogger.clear();
    this.socketLogger.clear();
    this.store.clear();
    if (
      this.running &&
      this.config.modules.deviceInfo &&
      this.deviceInfoProvider
    ) {
      this.store.setDevice(this.deviceInfoProvider());
    }
    this.previousPublic = null;
    void this.persistence?.remove();
  }
}

/** Singleton entry point for the inspector. */
export const AppInspector = new AppInspectorController();

export type { AppInspectorController };
