import { act, renderHook } from '@testing-library/react-native';
import { AppInspector } from '../src/core';
import type { InspectorState } from '../src/core';
import { InspectorStore } from '../src/core/store';
import type {
  NetworkLogEntry,
  PerformanceSample,
  TimelineEvent,
} from '../src/core/types';
import type { ParsedSession } from '../src/modules/persistence';
import { usePreviousSession } from '../src/ui/usePreviousSession';
import { useReplay } from '../src/ui/replay/useReplay';
import {
  resetController,
  seedPreviousSession,
} from './helpers/previousSession';

const NOW = Date.now();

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
    sinceStartMs: timestamp - NOW,
    severity: 'info',
    ...patch,
  };
}

function sm(timestamp: number): PerformanceSample {
  return {
    timestamp,
    jsFps: 60,
    uiFps: 60,
    jankyFrames: 0,
    longestFrameMs: 16,
  };
}

function rq(
  id: string,
  startedAt: number,
  durationMs?: number,
): NetworkLogEntry {
  return {
    id,
    method: 'GET',
    url: `https://api.example.com/${id}`,
    startedAt,
    durationMs,
    status: 200,
  };
}

function liveState(patch: Partial<InspectorState> = {}): InspectorState {
  return { ...new InspectorStore().getState(), ...patch };
}

// Top level: runs after Testing Library has unmounted the hooks, so the reset
// does not push status changes into mounted components.
afterEach(resetController);

const FATAL = {
  type: 'error',
  severity: 'error',
  data: { fatal: true },
} as const;

