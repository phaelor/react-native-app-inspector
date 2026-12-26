import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { AppInspector } from '../src/core';
import { InspectorModal } from '../src/ui';
import { CardRow } from '../src/ui/panel/CardRow';
import {
  ThemeProvider,
  darkTheme,
  lightTheme,
  resolveTheme,
} from '../src/ui/theme';
import { makeSocketClass } from './support/fakeSocket';

const style = (testID: string) =>
  StyleSheet.flatten(screen.getByTestId(testID).props.style);

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

const contrast = (a: string, b: string): number => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
};

describe('text token contrast', () => {
  it.each([
    ['light', lightTheme],
    ['dark', darkTheme],
  ])('is at least 4.5:1 in the %s theme', (_name, theme) => {
    const t = resolveTheme(theme);
    const low = [
      'label' as const,
      'secondary' as const,
      'link' as const,
      'goodText' as const,
      'warnText' as const,
      'badText' as const,
    ].flatMap((text) =>
      [t.groupedBg, t.listBg, t.card, t.cardOnList]
        .filter((bg) => contrast(t[text], bg) < 4.5)
        .map((bg) => `${text} on ${bg}`),
    );
    expect(low).toEqual([]);
  });
});

describe('CardRow', () => {
  it('caps a long value so the title keeps its room', () => {
    const value = 'ProductDetailsScreenWithReviewsAndRelated 42';
    render(<CardRow title="Screens" value={value} />);
    const text = screen.getByText(value);
    expect(StyleSheet.flatten(text.props.style).maxWidth).toBe('50%');
    expect(text.props.ellipsizeMode).toBe('middle');
  });
});

describe('header mode and replay card', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.clear();
  });

  it('exposes the mode beside the action label', () => {
    render(<InspectorModal visible />);
    const toggle = () => screen.getByTestId('inspector-pause-toggle');
    expect(toggle().props.accessibilityValue).toEqual({ text: 'Live' });
    fireEvent.press(toggle());
    expect(toggle().props.accessibilityValue).toEqual({ text: 'Paused' });
    expect(toggle().props.accessibilityLabel).toBe('Go live');
  });

  it('has no metrics strip and sits on the colour of the screen', () => {
    const tokens = resolveTheme(lightTheme);
    render(
      <ThemeProvider value={lightTheme}>
        <InspectorModal visible />
      </ThemeProvider>,
    );
    fireEvent.press(screen.getByTestId('inspector-pause-toggle'));
    expect(screen.queryByText('cpu')).toBeNull();
    expect(style('inspector-replay-card').backgroundColor).toBe(tokens.card);
    fireEvent.press(screen.getByTestId('inspector-hub-timeline'));
    expect(style('inspector-replay-card').backgroundColor).toBe(
      tokens.cardOnList,
    );
  });
});

describe('replayed sample', () => {
  const NOW = 1_800_000_000_000;

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    AppInspector.configure();
    AppInspector.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // The replay card shows no figures of its own; the overview follows it.
  it('shows the sample at the cursor on the overview', () => {
    act(() => {
      AppInspector.getTimeline().add({
        type: 'lifecycle',
        label: 'first',
        timestamp: NOW - 9000,
      });
      AppInspector.getStore().pushPerformance({
        timestamp: NOW - 2000,
        jsFps: 41,
        uiFps: 41,
        jankyFrames: 0,
        longestFrameMs: 16,
      });
    });
    render(<InspectorModal visible />);
    fireEvent.press(screen.getByTestId('inspector-pause-toggle'));
    expect(screen.getByLabelText('UI fps, 41')).toBeTruthy();
    const track = screen.getByTestId('inspector-scrubber-track');
    fireEvent(track, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 44 } },
    });
    // Before the first sample there is nothing near the cursor.
    fireEvent(track, 'responderGrant', {
      nativeEvent: { pageX: 0, locationX: 0 },
    });
    expect(screen.getByLabelText('UI fps, —')).toBeTruthy();
  });
});

describe('socket states', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    act(() => {
      AppInspector.stop();
    });
    AppInspector.setSocketEnvironment(null);
    AppInspector.configure();
    jest.useRealTimers();
  });

  it('uses the text tokens', () => {
    const Socket = makeSocketClass();
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
    AppInspector.setSocketEnvironment({
      getWebSocket: () => Socket,
      getDevContext: () => ({ scriptUrl: undefined }),
    });
    AppInspector.start();
    render(
      <ThemeProvider value={lightTheme}>
        <InspectorModal visible initialTab="network" />
      </ThemeProvider>,
    );
    fireEvent.press(screen.getByTestId('inspector-network-segment-sockets'));
    act(() => {
      new Socket('wss://ws.example.com/a').open();
      jest.advanceTimersByTime(250);
    });
    expect(StyleSheet.flatten(screen.getByText('Open').props.style).color).toBe(
      resolveTheme(lightTheme).goodText,
    );
  });
});
