import { PerformanceMonitor } from '../src/modules/performance';

type FrameCb = (ts: number) => void;

/** Drives the monitor with a manual frame clock; returns emitted samples. */
function run(frames: number[]) {
  const samples: ReturnType<PerformanceMonitor['getSamples']>[number][] = [];
  let cb: FrameCb | null = null;
  const monitor = new PerformanceMonitor({
    sampleIntervalMs: 1000,
    scheduleFrame: (fn) => {
      cb = fn;
      return 1;
    },
    cancelFrame: () => {},
    now: () => 0,
    onSample: (s) => samples.push(s),
  });
  monitor.start();
  for (const ts of frames) {
    cb!(ts);
  }
  monitor.stop();
  return samples;
}

const g = globalThis as {
  HermesInternal?: unknown;
  performance?: { memory?: unknown };
};

describe('PerformanceMonitor heap reading', () => {
  const originalHermes = g.HermesInternal;
  const originalPerformance = g.performance;

  afterEach(() => {
    g.HermesInternal = originalHermes;
    g.performance = originalPerformance;
  });

  it('reads the Hermes heap when performance.memory is absent', () => {
    g.performance = {};
    g.HermesInternal = {
      getInstrumentedStats: () => ({
        js_allocatedBytes: 12 * 1024 * 1024,
        js_heapSize: 40 * 1024 * 1024,
      }),
    };
    const [sample] = run([0, 500, 1000]);
    expect(sample?.jsHeapUsedMb).toBe(12);
    expect(sample?.jsHeapTotalMb).toBe(40);
  });

  it('prefers performance.memory when both exist', () => {
    g.performance = {
      memory: {
        usedJSHeapSize: 2 * 1024 * 1024,
        totalJSHeapSize: 8 * 1024 * 1024,
      },
    };
    g.HermesInternal = {
      getInstrumentedStats: () => ({ js_allocatedBytes: 99 * 1024 * 1024 }),
    };
    const [sample] = run([0, 500, 1000]);
    expect(sample?.jsHeapUsedMb).toBe(2);
  });

  it('leaves heap undefined when Hermes stats throw or are missing', () => {
    g.performance = {};
    g.HermesInternal = {
      getInstrumentedStats: () => {
        throw new Error('nope');
      },
    };
    const [sample] = run([0, 500, 1000]);
    expect(sample?.jsHeapUsedMb).toBeUndefined();
  });
});

describe('PerformanceMonitor frozen frames', () => {
  function monitorWith(onFreeze: (ms: number) => void) {
    let cb: FrameCb | null = null;
    const monitor = new PerformanceMonitor({
      scheduleFrame: (fn) => {
        cb = fn;
        return 1;
      },
      cancelFrame: () => {},
      onFreeze,
    });
    monitor.start();
    return { monitor, frame: (ts: number) => cb!(ts) };
  }

  it('reports a gap at/above 700ms once, with its length', () => {
    const onFreeze = jest.fn();
    const { frame } = monitorWith(onFreeze);
    frame(0);
    frame(16);
    frame(716);
    frame(732);
    frame(1400);
    expect(onFreeze.mock.calls).toEqual([[700]]);
  });

  it('ignores the gap after resetFrameGap (app was backgrounded)', () => {
    const onFreeze = jest.fn();
    const { monitor, frame } = monitorWith(onFreeze);
    frame(0);
    monitor.resetFrameGap();
    frame(5000);
    frame(5016);
    expect(onFreeze).not.toHaveBeenCalled();
  });
});

describe('PerformanceMonitor sample boundaries', () => {
  const steady = (from: number, to: number, step = 20): number[] => {
    const out: number[] = [];
    for (let ts = from; ts <= to; ts += step) {
      out.push(ts);
    }
    return out;
  };

  it('reads the same fps in the first and in later windows', () => {
    const samples = run(steady(0, 3000));
    expect(samples.map((s) => s.jsFps)).toEqual([50, 50, 50]);
  });

  it('measures a stall right after a boundary like one mid-window', () => {
    const afterBoundary = run([...steady(0, 1000), ...steady(1300, 2000)]);
    const midWindow = run([...steady(0, 500), ...steady(800, 1500)]);
    expect(afterBoundary[1]).toMatchObject({
      jsFps: 36,
      jankyFrames: 1,
      longestFrameMs: 300,
    });
    expect(midWindow[0]).toMatchObject({
      jsFps: 36,
      jankyFrames: 1,
      longestFrameMs: 300,
    });
  });

  it('keeps the real worst frame when the stall spans a whole interval', () => {
    const samples = run([...steady(0, 1000), 3000]);
    expect(samples[1]).toMatchObject({
      jsFps: 1,
      jankyFrames: 1,
      longestFrameMs: 2000,
    });
  });
});

