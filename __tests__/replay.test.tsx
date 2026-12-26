import { useEffect } from 'react';
import type { ReactElement } from 'react';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { InspectorState } from '../src/core';
import { isQuiet, resetQuiet } from '../src/core/quiet';
import { InspectorStore } from '../src/core/store';
import type { PerformanceSample, TimelineEvent } from '../src/core/types';
import { ReplayCard } from '../src/ui/panel/ReplayCard';
import {
  darkTheme,
  lightTheme,
  resolveTheme,
  ThemeProvider,
} from '../src/ui/theme';
import type { Theme } from '../src/ui/theme';
import { inspectorUiRenderPending } from '../src/ui/uiRenderMark';
import { useReplay } from '../src/ui/replay/useReplay';

const NOW = 1_800_000_000_000;

function ev(
  id: string,
  timestamp: number,
  patch: Partial<TimelineEvent> = {},
): TimelineEvent {
  return {
    id,
    type: 'lifecycle',
    label: id,
    timestamp,
    sinceStartMs: timestamp - NOW,
    severity: 'info',
    ...patch,
  };
}

function sm(timestamp: number): PerformanceSample {
  return {
    timestamp,
    jsFps: 41,
    uiFps: 41,
    jankyFrames: 0,
    longestFrameMs: 16,
  };
}

function liveState(patch: Partial<InspectorState> = {}): InspectorState {
  return { ...new InspectorStore().getState(), ...patch };
}

const live = liveState({
  timeline: [
    ev('a', NOW - 9000),
    ev('b', NOW - 5000, { type: 'error', severity: 'error' }),
    ev('c', NOW - 1000),
  ],
  performance: [sm(NOW - 8000), sm(NOW - 2000)],
});

const commits: number[] = [];

function Harness({
  state,
  theme,
}: {
  state: InspectorState;
  theme?: Theme;
}): ReactElement | null {
  const replay = useReplay(state, null);
  const { pause, setT } = replay;
  useEffect(() => {
    pause();
  }, [pause]);
  if (!replay.replay) {
    return null;
  }
  const card = (
    <ReplayCard
      replay={replay.replay}
      onCommit={(t) => {
        commits.push(t);
        setT(t);
      }}
    />
  );
  return theme ? <ThemeProvider value={theme}>{card}</ThemeProvider> : card;
}

// Track 400 pt wide: the rail spans x 10..390 for NOW - 9000..NOW.
const xAt = (msBefore: number): number => 10 + 380 * (1 - msBefore / 9000);

function mount(state = live, theme?: Theme): ReturnType<typeof render> {
  const view = render(<Harness state={state} theme={theme} />);
  const track = screen.queryByTestId('inspector-scrubber-track');
  if (track) {
    fireEvent(track, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 44 } },
    });
  }
  return view;
}

const touch = (pageX: number) => ({
  nativeEvent: { pageX, locationX: pageX },
});

