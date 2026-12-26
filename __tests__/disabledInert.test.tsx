import { act, render } from '@testing-library/react-native';
import { Text } from 'react-native';
import { InspectorRoot } from '../src/ui';
import { AppInspector } from '../src/core';
import { rememberConsole } from './support/consoleIdentity';

/**
 * A disabled `<InspectorRoot enabled={false}>` must install no hook and keep
 * nothing. Each capture point adds one row: what the app does to feed it, and
 * what the inspector would hold if it had captured anything.
 */
interface CapturePoint {
  name: string;
  feed: () => void;
  retained: () => unknown[];
}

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
      expect(spies.every((spy) => spy.mock.calls.length === 1)).toBe(true);
      spies.forEach((spy) => spy.mockRestore());

      unmount();
      identity.expectUntouched();
    },
  );
});
