import { AppInspector, NETWORK_ENTRY_ID_KEY } from '../src/core';
import { exportSession } from '../src/export';
import {
  parseSession,
  serializeSession,
} from '../src/modules/persistence/format';
import type {
  NativeNetworkEvent,
  PersistenceAdapter,
  TimelineEvent,
} from '../src/core/types';
import type { NativeMetricsProvider } from '../src/core';

const URL = 'https://api.example.com/users';

function nativeCapture(): {
  send: (event: Partial<NativeNetworkEvent>) => void;
} {
  let onEntry: ((event: NativeNetworkEvent) => void) | undefined;
  AppInspector.setNativeMetricsProvider({
    isAvailable: () => false,
    supportsNetworkCapture: () => true,
    startNetworkCapture: (listener: (event: NativeNetworkEvent) => void) => {
      onEntry = listener;
    },
    stopNetworkCapture: () => {},
    stop: () => {},
  } as unknown as NativeMetricsProvider);
  return {
    send: (event) =>
      onEntry?.({
        method: 'GET',
        url: URL,
        status: 200,
        startedAt: Date.now(),
        durationMs: 10,
        ...event,
      }),
  };
}

const state = () => AppInspector.getState();
const networkEvents = (events: readonly TimelineEvent[] = state().timeline) =>
  events.filter((event) => event.type === 'network');
const linkedIds = (events?: readonly TimelineEvent[]) =>
  networkEvents(events).map((event) => event.data?.[NETWORK_ENTRY_ID_KEY]);
const entryIds = () => state().network.map((entry) => entry.id);

function save() {
  const { timeline, network } = state();
  return parseSession(
    serializeSession(
      { session: 's', startedAt: 1, events: timeline, network },
      { savedAt: Date.now(), reason: 'manual' },
    ),
  )!;
}

function fill(): void {
  AppInspector.trackNetwork({ method: 'GET', url: URL, durationMs: 5 });
  AppInspector.trackError('boom');
  AppInspector.trackNavigation('Home');
  AppInspector.getTimeline().trackInteraction('Pay', 120);
  console.log('line');
  AppInspector.notifyAppState('inactive');
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  AppInspector.configure();
  AppInspector.stop();
  AppInspector.clear();
});

