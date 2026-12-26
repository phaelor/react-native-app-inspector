import { AppInspector } from '../src/core';
import { createCoalescingPublisher } from '../src/core/publisher';
import { InspectorStore } from '../src/core/store';
import type { ConsoleLogEntry } from '../src/core/types';
import { ConsoleLogger } from '../src/modules/console';
import {
  formatConsoleArgs,
  isDimmedTemplate,
} from '../src/modules/console/format';
import { rememberConsole } from './support/consoleIdentity';
import { describeHostileInputs } from './support/hostileInputs';

const METHODS = ['log', 'info', 'debug', 'warn', 'error'] as const;

/** Silent stand-ins so the suite output stays readable. */
function silenceConsole(): () => void {
  const saved = METHODS.map((method) => console[method]);
  for (const method of METHODS) {
    console[method] = () => undefined;
  }
  return () => {
    METHODS.forEach((method, index) => {
      const original = saved[index];
      if (original) {
        console[method] = original;
      }
    });
  };
}

describe('formatConsoleArgs', () => {
  it.each([
    [['%s is %d years', 'Bob', 42], 'Bob is 42 years'],
    [['%i and %i', 3.9, '7.5'], '3 and 7'],
    [['%f', '1.5x'], '1.5'],
    [['%d', { a: 1 }], 'NaN'],
    [['%d', 5n], '5n'],
    [['%j', { a: 1 }], '{"a":1}'],
    [['%o %O', [1], { b: 2 }], '[1] {"b":2}'],
    [['%cstyled', 'color: red'], 'styled'],
    [['100%% sure'], '100% sure'],
    [['%s and %s', 'only one'], 'only one and %s'],
    [
      ['plain', { a: 1 }, [1, 2], null, undefined, 7, true],
      'plain {"a":1} [1,2] null undefined 7 true',
    ],
    [[{ a: 1 }, 'tail'], '{"a":1} tail'],
    [
      ['%s', { toString: () => 'never called' }],
      '{"toString":"[Function toString]"}',
    ],
    [['\u001b[31mred\u001b[0m text'], 'red text'],
    [[], ''],
  ])('case %#', (args, expected) => {
    expect(formatConsoleArgs(args)).toBe(expected);
  });

  it('prints an Error by its stack, or name and message without one', () => {
    const error = new Error('bad');
    expect(formatConsoleArgs([error])).toContain('Error: bad');
    const bare = new TypeError('no stack');
    Object.defineProperty(bare, 'stack', { value: undefined });
    expect(formatConsoleArgs([bare])).toBe('TypeError: no stack');
  });

  it('reads a stack that the engine exposes as an accessor, as Hermes does', () => {
    const error = new Error('boom');
    Object.defineProperty(error, 'stack', {
      get: () => 'Error: boom\n    at pay (index.bundle:1:2)',
    });
    expect(formatConsoleArgs([error])).toContain('at pay');
    const hostile = new Error('kept');
    Object.defineProperty(hostile, 'stack', {
      get: () => {
        throw new Error('stack');
      },
    });
    expect(formatConsoleArgs([hostile])).toBe('Error: kept');
  });

  const SECRET = 'SENTINEL9';
  const json = JSON.stringify;
  it.each<[string, unknown[]]>([
    ['JSON text', [json({ password: `ab ${SECRET}` })]],
    ['a quote inside the secret', [json({ password: `ab" ${SECRET}` })]],
    ['JSON text in an object', [{ body: json({ password: `ab ${SECRET}` }) }]],
    ['both', [{ body: json({ password: `ab" ${SECRET}` }) }]],
    ['stringified twice', [json({ d: json({ pin: `a"b ${SECRET}`, n: 1 }) })]],
    [
      'stringified three times',
      [json({ a: json({ d: json({ password: `ab ${SECRET}` }) }) })],
    ],
    ['a quoted value', [`password="ab ${SECRET}" ok`]],
    ['a single-quoted value', [`password='ab ${SECRET}' ok`]],
    ['a quoted value in an object', [{ note: `password="ab ${SECRET}"` }]],
    ['a value cut before its quote', [`password="ab ${SECRET}`]],
    ['a scheme in quotes', [{ h: `Authorization: "Token abc ${SECRET}"` }]],
    ['a long quoted value', [`privateKey="${'a b'.repeat(300)}${SECRET}"`]],
    ['a label and its value', ['token:', SECRET]],
    ['a format directive', ['password=%s', SECRET]],
  ])('redacts a secret in %s', (_name, args) => {
    const out = formatConsoleArgs(args);
    expect(out).toContain('[redacted]');
    expect(out).not.toContain(SECRET);
    // Saved lines are scrubbed again on read.
    expect(formatConsoleArgs([out])).toBe(out);
  });

  it('keeps what stands next to a redacted value', () => {
    expect(formatConsoleArgs(['password="a b" ok'])).toBe(
      'password="[redacted]" ok',
    );
    expect(formatConsoleArgs([{ d: json({ token: 'a b', n: 1 }) }])).toBe(
      json({ d: json({ token: '[redacted]', n: 1 }) }),
    );
  });

  it('caps the message and says so', () => {
    const out = formatConsoleArgs(['x'.repeat(10_000)]);
    expect(out.length).toBeLessThan(2100);
    expect(out.endsWith('…[truncated]')).toBe(true);
  });

  it('notes arguments beyond the 100th', () => {
    const out = formatConsoleArgs(Array.from({ length: 150 }, () => 'a'));
    expect(out.endsWith('…+50 args')).toBe(true);
  });

  it('recognises the StrictMode dimmed template only', () => {
    expect(
      isDimmedTemplate(['\u001b[2;38;2;124;124;124m%s\u001b[0m', 'dup']),
    ).toBe(true);
    expect(isDimmedTemplate(['\u001b[31mred'])).toBe(false);
    expect(isDimmedTemplate([{ a: 1 }])).toBe(false);
    expect(isDimmedTemplate([])).toBe(false);
  });

  it('never lets a secret through', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r';
    const out = formatConsoleArgs([
      'Authorization: Bearer SENTINEL_BEARER',
      { password: 'SENTINEL_PASSWORD', nested: { apiKey: 'SENTINEL_KEY' } },
      `jwt ${jwt}`,
      'https://u:SENTINEL_USERINFO@a.com/x?token=SENTINEL_QUERY',
      '%s',
      'token=SENTINEL_PAIR',
    ]);
    expect(out).not.toMatch(/SENTINEL|eyJhbGci/);
    expect(out).toContain('[redacted]');
  });
});

