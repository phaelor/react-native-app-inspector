import {
  installConsoleSink,
  withoutConsoleCapture,
  type ConsoleMethodName,
} from '../src/modules/console/hook';

const METHODS: ConsoleMethodName[] = ['log', 'info', 'debug', 'warn', 'error'];

describe('console hook', () => {
  const saved = {} as Record<ConsoleMethodName, (...args: unknown[]) => void>;
  let printed: Array<[ConsoleMethodName, unknown[]]>;
  let originals: Record<ConsoleMethodName, (...args: unknown[]) => void>;

  beforeEach(() => {
    printed = [];
    originals = {} as typeof originals;
    for (const method of METHODS) {
      saved[method] = console[method];
      const fake = (...args: unknown[]): void => {
        printed.push([method, args]);
      };
      originals[method] = fake;
      console[method] = fake;
    }
  });

  afterEach(() => {
    for (const method of METHODS) {
      console[method] = saved[method];
    }
  });

  it('runs the sink first, then forwards the arguments to the original', () => {
    const order: string[] = [];
    originals.warn = (...args: unknown[]): void => {
      order.push(`original:${String(args[0])}`);
    };
    console.warn = originals.warn;
    const off = installConsoleSink(['warn'], (_method, args) => {
      order.push(`sink:${String(args[0])}`);
    });
    console.warn('a', 1);
    off();
    expect(order).toEqual(['sink:a', 'original:a']);
  });

  it('wraps only the requested methods and restores them by identity', () => {
    const off = installConsoleSink(['warn', 'error'], () => undefined);
    expect(console.warn).not.toBe(originals.warn);
    expect(console.error).not.toBe(originals.error);
    expect(console.log).toBe(originals.log);
    expect(console.info).toBe(originals.info);
    off();
    for (const method of METHODS) {
      expect(console[method]).toBe(originals[method]);
    }
  });

  it('shares one wrapper between subscribers and restores with the last', () => {
    const first = jest.fn();
    const second = jest.fn();
    const offFirst = installConsoleSink(['warn'], first);
    const wrapper = console.warn;
    const offSecond = installConsoleSink(['warn', 'log'], second);
    expect(console.warn).toBe(wrapper);

    console.warn('x');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    console.log('y');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);

    offFirst();
    expect(console.warn).toBe(wrapper);
    expect(console.log).not.toBe(originals.log);
    offSecond();
    expect(console.warn).toBe(originals.warn);
    expect(console.log).toBe(originals.log);
  });

  it('unsubscribing twice does not touch another subscriber', () => {
    const kept = jest.fn();
    const off = installConsoleSink(['warn'], () => undefined);
    const offKept = installConsoleSink(['warn'], kept);
    off();
    off();
    console.warn('still captured');
    expect(kept).toHaveBeenCalledTimes(1);
    offKept();
    expect(console.warn).toBe(originals.warn);
  });

  it('restores a foreign wrapper that was already in place', () => {
    const foreign = jest.fn((...args: unknown[]) =>
      originals.warn.apply(console, args),
    );
    console.warn = foreign;
    const sink = jest.fn();
    const off = installConsoleSink(['warn'], sink);
    console.warn('through both');
    expect(sink).toHaveBeenCalledTimes(1);
    expect(foreign).toHaveBeenCalledTimes(1);
    off();
    expect(console.warn).toBe(foreign);
  });

  it('leaves a wrapper installed on top of ours alone and goes inert', () => {
    const sink = jest.fn();
    const off = installConsoleSink(['warn'], sink);
    const ours = console.warn;
    const foreign = jest.fn((...args: unknown[]) => ours.apply(console, args));
    console.warn = foreign;

    off();
    expect(console.warn).toBe(foreign);
    console.warn('after');
    expect(sink).not.toHaveBeenCalled();
    expect(printed).toEqual([['warn', ['after']]]);
  });

  it('does not capture twice when re-subscribed under a foreign wrapper', () => {
    const first = jest.fn();
    const off = installConsoleSink(['warn'], first);
    const ours = console.warn;
    console.warn = (...args: unknown[]) => ours.apply(console, args);
    off();

    const second = jest.fn();
    const offSecond = installConsoleSink(['warn'], second);
    console.warn('once');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(printed).toHaveLength(1);
    offSecond();
  });

  it('counts a console call made by the original itself', () => {
    const sink = jest.fn();
    originals.warn = (...args: unknown[]): void => {
      printed.push(['warn', args]);
      console.error('from inside warn');
    };
    console.warn = originals.warn;
    const off = installConsoleSink(['warn', 'error'], sink);
    console.warn('outer');
    expect(sink.mock.calls.map(([method]) => method)).toEqual([
      'warn',
      'error',
    ]);
    off();
  });

  it('ignores console calls the sink makes itself', () => {
    const sink = jest.fn(() => {
      console.warn('noise from the sink');
    });
    const off = installConsoleSink(['warn'], sink);
    console.warn('real');
    expect(sink).toHaveBeenCalledTimes(1);
    expect(printed.map(([, args]) => args[0])).toEqual([
      'noise from the sink',
      'real',
    ]);
    off();
  });

  it('keeps the app call working and the other sinks running when a sink throws', () => {
    const offThrowing = installConsoleSink(['error'], () => {
      throw new Error('sink failure');
    });
    const healthy = jest.fn();
    const offHealthy = installConsoleSink(['error'], healthy);
    expect(() => console.error('boom')).not.toThrow();
    expect(healthy).toHaveBeenCalledTimes(1);
    expect(printed).toEqual([['error', ['boom']]]);
    offThrowing();
    offHealthy();
  });

  it('withoutConsoleCapture hides a call from sinks but still prints it', () => {
    const sink = jest.fn();
    const off = installConsoleSink(['warn'], sink);
    const result = withoutConsoleCapture(() => {
      console.warn('inspector hint');
      return 42;
    });
    expect(result).toBe(42);
    expect(sink).not.toHaveBeenCalled();
    expect(printed).toEqual([['warn', ['inspector hint']]]);
    console.warn('app');
    expect(sink).toHaveBeenCalledTimes(1);
    off();
  });

  it('withoutConsoleCapture resets when the callback throws', () => {
    const sink = jest.fn();
    const off = installConsoleSink(['warn'], sink);
    expect(() =>
      withoutConsoleCapture(() => {
        throw new Error('x');
      }),
    ).toThrow('x');
    console.warn('after');
    expect(sink).toHaveBeenCalledTimes(1);
    off();
  });

  it('two copies of the module capture independently and restore in order', () => {
    const first = jest.fn();
    const offFirst = installConsoleSink(['warn'], first);
    const firstWrapper = console.warn;

    let secondCopy!: typeof import('../src/modules/console/hook');
    jest.isolateModules(() => {
      secondCopy = require('../src/modules/console/hook');
    });
    const second = jest.fn();
    const offSecond = secondCopy.installConsoleSink(['warn'], second);

    console.warn('both');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    // Stopping in install order leaves the later wrapper in place, inert for the first.
    offFirst();
    expect(console.warn).not.toBe(originals.warn);
    console.warn('second only');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);

    offSecond();
    expect(console.warn).toBe(firstWrapper);
    expect(printed).toHaveLength(2);
  });
});
