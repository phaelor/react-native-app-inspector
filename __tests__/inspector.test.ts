// These intentionally import the pure-TS modules (no react-native runtime) so
// the suite stays fast and dependency-light.
import { AppInspector } from '../src/core';
import { buildSnapshot, exportLogs } from '../src/export';
import { PerformanceMonitor } from '../src/modules/performance';
import { RenderTracker } from '../src/modules/render';
import { StartupTracker } from '../src/modules/startup';
import { resetQuiet } from '../src/core/quiet';
import { serializeSession } from '../src/modules/persistence/format';
import type {
  DeviceInfoSnapshot,
  InspectorProblem,
  NativeNetworkEvent,
  PerformanceSample,
  PersistenceAdapter,
} from '../src/core/types';
import type { NativeMetricsProvider } from '../src/core';

const sampleFixture = (jsFps: number): PerformanceSample => ({
  timestamp: 1,
  jsFps,
  uiFps: 0,
  jankyFrames: 0,
  longestFrameMs: 16,
});

describe('AppInspector controller', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.stop();
    AppInspector.clear();
  });

  it('is not running before start()', () => {
    expect(AppInspector.isRunning()).toBe(false);
  });

  it('reflects running state across start()/stop()', () => {
    AppInspector.start();
    expect(AppInspector.isRunning()).toBe(true);
    AppInspector.stop();
    expect(AppInspector.isRunning()).toBe(false);
  });

  it('stays inert when disabled', () => {
    AppInspector.configure({ enabled: false });
    AppInspector.start();
    expect(AppInspector.isRunning()).toBe(false);
  });

  describe('notifyAppState', () => {
    afterEach(() => {
      AppInspector.stop();
      jest.restoreAllMocks();
    });

    it('pauses the frame loop for every state but active', () => {
      const pause = jest.spyOn(PerformanceMonitor.prototype, 'pause');
      const resume = jest.spyOn(PerformanceMonitor.prototype, 'resume');
      AppInspector.start();
      AppInspector.notifyAppState('inactive');
      AppInspector.notifyAppState('background');
      AppInspector.notifyAppState('unknown');
      expect(pause).toHaveBeenCalledTimes(3);
      expect(resume).not.toHaveBeenCalled();
      AppInspector.notifyAppState('active');
      expect(resume).toHaveBeenCalledTimes(1);
      expect(pause).toHaveBeenCalledTimes(3);
    });

    it('treats notifyAppActive() as a resume', () => {
      const resume = jest.spyOn(PerformanceMonitor.prototype, 'resume');
      AppInspector.start();
      AppInspector.notifyAppActive();
      expect(resume).toHaveBeenCalledTimes(1);
    });

    it('does nothing before start() or after stop()', () => {
      const pause = jest.spyOn(PerformanceMonitor.prototype, 'pause');
      const resume = jest.spyOn(PerformanceMonitor.prototype, 'resume');
      AppInspector.notifyAppState('background');
      AppInspector.notifyAppState('active');
      AppInspector.start();
      AppInspector.stop();
      AppInspector.notifyAppState('background');
      AppInspector.notifyAppState('active');
      expect(pause).not.toHaveBeenCalled();
      expect(resume).not.toHaveBeenCalled();
    });

    it('stops and restarts the real frame loop', () => {
      jest.useFakeTimers();
      try {
        AppInspector.start();
        const running = jest.getTimerCount();
        expect(running).toBeGreaterThan(0);
        AppInspector.notifyAppState('background');
        expect(jest.getTimerCount()).toBeLessThan(running);
        AppInspector.notifyAppState('active');
        expect(jest.getTimerCount()).toBe(running);
      } finally {
        AppInspector.stop();
        jest.useRealTimers();
      }
    });

    it('does nothing when the performance module is off', () => {
      const pause = jest.spyOn(PerformanceMonitor.prototype, 'pause');
      const resume = jest.spyOn(PerformanceMonitor.prototype, 'resume');
      AppInspector.configure({ modules: { performance: false } });
      AppInspector.start();
      AppInspector.notifyAppState('background');
      AppInspector.notifyAppState('active');
      expect(pause).not.toHaveBeenCalled();
      expect(resume).not.toHaveBeenCalled();
    });
  });

  it('stamps performance samples with the current screen once one is known', () => {
    jest.useFakeTimers();
    try {
      AppInspector.start();
      jest.advanceTimersByTime(2500);
      const before = AppInspector.getState().performance;
      expect(before.length).toBeGreaterThan(0);
      expect(before.every((s) => s.screen === undefined)).toBe(true);

      AppInspector.trackNavigation('Checkout');
      jest.advanceTimersByTime(2500);
      const after = AppInspector.getState().performance.slice(before.length);
      expect(after.length).toBeGreaterThan(0);
      expect(after.every((s) => s.screen === 'Checkout')).toBe(true);
    } finally {
      AppInspector.stop();
      jest.useRealTimers();
    }
  });

  it('merges module flags over the defaults', () => {
    AppInspector.configure({ modules: { network: false } });
    const { modules } = AppInspector.getConfig();
    expect(modules.network).toBe(false);
    expect(modules.actions).toBe(true);
    expect(modules.performance).toBe(true);
  });

  it('notifies subscribers when a module pushes state', () => {
    const seen: number[] = [];
    const unsubscribe = AppInspector.subscribe((state) => {
      seen.push(state.performance.length);
    });
    AppInspector.getStore().pushPerformance(sampleFixture(60));
    AppInspector.getStore().pushPerformance(sampleFixture(58));
    unsubscribe();
    AppInspector.getStore().pushPerformance(sampleFixture(59));

    expect(seen).toEqual([1, 2]); // listener not called after unsubscribe
    expect(AppInspector.getState().performance).toHaveLength(3); // data still stored
  });
});