describeHostileInputs(
  'console formatter',
  (value) => formatConsoleArgs([value, value]),
  { maxOutputChars: 2100 },
);
describeHostileInputs(
  'console formatter as a template argument',
  (value) => formatConsoleArgs(['%s %o %d %j', value, value, value, value]),
  { maxOutputChars: 2100 },
);

describe('coalescing publisher', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('publishes once per interval however often it is scheduled', () => {
    const publish = jest.fn();
    const publisher = createCoalescingPublisher(publish, 250);
    publisher.schedule();
    publisher.schedule();
    publisher.schedule();
    jest.advanceTimersByTime(249);
    expect(publish).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenLastCalledWith(false);
    jest.advanceTimersByTime(1000);
    expect(publish).toHaveBeenCalledTimes(1);
    publisher.schedule();
    jest.advanceTimersByTime(250);
    expect(publish).toHaveBeenCalledTimes(2);
  });

  it('flush publishes now and cancels the pending tick', () => {
    const publish = jest.fn();
    const publisher = createCoalescingPublisher(publish, 250);
    publisher.schedule();
    publisher.flush();
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenLastCalledWith(true);
    jest.advanceTimersByTime(1000);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('does nothing after dispose', () => {
    const publish = jest.fn();
    const publisher = createCoalescingPublisher(publish, 250);
    publisher.schedule();
    publisher.dispose();
    publisher.schedule();
    publisher.flush();
    jest.advanceTimersByTime(1000);
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('InspectorStore logs', () => {
  const entry = (seq: number): ConsoleLogEntry => ({
    id: `l${seq}`,
    seq,
    timestamp: seq,
    level: 'log',
    message: `m${seq}`,
  });

  it('appends a batch in one update and keeps the newest maxEntries', () => {
    const store = new InspectorStore(3);
    const listener = jest.fn();
    store.subscribe(listener);
    store.pushLogs([entry(1), entry(2)]);
    store.pushLogs([entry(3), entry(4), entry(5)]);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.getState().logs?.map((item) => item.seq)).toEqual([3, 4, 5]);
  });

  it('ignores an empty batch, clears and keeps earlier arrays untouched', () => {
    const store = new InspectorStore(10);
    const listener = jest.fn();
    store.pushLogs([entry(1)]);
    const before = store.getState().logs;
    store.subscribe(listener);
    store.pushLogs([]);
    expect(listener).not.toHaveBeenCalled();
    store.pushLogs([entry(2)]);
    expect(before).toHaveLength(1);
    store.clearLogs();
    expect(store.getState().logs).toEqual([]);
    store.pushLogs([entry(3)]);
    store.clear();
    expect(store.getState().logs).toEqual([]);
  });
});

describe('ConsoleLogger', () => {
  let restore: () => void;
  let batches: ConsoleLogEntry[][];
  let screen: string | undefined;
  let capacity: number;

  const make = (): ConsoleLogger =>
    new ConsoleLogger({
      onEntries: (entries) => batches.push(entries),
      getScreen: () => screen,
      getCapacity: () => capacity,
    });
  const all = (): ConsoleLogEntry[] => batches.flat();

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(1_000_000);
    restore = silenceConsole();
    batches = [];
    screen = undefined;
    capacity = 500;
  });

  afterEach(() => {
    restore();
    jest.useRealTimers();
  });

  it('records all five levels with the screen, in order', () => {
    const logger = make();
    const identity = rememberConsole();
    logger.start();
    screen = 'Home';
    console.log('a');
    console.info('b');
    console.debug('c');
    console.warn('d');
    console.error('e');
    logger.flush();
    expect(all().map((item) => [item.level, item.message])).toEqual([
      ['log', 'a'],
      ['info', 'b'],
      ['debug', 'c'],
      ['warn', 'd'],
      ['error', 'e'],
    ]);
    expect(all().every((item) => item.screen === 'Home')).toBe(true);
    expect(new Set(all().map((item) => item.id)).size).toBe(5);
    expect(all().map((item) => item.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(all()[0]?.timestamp).toBe(1_000_000);
    logger.stop();
    identity.expectUntouched();
  });

  it('omits screen when none is known', () => {
    const logger = make();
    logger.start();
    console.log('x');
    logger.flush();
    expect('screen' in (all()[0] ?? {})).toBe(false);
    logger.stop();
  });

  it('hands entries over once per 250 ms tick', () => {
    const logger = make();
    logger.start();
    console.log('1');
    console.log('2');
    console.log('3');
    expect(batches).toHaveLength(0);
    jest.advanceTimersByTime(250);
    expect(batches.map((batch) => batch.length)).toEqual([3]);
    jest.advanceTimersByTime(5000);
    expect(batches).toHaveLength(1);
    logger.stop();
  });

  it('keeps 500 log/info/debug per second and leaves one row for the rest', () => {
    const logger = make();
    logger.start();
    for (let index = 0; index < 650; index++) {
      console.log(`line ${index}`);
    }
    jest.advanceTimersByTime(1000);
    const rows = all();
    expect(rows.filter((row) => row.level === 'log')).toHaveLength(500);
    const skipped = rows.filter((row) => row.skipped !== undefined);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.skipped).toBe(150);
    expect(skipped[0]?.message).toBe('150 lines skipped (too fast)');
    expect(skipped[0]?.level).toBe('info');
    logger.stop();
  });

  it('opens a fresh window every second', () => {
    const logger = make();
    logger.start();
    for (let index = 0; index < 600; index++) {
      console.log('a');
    }
    jest.advanceTimersByTime(1000);
    for (let index = 0; index < 400; index++) {
      console.log('b');
    }
    logger.flush();
    expect(all().filter((row) => row.message === 'b')).toHaveLength(400);
    logger.stop();
  });

  it('never drops warn or error, even past the limit', () => {
    const logger = make();
    logger.start();
    for (let index = 0; index < 500; index++) {
      console.log('noise');
    }
    for (let index = 0; index < 100; index++) {
      console.warn('w');
      console.error('e');
    }
    logger.flush();
    const rows = all();
    expect(rows.filter((row) => row.level === 'warn')).toHaveLength(100);
    expect(rows.filter((row) => row.level === 'error')).toHaveLength(100);
    logger.stop();
  });

  it('forces the skipped row out on flush and on stop', () => {
    const logger = make();
    logger.start();
    for (let index = 0; index < 510; index++) {
      console.log('x');
    }
    logger.flush();
    expect(all().filter((row) => row.skipped === 10)).toHaveLength(1);

    for (let index = 0; index < 520; index++) {
      console.info('y');
    }
    logger.stop();
    expect(all().filter((row) => row.skipped === 20)).toHaveLength(1);
  });

  it('skips the StrictMode dimmed repeat of a line', () => {
    const logger = make();
    logger.start();
    console.log('render');
    console.log('\u001b[2;38;2;124;124;124m%s\u001b[0m', 'render');
    logger.flush();
    expect(all().map((row) => row.message)).toEqual(['render']);
    logger.stop();
  });

  it('keeps only the newest lines when nothing drains a burst', () => {
    capacity = 5;
    const logger = make();
    logger.start();
    for (let index = 0; index < 50; index++) {
      console.warn(`w${index}`);
    }
    logger.flush();
    expect(all().length).toBeLessThanOrEqual(10);
    expect(all().at(-1)?.message).toBe('w49');
    logger.stop();
  });

  it('ignores lines written inside withoutConsoleCapture', async () => {
    const { withoutConsoleCapture } = await import('../src/modules/console');
    const logger = make();
    logger.start();
    withoutConsoleCapture(() => console.warn('inspector hint'));
    console.warn('app');
    logger.flush();
    expect(all().map((row) => row.message)).toEqual(['app']);
    logger.stop();
  });

  it('drops what was captured but not published on clear', () => {
    const logger = make();
    logger.start();
    console.log('gone');
    logger.clear();
    logger.flush();
    expect(all()).toEqual([]);
    logger.stop();
  });

  it('survives a failing store listener and a hostile argument', () => {
    const logger = new ConsoleLogger({
      onEntries: () => {
        throw new Error('store failure');
      },
    });
    const identity = rememberConsole();
    logger.start();
    const hostile = new Proxy(
      {},
      {
        get: () => {
          throw new Error('trap');
        },
        ownKeys: () => {
          throw new Error('trap');
        },
      },
    );
    expect(() => console.log(hostile)).not.toThrow();
    expect(() => logger.flush()).not.toThrow();
    console.warn('after a failed publish');
    expect(() => jest.advanceTimersByTime(250)).not.toThrow();
    expect(() => logger.stop()).not.toThrow();
    identity.expectUntouched();
  });

  it('is idempotent to start twice and stop twice', () => {
    const logger = make();
    const identity = rememberConsole();
    logger.start();
    logger.start();
    console.log('once');
    logger.stop();
    logger.stop();
    expect(all()).toHaveLength(1);
    identity.expectUntouched();
  });
});

describe('AppInspector console logs', () => {
  let restore: () => void;
  const MODULES = {
    network: false,
    actions: false,
    deviceInfo: false,
    performance: false,
    slowScreens: false,
    taps: false,
  };

  beforeEach(() => {
    jest.useFakeTimers();
    AppInspector.stop();
    restore = silenceConsole();
    AppInspector.configure({ modules: MODULES });
    AppInspector.clear();
  });

  afterEach(() => {
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
    restore();
    jest.useRealTimers();
  });

  const logLines = (): string[] =>
    (AppInspector.getSnapshot().logs ?? []).map((row) => row.message);

  it('shows console output in the snapshot after the next tick, and stop restores console', () => {
    const identity = rememberConsole();
    AppInspector.start();
    expect(AppInspector.capturesLogs()).toBe(true);
    console.log('hello', { n: 1 });
    expect(logLines()).toEqual([]);
    jest.advanceTimersByTime(250);
    expect(logLines()).toEqual(['hello {"n":1}']);
    AppInspector.stop();
    expect(AppInspector.capturesLogs()).toBe(false);
    identity.expectUntouched();
  });

  it('publishes pending lines when the app leaves the foreground, without waiting for a tick', () => {
    AppInspector.start();
    console.log('before background');
    expect(logLines()).toEqual([]);
    AppInspector.notifyAppState('background');
    expect(logLines()).toEqual(['before background']);
    console.log('while active');
    AppInspector.notifyAppState('active');
    expect(logLines()).toEqual(['before background']);
  });

  it('publishes pending lines before a fatal error is saved', () => {
    const handlers: Array<(error: unknown, fatal?: boolean) => void> = [];
    const target = globalThis as {
      ErrorUtils?: {
        getGlobalHandler: () => (error: unknown, fatal?: boolean) => void;
        setGlobalHandler: (
          handler: (error: unknown, fatal?: boolean) => void,
        ) => void;
      };
    };
    const previous = target.ErrorUtils;
    let current: (error: unknown, fatal?: boolean) => void = () => undefined;
    target.ErrorUtils = {
      getGlobalHandler: () => current,
      setGlobalHandler: (handler) => {
        current = handler;
        handlers.push(handler);
      },
    };
    try {
      AppInspector.start();
      console.log('last words');
      current(new Error('crash'), true);
      expect(logLines()).toEqual(['last words']);
    } finally {
      AppInspector.stop();
      target.ErrorUtils = previous;
    }
  });

  it('still stops, restores the console and saves when a store listener throws', () => {
    const identity = rememberConsole();
    AppInspector.start();
    const off = AppInspector.subscribe(() => {
      throw new Error('listener failure');
    });
    console.log('pending');
    expect(() => AppInspector.stop()).not.toThrow();
    off();
    expect(AppInspector.isRunning()).toBe(false);
    identity.expectUntouched();
  });

  it('records warn and error in both the timeline and the logs, once each', () => {
    AppInspector.start();
    console.warn('careful');
    console.error('broken');
    jest.advanceTimersByTime(250);
    const timeline = AppInspector.getSnapshot().timeline.filter(
      (event) => event.type === 'error',
    );
    expect(timeline).toHaveLength(2);
    expect(logLines()).toEqual(['careful', 'broken']);
  });

  it('modules.logs false leaves console log/info/debug untouched and still feeds the timeline from warn/error', () => {
    const before = METHODS.map((method) => console[method]);
    AppInspector.configure({ modules: { ...MODULES, logs: false } });
    AppInspector.start();
    expect(AppInspector.capturesLogs()).toBe(false);
    expect(console.log).toBe(before[0]);
    expect(console.info).toBe(before[1]);
    expect(console.debug).toBe(before[2]);
    expect(console.warn).not.toBe(before[3]);
    console.log('nobody records this');
    console.warn('timeline only');
    jest.advanceTimersByTime(1000);
    expect(logLines()).toEqual([]);
    expect(
      AppInspector.getSnapshot().timeline.filter((e) => e.type === 'error'),
    ).toHaveLength(1);
  });

  it('modules.errors false keeps warn/error out of the timeline but in the logs', () => {
    AppInspector.configure({ modules: { ...MODULES, errors: false } });
    AppInspector.start();
    console.warn('logs only');
    jest.advanceTimersByTime(250);
    expect(logLines()).toEqual(['logs only']);
    expect(
      AppInspector.getSnapshot().timeline.filter((e) => e.type === 'error'),
    ).toHaveLength(0);
  });

  it('both flags off leave every console method untouched', () => {
    const identity = rememberConsole();
    AppInspector.configure({
      modules: { ...MODULES, errors: false, logs: false },
    });
    AppInspector.start();
    identity.expectUntouched();
    AppInspector.stop();
  });

  it('a disabled inspector leaves console untouched and records nothing', () => {
    const identity = rememberConsole();
    AppInspector.configure({ enabled: false });
    AppInspector.start();
    console.log('ignored');
    console.error('ignored too');
    jest.advanceTimersByTime(1000);
    identity.expectUntouched();
    expect(logLines()).toEqual([]);
    expect(AppInspector.capturesLogs()).toBe(false);
  });

  it('clear() and clearLogs() empty the logs, including what is not yet published', () => {
    AppInspector.start();
    console.log('a');
    jest.advanceTimersByTime(250);
    console.log('b');
    AppInspector.clearLogs();
    jest.advanceTimersByTime(250);
    expect(logLines()).toEqual([]);
    console.log('c');
    jest.advanceTimersByTime(250);
    AppInspector.clear();
    expect(logLines()).toEqual([]);
  });

  it('keeps no secret anywhere the library stores or exports it', () => {
    const sentinels = [
      'Authorization: Bearer SENTINEL_BEARER',
      { password: 'SENTINEL_PASSWORD' },
      ['x', { token: 'SENTINEL_TOKEN', deep: { secret: 'SENTINEL_SECRET' } }],
      'token=SENTINEL_QUERY&ok=1',
      'https://user:SENTINEL_INFO@host.example/path?api_key=SENTINEL_APIKEY',
      new Error(
        'SENTINEL_JWT eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijk',
      ),
    ];
    AppInspector.start();
    for (const method of ['log', 'info', 'debug', 'warn', 'error'] as const) {
      for (const sentinel of sentinels) {
        console[method](sentinel);
        console[method]('%s', sentinel);
        console[method]('prefix', sentinel);
      }
    }
    AppInspector.notifyAppState('background');
    const everything = JSON.stringify(AppInspector.getSnapshot());
    expect(everything).not.toMatch(
      /SENTINEL_(BEARER|PASSWORD|TOKEN|SECRET|QUERY|INFO|APIKEY)|eyJhbGciOiJIUzI1NiJ9\.eyJzdWIiOiIxIn0/,
    );
    expect((AppInspector.getSnapshot().logs ?? []).length).toBeGreaterThan(50);
  });
});
