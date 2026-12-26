import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppInspector } from '../src/core';
import { InspectorModal } from '../src/ui';

const mockRenders = { timeline: 0, network: 0, performance: 0 };

jest.mock('../src/ui/panel/TimelineTab', () => {
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  const { memo } = jest.requireActual<typeof import('react')>('react');
  // Memoized like the real tab: only changed props re-render it.
  return {
    TimelineTab: memo(() => {
      mockRenders.timeline += 1;
      return <Text>timeline stub</Text>;
    }),
  };
});

jest.mock('../src/ui/panel/NetworkTab', () => {
  const { memo } = jest.requireActual<typeof import('react')>('react');
  return {
    ...jest.requireActual('../src/ui/panel/NetworkTab'),
    NetworkTab: memo(() => {
      mockRenders.network += 1;
      return null;
    }),
  };
});

jest.mock('../src/ui/panel/PerformanceTab', () => {
  const { memo } = jest.requireActual<typeof import('react')>('react');
  return {
    PerformanceTab: memo(() => {
      mockRenders.performance += 1;
      return null;
    }),
  };
});

describe('<InspectorModal /> while the cursor moves', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.clear();
  });

  it('re-renders the tabs only when the cursor is committed', () => {
    const t = Date.now();
    act(() => {
      AppInspector.getTimeline().add({
        type: 'lifecycle',
        label: 'Early',
        timestamp: t - 9000,
      });
      AppInspector.getTimeline().add({
        type: 'lifecycle',
        label: 'Late',
        timestamp: t - 1000,
      });
    });
    render(<InspectorModal visible initialTab="timeline" />);
    fireEvent.press(screen.getByTestId('inspector-pause-toggle'));

    const track = screen.getByTestId('inspector-scrubber-track');
    fireEvent(track, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 44 } },
    });
    const touch = (pageX: number) => ({
      nativeEvent: { pageX, locationX: pageX },
    });

    fireEvent(track, 'responderGrant', touch(300));
    const afterGrant = mockRenders.timeline;
    for (const x of [280, 260, 240, 220, 200, 395]) {
      fireEvent(track, 'responderMove', touch(x));
    }
    expect(mockRenders.timeline).toBe(afterGrant);

    fireEvent(track, 'responderRelease', touch(395));
    expect(mockRenders.timeline).toBe(afterGrant + 1);
  });

  it.each(['network', 'performance'] as const)(
    'leaves the %s tab alone while the cursor shows it the same data',
    (initialTab) => {
      const t = Date.now();
      act(() => {
        AppInspector.getTimeline().add({
          type: 'lifecycle',
          label: 'Early',
          timestamp: t - 9000,
        });
        AppInspector.getStore().pushPerformance({
          timestamp: t - 1000,
          jsFps: 58,
          uiFps: 58,
          jankyFrames: 0,
          longestFrameMs: 20,
        });
      });
      render(<InspectorModal visible initialTab={initialTab} />);
      fireEvent.press(screen.getByTestId('inspector-pause-toggle'));
      const track = screen.getByTestId('inspector-scrubber-track');
      fireEvent(track, 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 44 } },
      });
      const settled = mockRenders[initialTab];
      const near = { nativeEvent: { pageX: 375, locationX: 375 } };
      fireEvent(track, 'responderGrant', near);
      fireEvent(track, 'responderRelease', near);
      expect(
        screen.getByTestId('inspector-scrubber-readout', {
          includeHiddenElements: true,
        }).props.children,
      ).toMatch(/^0\.\d s before pause$/);
      expect(mockRenders[initialTab]).toBe(settled);
    },
  );

  it('leaves the Timeline alone when only live data changes during a pause', () => {
    act(() => {
      AppInspector.getTimeline().add({
        type: 'lifecycle',
        label: 'Early',
        timestamp: Date.now() - 9000,
      });
    });
    render(<InspectorModal visible />);
    fireEvent.press(screen.getByTestId('inspector-pause-toggle'));
    const settled = mockRenders.timeline;

    // The modal re-renders on every live change, whatever the cursor shows.
    act(() => {
      AppInspector.getStore().pushNetwork({
        id: 'n1',
        method: 'GET',
        url: 'https://api.example.com/live',
        status: 200,
        startedAt: Date.now(),
        durationMs: 10,
      });
    });
    expect(mockRenders.timeline).toBe(settled);
  });
});
