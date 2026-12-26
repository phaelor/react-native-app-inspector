import {
  replayMarks,
  replaySourceFromState,
  sessionBounds,
  sessionSource,
  stateAt,
} from '../src/core/stateAt';
import { AppInspector } from '../src/core';
import { InspectorStore } from '../src/core/store';
import {
  TRACKS,
  TRACK_LIST,
  type Track,
  type TrackData,
  type TrackKey,
} from '../src/core/tracks';
import type {
  NetworkLogEntry,
  PerformanceSample,
  SocketLogEntry,
  TimelineEvent,
} from '../src/core/types';
import {
  parseSession,
  serializeSession,
} from '../src/modules/persistence/format';
import { Timeline } from '../src/modules/timeline';

const ALL_MODULES = {
  performance: true,
  network: true,
  logs: true,
  slowScreens: true,
};

function ev(
  id: string,
  timestamp: number,
  patch: Partial<TimelineEvent> = {},
): TimelineEvent {
  return {
    id,
    type: 'lifecycle',
    label: id,
    timestamp,
    sinceStartMs: timestamp,
    severity: 'info',
    ...patch,
  };
}

function sm(
  timestamp: number,
  patch: Partial<PerformanceSample> = {},
): PerformanceSample {
  return {
    timestamp,
    jsFps: 60,
    uiFps: 60,
    jankyFrames: 0,
    longestFrameMs: 16,
    ...patch,
  };
}

function rq(
  id: string,
  startedAt: number,
  durationMs?: number,
  patch: Partial<NetworkLogEntry> = {},
): NetworkLogEntry {
  return {
    id,
    method: 'GET',
    url: `https://api.example.com/${id}`,
    startedAt,
    durationMs,
    status: 200,
    ...patch,
  };
}

function data(patch: Partial<TrackData> = {}): TrackData {
  return {
    timeline: [],
    performance: [],
    network: [],
    logs: [],
    pushes: [],
    sockets: [],
    ...patch,
  };
}

const ids = (list: ReadonlyArray<{ id: string }>) => list.map((e) => e.id);

describe('stateAt: empty and absent', () => {
  it('answers an empty source with empty slices', () => {
    const result = stateAt(1000, data());
    expect(result.state).toEqual({
      timeline: [],
      performance: [],
      network: [],
      logs: [],
      pushes: [],
      sockets: [],
    });
    expect(result.inFlightIds.size).toBe(0);
    expect(result.screen).toBeNull();
    expect(result.sample).toBeNull();
    expect(sessionBounds(data())).toBeNull();
  });

  it('handles each slice alone', () => {
    const only = (patch: Partial<TrackData>) => stateAt(500, data(patch));
    expect(only({ timeline: [ev('a', 100)] }).state.timeline).toHaveLength(1);
    expect(only({ performance: [sm(100)] }).state.performance).toHaveLength(1);
    expect(only({ network: [rq('n', 50, 50)] }).state.network).toHaveLength(1);
    expect(only({ performance: [sm(100)] }).state.timeline).toEqual([]);
  });
});

