import { AppInspector } from '../src/core';
import { isQuiet, resetQuiet } from '../src/core/quiet';
import type {
  DeviceInfoSnapshot,
  PersistenceAdapter,
  StartupTimings,
  TimelineEvent,
} from '../src/core/types';
import { Timeline } from '../src/modules/timeline';
import {
  SessionPersistence,
  type PreviousSessionStatus,
  type SessionInput,
} from '../src/modules/persistence';
import {
  SESSION_TTL_MS,
  serializeSession,
} from '../src/modules/persistence/format';

const KEY = '@app-inspector/last-session';

type MemoryAdapter = PersistenceAdapter & {
  store: Map<string, string>;
  setItem: jest.Mock<Promise<void>, [string, string]>;
  removeItem: jest.Mock<Promise<void>, [string]>;
};

/** In-memory adapter standing in for AsyncStorage. */
function memoryAdapter(): MemoryAdapter {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k) => Promise.resolve(store.get(k) ?? null),
    setItem: jest.fn((k: string, v: string) => {
      store.set(k, v);
      return Promise.resolve();
    }),
    removeItem: jest.fn((k: string) => {
      store.delete(k);
      return Promise.resolve();
    }),
  };
}

function event(i: number): TimelineEvent {
  return {
    id: `e${i}`,
    type: 'lifecycle',
    label: `event ${i}`,
    timestamp: 1_000 + i,
    sinceStartMs: i,
    severity: 'info',
  };
}