const readout = (): string => {
  const node = screen.getByTestId('inspector-scrubber-readout', {
    includeHiddenElements: true,
  });
  return String(node.props.children);
};

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  commits.length = 0;
  resetQuiet();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('ReplayCard', () => {
  it('opens parked at the pause with the track described to a screen reader', () => {
    mount();
    expect(readout()).toBe('At pause');
    const track = screen.getByTestId('inspector-scrubber-track');
    expect(track.props.accessibilityRole).toBe('adjustable');
    expect(track.props.accessibilityLabel).toBe('Replay position');
    expect(track.props.accessibilityValue.text).toMatch(/^At pause, /);
    expect(
      screen.getByTestId('inspector-scrubber-next').props.accessibilityState
        .disabled,
    ).toBe(true);
    expect(
      screen.getByTestId('inspector-scrubber-prev').props.accessibilityLabel,
    ).toBe('Previous event');
  });

  it('shows the sample at the cursor', () => {
    mount();
    expect(screen.getByTestId('inspector-scrubber-sample')).toHaveTextContent(
      '41 fps',
    );
    // Before the first sample there is nothing near the cursor.
    fireEvent(
      screen.getByTestId('inspector-scrubber-track'),
      'responderGrant',
      touch(0),
    );
    expect(screen.queryByTestId('inspector-scrubber-sample')).toBeNull();
  });

  it('steps event by event, past the samples, and disables at the ends', () => {
    mount();
    const prev = screen.getByTestId('inspector-scrubber-prev');
    const next = screen.getByTestId('inspector-scrubber-next');
    fireEvent.press(prev);
    expect(readout()).toBe('1.0 s before pause');
    fireEvent.press(prev);
    expect(readout()).toBe('5.0 s before pause');
    fireEvent.press(next);
    expect(readout()).toBe('1.0 s before pause');
    for (let i = 0; i < 6; i++) {
      fireEvent.press(prev);
    }
    expect(readout()).toBe('9.0 s before pause');
    expect(prev.props.accessibilityState.disabled).toBe(true);
    expect(next.props.accessibilityState.disabled).toBe(false);
    expect(commits.at(-1)).toBe(NOW - 9000);
  });

  it('steps a second at a time when there are samples but no events', () => {
    mount(liveState({ performance: [sm(NOW - 8000), sm(NOW - 2500)] }));
    const prev = screen.getByTestId('inspector-scrubber-prev');
    fireEvent.press(prev);
    fireEvent.press(prev);
    expect(readout()).toBe('2.0 s before pause');
  });

  describe('for a screen reader', () => {
    const { OS } = Platform;
    let said: jest.SpyInstance;
    const adjust = (actionName: string): void => {
      fireEvent(
        screen.getByTestId('inspector-scrubber-track'),
        'accessibilityAction',
        { nativeEvent: { actionName } },
      );
    };
    beforeEach(() => {
      said = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => undefined);
    });
    afterEach(() => {
      Platform.OS = OS;
      said.mockRestore();
    });

    it('says the new position once on Android', () => {
      Platform.OS = 'android';
      mount();
      adjust('decrement');
      expect(said).toHaveBeenCalledTimes(1);
      expect(said.mock.calls[0]?.[0]).toMatch(
        /^1\.0 seconds before pause, .*, c$/,
      );
      adjust('increment');
      adjust('increment');
      expect(said).toHaveBeenCalledTimes(2);
    });

    it('leaves it to VoiceOver on iOS', () => {
      Platform.OS = 'ios';
      mount();
      adjust('decrement');
      expect(said).not.toHaveBeenCalled();
    });

    it('does not move on a double tap', () => {
      mount();
      const track = screen.getByTestId('inspector-scrubber-track');
      expect(track.props.onAccessibilityTap).toBeDefined();
      fireEvent(track, 'accessibilityTap');
      expect(readout()).toBe('At pause');
    });

    it('reads the position as text when there is no track to speak it', () => {
      mount(liveState({ timeline: [ev('a', NOW - 600)] }));
      expect(screen.getByTestId('inspector-scrubber-readout')).toBeTruthy();
    });
  });

  it('keeps committing after the clock is set back', () => {
    mount();
    const track = screen.getByTestId('inspector-scrubber-track');
    fireEvent(track, 'responderGrant', touch(xAt(4000)));
    jest.setSystemTime(NOW - 3_600_000);
    fireEvent(track, 'responderMove', touch(xAt(3000)));
    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(commits).toHaveLength(2);
    expect(commits[1]).toBeCloseTo(NOW - 3000, -1);
  });

  it('moves a step on the increment and decrement actions', () => {
    mount();
    const track = screen.getByTestId('inspector-scrubber-track');
    fireEvent(track, 'accessibilityAction', {
      nativeEvent: { actionName: 'decrement' },
    });
    expect(readout()).toBe('1.0 s before pause');
    fireEvent(track, 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
    expect(readout()).toBe('At pause');
  });

  it('follows the finger, clamps at both ends and commits on release', () => {
    mount();
    const track = screen.getByTestId('inspector-scrubber-track');
    fireEvent(track, 'responderGrant', touch(xAt(4500)));
    expect(readout()).toBe('4.5 s before pause');
    fireEvent(track, 'responderMove', touch(-80));
    expect(readout()).toBe('9.0 s before pause');
    fireEvent(track, 'responderMove', touch(900));
    expect(readout()).toBe('At pause');
    fireEvent(track, 'responderMove', touch(xAt(3000)));
    fireEvent(track, 'responderRelease', touch(xAt(3000)));
    expect(commits.at(-1)).toBeCloseTo(NOW - 3000, -1);
    expect(readout()).toBe('3.0 s before pause');
  });

  it('snaps a tap to a nearby problem mark but not a drag', () => {
    mount();
    const track = screen.getByTestId('inspector-scrubber-track');
    fireEvent(track, 'responderGrant', touch(xAt(5000) + 5));
    fireEvent(track, 'responderRelease', touch(xAt(5000) + 5));
    expect(commits.at(-1)).toBe(NOW - 5000);

    fireEvent(track, 'responderGrant', touch(xAt(5000) - 30));
    fireEvent(track, 'responderMove', touch(xAt(5000) + 5));
    fireEvent(track, 'responderRelease', touch(xAt(5000) + 5));
    expect(commits.at(-1)).not.toBe(NOW - 5000);
  });

  it('tells the modal about the cursor at most every 100 ms', () => {
    mount();
    const track = screen.getByTestId('inspector-scrubber-track');
    fireEvent(track, 'responderGrant', touch(xAt(4000)));
    expect(commits).toHaveLength(1);
    fireEvent(track, 'responderMove', touch(xAt(3900)));
    fireEvent(track, 'responderMove', touch(xAt(3800)));
    fireEvent(track, 'responderMove', touch(xAt(3700)));
    expect(commits).toHaveLength(1);

    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(commits).toHaveLength(2);
    expect(commits[1]).toBeCloseTo(NOW - 3700, -1);

    fireEvent(track, 'responderMove', touch(xAt(3000)));
    fireEvent(track, 'responderRelease', touch(xAt(3000)));
    expect(commits).toHaveLength(3);
    expect(commits[2]).toBeCloseTo(NOW - 3000, -1);
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(commits).toHaveLength(3);
  });

  it('keeps the problem hooks quiet while the cursor commits', () => {
    mount();
    expect(isQuiet()).toBe(false);
    fireEvent.press(screen.getByTestId('inspector-scrubber-prev'));
    expect(isQuiet()).toBe(true);
  });

  it("marks its own renders as the inspector's", () => {
    mount();
    expect(inspectorUiRenderPending()).toBe(true);
  });

  it('draws one tick per problem and keeps the knob under the cursor', () => {
    mount();
    expect(
      screen.getAllByTestId('inspector-scrubber-tick-problem'),
    ).toHaveLength(1);
    const knob = StyleSheet.flatten(
      screen.getByTestId('inspector-scrubber-knob').props.style,
    );
    expect(knob.left + knob.width / 2).toBeCloseTo(390, 5);
    fireEvent(
      screen.getByTestId('inspector-scrubber-track'),
      'responderGrant',
      touch(xAt(4500)),
    );
    const touched = StyleSheet.flatten(
      screen.getByTestId('inspector-scrubber-knob').props.style,
    );
    expect(touched.width).toBeGreaterThan(knob.width);
    expect(touched.left + touched.width / 2).toBeCloseTo(xAt(4500), 5);
  });

  it('has nothing to drag with under a second of data', () => {
    mount(
      liveState({
        timeline: [ev('a', NOW - 600), ev('b', NOW - 100)],
      }),
    );
    expect(screen.queryByTestId('inspector-scrubber-track')).toBeNull();
    expect(
      screen.getByText('Nothing to scrub: less than a second of data.'),
    ).toBeTruthy();
  });

  it.each([
    ['light', lightTheme],
    ['dark', darkTheme],
  ])('takes its colours from the %s theme', (_name, theme) => {
    mount(live, theme);
    const knob = StyleSheet.flatten(
      screen.getByTestId('inspector-scrubber-knob').props.style,
    );
    expect(knob.backgroundColor).toBe(resolveTheme(theme).primary);
    const tick = StyleSheet.flatten(
      screen.getByTestId('inspector-scrubber-tick-problem').props.style,
    );
    expect(tick.backgroundColor).toBe(resolveTheme(theme).badText);
  });
});