describe('onProblem', () => {
  let calls: InspectorProblem[];
  const handler = (problem: InspectorProblem): void => {
    calls.push(problem);
  };
  const noPerf = { performance: false, errors: false };

  beforeEach(() => {
    jest.useFakeTimers();
    resetQuiet();
    calls = [];
    AppInspector.stop();
    AppInspector.configure({ modules: noPerf, onProblem: handler });
    AppInspector.clear();
    AppInspector.start();
  });

  afterEach(() => {
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
    resetQuiet();
    jest.useRealTimers();
  });

  it('calls the handler 250 ms after a frozen frame, never synchronously', () => {
    AppInspector.getTimeline().trackFreeze(900);
    expect(calls).toEqual([]);
    jest.advanceTimersByTime(249);
    expect(calls).toEqual([]);
    jest.advanceTimersByTime(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      kind: 'frozen-frame',
      durationMs: 900,
      severity: 'error',
    });
  });

  it('does not call a handler that records a slow render itself again', () => {
    const recorded: string[] = [];
    AppInspector.configure({
      modules: noPerf,
      onProblem: (problem) => {
        recorded.push(problem.kind);
        AppInspector.getTimeline().trackRender('Echo', 300, 'update');
      },
    });
    AppInspector.stop();
    AppInspector.start();
    AppInspector.getTimeline().trackFreeze(900);
    jest.advanceTimersByTime(60_000);
    expect(recorded).toEqual(['frozen-frame']);
  });

  it('stops delivering after stop() and ignores events while stopped', () => {
    AppInspector.getTimeline().trackFreeze(900);
    AppInspector.stop();
    jest.advanceTimersByTime(1000);
    expect(calls).toEqual([]);
    AppInspector.getTimeline().trackFreeze(900);
    jest.advanceTimersByTime(1000);
    expect(calls).toEqual([]);
  });

  it('forgets the cooldown on clear()', () => {
    AppInspector.getTimeline().trackFreeze(900);
    jest.advanceTimersByTime(250);
    expect(calls).toHaveLength(1);
    jest.advanceTimersByTime(3000);
    AppInspector.getTimeline().trackFreeze(900);
    jest.advanceTimersByTime(250);
    expect(calls).toHaveLength(1);
    AppInspector.clear();
    jest.advanceTimersByTime(3000);
    AppInspector.getTimeline().trackFreeze(900);
    jest.advanceTimersByTime(250);
    expect(calls).toHaveLength(2);
  });

  it('drops the handler on configure() without one', () => {
    AppInspector.configure({ modules: noPerf });
    AppInspector.getTimeline().trackFreeze(900);
    jest.advanceTimersByTime(1000);
    expect(calls).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('survives a throwing handler and shows one Timeline row per cycle', () => {
    AppInspector.configure({
      modules: noPerf,
      onProblem: () => {
        throw new Error('tracker down: secret-token');
      },
    });
    AppInspector.stop();
    AppInspector.start();
    AppInspector.getTimeline().trackFreeze(900);
    expect(() => jest.advanceTimersByTime(250)).not.toThrow();
    jest.advanceTimersByTime(30_000);
    AppInspector.getTimeline().trackFreeze(900);
    jest.advanceTimersByTime(250);
    const rows = AppInspector.getState().timeline.filter(
      (e) => e.type === 'error',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      label: 'onProblem handler threw',
      severity: 'warn',
      data: { kind: 'frozen-frame' },
    });
    expect(JSON.stringify(rows[0])).not.toContain('secret-token');
  });

  it('reports the screen the interaction was attributed to, and no tap text', () => {
    AppInspector.trackNavigation('Home');
    AppInspector.trackNavigation('Stats');
    AppInspector.getTimeline().trackInteraction('Open stats', 400, 'Home');
    jest.advanceTimersByTime(250);
    expect(calls).toMatchObject([
      { kind: 'slow-interaction', screen: 'Home', severity: 'error' },
    ]);
    expect(JSON.stringify(calls)).not.toContain('Open stats');
  });

  it('adds the render that likely caused the problem, and never a request', () => {
    AppInspector.trackNavigation('Home');
    AppInspector.trackNetwork({
      method: 'GET',
      url: 'https://api.example.com/users/42',
      status: 200,
      durationMs: 2000,
    });
    AppInspector.getTimeline().trackRender('StatsScreen', 600, 'update');
    AppInspector.getTimeline().trackFreeze(900);
    jest.advanceTimersByTime(250);
    const freeze = calls.find((p) => p.kind === 'frozen-frame');
    expect(freeze?.cause).toContain('StatsScreen render (600ms)');
    expect(freeze?.cause).not.toContain('/users');
  });

  it('never reports a previous session', async () => {
    const store = new Map<string, string>();
    store.set(
      '@app-inspector/last-session',
      serializeSession(
        {
          session: 'previous-run',
          startedAt: 1,
          events: [
            {
              id: 'f1',
              type: 'fps',
              label: 'Frozen frame 900ms',
              timestamp: Date.now(),
              sinceStartMs: 1,
              durationMs: 900,
              severity: 'error',
              data: { frozen: true, stallMs: 900 },
            },
            {
              id: 'e1',
              type: 'error',
              label: 'Fatal',
              timestamp: Date.now(),
              sinceStartMs: 2,
              severity: 'error',
              data: { fatal: true },
            },
          ],
        },
        { savedAt: Date.now(), reason: 'fatal' },
      ),
    );
    const adapter: PersistenceAdapter = {
      getItem: (key) => Promise.resolve(store.get(key) ?? null),
      setItem: (key, value) => {
        store.set(key, value);
        return Promise.resolve();
      },
      removeItem: (key) => {
        store.delete(key);
        return Promise.resolve();
      },
    };
    AppInspector.stop();
    AppInspector.configure({
      modules: noPerf,
      onProblem: handler,
      storage: adapter,
    });
    AppInspector.start();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(AppInspector.getPreviousSession()?.events).toHaveLength(2);
    expect(calls).toEqual([]);
  });
});

