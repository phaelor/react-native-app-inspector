import { AppInspector } from '../src';

// The module object itself: `import *` would give this file its own copy.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ReactNative = require('react-native') as object;

describe('the React Native clipboard fallback', () => {
  const warn = console.warn;
  const descriptor = Object.getOwnPropertyDescriptor(ReactNative, 'Clipboard');
  const setString = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    console.warn = jest.fn();
    // React Native warns when the deprecated property is read.
    Object.defineProperty(ReactNative, 'Clipboard', {
      configurable: true,
      get: () => {
        console.warn('Clipboard has been extracted');
        return { setString };
      },
    });
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
    AppInspector.start();
  });

  afterEach(() => {
    AppInspector.stop();
    jest.useRealTimers();
    if (descriptor) {
      Object.defineProperty(ReactNative, 'Clipboard', descriptor);
    }
    console.warn = warn;
  });

  it('copies without adding its own warning to the captured logs', () => {
    expect(AppInspector.copyToClipboard('text')).toBe(true);
    console.warn('from the app');
    // Log lines are published in batches.
    jest.advanceTimersByTime(300);

    expect(setString).toHaveBeenCalledWith('text');
    const { logs, timeline } = AppInspector.getSnapshot();
    expect(logs?.map((entry) => entry.message)).toEqual(['from the app']);
    expect(
      timeline.filter((event) => event.label.includes('Clipboard')),
    ).toHaveLength(0);
  });
});