describe('PerformanceMonitor pause and resume', () => {
  function pausable() {
    let cb: FrameCb | null = null;
    let nextHandle = 0;
    const samples: ReturnType<PerformanceMonitor['getSamples']>[number][] = [];
    const cancelFrame = jest.fn((handle: number) => {
      if (handle === nextHandle) {
        cb = null;
      }
    });
    const onFreeze = jest.fn();
    const monitor = new PerformanceMonitor({
      scheduleFrame: (fn) => {
        cb = fn;
        nextHandle += 1;
        return nextHandle;
      },
      cancelFrame,
      now: () => 0,
      onFreeze,
      onSample: (s) => samples.push(s),
    });
    return {
      monitor,
      samples,
      cancelFrame,
      onFreeze,
      frame: (ts: number) => cb!(ts),
      pending: () => cb !== null,
    };
  }

  it('cancels the pending frame and schedules nothing while paused', () => {
    const { monitor, cancelFrame, pending, frame } = pausable();
    monitor.start();
    frame(0);
    expect(pending()).toBe(true);
    monitor.pause();
    expect(cancelFrame).toHaveBeenCalledTimes(1);
    expect(pending()).toBe(false);
  });

  it('emits no sample and no freeze for the time spent paused', () => {
    const { monitor, samples, onFreeze, frame } = pausable();
    monitor.start();
    for (let ts = 0; ts <= 500; ts += 20) {
      frame(ts);
    }
    monitor.pause();
    monitor.resume();
    frame(30_500);
    for (let ts = 30_520; ts <= 31_500; ts += 20) {
      frame(ts);
    }
    expect(onFreeze).not.toHaveBeenCalled();
    expect(samples).toHaveLength(1);
    expect(samples[0]).toMatchObject({
      jsFps: 50,
      jankyFrames: 0,
      longestFrameMs: 20,
    });
  });

  it('still reports a real stall after resuming', () => {
    const { monitor, onFreeze, frame } = pausable();
    monitor.start();
    frame(0);
    monitor.pause();
    monitor.resume();
    frame(10_000);
    frame(10_900);
    expect(onFreeze.mock.calls).toEqual([[900]]);
  });

  it('keeps resetFrameGap behaviour when it was never paused', () => {
    const { monitor, onFreeze, cancelFrame, frame } = pausable();
    monitor.start();
    frame(0);
    monitor.resume();
    frame(5000);
    frame(5016);
    expect(onFreeze).not.toHaveBeenCalled();
    expect(cancelFrame).not.toHaveBeenCalled();
  });

  it('ignores pause when the loop is not running', () => {
    const { monitor, cancelFrame, pending } = pausable();
    monitor.pause();
    monitor.resume();
    expect(cancelFrame).not.toHaveBeenCalled();
    expect(pending()).toBe(false);
  });

  it('does not restart a monitor that was stopped while paused', () => {
    const { monitor, pending } = pausable();
    monitor.start();
    monitor.pause();
    monitor.stop();
    monitor.resume();
    expect(pending()).toBe(false);
    expect(monitor.isRunning()).toBe(false);
  });

  it('start() after pause() leaves a running monitor that is not paused', () => {
    const { monitor, onFreeze, frame } = pausable();
    monitor.start();
    frame(0);
    monitor.pause();
    monitor.start();
    frame(100);
    monitor.resume();
    frame(30_000);
    frame(30_016);
    expect(onFreeze).not.toHaveBeenCalled();
  });

  it('handles repeated pause and resume', () => {
    const { monitor, cancelFrame, pending } = pausable();
    monitor.start();
    monitor.pause();
    monitor.pause();
    expect(cancelFrame).toHaveBeenCalledTimes(1);
    monitor.resume();
    monitor.resume();
    expect(pending()).toBe(true);
    expect(monitor.isRunning()).toBe(true);
    monitor.pause();
    monitor.resume();
    expect(cancelFrame).toHaveBeenCalledTimes(2);
    expect(pending()).toBe(true);
  });
});