describe('native network capture', () => {
  function makeProvider(): NativeMetricsProvider & {
    emit: (event: NativeNetworkEvent) => void;
    startNetworkCapture: jest.Mock;
    stopNetworkCapture: jest.Mock;
  } {
    let handler: ((event: NativeNetworkEvent) => void) | null = null;
    return {
      isAvailable: () => false,
      start: jest.fn(),
      stop: jest.fn(),
      getLatest: () => ({ uiFps: 0, usedMemoryMb: 0, cpuPercent: 0 }),
      getProcessStartTime: () => Promise.resolve(undefined),
      watchNextFrame: () => Promise.resolve(null),
      supportsNetworkCapture: () => true,
      startNetworkCapture: jest.fn((onEntry) => {
        handler = onEntry;
      }),
      stopNetworkCapture: jest.fn(),
      emit: (event) => handler?.(event),
    };
  }

  afterEach(() => {
    AppInspector.stop();
    AppInspector.setNativeMetricsProvider(null);
    AppInspector.clear();
  });

  it('prefers the native interceptor and feeds entries into the store', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure();
    AppInspector.start();
    expect(provider.startNetworkCapture).toHaveBeenCalledTimes(1);

    provider.emit({
      method: 'GET',
      url: 'https://api.example.com/todos',
      status: 200,
      startedAt: Date.now(),
      durationMs: 120,
    });
    const [entry] = AppInspector.getState().network;
    expect(entry?.method).toBe('GET');
    expect(entry?.url).toBe('https://api.example.com/todos');
    expect(entry?.status).toBe(200);
    expect(entry?.durationMs).toBe(120);

    AppInspector.stop();
    expect(provider.stopNetworkCapture).toHaveBeenCalled();
  });

  it('maps status 0 (transport failure) to undefined', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure();
    AppInspector.start();
    provider.emit({
      method: 'POST',
      url: 'https://api.example.com/orders',
      status: 0,
      startedAt: Date.now(),
      durationMs: 30,
    });
    expect(AppInspector.getState().network[0]?.status).toBeUndefined();
  });

  it('does not use native capture when the network module is off', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure({ modules: { network: false } });
    AppInspector.start();
    expect(provider.startNetworkCapture).not.toHaveBeenCalled();
  });

  it('stores natively captured bodies with secrets redacted', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure();
    AppInspector.start();
    provider.emit({
      method: 'POST',
      url: 'https://api.example.com/login?api_key=abc123',
      status: 200,
      startedAt: Date.now(),
      durationMs: 40,
      requestBody: JSON.stringify({ user: 'bob', password: 'hunter2' }),
      responseBody: JSON.stringify({ access_token: 'tok', expiresIn: 60 }),
    });

    const entry = AppInspector.getState().network[0];
    expect(entry?.url).toBe('https://api.example.com/login?api_key=[redacted]');
    expect(entry?.requestBody).toEqual({
      user: 'bob',
      password: '[redacted]',
    });
    expect(entry?.responseBody).toEqual({
      access_token: '[redacted]',
      expiresIn: 60,
    });
  });

  it('asks the native side to skip bodies when capture is disabled', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure({ network: { captureBodies: false } });
    AppInspector.start();

    expect(provider.startNetworkCapture).toHaveBeenCalledWith(
      expect.any(Function),
      { captureBodies: false, maxBodyBytes: 32 * 1024, captureHeaders: true },
    );
  });

  it('stores natively captured headers with secrets redacted', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure();
    AppInspector.start();
    provider.emit({
      method: 'GET',
      url: 'https://api.example.com/me',
      status: 200,
      startedAt: Date.now(),
      durationMs: 12,
      requestHeaders: { Authorization: 'Bearer x', Accept: 'application/json' },
      responseHeaders: { 'Set-Cookie': 'sid=1', 'Content-Type': 'text/plain' },
    });

    const entry = AppInspector.getState().network[0];
    expect(entry?.requestHeaders).toEqual({
      Authorization: '[redacted]',
      Accept: 'application/json',
    });
    expect(entry?.responseHeaders).toEqual({
      'Set-Cookie': '[redacted]',
      'Content-Type': 'text/plain',
    });
  });

  it('drops native headers when captureHeaders is false', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure({ network: { captureHeaders: false } });
    AppInspector.start();
    provider.emit({
      method: 'GET',
      url: 'https://api.example.com/me',
      status: 200,
      startedAt: Date.now(),
      durationMs: 12,
      requestHeaders: { Authorization: 'Bearer x' },
    });

    expect(AppInspector.getState().network[0]?.requestHeaders).toBeUndefined();
    expect(provider.startNetworkCapture).toHaveBeenCalledWith(
      expect.any(Function),
      { captureBodies: true, maxBodyBytes: 32 * 1024, captureHeaders: false },
    );
  });

  it('forwards a custom body cap to the native side', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure({ network: { maxBodyBytes: 1024 } });
    AppInspector.start();

    expect(provider.startNetworkCapture).toHaveBeenCalledWith(
      expect.any(Function),
      { captureBodies: true, maxBodyBytes: 1024, captureHeaders: true },
    );
  });
});

