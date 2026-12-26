import { AppInspector } from '../src/core';
import type { PersistenceAdapter, SocketLogEntry } from '../src/core/types';
import {
  HEAD_FRAMES,
  MAX_FRAMES,
  MAX_SOCKETS,
  PENDING_FRAMES,
  SocketLogger,
  TAIL_FRAMES,
  type SocketLifecycle,
} from '../src/modules/websocket';
import { socketsAsOf } from '../src/modules/websocket/asOf';
import {
  isDevSocket,
  type DevSocketContext,
} from '../src/modules/websocket/devSockets';
import {
  serializeSession,
  parseSession,
} from '../src/modules/persistence/format';
import { makeSocketClass, type FakeSocketClass } from './support/fakeSocket';

const URL = 'wss://api.example.com/live';

function manualTimers() {
  const pending = new Map<number, () => void>();
  let next = 0;
  return {
    set: (callback: () => void) => {
      pending.set(++next, callback);
      return next;
    },
    clear: (handle: unknown) => {
      pending.delete(handle as number);
    },
    tick: () => {
      const due = [...pending.values()];
      pending.clear();
      due.forEach((callback) => callback());
    },
  };
}

function setup(
  context: DevSocketContext = { scriptUrl: undefined },
  Socket: FakeSocketClass = makeSocketClass(),
) {
  const timers = manualTimers();
  const published: SocketLogEntry[][] = [];
  const lifecycle: Array<[SocketLifecycle, string]> = [];
  let clock = 1000;
  const logger = new SocketLogger({
    onEntries: (sockets) => published.push(sockets),
    onLifecycle: (kind, url) => lifecycle.push([kind, url]),
    now: () => ++clock,
    timers,
  });
  const environment = {
    getWebSocket: () => Socket,
    getDevContext: () => context,
  };
  const started = logger.start(environment);
  const entries = (): SocketLogEntry[] => published.at(-1) ?? [];
  const first = (): SocketLogEntry => {
    const entry = entries()[0];
    if (!entry) {
      throw new Error('nothing published');
    }
    return entry;
  };
  return {
    Socket,
    logger,
    environment,
    started,
    timers,
    published,
    lifecycle,
    entries,
    first,
  };
}

const previews = (entry: SocketLogEntry) =>
  entry.frames.map((frame) => `${frame.direction}:${frame.preview}`);