describe('stateAt: prefix semantics', () => {
  const events = [ev('a', 100), ev('b', 200), ev('c', 200), ev('d', 300)];

  it('returns the entries that had joined by t, bound inclusive', () => {
    const at = (t: number) =>
      ids(stateAt(t, data({ timeline: events })).state.timeline);
    expect(at(50)).toEqual([]);
    expect(at(99)).toEqual([]);
    expect(at(100)).toEqual(['a']);
    expect(at(150)).toEqual(['a']);
    expect(at(199)).toEqual(['a']);
    expect(at(200)).toEqual(['a', 'b', 'c']);
    expect(at(299)).toEqual(['a', 'b', 'c']);
    expect(at(300)).toEqual(['a', 'b', 'c', 'd']);
    expect(at(10_000)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('never clamps t', () => {
    expect(stateAt(-5, data({ timeline: events })).t).toBe(-5);
    expect(stateAt(Number.MAX_SAFE_INTEGER, data()).t).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });

  it('keeps recorded order and loses nothing across a backward clock step', () => {
    const stepped = [ev('a', 100), ev('b', 300), ev('c', 200), ev('d', 400)];
    const at = (t: number) =>
      ids(stateAt(t, data({ timeline: stepped })).state.timeline);
    expect(at(250)).toEqual(['a']);
    // c was recorded after b: it cannot be shown before b is.
    expect(at(300)).toEqual(['a', 'b', 'c']);
    expect(at(400)).toEqual(['a', 'b', 'c', 'd']);

    const samples = [sm(1000), sm(3000), sm(2000), sm(4000)];
    const perf = (t: number) =>
      stateAt(t, data({ performance: samples })).state.performance.map(
        (s) => s.timestamp,
      );
    expect(perf(2500)).toEqual([1000]);
    expect(perf(3000)).toEqual([1000, 3000, 2000]);
    expect(perf(4000)).toHaveLength(4);
  });
});

describe('stateAt: performance sample', () => {
  const samples = [sm(1000), sm(2000), sm(10_000)];

  it('is the last sample at or before t', () => {
    const at = (t: number) => stateAt(t, data({ performance: samples })).sample;
    expect(at(1000)).toBe(samples[0]);
    expect(at(2500)).toBe(samples[1]);
    expect(at(10_000)).toBe(samples[2]);
  });

  it('is null before the first sample and when the last one is stale', () => {
    const at = (t: number) => stateAt(t, data({ performance: samples })).sample;
    expect(at(999)).toBeNull();
    expect(at(5000)).toBe(samples[1]);
    expect(at(5001)).toBeNull();
    expect(at(9999)).toBeNull();
  });

  it('reports gaps of more than three seconds between samples', () => {
    expect(sessionBounds(data({ performance: samples }))?.perfGaps).toEqual([
      [2000, 10_000],
    ]);
    expect(
      sessionBounds(data({ performance: [sm(0), sm(3000), sm(6000)] }))
        ?.perfGaps,
    ).toEqual([]);
  });

  it('hands out gaps that cannot corrupt the next answer', () => {
    const source = data({ performance: samples });
    sessionBounds(source)?.perfGaps.push([1, 2]);
    expect(sessionBounds(source)?.perfGaps).toEqual([[2000, 10_000]]);
  });
});

describe('stateAt: network', () => {
  it('lists a request from its completion, not its start', () => {
    const source = data({ network: [rq('a', 1000, 500)] });
    const at = (t: number) => ids(stateAt(t, source).state.network);
    expect(at(1499)).toEqual([]);
    expect(at(1500)).toEqual(['a']);
    expect(stateAt(1499, source).inFlightIds).toEqual(new Set(['a']));
    expect(stateAt(1500, source).inFlightIds.size).toBe(0);
    expect(stateAt(999, source).inFlightIds.size).toBe(0);
    expect(stateAt(1000, source).inFlightIds).toEqual(new Set(['a']));
  });

  it('treats a missing or negative duration as complete at the start', () => {
    const source = data({
      network: [rq('none', 100), rq('negative', 200, -50)],
    });
    expect(ids(stateAt(100, source).state.network)).toEqual(['none']);
    // A negative duration must not move the completion before the start.
    expect(ids(stateAt(199, source).state.network)).toEqual(['none']);
    expect(ids(stateAt(200, source).state.network)).toEqual([
      'none',
      'negative',
    ]);
  });

  it('is not pinned by a request whose stamp is not a number', () => {
    const source = data({
      network: [rq('a', 100, 10), rq('bad', NaN, 10), rq('c', 300, 10)],
    });
    expect(ids(stateAt(Infinity, source).state.network)).toEqual([
      'a',
      'bad',
      'c',
    ]);
    expect(stateAt(Infinity, source).state.network).toBe(source.network);
    expect(ids(stateAt(150, source).state.network)).toEqual(['a', 'bad']);
    expect(sessionBounds(source)?.perTrack.network).toEqual([110, 310]);
  });

  it('keeps the bounds finite when the first request has no usable stamp', () => {
    const source = data({
      network: [rq('bad', NaN, 10), rq('big', 1e308, 1e308), rq('c', 300, 10)],
    });
    expect(sessionBounds(source)).toMatchObject({
      start: 310,
      end: 310,
      perTrack: { network: [310, 310] },
    });
    expect(sessionBounds(data({ network: [rq('bad', NaN, 10)] }))).toBeNull();
  });

  it('shows overlapping requests as in flight until they finish', () => {
    const source = data({
      network: [rq('b', 150, 50), rq('a', 100, 300), rq('c', 160, 400)],
    });
    // Recorded in completion order: b at 200, a at 400, c at 560.
    const at = (t: number) => {
      const result = stateAt(t, source);
      return [ids(result.state.network), [...result.inFlightIds].sort()];
    };
    expect(at(90)).toEqual([[], []]);
    expect(at(120)).toEqual([[], ['a']]);
    expect(at(170)).toEqual([[], ['a', 'b', 'c']]);
    expect(at(250)).toEqual([['b'], ['a', 'c']]);
    expect(at(450)).toEqual([['b', 'a'], ['c']]);
    expect(at(560)).toEqual([['b', 'a', 'c'], []]);
  });

  it('keeps an out-of-order delivery behind the entry recorded before it', () => {
    const source = data({
      network: [rq('slow', 0, 1000), rq('quick', 100, 50)],
    });
    const result = stateAt(300, source);
    expect(result.state.network).toEqual([]);
    expect(result.inFlightIds).toEqual(new Set(['slow', 'quick']));
    expect(ids(stateAt(1000, source).state.network)).toEqual(['slow', 'quick']);
  });

  it('keeps failed requests among the completed ones', () => {
    const failed = rq('failed', 100, 20, { status: undefined });
    expect(stateAt(120, data({ network: [failed] })).state.network).toEqual([
      failed,
    ]);
  });

  it('works on fractional iOS stamps and integer Android stamps alike', () => {
    const ios = data({ network: [rq('i', 1000.25, 100.5)] });
    expect(stateAt(1100.74, ios).state.network).toHaveLength(0);
    expect(stateAt(1100.75, ios).state.network).toHaveLength(1);
    const android = data({ network: [rq('a', 1000, 100)] });
    expect(stateAt(1099, android).state.network).toHaveLength(0);
    expect(stateAt(1100, android).state.network).toHaveLength(1);
  });

  it('never lists a request both as complete and in flight', () => {
    const source = data({
      network: [
        rq('a', 0, 100),
        rq('b', 50, 400),
        rq('c', 60, 30),
        rq('d', 300, 10),
      ],
    });
    for (let t = -10; t <= 600; t += 7) {
      const { state, inFlightIds } = stateAt(t, source);
      for (const entry of state.network) {
        expect(inFlightIds.has(entry.id)).toBe(false);
      }
    }
  });

  it('reuses the in-flight set while its members do not change', () => {
    const source = data({ network: [rq('a', 100, 1000)] });
    expect(stateAt(200, source).inFlightIds).toBe(
      stateAt(300, source).inFlightIds,
    );
  });
});

describe('stateAt: screen', () => {
  it('follows navigation and ignores interactions', () => {
    const events = [
      ev('home', 100, { type: 'navigation', screen: 'Home' }),
      ev('tap', 150, { type: 'action', screen: 'Home' }),
      ev('go', 200, { type: 'navigation', screen: 'Details' }),
      // Stamped at the end of the tap, carrying the screen it began on.
      ev('press', 250, { type: 'interaction', screen: 'Home' }),
    ];
    const at = (t: number) => stateAt(t, data({ timeline: events })).screen;
    expect(at(99)).toBeNull();
    expect(at(120)).toBe('Home');
    expect(at(220)).toBe('Details');
    expect(at(260)).toBe('Details');
  });

  it('falls back to the screen of the last sample after eviction', () => {
    const source = data({
      timeline: [ev('late', 5000, { type: 'interaction', screen: 'Cart' })],
      performance: [sm(1000, { screen: 'Home' }), sm(2000, { screen: 'Cart' })],
    });
    expect(stateAt(2500, source).screen).toBe('Cart');
    expect(stateAt(1500, source).screen).toBe('Home');
    expect(stateAt(500, source).screen).toBeNull();
  });

  it('keeps the last screen across a stale sample', () => {
    const source = data({ performance: [sm(1000, { screen: 'Home' })] });
    const result = stateAt(60_000, source);
    expect(result.sample).toBeNull();
    expect(result.screen).toBe('Home');
  });
});

describe('stateAt: oracles', () => {
  it('returns the source arrays themselves from the last key on', () => {
    const source = data({
      timeline: [ev('a', 100), ev('b', 200)],
      performance: [sm(150)],
      network: [rq('n', 100, 50)],
    });
    const result = stateAt(200, source);
    expect(result.state.timeline).toBe(source.timeline);
    expect(result.state.performance).toBe(source.performance);
    expect(result.state.network).toBe(source.network);
    expect(result.inFlightIds.size).toBe(0);
    expect(stateAt(9e9, source).state.timeline).toBe(source.timeline);
  });

  it('matches store snapshots, restricted to what the ring buffers kept', () => {
    let clock = 0;
    const store = new InspectorStore(4);
    const timeline = new Timeline({
      now: () => clock,
      maxEvents: 5,
      idFactory: (() => {
        let n = 0;
        return () => `x${n++}`;
      })(),
      onChange: (events) => store.setTimeline(events),
    });
    const snapshots: Array<{
      t: number;
      state: ReturnType<typeof store.getState>;
    }> = [];
    for (let i = 1; i <= 14; i++) {
      clock = i * 400;
      if (i % 3 === 0) {
        timeline.trackNavigation(`S${i}`);
      }
      timeline.trackAction(`a${i}`);
      if (i % 2 === 0) {
        store.pushPerformance(sm(clock, { screen: `S${i}` }));
      }
      if (i % 4 === 0) {
        store.pushNetwork(rq(`n${i}`, clock - 150, 150));
      }
      snapshots.push({ t: clock, state: store.getState() });
    }
    const final = store.getState();
    const source = data({
      timeline: final.timeline,
      performance: final.performance,
      network: final.network,
    });
    const kept = <T extends { id: string }>(list: T[], of: T[]) => {
      const keep = new Set(ids(of));
      return list.filter((entry) => keep.has(entry.id));
    };

    let compared = 0;
    for (const snapshot of snapshots) {
      const result = stateAt(snapshot.t, source).state;
      expect(result.timeline).toEqual(
        kept(snapshot.state.timeline, final.timeline),
      );
      expect(result.network).toEqual(
        kept(snapshot.state.network, final.network),
      );
      const finalStamps = new Set(final.performance.map((s) => s.timestamp));
      expect(result.performance).toEqual(
        snapshot.state.performance.filter((s) => finalStamps.has(s.timestamp)),
      );
      compared += result.timeline.length + result.performance.length;
    }
    expect(compared).toBeGreaterThan(20);
    expect(final.timeline.length).toBeLessThan(14);
  });
});

describe('stateAt: stability and cost', () => {
  afterEach(() => jest.restoreAllMocks());

  const source = () =>
    data({
      timeline: [ev('a', 100), ev('b', 200), ev('c', 300)],
      performance: [sm(100), sm(200)],
      network: [rq('n', 100, 150)],
    });

  it('returns the same arrays while the cursor does not move', () => {
    const s = source();
    const first = stateAt(150, s).state;
    const second = stateAt(180, s).state;
    expect(second.timeline).toBe(first.timeline);
    expect(second.performance).toBe(first.performance);
    expect(second.network).toBe(first.network);
    expect(stateAt(250, s).state.timeline).not.toBe(first.timeline);
  });

  it('does not rebuild an index for a new wrapper around the same arrays', () => {
    const s = source();
    stateAt(150, s);
    const timelineEnd = jest.spyOn(TRACKS.timeline, 'end');
    const networkEnd = jest.spyOn(TRACKS.network, 'end');
    stateAt(250, { ...s });
    expect(timelineEnd).not.toHaveBeenCalled();
    expect(networkEnd).not.toHaveBeenCalled();
  });

  it('rebuilds only the index of a replaced slice', () => {
    const s = source();
    stateAt(150, s);
    const timelineEnd = jest.spyOn(TRACKS.timeline, 'end');
    const perfEnd = jest.spyOn(TRACKS.performance, 'end');
    const networkEnd = jest.spyOn(TRACKS.network, 'end');
    stateAt(150, { ...s, network: [...s.network, rq('m', 120, 10)] });
    expect(networkEnd).toHaveBeenCalledTimes(2);
    expect(timelineEnd).not.toHaveBeenCalled();
    expect(perfEnd).not.toHaveBeenCalled();
  });

  it('does not change its input', () => {
    const s = source();
    const before = JSON.stringify(s);
    stateAt(150, s);
    sessionBounds(s);
    replayMarks(s);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('sessionSource', () => {
  const input = {
    session: 'previous-run',
    startedAt: 900,
    events: [
      ev('nav', 1000, { type: 'navigation', screen: 'Home' }),
      ev('boom', 1500, {
        type: 'error',
        severity: 'error',
        data: { fatal: true },
      }),
    ],
    performance: [sm(1200, { screen: 'Home' })],
    network: [rq('n', 1000, 100)],
  };
  const meta = { savedAt: 2000, reason: 'fatal' } as const;

  it('describes a version 2 session', () => {
    const parsed = parseSession(serializeSession(input, meta));
    if (!parsed) {
      throw new Error('session did not parse');
    }
    const { data: replay, descriptor } = sessionSource(parsed);
    expect(replay.timeline).toBe(parsed.events);
    expect(replay.performance).toBe(parsed.performance);
    expect(descriptor).toMatchObject({
      origin: 'previous',
      startedAt: 900,
      t0: 900,
      t1: 2000,
      savedAt: 2000,
      reason: 'fatal',
      crash: { at: 1500, message: 'boom' },
      present: { timeline: true, performance: true, network: true },
    });
    expect(stateAt(1100, replay).screen).toBe('Home');
  });

  it('marks the slices a 0.3.x save never had as absent, not empty', () => {
    const v1 = JSON.stringify({
      savedAt: 2000,
      session: 'old',
      startedAt: 900,
      events: input.events,
    });
    const parsed = parseSession(v1);
    if (!parsed) {
      throw new Error('session did not parse');
    }
    const { data: replay, descriptor } = sessionSource(parsed);
    expect(descriptor.present).toEqual({
      timeline: true,
      performance: false,
      network: false,
      logs: false,
      pushes: false,
      sockets: false,
      screens: false,
      startup: false,
      device: false,
    });
    expect(replay.performance).toEqual([]);
    expect(stateAt(2000, replay).state.timeline).toHaveLength(2);

    const saved = parseSession(
      serializeSession({ ...input, performance: [], network: [] }, meta),
    );
    expect(saved && sessionSource(saved).descriptor.present).toMatchObject({
      performance: true,
      network: true,
    });
  });

  it('reports no crash for a session without a fatal error', () => {
    const parsed = parseSession(
      serializeSession(
        { ...input, events: [input.events[0] as TimelineEvent] },
        meta,
      ),
    );
    expect(parsed && sessionSource(parsed).descriptor.crash).toBeNull();
  });

  it('describes the live state frozen at a moment', () => {
    const store = new InspectorStore();
    store.setTimeline([ev('a', 1000)]);
    store.pushPerformance(sm(1100));
    const { descriptor } = replaySourceFromState(
      store.getState(),
      800,
      1500,
      ALL_MODULES,
    );
    expect(descriptor).toMatchObject({
      origin: 'live',
      startedAt: 800,
      t0: 800,
      t1: 1500,
      crash: null,
    });
    expect(descriptor.savedAt).toBeUndefined();
    expect(descriptor.present).toEqual({
      timeline: true,
      performance: true,
      network: true,
      logs: true,
      pushes: true,
      sockets: true,
      screens: true,
      startup: true,
      device: false,
    });
    store.setDevice({
      os: 'ios',
      osVersion: '17',
      appVersion: '1',
      buildNumber: '1',
      deviceModel: 'x',
      isEmulator: true,
    });
    expect(
      replaySourceFromState(store.getState(), 800, 1500, ALL_MODULES).descriptor
        .present.device,
    ).toBe(true);
  });

  it('starts the axis at an entry older than the session start', () => {
    const store = new InspectorStore();
    store.setTimeline([ev('a', 500), ev('b', 1000)]);
    const live = replaySourceFromState(
      store.getState(),
      800,
      1500,
      ALL_MODULES,
    );
    expect(live.descriptor.t0).toBe(500);
  });

  it('reports the screens, startup and device a session carried', () => {
    const parsed = parseSession(
      serializeSession(
        {
          ...input,
          screens: [],
          startup: { marks: [] },
          device: {
            os: 'ios',
            osVersion: '17',
            appVersion: '1',
            buildNumber: '1',
            deviceModel: 'x',
            isEmulator: true,
          },
        },
        meta,
      ),
    );
    expect(parsed && sessionSource(parsed).descriptor.present).toEqual({
      timeline: true,
      performance: true,
      network: true,
      logs: false,
      pushes: false,
      sockets: false,
      screens: true,
      startup: true,
      device: true,
    });
  });

  describe('crash', () => {
    const soft = ev('soft', 1000, { type: 'error', severity: 'error' });
    const first = ev('f1', 1100, {
      type: 'error',
      severity: 'error',
      label: 'first fatal',
      data: { fatal: true },
    });
    const second = ev('f2', 1200, {
      type: 'error',
      severity: 'error',
      label: 'second fatal',
      data: { fatal: true },
    });

    it('is the first fatal error, not a soft one or a later fatal', () => {
      const events = [soft, first, second];
      const parsed = parseSession(serializeSession({ ...input, events }, meta));
      expect(parsed && sessionSource(parsed).descriptor.crash).toEqual({
        at: 1100,
        message: 'first fatal',
      });

      const store = new InspectorStore();
      store.setTimeline(events);
      expect(
        replaySourceFromState(store.getState(), 900, 2000, ALL_MODULES)
          .descriptor.crash,
      ).toEqual({ at: 1100, message: 'first fatal' });
    });

    it('is none when the fatal event has no usable stamp', () => {
      const store = new InspectorStore();
      store.setTimeline([
        ev('boom', Number.NaN, {
          type: 'error',
          severity: 'error',
          data: { fatal: true },
        }),
      ]);
      expect(
        replaySourceFromState(store.getState(), 900, 2000, ALL_MODULES)
          .descriptor.crash,
      ).toBeNull();
    });

    it('is the moment the event joins the timeline after a clock step', () => {
      const stepped = [
        ev('a', 10_000),
        ev('boom', 9000, {
          type: 'error',
          severity: 'error',
          data: { fatal: true },
        }),
      ];
      const parsed = parseSession(
        serializeSession(
          { ...input, events: stepped },
          { ...meta, savedAt: 12_000 },
        ),
      );
      if (!parsed) {
        throw new Error('session did not parse');
      }
      const { data: replay, descriptor } = sessionSource(parsed);
      expect(descriptor.crash?.at).toBe(replayMarks(replay).crashes[0]);
      expect(
        ids(stateAt(descriptor.crash?.at ?? 0, replay).state.timeline),
      ).toEqual(['a', 'boom']);
    });
  });
});

describe('replay of the live controller', () => {
  beforeEach(() => AppInspector.clear());
  afterEach(() => {
    AppInspector.stop();
    AppInspector.configure();
  });

  it('marks a module that is off as absent on the live path, as saved', async () => {
    const memory = new Map<string, string>();
    AppInspector.configure({
      storage: {
        getItem: (k) => Promise.resolve(memory.get(k) ?? null),
        setItem: (k, v) => {
          memory.set(k, v);
          return Promise.resolve();
        },
        removeItem: (k) => {
          memory.delete(k);
          return Promise.resolve();
        },
      },
      modules: { network: false },
    });
    AppInspector.trackNavigation('Home');
    await AppInspector.persist();
    const modules = { ...ALL_MODULES, network: false };
    const live = replaySourceFromState(
      AppInspector.getState(),
      0,
      Date.now(),
      modules,
    );
    const saved = parseSession([...memory.values()][0] as string);
    if (!saved) {
      throw new Error('session did not parse');
    }
    expect(live.descriptor.present.network).toBe(false);
    expect(
      replaySourceFromState(AppInspector.getState(), 0, Date.now(), {
        performance: false,
        network: true,
        logs: false,
        slowScreens: false,
      }).descriptor.present,
    ).toMatchObject({
      performance: false,
      network: true,
      logs: false,
      screens: false,
    });
    expect(live.descriptor.present).toEqual(
      sessionSource(saved).descriptor.present,
    );
  });

  it('keeps a manual request with no duration from hiding later ones', () => {
    AppInspector.configure();
    const url = 'https://api.example.com/x';
    for (const durationMs of [10, undefined, 20, 30]) {
      AppInspector.trackNetwork({
        method: 'GET',
        url,
        durationMs: durationMs as number,
      });
    }
    const { network } = AppInspector.getState();
    expect(network).toHaveLength(4);
    expect(network.every((n) => Number.isFinite(n.startedAt))).toBe(true);
    const source = data({ network });
    expect(stateAt(Infinity, source).state.network).toBe(network);
  });
});

describe('sessionBounds', () => {
  it('spans every track and reports each one', () => {
    const bounds = sessionBounds(
      data({
        timeline: [ev('a', 500), ev('b', 900)],
        performance: [sm(700)],
        network: [rq('n', 300, 100)],
      }),
    );
    expect(bounds).toEqual({
      start: 400,
      end: 900,
      perTrack: {
        timeline: [500, 900],
        performance: [700, 700],
        network: [400, 400],
      },
      perfGaps: [],
    });
  });

  it('leaves out an empty track', () => {
    const bounds = sessionBounds(data({ performance: [sm(10)] }));
    expect(Object.keys(bounds?.perTrack ?? {})).toEqual(['performance']);
  });
});

describe('replayMarks', () => {
  it('derives every mark from the timeline, not from the samples', () => {
    const marks = replayMarks(
      data({
        timeline: [
          ev('nav', 100, { type: 'navigation', severity: 'info' }),
          ev('slow', 200, { type: 'render', severity: 'error' }),
          ev('warn', 250, { type: 'render', severity: 'warn' }),
          ev('crash', 300, {
            type: 'error',
            severity: 'error',
            data: { fatal: true },
          }),
          ev('soft', 320, { type: 'error', severity: 'error' }),
          ev('same', 300),
        ],
        performance: [sm(200), sm(1000)],
        network: [rq('n', 5000, 100, { status: 500 })],
      }),
    );
    expect(marks.problems).toEqual([200, 300, 320]);
    expect(marks.crashes).toEqual([300]);
    expect(marks.screens).toEqual([100]);
    expect(marks.steps).toEqual([100, 200, 250, 300, 320]);
  });

  it('leaves out a track whose stamps are all unusable', () => {
    const marks = replayMarks(
      data({
        timeline: [
          ev('a', Number.NaN, { type: 'navigation', severity: 'error' }),
          ev('b', Number.NaN, {
            type: 'error',
            severity: 'error',
            data: { fatal: true },
          }),
        ],
        performance: [sm(Number.NaN)],
      }),
    );
    expect(marks).toEqual({
      problems: [],
      crashes: [],
      screens: [],
      steps: [],
    });
  });

  it('is empty for an empty source', () => {
    expect(replayMarks(data())).toEqual({
      problems: [],
      crashes: [],
      screens: [],
      steps: [],
    });
  });

  it('keeps marks in recorded order across a clock step', () => {
    const marks = replayMarks(
      data({
        timeline: [
          ev('a', 100),
          ev('b', 300, { severity: 'error' }),
          ev('c', 200, { severity: 'error' }),
        ],
      }),
    );
    expect(marks.problems).toEqual([300, 300]);
    expect(marks.steps).toEqual([100, 300]);
  });
});

describe('the track registry', () => {
  interface ExtraLine {
    id: string;
    at: number;
  }
  const extra: Track<ExtraLine> = {
    key: 'extra' as TrackKey,
    field: 'events',
    time: (line) => line.at,
    end: (line) => line.at,
    cap: 10,
    maxEntryChars: 100,
    weight: 1,
    sanitize: () => null,
    encode: () => null,
  };

  it('replays a track added as one registry row', () => {
    const list: Track<unknown>[] = [...TRACK_LIST];
    const registry = TRACK_LIST as Track<unknown>[];
    registry.push(extra as Track<unknown>);
    try {
      const withExtra = {
        ...data({ performance: [sm(1000)] }),
        extra: [
          { id: 'l1', at: 100 },
          { id: 'l2', at: 400 },
        ],
      };
      const source: TrackData = withExtra;
      const result = stateAt(200, source);
      expect(Reflect.get(result.state, 'extra')).toEqual([
        { id: 'l1', at: 100 },
      ]);
      expect(Reflect.get(stateAt(400, source).state, 'extra')).toBe(
        withExtra.extra,
      );
      expect(sessionBounds(source)?.perTrack).toMatchObject({
        extra: [100, 400],
      });
      expect(sessionBounds(source)?.start).toBe(100);
      expect(replayMarks(source).steps).toEqual([]);
    } finally {
      registry.splice(0, registry.length, ...list);
    }
    expect(Reflect.get(stateAt(200, data()).state, 'extra')).toBeUndefined();
  });

  it('returns the same list for a track the source does not have', () => {
    const list: Track<unknown>[] = [...TRACK_LIST];
    const registry = TRACK_LIST as Track<unknown>[];
    registry.push(extra as Track<unknown>);
    try {
      const source = data({ timeline: [ev('a', 10), ev('b', 20)] });
      const first = Reflect.get(stateAt(10, source).state, 'extra');
      expect(Reflect.get(stateAt(20, source).state, 'extra')).toBe(first);
    } finally {
      registry.splice(0, registry.length, ...list);
    }
  });
});

describe('purity', () => {
  it('builds no Timeline while parsing a session and replaying it', () => {
    jest.isolateModules(() => {
      jest.doMock('../src/modules/timeline', () => ({
        Timeline: class {
          constructor() {
            throw new Error('replay must not construct a Timeline');
          }
        },
      }));
      const format: typeof import('../src/modules/persistence/format') =
        jest.requireActual('../src/modules/persistence/format');
      const replay: typeof import('../src/core/stateAt') = jest.requireActual(
        '../src/core/stateAt',
      );
      const parsed = format.parseSession(
        format.serializeSession(
          { session: 's', startedAt: 1, events: [ev('a', 5)] },
          { savedAt: 10, reason: 'background' },
        ),
      );
      if (!parsed) {
        throw new Error('session did not parse');
      }
      const { data: source } = replay.sessionSource(parsed);
      replay.stateAt(5, source);
      replay.sessionBounds(source);
      replay.replayMarks(source);
      expect(source.timeline).toHaveLength(1);
    });
  });

  it('imports neither the timeline module, React nor React Native', () => {
    jest.isolateModules(() => {
      const refuse = (name: string) => () => {
        throw new Error(`stateAt must not import ${name}`);
      };
      jest.doMock('../src/modules/timeline', refuse('the timeline module'));
      jest.doMock('react-native', refuse('react-native'));
      jest.doMock('react', refuse('react'));
      expect(() => require('../src/core/stateAt')).not.toThrow();
    });
  });
});

describe('stateAt: sockets', () => {
  const socket = (patch: Partial<SocketLogEntry>): SocketLogEntry => ({
    id: 'a',
    seq: 1,
    url: 'wss://api.example.com/live',
    state: 'closed',
    firstSeenAt: 100,
    openedAt: 100,
    closedAt: 500,
    closeCode: 1000,
    sentCount: 2,
    receivedCount: 0,
    sentBytes: 2,
    receivedBytes: 0,
    dropped: 0,
    frames: [],
    ...patch,
  });
  const source = data({
    sockets: [
      socket({}),
      socket({ id: 'b', openedAt: undefined, firstSeenAt: 400 }),
    ],
  });
  const at = (t: number) => stateAt(t, source).state.sockets ?? [];

  it('joins a connection at its start and reopens one closed later', () => {
    expect(at(99)).toEqual([]);
    expect(ids(at(300))).toEqual(['a']);
    expect(at(300)[0]).toMatchObject({ state: 'open' });
    expect(at(300)[0]).not.toHaveProperty('closeCode');
    expect(ids(at(450))).toEqual(['a', 'b']);
  });

  it('keeps the list identity while nothing changes', () => {
    expect(at(200)).toBe(at(300));
    expect(at(500)).toBe(source.sockets);
  });
});