describe('export snapshot', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.clear();
  });

  it('builds an empty snapshot with all sections', () => {
    const snapshot = buildSnapshot();
    expect(snapshot.network).toEqual([]);
    expect(snapshot.actions).toEqual([]);
    expect(snapshot.device).toBeNull();
    expect(snapshot.performance).toEqual([]);
    expect(snapshot.renders).toEqual([]);
    expect(snapshot.startup.marks).toEqual([]);
  });

  it('includes pushed performance samples', () => {
    AppInspector.getStore().pushPerformance(sampleFixture(60));
    expect(buildSnapshot().performance).toHaveLength(1);
  });

  it('serialises a snapshot to valid JSON', () => {
    const json = exportLogs('json');
    expect(() => JSON.parse(json)).not.toThrow();
  });
});

describe('PerformanceMonitor (JS FPS + jank)', () => {
  // Drive the rAF loop manually so FPS is deterministic and RN-free.
  function makeHarness() {
    let pending: ((ts: number) => void) | null = null;
    const monitor = new PerformanceMonitor({
      sampleIntervalMs: 100,
      jankThresholdMs: 50,
      now: () => 1_000,
      scheduleFrame: (cb) => {
        pending = cb;
        return 1;
      },
      cancelFrame: () => {
        pending = null;
      },
      readMemory: () => ({ jsHeapUsedMb: 12.5, jsHeapTotalMb: 64 }),
    });
    const frame = (ts: number) => {
      const cb = pending;
      pending = null;
      cb?.(ts);
    };
    return { monitor, frame };
  }

  it('starts empty and tracks running state', () => {
    const { monitor } = makeHarness();
    expect(monitor.getSamples()).toEqual([]);
    expect(monitor.getCurrent()).toBeUndefined();
    expect(monitor.isRunning()).toBe(false);
    monitor.start();
    expect(monitor.isRunning()).toBe(true);
    monitor.stop();
    expect(monitor.isRunning()).toBe(false);
  });

  it('computes ~steady FPS from evenly spaced frames', () => {
    const { monitor, frame } = makeHarness();
    monitor.start();
    // 11 frames every 10ms => 10 intervals over 100ms => 100 fps.
    for (let ts = 0; ts <= 100; ts += 10) {
      frame(ts);
    }
    const sample = monitor.getCurrent();
    expect(sample?.jsFps).toBe(100);
    expect(sample?.jankyFrames).toBe(0);
    expect(sample?.jsHeapUsedMb).toBe(12.5);
    expect(sample?.timestamp).toBe(1_000);
  });

  it('flags janky frames and the longest frame', () => {
    const { monitor, frame } = makeHarness();
    monitor.start();
    // A 90ms stall between frames crosses the 50ms jank threshold.
    frame(0);
    frame(10);
    frame(100);
    const sample = monitor.getCurrent();
    expect(sample?.jankyFrames).toBe(1);
    expect(sample?.longestFrameMs).toBe(90);
  });

  it('stops scheduling new frames after stop()', () => {
    const { monitor, frame } = makeHarness();
    monitor.start();
    monitor.stop();
    frame(0); // no pending callback -> no-op, no throw
    expect(monitor.getSamples()).toEqual([]);
  });
});

