import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Keyboard, Modal, StyleSheet } from 'react-native';
import { AppInspector } from '../src/core';
import type { NetworkLogEntry } from '../src/core/types';
import { InspectorModal } from '../src/ui';
import { CodeCard } from '../src/ui/panel/CodeCard';
import { DetailRows } from '../src/ui/panel/DetailRows';
import { EmptyState } from '../src/ui/panel/EmptyState';
import { LineChart } from '../src/ui/panel/LineChart';
import { ListItem } from '../src/ui/panel/ListItem';
import { PrimaryButton } from '../src/ui/panel/PrimaryButton';
import { SecondaryButton } from '../src/ui/panel/SecondaryButton';
import { setAppearance } from '../src/ui/appearance';
import {
  ThemeProvider,
  darkTheme,
  lightTheme,
  resolveTheme,
  type Theme,
} from '../src/ui/theme';
import {
  resetController,
  seedPreviousSession,
} from './helpers/previousSession';
import { goBack, openSection } from './helpers/shell';

const mockRenders = { stats: 0, rows: 0 };

// Stands in for a restyled section that draws its own header.
jest.mock('../src/ui/panel/ScreensTab', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  const { LargeTitle } = jest.requireActual<
    typeof import('../src/ui/panel/LargeTitle')
  >('../src/ui/panel/LargeTitle');
  return {
    ScreensTab: function ClaimingSection() {
      const [own, setOwn] = useState(true);
      return (
        <>
          {own ? <LargeTitle title="Screens" subtitle="Own header" /> : null}
          <Text onPress={() => setOwn(false)}>Release header</Text>
        </>
      );
    },
  };
});

jest.mock('../src/ui/panel/StatCard', () => {
  const actual = jest.requireActual<typeof import('../src/ui/panel/StatCard')>(
    '../src/ui/panel/StatCard',
  );
  return {
    StatCard: (props: Parameters<typeof actual.StatCard>[0]) => {
      mockRenders.stats += 1;
      return actual.StatCard(props);
    },
  };
});

jest.mock('../src/ui/panel/CardRow', () => {
  const actual = jest.requireActual<typeof import('../src/ui/panel/CardRow')>(
    '../src/ui/panel/CardRow',
  );
  return {
    CardRow: (props: Parameters<typeof actual.CardRow>[0]) => {
      mockRenders.rows += 1;
      return actual.CardRow(props);
    },
  };
});

// Stands in for a section that links to a request.
jest.mock('../src/ui/panel/StartupTab', () => {
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  const { useInspectorNavigation } = jest.requireActual<
    typeof import('../src/ui/panel/navigation')
  >('../src/ui/panel/navigation');
  return {
    StartupTab: function StartupLink() {
      const { openRequest } = useInspectorNavigation();
      return <Text onPress={() => openRequest('r1')}>Open request</Text>;
    },
  };
});

function pushRequest(over: Partial<NetworkLogEntry> & { id: string }): void {
  act(() => {
    AppInspector.getStore().pushNetwork({
      method: 'GET',
      url: `https://api.example.com/${over.id}`,
      startedAt: Date.now(),
      ...over,
    });
  });
}

function addError(label: string, timestamp = Date.now()): void {
  act(() => {
    AppInspector.getTimeline().add({
      type: 'error',
      label,
      severity: 'error',
      timestamp,
    });
  });
}

const press = (testID: string): void => {
  fireEvent.press(screen.getByTestId(testID));
};

const systemBack = (): void => {
  act(() => screen.UNSAFE_getByType(Modal).props.onRequestClose());
};

const tick = (ms: number): void => {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  AppInspector.configure();
  AppInspector.clear();
});

afterEach(() => {
  jest.useRealTimers();
  act(() => setAppearance('system'));
  resetController();
});

