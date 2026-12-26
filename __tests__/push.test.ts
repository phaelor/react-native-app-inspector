import { AppInspector } from '../src/core';
import type { PushInput } from '../src/core/types';
import { exportLogs } from '../src/export';

// What JavaScript callers can hand over despite the type.
function track(input: unknown): void {
  AppInspector.trackPush(input as PushInput);
}

function pushes() {
  return AppInspector.getState().pushes ?? [];
}

function only() {
  expect(pushes()).toHaveLength(1);
  const [entry] = pushes();
  if (!entry) {
    throw new Error('no entry');
  }
  return entry;
}

beforeEach(() => {
  AppInspector.stop();
  AppInspector.configure({
    modules: { network: false, errors: false, logs: false, performance: false },
  });
  AppInspector.clear();
  AppInspector.start();
});

afterAll(() => {
  AppInspector.stop();
});

describe('trackPush while the inspector is not running', () => {
  it('reads nothing from the input and keeps nothing', () => {
    AppInspector.stop();
    const read = jest.fn();
    const trap = () => {
      read();
      throw new Error('read');
    };
    track(Object.defineProperty({}, 'title', { enumerable: true, get: trap }));
    track(
      new Proxy(
        {},
        {
          get: trap,
          has: trap,
          ownKeys: trap,
          getPrototypeOf: trap,
          getOwnPropertyDescriptor: trap,
        },
      ),
    );

    expect(read).not.toHaveBeenCalled();
    expect(pushes()).toEqual([]);
    expect(AppInspector.getSnapshot().pushes).toEqual([]);
    expect(AppInspector.getState().timeline).toEqual([]);
  });

  it('records nothing when disabled by configuration', () => {
    AppInspector.stop();
    AppInspector.configure({ enabled: false });
    AppInspector.start();
    AppInspector.trackPush({ title: 'hello' });
    expect(pushes()).toEqual([]);
  });
});