describe('socket capture', () => {
  it('records a connection from open to close', () => {
    const t = setup();
    const socket = new t.Socket(`${URL}?token=SENT_QUERY#SENT_FRAGMENT`);
    socket.open();
    expect(t.first()).toMatchObject({ state: 'open', frames: [] });
    expect(t.first().openedAt).toBeDefined();

    // The first text frame each way counts as authentication.
    socket.send('{"type":"hello"}');
    socket.receive('{"type":"welcome"}');
    socket.send('péché');
    socket.receive('pong');
    t.timers.tick();

    expect(t.first()).toMatchObject({
      url: `${URL}?token=[redacted]`,
      sentCount: 2,
      receivedCount: 2,
      sentBytes: 16 + 7,
      receivedBytes: 18 + 4,
      dropped: 0,
    });
    expect(t.first().frames.map((f) => [f.seq, f.direction, f.auth])).toEqual([
      [1, 'out', 'hello'],
      [2, 'in', 'welcome'],
      [3, 'out', undefined],
      [4, 'in', undefined],
    ]);

    socket.finish(1000, 'bye');
    expect(t.first()).toMatchObject({
      state: 'closed',
      closeCode: 1000,
      closeReason: 'bye',
    });
    expect(t.lifecycle).toEqual([
      ['open', URL],
      ['close', URL],
    ]);
    expect(JSON.stringify(t.published)).not.toContain('SENT_');
  });

  it('publishes frames on the tick and lifecycle changes at once', () => {
    const t = setup();
    const socket = new t.Socket(URL);
    socket.open();
    const published = t.published.length;
    socket.send('a');
    socket.send('b');
    socket.receive('c');
    expect(t.published).toHaveLength(published);
    t.timers.tick();
    expect(t.published).toHaveLength(published + 1);
    t.timers.tick();
    expect(t.published).toHaveLength(published + 1);
  });

  it('keeps a failed connection marked as failed after its close', () => {
    const t = setup();
    new t.Socket(URL).fail('Connection refused');
    expect(t.first()).toMatchObject({
      state: 'error',
      closeCode: 1006,
      closeReason: 'Connection refused',
    });
    expect(t.first().openedAt).toBeUndefined();
    expect(t.lifecycle.map(([kind]) => kind)).toEqual(['error', 'close']);
  });

  it('orders a reply sent inside a message handler after its trigger', () => {
    const t = setup();
    const socket = new t.Socket(URL);
    socket.open();
    socket.send('hi');
    socket.receive('hello');
    socket.listener = () => socket.send('reply');
    socket.receive('ping');
    t.timers.tick();
    expect(previews(t.first()).slice(-2)).toEqual(['in:ping', 'out:reply']);
  });

  it('leaves send and dispatchEvent behaving as before', () => {
    const t = setup();
    const socket = new t.Socket(URL);
    expect(() => socket.send('early')).toThrow('INVALID_STATE_ERR');
    socket.open();
    expect(socket.dispatchEvent({ type: 'custom' })).toBe(true);
    socket.send('later');
    t.timers.tick();
    expect(socket.sent).toEqual(['later']);
    expect(socket.dispatched).toHaveLength(2);
    expect(t.first().sentCount).toBe(1);
  });

  it('never lets its own failure reach the socket', () => {
    const Socket = makeSocketClass();
    const logger = new SocketLogger({
      onEntries: () => {
        throw new Error('store');
      },
      onLifecycle: () => {
        throw new Error('timeline');
      },
      timers: manualTimers(),
    });
    logger.start({
      getWebSocket: () => Socket,
      getDevContext: () => {
        throw new Error('context');
      },
    });
    const socket = new Socket(URL);
    expect(() => socket.open()).not.toThrow();
    expect(() => socket.send('x')).not.toThrow();
    expect(() => logger.stop()).not.toThrow();
  });

  it('records binary frames by size without reading them', () => {
    const t = setup();
    const socket = new t.Socket(URL);
    socket.open();
    const blob = {
      size: 4096,
      get data(): never {
        throw new Error('read');
      },
    };
    socket.receive(blob);
    socket.send(new ArrayBuffer(12));
    socket.send(new Uint8Array(5));
    t.timers.tick();
    expect(t.first().frames).toEqual(
      [4096, 12, 5].map((bytes) =>
        expect.objectContaining({ kind: 'binary', bytes }),
      ),
    );
    expect(t.first().frames.some((frame) => 'preview' in frame)).toBe(false);
  });

  it('keeps the first frames and the latest ones of a long connection', () => {
    const t = setup();
    const socket = new t.Socket(URL);
    socket.open();
    const total = 500;
    for (let i = 1; i <= total; i++) {
      socket.receive(`m${i}`);
      if (i % 50 === 0) {
        t.timers.tick();
      }
    }
    const { frames, dropped, receivedCount } = t.first();
    expect(receivedCount).toBe(total);
    expect(frames).toHaveLength(HEAD_FRAMES + TAIL_FRAMES);
    expect(dropped).toBe(total - frames.length);
    expect(frames[HEAD_FRAMES - 1]?.seq).toBe(HEAD_FRAMES);
    expect(frames[HEAD_FRAMES]?.seq).toBe(total - TAIL_FRAMES + 1);
    expect(frames.at(-1)?.seq).toBe(total);
  });

  it('holds a bounded queue between ticks and keeps counting', () => {
    const t = setup();
    const socket = new t.Socket(URL);
    socket.open();
    for (let i = 1; i <= 5000; i++) {
      socket.receive(`m${i}`);
    }
    t.timers.tick();
    const { frames, dropped, receivedCount, receivedBytes } = t.first();
    expect(receivedCount).toBe(5000);
    expect(receivedBytes).toBe(
      Array.from({ length: 5000 }, (_, i) => `m${i + 1}`.length).reduce(
        (sum, length) => sum + length,
      ),
    );
    expect(frames).toHaveLength(HEAD_FRAMES + PENDING_FRAMES);
    expect(dropped).toBe(5000 - frames.length);
    expect(frames.at(-1)?.seq).toBe(5000);
  });

  it('caps the frames of all connections together', () => {
    const t = setup();
    const sockets = Array.from({ length: 10 }, (_, index) => {
      const socket = new t.Socket(`${URL}/${index}`);
      socket.open();
      return socket;
    });
    for (let round = 0; round < 4; round++) {
      for (const socket of sockets) {
        for (let i = 0; i < 50; i++) {
          socket.receive('m');
        }
        t.timers.tick();
      }
    }
    const kept = t.entries().map((entry) => entry.frames.length);
    expect(kept.reduce((sum, count) => sum + count, 0)).toBe(MAX_FRAMES);
    for (const entry of t.entries()) {
      expect(entry.receivedCount).toBe(200);
      expect(entry.dropped).toBe(200 - entry.frames.length);
      expect(entry.frames.at(-1)?.seq).toBe(200);
    }
    // Frames thinned from the start of a connection are not replaced by new ones.
    const seqs = t.first().frames.map((frame) => frame.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it('drops finished connections before open ones', () => {
    const t = setup();
    const open = new t.Socket(`${URL}/kept`);
    open.open();
    const done = new t.Socket(`${URL}/done`);
    done.open();
    done.finish(1000);
    for (let i = 0; i < MAX_SOCKETS - 1; i++) {
      new t.Socket(`${URL}/${i}`).open();
    }
    const urls = t.entries().map((entry) => entry.url);
    expect(urls).toHaveLength(MAX_SOCKETS);
    expect(urls).toContain(`${URL}/kept`);
    expect(urls).not.toContain(`${URL}/done`);
  });

  it('reuses the entry of a connection that did not change', () => {
    const t = setup();
    const quiet = new t.Socket(`${URL}/quiet`);
    const busy = new t.Socket(`${URL}/busy`);
    quiet.open();
    busy.open();
    const before = t.entries();
    busy.receive('a');
    t.timers.tick();
    expect(t.entries()[0]).toBe(before[0]);
    expect(t.entries()[1]).not.toBe(before[1]);
    expect(before[1]?.frames).toEqual([]);
  });

  it('adopts a socket that was open before capture started', () => {
    const Socket = makeSocketClass();
    const socket = new Socket(URL);
    socket.open();
    const t = setup({ scriptUrl: undefined }, Socket);
    socket.receive('late');
    t.timers.tick();
    expect(t.first()).toMatchObject({ state: 'open', receivedCount: 1 });
    expect(t.first().openedAt).toBeUndefined();
    expect(t.first().firstSeenAt).toBeGreaterThan(0);
  });

  it('brings a socket back after clear()', () => {
    const t = setup();
    const socket = new t.Socket(URL);
    socket.open();
    socket.send('a');
    t.logger.clear();
    t.timers.tick();
    socket.receive('b');
    t.timers.tick();
    expect(t.entries()).toHaveLength(1);
    expect(t.first()).toMatchObject({ sentCount: 0, receivedCount: 1 });
  });
});

describe('socket capture install', () => {
  it('restores the prototype it found', () => {
    const Socket = makeSocketClass();
    const send = Socket.prototype.send;
    const t = setup({ scriptUrl: undefined }, Socket);
    expect(Socket.prototype.send).not.toBe(send);
    expect(Object.hasOwn(Socket.prototype, 'dispatchEvent')).toBe(true);
    t.logger.stop();
    expect(Socket.prototype.send).toBe(send);
    expect(Object.hasOwn(Socket.prototype, 'dispatchEvent')).toBe(false);
  });

  it('publishes what is pending before it stops', () => {
    const t = setup();
    const socket = new t.Socket(URL);
    socket.open();
    socket.send('last words');
    t.logger.stop();
    expect(t.first().sentCount).toBe(1);
  });

  it('keeps recording an open socket after stop and start', () => {
    const t = setup();
    const socket = new t.Socket(URL);
    socket.open();
    t.logger.stop();
    socket.receive('unseen');
    t.logger.start(t.environment);
    socket.receive('seen');
    t.timers.tick();
    expect(t.entries()).toHaveLength(1);
    expect(t.first().receivedCount).toBe(1);
  });

  it('leaves a later wrapper in place and stops recording', () => {
    const t = setup();
    const ours = t.Socket.prototype.send;
    const calls: unknown[] = [];
    t.Socket.prototype.send = function (data: unknown) {
      calls.push(data);
      ours.call(this, data);
    };
    const theirs = t.Socket.prototype.send;
    const socket = new t.Socket(URL);
    socket.open();
    t.logger.stop();
    const published = t.published.length;

    socket.send('after');
    t.timers.tick();
    expect(t.Socket.prototype.send).toBe(theirs);
    expect(calls).toEqual(['after']);
    expect(socket.sent).toEqual(['after']);
    expect(t.published).toHaveLength(published);

    // Started again, it records each frame once through the same wrapper.
    t.logger.start(t.environment);
    socket.send('again');
    t.timers.tick();
    expect(t.entries().at(-1)?.sentCount).toBe(1);
    t.logger.stop();
  });

  it.each([
    ['no WebSocket', undefined],
    ['not a class', {}],
    [
      'no send',
      class {
        dispatchEvent() {}
      },
    ],
    [
      'no dispatchEvent',
      class {
        send() {}
      },
    ],
  ])('installs nothing when there is %s', (_name, socketClass) => {
    const logger = new SocketLogger({ onEntries: () => {} });
    const prototype =
      typeof socketClass === 'function' ? socketClass.prototype : {};
    const before = Object.getOwnPropertyDescriptors(prototype);
    expect(
      logger.start({
        getWebSocket: () => socketClass,
        getDevContext: () => ({ scriptUrl: undefined }),
      }),
    ).toBe(false);
    expect(Object.getOwnPropertyDescriptors(prototype)).toEqual(before);
  });

  it('installs nothing when one of the methods cannot be replaced', () => {
    const Socket = makeSocketClass();
    const send = Socket.prototype.send;
    Object.defineProperty(Socket.prototype, 'send', {
      value: send,
      configurable: false,
      writable: false,
    });
    const t = setup({ scriptUrl: undefined }, Socket);
    expect(t.started).toBe(false);
    expect(Object.hasOwn(Socket.prototype, 'dispatchEvent')).toBe(false);
    expect(Socket.prototype.send).toBe(send);
  });
});

describe('React Native’s own sockets', () => {
  const metro = { scriptUrl: 'http://10.0.2.2:8090/index.bundle?platform=a' };

  it.each([
    ['ws://10.0.2.2:8090/hot', true],
    ['http://10.0.2.2:8090/hot', true],
    ['ws://10.0.2.2:8090/message?role=ios', true],
    ['ws://10.0.2.2:8090/inspector/device?name=x', true],
    ['ws://10.0.2.2:8097', true],
    ['ws://10.0.2.2:8097/', true],
    ['ws://10.0.2.2:8090/live', false],
    ['ws://10.0.2.2:8091/hot', false],
    ['ws://10.0.2.2:8091', false],
    ['ws://example.com:8090/hot', false],
    ['ws://10.0.2.2:8097/app', false],
  ])('%s excluded: %s', (url, excluded) => {
    expect(isDevSocket(url, metro)).toBe(excluded);
  });

  it('follows the DevTools port the app chose', () => {
    const context = { ...metro, devToolsPort: 9000 };
    expect(isDevSocket('ws://10.0.2.2:9000', context)).toBe(true);
    expect(isDevSocket('ws://10.0.2.2:8097', context)).toBe(false);
  });

  it.each([undefined, 'file:///var/app/main.jsbundle', 'assets://index'])(
    'excludes nothing when the bundle came from %s',
    (scriptUrl) => {
      expect(isDevSocket('ws://localhost:8097', { scriptUrl })).toBe(false);
    },
  );

  it('does not record them', () => {
    const t = setup(metro);
    const hot = new t.Socket('http://10.0.2.2:8090/hot');
    hot.open();
    hot.send('x');
    const app = new t.Socket('ws://10.0.2.2:8091');
    app.open();
    t.timers.tick();
    expect(t.entries().map((entry) => entry.url)).toEqual([
      'ws://10.0.2.2:8091',
    ]);
    expect(hot.sent).toEqual(['x']);
  });
});

describe('socketsAsOf', () => {
  const socket = (patch: Partial<SocketLogEntry>): SocketLogEntry => ({
    id: 'a',
    seq: 1,
    url: URL,
    state: 'closed',
    firstSeenAt: 100,
    openedAt: 100,
    sentCount: 3,
    receivedCount: 0,
    sentBytes: 9,
    receivedBytes: 0,
    dropped: 0,
    frames: [],
    ...patch,
  });

  it('reopens a connection closed later', () => {
    const closed = socket({ closedAt: 500, closeCode: 1000, closeReason: 'x' });
    const other = socket({ id: 'b', closedAt: 200 });
    const list = [closed, other];
    const [then, same] = socketsAsOf(list, 300);
    expect(then).toMatchObject({ state: 'open', sentCount: 3 });
    expect(then).not.toHaveProperty('closedAt');
    expect(then).not.toHaveProperty('closeCode');
    expect(then).not.toHaveProperty('closeReason');
    expect(same).toBe(other);
    expect(socketsAsOf(list, 500)).toBe(list);
  });

  it('leaves out frames that came later', () => {
    const frame = (
      seq: number,
      timestamp: number,
    ): SocketLogEntry['frames'][number] => ({
      seq,
      timestamp,
      direction: 'in',
      kind: 'text',
      bytes: 1,
    });
    const open = socket({ frames: [frame(1, 200), frame(2, 400)] });
    expect(socketsAsOf([open], 300)[0]?.frames).toHaveLength(1);
  });
});

describe('sockets through the controller', () => {
  let Socket: FakeSocketClass;

  beforeEach(() => {
    jest.useFakeTimers();
    Socket = makeSocketClass();
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
    AppInspector.setSocketEnvironment({
      getWebSocket: () => Socket,
      getDevContext: () => ({ scriptUrl: undefined }),
    });
  });

  afterEach(() => {
    AppInspector.stop();
    AppInspector.setSocketEnvironment(null);
    AppInspector.configure();
    jest.useRealTimers();
  });

  const sockets = () => AppInspector.getSnapshot().sockets ?? [];
  const rows = () =>
    AppInspector.getSnapshot().timeline.filter((event) =>
      event.label.startsWith('WS:'),
    );

  it('writes lifecycle rows to the timeline, never frames', () => {
    AppInspector.start();
    const socket = new Socket(`${URL}?access_token=SENT_TOKEN`);
    socket.open();
    socket.send('payload');
    jest.advanceTimersByTime(250);
    new Socket(`${URL}/b`).fail('refused');

    expect(rows().map((row) => [row.label, row.severity])).toEqual([
      [`WS:open ${URL}`, 'info'],
      [`WS:error ${URL}/b`, 'error'],
      [`WS:close ${URL}/b`, 'info'],
    ]);
    for (const row of rows()) {
      expect(row.type).toBe('network');
      expect(row.durationMs).toBeUndefined();
    }
    expect(sockets().map((entry) => entry.sentCount)).toEqual([1, 0]);
    expect(JSON.stringify(AppInspector.getSnapshot())).not.toContain('SENT_');
  });

  it('keeps the socket rows readable through a save', () => {
    AppInspector.start();
    const id = 'AbCdEfGhIjKlMnOpQrStUvWx12';
    new Socket(`wss://user:SENT_PASSWORD@ws.example.com/live/${id}`).open();
    const saved = serializeSession(
      {
        session: 's',
        startedAt: 1,
        events: rows(),
        sockets: sockets(),
      },
      { savedAt: 2, reason: 'manual' },
    );
    expect(saved).not.toContain('SENT_');
    expect(saved).not.toContain(id);
    const parsed = parseSession(saved);
    const url = 'wss://[redacted]@ws.example.com/live/:id';
    expect(parsed?.events.map((event) => event.label)).toEqual([
      `WS:open ${url}`,
    ]);
    expect(parsed?.sockets?.map((entry) => entry.url)).toEqual([url]);
  });

  it('records nothing with the network module off', () => {
    const send = Socket.prototype.send;
    AppInspector.configure({ modules: { network: false } });
    AppInspector.start();
    expect(Socket.prototype.send).toBe(send);
    expect(Object.hasOwn(Socket.prototype, 'dispatchEvent')).toBe(false);
    expect(AppInspector.socketCaptureUnavailable()).toBe(false);
  });

  it('restores the prototype on stop()', () => {
    const send = Socket.prototype.send;
    AppInspector.start();
    expect(Socket.prototype.send).not.toBe(send);
    AppInspector.stop();
    expect(Socket.prototype.send).toBe(send);
  });

  it('reports a WebSocket it cannot observe', () => {
    AppInspector.setSocketEnvironment({
      getWebSocket: () => ({}),
      getDevContext: () => ({ scriptUrl: undefined }),
    });
    AppInspector.start();
    expect(AppInspector.socketCaptureUnavailable()).toBe(true);
    AppInspector.stop();
    expect(AppInspector.socketCaptureUnavailable()).toBe(false);
  });

  it('says nothing when no environment was wired', () => {
    AppInspector.setSocketEnvironment(null);
    AppInspector.start();
    expect(AppInspector.socketCaptureUnavailable()).toBe(false);
  });

  it('hands over pending frames when the app leaves the foreground', () => {
    AppInspector.start();
    const socket = new Socket(URL);
    socket.open();
    socket.send('a');
    expect(sockets()[0]?.sentCount).toBe(0);
    AppInspector.notifyAppState('inactive');
    expect(sockets()[0]?.sentCount).toBe(1);
  });

  it('empties the list with clear() and clearSockets()', () => {
    AppInspector.start();
    const socket = new Socket(URL);
    socket.open();
    AppInspector.clear();
    expect(sockets()).toEqual([]);
    socket.receive('again');
    jest.advanceTimersByTime(250);
    expect(sockets()).toHaveLength(1);
    AppInspector.clearSockets();
    expect(sockets()).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it('flushes once per app-state change after a restart', () => {
    const flush = jest.spyOn(SocketLogger.prototype, 'flush');
    AppInspector.start();
    AppInspector.stop();
    AppInspector.start();
    flush.mockClear();
    AppInspector.notifyAppState('background');
    expect(flush).toHaveBeenCalledTimes(1);
    flush.mockRestore();
  });

  it('checkpoints a change of counters alone, at most every two minutes', async () => {
    const writes: string[] = [];
    const storage: PersistenceAdapter = {
      getItem: () => Promise.resolve(null),
      setItem: (_key, value) => {
        writes.push(value);
        return Promise.resolve();
      },
      removeItem: () => Promise.resolve(),
    };
    AppInspector.configure({ storage, modules: { performance: false } });
    AppInspector.start();
    const socket = new Socket(URL);
    socket.open();
    await jest.advanceTimersByTimeAsync(60_000);
    const before = writes.length;
    for (let i = 0; i < 24; i++) {
      socket.send('a');
      await jest.advanceTimersByTimeAsync(25_000);
    }
    const added = writes.length - before;
    expect(added).toBeGreaterThanOrEqual(4);
    expect(added).toBeLessThanOrEqual(5);
    expect(
      parseSession(writes.at(-1) ?? '')?.sockets?.[0]?.sentCount,
    ).toBeGreaterThan(15);
  });
});