function savedValue(
  patch: Partial<SessionInput> & { savedAt?: number; session?: string } = {},
): string {
  const { savedAt = Date.now(), ...rest } = patch;
  return serializeSession(
    {
      session: 'previous-run',
      startedAt: 1,
      events: [event(1), event(2)],
      ...rest,
    },
    { savedAt, reason: 'background' },
  );
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

function lastWritten(adapter: MemoryAdapter): Record<string, unknown> {
  const call = adapter.setItem.mock.calls.at(-1);
  return JSON.parse(call?.[1] ?? '{}') as Record<string, unknown>;
}

describe('session persistence through the controller', () => {
  afterEach(() => {
    AppInspector.stop();
    AppInspector.configure();
  });

  it('saves on persist() with the manual reason and a fresh session id', async () => {
    const adapter = memoryAdapter();
    AppInspector.clear();
    AppInspector.configure({ storage: adapter });
    AppInspector.trackNavigation('Home');
    AppInspector.trackAction('tap');
    await AppInspector.persist();
    expect(adapter.store.size).toBe(1);
    expect(lastWritten(adapter)).toMatchObject({
      version: 2,
      reason: 'manual',
    });
  });

  it('keeps a save made right after clear()', async () => {
    const adapter = memoryAdapter();
    AppInspector.configure({ storage: adapter });
    AppInspector.clear();
    AppInspector.trackAction('tap');
    await AppInspector.persist();
    await flush();
    expect(adapter.store.size).toBe(1);
  });

  it('reads a saved session of an earlier run', async () => {
    const adapter = memoryAdapter();
    adapter.store.set(KEY, savedValue());
    AppInspector.configure({ storage: adapter });
    AppInspector.start();
    await flush();

    const previous = AppInspector.getPreviousSession();
    expect(previous?.events).toHaveLength(2);
    expect(previous).toMatchObject({ version: 2, reason: 'background' });
    expect(typeof previous?.savedAt).toBe('number');
    expect(AppInspector.getPreviousSession()).toBe(previous);
  });

  it('hands the validated previous session to replay, once', async () => {
    const adapter = memoryAdapter();
    adapter.store.set(KEY, savedValue({ network: [] }));
    AppInspector.configure({ storage: adapter });
    AppInspector.start();
    await flush();

    const parsed = AppInspector.getPreviousParsedSession();
    expect(parsed).toMatchObject({ version: 2, session: 'previous-run' });
    expect(parsed?.events).toHaveLength(2);
    expect(parsed?.network).toEqual([]);
    expect(parsed?.performance).toBeUndefined();
    expect(AppInspector.getPreviousParsedSession()).toBe(parsed);
    const publicEvents = AppInspector.getPreviousSession()?.events;
    expect(publicEvents).toEqual(parsed?.events);
    expect(publicEvents).not.toBe(parsed?.events);
  });

  it('is a no-op without a storage adapter', async () => {
    AppInspector.configure();
    await expect(AppInspector.persist()).resolves.toBeUndefined();
    expect(AppInspector.getPreviousSession()).toBeNull();
    expect(AppInspector.getPreviousSessionStatus()).toBe('off');
    expect(AppInspector.getPreviousParsedSession()).toBeNull();
  });

  it('never replays the previous session into the timeline or a listener', async () => {
    const adapter = memoryAdapter();
    adapter.store.set(KEY, savedValue());
    const add = jest.spyOn(Timeline.prototype, 'add');
    AppInspector.clear();
    AppInspector.configure({ storage: adapter });
    add.mockClear();
    const seen = jest.fn();
    const unsubscribe = AppInspector.subscribe(seen);
    try {
      AppInspector.start();
      await flush();
      expect(AppInspector.getPreviousSession()?.events).toHaveLength(2);
      expect(add).not.toHaveBeenCalled();
      expect(AppInspector.getState().timeline).toEqual([]);
      expect(seen).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      add.mockRestore();
    }
  });

  it('discards a stored session that belongs to the running session', async () => {
    const adapter = memoryAdapter();
    AppInspector.configure({ storage: adapter });
    AppInspector.clear();
    AppInspector.trackAction('tap');
    await AppInspector.persist();

    // A different adapter object over the same storage reloads our own save.
    const sameStorage: PersistenceAdapter = {
      getItem: (k) => adapter.getItem(k),
      setItem: (k, v) => adapter.setItem(k, v),
      removeItem: (k) => adapter.removeItem(k),
    };
    AppInspector.configure({ storage: sameStorage });
    AppInspector.start();
    await flush();
    expect(AppInspector.getPreviousSession()).toBeNull();
    expect(AppInspector.getPreviousSessionStatus()).toBe('none');
  });

  it('keeps the real previous session across configure, start, stop, configure, start', async () => {
    const adapter = memoryAdapter();
    adapter.store.set(KEY, savedValue());
    AppInspector.clear();
    AppInspector.configure({ storage: adapter });
    AppInspector.start();
    await flush();
    AppInspector.trackAction('tap');
    AppInspector.stop();
    await flush();
    // stop() overwrote the key with this run's own session.
    expect(lastWritten(adapter)).toMatchObject({ reason: 'stop' });

    AppInspector.configure({ storage: adapter });
    AppInspector.start();
    await flush();
    expect(AppInspector.getPreviousSession()?.session).toBe('previous-run');
    expect(AppInspector.getPreviousSessionStatus()).toBe('ready');
  });

  it('ignores a load that finishes after configure() swapped the adapter', async () => {
    let resolveOld: (raw: string) => void = () => undefined;
    const slow: PersistenceAdapter = {
      getItem: () =>
        new Promise<string>((resolve) => {
          resolveOld = resolve;
        }),
      setItem: () => Promise.resolve(),
      removeItem: () => Promise.resolve(),
    };

    AppInspector.configure({ storage: slow });
    AppInspector.start();
    AppInspector.stop();
    AppInspector.configure({ storage: memoryAdapter() });

    resolveOld(savedValue());
    await flush();

    expect(AppInspector.getPreviousSession()).toBeNull();
  });

  it('deletes the saved session on clear()', async () => {
    const adapter = memoryAdapter();
    adapter.store.set(KEY, savedValue());
    AppInspector.configure({ storage: adapter });
    AppInspector.start();
    await flush();
    expect(AppInspector.getPreviousSession()).not.toBeNull();

    AppInspector.clear();
    await flush();
    expect(adapter.removeItem).toHaveBeenCalledWith(KEY);
    expect(adapter.store.has(KEY)).toBe(false);
    expect(AppInspector.getPreviousSession()).toBeNull();
    expect(AppInspector.getPreviousSessionStatus()).toBe('none');
  });

  describe('checkpoints through the controller', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('first writes 2 s after start() and stops with stop()', async () => {
      jest.useFakeTimers();
      const adapter = memoryAdapter();
      AppInspector.clear();
      AppInspector.configure({
        storage: adapter,
        modules: { performance: false },
      });
      AppInspector.start();
      AppInspector.trackAction('tap');
      jest.advanceTimersByTime(1999);
      await flush();
      expect(adapter.setItem).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      await flush();
      expect(adapter.setItem).toHaveBeenCalledTimes(1);
      expect(lastWritten(adapter)).toMatchObject({ reason: 'checkpoint' });

      AppInspector.stop();
      await flush();
      const afterStop = adapter.setItem.mock.calls.length;
      AppInspector.trackAction('after stop');
      jest.advanceTimersByTime(120_000);
      await flush();
      expect(adapter.setItem).toHaveBeenCalledTimes(afterStop);
    });

    it('pulls the next checkpoint forward when an error is recorded', async () => {
      jest.useFakeTimers();
      const adapter = memoryAdapter();
      AppInspector.clear();
      AppInspector.configure({
        storage: adapter,
        modules: { performance: false },
      });
      AppInspector.start();
      AppInspector.trackAction('tap');
      jest.advanceTimersByTime(2000);
      await flush();
      expect(adapter.setItem).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(5000);
      AppInspector.getTimeline().trackError('boom', 'error');
      jest.advanceTimersByTime(0);
      await flush();
      expect(adapter.setItem).toHaveBeenCalledTimes(2);
    });

    it('does not pull the next checkpoint forward for ordinary events', async () => {
      jest.useFakeTimers();
      const adapter = memoryAdapter();
      AppInspector.clear();
      AppInspector.configure({
        storage: adapter,
        modules: { performance: false },
      });
      AppInspector.start();
      AppInspector.trackAction('tap');
      jest.advanceTimersByTime(2000);
      await flush();
      expect(adapter.setItem).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(5000);
      AppInspector.trackAction('tap again');
      AppInspector.trackNavigation('Cart');
      jest.advanceTimersByTime(5000);
      await flush();
      expect(adapter.setItem).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(20_000);
      await flush();
      expect(adapter.setItem).toHaveBeenCalledTimes(2);
    });

    it('reads the stored session and checkpoints for a storage configured after start()', async () => {
      jest.useFakeTimers();
      const early = memoryAdapter();
      const late = memoryAdapter();
      late.store.set(KEY, savedValue());
      AppInspector.clear();
      AppInspector.configure({
        storage: early,
        modules: { performance: false },
      });
      AppInspector.start();
      await flush();

      AppInspector.configure({
        storage: late,
        modules: { performance: false },
      });
      await flush();
      expect(AppInspector.getPreviousSession()?.session).toBe('previous-run');
      expect(AppInspector.getPreviousSessionStatus()).toBe('ready');

      AppInspector.trackAction('tap');
      AppInspector.notifyAppState('background');
      expect(late.setItem).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(30_000);
      await flush();
      expect(early.setItem).not.toHaveBeenCalled();
    });

    it('checkpoints a storage configured after start() with none', async () => {
      jest.useFakeTimers();
      const late = memoryAdapter();
      AppInspector.clear();
      AppInspector.configure({ modules: { performance: false } });
      AppInspector.start();
      AppInspector.configure({
        storage: late,
        modules: { performance: false },
      });
      AppInspector.trackAction('tap');
      jest.advanceTimersByTime(2000);
      await flush();
      expect(late.setItem).toHaveBeenCalledTimes(1);
      expect(lastWritten(late)).toMatchObject({ reason: 'checkpoint' });
    });
  });

  describe('the previous session held by the controller', () => {
    function heldPrevious(): unknown {
      return (AppInspector as unknown as { previousPublic: unknown })
        .previousPublic;
    }

    it('is released by clear()', async () => {
      const adapter = memoryAdapter();
      adapter.store.set(KEY, savedValue());
      AppInspector.configure({ storage: adapter });
      AppInspector.start();
      await flush();
      expect(AppInspector.getPreviousSession()).not.toBeNull();
      expect(heldPrevious()).not.toBeNull();

      AppInspector.clear();
      expect(heldPrevious()).toBeNull();
      expect(AppInspector.getPreviousSession()).toBeNull();
    });

    it('is released when the adapter is swapped', async () => {
      const adapter = memoryAdapter();
      adapter.store.set(KEY, savedValue());
      AppInspector.configure({ storage: adapter });
      AppInspector.start();
      await flush();
      expect(AppInspector.getPreviousSession()).not.toBeNull();

      AppInspector.configure({ storage: memoryAdapter() });
      expect(heldPrevious()).toBeNull();
      AppInspector.configure();
      expect(heldPrevious()).toBeNull();
    });
  });

  describe('previous-session status', () => {
    it('is emitted on every change and stops after unsubscribe', async () => {
      const adapter = memoryAdapter();
      adapter.store.set(KEY, savedValue());
      const seen: PreviousSessionStatus[] = [];
      const unsubscribe = AppInspector.subscribePreviousSession(() =>
        seen.push(AppInspector.getPreviousSessionStatus()),
      );
      try {
        AppInspector.configure({ storage: adapter });
        AppInspector.start();
        await flush();
        AppInspector.getPreviousSession();
        expect(seen).toEqual(['off', 'loading', 'ready']);

        AppInspector.configure();
        expect(seen.at(-1)).toBe('off');
      } finally {
        unsubscribe();
      }
      const count = seen.length;
      AppInspector.configure({ storage: memoryAdapter() });
      expect(seen).toHaveLength(count);
    });
  });

  describe('leaving the foreground', () => {
    beforeEach(async () => {
      AppInspector.clear();
    });

    async function started(): Promise<MemoryAdapter> {
      const adapter = memoryAdapter();
      AppInspector.configure({ storage: adapter });
      AppInspector.start();
      await flush();
      return adapter;
    }

    it('calls setItem before notifyAppState returns, for every non-active state', async () => {
      const adapter = await started();
      AppInspector.trackAction('tap');
      AppInspector.notifyAppState('inactive');
      expect(adapter.setItem).toHaveBeenCalledTimes(1);
      expect(lastWritten(adapter)).toMatchObject({ reason: 'background' });
      AppInspector.trackAction('tap again');
      AppInspector.notifyAppState('background');
      expect(adapter.setItem).toHaveBeenCalledTimes(2);
    });

    it('saves a push reported after the app left the foreground', async () => {
      const adapter = await started();
      AppInspector.trackAction('tap');
      AppInspector.notifyAppState('background');
      adapter.setItem.mockClear();
      AppInspector.trackPush({ source: 'firebase' });
      expect(adapter.setItem).toHaveBeenCalledTimes(1);
      expect(lastWritten(adapter)).toMatchObject({
        reason: 'background',
        pushes: [{ source: 'firebase' }],
      });
    });

    it('does not save for a push while the app is in front', async () => {
      const adapter = await started();
      AppInspector.trackPush({});
      AppInspector.notifyAppState('active');
      AppInspector.trackPush({});
      expect(adapter.setItem).not.toHaveBeenCalled();
    });

    it('does not save when the app becomes active', async () => {
      const adapter = await started();
      AppInspector.trackAction('tap');
      AppInspector.notifyAppState('active');
      expect(adapter.setItem).not.toHaveBeenCalled();
    });

    it('writes nothing for an empty session', async () => {
      const adapter = await started();
      AppInspector.clear();
      AppInspector.notifyAppState('background');
      AppInspector.stop();
      await flush();
      expect(adapter.setItem).not.toHaveBeenCalled();
    });

    it('saves the whole session, scrubbed, with the screen on samples', async () => {
      const adapter = await started();
      AppInspector.trackNavigation('Home');
      AppInspector.trackNetwork({
        method: 'GET',
        url: 'https://u:SENT_PASS@api.example.com/o/0123456789abcdef0123456789abcdef?token=SENT_Q#access_token=SENT_F',
        status: 200,
        durationMs: 20,
      });
      AppInspector.trackAction('pay', { card: 'SENT_CARD' });
      AppInspector.notifyAppState('background');
      const value = adapter.setItem.mock.calls[0]?.[1] ?? '';
      expect(value).not.toMatch(/SENT_|0123456789abcdef/);
      const saved = JSON.parse(value) as Record<string, unknown>;
      expect(saved.network).toHaveLength(1);
      expect(saved.screens).toBeDefined();
      expect(saved.device).toBeUndefined();
    });

    it('saves the device and the startup marks', async () => {
      AppInspector.setDeviceInfoProvider(() => ({
        os: 'ios',
        osVersion: '18',
        appVersion: '1',
        buildNumber: '2',
        deviceModel: 'iPhone',
        isEmulator: true,
      }));
      try {
        const adapter = await started();
        AppInspector.mark('boot-marker');
        AppInspector.notifyAppState('background');
        const saved = lastWritten(adapter) as {
          device?: { deviceModel: string };
          startup?: { marks: Array<{ name: string }> };
        };
        expect(saved.device?.deviceModel).toBe('iPhone');
        expect(saved.startup?.marks.map((m) => m.name)).toContain(
          'boot-marker',
        );
      } finally {
        AppInspector.setDeviceInfoProvider(null);
      }
    });

    it('leaves out the slices of a disabled module, which differs from empty', async () => {
      const adapter = memoryAdapter();
      AppInspector.configure({
        storage: adapter,
        modules: { network: false, slowScreens: false, performance: false },
      });
      AppInspector.start();
      await flush();
      AppInspector.trackNavigation('Home');
      AppInspector.trackNetwork({
        method: 'GET',
        url: 'https://api.example.com/x',
        status: 200,
        durationMs: 5,
      });
      AppInspector.notifyAppState('background');
      const saved = lastWritten(adapter);
      expect(saved.events).toBeDefined();
      expect('network' in saved).toBe(false);
      expect('screens' in saved).toBe(false);
      expect('performance' in saved).toBe(false);
      expect('logs' in saved).toBe(true);
    });

    describe('console lines', () => {
      let spies: jest.SpyInstance[];

      beforeEach(() => {
        spies = (['log', 'warn'] as const).map((level) =>
          jest.spyOn(console, level).mockImplementation(() => undefined),
        );
      });

      afterEach(() => {
        AppInspector.stop();
        spies.forEach((spy) => spy.mockRestore());
      });

      it('saves a warning with its text and a log line without', async () => {
        const adapter = await started();
        console.warn('careful with Bearer SENT_WARN_BEARER12345');
        console.log('user typed SENT_LOG_TEXT');
        AppInspector.notifyAppState('background');
        const value = adapter.setItem.mock.calls.at(-1)?.[1] ?? '';
        expect(value).not.toMatch(/SENT_/);
        const saved = lastWritten(adapter) as {
          logs?: Array<{ level: string; message: string }>;
        };
        expect(saved.logs?.map((l) => [l.level, l.message])).toEqual([
          ['warn', expect.stringContaining('careful with')],
          ['log', ''],
        ]);
      });

      it('writes no logs key when the Logs module is off', async () => {
        const adapter = memoryAdapter();
        AppInspector.configure({ storage: adapter, modules: { logs: false } });
        AppInspector.start();
        await flush();
        AppInspector.trackAction('tap');
        console.warn('not captured');
        AppInspector.notifyAppState('background');
        expect('logs' in lastWritten(adapter)).toBe(false);
      });
    });

    it('marks the inspector quiet around a save', async () => {
      resetQuiet();
      const adapter = await started();
      AppInspector.trackAction('tap');
      expect(isQuiet()).toBe(false);
      AppInspector.notifyAppState('background');
      expect(adapter.setItem).toHaveBeenCalled();
      expect(isQuiet()).toBe(true);
      resetQuiet();
    });
  });

  describe('a fatal error', () => {
    type Handler = (e: unknown, fatal?: boolean) => void;
    const g = globalThis as { ErrorUtils?: unknown };
    let original: unknown;
    let previous: jest.Mock;
    let installed: Handler;

    beforeEach(() => {
      AppInspector.clear();
      original = g.ErrorUtils;
      previous = jest.fn();
      installed = previous;
      g.ErrorUtils = {
        getGlobalHandler: () => installed,
        setGlobalHandler: (h: Handler) => {
          installed = h;
        },
      };
    });

    afterEach(() => {
      AppInspector.stop();
      g.ErrorUtils = original;
    });

    it('is saved before the previous handler runs, and the reason sticks', async () => {
      const adapter = memoryAdapter();
      const order: string[] = [];
      adapter.setItem.mockImplementation((k, v) => {
        order.push('setItem');
        adapter.store.set(k, v);
        return Promise.resolve();
      });
      previous.mockImplementation(() => {
        order.push('previous');
      });
      AppInspector.configure({ storage: adapter });
      AppInspector.start();
      await flush();

      installed(new Error('kaboom'), true);
      expect(order).toEqual(['setItem', 'previous']);
      expect(lastWritten(adapter)).toMatchObject({ reason: 'fatal' });
      expect(
        (lastWritten(adapter).events as Array<{ label: string }>).at(-1)?.label,
      ).toBe('kaboom');

      // New content gets past the 2 s rate limit: the write that follows must
      // still say fatal.
      AppInspector.trackAction('after fatal');
      AppInspector.notifyAppState('background');
      expect(adapter.setItem).toHaveBeenCalledTimes(2);
      expect(lastWritten(adapter)).toMatchObject({ reason: 'fatal' });
    });

    it('is forgotten by Clear session', async () => {
      const adapter = memoryAdapter();
      AppInspector.configure({ storage: adapter });
      AppInspector.start();
      await flush();
      installed(new Error('kaboom'), true);
      AppInspector.clear();
      await flush();
      AppInspector.trackAction('after clear');
      AppInspector.notifyAppState('background');
      await flush();
      expect(lastWritten(adapter)).toMatchObject({ reason: 'background' });
    });

    it('does not wait for a read that never settles', async () => {
      const adapter = memoryAdapter();
      adapter.getItem = () => new Promise<string | null>(() => undefined);
      AppInspector.configure({ storage: adapter });
      AppInspector.start();

      installed(new Error('kaboom'), true);
      expect(adapter.setItem).toHaveBeenCalledTimes(1);
    });
  });
});

