import { act, fireEvent, render } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import type { AppStateStatus } from 'react-native';
import { InspectorRoot } from '../src/ui';
import { AppInspector } from '../src/core';
import { resetQuiet } from '../src/core/quiet';
import type { InspectorProblem } from '../src/core/types';
import type { NavigationStateLike } from '../src/modules/navigation';
import { goBack, openSection } from './helpers/shell';

/** A fake React Navigation container ref with a controllable state stream. */
function fakeNavigationRef(initialRoute: string) {
  let current = initialRoute;
  const listeners = new Set<
    (event: { data?: { state?: NavigationStateLike } }) => void
  >();
  return {
    getCurrentRoute: () => ({ name: current }),
    addListener: jest.fn(
      (
        _type: 'state',
        callback: (event: { data?: { state?: NavigationStateLike } }) => void,
      ) => {
        listeners.add(callback);
        return () => listeners.delete(callback);
      },
    ),
    navigate(name: string) {
      current = name;
      const state: NavigationStateLike = { index: 0, routes: [{ name }] };
      listeners.forEach((cb) => cb({ data: { state } }));
    },
    listenerCount: () => listeners.size,
  };
}

describe('<InspectorRoot />', () => {
  beforeEach(() => {
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
  });

  afterEach(() => {
    AppInspector.stop();
  });

  it('renders children and starts capture on mount, stops on unmount', () => {
    const { getByText, unmount } = render(
      <InspectorRoot>
        <Text>Hello app</Text>
      </InspectorRoot>,
    );
    expect(getByText('Hello app')).toBeTruthy();
    expect(AppInspector.isRunning()).toBe(true);
    unmount();
    expect(AppInspector.isRunning()).toBe(false);
  });

  it('is fully inert when disabled', () => {
    const { getByText, queryByLabelText } = render(
      <InspectorRoot enabled={false}>
        <Text>Hello app</Text>
      </InspectorRoot>,
    );
    expect(getByText('Hello app')).toBeTruthy();
    expect(AppInspector.isRunning()).toBe(false);
    expect(queryByLabelText('Open inspector')).toBeNull();
  });

  it('forwards config to configure()', () => {
    const configure = jest.spyOn(AppInspector, 'configure');
    const storage = {
      getItem: () => Promise.resolve(null),
      setItem: () => Promise.resolve(),
      removeItem: () => Promise.resolve(),
    };
    render(
      <InspectorRoot
        storage={storage}
        maxEntries={99}
        modules={{ actions: false }}
      >
        <Text>app</Text>
      </InspectorRoot>,
    );
    expect(configure).toHaveBeenCalledWith({
      enabled: true,
      storage,
      maxEntries: 99,
      modules: { actions: false },
    });
    expect(AppInspector.getConfig().maxEntries).toBe(99);
    expect(AppInspector.getConfig().modules.actions).toBe(false);
    configure.mockRestore();
  });

  describe('onProblem', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      resetQuiet();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    function freeze(): void {
      act(() => {
        AppInspector.getTimeline().trackFreeze(600);
        jest.advanceTimersByTime(300);
      });
    }

    it('forwards the handler to configure() and delivers problems to it', () => {
      const configure = jest.spyOn(AppInspector, 'configure');
      const onProblem = jest.fn<void, [InspectorProblem]>();
      render(
        <InspectorRoot onProblem={onProblem}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      expect(configure).toHaveBeenCalledWith({
        enabled: true,
        onProblem: expect.any(Function),
      });
      freeze();
      expect(onProblem).toHaveBeenCalledTimes(1);
      expect(onProblem.mock.calls[0]?.[0]).toMatchObject({
        kind: 'frozen-frame',
        durationMs: 600,
      });
      configure.mockRestore();
    });

    it('calls the latest handler after a re-render without restarting capture', () => {
      const start = jest.spyOn(AppInspector, 'start');
      const first = jest.fn();
      const second = jest.fn();
      const { rerender } = render(
        <InspectorRoot onProblem={first}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      rerender(
        <InspectorRoot onProblem={second}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      expect(start).toHaveBeenCalledTimes(1);
      freeze();
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
      start.mockRestore();
    });

    it('calls a handler that appears after the first render, without restarting capture', () => {
      const start = jest.spyOn(AppInspector, 'start');
      const onProblem = jest.fn();
      const { rerender } = render(
        <InspectorRoot onProblem={undefined}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      rerender(
        <InspectorRoot onProblem={onProblem}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      freeze();
      expect(onProblem).toHaveBeenCalledTimes(1);
      expect(start).toHaveBeenCalledTimes(1);
      start.mockRestore();
    });

    it('queues nothing once the handler is removed', () => {
      const onProblem = jest.fn();
      const { rerender } = render(
        <InspectorRoot onProblem={onProblem}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      rerender(
        <InspectorRoot onProblem={undefined}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      const timers = jest.getTimerCount();
      act(() => {
        AppInspector.getTimeline().trackFreeze(600);
      });
      expect(jest.getTimerCount()).toBe(timers);
      act(() => {
        jest.advanceTimersByTime(1000);
      });
      expect(onProblem).not.toHaveBeenCalled();
    });

    it('never calls the handler while disabled', () => {
      const configure = jest.spyOn(AppInspector, 'configure');
      const start = jest.spyOn(AppInspector, 'start');
      const onProblem = jest.fn();
      render(
        <InspectorRoot enabled={false} onProblem={onProblem}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      freeze();
      expect(onProblem).not.toHaveBeenCalled();
      expect(configure).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      configure.mockRestore();
      start.mockRestore();
    });

    it('drops a pending problem on unmount', () => {
      const onProblem = jest.fn();
      const { unmount } = render(
        <InspectorRoot onProblem={onProblem}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      act(() => {
        AppInspector.getTimeline().trackFreeze(600);
      });
      unmount();
      act(() => {
        jest.advanceTimersByTime(1000);
      });
      expect(onProblem).not.toHaveBeenCalled();
    });
  });

  describe('AppState', () => {
    function captureAppState(currentState: AppStateStatus) {
      let listener: ((state: AppStateStatus) => void) | undefined;
      const remove = jest.fn();
      jest.spyOn(AppState, 'addEventListener').mockImplementation((_, cb) => {
        listener = cb;
        return { remove };
      });
      Object.defineProperty(AppState, 'currentState', {
        value: currentState,
        configurable: true,
      });
      return {
        remove,
        emit: (state: AppStateStatus) => listener?.(state),
      };
    }

    const originalCurrentState = Object.getOwnPropertyDescriptor(
      AppState,
      'currentState',
    );

    afterEach(() => {
      jest.restoreAllMocks();
      if (originalCurrentState) {
        Object.defineProperty(AppState, 'currentState', originalCurrentState);
      }
    });

    it('forwards every state change and stops listening on unmount', () => {
      const notify = jest.spyOn(AppInspector, 'notifyAppState');
      const { emit, remove } = captureAppState('active');
      const { unmount } = render(
        <InspectorRoot>
          <Text>app</Text>
        </InspectorRoot>,
      );
      notify.mockClear();
      emit('inactive');
      emit('background');
      emit('active');
      expect(notify.mock.calls).toEqual([
        ['inactive'],
        ['background'],
        ['active'],
      ]);
      unmount();
      expect(remove).toHaveBeenCalledTimes(1);
    });

    it('pauses at mount when the app was launched in the background', () => {
      const notify = jest.spyOn(AppInspector, 'notifyAppState');
      captureAppState('background');
      render(
        <InspectorRoot>
          <Text>app</Text>
        </InspectorRoot>,
      );
      expect(notify.mock.calls).toEqual([['background']]);
    });

    it('registers no AppState listener while disabled', () => {
      const notify = jest.spyOn(AppInspector, 'notifyAppState');
      captureAppState('background');
      const add = jest.mocked(AppState.addEventListener);
      add.mockClear();
      render(
        <InspectorRoot enabled={false}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      expect(add).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    });

    it('pauses once when enabled flips on while in the background', () => {
      const notify = jest.spyOn(AppInspector, 'notifyAppState');
      captureAppState('background');
      const { rerender } = render(
        <InspectorRoot enabled={false}>
          <Text>app</Text>
        </InspectorRoot>,
      );
      expect(notify).not.toHaveBeenCalled();
      rerender(
        <InspectorRoot enabled>
          <Text>app</Text>
        </InspectorRoot>,
      );
      expect(notify.mock.calls).toEqual([['background']]);
    });

    it('knows at mount that the app is already in front', () => {
      const notify = jest.spyOn(AppInspector, 'notifyAppState');
      captureAppState('active');
      render(
        <InspectorRoot>
          <Text>app</Text>
        </InspectorRoot>,
      );
      expect(notify.mock.calls).toEqual([['active']]);
      AppInspector.trackPush({});
      expect(AppInspector.getState().pushes?.at(-1)?.appState).toBe(
        'foreground',
      );
    });

    it.each<AppStateStatus>(['inactive', 'unknown'])(
      'forwards nothing at mount for %s',
      (state) => {
        const notify = jest.spyOn(AppInspector, 'notifyAppState');
        captureAppState(state);
        render(
          <InspectorRoot>
            <Text>app</Text>
          </InspectorRoot>,
        );
        expect(notify).not.toHaveBeenCalled();
      },
    );
  });

  it('opens the panel from a badge tap and closes it again', () => {
    const { getByLabelText, getByText, queryByText } = render(
      <InspectorRoot>
        <Text>app</Text>
      </InspectorRoot>,
    );
    expect(queryByText('Inspector')).toBeNull();
    fireEvent.press(getByLabelText('Open inspector'));
    expect(getByText('Inspector')).toBeTruthy();
    fireEvent.press(getByText('Done'));
    expect(queryByText('Inspector')).toBeNull();
  });

  it('toggles the badge from the panel settings', () => {
    const { getByLabelText, getByText, queryByLabelText } = render(
      <InspectorRoot>
        <Text>app</Text>
      </InspectorRoot>,
    );
    fireEvent.press(getByLabelText('Open inspector'));
    openSection('settings');
    fireEvent(getByLabelText('Toggle floating badge'), 'valueChange', false);
    goBack();
    fireEvent.press(getByText('Done'));
    expect(queryByLabelText('Open inspector')).toBeNull();
  });

  it('tracks the initial route and later navigation from the ref alone', () => {
    const track = jest.spyOn(AppInspector, 'trackNavigation');
    const navRef = fakeNavigationRef('Home');
    const { unmount } = render(
      <InspectorRoot navigationRef={navRef}>
        <Text>app</Text>
      </InspectorRoot>,
    );
    expect(track).toHaveBeenCalledWith('Home');

    act(() => navRef.navigate('Checkout'));
    expect(track).toHaveBeenCalledWith('Checkout');
    expect(track).toHaveBeenCalledTimes(2);

    unmount();
    expect(navRef.listenerCount()).toBe(0);
    track.mockRestore();
  });

  it('auto-captures a tap on a pressable child via the tap boundary', () => {
    const begin = jest.spyOn(AppInspector.getInteractionTracker(), 'begin');
    const { getByTestId } = render(
      <InspectorRoot>
        <Text>app</Text>
      </InspectorRoot>,
    );
    const boundary = getByTestId('inspector-tap-boundary');
    const pressableFiber = {
      type: 'RCTView',
      memoizedProps: {},
      return: {
        type: function AddButton() {
          return null;
        },
        memoizedProps: { onPress: () => {}, testID: 'add-todo' },
      },
    };
    fireEvent(boundary, 'touchStart', {
      nativeEvent: { pageX: 10, pageY: 10, timestamp: 1000, touches: [1] },
      _targetInst: pressableFiber,
    });
    fireEvent(boundary, 'touchEnd', {
      nativeEvent: { pageX: 11, pageY: 10, timestamp: 1080, touches: [] },
    });
    expect(begin).toHaveBeenCalledWith('add-todo', {
      nativeTimestampMs: 1080,
      completeOnCommit: true,
      auto: true,
      timeoutMs: 2000,
    });
    begin.mockRestore();
  });

  it('ignores taps that hit nothing pressable', () => {
    const begin = jest.spyOn(AppInspector.getInteractionTracker(), 'begin');
    const { getByTestId } = render(
      <InspectorRoot>
        <Text>app</Text>
      </InspectorRoot>,
    );
    const boundary = getByTestId('inspector-tap-boundary');
    fireEvent(boundary, 'touchStart', {
      nativeEvent: { pageX: 10, pageY: 10, timestamp: 1000, touches: [1] },
      _targetInst: { type: 'RCTView', memoizedProps: {} },
    });
    fireEvent(boundary, 'touchEnd', {
      nativeEvent: { pageX: 10, pageY: 10, timestamp: 1050, touches: [] },
    });
    expect(begin).not.toHaveBeenCalled();
    begin.mockRestore();
  });

  it('drives tap completion from its own commits even with profileRoot={false}', () => {
    const notify = jest.spyOn(
      AppInspector.getInteractionTracker(),
      'notifyCommit',
    );
    const { rerender } = render(
      <InspectorRoot profileRoot={false}>
        <Text>app</Text>
      </InspectorRoot>,
    );
    notify.mockClear();
    rerender(
      <InspectorRoot profileRoot={false}>
        <Text>app updated</Text>
      </InspectorRoot>,
    );
    expect(notify).toHaveBeenCalled();
    notify.mockRestore();
  });

  it('omits the tap boundary when autoCaptureTaps is false', () => {
    const { queryByTestId } = render(
      <InspectorRoot autoCaptureTaps={false}>
        <Text>app</Text>
      </InspectorRoot>,
    );
    expect(queryByTestId('inspector-tap-boundary')).toBeNull();
  });

  it('omits the tap boundary when modules.taps is false', () => {
    const { queryByTestId } = render(
      <InspectorRoot modules={{ taps: false }}>
        <Text>app</Text>
      </InspectorRoot>,
    );
    expect(queryByTestId('inspector-tap-boundary')).toBeNull();
  });

  it('records root render stats via the built-in profiler', () => {
    render(
      <InspectorRoot>
        <Text>app</Text>
      </InspectorRoot>,
    );
    const renders = AppInspector.getState().renders;
    expect(renders.some((stat) => stat.id === 'App')).toBe(true);
  });

  it('skips the root profiler when profileRoot is false', () => {
    render(
      <InspectorRoot profileRoot={false}>
        <Text>app</Text>
      </InspectorRoot>,
    );
    expect(AppInspector.getState().renders).toHaveLength(0);
  });
});
