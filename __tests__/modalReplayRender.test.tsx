import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppInspector } from '../src/core';
import { InspectorModal } from '../src/ui';

const mockRenders = { timeline: 0 };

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
    render(<InspectorModal visible />);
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