describe('SessionPersistence', () => {
  // Hanging adapters leave 5 s / 10 s timers behind; keep them off the real clock.
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  function events(n: number): SessionInput {
    return {
      session: 'now',
      startedAt: 1,
      events: Array.from({ length: n }, (_, i) => event(i)),
    };
  }

  function make(
    adapter: PersistenceAdapter,
    patch: {
      read?: () => SessionInput | null;
      getSessionId?: () => string;
      onStatusChange?: () => void;
      now?: () => number;
    } = {},
  ): SessionPersistence {
    return new SessionPersistence(adapter, {
      read: () => events(2),
      getSessionId: () => 'now',
      ...patch,
    });
  }

  describe('previous session', () => {
    it('reports each status change', async () => {
      const adapter = memoryAdapter();
      adapter.store.set(KEY, savedValue());
      const seen: PreviousSessionStatus[] = [];
      const p: SessionPersistence = make(adapter, {
        onStatusChange: () => seen.push(p.getStatus()),
      });
      expect(p.getStatus()).toBe('off');
      await p.load();
      expect(seen).toEqual(['loading']);
      expect(p.getPrevious()?.session).toBe('previous-run');
      expect(seen).toEqual(['loading', 'ready']);
    });

    it.each<[string, string | null, PreviousSessionStatus]>([
      ['nothing is stored', null, 'none'],
      ['the value is corrupt', '{"savedAt":', 'unreadable'],
      ['the version is newer', '{"version":3}', 'unreadable'],
    ])('is %s -> %s', async (_case, stored, status) => {
      const adapter = memoryAdapter();
      if (stored !== null) {
        adapter.store.set(KEY, stored);
      }
      const p = make(adapter);
      await p.load();
      expect(p.getPrevious()).toBeNull();
      expect(p.getStatus()).toBe(status);
    });

    it('is unreadable when the adapter fails', async () => {
      const adapter = memoryAdapter();
      adapter.getItem = () => Promise.reject(new Error('disk'));
      const p = make(adapter);
      await p.load();
      expect(p.getStatus()).toBe('unreadable');
    });

    it('parses once, on a timer, or on first request', async () => {
      jest.useFakeTimers();
      try {
        const adapter = memoryAdapter();
        adapter.store.set(KEY, savedValue());
        const p = make(adapter);
        await p.load();
        expect(p.getStatus()).toBe('loading');
        jest.advanceTimersByTime(0);
        expect(p.getStatus()).toBe('ready');

        const q = make(adapter);
        await q.load();
        expect(q.getPrevious()).not.toBeNull();
        expect(q.getStatus()).toBe('ready');
      } finally {
        jest.useRealTimers();
      }
    });

    it('reads the store only once', async () => {
      const adapter = memoryAdapter();
      const get = jest.spyOn(adapter, 'getItem');
      const p = make(adapter);
      await p.load();
      await p.load();
      expect(get).toHaveBeenCalledTimes(1);
    });

    it('discards and deletes a session older than seven days', async () => {
      const adapter = memoryAdapter();
      const now = Date.now();
      adapter.store.set(
        KEY,
        savedValue({ savedAt: now - SESSION_TTL_MS - 1000 }),
      );
      const p = make(adapter, { now: () => now });
      await p.load();
      expect(p.getPrevious()).toBeNull();
      await flush();
      expect(p.getStatus()).toBe('none');
      expect(adapter.removeItem).toHaveBeenCalledWith(KEY);
    });

    it('keeps a session just under seven days', async () => {
      const adapter = memoryAdapter();
      const now = Date.now();
      adapter.store.set(
        KEY,
        savedValue({ savedAt: now - SESSION_TTL_MS + 1000 }),
      );
      const p = make(adapter, { now: () => now });
      await p.load();
      expect(p.getPrevious()).not.toBeNull();
      expect(adapter.removeItem).not.toHaveBeenCalled();
    });

    it('does not delete a newer save when an expired one is parsed late', async () => {
      const adapter = memoryAdapter();
      const now = Date.now();
      adapter.store.set(
        KEY,
        savedValue({ savedAt: now - SESSION_TTL_MS - 1000 }),
      );
      const p = make(adapter, { now: () => now });
      await p.load();
      await p.save('manual');
      expect(p.getPrevious()).toBeNull();
      await flush();
      expect(adapter.removeItem).not.toHaveBeenCalled();
      expect(adapter.store.get(KEY)).toContain('"session":"now"');
    });

    it('forgets the previous session on remove() and ignores a read still running', async () => {
      const adapter = memoryAdapter();
      let release: (raw: string) => void = () => undefined;
      adapter.getItem = () =>
        new Promise<string>((resolve) => {
          release = resolve;
        });
      const p = make(adapter);
      const loaded = p.load();
      await p.remove();
      release(savedValue());
      await loaded;
      expect(p.getPrevious()).toBeNull();
      expect(p.getStatus()).toBe('none');
    });
  });

  describe('save', () => {
    it('writes a version 2 value with the reason', async () => {
      const adapter = memoryAdapter();
      await make(adapter).save('stop');
      expect(lastWritten(adapter)).toMatchObject({
        version: 2,
        reason: 'stop',
        session: 'now',
      });
    });

    it('writes nothing for an empty session or without a source', async () => {
      const adapter = memoryAdapter();
      await make(adapter, { read: () => events(0) }).save('stop');
      await make(adapter, { read: () => null }).save('stop');
      expect(adapter.setItem).not.toHaveBeenCalled();
    });

    it('does not wait for a load that was never started', () => {
      const adapter = memoryAdapter();
      void make(adapter).save('manual');
      expect(adapter.setItem).toHaveBeenCalledTimes(1);
    });

    it('waits for the initial read, then writes (non-FIFO adapter)', async () => {
      const adapter = memoryAdapter();
      let release: (raw: string | null) => void = () => undefined;
      adapter.getItem = () =>
        new Promise<string | null>((resolve) => {
          release = resolve;
        });
      const p = make(adapter);
      void p.load();
      const saved = p.save('background');
      await flush();
      expect(adapter.setItem).not.toHaveBeenCalled();
      release(savedValue());
      await saved;
      expect(adapter.setItem).toHaveBeenCalledTimes(1);
      expect(p.getPrevious()?.session).toBe('previous-run');
    });

    it('stops waiting for the initial read after five seconds', async () => {
      jest.useFakeTimers();
      try {
        const adapter = memoryAdapter();
        adapter.getItem = () => new Promise<string | null>(() => undefined);
        const p = make(adapter);
        void p.load();
        void p.save('stop');
        jest.advanceTimersByTime(4999);
        await flush();
        expect(adapter.setItem).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        await flush();
        expect(adapter.setItem).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
      }
    });

    it('lets a fatal save through while the read is pending', () => {
      const adapter = memoryAdapter();
      adapter.getItem = () => new Promise<string | null>(() => undefined);
      const p = make(adapter);
      void p.load();
      void p.save('fatal');
      expect(adapter.setItem).toHaveBeenCalledTimes(1);
      p.dispose();
    });

    it('coalesces checkpoints during a slow write into one trailing write', async () => {
      const adapter = memoryAdapter();
      const releases: Array<() => void> = [];
      adapter.setItem.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            releases.push(resolve);
          }),
      );
      const p = make(adapter);
      const all = [1, 2, 3, 4, 5].map(() => p.save('checkpoint'));
      expect(adapter.setItem).toHaveBeenCalledTimes(1);
      releases[0]?.();
      await flush();
      expect(adapter.setItem).toHaveBeenCalledTimes(2);
      releases[1]?.();
      await Promise.all(all);
      expect(adapter.setItem).toHaveBeenCalledTimes(2);
    });

    it('lets background and fatal saves bypass a write in flight', () => {
      const adapter = memoryAdapter();
      adapter.setItem.mockImplementation(
        () => new Promise<void>(() => undefined),
      );
      const p = make(adapter);
      void p.save('checkpoint');
      void p.save('background');
      void p.save('fatal');
      expect(adapter.setItem).toHaveBeenCalledTimes(3);
      p.dispose();
    });

    it('gives up on a write that never settles after ten seconds', async () => {
      jest.useFakeTimers();
      try {
        const adapter = memoryAdapter();
        adapter.setItem.mockImplementation(
          () => new Promise<void>(() => undefined),
        );
        const p = make(adapter);
        void p.save('checkpoint');
        const next = p.save('checkpoint');
        jest.advanceTimersByTime(9999);
        await flush();
        expect(adapter.setItem).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        await flush();
        expect(adapter.setItem).toHaveBeenCalledTimes(2);
        jest.advanceTimersByTime(10_000);
        await next;
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not throw, reject or log when the adapter fails', async () => {
      const spies = (['log', 'warn', 'error'] as const).map((level) =>
        jest.spyOn(console, level).mockImplementation(() => undefined),
      );
      try {
        const rejecting: PersistenceAdapter = {
          getItem: () => Promise.reject(new Error('disk')),
          setItem: () => Promise.reject(new Error('quota')),
          removeItem: () => Promise.reject(new Error('disk')),
        };
        const throwing: PersistenceAdapter = {
          getItem: () => {
            throw new Error('sync');
          },
          setItem: () => {
            throw new Error('sync');
          },
          removeItem: () => {
            throw new Error('sync');
          },
        };
        for (const adapter of [rejecting, throwing]) {
          const p = make(adapter);
          await expect(p.load()).resolves.toBeUndefined();
          await expect(p.save('background')).resolves.toBeUndefined();
          await expect(p.save('checkpoint')).resolves.toBeUndefined();
          await expect(p.remove()).resolves.toBeUndefined();
        }
        spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
      } finally {
        spies.forEach((spy) => spy.mockRestore());
      }
    });

    it('survives a source that throws', async () => {
      const adapter = memoryAdapter();
      const p = make(adapter, {
        read: () => {
          throw new Error('boom');
        },
      });
      await expect(p.save('stop')).resolves.toBeUndefined();
      expect(adapter.setItem).not.toHaveBeenCalled();
    });

    it('does nothing after dispose()', async () => {
      const adapter = memoryAdapter();
      const p = make(adapter);
      p.dispose();
      await p.save('stop');
      await p.load();
      expect(adapter.setItem).not.toHaveBeenCalled();
      expect(p.getStatus()).toBe('off');
    });
  });

  describe('checkpoints', () => {
    interface Source {
      events: TimelineEvent[];
      network: NonNullable<SessionInput['network']>;
      performance: NonNullable<SessionInput['performance']>;
      logs: NonNullable<SessionInput['logs']>;
      pushes: NonNullable<SessionInput['pushes']>;
      startup: StartupTimings;
      device: DeviceInfoSnapshot | null;
    }

    function setup(adapter: PersistenceAdapter = memoryAdapter()): {
      p: SessionPersistence;
      src: Source;
      adapter: PersistenceAdapter;
    } {
      const src: Source = {
        events: [event(1)],
        network: [],
        performance: [],
        logs: [],
        pushes: [],
        startup: { marks: [] },
        device: null,
      };
      const p = make(adapter, {
        read: () => ({
          session: 'now',
          startedAt: 1,
          events: src.events,
          network: src.network,
          performance: src.performance,
          logs: src.logs,
          pushes: src.pushes,
          startup: src.startup,
          device: src.device,
        }),
      });
      return { p, src, adapter };
    }

    const changes: Array<[string, (src: Source) => void]> = [
      [
        'network',
        (src) => {
          src.network = [
            ...src.network,
            { id: 'n1', method: 'GET', url: 'https://a.com/', startedAt: 1 },
          ];
        },
      ],
      [
        'logs',
        (src) => {
          src.logs = [
            ...src.logs,
            { id: 'l1', seq: 1, timestamp: 1, level: 'warn', message: 'w' },
          ];
        },
      ],
      [
        'pushes',
        (src) => {
          src.pushes = [
            ...src.pushes,
            {
              id: 'p1',
              seq: 1,
              timestamp: 1,
              event: 'received',
              dataKeys: [],
              dataKeyCount: 0,
              payloadChars: 0,
              truncated: false,
            },
          ];
        },
      ],
      [
        'startup',
        (src) => {
          src.startup = { marks: [{ name: 'boot', at: 1, sinceStartMs: 1 }] };
        },
      ],
      [
        'device',
        (src) => {
          src.device = {
            os: 'ios',
            osVersion: '18',
            appVersion: '1',
            buildNumber: '2',
            deviceModel: 'iPhone',
            isEmulator: true,
          };
        },
      ],
    ];

    async function advance(ms: number): Promise<void> {
      jest.advanceTimersByTime(ms);
      await flush();
    }

    function sample(
      i: number,
    ): NonNullable<SessionInput['performance']>[number] {
      return {
        timestamp: i,
        jsFps: 60,
        uiFps: 60,
        jankyFrames: 0,
        longestFrameMs: 16,
      };
    }

    it('writes first after 2 s, then only when something changed', async () => {
      const { p, src, adapter } = setup(memoryAdapter());
      const mem = adapter as MemoryAdapter;
      p.startCheckpoints();
      await advance(1999);
      expect(mem.setItem).not.toHaveBeenCalled();
      await advance(1);
      expect(mem.setItem).toHaveBeenCalledTimes(1);
      expect(lastWritten(mem)).toMatchObject({ reason: 'checkpoint' });

      await advance(60_000);
      expect(mem.setItem).toHaveBeenCalledTimes(1);

      src.events = [...src.events, event(2)];
      await advance(30_000);
      expect(mem.setItem).toHaveBeenCalledTimes(2);
      p.stopCheckpoints();
    });

    it.each(changes)(
      'writes at the next checkpoint when only %s changed',
      async (_name, change) => {
        const { p, src, adapter } = setup(memoryAdapter());
        const mem = adapter as MemoryAdapter;
        p.startCheckpoints();
        await advance(2000);
        expect(mem.setItem).toHaveBeenCalledTimes(1);
        change(src);
        await advance(30_000);
        expect(mem.setItem).toHaveBeenCalledTimes(2);
        p.stopCheckpoints();
      },
    );

    it.each(changes)(
      'saves again within 2 s of a background save when only %s changed',
      async (_name, change) => {
        const { p, src, adapter } = setup(memoryAdapter());
        const mem = adapter as MemoryAdapter;
        await p.save('background');
        change(src);
        await p.save('background');
        expect(mem.setItem).toHaveBeenCalledTimes(2);
      },
    );

    it('writes once per 30 s while the timeline keeps changing', async () => {
      const { p, src, adapter } = setup(memoryAdapter());
      const mem = adapter as MemoryAdapter;
      p.startCheckpoints();
      await advance(2000);
      for (let i = 0; i < 4; i++) {
        src.events = [...src.events, event(10 + i)];
        await advance(30_000);
      }
      expect(mem.setItem).toHaveBeenCalledTimes(5);
      p.stopCheckpoints();
    });

    it('writes performance-only changes at most once per 120 s', async () => {
      const { p, src, adapter } = setup(memoryAdapter());
      const mem = adapter as MemoryAdapter;
      p.startCheckpoints();
      await advance(2000);
      const writes: number[] = [];
      for (let t = 1; t <= 300; t++) {
        src.performance = [...src.performance, sample(t)];
        const before = mem.setItem.mock.calls.length;
        await advance(1000);
        if (mem.setItem.mock.calls.length > before) {
          writes.push(t);
        }
      }
      // first write at 2 s, then one every 120 s: well under one per 30 s.
      expect(mem.setItem).toHaveBeenCalledTimes(3);
      expect((writes[1] ?? 0) - (writes[0] ?? 0)).toBeGreaterThanOrEqual(120);
      p.stopCheckpoints();
    });

    it('brings the next checkpoint forward after a problem', async () => {
      const { p, src, adapter } = setup(memoryAdapter());
      const mem = adapter as MemoryAdapter;
      p.startCheckpoints();
      await advance(2000);
      expect(mem.setItem).toHaveBeenCalledTimes(1);

      await advance(500);
      src.events = [...src.events, event(2)];
      p.noteProblem();
      await advance(1400);
      expect(mem.setItem).toHaveBeenCalledTimes(1);
      await advance(100);
      expect(mem.setItem).toHaveBeenCalledTimes(2);

      // The regular cadence restarts from there.
      src.events = [...src.events, event(3)];
      await advance(29_000);
      expect(mem.setItem).toHaveBeenCalledTimes(2);
      await advance(1000);
      expect(mem.setItem).toHaveBeenCalledTimes(3);
      p.stopCheckpoints();
    });

    it('pulls the checkpoint forward at most once per 30 s under a stream of errors', async () => {
      const { p, src, adapter } = setup(memoryAdapter());
      const mem = adapter as MemoryAdapter;
      p.startCheckpoints();
      await advance(2000);
      for (let i = 0; i < 120; i++) {
        src.events = [...src.events, event(100 + i)];
        p.noteProblem();
        await advance(1000);
      }
      expect(mem.setItem.mock.calls.length).toBeLessThanOrEqual(10);
      expect(mem.setItem.mock.calls.length).toBeGreaterThan(3);
      p.stopCheckpoints();
    });

    it('does nothing about a problem when checkpoints are off', async () => {
      const { p, adapter } = setup(memoryAdapter());
      p.noteProblem();
      await advance(60_000);
      expect((adapter as MemoryAdapter).setItem).not.toHaveBeenCalled();
    });

    it('backs off for 300 s after three failed writes', async () => {
      const adapter = memoryAdapter();
      adapter.setItem.mockImplementation(() =>
        Promise.reject(new Error('quota')),
      );
      const { p, src } = setup(adapter);
      p.startCheckpoints();
      await advance(2000);
      await advance(30_000);
      await advance(30_000);
      expect(adapter.setItem).toHaveBeenCalledTimes(3);

      src.events = [...src.events, event(2)];
      await advance(240_000);
      expect(adapter.setItem).toHaveBeenCalledTimes(3);
      await advance(60_000);
      expect(adapter.setItem.mock.calls.length).toBeGreaterThan(3);
      p.stopCheckpoints();
    });

    it('leaves no timer behind after stopCheckpoints() or dispose()', async () => {
      const { p } = setup(memoryAdapter());
      p.startCheckpoints();
      expect(jest.getTimerCount()).toBe(1);
      p.stopCheckpoints();
      expect(jest.getTimerCount()).toBe(0);
      p.startCheckpoints();
      p.dispose();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('skips a lifecycle save within 2 s unless something changed', async () => {
      const { p, src, adapter } = setup(memoryAdapter());
      const mem = adapter as MemoryAdapter;
      await p.save('background');
      await p.save('background');
      expect(mem.setItem).toHaveBeenCalledTimes(1);

      src.events = [...src.events, event(2)];
      await p.save('background');
      expect(mem.setItem).toHaveBeenCalledTimes(2);

      await advance(2000);
      await p.save('stop');
      expect(mem.setItem).toHaveBeenCalledTimes(3);
    });

    it('labels a Home press within 2 s of a checkpoint as background', async () => {
      const { p, src, adapter } = setup(memoryAdapter());
      const mem = adapter as MemoryAdapter;
      p.startCheckpoints();
      await advance(2000);
      expect(lastWritten(mem)).toMatchObject({ reason: 'checkpoint' });

      await advance(1200);
      await p.save('background');
      expect(mem.setItem).toHaveBeenCalledTimes(2);
      expect(lastWritten(mem)).toMatchObject({ reason: 'background' });

      await p.save('background');
      expect(mem.setItem).toHaveBeenCalledTimes(2);

      src.events = [...src.events, event(2)];
      await p.save('background');
      expect(mem.setItem).toHaveBeenCalledTimes(3);
      p.stopCheckpoints();
    });

    it('keeps the fatal reason on a later write with new content', async () => {
      const { p, src, adapter } = setup(memoryAdapter());
      const mem = adapter as MemoryAdapter;
      await p.save('fatal');
      src.events = [...src.events, event(2)];
      await p.save('background');
      expect(mem.setItem).toHaveBeenCalledTimes(2);
      expect(lastWritten(mem)).toMatchObject({ reason: 'fatal' });
    });

    it('stores stop() even though a checkpoint is still in flight and then fails', async () => {
      const adapter = memoryAdapter();
      const settle: Array<{ ok: () => void; fail: () => void }> = [];
      adapter.setItem.mockImplementation(
        () =>
          new Promise<void>((resolve, reject) => {
            settle.push({
              ok: resolve,
              fail: () => reject(new Error('quota')),
            });
          }),
      );
      const { p } = setup(adapter);
      void p.save('checkpoint');
      await advance(500);
      const stopped = p.save('stop');
      expect(adapter.setItem).toHaveBeenCalledTimes(2);
      expect(lastWritten(adapter as MemoryAdapter)).toMatchObject({
        reason: 'stop',
      });
      settle[0]?.fail();
      settle[1]?.ok();
      await stopped;
    });

    it('retries a lifecycle save that was skipped for a write that then failed', async () => {
      const adapter = memoryAdapter();
      const settle: Array<{ ok: () => void; fail: () => void }> = [];
      adapter.setItem.mockImplementation(
        () =>
          new Promise<void>((resolve, reject) => {
            settle.push({
              ok: resolve,
              fail: () => reject(new Error('quota')),
            });
          }),
      );
      const { p } = setup(adapter);
      void p.save('background');
      await advance(500);
      const skipped = p.save('background');
      expect(adapter.setItem).toHaveBeenCalledTimes(1);
      settle[0]?.fail();
      await flush();
      expect(adapter.setItem).toHaveBeenCalledTimes(2);
      expect(lastWritten(adapter as MemoryAdapter)).toMatchObject({
        reason: 'background',
      });
      settle[1]?.ok();
      await skipped;
    });

    it('does not retry a skipped lifecycle save when the write covering it succeeded', async () => {
      const adapter = memoryAdapter();
      let ok: () => void = () => undefined;
      adapter.setItem.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            ok = resolve;
          }),
      );
      const { p } = setup(adapter);
      void p.save('background');
      await advance(500);
      const skipped = p.save('background');
      ok();
      await skipped;
      expect(adapter.setItem).toHaveBeenCalledTimes(1);
    });

    describe('a trailing checkpoint behind a slow write', () => {
      function slow(): {
        adapter: MemoryAdapter;
        releases: Array<() => void>;
      } {
        const adapter = memoryAdapter();
        const releases: Array<() => void> = [];
        adapter.setItem.mockImplementation(
          (k: string, v: string) =>
            new Promise<void>((resolve) => {
              releases.push(() => {
                adapter.store.set(k, v);
                resolve();
              });
            }),
        );
        return { adapter, releases };
      }

      const reasons = (adapter: MemoryAdapter): string[] =>
        adapter.setItem.mock.calls.map(
          (call) => (JSON.parse(call[1]) as { reason: string }).reason,
        );

      it('does not land after stop()', async () => {
        const { adapter, releases } = slow();
        const { p } = setup(adapter);
        void p.save('checkpoint');
        void p.save('checkpoint');
        void p.save('stop');
        p.stopCheckpoints();
        releases[0]?.();
        releases[1]?.();
        await flush();
        expect(reasons(adapter)).toEqual(['checkpoint', 'stop']);
      });

      it('does not land after a background save either', async () => {
        const { adapter, releases } = slow();
        const { p } = setup(adapter);
        void p.save('checkpoint');
        void p.save('checkpoint');
        await advance(2000);
        void p.save('background');
        releases[0]?.();
        releases[1]?.();
        releases[2]?.();
        await flush();
        expect(reasons(adapter)).toEqual(['checkpoint', 'background']);
      });

      it('still honours a checkpoint asked for after the background save', async () => {
        const { adapter, releases } = slow();
        const { p, src } = setup(adapter);
        void p.save('checkpoint');
        void p.save('checkpoint');
        await advance(2000);
        void p.save('background');
        src.events = [...src.events, event(2)];
        void p.save('checkpoint');
        releases[0]?.();
        releases[1]?.();
        await flush();
        releases[2]?.();
        await flush();
        expect(reasons(adapter)).toEqual([
          'checkpoint',
          'background',
          'checkpoint',
        ]);
      });

      it('does not write to the adapter after dispose()', async () => {
        const { adapter, releases } = slow();
        const { p } = setup(adapter);
        void p.save('checkpoint');
        void p.save('checkpoint');
        p.dispose();
        releases[0]?.();
        await flush();
        expect(adapter.setItem).toHaveBeenCalledTimes(1);
      });
    });

    it('never skips a manual or fatal save', async () => {
      const { p, adapter } = setup(memoryAdapter());
      const mem = adapter as MemoryAdapter;
      await p.save('manual');
      await p.save('manual');
      await p.save('fatal');
      expect(mem.setItem).toHaveBeenCalledTimes(3);
    });

    it('writes again after remove(), even though nothing changed', async () => {
      const { p, adapter } = setup(memoryAdapter());
      const mem = adapter as MemoryAdapter;
      await p.save('background');
      await p.remove();
      await p.save('background');
      expect(mem.setItem).toHaveBeenCalledTimes(2);
    });
  });

  describe('remove', () => {
    it('does not delete a save made after it was called', async () => {
      const adapter = memoryAdapter();
      const releases: Array<() => void> = [];
      adapter.setItem.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            releases.push(resolve);
          }),
      );
      const p = make(adapter);
      void p.save('checkpoint');
      const removed = p.remove();
      const saved = p.save('manual');
      releases.forEach((release) => release());
      await Promise.all([removed, saved]);
      await flush();
      expect(adapter.setItem).toHaveBeenCalledTimes(2);
      expect(adapter.removeItem).not.toHaveBeenCalled();
    });

    it('deletes the key after a write in flight settles', async () => {
      const adapter = memoryAdapter();
      let release: () => void = () => undefined;
      adapter.setItem.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );
      const p = make(adapter);
      void p.save('checkpoint');
      const removed = p.remove();
      await flush();
      expect(adapter.removeItem).not.toHaveBeenCalled();
      release();
      await removed;
      expect(adapter.removeItem).toHaveBeenCalledWith(KEY);
    });
  });
});
