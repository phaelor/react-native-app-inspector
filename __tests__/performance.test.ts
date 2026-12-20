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