describe('RenderTracker', () => {
  it('aggregates commits per id (mounts vs updates)', () => {
    const tracker = new RenderTracker({ slowThresholdMs: 16 });
    tracker.record('List', 'mount', 8);
    tracker.record('List', 'update', 4);
    tracker.record('List', 'update', 20); // slow

    const [stat] = tracker.snapshot();
    expect(stat).toMatchObject({
      id: 'List',
      commits: 3,
      mounts: 1,
      updates: 2,
      maxMs: 20,
      lastMs: 20,
      slowCommits: 1,
    });
    expect(stat?.totalMs).toBeCloseTo(32);
  });

  it('sorts hotspots by total time and notifies onChange', () => {
    const changes: number[] = [];
    const tracker = new RenderTracker({
      onChange: (s) => changes.push(s.length),
    });
    tracker.record('Cheap', 'mount', 1);
    tracker.record('Expensive', 'mount', 50);

    expect(tracker.snapshot().map((s) => s.id)).toEqual(['Expensive', 'Cheap']);
    expect(changes).toEqual([1, 2]);
  });
});

describe('StartupTracker', () => {
  it('records marks relative to the baseline', () => {
    let clock = 1_000;
    const tracker = new StartupTracker({ now: () => clock });
    clock = 1_120;
    tracker.mark('first-render');
    clock = 1_400;
    tracker.markInteractive();

    const timings = tracker.getTimings();
    expect(timings.startedAt).toBe(1_000);
    expect(timings.timeToInteractiveMs).toBe(400);
    expect(timings.marks.map((m) => [m.name, m.sinceStartMs])).toEqual([
      ['first-render', 120],
      ['interactive', 400],
    ]);
  });

  it('setBaseline shifts the reference point', () => {
    let clock = 5_000;
    const tracker = new StartupTracker({ now: () => clock });
    tracker.setBaseline(4_000);
    clock = 4_300;
    tracker.mark('ready');
    expect(tracker.getTimings().marks[0]?.sinceStartMs).toBe(300);
  });
});

it('keeps the device info through clear() while running', () => {
  const device = { platform: 'ios' } as unknown as DeviceInfoSnapshot;
  AppInspector.setDeviceInfoProvider(() => device);
  AppInspector.configure();
  AppInspector.start();
  AppInspector.clear();
  expect(AppInspector.getSnapshot().device).toEqual(device);
  AppInspector.stop();
  AppInspector.setDeviceInfoProvider(null);
});