describe('back stack', () => {
  it('opens on the overview, where Done and system back close', () => {
    const onClose = jest.fn();
    render(<InspectorModal visible onClose={onClose} />);
    expect(screen.getByTestId('inspector-hub')).toBeTruthy();
    expect(screen.queryByTestId('inspector-nav-back')).toBeNull();
    fireEvent.press(screen.getByText('Done'));
    systemBack();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('returns from a request to the screen that opened it', () => {
    const onClose = jest.fn();
    pushRequest({ id: 'r1', status: 200, durationMs: 5 });
    render(<InspectorModal visible onClose={onClose} />);
    openSection('startup');
    fireEvent.press(screen.getByText('Open request'));
    expect(screen.getByTestId('inspector-screen-network')).toBeTruthy();
    expect(screen.getByLabelText('Back to Startup')).toBeTruthy();

    systemBack();
    expect(screen.getByTestId('inspector-screen-startup')).toBeTruthy();
    expect(screen.getByLabelText('Back to Inspector')).toBeTruthy();
    systemBack();
    expect(screen.getByTestId('inspector-hub')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('ignores a request that left the buffer', () => {
    render(<InspectorModal visible initialTab="startup" />);
    fireEvent.press(screen.getByText('Open request'));
    expect(screen.getByTestId('inspector-screen-startup')).toBeTruthy();
  });

  it('keeps the search of a section under its detail', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    addError('Boom');
    render(<InspectorModal visible initialTab="timeline" />);
    fireEvent.changeText(screen.getByPlaceholderText('Search events…'), 'Boo');
    fireEvent.press(screen.getByText('Boom'));
    expect(dismiss).toHaveBeenCalledTimes(1);
    dismiss.mockRestore();
    expect(screen.getByLabelText('Back to Timeline')).toBeTruthy();
    goBack();
    expect(screen.getByPlaceholderText('Search events…').props.value).toBe(
      'Boo',
    );
  });

  it('clears one section from its header, and only while live', () => {
    const all = jest.spyOn(AppInspector, 'clear');
    const timeline = jest.spyOn(AppInspector, 'clearTimeline');
    addError('Boom');
    render(<InspectorModal visible initialTab="timeline" />);
    press('inspector-pause-toggle');
    expect(screen.queryByTestId('inspector-section-clear')).toBeNull();
    press('inspector-pause-toggle');
    press('inspector-section-clear');
    expect(timeline).toHaveBeenCalledTimes(1);
    expect(all).not.toHaveBeenCalled();
    expect(screen.queryByText('Boom')).toBeNull();
    all.mockRestore();
    timeline.mockRestore();
  });
});

describe('overview values', () => {
  it('follows live data once a second', () => {
    jest.useFakeTimers();
    render(<InspectorModal visible />);
    addError('One');
    expect(screen.queryByText('1 error')).toBeNull();
    tick(1000);
    expect(screen.getByText('1 error')).toBeTruthy();
  });

  it('freezes what had arrived when paused, before the next refresh', () => {
    jest.useFakeTimers();
    render(<InspectorModal visible />);
    addError('One');
    press('inspector-pause-toggle');
    expect(screen.getByText('1 error')).toBeTruthy();
    addError('Two');
    tick(2000);
    expect(screen.getByText('1 error')).toBeTruthy();
    press('inspector-pause-toggle');
    expect(screen.getByText('2 errors')).toBeTruthy();
  });

  it('shows the previous session once it is opened', async () => {
    const now = Date.now();
    await seedPreviousSession({
      startedAt: now - 30_000,
      events: ['a', 'b', 'c'].map((id, i) => ({
        id,
        type: 'error' as const,
        label: id,
        timestamp: now - 9000 + i,
        sinceStartMs: 1000 + i,
        severity: 'error' as const,
      })),
    });
    render(<InspectorModal visible />);
    expect(screen.queryByText('3 errors')).toBeNull();
    press('inspector-hub-previous-row');
    // Opening a session lands on the Timeline, with the overview beneath.
    expect(screen.getByTestId('inspector-screen-timeline')).toBeTruthy();
    goBack();
    expect(screen.getByText('3 errors')).toBeTruthy();
  });

  it('renders at most once a second during a burst, one row at a time', () => {
    jest.useFakeTimers();
    render(<InspectorModal visible />);
    tick(1000);
    mockRenders.stats = 0;
    mockRenders.rows = 0;
    for (let i = 0; i < 100; i++) {
      pushRequest({ id: `f${i}`, status: 500, durationMs: 5 });
    }
    expect(mockRenders).toEqual({ stats: 0, rows: 0 });
    tick(1000);
    expect(screen.getByText('100 failed')).toBeTruthy();
    expect(mockRenders).toEqual({ stats: 1, rows: 1 });
  });

  it('does no overview work while a section is on top', () => {
    jest.useFakeTimers();
    render(<InspectorModal visible />);
    openSection('timeline');
    expect(screen.queryByTestId('inspector-hub')).toBeNull();
    mockRenders.stats = 0;
    mockRenders.rows = 0;
    for (let i = 0; i < 100; i++) {
      addError(`e${i}`);
    }
    tick(3000);
    expect(mockRenders).toEqual({ stats: 0, rows: 0 });
  });
});

describe('theme', () => {
  const background = (): unknown =>
    StyleSheet.flatten(screen.getByTestId('inspector-panel-root').props.style)
      .backgroundColor;

  const custom: Theme = {
    ...lightTheme,
    bg: '#101010',
    accent: '#ff00ff',
  };

  it('draws a theme of the old shape in its own colours', () => {
    render(
      <ThemeProvider value={custom}>
        <InspectorModal visible />
      </ThemeProvider>,
    );
    expect(background()).toBe('#101010');
    expect(StyleSheet.flatten(screen.getByText('Done').props.style).color).toBe(
      '#ff00ff',
    );
    openSection('settings');
    expect(screen.queryByTestId('inspector-appearance')).toBeNull();
  });

  it('keeps the panel colours for the built-in themes only', () => {
    expect(resolveTheme(lightTheme).link).toBe('#0066CC');
    expect(resolveTheme({ ...lightTheme }).link).toBe(lightTheme.accent);
  });

  it('applies the Appearance choice and remembers it for the run', () => {
    const view = render(<InspectorModal visible initialTab="settings" />);
    press('inspector-appearance');
    press('inspector-appearance-dark');
    expect(background()).toBe(resolveTheme(darkTheme).groupedBg);
    view.unmount();

    render(<InspectorModal visible />);
    expect(background()).toBe(resolveTheme(darkTheme).groupedBg);
    act(() => setAppearance('light'));
    expect(background()).toBe(resolveTheme(lightTheme).groupedBg);
  });
});

describe('shared pieces', () => {
  it('leaves the title to a section that draws its own', () => {
    render(<InspectorModal visible initialTab="screens" />);
    expect(screen.getAllByRole('header')).toHaveLength(1);
    expect(screen.getByText('Own header')).toBeTruthy();
    fireEvent.press(screen.getByText('Release header'));
    expect(screen.getAllByRole('header')).toHaveLength(1);
    expect(screen.queryByText('Own header')).toBeNull();
  });

  it('renders the pieces sections build from', () => {
    const open = jest.fn();
    render(
      <>
        {[[], [60], [60, 30, 55]].map((data, i) => (
          <LineChart
            key={i}
            data={data}
            gridLines={[60, 30]}
            markLowest
            accessibilityLabel={`chart ${i}`}
          />
        ))}
        <DetailRows
          rows={[
            { label: 'Status', value: '200' },
            { label: 'Missing' },
            { label: 'Open request', onPress: open },
          ]}
        />
        <CodeCard text="curl" />
        <ListItem title="Row" meta="Meta" trailing="1 ms" dotColor="red" />
        <EmptyState title="Nothing" message="Yet." />
        <PrimaryButton label="Primary" onPress={open} />
        <SecondaryButton label="Secondary" onPress={open} destructive />
      </>,
    );
    fireEvent(screen.getByLabelText('chart 2'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 84 } },
    });
    expect(screen.queryByText('Missing')).toBeNull();
    for (const label of ['Open request', 'Primary', 'Secondary']) {
      fireEvent.press(screen.getByText(label));
    }
    expect(open).toHaveBeenCalledTimes(3);
  });
});