afterEach(() => {
  AppInspector.stop();
  AppInspector.setNativeMetricsProvider(null);
  AppInspector.configure();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('network entry id on the timeline event', () => {
  it('links manual, failed and GraphQL requests to their entry', () => {
    const native = nativeCapture();
    AppInspector.start();
    AppInspector.trackNetwork({ method: 'GET', url: URL, durationMs: 5 });
    native.send({});
    native.send({ status: 0 });
    native.send({
      method: 'POST',
      requestBody: JSON.stringify({ query: 'query Me { me { id } }' }),
      responseBody: JSON.stringify({ errors: [{ message: 'no' }] }),
    });

    expect(state().network[3]?.graphql?.name).toBe('Me');
    expect(linkedIds()).toEqual(entryIds());
    expect(new Set(entryIds()).size).toBe(4);
  });

  it('links a request captured through XMLHttpRequest', () => {
    class FakeXhr {
      status = 200;
      responseType = '';
      responseText = '';
      private done = () => {};
      open(): void {}
      send(): void {
        this.done();
      }
      addEventListener(_type: string, listener: () => void): void {
        this.done = listener;
      }
      getAllResponseHeaders(): string {
        return '';
      }
    }
    const scope = globalThis as { XMLHttpRequest?: unknown };
    const original = scope.XMLHttpRequest;
    scope.XMLHttpRequest = FakeXhr;
    try {
      AppInspector.start();
      const xhr = new FakeXhr() as unknown as XMLHttpRequest;
      xhr.open('GET', URL);
      xhr.send();
      AppInspector.stop();
    } finally {
      scope.XMLHttpRequest = original;
    }

    expect(entryIds()).toHaveLength(1);
    expect(linkedIds()).toEqual(entryIds());
  });

  it('survives a save, a long request included, and the export', () => {
    AppInspector.trackNetwork({ method: 'GET', url: URL, durationMs: 5 });
    AppInspector.trackNetwork({
      method: 'GET',
      url: `https://api.example.com/${'a/'.repeat(1500)}`,
      durationMs: 5,
    });
    const saved = save();

    expect(saved.events[1]?.data?.truncated).toBe(true);
    expect(linkedIds(saved.events)).toEqual(entryIds());
    expect(saved.network?.map((entry) => entry.id)).toEqual(entryIds());
    const exported = JSON.parse(exportSession(saved));
    expect(linkedIds(exported.timeline)).toEqual(entryIds());
  });

  it('adds no id to an event without an entry', () => {
    AppInspector.getTimeline().add({
      type: 'network',
      label: 'WS:open x',
      data: { url: 'wss://x' },
    });
    expect(state().timeline[0]?.data).toEqual({ url: 'wss://x' });
  });
});

describe('section clears', () => {
  beforeEach(() => {
    AppInspector.start();
    fill();
  });

  it('clearTimeline() empties the events and keeps everything else', () => {
    const before = state();
    const startedAt = AppInspector.getTimeline().getStartedAt();
    jest.advanceTimersByTime(1000);
    AppInspector.clearTimeline();

    expect(state().timeline).toEqual([]);
    expect(state().network).toBe(before.network);
    expect(state().logs).toBe(before.logs);
    expect(AppInspector.getTimeline().getStartedAt()).toBe(startedAt);
    // What a paused view holds is untouched.
    expect(before.timeline.length).toBeGreaterThan(0);

    AppInspector.trackError('next');
    expect(state().timeline.map((event) => event.label)).toEqual(['next']);
    expect(state().timeline[0]?.screen).toBe('Home');
  });

  it('clearNetwork() empties the requests only', () => {
    const before = state();
    AppInspector.clearNetwork();

    expect(state().network).toEqual([]);
    expect(state().timeline).toBe(before.timeline);
    expect(state().logs).toBe(before.logs);
    expect(state().sockets).toBe(before.sockets);
    expect(before.network).toHaveLength(1);

    AppInspector.trackNetwork({ method: 'PUT', url: URL, durationMs: 1 });
    expect(state().network.map((entry) => entry.method)).toEqual(['PUT']);
  });

  it('clearInteractions() removes taps, pending ones included', () => {
    const before = state();
    const end = AppInspector.beginInteraction('in flight');
    AppInspector.clearInteractions();
    end();
    jest.advanceTimersByTime(1000);

    expect(state().timeline).toEqual(
      before.timeline.filter((event) => event.type !== 'interaction'),
    );
    expect(state().network).toBe(before.network);
    AppInspector.trackError('next');
    expect(state().timeline.some((e) => e.type === 'interaction')).toBe(false);
  });
});

describe('section clears and persistence', () => {
  it('keeps the previous session and writes without the cleared rows', async () => {
    const previous = serializeSession(
      {
        session: 'old',
        startedAt: 1,
        events: [],
        logs: [
          { id: 'l', seq: 1, timestamp: Date.now(), level: 'log', message: '' },
        ],
      },
      { savedAt: Date.now(), reason: 'manual' },
    );
    let stored = previous;
    const removeItem = jest.fn(async () => {});
    const adapter: PersistenceAdapter = {
      getItem: async () => stored,
      setItem: async (_key, value) => {
        stored = value;
      },
      removeItem,
    };
    AppInspector.configure({ storage: adapter });
    AppInspector.start();
    await jest.advanceTimersByTimeAsync(10);
    fill();
    AppInspector.clearTimeline();
    AppInspector.clearNetwork();
    AppInspector.clearInteractions();
    await AppInspector.persist();

    const written = parseSession(stored)!;
    expect(written.events).toEqual([]);
    expect(written.network).toEqual([]);
    expect(written.logs).toHaveLength(1);
    expect(AppInspector.getPreviousSession()?.session).toBe('old');
    expect(removeItem).not.toHaveBeenCalled();
    AppInspector.configure({ storage: undefined });
  });
});