describe('trackPush', () => {
  it('stores one row with what the app knows', () => {
    AppInspector.trackNavigation('Orders');
    AppInspector.trackPush({
      id: '0:1700000000000000%31bd1c96',
      title: 'Order shipped',
      body: 'Order 42 is on its way',
      data: { orderId: '42', nested: { count: 2, ok: true } },
      event: 'opened',
      appState: 'quit',
      source: 'firebase',
      sentAt: 1_700_000_000_000,
    });

    const entry = only();
    expect(entry).toMatchObject({
      id: `push_${entry.seq}`,
      title: 'Order shipped',
      body: 'Order 42 is on its way',
      data: { orderId: '42', nested: { count: 2, ok: true } },
      event: 'opened',
      appState: 'quit',
      source: 'firebase',
      sentAt: 1_700_000_000_000,
      screen: 'Orders',
      messageId: '0:1700000000000000%31bd1c96',
      dataKeys: ['orderId', 'nested'],
      dataKeyCount: 2,
      truncated: false,
    });
    expect(entry.payloadChars).toBe(
      'Order shipped'.length +
        'Order 42 is on its way'.length +
        JSON.stringify(entry.data).length,
    );
    expect(AppInspector.getSnapshot().pushes).toEqual([entry]);
    expect(exportLogs()).toContain('Order shipped');
  });

  it('records an empty input as a received push', () => {
    AppInspector.trackPush({});
    const entry = only();
    expect(entry).toMatchObject({
      id: `push_${entry.seq}`,
      event: 'received',
      dataKeys: [],
      dataKeyCount: 0,
      payloadChars: 0,
      truncated: false,
    });
    for (const field of ['appState', 'source', 'title', 'body', 'data']) {
      expect(entry).not.toHaveProperty(field);
    }
  });

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'title'],
    ['a number', 5],
  ])('ignores %s', (_name, input) => {
    expect(() => track(input)).not.toThrow();
    expect(pushes()).toEqual([]);
  });

  it('drops fields of the wrong type instead of storing them', () => {
    track({
      id: 7,
      title: { toString: () => 'sneaky' },
      body: ['a'],
      event: 'SENT_RAW_EVENT',
      appState: 'SENT_RAW_STATE',
      source: 3,
      sentAt: NaN,
    });
    const entry = only();
    expect(entry.event).toBe('received');
    expect(entry).not.toHaveProperty('appState');
    expect(entry).not.toHaveProperty('source');
    expect(entry).not.toHaveProperty('sentAt');
    expect(entry).not.toHaveProperty('title');
    expect(entry).not.toHaveProperty('body');
    expect(entry).not.toHaveProperty('messageId');
    expect(JSON.stringify(entry)).not.toContain('SENT_');
  });

  it('keeps a finite sentAt only within the range of a Date', () => {
    AppInspector.trackPush({ sentAt: 1e20 });
    expect(only()).not.toHaveProperty('sentAt');
  });

  it('reads getters of a class instance', () => {
    class Message {
      get title(): string {
        return 'from a getter';
      }
    }
    track(new Message());
    expect(only().title).toBe('from a getter');
  });

  it('loses only the field whose getter throws', () => {
    track({
      get title(): string {
        throw new Error('boom');
      },
      body: 'still here',
    });
    expect(only().body).toBe('still here');
    expect(only()).not.toHaveProperty('title');
  });

  it('shows array, string and class instance data without keys', () => {
    AppInspector.trackPush({ data: [1, 2] });
    AppInspector.trackPush({ data: 'plain words' });
    AppInspector.trackPush({ data: new Map([[1, 2]]) });
    expect(pushes().map((p) => p.data)).toEqual([
      [1, 2],
      'plain words',
      'Map {…}',
    ]);
    expect(pushes().map((p) => p.dataKeyCount)).toEqual([0, 0, 0]);
  });

  it('does not call a getter inside data', () => {
    const get = jest.fn(() => 'value');
    AppInspector.trackPush({
      data: Object.defineProperty({}, 'lazy', { enumerable: true, get }),
    });
    expect(get).not.toHaveBeenCalled();
    expect(only().data).toEqual({ lazy: '[Getter]' });
  });

  it('does not throw when a store listener does', () => {
    const unsubscribe = AppInspector.subscribe(() => {
      throw new Error('listener');
    });
    expect(() => AppInspector.trackPush({ title: 't' })).not.toThrow();
    unsubscribe();
  });

  it('adds one timeline event without anything from the notification', () => {
    AppInspector.trackPush({
      title: 'SENT_TITLE',
      body: 'SENT_BODY',
      data: { SENT_KEY: 'SENT_VALUE' },
      source: 'SENT_SOURCE',
      id: 'SENT_ID',
    });
    AppInspector.trackPush({ event: 'opened' });
    AppInspector.trackPush({ event: 'dismissed' });

    const timeline = AppInspector.getState().timeline;
    expect(timeline.map((e) => [e.type, e.label, e.severity, e.data])).toEqual([
      ['lifecycle', 'Push received', 'info', undefined],
      ['lifecycle', 'Push opened', 'info', undefined],
      ['lifecycle', 'Push dismissed', 'info', undefined],
    ]);
    expect(JSON.stringify(timeline)).not.toContain('SENT_');
  });

  describe('app state', () => {
    const states = () => pushes().map((p) => p.appState);

    it('is foreground only after the app is known to be active', () => {
      AppInspector.trackPush({});
      AppInspector.notifyAppState('inactive');
      AppInspector.trackPush({});
      AppInspector.notifyAppState('background');
      AppInspector.trackPush({});
      AppInspector.notifyAppState('active');
      AppInspector.trackPush({});
      AppInspector.trackPush({ appState: 'background' });
      expect(states()).toEqual([
        undefined,
        undefined,
        undefined,
        'foreground',
        'background',
      ]);
    });

    it('is not guessed for a tap or a dismissal', () => {
      AppInspector.notifyAppState('active');
      AppInspector.trackPush({ event: 'opened' });
      AppInspector.trackPush({ event: 'dismissed' });
      AppInspector.trackPush({ event: 'opened', appState: 'quit' });
      AppInspector.trackPush({ event: 'received' });
      expect(states()).toEqual([undefined, undefined, 'quit', 'foreground']);
    });

    it('is forgotten on stop', () => {
      AppInspector.notifyAppState('active');
      AppInspector.stop();
      AppInspector.start();
      AppInspector.trackPush({});
      expect(states()).toEqual([undefined]);
    });
  });

  it('keeps the newest 100 rows', () => {
    for (let i = 0; i < 105; i++) {
      AppInspector.trackPush({ title: `n${i}` });
    }
    expect(pushes()).toHaveLength(100);
    expect(pushes()[0]?.title).toBe('n5');
    expect(pushes()[99]?.title).toBe('n104');
  });

  it('keeps fewer rows with a smaller maxEntries', () => {
    AppInspector.stop();
    AppInspector.configure({ maxEntries: 3 });
    AppInspector.start();
    for (let i = 0; i < 5; i++) {
      AppInspector.trackPush({ title: `n${i}` });
    }
    expect(pushes().map((p) => p.title)).toEqual(['n2', 'n3', 'n4']);
  });

  it('is emptied by clear', () => {
    AppInspector.trackPush({ title: 't' });
    AppInspector.clear();
    expect(pushes()).toEqual([]);
  });
});