describe('useReplay', () => {
  const live = liveState({
    timeline: [ev('a', NOW - 9000), ev('b', NOW - 5000), ev('c', NOW - 1000)],
    performance: [sm(NOW - 8000), sm(NOW - 2000)],
    network: [rq('n1', NOW - 6000, 500)],
  });

  it('is the live state until paused', () => {
    const { result } = renderHook(() => useReplay(live, null));
    expect(result.current.mode).toBe('live');
    expect(result.current.state).toBe(live);
    expect(result.current.replay).toBeNull();
  });

  it('parks a pause at the end, showing the frozen arrays themselves', () => {
    const { result, rerender } = renderHook(
      ({ state }: { state: InspectorState }) => useReplay(state, null),
      { initialProps: { state: live } },
    );
    act(() => result.current.pause());
    expect(result.current.mode).toBe('paused');
    expect(result.current.replay?.t).toBe(result.current.replay?.range.end);
    expect(result.current.state.timeline).toBe(live.timeline);
    expect(result.current.state.performance).toBe(live.performance);
    expect(result.current.state.network).toBe(live.network);

    rerender({ state: liveState({ timeline: [ev('x', NOW)] }) });
    expect(result.current.state.timeline).toBe(live.timeline);
  });

  it('keeps a request that finished after the pause out of "pending"', () => {
    // Completes 840 ms after the pause instant, as a late native stamp does.
    const late = liveState({
      timeline: [ev('a', NOW - 1000)],
      network: [rq('late', NOW, 840)],
    });
    const { result } = renderHook(() => useReplay(late, null));
    act(() => result.current.pause());
    expect(result.current.state.network).toBe(late.network);
    expect(result.current.replay?.at.inFlightIds.size).toBe(0);
  });

  it('scrubs: the committed T picks the prefix of each list', () => {
    const { result } = renderHook(() => useReplay(live, null));
    act(() => result.current.pause());
    act(() => result.current.setT(NOW - 4000));
    expect(result.current.state.timeline.map((e) => e.id)).toEqual(['a', 'b']);
    expect(result.current.state.performance).toHaveLength(1);
    expect(result.current.state.network).toHaveLength(1);
    expect(result.current.replay?.t).toBe(NOW - 4000);

    act(() => result.current.setT(NOW - 5800));
    expect(result.current.state.timeline.map((e) => e.id)).toEqual(['a']);
    expect(result.current.replay?.at.inFlightIds.has('n1')).toBe(true);
  });

  it('clamps T to the range', () => {
    const { result } = renderHook(() => useReplay(live, null));
    act(() => result.current.pause());
    act(() => result.current.setT(-1));
    expect(result.current.replay?.t).toBe(result.current.replay?.range.start);
    act(() => result.current.setT(Infinity));
    expect(result.current.replay?.t).toBe(result.current.replay?.range.end);
  });

  it('is not scrubbable with under a second of data, and with nothing', () => {
    const short = liveState({ timeline: [ev('a', NOW), ev('b', NOW + 400)] });
    const a = renderHook(() => useReplay(short, null));
    act(() => a.result.current.pause());
    expect(a.result.current.replay?.scrubbable).toBe(false);

    const none = renderHook(() => useReplay(liveState(), null));
    act(() => none.result.current.pause());
    expect(none.result.current.replay?.scrubbable).toBe(false);
    expect(none.result.current.replay?.bounds).toBeNull();

    const long = renderHook(() => useReplay(live, null));
    act(() => long.result.current.pause());
    expect(long.result.current.replay?.scrubbable).toBe(true);
  });

  it('goLive drops the view and the T', () => {
    const { result } = renderHook(() => useReplay(live, null));
    act(() => result.current.pause());
    act(() => result.current.setT(NOW - 4000));
    act(() => result.current.goLive());
    expect(result.current.mode).toBe('live');
    expect(result.current.state).toBe(live);
    act(() => result.current.pause());
    expect(result.current.replay?.t).toBe(result.current.replay?.range.end);
  });

  describe('previous session', () => {
    const parsed = (patch: Partial<ParsedSession> = {}): ParsedSession => ({
      version: 2,
      reason: 'fatal',
      savedAt: NOW,
      session: 'previous-run',
      startedAt: NOW - 20_000,
      events: [
        ev('a', NOW - 12_000),
        ev('boom', NOW - 3000, { ...FATAL, label: 'Boom' }),
        ev('late', NOW - 1000),
      ],
      ...patch,
    });

    it('opens at the crash on a state built from the save', () => {
      const session = parsed();
      const { result } = renderHook(() => useReplay(live, session));
      act(() => result.current.openPrevious());
      expect(result.current.mode).toBe('previous');
      expect(result.current.replay?.t).toBe(NOW - 3000);
      expect(result.current.replay?.source.descriptor.origin).toBe('previous');
      expect(result.current.state.timeline.map((e) => e.id)).toEqual([
        'a',
        'boom',
      ]);
      expect(result.current.state).toMatchObject({
        actions: [],
        renders: [],
        device: null,
        startup: { marks: [] },
        screens: [],
        network: [],
        performance: [],
      });
      expect(result.current.openedPrevious).toBe(true);
    });

    it('opens at the last save when nothing crashed', () => {
      const session = parsed({
        events: [ev('a', NOW - 12_000), ev('b', NOW - 3000)],
      });
      const { result } = renderHook(() => useReplay(live, session));
      act(() => result.current.openPrevious());
      expect(result.current.replay?.t).toBe(NOW);
      expect(result.current.state.timeline).toHaveLength(2);
    });

    it('opening it from a pause drops the pause', () => {
      const session = parsed();
      const { result } = renderHook(() => useReplay(live, session));
      act(() => result.current.pause());
      act(() => result.current.openPrevious());
      expect(result.current.mode).toBe('previous');
      act(() => result.current.goLive());
      expect(result.current.mode).toBe('live');
    });

    it('tells the caller when the session changes, not on a plain pause', () => {
      const onSwitch = jest.fn();
      const session = parsed();
      const { result } = renderHook(() => useReplay(live, session, onSwitch));
      act(() => result.current.pause());
      act(() => result.current.goLive());
      expect(onSwitch).not.toHaveBeenCalled();
      act(() => result.current.openPrevious());
      expect(onSwitch).toHaveBeenCalledTimes(1);
      act(() => result.current.goLive());
      expect(onSwitch).toHaveBeenCalledTimes(2);
    });

    it('falls back to live when the saved session goes away', () => {
      const onSwitch = jest.fn();
      const session = parsed();
      const { result, rerender } = renderHook(
        ({ previous }: { previous: ParsedSession | null }) =>
          useReplay(live, previous, onSwitch),
        { initialProps: { previous: session as ParsedSession | null } },
      );
      act(() => result.current.openPrevious());
      onSwitch.mockClear();
      rerender({ previous: null });
      expect(result.current.mode).toBe('live');
      expect(result.current.state).toBe(live);
      expect(onSwitch).toHaveBeenCalledTimes(1);
    });

    it('never touches the live capture', () => {
      const correlate = jest.spyOn(AppInspector, 'correlate');
      const before = AppInspector.getStore().getState();
      const { result } = renderHook(() => useReplay(live, parsed()));
      act(() => result.current.pause());
      act(() => result.current.setT(NOW - 6000));
      act(() => result.current.openPrevious());
      act(() => result.current.setT(NOW - 6000));
      act(() => result.current.goLive());
      expect(correlate).not.toHaveBeenCalled();
      expect(AppInspector.getStore().getState()).toBe(before);
      correlate.mockRestore();
    });
  });
});

describe('usePreviousSession', () => {
  it('is off without storage', () => {
    AppInspector.configure();
    const { result } = renderHook(() => usePreviousSession());
    expect(result.current).toEqual({ status: 'off', session: null });
  });

  it('hands over the parsed session once it is ready', async () => {
    await seedPreviousSession({
      startedAt: 1,
      events: [ev('a', NOW - 5000)],
    });
    const { result } = renderHook(() => usePreviousSession());
    expect(result.current.status).toBe('ready');
    expect(result.current.session?.session).toBe('previous-run');
    expect(result.current.session).toBe(
      AppInspector.getPreviousParsedSession(),
    );
  });

  it('does not ask for the session before it is ready', () => {
    const spy = jest.spyOn(AppInspector, 'getPreviousParsedSession');
    AppInspector.configure();
    renderHook(() => usePreviousSession());
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('follows the status when the session is cleared', async () => {
    await seedPreviousSession({
      startedAt: 1,
      events: [ev('a', NOW - 5000)],
    });
    const { result } = renderHook(() => usePreviousSession());
    expect(result.current.status).toBe('ready');
    act(() => AppInspector.clear());
    expect(result.current).toEqual({ status: 'none', session: null });
  });
});
