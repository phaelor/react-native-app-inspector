import { act, render } from '@testing-library/react-native';
import { Text } from 'react-native';
import { InspectorRoot } from '../src/ui';
import { AppInspector } from '../src/core';
import { rememberConsole } from './support/consoleIdentity';
import { makeSocketClass } from './support/fakeSocket';

/**
 * A disabled `<InspectorRoot enabled={false}>` must install no hook and keep
 * nothing. Each capture point adds one row: what the app does to feed it, and
 * what the inspector would hold if it had captured anything.
 */
interface CapturePoint {
  name: string;
  feed: () => void;
  retained: () => unknown[];
  /** Calls `feed` makes to each console method. */
  consoleCalls: number;
}

/** Reads of the notification handed to `trackPush`. */
const pushReads: string[] = [];

const CAPTURE_POINTS: CapturePoint[] = [
  {
    name: 'console logs',
    feed: () => {
      console.log('l');
      console.info('i');
      console.debug('d');
      console.warn('w');
      console.error('e');
    },
    retained: () => AppInspector.getSnapshot().logs ?? [],
    consoleCalls: 1,
  },
  {
    name: 'push notifications',
    feed: () => {
      AppInspector.trackPush({
        get title() {
          pushReads.push('title');
          return 't';
        },
      });
    },
    retained: () => [
      ...(AppInspector.getSnapshot().pushes ?? []),
      ...pushReads,
    ],
    consoleCalls: 0,
  },
];

describe('a disabled InspectorRoot', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
  });

  afterEach(() => {
    AppInspector.stop();
    jest.useRealTimers();
  });

  it.each(CAPTURE_POINTS.map((point) => [point.name, point] as const))(
    'captures nothing and leaves the console untouched: %s',
    (_name, point) => {
      const identity = rememberConsole();
      const { getByText, unmount } = render(
        <InspectorRoot enabled={false}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      expect(getByText('app')).toBeTruthy();
      identity.expectUntouched();

      const spies = (['log', 'info', 'debug', 'warn', 'error'] as const).map(
        (method) => jest.spyOn(console, method).mockImplementation(() => {}),
      );
      point.feed();
      act(() => {
        jest.advanceTimersByTime(2000);
      });
      expect(point.retained()).toEqual([]);
      for (const spy of spies) {
        expect(spy).toHaveBeenCalledTimes(point.consoleCalls);
      }
      spies.forEach((spy) => spy.mockRestore());

      unmount();
      identity.expectUntouched();
    },
  );

  it('leaves WebSocket.prototype untouched', () => {
    const Socket = makeSocketClass();
    const send = Socket.prototype.send;
    AppInspector.setSocketEnvironment({
      getWebSocket: () => Socket,
      getDevContext: () => ({ scriptUrl: undefined }),
    });
    const untouched = () =>
      Socket.prototype.send === send &&
      !Object.hasOwn(Socket.prototype, 'dispatchEvent');
    const tree = (enabled: boolean) => (
      <InspectorRoot enabled={enabled}>
        <Text>app</Text>
      </InspectorRoot>
    );
    try {
      const { rerender, unmount } = render(tree(false));
      new Socket('wss://api.example.com/live').open();
      expect(untouched()).toBe(true);
      expect(AppInspector.getSnapshot().sockets).toEqual([]);

      // The same wiring does patch once enabled.
      rerender(tree(true));
      expect(untouched()).toBe(false);
      unmount();
    } finally {
      AppInspector.stop();
      AppInspector.setSocketEnvironment(null);
    }
  });
});
