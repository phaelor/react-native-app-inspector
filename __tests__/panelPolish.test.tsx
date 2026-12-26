import {
  act,
  fireEvent,
  render,
  renderHook,
} from '@testing-library/react-native';
import { InspectorModal } from '../src/ui';
import { AppInspector } from '../src/core';
import { CopyButton } from '../src/ui/panel/CopyButton';
import {
  overflowEdges,
  revealOffset,
  useTabOverflow,
} from '../src/ui/panel/TabOverflowHint';
import { darkTheme } from '../src/ui/theme';

describe('CopyButton', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    AppInspector.stop();
    AppInspector.configure();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows Copied for 1.5 s after a copy that worked', () => {
    const setString = jest.fn();
    AppInspector.configure({ clipboard: { setString } });
    const { getByText } = render(
      <CopyButton label="Copy it" getText={() => 'text'} />,
    );
    fireEvent.press(getByText('Copy it'));
    expect(setString).toHaveBeenCalledWith('text');
    expect(getByText('Copied ✓')).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(1500);
    });
    expect(getByText('Copy it')).toBeTruthy();
  });

  it('shows Copy failed for 1.5 s when the clipboard throws', () => {
    AppInspector.configure({
      clipboard: {
        setString: () => {
          throw new Error('denied');
        },
      },
    });
    const { getByText, queryByText } = render(
      <CopyButton label="Copy it" getText={() => 'text'} />,
    );
    fireEvent.press(getByText('Copy it'));
    expect(getByText('Copy failed')).toBeTruthy();
    expect(queryByText('Copied ✓')).toBeNull();
    act(() => {
      jest.advanceTimersByTime(1500);
    });
    expect(getByText('Copy it')).toBeTruthy();
  });
});

describe('tab strip overflow', () => {
  it('finds the edges that have more tabs behind them', () => {
    expect(overflowEdges(0, 300, 300)).toEqual({ start: false, end: false });
    expect(overflowEdges(0, 300, 900)).toEqual({ start: false, end: true });
    expect(overflowEdges(300, 300, 900)).toEqual({ start: true, end: true });
    expect(overflowEdges(600, 300, 900)).toEqual({ start: true, end: false });
    expect(overflowEdges(0, 0, 900)).toEqual({ start: false, end: false });
  });

  it('scrolls a tab into view only when it is cut off', () => {
    expect(revealOffset(0, 300, { x: 100, width: 80 })).toBeNull();
    expect(revealOffset(0, 300, { x: 400, width: 80 })).toBe(204);
    expect(revealOffset(500, 300, { x: 100, width: 80 })).toBe(76);
    expect(revealOffset(500, 300, { x: 10, width: 80 })).toBe(0);
    // The strip is not measured yet: scrolling would be a guess.
    expect(revealOffset(0, 0, { x: 0, width: 80 })).toBeNull();
  });

  function strip(getByTestId: ReturnType<typeof render>['getByTestId']) {
    return getByTestId('inspector-tabs');
  }

  it('shows a chevron on the side that has more tabs', () => {
    AppInspector.stop();
    AppInspector.configure();
    const { getByTestId, queryByTestId } = render(<InspectorModal visible />);
    const tabs = strip(getByTestId);
    expect(queryByTestId('inspector-tabs-more-end')).toBeNull();
    act(() => {
      fireEvent(tabs, 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 40 } },
      });
      fireEvent(tabs, 'contentSizeChange', 900, 40);
    });
    expect(queryByTestId('inspector-tabs-more-end')).not.toBeNull();
    expect(queryByTestId('inspector-tabs-more-start')).toBeNull();
    fireEvent.scroll(tabs, {
      nativeEvent: { contentOffset: { x: 600, y: 0 } },
    });
    expect(queryByTestId('inspector-tabs-more-end')).toBeNull();
    expect(queryByTestId('inspector-tabs-more-start')).not.toBeNull();
  });
});

describe('useTabOverflow', () => {
  const layout = (x: number, width: number) =>
    ({ nativeEvent: { layout: { x, y: 0, width, height: 40 } } }) as never;
  const scrolled = (x: number) =>
    ({ nativeEvent: { contentOffset: { x, y: 0 } } }) as never;

  function mount() {
    const scrollTo = jest.fn();
    const hook = renderHook(
      ({ visible }: { visible: boolean }) => useTabOverflow('logs', visible),
      { initialProps: { visible: true } },
    );
    hook.result.current.scrollRef.current = { scrollTo } as never;
    const measure = () =>
      act(() => {
        hook.result.current.onItemLayout('logs')(layout(500, 60));
        hook.result.current.onLayout(layout(0, 300));
        hook.result.current.onContentSizeChange(700);
      });
    return { ...hook, scrollTo, measure };
  }

  it('leaves the strip where the user put it when a badge resizes the tab', () => {
    const { result, scrollTo, measure } = mount();
    measure();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    act(() => result.current.onScroll(scrolled(0)));
    act(() => result.current.onItemLayout('logs')(layout(500, 70)));
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('starts over when the inspector is reopened', () => {
    const { result, rerender, scrollTo, measure } = mount();
    measure();
    act(() => result.current.onScroll(scrolled(284)));
    expect(result.current.edges.start).toBe(true);
    rerender({ visible: false });
    rerender({ visible: true });
    measure();
    expect(result.current.edges).toEqual({ start: false, end: true });
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });
});

describe('monospace font', () => {
  function monoOn(os: 'ios' | 'android'): unknown {
    let family: unknown;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { Platform } = require('react-native');
      Platform.select = (spec: Record<string, unknown>) =>
        os in spec ? spec[os] : spec.default;
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { makePanelStyles } = require('../src/ui/panel/styles');
      family = makePanelStyles(darkTheme).codeText.fontFamily;
    });
    return family;
  }

  it('uses Menlo on iOS and the system monospace on Android, never Courier', () => {
    expect(monoOn('ios')).toBe('Menlo');
    expect(monoOn('android')).toBe('monospace');
  });
});
